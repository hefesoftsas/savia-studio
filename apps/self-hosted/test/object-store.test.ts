import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { once } from "node:events";
import { test } from "vitest";
import { createObjectStore } from "../src/object-store.ts";

async function storage(
  t: { onTestFinished(fn: () => Promise<void> | void): void },
  handle: (req: IncomingMessage, res: ServerResponse) => void,
) {
  const server = createServer(handle);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as { port: number };
  const store = createObjectStore({
    endpoint: `http://127.0.0.1:${address.port}`,
    bucket: "files",
    region: "us-east-1",
    accessKeyId: "test",
    secretAccessKey: "test",
    forcePathStyle: true,
  });
  t.onTestFinished(async () => {
    store.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return store;
}
const xmlError = (res: ServerResponse, status: number, code: string) => {
  res.writeHead(status, { "Content-Type": "application/xml" });
  res.end(`<Error><Code>${code}</Code><Message>${code}</Message></Error>`);
};

test("round-trips binary body and HTTP/custom metadata through signed S3 requests", async (t) => {
  let body = Buffer.alloc(0);
  let headers: IncomingMessage["headers"] = {};
  const store = await storage(t, async (req, res) => {
    assert.match(req.headers.authorization ?? "", /^AWS4-HMAC-SHA256/);
    assert.equal(req.url?.split("?")[0], "/files/folder/caf%C3%A9.txt");
    if (req.method === "PUT") {
      headers = req.headers;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      body = Buffer.concat(chunks);
      res.writeHead(200, { ETag: '"abc"' });
      res.end();
    } else {
      const metadata = Object.fromEntries(
        Object.entries(headers).filter(([name]) =>
          name.startsWith("x-amz-meta-"),
        ),
      );
      res.writeHead(200, {
        ...metadata,
        ETag: '"abc"',
        "Last-Modified": "Sat, 19 Sep 2026 12:00:00 GMT",
        "Content-Length": body.length,
        "Content-Type": headers["content-type"] ?? "application/octet-stream",
        "Cache-Control": headers["cache-control"] ?? "",
        "Content-Disposition": headers["content-disposition"] ?? "",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    }
  });
  const saved = await store.put(
    "folder/café.txt",
    new Uint8Array([0, 1, 255]),
    {
      httpMetadata: {
        contentType: "text/plain",
        cacheControl: "private",
        contentDisposition: "attachment",
      },
      customMetadata: { UserName: "José", role: "owner" },
    },
  );
  assert.equal(saved?.etag, "abc");
  assert.equal(saved?.httpEtag, '"abc"');
  const read = await store.get("folder/café.txt");
  assert.ok(read && "body" in read);
  assert.equal(read.size, 3);
  assert.equal(read.version, saved?.version);
  assert.deepEqual(read.customMetadata, { UserName: "José", role: "owner" });
  assert.equal(read.httpMetadata?.contentType, "text/plain");
  const responseHeaders = new Headers();
  read.writeHttpMetadata(responseHeaders);
  assert.equal(responseHeaders.get("cache-control"), "private");
  assert.equal(read.bodyUsed, false);
  assert.deepEqual([...new Uint8Array(await read.arrayBuffer())], [0, 1, 255]);
  assert.equal(read.bodyUsed, true);
  await assert.rejects(read.text());
  const head = await store.head("folder/café.txt");
  assert.ok(head && !("body" in head));
  assert.equal(head.size, 3);
});

test("reads ranged bodies with total size and exact returned range", async (t) => {
  const store = await storage(t, (req, res) => {
    assert.equal(req.headers.range, "bytes=2-4");
    res.writeHead(206, {
      ETag: '"range"',
      "Content-Length": 3,
      "Content-Range": "bytes 2-4/10",
    });
    res.end("234");
  });
  const result = await store.get("file", { range: { offset: 2, length: 3 } });
  assert.ok(result && "body" in result);
  assert.equal(result.size, 10);
  assert.deepEqual(result.range, { offset: 2, length: 3 });
  assert.equal(await result.text(), "234");
});

test("uploads multipart objects with R2 metadata and normalized S3 ETags", async (t) => {
  const requests: Array<{
    method?: string;
    url?: string;
    headers: IncomingMessage["headers"];
    body: Buffer;
  }> = [];
  const store = await storage(t, async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body,
    });
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "POST" && url.searchParams.has("uploads")) {
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        "<InitiateMultipartUploadResult><UploadId>upload-1</UploadId></InitiateMultipartUploadResult>",
      );
    } else if (req.method === "PUT" && url.searchParams.has("partNumber")) {
      res.writeHead(200, { ETag: '"part-etag"' });
      res.end();
    } else if (req.method === "POST" && url.searchParams.has("uploadId")) {
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        '<CompleteMultipartUploadResult><ETag>"whole-etag"</ETag></CompleteMultipartUploadResult>',
      );
    } else if (req.method === "HEAD") {
      res.writeHead(200, {
        ETag: '"whole-etag"',
        "Content-Length": "5",
        "Content-Type": "application/zip",
        "Cache-Control": "private",
        "Content-Disposition": "attachment; filename=offer.zip",
        "x-amz-meta-savia-r2-version": String(
          requests[0].headers["x-amz-meta-savia-r2-version"],
        ),
        "x-amz-meta-savia-r2-custom": Buffer.from(
          JSON.stringify({ Owner: "Sofía" }),
        ).toString("base64"),
      });
      res.end();
    } else if (req.method === "DELETE" && url.searchParams.has("uploadId")) {
      res.writeHead(204);
      res.end();
    } else {
      xmlError(res, 400, "UnexpectedRequest");
    }
  });

  const upload = await store.createMultipartUpload("folder/offer.zip", {
    httpMetadata: {
      contentType: "application/zip",
      cacheControl: "private",
      contentDisposition: "attachment; filename=offer.zip",
    },
    customMetadata: { Owner: "Sofía" },
  });
  assert.equal(upload.key, "folder/offer.zip");
  assert.match(
    upload.uploadId,
    /^savia-r2-multipart:v1:[0-9a-f-]{36}:dXBsb2FkLTE$/,
  );
  assert.equal(requests[0].headers["x-amz-meta-savia-r2-version"]?.length, 36);
  assert.equal(
    requests[0].headers["x-amz-meta-savia-r2-custom"],
    Buffer.from(JSON.stringify({ Owner: "Sofía" })).toString("base64"),
  );
  assert.equal(requests[0].headers["content-type"], "application/zip");
  assert.equal(requests[0].headers["cache-control"], "private");

  const part = await upload.uploadPart(1, new Uint8Array([1, 2, 3]));
  assert.deepEqual(part, { partNumber: 1, etag: "part-etag" });
  assert.equal(requests[1].body.toString("hex"), "010203");
  assert.match(requests[1].url ?? "", /partNumber=1/);
  assert.match(requests[1].url ?? "", /uploadId=upload-1/);

  const secondPart = await upload.uploadPart(2, new Blob(["xy"]));
  const completed = await upload.complete([secondPart, part]);
  assert.equal(requests[3].method, "POST");
  assert.equal(
    new URL(requests[3].url!, "http://localhost").searchParams.get("uploadId"),
    "upload-1",
  );
  const completionBody = requests[3].body.toString();
  assert.ok(
    completionBody.indexOf("<PartNumber>1</PartNumber>") <
      completionBody.indexOf("<PartNumber>2</PartNumber>"),
  );
  assert.match(
    completionBody.replaceAll("&quot;", '"'),
    /<ETag>"part-etag"<\/ETag>/,
  );
  assert.equal(completed.key, "folder/offer.zip");
  assert.equal(completed.etag, "whole-etag");
  assert.equal(
    completed.version,
    requests[0].headers["x-amz-meta-savia-r2-version"],
  );
  assert.equal(completed.size, 5);
  assert.deepEqual(completed.customMetadata, { Owner: "Sofía" });
  assert.equal(completed.httpMetadata?.contentType, "application/zip");

  const resumed = store.resumeMultipartUpload("folder/offer.zip", "upload-2");
  assert.equal(resumed.uploadId, "upload-2");
  await resumed.abort();
  assert.equal(requests[5].method, "DELETE");
  assert.match(requests[5].url ?? "", /uploadId=upload-2/);
});

test("aborts a newly-created upload using its raw provider ID", async (t) => {
  const providerUploadId = "provider:id/segment";
  const store = await storage(t, (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "POST" && url.searchParams.has("uploads")) {
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        `<InitiateMultipartUploadResult><UploadId>${providerUploadId}</UploadId></InitiateMultipartUploadResult>`,
      );
    } else if (req.method === "DELETE" && url.searchParams.has("uploadId")) {
      assert.equal(url.searchParams.get("uploadId"), providerUploadId);
      res.writeHead(204);
      res.end();
    } else {
      xmlError(res, 400, "UnexpectedRequest");
    }
  });
  const upload = await store.createMultipartUpload("abort.bin");
  assert.notEqual(upload.uploadId, providerUploadId);
  await upload.abort();
});

test("completes versioned uploads against the native S3 version ID", async (t) => {
  const requests: Array<{ method?: string; url?: string }> = [];
  let saviaVersion: string | undefined;
  let requestedVersionId: string | null = null;
  const store = await storage(t, async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    requests.push({ method: req.method, url: req.url });
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "POST" && url.searchParams.has("uploads")) {
      saviaVersion = String(req.headers["x-amz-meta-savia-r2-version"]);
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        "<InitiateMultipartUploadResult><UploadId>versioned-upload</UploadId></InitiateMultipartUploadResult>",
      );
    } else if (req.method === "PUT" && url.searchParams.has("partNumber")) {
      res.writeHead(200, { ETag: '"part-etag"' });
      res.end();
    } else if (req.method === "POST" && url.searchParams.has("uploadId")) {
      res.writeHead(200, {
        "Content-Type": "application/xml",
        "x-amz-version-id": "s3-version-1",
      });
      res.end(
        '<CompleteMultipartUploadResult><ETag>"whole-etag"</ETag></CompleteMultipartUploadResult>',
      );
    } else if (req.method === "HEAD") {
      requestedVersionId = url.searchParams.get("versionId");
      res.writeHead(200, {
        ETag: '"whole-etag"',
        "x-amz-version-id": "s3-version-1",
        "Content-Length": "3",
        "x-amz-meta-savia-r2-version": saviaVersion!,
      });
      res.end();
    } else {
      xmlError(res, 400, "UnexpectedRequest");
    }
  });
  const upload = await store.createMultipartUpload("versioned.bin");
  const part = await upload.uploadPart(1, new Uint8Array([1, 2, 3]));
  const completed = await upload.complete([part]);
  assert.equal(requestedVersionId, "s3-version-1");
  assert.equal(completed.version, "s3-version-1");
});

test("retains multipart upload IDs after part failures and rejects unsupported SSE-C", async (t) => {
  const store = await storage(t, (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "POST" && url.searchParams.has("uploads")) {
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        "<InitiateMultipartUploadResult><UploadId>retryable-upload</UploadId></InitiateMultipartUploadResult>",
      );
    } else if (req.method === "PUT" && url.searchParams.has("partNumber")) {
      assert.equal(url.searchParams.get("uploadId"), "retryable-upload");
      xmlError(res, 503, "SlowDown");
    } else {
      xmlError(res, 400, "UnexpectedRequest");
    }
  });
  const upload = await store.createMultipartUpload("retry.bin");
  await assert.rejects(upload.uploadPart(1, new Uint8Array([1])), /SlowDown/);
  assert.equal(
    store.resumeMultipartUpload("retry.bin", upload.uploadId).uploadId,
    upload.uploadId,
  );
  await assert.rejects(
    store.createMultipartUpload("encrypted.bin", { ssecKey: "secret" }),
    /SSE-C is not supported/,
  );
  await assert.rejects(
    upload.uploadPart(1, new Uint8Array([1]), { ssecKey: "secret" }),
    /SSE-C is not supported/,
  );
});

test("does not return metadata for a different object that overwrote a completed upload", async (t) => {
  const store = await storage(t, (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "POST" && url.searchParams.has("uploads")) {
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        "<InitiateMultipartUploadResult><UploadId>upload-race</UploadId></InitiateMultipartUploadResult>",
      );
    } else if (req.method === "PUT" && url.searchParams.has("partNumber")) {
      res.writeHead(200, { ETag: '"part-etag"' });
      res.end();
    } else if (req.method === "POST" && url.searchParams.has("uploadId")) {
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        '<CompleteMultipartUploadResult><ETag>"completed-etag"</ETag></CompleteMultipartUploadResult>',
      );
    } else if (req.method === "HEAD") {
      res.writeHead(200, {
        ETag: '"overwritten-etag"',
        "Content-Length": "3",
        "x-amz-meta-savia-r2-version": "another-upload",
      });
      res.end();
    } else {
      xmlError(res, 400, "UnexpectedRequest");
    }
  });
  const upload = await store.createMultipartUpload("race.bin");
  const part = await upload.uploadPart(1, new Uint8Array([1, 2, 3]));
  await assert.rejects(
    upload.complete([part]),
    /changed before metadata could be read/,
  );
});

test("does not trust HEAD metadata when resumed completion has no ETag", async (t) => {
  const store = await storage(t, (req, res) => {
    if (req.method === "POST") {
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end("<CompleteMultipartUploadResult/>");
    } else {
      res.writeHead(200, { ETag: '"other-object"', "Content-Length": 3 });
      res.end();
    }
  });
  const upload = store.resumeMultipartUpload("resumed.bin", "upload-resumed");
  await assert.rejects(
    upload.complete([{ partNumber: 1, etag: "part-etag" }]),
    /did not return a completion ETag/,
  );
});

test("resumed newly-created uploads reject a same-ETag overwrite", async (t) => {
  let version: string | undefined;
  const providerUploadId = "provider:id/segment";
  const store = await storage(t, async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "POST" && url.searchParams.has("uploads")) {
      version = String(req.headers["x-amz-meta-savia-r2-version"]);
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        `<InitiateMultipartUploadResult><UploadId>${providerUploadId}</UploadId></InitiateMultipartUploadResult>`,
      );
    } else if (req.method === "PUT" && url.searchParams.has("partNumber")) {
      assert.equal(url.searchParams.get("uploadId"), providerUploadId);
      res.writeHead(200, { ETag: '"part-etag"' });
      res.end();
    } else if (req.method === "POST" && url.searchParams.has("uploadId")) {
      assert.equal(url.searchParams.get("uploadId"), providerUploadId);
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        '<CompleteMultipartUploadResult><ETag>"same-content-etag"</ETag></CompleteMultipartUploadResult>',
      );
    } else if (req.method === "HEAD") {
      res.writeHead(200, {
        ETag: '"same-content-etag"',
        "Content-Length": "3",
        "x-amz-meta-savia-r2-version": "concurrent-overwrite-version",
      });
      res.end();
    } else {
      xmlError(res, 400, "UnexpectedRequest");
    }
  });
  const created = await store.createMultipartUpload("same-content.bin");
  assert.ok(version);
  assert.equal(
    created.uploadId,
    `savia-r2-multipart:v1:${version}:${Buffer.from(providerUploadId, "utf8").toString("base64url")}`,
  );
  const resumed = store.resumeMultipartUpload(
    "same-content.bin",
    created.uploadId,
  );
  assert.equal(resumed.uploadId, created.uploadId);
  const part = await resumed.uploadPart(1, new Uint8Array([1, 2, 3]));
  await assert.rejects(
    resumed.complete([part]),
    /changed before metadata could be read/,
  );
});

test("conditional writes fail atomically and conditional reads return only metadata", async (t) => {
  let puts = 0;
  const store = await storage(t, (req, res) => {
    if (req.method === "PUT") {
      puts++;
      assert.equal(req.headers["if-none-match"], "*");
      xmlError(res, 412, "PreconditionFailed");
    } else if (req.method === "GET") {
      assert.equal(req.headers["if-match"], '"old"');
      xmlError(res, 412, "PreconditionFailed");
    } else {
      res.writeHead(200, { ETag: '"current"', "Content-Length": 7 });
      res.end();
    }
  });
  assert.equal(
    await store.put("file", "new", { onlyIf: { etagDoesNotMatch: "*" } }),
    null,
  );
  assert.equal(puts, 1);
  const current = await store.get("file", { onlyIf: { etagMatches: "old" } });
  assert.ok(current && !("body" in current));
  assert.equal(current.etag, "current");
});

test("missing objects become null but authorization/service errors propagate", async (t) => {
  const store = await storage(t, (req, res) => {
    if (req.url?.includes("denied")) xmlError(res, 403, "AccessDenied");
    else xmlError(res, 404, "NoSuchKey");
  });
  assert.equal(await store.get("missing"), null);
  assert.equal(await store.head("missing"), null);
  await assert.rejects(store.get("denied"), /AccessDenied/);
});

test("list preserves S3 cursor and prefixes, and delete surfaces per-key failures", async (t) => {
  const store = await storage(t, async (req, res) => {
    if (req.method === "GET") {
      const url = new URL(req.url!, "http://test");
      assert.equal(url.searchParams.get("continuation-token"), "previous");
      assert.equal(url.searchParams.get("prefix"), "folder/");
      assert.equal(url.searchParams.get("max-keys"), "2");
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>true</IsTruncated><NextContinuationToken>next</NextContinuationToken><Contents><Key>folder/a</Key><Size>3</Size><ETag>"one"</ETag><LastModified>2026-09-19T12:00:00Z</LastModified></Contents><CommonPrefixes><Prefix>folder/nested/</Prefix></CommonPrefixes></ListBucketResult>',
      );
    } else {
      for await (const _chunk of req) {
        /* drain signed payload */
      }
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(
        '<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Error><Key>protected</Key><Code>AccessDenied</Code><Message>Denied</Message></Error></DeleteResult>',
      );
    }
  });
  const page = await store.list({
    prefix: "folder/",
    limit: 2,
    cursor: "previous",
    delimiter: "/",
  });
  assert.equal(page.truncated, true);
  assert.equal(page.cursor, "next");
  assert.deepEqual(page.delimitedPrefixes, ["folder/nested/"]);
  assert.equal(page.objects[0].key, "folder/a");
  assert.equal(page.objects[0].size, 3);
  await assert.rejects(store.delete(["protected"]), /protected.*AccessDenied/);
});

test("blob reads retain content type and consume the shared stream", async (t) => {
  const store = await storage(t, (_req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/plain",
      "Content-Length": 3,
      ETag: '"abc"',
    });
    res.end("abc");
  });
  const result = await store.get("file");
  assert.ok(result);
  const blob = await result.blob();
  assert.equal(blob.type, "text/plain");
  assert.equal(await blob.text(), "abc");
  assert.equal(result.bodyUsed, true);
});
