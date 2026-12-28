import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { makeConfig } from "@savia/studio-shared/metadata";
import {
  agentScreenPage,
  agentValidationResult,
} from "@savia/release-catalog/agent-tools";
import { find, headers, path, run } from "./agent-fixture";
import { fixture } from "./tenant-mcp-fixture";

const plugin = "custom.projects";
const index = "savia_list_agent_plugins";
const byPlugin = "?plugin=" + plugin + "&limit=25";

async function install(version: string) {
  const manifest = JSON.stringify({
    format: "savia.extension",
    formatVersion: 1,
    id: plugin,
    version,
    label: "Project manager",
    description: "Projects",
    apiVersion: 1,
  });
  const store = JSON.stringify({
    format: "savia.store",
    formatVersion: 1,
    screens: [
      { object: "projects" },
      { id: "current", label: "Active", path: "current", object: "projects" },
      { id: "panel", label: "Dashboard", path: "panel" },
      { object: "private_data", hidden: true },
      { object: "missing" },
    ],
  });
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) VALUES ('tenant:9471',?,?,?,?,'export default {}','test',17)",
    ).bind(plugin, version, manifest, store),
    env.DB.prepare(
      "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) VALUES ('tenant:9471',?,?,?,1) ON CONFLICT(tenant_id,id) DO UPDATE SET version=excluded.version, manifest=excluded.manifest, enabled=1",
    ).bind(plugin, version, manifest),
  ]);
}
beforeAll(async () => {
  await env.DB.batch(
    ["projects", "private_data"].map((name) =>
      env.DB.prepare(
        "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES ('tenant:9471',?,?,?,?)",
      ).bind(
        name,
        name,
        name,
        JSON.stringify(
          makeConfig({
            title: { type: "Textbox", label: "Title", required: true },
            internal_note: { type: "Textbox", label: "Internal note" },
          }),
        ),
      ),
    ),
  );
});

it("binds authorized record operations to the enabled plugin version without needing custom actions", async () => {
  await install("1.0.0");
  const { app } = fixture("admin", true);
  const canonical = await find(app, "?collection=projects&limit=25");
  expect(canonical.operations.every((op) => !op.plugin)).toBe(true);
  const focused = await find(app, byPlugin);
  expect(focused.total).toBe(canonical.total);
  expect(focused.total).toBeGreaterThan(8);
  expect(
    focused.operations.every(
      (op) =>
        op.plugin === plugin &&
        op.collection === "projects" &&
        op.name.startsWith("savia_plugin_record_"),
    ),
  ).toBe(true);
  const writes = await find(
    app,
    byPlugin + "&collection=projects&effect=write",
  );
  const create = writes.operations.find((op) =>
    op.name.startsWith("savia_plugin_record_projects_create_"),
  )!;
  expect(create).toBeDefined();
  expect((await find(app, "?name=" + create.name)).operations).toEqual([
    create,
  ]);
  expect((await find(app, byPlugin + "&collection=private_data")).total).toBe(
    0,
  );
  expect(
    (await find(fixture("admin").app, byPlugin + "&effect=write")).total,
  ).toBe(0);
  expect(await (await run(app, "read", index)).json()).toMatchObject({
    data: {
      plugins: [
        {
          plugin,
          collections: ["projects"],
          writes: writes.total,
          reads: focused.total - writes.total,
        },
      ],
    },
  });
  const args = { body: { title: "Created from the project screen" } };
  const checked = await run(app, "validate", create.name, args);
  expect(checked.status, await checked.clone().text()).toBe(200);
  const result = agentValidationResult.parse(
    ((await checked.json()) as { data: unknown }).data,
  );
  expect(result).toEqual({
    tenantId: 9471,
    valid: true,
    issues: [],
    operation: create,
  });
  expect(JSON.stringify(result)).not.toContain(args.body.title);
  expect(
    (await run(fixture("admin").app, "validate", create.name, args)).status,
  ).toBe(404);
  const invalid = await run(app, "validate", create.name, {
    body: { title: "Not submitted", user_supplied_key: "private input" },
  });
  const invalidResult = await invalid.json();
  expect(invalidResult).toMatchObject({
    data: {
      valid: false,
      issues: [
        {
          schemaPath: "#/properties/body/additionalProperties",
          rule: "additionalProperties",
        },
      ],
    },
  });
  for (const text of ["private input", "user_supplied_key", "Not submitted"])
    expect(JSON.stringify(invalidResult)).not.toContain(text);
  const empty = await run(app, "validate", create.name, { body: {} });
  expect(await empty.json()).toMatchObject({
    data: {
      valid: false,
      issues: [{ schemaPath: "#/properties/body/required", rule: "required" }],
    },
  });
  const before = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM studio_records WHERE tenant_id='tenant:9471' AND object_name='projects'",
  ).first<{ count: number }>();
  expect(before?.count).toBe(0);
  const created = await run(app, "write", create.name, args);
  expect(created.status, await created.clone().text()).toBe(200);
  const reads = await find(app, byPlugin + "&effect=read");
  const list = reads.operations.find((op) =>
    op.name.startsWith("savia_plugin_record_projects_list_"),
  )!;
  expect(await (await run(app, "read", list.name)).text()).toContain(
    args.body.title,
  );

  await install("1.0.1");
  expect((await run(app, "validate", create.name, args)).status).toBe(404);
  expect((await run(app, "write", create.name, args)).status).toBe(404);
  const updated = await find(app, byPlugin + "&effect=read");
  const fresh = updated.operations.find((op) =>
    op.name.startsWith("savia_plugin_record_projects_list_"),
  )!;
  expect(fresh.name).not.toBe(list.name);
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id='tenant:9471' AND id=?",
  )
    .bind(plugin)
    .run();
  expect((await run(app, "read", fresh.name)).status).toBe(404);
  expect((await find(app, byPlugin)).total).toBe(0);
  expect((await find(app, "?collection=projects")).total).toBe(canonical.total);
});

it("requires both page and collection grants, filters fields and rechecks revocation", async () => {
  await install("2.0.0");
  const { app } = fixture("viewer", true);
  expect((await find(app, byPlugin)).total).toBe(0);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES ('reader','tenant:9471','reader','Reader','',1,0)",
    ),
    env.DB.prepare(
      "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES ('tenant:9471','viewer','reader')",
    ),
    env.DB.prepare(
      "INSERT INTO access_grants(id,scope,role_id,resource,action,predicate,fields) VALUES ('collection','tenant:9471','reader','collection:projects','read',?,?)",
    ).bind('{"all":true}', '["title"]'),
  ]);
  expect((await find(app, byPlugin)).total).toBe(0);
  expect(await (await run(app, "read", index)).json()).toEqual({
    data: { plugins: [] },
  });
  await env.DB.prepare(
    "INSERT INTO access_grants(id,scope,role_id,resource,action,predicate,fields) VALUES ('page','tenant:9471','reader','page:projects','read',?,'[]')",
  )
    .bind('{"all":true}')
    .run();
  const result = await find(app, byPlugin);
  expect(JSON.stringify(result)).not.toContain("internal_note");
  expect(result.operations.every((op) => !op.write)).toBe(true);
  const list = result.operations.find((op) =>
    op.name.startsWith("savia_plugin_record_projects_list_"),
  )!;
  expect((await run(app, "read", list.name)).status).toBe(200);
  await env.DB.prepare("DELETE FROM access_grants WHERE id='page'").run();
  expect((await run(app, "read", list.name)).status).toBe(404);
});

it("lists only authorized screen filters and counts the same operations as focused discovery", async () => {
  await install("3.0.0");
  const { app } = fixture("admin", true);
  const url = path + "/screens";
  const screens = async (user: typeof app, query = "") => {
    const response = await user.request(url + query, { headers });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { data: unknown };
    return agentScreenPage.parse(body.data);
  };
  const inventory = await screens(app, "?limit=100");
  expect(inventory.tenantId).toBe(9471);
  expect(inventory.nextOffset).toBeNull();
  expect(inventory.total).toBe(inventory.screens.length);
  const ids = inventory.screens.map((row) => row.id);
  expect(ids).toEqual(
    expect.arrayContaining([
      "studio",
      "page-administrator",
      "tenants",
      "users",
      "access-control",
      "plugin:custom.projects",
      "collection:projects",
    ]),
  );
  expect(new Set(ids).size).toBe(ids.length);
  for (const entry of inventory.screens) {
    const params = new URLSearchParams(entry.operationFilter);
    const page = await find(app, "?" + params + "&limit=25");
    expect(entry.reads + entry.writes, entry.id).toBe(page.total);
    if (page.nextOffset === null)
      expect(entry.writes, entry.id).toBe(
        page.operations.filter((op) => op.write).length,
      );
  }
  const readonly = await screens(fixture("admin").app, "?limit=100");
  expect(readonly.screens.every((item) => item.writes === 0)).toBe(true);
  const member = await screens(fixture("viewer").app, "?limit=100");
  expect(
    member.screens.some(
      (item) => item.id === "plugin:custom.projects" || item.id === "users",
    ),
  ).toBe(false);
  const first = await screens(app, "?q=PROJECTS&limit=1");
  expect(first).toMatchObject({
    total: 2,
    nextOffset: 1,
    screens: [{ id: "collection:projects" }],
  });
  const next = await screens(app, "?q=projects&limit=1&offset=1");
  expect(next).toMatchObject({
    total: 2,
    nextOffset: null,
    screens: [{ id: "plugin:custom.projects", operationFilter: { plugin } }],
  });
  expect((await fixture("other").app.request(url, { headers })).status).toBe(
    403,
  );
  expect((await app.request(url + "?limit=101", { headers })).status).toBe(400);
  expect((await app.request(url + "?tenantId=9472", { headers })).status).toBe(
    400,
  );
});
