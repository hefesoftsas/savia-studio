// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { connect, type IncomingHttpHeaders } from "node:http2";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { expect, it } from "vitest";
import {
  createCertificate,
  previewOrigin,
  previewServerConfig,
} from "./dev-preview.ts";

it.each([
  "https://savia-preview-feat-demo.account.workers.dev/",
  "https://savia-seguros.savia-preview.hefesoft.com/",
])("accepts a Preview gateway origin %s", (input) => {
  expect(previewOrigin(input).href).toBe(input);
});

it.each([
  "https://savia.hefesoft.com/",
  "https://savia-preview.hefesoft.com/",
  "https://savia-agencies-preview-demo.account.workers.dev/",
  "https://savia-preview-demo.account.workers.dev.evil.example/",
  "http://savia-preview-demo.account.workers.dev/",
  "https://savia-preview-demo.account.workers.dev:8443/",
  "https://user@savia-preview-demo.account.workers.dev/",
  "https://savia-preview-demo.account.workers.dev/api/auth/",
])(
  "rejects a URL outside the supported Preview gateway origins %s",
  (input) => {
    expect(() => previewOrigin(input)).toThrow(/Preview/);
  },
);

it("preserves Preview session headers over HTTP/2 and keeps realtime upgrades on the same origin", async () => {
  const host =
    "savia-preview-feat-branch-with-a-long-name.preview-account.workers.dev";
  const url = new URL(`https://${host}`);
  const directory = await mkdtemp(join(tmpdir(), "savia-preview-proxy-test-"));
  await using backend = createHttpServer((request, response) => {
    response.setHeader(
      "set-cookie",
      "session=fixture; Secure; HttpOnly; Path=/",
    );
    response.end(JSON.stringify(request.headers));
  });
  const websocketKey = randomBytes(16).toString("base64");
  const websocketAccept = createHash("sha1")
    .update(websocketKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");
  backend.on("upgrade", (request, socket) => {
    if (
      request.url !== "/v1/realtime/subscribe" ||
      request.headers.host !== host ||
      request.headers.origin !== url.origin
    ) {
      socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Connection: Upgrade",
        "Upgrade: websocket",
        `Sec-WebSocket-Accept: ${websocketAccept}`,
        "",
        "",
      ].join("\r\n"),
    );
    socket.resume();
    socket.on("end", () => socket.end());
  });
  try {
    await new Promise<void>((resolve) =>
      backend.listen(0, "127.0.0.1", resolve),
    );
    const target = `http://127.0.0.1:${(backend.address() as AddressInfo).port}`;
    const { key, cert } = await createCertificate(directory, host);
    const vite = await createServer({
      ...previewServerConfig(url, { target, tls: { key, cert } }),
      configFile: false,
      logLevel: "silent",
    });
    try {
      await vite.listen(0);
      const local = `https://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`;
      const client = connect(local, { ca: cert, servername: host });
      try {
        const auth = client.request({
          ":method": "POST",
          ":path": "/api/auth/admin/refresh",
          ":authority": host,
          origin: url.origin,
          cookie: "session=fixture",
        });
        auth.end();
        const headers = once(auth, "response").then(
          ([headers]) => headers as IncomingHttpHeaders,
        );
        let body = "";
        for await (const chunk of auth) body += chunk;
        expect(await headers).toMatchObject({
          ":status": 200,
          "set-cookie": ["session=fixture; Secure; HttpOnly; Path=/"],
        });
        expect(JSON.parse(body)).toMatchObject({
          host,
          origin: url.origin,
          cookie: "session=fixture",
        });
        const wrongHost = client.request({
          ":path": "/api/auth/admin/refresh",
        });
        const [denied] = (await once(wrongHost, "response")) as [
          IncomingHttpHeaders,
        ];
        wrongHost.resume();
        expect(denied[":status"]).toBe(403);
      } finally {
        client.destroy();
      }
      const upgrade = (origin: string) =>
        new Promise<number | undefined>((resolve, reject) => {
          const request = httpsRequest(`${local}/v1/realtime/subscribe`, {
            ca: cert,
            servername: host,
            signal: AbortSignal.timeout(3000),
            headers: {
              host,
              origin,
              connection: "Upgrade",
              upgrade: "websocket",
              "sec-websocket-version": "13",
              "sec-websocket-key": websocketKey,
            },
          });
          request.on("error", reject);
          request.on("response", (response) => {
            response.resume();
            resolve(response.statusCode);
          });
          request.on("upgrade", (response, socket) => {
            socket.destroy();
            resolve(response.statusCode);
          });
          request.end();
        });
      expect(await upgrade(url.origin)).toBe(101);
      expect(await upgrade("https://other.example")).toBe(404);
    } finally {
      await vite.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
