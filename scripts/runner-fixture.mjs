import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { listRunnerJobs } from "../apps/companion/src/runner-api";
import { OpenAPIHono } from "@hono/zod-openapi";
import { registerCompanionRunnerRoutes } from "../apps/api/src/companion-runner/routes";
import {
  authenticateRunnerCredential,
  createRunnerCredential,
} from "../apps/api/src/companion-runner/credentials";

export async function isolatedRunnerFixture(expectExpiry = true, workspace) {
  const sql = new DatabaseSync(":memory:");
  sql.exec(SAVIA_TEST_MIGRATIONS);
  const db = {
    prepare(query) {
      const statement = sql.prepare(query);
      let params = [];
      return {
        bind(...values) {
          params = values;
          return this;
        },
        async first() {
          return statement.get(...params) ?? null;
        },
        async all() {
          return {
            results: statement.all(...params),
            success: true,
            meta: { changes: 0 },
          };
        },
        async run() {
          return { results: [], success: true, meta: statement.run(...params) };
        },
      };
    },
    async batch(statements) {
      return Promise.all(statements.map((statement) => statement.all()));
    },
  };
  const app = new OpenAPIHono();
  app.use("*", async (c, next) => {
    const actor = await authenticateRunnerCredential(c.req.raw, db).catch(
      () => null,
    );
    if (!actor) return c.body(null, 401);
    c.set("actor", actor);
    await next();
  });
  registerCompanionRunnerRoutes(
    app,
    db,
    {
      authorize: ({ kind }) => kind === "diagnostic",
    },
    workspace,
  );
  const origin = "http://127.0.0.1:8787";
  const send = (url, init) => app.request(url, init);
  const accounts = [];
  const screens = ["my-day", "pages"];
  for (const [index, screen] of screens.entries()) {
    const id = "synthetic-" + index,
      tenant = index + 101,
      scope = "tenant:" + tenant,
      plugin = "custom.personal-" + screen;
    const now = new Date().toISOString();
    sql
      .prepare(
        "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at,kind) VALUES(?,?,?,1,?,?,'commercial')",
      )
      .run(tenant, id, id, now, now);
    sql
      .prepare(
        "INSERT INTO identity_principal(id,issuer,subject,email,display_name,created_at,updated_at) VALUES(?,'test',?,?,?,?,?)",
      )
      .run(id, id, id + "@example.test", id, now, now);
    sql
      .prepare(
        "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES(?,?,?,'viewer',1,?,?)",
      )
      .run(id, id, tenant, now, now);
    sql
      .prepare(
        "UPDATE studio_extension_installations SET enabled=(id=?) WHERE tenant_id=?",
      )
      .run(plugin, scope);
    const old = await createRunnerCredential(db, id);
    const { token, expiresAt } = await createRunnerCredential(db, id);
    const invalid = await send(origin + "/v1/companion/runner/jobs", {
      headers: { authorization: "Bearer " + old.token },
    });
    assert.equal(invalid.status, 401);
    const inventory = await listRunnerJobs(origin, token, send);
    assert.deepEqual(inventory.sections, [screen]);
    assert.equal(
      inventory.credentialExpiresAt,
      expectExpiry ? expiresAt : undefined,
    );
    accounts.push(token);
  }
  return { sql, origin, send, accounts };
}
