import { checkPublicationWorkflows } from "../../../packages/studio-server/test/publication-workflows";
import { resolve } from "node:path";
import { createStudioApp } from "@savia/studio-server";
import { expect, it } from "vitest";
import { makeConfig } from "../../../packages/studio-shared/src/metadata";
import { migratePostgres } from "../src/postgres/migrations";
import { postgresTestUrl, withPostgresFixture } from "./postgres-fixture";

it.skipIf(!postgresTestUrl)(
  "keeps PostgreSQL records stable across visual publication and tracks scoped sync pages",
  async () => {
    await withPostgresFixture(async (db, connectionString) => {
      await migratePostgres({
        connectionString,
        schema: "savia_core",
        directory: resolve("../../packages/db/postgres"),
        seed: false,
      });
      const tenant = "tenant:908";
      const name = "projects";
      const admin = createStudioApp(tenant, { principalId: "editor" });
      const readerAt = (revision: number) =>
        createStudioApp(tenant, {
          principalId: "reader",
          accessPolicy: {
            principalId: "reader",
            scope: tenant,
            revision,
            grants: [
              {
                id: "page",
                roleId: "reader",
                resource: "page:projects",
                action: "read",
                predicate: { all: true },
                fields: [],
              },
              {
                id: "records",
                roleId: "reader",
                resource: "collection:projects",
                action: "read",
                predicate: {
                  field: "visible",
                  op: "eq",
                  value: { literal: true },
                },
                fields: ["title"],
              },
            ],
          },
        });
      const reader = readerAt(1);
      const request = async (
        path: string,
        method = "GET",
        body?: unknown,
        client = admin,
      ) => {
        const response = await client.request(
          "http://localhost/api" + path,
          {
            method,
            headers: { "Content-Type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          },
          { DB: db } as any,
        );
        const result = (await response.json()) as any;
        expect(response.status, JSON.stringify(result)).toBeLessThan(300);
        return result;
      };
      const { data: object } = await request("/objects", "POST", {
        name,
        label: "Projects",
        config: makeConfig({
          title: { type: "Textbox", label: "Name", config: { unique: true } },
          visible: { type: "Toggle", label: "Visible" },
        }),
      });
      const create = (title: string, visible: boolean) =>
        request("/records/projects", "POST", { title, visible });
      const { data: alpha } = await create("Alpha", true);
      await create("Secret", false);
      await db
        .prepare("INSERT INTO access_revisions(scope,revision) VALUES(?,1)")
        .bind(tenant)
        .run();
      const pull = (cursor = "") =>
        request(
          "/local-sync/pull/projects" +
            (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
          "GET",
          undefined,
          reader,
        );
      const first = await pull();
      expect(first.documents).toMatchObject([
        { id: alpha.id, title: "Alpha", _version: 1 },
      ]);
      expect(first.documents[0]).not.toHaveProperty("visible");
      expect(first.removedIds).toEqual([]);
      const revision = () =>
        db
          .prepare("SELECT revision FROM access_revisions WHERE scope=?")
          .bind(tenant)
          .first<number>("revision");
      const draft = structuredClone(object);
      draft.label = "All projects";
      draft.config.fields.title.label = "Project title";
      expect(
        (await request("/objects/projects/preview", "POST", { object: draft }))
          .data,
      ).toMatchObject({ presentationOnly: true, total: 2, changed: 0 });
      const { data: published } = await request(
        "/objects/projects",
        "PUT",
        draft,
      );
      expect(published.version).toBe(2);
      expect(await revision()).toBe(1);
      expect((await pull(first.cursor)).documents).toEqual([]);
      await request("/local-sync/push/projects", "POST", {
        action: "update",
        mutationId: "offline-project",
        id: alpha.id,
        baseVersion: 1,
        data: { title: "Alpha", visible: false },
      });
      await create("Hidden", false);
      const { data: beta } = await create("Beta", true);
      for (let attempt = 0; attempt < 2; attempt++) {
        const page = await pull(first.cursor);
        expect(page.removedIds).toEqual([alpha.id]);
        expect(page.documents).toMatchObject([
          { id: alpha.id, _version: 2 },
          { id: beta.id, title: "Beta" },
        ]);
        expect(page.documents[0]).not.toHaveProperty("title");
        expect(page.documents[0].deleted_at).toBeTruthy();
      }
      const deliveries = await db
        .prepare(
          "SELECT record_id FROM studio_access_deliveries WHERE principal_id=? AND scope=? AND revision=1 AND object_name=?",
        )
        .bind("reader", tenant, name)
        .all<{ record_id: string }>();
      expect(deliveries.results.map((r) => r.record_id).sort()).toEqual(
        [alpha.id, beta.id].sort(),
      );
      await request("/objects/projects", "PUT", {
        ...published,
        config: makeConfig({ title: published.config.fields.title }),
        migration: { drop: ["visible"] },
      });
      expect(await revision()).toBe(2);
      const revoked = await reader.request(
        "http://localhost/api/local-sync/pull/projects",
        {},
        { DB: db } as any,
      );
      expect(revoked.status).toBe(409);
      expect(await revoked.json()).not.toHaveProperty("documents");
      await request("/objects/projects/restore", "POST", {
        version: 3,
        targetVersion: 1,
      });
      expect(await revision()).toBe(3);
      expect(
        (await request("/records/projects/" + beta.id)).data,
      ).toMatchObject({ title: "Beta", visible: true, _version: 3 });

      // Overlapping first deliveries for a full page must be idempotent even
      // when PostgreSQL has to retry a serializable transaction.
      const currentReader = readerAt(3);
      const sync = (query: string) =>
        request(
          "/local-sync/pull/projects" + query,
          "GET",
          undefined,
          currentReader,
        );
      const { cursor } = await sync("");
      await db
        .prepare(
          `INSERT INTO studio_records(id,tenant_id,object_name,data)
         SELECT 'page-' || n, ?, ?, json_build_object('title', 'Row ' || n, 'visible', true)::text
         FROM generate_series(1,1000) AS page(n)`,
        )
        .bind(tenant, name)
        .run();
      const query = "?limit=1000&cursor=" + encodeURIComponent(cursor);
      const [left, right] = await Promise.all([sync(query), sync(query)]);
      expect(left).toEqual(right);
      expect(left.documents).toHaveLength(1000);
      expect(left.hasMore).toBe(false);
      const count = await db
        .prepare(
          `SELECT count(*) AS n FROM studio_access_deliveries
         WHERE principal_id=? AND scope=? AND revision=3 AND object_name=? AND record_id LIKE 'page-%'`,
        )
        .bind("reader", tenant, name)
        .first<number>("n");
      expect(count).toBe(1000);
    });
  },
);

it.skipIf(!postgresTestUrl)(
  "isolates schema changes from PostgreSQL workflow and collection events",
  async () => {
    await withPostgresFixture(async (db, connectionString) => {
      await migratePostgres({
        connectionString,
        schema: "savia_core",
        directory: resolve("../../packages/db/postgres"),
        seed: false,
      });
      await checkPublicationWorkflows(db as unknown as D1Database, true);
    });
  },
);
