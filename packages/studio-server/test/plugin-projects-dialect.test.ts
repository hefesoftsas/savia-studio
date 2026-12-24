import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { registerDialect } from "@savia/db/dialect";
import { postgresDialect } from "@savia/db/postgres-dialect";
import { registerPluginProjects } from "../src/plugin-projects";
import type { Env } from "../src/context";

describe("PostgreSQL project reference guards", () => {
  it.each([0, 1])(
    "guards the transaction with a single bound JSON input for version %s",
    async (version) => {
      const writes: Array<{ sql: string; parameters: unknown[] }> = [];
      const files = {
        "entry.tsx": "export default () => <main />;",
        "savia-extension.json": "{}",
        "store.json": "{}",
        "preview.json": "{}",
      };
      let batches = 0;
      const db = {
        prepare(sql: string) {
          return {
            bind(...parameters: unknown[]) {
              return {
                sql,
                parameters,
                async all() {
                  return { results: [] };
                },
                async first() {
                  if (sql.startsWith("SELECT * FROM plugin_authoring_projects"))
                    return {
                      id: "a3e6b43c-3cf0-4d3b-91fb-f5b3a087d001",
                      files: JSON.stringify(files),
                      history: "[]",
                      version: 1,
                      updated_at: "2026-01-01T00:00:00Z",
                    };
                  return null;
                },
              };
            },
          };
        },
        async batch(statements: typeof writes) {
          batches++;
          writes.push(...statements);
          return statements.map(() => ({ meta: { changes: 1 } }));
        },
      } as unknown as D1Database;
      registerDialect(db, postgresDialect);
      const app = new Hono<Env>();
      app.use("*", async (c, next) => {
        c.set("tenant", "tenant");
        c.set("principalId", "owner");
        await next();
      });
      registerPluginProjects(app, { canManageExtension: () => true });
      const response = await app.request(
        "/api/plugin-projects/a3e6b43c-3cf0-4d3b-91fb-f5b3a087d001",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            files,
            history: [],
            version,
            installedEditorExtensions: [],
          }),
        },
        { DB: db },
      );
      expect(response.status).toBe(200);
      expect(batches).toBe(1);
      const guard = writes.find(({ sql }) =>
        sql.includes("INSERT INTO studio_write_guards"),
      );
      expect(guard).toBeDefined();
      const { sql, parameters } = guard!;
      expect(sql).not.toContain("json_extract");
      expect(sql).toContain("json_array_elements");
      expect(sql).toContain("SELECT ? AS references_json");
      expect(sql).toContain("'installationId'");
      // JSONPath predicates also contain question marks inside SQL literals.
      const withoutLiterals = sql.replace(/'(?:[^']|'')*'/g, "''");
      expect(withoutLiterals.match(/\?/g)).toHaveLength(parameters.length);
      expect(parameters.slice(-4)).toEqual(["[]", "tenant", "owner", 0]);
    },
  );
});
