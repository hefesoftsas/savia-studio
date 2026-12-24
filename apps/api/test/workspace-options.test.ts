import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppActor } from "../src/auth/types";
import type { RealtimeHubClient } from "../src/realtime/hub-client";
import { createApp } from "../src/app";
import { createRunnerCredential } from "../src/companion-runner/credentials";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([left], [right]) => left.localeCompare(right));

beforeAll(async () => {
  for (const [, sql] of migrations) {
    for (const statement of sql.split("--> statement-breakpoint")) {
      const normalized = statement.replace(/^--.*$/gm, "").trim();
      if (normalized) await env.DB.exec(normalized.replace(/\s+/g, " "));
    }
  }
  for (const tenantId of [9471, 9472]) {
    await env.DB.prepare(
      "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at) VALUES (?,?,?,1,'2026-09-05','2026-09-05')",
    )
      .bind(tenantId, `workspace-${tenantId}`, `Workspace ${tenantId}`)
      .run();
  }
  const defaults = await env.DB.prepare(
    "SELECT enabled FROM studio_extension_installations WHERE tenant_id='tenant:9471' AND id LIKE 'custom.personal-%'",
  ).all();
  expect(defaults.results).toHaveLength(5);
  expect(defaults.results.every((row) => row.enabled === 0)).toBe(true);
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=1 WHERE tenant_id IN ('tenant:9471','tenant:9472') AND id LIKE 'custom.personal-%' AND id!='custom.personal-office-suite'",
  ).run();
  for (const [id, tenantId, role] of [
    ["admin", 9471, "tenant_admin"],
    ["viewer", 9471, "viewer"],
    ["other", 9472, "viewer"],
  ] as const) {
    await env.DB.prepare(
      "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'savia:test',?,?,?,1,'2026-09-05','2026-09-05')",
    )
      .bind(id, id, `${id}@example.test`, id)
      .run();
    await env.DB.prepare(
      "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES (?,?,?,?,1,'2026-09-05','2026-09-05')",
    )
      .bind(id, id, tenantId, role)
      .run();
  }
  await env.DB.prepare(
    "INSERT INTO access_roles(id,scope,name,label) VALUES ('recording-reviewers','tenant:9471','reviewers','Reviewers')",
  ).run();
});

function appFor(
  id: string,
  realtime?: RealtimeHubClient,
  db: D1Database = env.DB,
  globalRoles: AppActor["globalRoles"] = [],
  platform = false,
) {
  const tenantId = id === "other" ? 9472 : 9471;
  const actor = {
    principal: { id, isActive: true },
    globalRoles: platform ? ["platform_admin"] : globalRoles,
    memberships: [
      {
        tenantId,
        isActive: true,
        role: id === "admin" ? "tenant_admin" : "viewer",
      },
    ],
  } as AppActor;
  return createApp(
    db,
    env.DOCUMENTS,
    undefined,
    { authenticate: async () => actor },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    realtime,
  );
}

function dbAfterWorkspaceRoleLookup(afterLookup: () => Promise<void>) {
  const db = new Proxy(env.DB, {
    get(target, property) {
      if (property !== "prepare") {
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (query: string) => {
        const statement = target.prepare(query);
        if (!query.includes("SELECT id,label,legacy_role AS")) return statement;
        const wrap = (statementTarget: D1PreparedStatement) =>
          new Proxy(statementTarget, {
            get(statementTarget, statementProperty) {
              if (statementProperty === "bind") {
                return (...values: unknown[]) =>
                  wrap(statementTarget.bind(...values));
              }
              if (statementProperty === "all") {
                return async () => {
                  const result = await statementTarget.all();
                  await afterLookup();
                  return result;
                };
              }
              const value = Reflect.get(
                statementTarget,
                statementProperty,
                statementTarget,
              );
              return typeof value === "function"
                ? value.bind(statementTarget)
                : value;
            },
          });
        return wrap(statement);
      };
    },
  }) as D1Database;
  return db;
}

const current = "/v1/workspace-options";
const defaultModules = {
  "my-day": "2.1.0",
  "companion-recordings": "2.1.0",
  pages: "2.1.0",
  bookings: "2.1.0",
};
const config = "/v1/tenants/9471/workspace-options";
const patch = (enabled: boolean, roleIds: string[] | null) => ({
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ enabled, roleIds }),
});

const patchWithExpected = (
  enabled: boolean,
  roleIds: string[] | null,
  expectedRule: { enabled: boolean; roleIds: string[] | null },
) => ({
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ enabled, roleIds, expectedRule }),
});

it("rejects stale edits while comparing saved role IDs as a set", async () => {
  const admin = appFor("admin");
  await env.DB.prepare(
    "INSERT OR REPLACE INTO workspace_options(tenant_id,option_id,enabled,role_ids) VALUES (9471,'pages',1,'[\"recording-reviewers\",\"builtin:tenant:9471:platform_admin\"]')",
  ).run();

  const accepted = await admin.request(
    config + "/pages",
    patchWithExpected(false, null, {
      enabled: true,
      roleIds: ["builtin:tenant:9471:platform_admin", "recording-reviewers"],
    }),
  );
  expect(accepted.status).toBe(200);

  const stale = await admin.request(
    config + "/pages",
    patchWithExpected(true, null, {
      enabled: true,
      roleIds: ["recording-reviewers", "builtin:tenant:9471:platform_admin"],
    }),
  );
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({
    error: { code: "WORKSPACE_OPTION_CONFLICT" },
  });
  expect(
    await env.DB.prepare(
      "SELECT enabled,role_ids FROM workspace_options WHERE tenant_id=9471 AND option_id='pages'",
    ).first(),
  ).toEqual({ enabled: 0, role_ids: null });
});

it("allows only one concurrent save based on the default rule", async () => {
  const admin = appFor("admin");
  await env.DB.prepare(
    "DELETE FROM workspace_options WHERE tenant_id=9471 AND option_id='companion-recordings'",
  ).run();
  const expectedRule = { enabled: true, roleIds: null };

  const [first, second] = await Promise.all([
    admin.request(
      config + "/companion-recordings",
      patchWithExpected(false, null, expectedRule),
    ),
    admin.request(
      config + "/companion-recordings",
      patchWithExpected(true, ["recording-reviewers"], expectedRule),
    ),
  ]);
  const statuses = [first.status, second.status].sort();
  expect(statuses).toEqual([200, 409]);
  const winner = first.status === 200 ? 0 : 1;
  const stored = await env.DB.prepare(
    "SELECT enabled,role_ids FROM workspace_options WHERE tenant_id=9471 AND option_id='companion-recordings'",
  ).first<{ enabled: number; role_ids: string | null }>();
  expect(stored).toEqual(
    winner === 0
      ? { enabled: 0, role_ids: null }
      : { enabled: 1, role_ids: '["recording-reviewers"]' },
  );
});

it.each([
  {
    name: "guarded update",
    optionId: "pages",
    seed: "INSERT OR REPLACE INTO workspace_options(tenant_id,option_id,enabled,role_ids) VALUES (9471,'pages',0,NULL)",
    expectedRule: { enabled: false, roleIds: null },
    expectedRuleField: true,
  },
  {
    name: "first-time guarded insert",
    optionId: "companion-recordings",
    seed: "DELETE FROM workspace_options WHERE tenant_id=9471 AND option_id='companion-recordings'",
    expectedRule: { enabled: true, roleIds: null },
    expectedRuleField: true,
  },
  {
    name: "legacy upsert",
    optionId: "bookings",
    seed: "INSERT OR REPLACE INTO workspace_options(tenant_id,option_id,enabled,role_ids) VALUES (9471,'bookings',0,NULL)",
    expectedRule: undefined,
    expectedRuleField: false,
  },
])(
  "rejects a role deleted after lookup in $name",
  async ({ optionId, seed, expectedRule, expectedRuleField }) => {
    await env.DB.prepare(
      "INSERT INTO access_roles(id,scope,name,label) VALUES ('workspace-option-race','tenant:9471','workspace_option_race','Workspace option race')",
    ).run();
    await env.DB.prepare(seed).run();
    let deletionCount = 0;
    const published: Array<Record<string, unknown>> = [];
    const realtime: RealtimeHubClient = {
      publish(_room, event) {
        published.push(event);
      },
      async issue() {
        return { ticket: "ticket", expiresAt: new Date().toISOString() };
      },
      async forward() {
        return new Response(null, { status: 204 });
      },
    };
    const racingDb = dbAfterWorkspaceRoleLookup(async () => {
      deletionCount += 1;
      if (deletionCount === 1) {
        await env.DB.prepare(
          "DELETE FROM access_roles WHERE scope='tenant:9471' AND id='workspace-option-race'",
        ).run();
      }
    });
    const admin = appFor("admin", realtime, racingDb);

    const body = {
      enabled: true,
      roleIds: ["workspace-option-race"],
      ...(expectedRuleField ? { expectedRule } : {}),
    };
    const response = await admin.request(config + `/${optionId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: { code: "INVALID_WORKSPACE_OPTION_ROLE" },
    });
    expect(published).toEqual([]);
    expect(deletionCount).toBe(1);
    expect(
      await env.DB.prepare(
        "SELECT id FROM access_roles WHERE scope='tenant:9471' AND id='workspace-option-race'",
      ).first(),
    ).toBeNull();
    expect(
      await env.DB.prepare(
        "SELECT enabled,role_ids FROM workspace_options WHERE tenant_id=9471 AND option_id=?",
      )
        .bind(optionId)
        .first(),
    ).toEqual(
      optionId === "companion-recordings"
        ? null
        : { enabled: 0, role_ids: null },
    );
  },
);

it("publishes safe settings hints to tenant and platform rooms only after a saved update", async () => {
  const published: Array<{ room: string; event: Record<string, unknown> }> = [];
  const realtime: RealtimeHubClient = {
    publish(room, event) {
      published.push({ room, event });
    },
    async issue() {
      return { ticket: "ticket", expiresAt: new Date().toISOString() };
    },
    async forward() {
      return new Response(null, { status: 204 });
    },
  };
  const admin = appFor("admin", realtime);
  const viewer = appFor("viewer", realtime);

  expect(
    (await viewer.request(config + "/pages", patch(false, null))).status,
  ).toBe(403);
  expect(
    (
      await admin.request(
        config + "/pages",
        patch(true, ["builtin:tenant:9472:viewer"]),
      )
    ).status,
  ).toBe(422);
  expect(published).toEqual([]);

  expect(
    (await admin.request(config + "/bookings", patch(false, null))).status,
  ).toBe(200);
  expect(published).toEqual([
    {
      room: "tenant:9471",
      event: {
        topic: "settings",
        type: "updated",
        collection: "workspace-options",
      },
    },
    {
      room: "tenant:0",
      event: {
        topic: "settings",
        type: "updated",
        collection: "workspace-options",
      },
    },
  ]);
});

it("evaluates each option against its tenant and the member's enabled roles", async () => {
  const admin = appFor("admin");
  const viewer = appFor("viewer");
  const other = appFor("other");
  expect((await viewer.request(current)).status).toBe(200);
  expect(
    (await viewer.request(config + "/pages", patch(false, null))).status,
  ).toBe(403);
  expect((await other.request(config)).status).toBe(403);
  expect(
    (
      await admin.request(
        config + "/pages",
        patch(true, ["builtin:tenant:9472:viewer"]),
      )
    ).status,
  ).toBe(422);
  expect(
    (await admin.request(config + "/bookings", patch(false, null))).status,
  ).toBe(200);
  expect(
    (
      await admin.request(
        config + "/pages",
        patch(true, ["builtin:tenant:9471:viewer"]),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await admin.request(
        config + "/companion-recordings",
        patch(true, ["recording-reviewers"]),
      )
    ).status,
  ).toBe(200);

  const availability = async (app: OpenAPIHono) =>
    (await (await app.request(current)).json<{ data: unknown }>()).data;
  expect(await availability(viewer)).toEqual({
    moduleVersions: { "my-day": "2.1.0", pages: "2.1.0" },
    "my-day": true,
    bookingTenantIds: [],
    pages: true,
    "companion-recordings": false,
  });
  expect(await availability(admin)).toEqual({
    moduleVersions: { "my-day": "2.1.0" },
    "my-day": true,
    bookingTenantIds: [],
    pages: false,
    "companion-recordings": false,
  });
  expect(await availability(other)).toEqual({
    moduleVersions: defaultModules,
    "my-day": true,
    bookingTenantIds: [9472],
    bookingModuleVersions: { 9472: "2.1.0" },
    pages: true,
    "companion-recordings": true,
  });

  await env.DB.prepare(
    "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES ('tenant:9471','viewer','recording-reviewers')",
  ).run();
  expect(await availability(viewer)).toMatchObject({
    "companion-recordings": true,
  });
  await env.DB.prepare(
    "UPDATE access_roles SET enabled=0 WHERE id='recording-reviewers'",
  ).run();
  expect(await availability(viewer)).toMatchObject({
    "companion-recordings": false,
  });
});

it("limits Runner sections to installed modules, deployment settings and the current member's roles", async () => {
  await env.DB.prepare(
    "DELETE FROM workspace_options WHERE tenant_id=9471",
  ).run();
  const args: Parameters<typeof createApp> = [env.DB, env.DOCUMENTS];
  let selectedWorkspace: number | undefined;
  args[25] = {
    enabled: true,
    configuration: {
      activeTenantFor: async () => selectedWorkspace,
      effectiveConfigurationFor: async () => ({
        apiKey: "unused",
        model: "test/summary",
      }),
    },
  };
  const app = createApp(...args);
  const { token } = await createRunnerCredential(env.DB, "viewer");
  const other = await createRunnerCredential(env.DB, "other");
  const jobs = "/v1/companion/runner/jobs";
  const request = (path: string, key = token, slug?: string, server = app) =>
    server.request(path, {
      headers: {
        authorization: "Bearer " + key,
        ...(slug ? { "x-savia-tenant-slug": slug } : {}),
      },
    });
  const sections = async (key = token, slug?: string, server = app) => {
    const response = await request(jobs + "?sections=1", key, slug, server);
    expect(response.status).toBe(200);
    return (await response.json<{ sections: string[] }>()).sections;
  };
  const all = ["my-day", "pages", "bookings", "companion-recordings"];
  expect(await sections()).toEqual(all);
  selectedWorkspace = 9472;
  expect(await sections()).toEqual([]);
  expect(await sections(token, "workspace-9471")).toEqual(all);
  selectedWorkspace = undefined;
  expect(
    (await request(jobs + "?sections=1", token, "workspace-9472")).status,
  ).toBe(403);
  expect(await (await request(jobs)).json()).toEqual({ data: [] });
  expect((await request(current)).ok).toBe(false);
  expect(await sections(token, undefined, createApp(env.DB))).toEqual(
    all.slice(0, 3),
  );
  const admin = appFor("admin");
  for (const id of all) {
    const toggle = (enabled: boolean) =>
      admin.request("/v1/studio/9471/api/extensions/custom.personal-" + id, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
    expect((await toggle(false)).status).toBe(200);
    try {
      expect(await sections()).toEqual(all.filter((section) => section !== id));
      expect(await sections(other.token)).toEqual(all);
    } finally {
      expect((await toggle(true)).status).toBe(200);
    }
    expect(await sections()).toEqual(all);
  }
  expect(
    (
      await admin.request(
        config + "/pages",
        patch(true, ["builtin:tenant:9471:platform_admin"]),
      )
    ).status,
  ).toBe(200);
  expect(await sections()).not.toContain("pages");
  expect(await sections(other.token)).toEqual(all);
  await env.DB.prepare(
    "DELETE FROM workspace_options WHERE tenant_id=9471",
  ).run();
});

it("keeps personal screen installations independent and tenant scoped", async () => {
  await env.DB.prepare(
    "DELETE FROM workspace_options WHERE tenant_id=9471",
  ).run();
  const viewer = appFor("viewer");
  const admin = appFor("admin");
  const read = async (app: OpenAPIHono) =>
    (await (await app.request(current)).json<{ data: unknown }>()).data;
  const inventory = await admin.request("/v1/studio/9471/api/plugin-store");
  const { data: plugins } = await inventory.json<{
    data: {
      manifest: { id: string };
      declarations: { personalScreen: string };
    }[];
  }>();
  expect(plugins).toHaveLength(5);
  for (const plugin of plugins) {
    expect(plugin.manifest.id).toBe(
      `custom.personal-${plugin.declarations.personalScreen}`,
    );
  }
  const defaults = {
    moduleVersions: defaultModules,
    "my-day": true,
    pages: true,
    "companion-recordings": true,
    bookingTenantIds: [9471],
    bookingModuleVersions: { 9471: "2.1.0" },
  };
  expect(await read(viewer)).toEqual(defaults);
  for (const enabled of [true, false]) {
    const response = await admin.request(
      "/v1/studio/9471/api/extensions/custom.personal-office-suite",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      },
    );
    expect(response.status).toBe(200);
    expect(await read(viewer)).toEqual(
      enabled
        ? {
            ...defaults,
            moduleVersions: { ...defaultModules, "office-suite": "2.1.0" },
          }
        : defaults,
    );
  }
  for (const screen of [
    "my-day",
    "pages",
    "companion-recordings",
    "bookings",
  ]) {
    const update = async (enabled: boolean) => {
      const response = await admin.request(
        `/v1/studio/9471/api/extensions/custom.personal-${screen}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled }),
        },
      );
      expect(response.status, await response.text()).toBe(200);
    };
    await update(false);
    expect(await read(viewer)).toEqual({
      ...defaults,
      moduleVersions: Object.fromEntries(
        Object.entries(defaultModules).filter(([id]) => id !== screen),
      ),
      ...(screen === "bookings"
        ? { bookingTenantIds: [], bookingModuleVersions: undefined }
        : { [screen]: false }),
    });
    expect(await read(appFor("other"))).toEqual({
      ...defaults,
      bookingTenantIds: [9472],
      bookingModuleVersions: { 9472: "2.1.0" },
    });
    await update(true);
    expect(await read(viewer)).toEqual(defaults);
  }
  const result = await admin.request("/v1/studio/9471/api/plugin-store/bulk", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "delete", ids: ["custom.personal-my-day"] }),
  });
  expect(result.status, await result.text()).toBe(200);
  expect(await read(viewer)).toEqual({
    ...defaults,
    "my-day": false,
    moduleVersions: { ...defaultModules, "my-day": undefined },
  });
});

it("selects only the enabled workspace's installed module version and keeps role restrictions", async () => {
  const db = env.DB;
  const id = "custom.personal-pages";
  const tenant = "tenant:9471";
  const read = async (principal: "viewer" | "other") =>
    (
      await (
        await appFor(principal).request(current)
      ).json<{
        data: { pages: boolean; moduleVersions?: Record<string, string> };
      }>()
    ).data;
  const versions = ["2.2.0", "2.3.0"];
  try {
    await db
      .prepare(
        "DELETE FROM workspace_options WHERE tenant_id=9471 AND option_id='pages'",
      )
      .run();
    for (const version of versions) {
      await db
        .prepare(
          `INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,entry_js,store_json,sha256,size_bytes)
    SELECT tenant_id,id,?,json_set(manifest,'$.version',?),entry_js,store_json,sha256,size_bytes FROM plugin_store_artifacts WHERE tenant_id=? AND id=? AND version='2.1.0'`,
        )
        .bind(version, version, tenant, id)
        .run();
    }
    expect((await read("viewer")).moduleVersions?.pages).toBe("2.1.0");
    for (const version of versions) {
      await db
        .prepare(
          "UPDATE studio_extension_installations SET version=?,enabled=1 WHERE tenant_id=? AND id=?",
        )
        .bind(version, tenant, id)
        .run();
      expect((await read("viewer")).moduleVersions?.pages).toBe(version);
      expect((await read("other")).moduleVersions).toEqual(defaultModules);
    }
    await db
      .prepare(
        "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id=? AND id=?",
      )
      .bind(tenant, id)
      .run();
    expect((await read("viewer")).moduleVersions?.pages).toBeUndefined();
    await db
      .prepare(
        "UPDATE studio_extension_installations SET enabled=1 WHERE tenant_id=? AND id=?",
      )
      .bind(tenant, id)
      .run();
    await db
      .prepare(
        "INSERT INTO workspace_options(tenant_id,option_id,enabled,role_ids) VALUES (9471,'pages',1,'[]')",
      )
      .run();
    const restricted = await read("viewer");
    expect(restricted.pages).toBe(false);
    expect(restricted.moduleVersions?.pages).toBeUndefined();
  } finally {
    await db
      .prepare(
        "DELETE FROM workspace_options WHERE tenant_id=9471 AND option_id='pages'",
      )
      .run();
    await db
      .prepare(
        "UPDATE studio_extension_installations SET version='2.1.0',enabled=1 WHERE tenant_id=? AND id=?",
      )
      .bind(tenant, id)
      .run();
    for (const version of versions)
      await db
        .prepare(
          "DELETE FROM plugin_store_artifacts WHERE tenant_id=? AND id=? AND version=?",
        )
        .bind(tenant, id, version)
        .run();
  }
});

it("resolves booking releases for each accessible organization on a shared host", async () => {
  const app = appFor("admin", undefined, env.DB, ["platform_admin"]);
  const id = "custom.personal-bookings";
  const read = async (url = current) =>
    (
      await (
        await app.request(url)
      ).json<{
        data: {
          bookingTenantIds: number[];
          bookingModuleVersions?: Record<string, string>;
          moduleVersions?: Record<string, string>;
        };
      }>()
    ).data;
  try {
    await env.DB.prepare(
      `INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,entry_js,store_json,sha256,size_bytes)
      SELECT tenant_id,id,'2.2.0',json_set(manifest,'$.version','2.2.0'),entry_js,store_json,sha256,size_bytes FROM plugin_store_artifacts WHERE tenant_id='tenant:9472' AND id=? AND version='2.1.0'`,
    )
      .bind(id)
      .run();
    await env.DB.prepare(
      "UPDATE studio_extension_installations SET version='2.2.0' WHERE tenant_id='tenant:9472' AND id=?",
    )
      .bind(id)
      .run();
    expect((await read()).bookingModuleVersions).toMatchObject({
      9471: "2.1.0",
      9472: "2.2.0",
    });
    const scoped = await read(current + "?tenantId=9472");
    expect(scoped.moduleVersions?.bookings).toBe("2.2.0");
    expect(scoped.bookingModuleVersions).toBeUndefined();
    await env.DB.prepare(
      "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id='tenant:9472' AND id=?",
    )
      .bind(id)
      .run();
    const remaining = await read();
    expect(remaining.bookingModuleVersions?.[9471]).toBe("2.1.0");
    expect(remaining.bookingModuleVersions?.[9472]).toBeUndefined();
    expect(remaining.bookingTenantIds).not.toContain(9472);
  } finally {
    await env.DB.prepare(
      "UPDATE studio_extension_installations SET enabled=1,version='2.1.0' WHERE tenant_id='tenant:9472' AND id=?",
    )
      .bind(id)
      .run();
    await env.DB.prepare(
      "DELETE FROM plugin_store_artifacts WHERE tenant_id='tenant:9472' AND id=? AND version='2.2.0'",
    )
      .bind(id)
      .run();
  }
});

it("bounds availability reads by membership or explicit tenant on a large host", async () => {
  await env.DB.prepare(
    `WITH RECURSIVE ids(id) AS (
       VALUES(100000) UNION ALL SELECT id+1 FROM ids WHERE id<101999
     ) INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at)
       SELECT id,'other-'||id,'Other '||id,1,'2026-09-05','2026-09-05' FROM ids`,
  ).run();
  await env.DB.prepare(
    "DELETE FROM workspace_options WHERE tenant_id IN (9471,9472)",
  ).run();
  let reads = 0;
  const db = new Proxy(env.DB, {
    get(target, key) {
      if (key === "batch")
        return async (statements: D1PreparedStatement[]) => {
          const results = await target.batch(statements);
          reads += results.reduce((n, r) => n + r.meta.rows_read, 0);
          return results;
        };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const member = appFor("viewer", undefined, db);
  const platform = appFor("admin", undefined, db, [], true);
  const read = async (app: OpenAPIHono, tenantId?: number) => {
    reads = 0;
    const res = await app.request(
      current + (tenantId ? `?tenantId=${tenantId}` : ""),
    );
    expect(res.status).toBe(200);
    const { data } = await res.json<{ data: { bookingTenantIds: number[] } }>();
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThan(50);
    return data;
  };
  expect((await read(member)).bookingTenantIds).toEqual([9471]);
  expect((await read(member, 9471)).bookingTenantIds).toEqual([9471]);
  expect(await read(member, 9472)).toEqual({
    bookingTenantIds: [],
    pages: false,
    "my-day": false,
    "companion-recordings": false,
  });
  expect((await read(platform, 9472)).bookingTenantIds).toEqual([9472]);
  expect((await read(platform, 101999)).bookingTenantIds).toEqual([]);
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=1 WHERE tenant_id='tenant:101999' AND id='custom.personal-bookings'",
  ).run();
  const all = await (
    await platform.request(current)
  ).json<{ data: { bookingTenantIds: number[] } }>();
  expect(all.data.bookingTenantIds).toEqual(
    expect.arrayContaining([9471, 9472, 101999]),
  );
  await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=101999").run();
  expect(await read(platform, 101999)).toEqual({
    bookingTenantIds: [],
    pages: false,
    "my-day": false,
    "companion-recordings": false,
  });
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE principal_id='viewer'",
  ).run();
  expect(await read(member, 9471)).toEqual({
    bookingTenantIds: [],
    pages: false,
    "my-day": false,
    "companion-recordings": false,
  });
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=1 WHERE principal_id='viewer'",
  ).run();
});

it("includes platform workspace releases only for local administrators", async () => {
  const local = {
    SAVIA_API_RESOURCE: "http://127.0.0.1:8787",
    SAVIA_OAUTH_ISSUER: "http://localhost:8788",
  };
  const read = async (platform: boolean, bindings?: typeof local) => {
    const response = await appFor(
      "admin",
      undefined,
      env.DB,
      [],
      platform,
    ).request(current, {}, bindings);
    expect(response.status).toBe(200);
    return (await response.json<{ data: { bookingTenantIds: number[] } }>())
      .data.bookingTenantIds;
  };
  const id = "custom.personal-bookings";
  try {
    await env.DB.prepare(
      "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) SELECT 'tenant:0',id,version,manifest,store_json,entry_js,sha256,size_bytes FROM personal_screen_defaults WHERE id=?",
    )
      .bind(id)
      .run();
    await env.DB.prepare(
      "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) SELECT 'tenant:0',id,version,manifest,1 FROM personal_screen_defaults WHERE id=?",
    )
      .bind(id)
      .run();
    expect(await read(true, local)).toContain(0);
    expect(await read(false, local)).not.toContain(0);
    expect(await read(true)).not.toContain(0);
    expect(
      await read(true, { ...local, SAVIA_OAUTH_ISSUER: "https://example.org" }),
    ).not.toContain(0);
  } finally {
    await env.DB.prepare(
      "DELETE FROM studio_extension_installations WHERE tenant_id='tenant:0' AND id=?",
    )
      .bind(id)
      .run();
    await env.DB.prepare(
      "DELETE FROM plugin_store_artifacts WHERE tenant_id='tenant:0' AND id=?",
    )
      .bind(id)
      .run();
  }
});
