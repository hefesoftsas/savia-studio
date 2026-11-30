import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { createCollectionSourceApp } from "../src/studio/collection-sources";
import type { DatabaseBridgeClient } from "../src/studio/database-bridge";
import type { StudioObject } from "@savia/studio-shared/metadata";
const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([a], [b]) => a.localeCompare(b));
beforeAll(async () => {
  for (const [, sql] of migrations)
    for (const part of sql.split("--> statement-breakpoint")) {
      const statement = part
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (statement) await env.DB.exec(statement);
    }
});
const meta = {
  resource: "orders",
  kind: "table" as const,
  fields: [
    {
      name: "id",
      nativeType: "text",
      valueType: "string" as const,
      nullable: false,
      generated: false,
      writable: true,
      hasDefault: false,
    },
    {
      name: "name",
      nativeType: "text",
      valueType: "string" as const,
      nullable: false,
      generated: false,
      writable: true,
      hasDefault: false,
    },
  ],
  primaryKey: ["id"],
  uniqueKeys: [],
  sampled: false,
};
const writes: unknown[] = [];
const bridge: DatabaseBridgeClient = {
  testConnection: async () => {},
  listResources: async () => [{ resource: "orders", kind: "table" }],
  inspect: async () => meta,
  read: async () => ({ data: [{ id: "1", name: "Acme" }], hasNext: false }),
  mutate: async (input) => {
    writes.push(input);
    return { data: { id: "1", name: "Updated" } };
  },
};
const KEY = "source-test-key-at-least-thirty-two-characters";
function makeApp(owner = "owner", tenant = "database-tests") {
  return createCollectionSourceApp(
    env.DB,
    env.DOCUMENTS,
    tenant,
    owner,
    KEY,
    undefined,
    undefined,
    undefined,
    bridge,
  );
}
const app = makeApp();
const call = (path: string, method = "GET", body?: unknown, target = app) =>
  target.request(`http://localhost/api/${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
it.each(["postgres", "mysql", "mssql", "mongodb"])(
  "creates and tests a %s source without exposing secrets",
  async (kind) => {
    const response = await call("sources", "POST", {
      id: kind,
      label: kind,
      kind,
      host: "db.internal",
      database: "erp",
      username: "writer",
      password: "private",
      writeEnabled: true,
    });
    expect(response.status, await response.clone().text()).toBe(201);
    expect(await response.text()).not.toContain("private");
    expect((await call(`sources/${kind}/test`, "POST", {})).status).toBe(200);
  },
);
it("enforces current source policy and owner identity before native writes", async () => {
  await call("sources", "POST", {
    id: "policy",
    label: "Policy",
    kind: "mysql",
    host: "db.internal",
    database: "erp",
    username: "writer",
    password: "private",
    writeEnabled: true,
  });
  const binding = await call("collection-bindings", "POST", {
    name: "orders",
    label: "Orders",
    sourceId: "policy",
    resource: "orders",
    fields: {
      id: { type: "Textbox", label: "ID" },
      name: { type: "Textbox", label: "Name" },
    },
  });
  expect(binding.status, await binding.clone().text()).toBe(201);
  expect(
    (await call("records/orders/1", "PATCH", { name: "Updated" })).status,
  ).toBe(200);
  const before = writes.length;
  expect(
    (await call("sources/policy", "PUT", { writeEnabled: false })).status,
  ).toBe(200);
  expect((await call("records/orders/1", "PATCH", { name: "No" })).status).toBe(
    405,
  );
  expect(writes).toHaveLength(before);
  expect(
    (await call("records/orders/1", "PATCH", { name: "No" }, makeApp("other")))
      .status,
  ).toBe(404);
  expect(
    (await call("sources/policy/test", "POST", {}, makeApp("other"))).status,
  ).toBe(404);
});

it("rejects unsafe pagination on linked database records", async () => {
  const source = await call("sources", "POST", {
    id: "pagination",
    label: "Pagination",
    kind: "mysql",
    host: "db.internal",
    database: "erp",
    username: "reader",
    password: "private",
  });
  expect(source.status).toBe(201);
  const binding = await call("collection-bindings", "POST", {
    name: "paged_orders",
    label: "Paged orders",
    sourceId: "pagination",
    resource: "orders",
    fields: {
      id: { type: "Textbox", label: "ID" },
      name: { type: "Textbox", label: "Name" },
    },
  });
  expect(binding.status).toBe(201);
  for (const page of ["Infinity", "9007199254740991"]) {
    const response = await call(`records/paged_orders?perPage=3&page=${page}`);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: "Paginación inválida.",
    });
  }
  const valid = await call("records/paged_orders?perPage=3&page=2");
  expect(valid.status).toBe(200);
  expect(await valid.json()).toMatchObject({
    data: [{ id: "1", name: "Acme" }],
  });
});

it("isolates sources and bindings for the same principal across tenants", async () => {
  const tenantA = makeApp("shared-principal", "source-isolation-a");
  const tenantB = makeApp("shared-principal", "source-isolation-b");
  const sourceInput = {
    id: "tenant_private",
    label: "Tenant private",
    kind: "mysql",
    host: "db.internal",
    database: "erp",
    username: "writer",
    password: "tenant-secret",
  };

  const created = await call("sources", "POST", sourceInput, tenantA);
  expect(created.status, await created.clone().text()).toBe(201);
  expect(await created.text()).not.toContain("tenant-secret");
  const bound = await call(
    "collection-bindings",
    "POST",
    {
      name: "tenant_private_rows",
      label: "Tenant private rows",
      sourceId: sourceInput.id,
      resource: "orders",
      fields: {
        id: { type: "Textbox", label: "ID" },
        name: { type: "Textbox", label: "Name" },
      },
    },
    tenantA,
  );
  expect(bound.status, await bound.clone().text()).toBe(201);

  const sourcesInB = (await call("sources", "GET", undefined, tenantB).then(
    (response) => response.json(),
  )) as { data: Array<{ id: string }> };
  expect(sourcesInB.data).toEqual([]);
  expect(
    (
      await call(
        `sources/${sourceInput.id}`,
        "PUT",
        { label: "Stolen" },
        tenantB,
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await call(
        `sources/${sourceInput.id}/inspect`,
        "POST",
        { resource: "orders" },
        tenantB,
      )
    ).status,
  ).toBe(404);
  expect(
    (await call(`sources/${sourceInput.id}/test`, "POST", {}, tenantB)).status,
  ).toBe(404);
  expect(
    (await call(`sources/${sourceInput.id}`, "DELETE", undefined, tenantB))
      .status,
  ).toBe(404);

  const bindingsInB = (await call(
    "collection-bindings",
    "GET",
    undefined,
    tenantB,
  ).then((response) => response.json())) as { data: Array<{ name: string }> };
  expect(bindingsInB.data).toEqual([]);
  expect(
    (
      await call(
        "collection-bindings/tenant_private_rows",
        "DELETE",
        undefined,
        tenantB,
      )
    ).status,
  ).toBe(404);

  // The same identifier can be used independently in another tenant.
  expect((await call("sources", "POST", sourceInput, tenantB)).status).toBe(
    201,
  );
  const sourcesInA = (await call("sources", "GET", undefined, tenantA).then(
    (response) => response.json(),
  )) as { data: Array<{ id: string }> };
  expect(sourcesInA.data.map(({ id }) => id)).toEqual([sourceInput.id]);
});

it("rejects undeclared writes and synchronizes metadata with version guards", async () => {
  await call("sources", "POST", {
    id: "sync",
    label: "Sync",
    kind: "postgres",
    host: "db.internal",
    database: "erp",
    username: "writer",
    password: "private",
    writeEnabled: true,
  });
  const bound = await call("collection-bindings", "POST", {
    name: "synced",
    label: "Synced",
    sourceId: "sync",
    resource: "orders",
    fields: {
      id: { type: "Textbox", label: "External ID" },
      name: { type: "Textbox", label: "Customer" },
    },
  });
  expect(bound.status).toBe(201);
  const before = writes.length;
  expect(
    (await call("records/synced/1", "PATCH", { secret: "no" })).status,
  ).toBe(422);
  expect((await call("records/synced/1", "PATCH", { id: "2" })).status).toBe(
    422,
  );
  expect(writes).toHaveLength(before);
  expect(
    (await call("collection-bindings/synced/sync", "POST", { version: 99 }))
      .status,
  ).toBe(409);
  const synced = await call("collection-bindings/synced/sync", "POST", {
    version: 1,
  });
  expect(synced.status, await synced.clone().text()).toBe(200);
  expect(((await synced.json()) as any).data.config.fields.name.label).toBe(
    "Customer",
  );
  expect(
    (
      await call("collection-bindings/synced/operations", "PUT", {
        version: 2,
        operations: {},
      })
    ).status,
  ).toBe(405);
  expect(
    (
      await call(
        "sources/sync/test",
        "POST",
        {},
        makeApp("owner", "other-tenant"),
      )
    ).status,
  ).toBe(404);
});

it("reports a stale linked form save as a version conflict before schema validation", async () => {
  let inspected = meta;
  const changingBridge: DatabaseBridgeClient = {
    ...bridge,
    inspect: async () => inspected,
  };
  const target = createCollectionSourceApp(
    env.DB,
    env.DOCUMENTS,
    "linked-form-conflict",
    "owner",
    KEY,
    undefined,
    undefined,
    undefined,
    changingBridge,
  );
  const scopedCall = (path: string, method = "GET", body?: unknown) =>
    call(path, method, body, target);
  const sourceResponse = await scopedCall("sources", "POST", {
    id: "linked_form_conflict_source",
    label: "Linked form conflict",
    kind: "postgres",
    host: "db.internal",
    database: "erp",
    username: "writer",
    password: "private",
    writeEnabled: true,
  });
  expect(sourceResponse.status, await sourceResponse.clone().text()).toBe(201);
  const boundResponse = await scopedCall("collection-bindings", "POST", {
    name: "linked_form_conflict",
    label: "Linked form conflict",
    sourceId: "linked_form_conflict_source",
    resource: "orders",
    fields: {
      id: { type: "Textbox", label: "ID" },
      name: { type: "Textbox", label: "Name" },
    },
  });
  expect(boundResponse.status, await boundResponse.clone().text()).toBe(201);
  const bound = ((await boundResponse.json()) as any).data;

  inspected = {
    ...meta,
    fields: [
      ...meta.fields,
      {
        name: "status",
        nativeType: "text",
        valueType: "string",
        nullable: true,
        generated: false,
        writable: true,
        hasDefault: false,
      },
    ],
  };
  const synced = await scopedCall(
    "collection-bindings/linked_form_conflict/sync",
    "POST",
    { version: bound.version, fields: ["id", "name", "status"] },
  );
  expect(synced.status, await synced.clone().text()).toBe(200);
  const current = ((await synced.json()) as any).data;
  expect(current.version).toBeGreaterThan(bound.version);
  expect(current.config.fields).toHaveProperty("status");

  const staleDraft = {
    ...bound,
    config: {
      ...bound.config,
      fields: {
        ...bound.config.fields,
        name: { ...bound.config.fields.name, label: "Customer" },
      },
    },
  };
  const stalePut = await scopedCall(
    "objects/linked_form_conflict",
    "PUT",
    staleDraft,
  );
  expect(stalePut.status, await stalePut.text()).toBe(409);

  const invalidCurrentDraft = {
    ...current,
    config: {
      ...current.config,
      fields: {
        id: current.config.fields.id,
        name: current.config.fields.name,
      },
    },
  };
  const currentPut = await scopedCall(
    "objects/linked_form_conflict",
    "PUT",
    invalidCurrentDraft,
  );
  expect(currentPut.status, await currentPut.text()).toBe(422);
  const stalePreview = await scopedCall(
    "objects/linked_form_conflict/preview",
    "POST",
    { object: staleDraft },
  );
  expect(stalePreview.status, await stalePreview.text()).toBe(422);
  const saved = await scopedCall("objects/linked_form_conflict");
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({
    data: {
      version: current.version,
      config: { fields: current.config.fields },
    },
  });
});

it("rejects linked designer drafts from a replaced same-version screen identity", async () => {
  const target = createCollectionSourceApp(
    env.DB,
    env.DOCUMENTS,
    "linked-identity-conflict",
    "owner",
    KEY,
    undefined,
    undefined,
    undefined,
    bridge,
  );
  const scopedCall = (path: string, method = "GET", body?: unknown) =>
    call(path, method, body, target);
  const source = await scopedCall("sources", "POST", {
    id: "linked_identity_conflict_source",
    label: "Linked identity conflict",
    kind: "postgres",
    host: "db.internal",
    database: "erp",
    username: "writer",
    password: "private",
    writeEnabled: true,
  });
  expect(source.status, await source.clone().text()).toBe(201);
  const boundResponse = await scopedCall("collection-bindings", "POST", {
    name: "linked_identity_conflict",
    label: "Linked identity conflict",
    sourceId: "linked_identity_conflict_source",
    resource: "orders",
    fields: {
      id: { type: "Textbox", label: "ID" },
      name: { type: "Textbox", label: "Name" },
    },
  });
  expect(boundResponse.status, await boundResponse.clone().text()).toBe(201);
  const bound = ((await boundResponse.json()) as any).data as StudioObject;

  const path = "objects/linked_identity_conflict";
  const originalResponse = await scopedCall(path);
  expect(originalResponse.status).toBe(200);
  const original = ((await originalResponse.json()) as any)
    .data as StudioObject & {
    created_at: string;
  };
  expect(bound.created_at).toBe(original.created_at);
  const replacementCreatedAt = "2026-11-29T00:00:00.000Z";
  await env.DB.prepare(
    "UPDATE studio_objects SET created_at=? WHERE tenant_id=? AND name=?",
  )
    .bind(replacementCreatedAt, "linked-identity-conflict", original.name)
    .run();
  const replacementResponse = await scopedCall(path);
  const replacement = ((await replacementResponse.json()) as any)
    .data as StudioObject & { created_at: string };
  expect(replacement.version).toBe(original.version);
  expect(replacement.created_at).toBe(replacementCreatedAt);

  const staleDraft = {
    ...original,
    config: {
      ...original.config,
      fields: {
        ...original.config.fields,
        name: { ...original.config.fields.name, label: "Stale label" },
      },
    },
  };
  const stalePreview = await scopedCall(`${path}/preview`, "POST", {
    object: staleDraft,
  });
  const staleVersionlessPreviewDraft = {
    ...staleDraft,
    version: undefined,
  };
  const staleVersionlessPreview = await scopedCall(`${path}/preview`, "POST", {
    object: staleVersionlessPreviewDraft,
  });
  const stalePut = await scopedCall(path, "PUT", staleDraft);
  expect([
    stalePreview.status,
    staleVersionlessPreview.status,
    stalePut.status,
  ]).toEqual([409, 409, 409]);

  const versionlessPreviewDraft = { ...replacement } as Partial<
    typeof replacement
  >;
  delete versionlessPreviewDraft.version;
  delete (
    versionlessPreviewDraft as typeof staleDraft & { created_at?: string }
  ).created_at;
  const versionlessPreview = await scopedCall(`${path}/preview`, "POST", {
    object: versionlessPreviewDraft,
  });
  expect(
    versionlessPreview.status,
    await versionlessPreview.clone().text(),
  ).toBe(200);

  const currentDraft = {
    ...replacement,
    config: {
      ...replacement.config,
      fields: {
        ...replacement.config.fields,
        name: {
          ...replacement.config.fields.name,
          label: "Current label",
        },
      },
    },
  };
  const protectedBindingDraft = {
    ...currentDraft,
    config: {
      ...currentDraft.config,
      studio: {
        ...currentDraft.config.studio,
        collection: {
          ...currentDraft.config.studio.collection,
          resource: "other_resource",
        },
      },
    },
  };
  const protectedBindingPreview = await scopedCall(`${path}/preview`, "POST", {
    object: protectedBindingDraft,
  });
  expect(protectedBindingPreview.status).toBe(422);
  const currentPut = await scopedCall(path, "PUT", currentDraft);
  expect(currentPut.status, await currentPut.clone().text()).toBe(200);
  expect(await currentPut.json()).toMatchObject({
    data: {
      created_at: replacementCreatedAt,
      version: (replacement.version ?? 1) + 1,
      config: { fields: { name: { label: "Current label" } } },
    },
  });
  const persisted = await scopedCall(path);
  expect(await persisted.json()).toMatchObject({
    data: {
      created_at: replacementCreatedAt,
      config: { fields: { name: { label: "Current label" } } },
    },
  });
});

it("persists source policy changes into collection metadata for catalog refresh", async () => {
  await call("sources", "POST", {
    id: "catalog",
    label: "Catalog",
    kind: "mysql",
    host: "db.internal",
    database: "erp",
    username: "writer",
    writeEnabled: true,
  });
  await call("collection-bindings", "POST", {
    name: "catalog_orders",
    label: "Catalog orders",
    sourceId: "catalog",
    resource: "orders",
    fields: {
      id: { type: "Textbox", label: "ID" },
      name: { type: "Textbox", label: "Name" },
    },
  });
  await call("sources/catalog", "PUT", { writeEnabled: false });
  const row = await env.DB.prepare(
    "SELECT config FROM studio_objects WHERE tenant_id=? AND name=?",
  )
    .bind("database-tests", "catalog_orders")
    .first<{ config: string }>();
  expect(JSON.parse(row!.config).studio.capabilities.update).toBe(false);
});

it("binds and synchronizes MongoDB native _id metadata", async () => {
  const mongoBridge: DatabaseBridgeClient = {
    ...bridge,
    inspect: async () => ({
      ...meta,
      kind: "collection",
      idType: "objectId",
      primaryKey: ["_id"],
      sampled: true,
      fields: [
        {
          ...meta.fields[0],
          name: "_id",
          nativeType: "objectId",
          generated: true,
          writable: false,
          hasDefault: true,
        },
        meta.fields[1],
      ],
    }),
  };
  const mongoApp = createCollectionSourceApp(
    env.DB,
    env.DOCUMENTS,
    "mongo-native-id",
    "owner",
    KEY,
    undefined,
    undefined,
    undefined,
    mongoBridge,
  );
  expect(
    (
      await call(
        "sources",
        "POST",
        {
          id: "mongo",
          label: "MongoDB",
          kind: "mongodb",
          host: "db.internal",
          database: "fixture",
          writeEnabled: true,
        },
        mongoApp,
      )
    ).status,
  ).toBe(201);
  const bound = await call(
    "collection-bindings",
    "POST",
    {
      name: "mongo_records",
      label: "Mongo records",
      sourceId: "mongo",
      resource: "orders",
      idColumn: "_id",
      idType: "objectId",
      fields: {
        _id: { type: "Textbox", label: "ID" },
        name: { type: "Textbox", label: "Name" },
      },
    },
    mongoApp,
  );
  expect(bound.status, await bound.clone().text()).toBe(201);
  const saved = (await bound.json()) as {
    data: { version: number; config: { fieldOrder: string[] } };
  };
  expect(saved.data.config.fieldOrder).toContain("_id");
  const synced = await call(
    "collection-bindings/mongo_records/sync",
    "POST",
    { version: saved.data.version },
    mongoApp,
  );
  expect(synced.status, await synced.clone().text()).toBe(200);
});
