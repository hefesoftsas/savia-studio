import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { makeConfig } from "@savia/studio-shared/metadata";
import { fixture, base, catalog, mcpResult as rpc } from "./tenant-mcp-fixture";

const plugin = "custom.projects";
const uiPlugin = "custom.dashboard";
const manifest = (id: string, version: string) =>
  JSON.stringify({
    format: "savia.extension",
    formatVersion: 1,
    id,
    version,
    label: id,
    description: "Test plugin",
    apiVersion: 1,
  });

async function install(id: string, version: string, store: unknown) {
  const json = manifest(id, version);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) VALUES ('tenant:9471',?,?,?,?,'export default {}','test',17)",
    ).bind(
      id,
      version,
      json,
      store === undefined ? null : JSON.stringify(store),
    ),
    env.DB.prepare(
      "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) VALUES ('tenant:9471',?,?,?,1) ON CONFLICT(tenant_id,id) DO UPDATE SET version=excluded.version,manifest=excluded.manifest,enabled=1",
    ).bind(id, version, json),
  ]);
}
const projectStore = {
  format: "savia.store",
  formatVersion: 1,
  screens: [
    { id: "projects", path: "projects", label: "Projects", object: "projects" },
    {
      id: "hidden",
      path: "hidden",
      label: "Hidden",
      object: "private_data",
      hidden: true,
    },
    {
      id: "foreign",
      path: "foreign",
      label: "Foreign",
      object: "foreign_only",
    },
    {
      id: "missing",
      path: "missing",
      label: "Missing",
      object: "missing_object",
    },
  ],
};
beforeAll(async () => {
  const config = JSON.stringify(
    makeConfig({
      title: { type: "Textbox", label: "Title", required: true },
      internal_note: { type: "Textbox", label: "Internal note" },
    }),
  );
  await env.DB.batch([
    ...[
      ["tenant:9471", "projects"],
      ["tenant:9471", "private_data"],
      ["tenant:9471", "unpublished"],
      ["tenant:9472", "foreign_only"],
    ].map(([tenant, name]) =>
      env.DB.prepare(
        "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES (?,?,?,?,?)",
      ).bind(tenant, name, name, name, config),
    ),
  ]);
  await install(plugin, "1.0.0", projectStore);
  await install(uiPlugin, "1.0.0", {
    format: "savia.store",
    formatVersion: 1,
    screens: [
      { id: "overview", path: "overview", label: "Overview" },
      { id: "hidden", path: "secret-path", label: "Hidden", hidden: true },
    ],
    settings: { defaults: { apiKey: "secret-config-value" } },
  });
});

async function create(operations: string[], handle: string) {
  const client = fixture("admin", true);
  const response = await client.admin("POST", {
    name: handle,
    handle,
    enabled: true,
    operations,
  });
  expect(response.status, await response.clone().text()).toBe(200);
  const { data } = (await response.json()) as { data: { id: string } };
  return base + "/mcp/" + handle + "/" + data.id;
}
async function call(
  client: ReturnType<typeof fixture>,
  url: string,
  name: string,
  args: unknown = {},
) {
  return rpc(
    (await client.mcp(url, "tools/call", { name, arguments: args })).text,
  );
}

it("uses private insurance records with OAuth even when no public form exists", async () => {
  const client = fixture("admin", true);
  const id = "insurance.quotes";
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES ('tenant:9471','cotizaciones','Quotes','Quotes',?)",
  )
    .bind(
      JSON.stringify(
        makeConfig({ title: { type: "Textbox", label: "Title" } }),
      ),
    )
    .run();
  await install(id, "2.6.2", {
    format: "savia.store",
    formatVersion: 1,
    screens: [
      { id: "quotes", path: "quotes", label: "Quotes", object: "cotizaciones" },
    ],
  });
  const { operations } = await catalog(client);
  const actions = operations.filter((op) => op.plugin === id);
  expect(actions.map((op) => op.name).sort()).toEqual([
    "actualizar_cotizacion_de_seguro",
    "consultar_cotizacion_de_seguro",
    "eliminar_cotizacion_de_seguro",
    "listar_cotizaciones_de_seguros",
    "registrar_cotizacion_de_seguro",
  ]);
  expect(actions.every((op) => !op.public)).toBe(true);
  const list = actions.find(
    (op) => op.name === "listar_cotizaciones_de_seguros",
  )!;
  expect(list.title).toBe("Listar cotizaciones de seguros");
  expect(list.legacyName).toMatch(/^savia_plugin_record_/);
  const response = await client.admin("POST", {
    name: "Seguros",
    handle: "private-quotes",
    access: "oauth",
    enabled: true,
    operations: [list.id],
    toolAliases: { [list.id]: "Ver mis cotizaciones" },
  });
  expect(response.status).toBe(200);
  const { data } = (await response.json()) as { data: { id: string } };
  const url = base + "/mcp/private-quotes/" + data.id;
  const readonly = fixture("admin", false);
  const advertised = rpc(
    (await readonly.mcp(url, "tools/list", {}, true)).text,
  ).tools;
  expect(advertised).toHaveLength(1);
  expect(advertised[0]).toMatchObject({
    name: "ver_mis_cotizaciones",
    title: "Ver mis cotizaciones",
    annotations: { readOnlyHint: true },
    securitySchemes: [{ type: "oauth2", scopes: ["savia.api.read"] }],
  });
  for (const name of [advertised[0].name, list.name, list.legacyName!]) {
    const result = await call(readonly, url, name);
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(JSON.parse(result.content[0].text).data).toEqual([]);
  }
  expect(
    (await call(readonly, url, "registrar_cotizacion_de_seguro")).isError,
  ).toBe(true);
  expect(
    (
      await client.admin("POST", {
        name: "No visitor access",
        access: "public",
        enabled: true,
        operations: [list.id],
      })
    ).status,
  ).toBe(400);
});

it("binds only visible tenant collections to selected versioned OAuth operations and rechecks grants", async () => {
  const admin = fixture("admin", true);
  const viewer = fixture("viewer", true);
  const data = await catalog(admin);
  const operations = data.operations.filter((op) => op.plugin === plugin);
  expect(operations.length).toBeGreaterThan(1);
  expect(
    operations
      .filter((op) => /información del complemento/.test(op.title))
      .map((op) => op.id),
  ).toEqual([]);
  expect(operations.every((op) => op.id.includes("1.0.0") && !op.public)).toBe(
    true,
  );
  expect(JSON.stringify(operations)).not.toMatch(
    /private_data|unpublished|foreign_only|missing_object/,
  );
  const read = operations.find((op) =>
    op.id.endsWith("GET /v1/studio/9471/api/records/projects"),
  )!;
  const write = operations.find((op) =>
    op.id.endsWith("POST /v1/studio/9471/api/records/projects"),
  )!;
  expect(read).toMatchObject({
    title: "Listar registros",
    coreOperationId: "GET /v1/studio/9471/api/records/projects",
  });
  expect(write).toBeDefined();
  const preset = data.presets.find((p) => p.plugin === plugin)!;
  expect(preset.operations).toContain(read.id);
  expect(preset.operations).not.toContain(write.id);
  expect(
    preset.operations.every((id) =>
      operations.some((op) => op.id === id && !op.write),
    ),
  ).toBe(true);
  expect(
    (
      await admin.admin("POST", {
        name: "Public",
        access: "public",
        enabled: true,
        operations: [read.id],
      })
    ).status,
  ).toBe(400);
  const url = await create([read.id, write.id], "project-tools");
  expect(
    rpc((await admin.mcp(url, "tools/list", {}, true)).text)
      .tools.map((t: { name: string }) => t.name)
      .sort(),
  ).toEqual([read.name, write.name].sort());
  const readonly = fixture("admin");
  expect(
    rpc((await readonly.mcp(url, "tools/list", {}, true)).text).tools.map(
      (t: { name: string }) => t.name,
    ),
  ).toEqual([read.name]);
  expect(
    (await call(readonly, url, write.name, { body: { title: "Forbidden" } }))
      .isError,
  ).toBe(true);
  const created = await call(admin, url, write.name, {
    body: { title: "Visible project", internal_note: "Private note" },
  });
  expect(created.isError, JSON.stringify(created)).not.toBe(true);
  expect(JSON.stringify(await call(admin, url, read.name))).toContain(
    "Visible project",
  );
  expect((await call(viewer, url, read.name)).isError).toBe(true);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES ('project-reader','tenant:9471','project-reader','Reader','',1,0)",
    ),
    env.DB.prepare(
      "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES ('tenant:9471','viewer','project-reader')",
    ),
    env.DB.prepare(
      "INSERT INTO access_grants(id,scope,role_id,resource,action,predicate,fields) VALUES ('project-read','tenant:9471','project-reader','collection:projects','read',?,?)",
    ).bind('{"all":true}', '["title"]'),
  ]);
  expect((await call(viewer, url, read.name)).isError).toBe(true);
  await env.DB.prepare(
    "INSERT INTO access_grants(id,scope,role_id,resource,action,predicate,fields) VALUES ('project-page','tenant:9471','project-reader','page:projects','read',?,'[]')",
  )
    .bind('{"all":true}')
    .run();
  const visible = await call(viewer, url, read.name);
  expect(visible.isError, JSON.stringify(visible)).not.toBe(true);
  expect(JSON.stringify(visible)).toContain("Visible project");
  expect(JSON.stringify(visible)).not.toContain("Private note");
  expect(
    (await call(viewer, url, write.name, { body: { title: "Forbidden" } }))
      .isError,
  ).toBe(true);
  await env.DB.prepare(
    "DELETE FROM access_grants WHERE id='project-page'",
  ).run();
  expect((await call(viewer, url, read.name)).isError).toBe(true);
  await install(plugin, "1.0.1", projectStore);
  expect((await call(admin, url, read.name)).isError).toBe(true);
  expect(
    (await catalog(admin)).operations.some((op) => op.id === read.id),
  ).toBe(false);
  const fresh = (await catalog(admin)).operations.find(
    (op) =>
      op.plugin === plugin &&
      op.id.endsWith("GET /v1/studio/9471/api/records/projects"),
  )!;
  expect(fresh.id).toContain("1.0.1");
  const freshUrl = await create([fresh.id], "updated-project-tools");
  expect((await call(admin, freshUrl, fresh.name)).isError).not.toBe(true);
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id='tenant:9471' AND id=?",
  )
    .bind(plugin)
    .run();
  expect(
    (await catalog(admin)).operations.some((op) => op.plugin === plugin),
  ).toBe(false);
  expect((await call(admin, freshUrl, fresh.name)).isError).toBe(true);
});

it("allows inspection of a manifest-only Store ZIP but rejects malformed Store configurations", async () => {
  const basic = "custom.personal-planner";
  await install(basic, "1.0.0", undefined);
  await install("custom.broken", "1.0.0", { format: "broken" });
  const admin = fixture("admin", true);
  const { operations } = await catalog(admin);
  const selected = operations.filter((op) => op.plugin === basic);
  expect(selected).toHaveLength(1);
  expect(selected[0]).toMatchObject({ write: false, public: false });
  expect(operations.some((op) => op.plugin === "custom.broken")).toBe(false);
  const url = await create([selected[0].id], "manifest-only");
  const response = await call(admin, url, selected[0].name);
  expect(JSON.parse(response.content[0].text)).toEqual({
    plugin: basic,
    version: "1.0.0",
    screens: [],
  });
  expect((await call(fixture("viewer"), url, selected[0].name)).isError).toBe(
    true,
  );
});

it("exposes only safe UI plugin information to managers through OAuth", async () => {
  const admin = fixture("admin", true);
  const data = await catalog(admin);
  const info = data.operations.find(
    (op) => op.plugin === uiPlugin && op.id.startsWith("plugin-info:"),
  )!;
  expect(info).toBeDefined();
  expect(info.write).toBe(false);
  expect(info.public).toBe(false);
  expect(info.id).toContain("1.0.0");
  expect(
    (
      await admin.admin("POST", {
        name: "Public info",
        access: "public",
        enabled: true,
        operations: [info.id],
      })
    ).status,
  ).toBe(400);
  expect((await fixture("viewer", true).admin()).status).toBe(403);
  const url = await create([info.id], "plugin-info");
  const response = await call(admin, url, info.name);
  expect(response.isError).not.toBe(true);
  const value = JSON.parse(response.content[0].text);
  expect(value).toEqual({
    plugin: uiPlugin,
    version: "1.0.0",
    screens: [
      {
        id: "overview",
        path: "/studio/plugins/custom.dashboard/overview?tenantId=9471",
      },
    ],
  });
  expect(JSON.stringify(response)).not.toMatch(
    /secret-config-value|secret-path|Hidden/,
  );
  expect((await call(fixture("viewer", true), url, info.name)).isError).toBe(
    true,
  );
  expect((await fixture("other", true).mcp(url, "tools/list")).status).toBe(
    403,
  );
});
