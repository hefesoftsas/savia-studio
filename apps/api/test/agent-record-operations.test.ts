import { env } from "cloudflare:workers";
import { makeConfig } from "@savia/studio-shared/metadata";
import { createRecord } from "@savia/studio-server/services";
import { expect, it } from "vitest";
import { agentOperationPage } from "@savia/release-catalog/agent-tools";
import { run } from "./agent-fixture";
import { base, fixture } from "./tenant-mcp-fixture";

const endpoint = base + "/v1/tenants/9471/agent-tools";
const headers = {
  authorization: "Bearer user",
  "content-type": "application/json",
};
type App = ReturnType<typeof fixture>["app"];
const tenant = "tenant:9471";

async function collection(name: string) {
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES (?,?,?,?,?)",
  )
    .bind(
      tenant,
      name,
      name,
      name,
      JSON.stringify(
        makeConfig({
          title: { type: "Textbox", label: "Title", required: true },
          private_note: { type: "Textbox", label: "Private note" },
        }),
      ),
    )
    .run();
}
async function row(name: string, id: string, title: string) {
  return createRecord(
    env.DB,
    tenant,
    name,
    { title, private_note: "Hidden" },
    { id },
  );
}
async function role(id: string) {
  await env.DB.prepare(
    "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES (?,?,?,?,'',1,0)",
  )
    .bind(id, tenant, id, id)
    .run();
  await env.DB.prepare(
    "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES (?,'viewer',?)",
  )
    .bind(tenant, id)
    .run();
}
async function grant(
  roleId: string,
  name: string,
  action: string,
  fields: string[],
  predicate: unknown = { all: true },
) {
  await env.DB.prepare(
    "INSERT INTO access_grants(id,scope,role_id,resource,action,predicate,fields) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(
      crypto.randomUUID(),
      tenant,
      roleId,
      "collection:" + name,
      action,
      JSON.stringify(predicate),
      JSON.stringify(fields),
    )
    .run();
}
async function operations(app: App, collection: string) {
  const result: ReturnType<typeof agentOperationPage.parse>["operations"] = [];
  let offset = 0;
  do {
    const response = await app.request(
      `${endpoint}?collection=${collection}&limit=25&offset=${offset}`,
      { headers },
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const page = agentOperationPage.parse(
      ((await response.json()) as { data: unknown }).data,
    );
    result.push(...page.operations);
    if (page.nextOffset === null) break;
    offset = page.nextOffset;
  } while (true);
  return result;
}
async function operation(app: App, collection: string, action: string) {
  const match = (await operations(app, collection)).find((op) =>
    op.name.startsWith(`savia_${collection}_${action}_`),
  );
  expect(match, `Missing ${action} for ${collection}`).toBeDefined();
  return match!;
}
it("reads related local records through member row and field authorization", async () => {
  const source = "link_parents",
    target = "link_children";
  await collection(source);
  await collection(target);
  await row(source, "parent", "Parent");
  await row(target, "child", "Child");
  await env.DB.prepare(
    "INSERT INTO studio_collection_relations(tenant_id,id,source_object,target_object,source_label,target_label,cardinality) VALUES (?,'rel-link',?,?,'Children','Parent','one-to-many')",
  )
    .bind(tenant, source, target)
    .run();
  await env.DB.prepare(
    "INSERT INTO studio_record_links(tenant_id,relation_id,source_id,target_id) VALUES (?,'rel-link','parent','child')",
  )
    .bind(tenant)
    .run();
  await role("link-role");
  await grant("link-role", source, "read", ["title"]);
  const { app } = fixture("viewer", true);
  const links = await operation(app, source, "links");
  const args = {
    path: { id: "parent" },
    query: { includeRecords: true, relationId: "rel-link" },
  };
  expect((await run(app, "read", links.name, args)).status).toBe(403);
  await grant("link-role", target, "read", ["title"]);
  const response = await run(app, "read", links.name, args);
  expect(response.status, await response.clone().text()).toBe(200);
  const text = await response.text();
  expect(text).toContain("Child");
  expect(text).not.toContain("Hidden");
  expect(
    (await run(app, "read", links.name, { ...args, path: { id: "missing" } }))
      .status,
  ).toBe(404);
  expect(
    (await run(app, "read", links.name, { ...args, query: { tenantId: 9472 } }))
      .status,
  ).toBe(422);
});

it("bulk updates enforce the role, field, row and version on each record", async () => {
  const name = "bulk_tasks";
  await collection(name);
  await row(name, "allowed", "Allowed");
  await row(name, "denied", "Denied");
  await role("bulk-role");
  await grant("bulk-role", name, "read", ["title"]);
  await grant("bulk-role", name, "update", ["title"], {
    field: "$recordId",
    op: "eq",
    value: { literal: "allowed" },
  });
  const { app } = fixture("viewer", true);
  const bulk = await operation(app, name, "bulk");
  const records = [
    { id: "allowed", version: 1 },
    { id: "denied", version: 1 },
  ];
  const body = { action: "update", records, data: { title: "Changed" } };
  expect(
    (
      await run(app, "write", bulk.name, {
        body: { ...body, action: "delete" },
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await run(app, "write", bulk.name, {
        body: { ...body, data: { private_note: "No" } },
      })
    ).status,
  ).toBe(422);
  const response = await run(app, "write", bulk.name, { body });
  expect(response.status, await response.clone().text()).toBe(200);
  expect(await response.json()).toMatchObject({
    data: {
      data: [
        { id: "allowed", ok: true },
        { id: "denied", ok: false },
      ],
    },
  });
  const stale = await run(app, "write", bulk.name, {
    body: { ...body, records: [records[0]] },
  });
  expect(await stale.json()).toMatchObject({
    data: { data: [{ id: "allowed", ok: false }] },
  });
  expect(
    await env.DB.prepare(
      "SELECT data,version FROM studio_records WHERE tenant_id=? AND id='denied'",
    )
      .bind(tenant)
      .first(),
  ).toMatchObject({ version: 1 });
  const own = { field: "$recordId", op: "eq", value: { literal: "allowed" } };
  await grant("bulk-role", name, "delete", [], own);
  await grant("bulk-role", name, "restore", [], own);
  const deletion = await run(app, "write", bulk.name, {
    body: {
      action: "delete",
      records: [
        { id: "allowed", version: 2 },
        { id: "denied", version: 1 },
      ],
    },
  });
  expect(await deletion.json()).toMatchObject({
    data: {
      data: [
        { id: "allowed", ok: true },
        { id: "denied", ok: false },
      ],
    },
  });
  const restoration = await run(app, "write", bulk.name, {
    body: {
      action: "restore",
      records: [
        { id: "allowed", version: 3 },
        { id: "denied", version: 1 },
      ],
    },
  });
  expect(await restoration.json()).toMatchObject({
    data: {
      data: [
        { id: "allowed", ok: true },
        { id: "denied", ok: false },
      ],
    },
  });
});

it("edits manager saved views with validated fields and revision checks", async () => {
  const name = "view_tasks";
  await collection(name);
  const admin = fixture("admin", true).app;
  const create = await operation(admin, name, "create_view");
  const preferences = await operation(admin, name, "save_table_preferences");
  const list = await operation(admin, name, "views");
  const created = await run(admin, "write", create.name, {
    body: {
      name: "My view",
      config: { columns: ["title"], sort: { field: "title", order: "ASC" } },
    },
  });
  expect(created.status, await created.clone().text()).toBe(200);
  const view = ((await created.json()) as { data: { data: { id: string } } })
    .data.data;
  const listed = await run(admin, "read", list.name);
  const revision = (
    (await listed.json()) as { data: { defaultRevision: string } }
  ).data.defaultRevision;
  expect(revision).toEqual(expect.any(String));
  expect(
    (
      await run(admin, "write", create.name, {
        body: { name: "__table_default__", config: {} },
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await run(admin, "write", create.name, {
        body: { name: "Bad", config: { columns: ["missing"] } },
      })
    ).status,
  ).toBe(422);
  const args = {
    body: { config: { columns: ["title"] }, expectedRevision: revision },
  };
  const saved = await run(admin, "write", preferences.name, args);
  expect(saved.status, await saved.clone().text()).toBe(200);
  expect((await run(admin, "write", preferences.name, args)).status).toBe(409);
  const remove = await operation(admin, name, "delete_view");
  expect(
    (await run(admin, "write", remove.name, { path: { id: view.id } })).status,
  ).toBe(200);
  await role("view-role");
  await grant("view-role", name, "read", ["title"]);
  const viewer = fixture("viewer", true).app;
  expect(
    (await operations(viewer, name)).some((op) => op.name === create.name),
  ).toBe(false);
  expect(
    (
      await run(viewer, "write", create.name, {
        body: { name: "No", config: {} },
      })
    ).status,
  ).toBe(404);
});

it("reads an exact record key with reserved URL characters as one segment", async () => {
  const name = "agent_orders";
  const id = "Pedido #42?compañía=R&D + 5%";
  await collection(name);
  await row(name, id, "Exact order");
  const { app } = fixture("admin", true);
  const read = await operation(app, name, "read");
  const get = (id: string) => run(app, "read", read.name, { path: { id } });
  const result = await get(id);
  expect(result.status, await result.clone().text()).toBe(200);
  expect(await result.json()).toMatchObject({
    data: { data: { id, title: "Exact order" } },
  });
  for (const key of [
    ".",
    "..",
    "bulk",
    "summary",
    "a/b",
    "a\\b",
    "%2e%2e",
    "%252F",
    "a\nb",
    "t".repeat(201),
  ]) {
    expect((await get(key)).status, key).toBe(422);
  }
});
