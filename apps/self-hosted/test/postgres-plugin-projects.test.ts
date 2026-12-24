import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { registerDialect } from "@savia/db/dialect";
import { postgresDialect } from "@savia/db/postgres-dialect";
import { createStudioApp } from "@savia/studio-server";
import { expect, it } from "vitest";
import {
  createDraftPatch,
  fingerprint,
} from "../../../packages/studio-shared/src/plugin-draft-diff";
import { migratePostgres } from "../src/postgres/migrations";
import { postgresTestUrl, withPostgresFixture } from "./postgres-fixture";

it.skipIf(!postgresTestUrl)(
  "serializes competing visual saves and restores a private diff on native PostgreSQL",
  async () => {
    await withPostgresFixture(async (db, connectionString) => {
      registerDialect(db, postgresDialect);
      await migratePostgres({
        connectionString,
        schema: "savia_core",
        directory: resolve("../../packages/db/postgres"),
        seed: false,
      });
      const tenant = "visual-studio";
      const app = createStudioApp(tenant, {
        principalId: "designer",
        canManageExtension: () => true,
      });
      const path = "/api/plugin-projects/" + randomUUID();
      const put = (body: unknown) =>
        app.request(
          path,
          {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
          { DB: db },
        );
      const read = async (suffix = "") => {
        const response = await app.request(path + suffix, {}, { DB: db });
        const body = (await response.json()) as { data: unknown };
        expect(response.status, JSON.stringify(body)).toBe(200);
        return body.data;
      };
      const files = {
        "entry.tsx":
          "export function render() { return <h2>Tasks</h2>; }\n" +
          "// unchanged source\n".repeat(40),
        "savia-extension.json": "{}",
        "store.json": "{}",
        "preview.json": "{}",
      };
      const changed = {
        ...files,
        "entry.tsx": files["entry.tsx"].replace("Tasks", "Team tasks"),
      };
      const patch = await createDraftPatch(files, changed);
      const pendingProposal = {
        visual: true,
        message: "Edit title",
        provider: "companion-runner",
        patch,
      };
      const base = { files, history: [], provider: "companion-runner" };
      const created = await put({ ...base, version: 0 });
      expect(created.status, await created.text()).toBe(200);
      const staged = await put({ ...base, version: 1, pendingProposal });
      expect(staged.status, await staged.text()).toBe(200);
      expect(await read()).toMatchObject({
        files,
        version: 2,
        pendingProposal,
      });
      expect(await read("/revisions")).toHaveLength(1);
      const accept = () =>
        put({
          version: 2,
          patch,
          history: [],
          revisionOrigin: "visual",
          pendingProposal: null,
        });
      const results = await Promise.all([accept(), accept()]);
      expect(results.map((response) => response.status).sort()).toEqual([
        200, 409,
      ]);
      const draft = await read();
      expect(draft).toMatchObject({ version: 3, files: changed });
      expect(draft).not.toHaveProperty("pendingProposal");
      const restored = await put({
        version: 3,
        restoreVersion: 1,
        restoreHash: await fingerprint(files),
      });
      expect(restored.status, await restored.text()).toBe(200);
      expect(await read()).toMatchObject({ version: 4, files });
      expect(await read("/revisions")).toMatchObject([
        { version: 4, origin: "restore", restoredFrom: 1 },
        { version: 3, origin: "visual", kind: "diff" },
        { version: 1, origin: "initial", kind: "base" },
      ]);
      expect(await read("/revisions/3")).toMatchObject({ files: changed });
      const published = await db
        .prepare("SELECT id FROM plugin_store_artifacts WHERE tenant_id = ?")
        .bind(tenant)
        .first();
      expect(published).toBeNull();
    });
  },
  120_000,
);
