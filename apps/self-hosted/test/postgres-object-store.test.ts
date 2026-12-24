import type pg from "pg";
import { describe, expect, it } from "vitest";
import { createPostgresObjectStore } from "../src/postgres/object-store";
import {
  postgresTestUrl,
  postgresTestsRequired,
  withPostgresFixture,
} from "./postgres-fixture";

describe.skipIf(!postgresTestUrl && !postgresTestsRequired)(
  "PostgreSQL object store",
  () => {
    async function fixture(
      run: (
        store: Awaited<ReturnType<typeof createPostgresObjectStore>>,
        pool: pg.Pool,
      ) => Promise<void>,
    ) {
      await withPostgresFixture(async (db) => {
        const store = await createPostgresObjectStore(db.pool);
        await run(store, db.pool);
        store.close();
      });
    }

    it("persists bytes, metadata, ranges and conditional reads across instances", async () => {
      await fixture(async (store, pool) => {
        const other = await createPostgresObjectStore(pool);
        const saved = await store.put("folder/café", "0123456789", {
          httpMetadata: {
            contentType: "text/plain",
            cacheExpiry: new Date("2030-01-01T00:00:00Z"),
          },
          customMetadata: { Owner: "José" },
        });
        const head = await other.head("folder/café");
        expect(head?.version).toBe(saved.version);
        expect(head?.customMetadata).toEqual({ Owner: "José" });
        const headers = new Headers();
        head?.writeHttpMetadata(headers);
        expect(headers.get("content-type")).toBe("text/plain");
        expect(headers.get("expires")).toBe("Tue, 01 Jan 2030 00:00:00 GMT");
        const read = await other.get("folder/café", {
          range: { offset: 2, length: 3 },
        });
        expect(read?.size).toBe(10);
        expect(read?.range).toEqual({ offset: 2, length: 3 });
        expect(await read?.text()).toBe("234");
        expect(read?.bodyUsed).toBe(true);
        const suffix = await store.get("folder/café", {
          range: new Headers({ range: "bytes=-2" }),
        });
        expect(await suffix?.text()).toBe("89");
        const failed = await store.get("folder/café", {
          onlyIf: { etagMatches: "wrong" },
        });
        expect(failed && "body" in failed).toBe(false);
        expect(await store.get("missing")).toBeNull();
        await expect(
          store.get("folder/café", { range: { offset: 11 } }),
        ).rejects.toThrow(/range/i);
      });
    });

    it("serializes conditional writes and enforces limits", async () => {
      await fixture(async (store, pool) => {
        const other = await createPostgresObjectStore(pool);
        const results = await Promise.all(
          [store, other].map((s) =>
            s.put("unique", "first", { onlyIf: { etagDoesNotMatch: "*" } }),
          ),
        );
        expect(results.filter(Boolean)).toHaveLength(1);
        const current = await store.head("unique");
        expect(
          await store.put("unique", "second", {
            onlyIf: { etagMatches: "bad" },
          }),
        ).toBeNull();
        expect(
          await store.put("unique", "second", {
            onlyIf: { etagMatches: current!.etag },
          }),
        ).not.toBeNull();
        await expect(
          store.put("large", new Uint8Array(5 * 1024 * 1024 + 1)),
        ).rejects.toThrow(/5 MiB/);
        await expect(
          store.put("unsupported", "x", { ssecKey: "secret" }),
        ).rejects.toThrow(/SSE-C/);
        await expect(
          store.put("unsupported", "x", { sha256: "00".repeat(32) }),
        ).rejects.toThrow(/checksums/);
        expect(await store.head("unsupported")).toBeNull();
        await store.delete(["unique", "missing"]);
        expect(await store.head("unique")).toBeNull();
      });
    });

    it("paginates prefixes and delimiter groups", async () => {
      await fixture(async (store) => {
        for (const key of ["p/a/1", "p/a/2", "p/b", "p/c", "q/a"])
          await store.put(key, key);
        const first = await store.list({
          prefix: "p/",
          delimiter: "/",
          limit: 2,
        });
        expect(first.delimitedPrefixes).toEqual(["p/a/"]);
        expect(first.objects.map((o) => o.key)).toEqual(["p/b"]);
        expect(first.truncated).toBe(true);
        if (!first.truncated) throw new Error("Expected cursor");
        const next = await store.list({
          prefix: "p/",
          delimiter: "/",
          cursor: first.cursor,
        });
        expect(next.objects.map((o) => o.key)).toEqual(["p/c"]);
        await expect(
          store.list({ prefix: "q/", cursor: first.cursor }),
        ).rejects.toThrow(/cursor/);
      });
    });

    it("resumes multipart safely, validates tags and removes aborted parts", async () => {
      await fixture(async (store, pool) => {
        const upload = await store.createMultipartUpload("multi", {
          customMetadata: { test: "yes" },
        });
        const a = await upload.uploadPart(1, "hello ");
        const b = await upload.uploadPart(2, "world");
        const resumed = (
          await createPostgresObjectStore(pool)
        ).resumeMultipartUpload("multi", upload.uploadId);
        await expect(
          resumed.complete([{ ...a, etag: "wrong" }, b]),
        ).rejects.toThrow(/ETag/);
        const saved = await resumed.complete([b, a]);
        expect(saved.customMetadata).toEqual({ test: "yes" });
        expect(await (await store.get("multi"))?.text()).toBe("hello world");
        await expect(upload.uploadPart(3, "late")).rejects.toThrow(/not found/);
        const abandoned = await store.createMultipartUpload("abandoned");
        await abandoned.uploadPart(1, "x");
        await abandoned.abort();
        const count = await pool.query(
          "SELECT count(*) FROM savia_objects.parts",
        );
        expect(count.rows[0].count).toBe(0);
        const oversized = await store.createMultipartUpload("oversized");
        await oversized.uploadPart(1, new Uint8Array(5 * 1024 * 1024));
        await expect(oversized.uploadPart(2, "x")).rejects.toThrow(/5 MiB/);
        await oversized.abort();
      });
    });

    it("expires unfinished uploads on a later write without touching saved objects", async () => {
      await fixture(async (store, pool) => {
        await store.put("complete", "preserved");
        const upload = await store.createMultipartUpload("stale");
        const part = await upload.uploadPart(1, "temporary");
        await pool.query(
          "UPDATE savia_objects.uploads SET created = now() - interval '25 hours' WHERE id = $1",
          [upload.uploadId],
        );
        await store.put("new", "active");
        await expect(upload.complete([part])).rejects.toThrow(/not found/);
        expect(
          (await pool.query("SELECT count(*) FROM savia_objects.parts")).rows[0]
            .count,
        ).toBe(0);
        expect(await (await store.get("complete"))?.text()).toBe("preserved");
      });
    });
  },
);
