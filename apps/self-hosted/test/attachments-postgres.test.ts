import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { createStudioApp } from "@savia/studio-server";
import { cleanDeletedAttachmentObjects } from "@savia/studio-server/attachment-deletions";
import { OFFICE_FORMATS } from "../../../packages/studio-shared/src/office";
import { makeConfig } from "../../../packages/studio-shared/src/metadata";
import { describe, expect, it, vi } from "vitest";
import { migratePostgres } from "../src/postgres/migrations";
import { postgresTestUrl, withPostgresFixture } from "./postgres-fixture";

const live = postgresTestUrl ? describe : describe.skip;

live("Studio attachments on native PostgreSQL", () => {
  it("queues and cleans every attachment key when a screen is permanently removed", async () => {
    await withPostgresFixture(async (db, connectionString) => {
      await migratePostgres({
        connectionString,
        schema: "savia_core",
        directory: resolve(
          import.meta.dirname,
          "../../../packages/db/postgres",
        ),
        seed: false,
      });

      const storeKeys = new Set<string>();
      const store = {
        put: vi.fn(async (key: string) => {
          storeKeys.add(key);
        }),
        delete: vi.fn(async (keys: string | string[]) => {
          for (const key of [keys].flat()) storeKeys.delete(key);
        }),
      };
      const env = {
        DB: db as unknown as D1Database,
        FILES: store as unknown as R2Bucket,
      };
      const tenant = "tenant:1";
      const app = createStudioApp(tenant);
      const objectConfig = makeConfig({
        document: {
          type: "R2Attachment",
          label: "Document",
        },
      });
      const createScreen = async (name: string) => {
        const response = await app.request(
          "/api/objects",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              name,
              label: name,
              description: "",
              config: objectConfig,
            }),
          },
          env,
        );
        expect(response.status, await response.clone().text()).toBe(201);
      };
      const createRecord = async (object: string) => {
        const response = await app.request(
          `/api/records/${object}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          },
          env,
        );
        expect(response.status, await response.clone().text()).toBe(201);
        return ((await response.json()) as { data: { id: string } }).data.id;
      };
      const upload = async (path: string, revision?: number) => {
        const form = new FormData();
        form.set("field", "document");
        form.set(
          "file",
          new File(
            [
              readFileSync(
                new URL(
                  "../../../packages/studio-server/test/fixtures/office.docx",
                  import.meta.url,
                ),
              ),
            ],
            "example.docx",
            { type: OFFICE_FORMATS.docx.mime },
          ),
        );
        if (revision) form.set("version", String(revision));
        const response = await app.request(
          path,
          { method: "POST", body: form },
          env,
        );
        expect(response.status, await response.clone().text()).toBe(201);
        return (await response.json()) as {
          data: { id: string; version?: number };
        };
      };

      const selected = "screen_remove_attachments";
      const unrelated = "screen_keep_attachments";
      await createScreen(selected);
      await createScreen(unrelated);
      const selectedRecord = await createRecord(selected);
      const unrelatedRecord = await createRecord(unrelated);
      const pending = await upload(`/api/file-drafts/${selected}`);
      const current = await upload(`/api/files/${selected}/${selectedRecord}`);
      await upload(`/api/file/${current.data.id}/revisions`, 1);
      const unrelatedCurrent = await upload(
        `/api/files/${unrelated}/${unrelatedRecord}`,
      );

      const selectedRows = await db
        .prepare(
          `SELECT storage_key FROM studio_file_drafts WHERE tenant_id=? AND id=?
           UNION SELECT storage_key FROM studio_files WHERE tenant_id=? AND id=?
           UNION SELECT storage_key FROM studio_file_revisions WHERE tenant_id=? AND file_id=?`,
        )
        .bind(
          tenant,
          pending.data.id,
          tenant,
          current.data.id,
          tenant,
          current.data.id,
        )
        .all<{ storage_key: string }>();
      const selectedKeys = selectedRows.results
        .map(({ storage_key }) => storage_key)
        .sort();
      expect(selectedKeys).toHaveLength(3);
      const unrelatedKey = (await db
        .prepare(
          "SELECT storage_key FROM studio_files WHERE tenant_id=? AND id=?",
        )
        .bind(tenant, unrelatedCurrent.data.id)
        .first<{ storage_key: string }>())!.storage_key;
      expect(storeKeys).toEqual(new Set([...selectedKeys, unrelatedKey]));

      const preview = await app.request(
        `/api/objects/${selected}/deletion-preview`,
        {},
        env,
      );
      expect(preview.status).toBe(200);
      const previewData = (await preview.json()) as {
        data: { token: string };
      };
      const deleted = await app.request(
        `/api/objects/${selected}`,
        {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            deleteRecords: true,
            deletionToken: previewData.data.token,
          }),
        },
        env,
      );
      expect(deleted.status, await deleted.clone().text()).toBe(200);

      const queued = await db
        .prepare(
          "SELECT storage_key FROM studio_file_deletions WHERE tenant_id=? ORDER BY storage_key",
        )
        .bind(tenant)
        .all<{ storage_key: string }>();
      expect(queued.results.map(({ storage_key }) => storage_key)).toEqual(
        selectedKeys,
      );

      await cleanDeletedAttachmentObjects(env.DB, env.FILES);

      const remaining = await db
        .prepare(
          "SELECT storage_key FROM studio_file_deletions WHERE tenant_id=?",
        )
        .bind(tenant)
        .all<{ storage_key: string }>();
      expect(remaining.results).toEqual([]);
      expect(storeKeys).toEqual(new Set([unrelatedKey]));
      expect(store.delete).toHaveBeenCalledOnce();
      expect(new Set(store.delete.mock.calls[0][0])).toEqual(
        new Set(selectedKeys),
      );
    });
  });

  it.each([2, 1])(
    "resolves concurrent attachments with %i available slots",
    async (maxFiles) => {
      await withPostgresFixture(async (db, connectionString) => {
        await migratePostgres({
          connectionString,
          schema: "savia_core",
          directory: resolve(
            import.meta.dirname,
            "../../../packages/db/postgres",
          ),
          seed: false,
        });
        const tenant = "test";
        const object = "attachment_capacity";
        const recordId = "test-record";
        const config = {
          fields: {
            contract: {
              type: "R2Attachment",
              label: "Contract",
              config: { maxFiles },
            },
          },
        };
        await db
          .prepare(
            "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES(?,?,?,?)",
          )
          .bind(tenant, object, object, JSON.stringify(config))
          .run();
        await db
          .prepare(
            "INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES(?,?,?,'{}')",
          )
          .bind(recordId, tenant, object)
          .run();

        const objects = new Set<string>();
        const store = {
          put: vi.fn(async (key: string) => {
            objects.add(key);
          }),
          delete: vi.fn(async (keys: string | string[]) => {
            for (const key of [keys].flat()) objects.delete(key);
          }),
        };
        const env = {
          DB: db as unknown as D1Database,
          FILES: store as unknown as R2Bucket,
        };
        const app = createStudioApp(tenant);
        const upload = (path: string, key?: string) => {
          const form = new FormData();
          form.set("field", "contract");
          form.set(
            "file",
            new File(["test"], "contract.pdf", { type: "application/pdf" }),
          );
          return app.request(
            path,
            {
              method: "POST",
              headers: key ? { "Idempotency-Key": key } : undefined,
              body: form,
            },
            env,
          );
        };
        const draftPath = `/api/file-drafts/${object}`;
        const uploadKey = crypto.randomUUID();
        const uploaded = await upload(draftPath, uploadKey);
        expect(uploaded.status).toBe(201);
        const { data: draft } = (await uploaded.json()) as {
          data: { id: string; version: number };
        };
        const replay = await upload(draftPath, uploadKey);
        expect(replay.status).toBe(201);
        expect(await replay.json()).toEqual({ data: draft });

        // Let both transactions read capacity before either writes its attachment.
        let releaseChecks = () => {};
        const checksComplete = new Promise<void>((resolve) => {
          releaseChecks = resolve;
        });
        let checks = 0;
        const query = db.query.bind(db);
        const gatedQuery = vi
          .spyOn(db, "query")
          .mockImplementation(async (statement, client) => {
            const result = await query(statement, client);
            if (client && statement.sql.includes("AS attachment_counts")) {
              if (++checks === 2) releaseChecks();
              await checksComplete;
            }
            return result;
          });
        const filePath = `/api/files/${object}/${recordId}`;
        try {
          const requests = [
            upload(filePath),
            app.request(
              `/api/file-drafts/${draft.id}/attach`,
              {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ recordId, version: draft.version }),
              },
              env,
            ),
          ];
          const responses = await Promise.all(
            requests.map((request) =>
              Promise.resolve(request).finally(releaseChecks),
            ),
          );
          const statuses = await Promise.all(
            responses.map(async (response) => ({
              status: response.status,
              body: await response.json(),
            })),
          );
          expect(checks).toBeGreaterThanOrEqual(2);
          if (maxFiles === 2) {
            expect(
              statuses.map(({ status }) => status),
              JSON.stringify(statuses),
            ).toEqual([201, 200]);
          } else {
            expect(statuses.filter(({ status }) => status < 300)).toHaveLength(
              1,
            );
            expect(statuses.find(({ status }) => status >= 300)).toEqual({
              status: 422,
              body: { error: "Máximo de archivos alcanzado para este campo." },
            });
          }
          const list = await app.request(filePath, {}, env);
          const { data: files } = (await list.json()) as {
            data: { id: string; version: number }[];
          };
          const directRejected = statuses[0].status === 422;
          expect(files).toHaveLength(maxFiles);
          expect(files.filter(({ id }) => id === draft.id)).toHaveLength(
            statuses[1].status === 200 ? 1 : 0,
          );
          expect(objects.size).toBe(directRejected ? 1 : 2);
          expect(store.put).toHaveBeenCalledTimes(2);
          expect(store.delete).toHaveBeenCalledTimes(directRejected ? 1 : 0);

          if (maxFiles === 2) {
            const saved = files.find(({ id }) => id === draft.id)!;
            store.delete.mockRejectedValueOnce(
              new Error("Storage unavailable"),
            );
            const deleted = await app.request(
              `/api/file/${saved.id}`,
              {
                method: "DELETE",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ version: saved.version }),
              },
              env,
            );
            expect(deleted.status).toBe(200);
            expect(objects.size).toBe(2);
            const retried = await db
              .prepare(
                "UPDATE studio_file_deletions SET next_attempt_at=0 WHERE tenant_id=? AND file_id=?",
              )
              .bind(tenant, saved.id)
              .run();
            expect(retried.meta.changes).toBe(1);
            await cleanDeletedAttachmentObjects(env.DB, env.FILES);
            expect(objects.size).toBe(1);
          }
        } finally {
          gatedQuery.mockRestore();
        }
      });
    },
  );
});
