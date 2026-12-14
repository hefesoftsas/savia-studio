import { env } from "cloudflare:workers";
import { beforeAll, expect, it, vi } from "vitest";
import type { StudioObject } from "@savia/studio-shared/metadata";
import { requestCollectionRows } from "../src/studio/request-collection-records";
import { createCollectionGateway } from "../src/studio/collection-gateway";
import { platformAdministratorAuthenticator } from "./auth-fixtures";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, sql]) => sql);

const object = {
  name: "request_assets",
  config: {
    fields: { name: { type: "text", label: "Name" } },
    studio: {
      requestPage: {
        version: 1,
        source: "savia-request",
        submitLabel: "Run",
        actions: [
          {
            id: "asset-list",
            operationId: "execute_asset-list",
            label: "List",
            labels: {},
            kind: "submit",
            input: {},
            output: {},
          },
          {
            id: "asset-create",
            operationId: "execute_asset-create",
            label: "Create",
            labels: {},
            kind: "submit",
            input: {},
            output: {},
          },
          {
            id: "asset-update",
            operationId: "execute_asset-update",
            label: "Update",
            labels: {},
            kind: "submit",
            input: { id: "record_id" },
            output: {},
          },
          {
            id: "asset-delete",
            operationId: "execute_asset-delete",
            label: "Delete",
            labels: {},
            kind: "submit",
            input: { id: "record_id" },
            output: {},
          },
        ],
        crud: {
          list: "asset-list",
          create: "asset-create",
          update: "asset-update",
          delete: "asset-delete",
          idField: "record_id",
          rowIdKey: "remoteId",
          responseFields: { name: "displayName" },
          rowsPointer: "",
        },
      },
    },
  },
} as unknown as StudioObject;

beforeAll(async () => {
  for (const sql of migrations)
    for (const statement of sql
      .split("--> statement-breakpoint")
      .map((value) =>
        value
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean))
      await env.DB.exec(statement);
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES(?,?,?,?,?) ON CONFLICT(tenant_id,name) DO UPDATE SET label=excluded.label,description=excluded.description,config=excluded.config",
  )
    .bind(
      "tenant:0",
      object.name,
      "Request assets",
      "",
      JSON.stringify(object.config),
    )
    .run();
});

it("runs the configured List action and maps response fields to Studio records", async () => {
  const read = vi.fn(async (pageName: string, actionId: string) => {
    expect(pageName).toBe(object.name);
    expect(actionId).toBe("asset-list");
    return [
      { remoteId: 25, displayName: "First", extra: "kept" },
      { remoteId: "asset-26", displayName: "Second" },
    ];
  });

  await expect(requestCollectionRows(object, read)).resolves.toEqual([
    {
      id: "25",
      name: "First",
    },
    {
      id: "asset-26",
      name: "Second",
    },
  ]);
  expect(read).toHaveBeenCalledTimes(1);
});

it("rejects duplicate row identifiers returned by the configured List action", async () => {
  const read = async () => [
    { remoteId: "same", displayName: "First" },
    { remoteId: "same", displayName: "Second" },
  ];

  await expect(requestCollectionRows(object, read)).rejects.toThrow(
    "Cada registro necesita un identificador único y válido.",
  );
});

it("serves sanitized List rows through the regular Studio records gateway", async () => {
  const actor = await platformAdministratorAuthenticator().authenticate(
    new Request("https://test.local"),
    env.DB,
  );
  const readRequestCollection = vi.fn(async () => [
    { remoteId: "25", displayName: "First", providerToken: "private" },
    { remoteId: "26", displayName: "Second", providerToken: "private" },
  ]);
  const gateway = createCollectionGateway({
    db: env.DB,
    files: env.DOCUMENTS,
    tenant: "tenant:0",
    actor,
    seedObjects: [],
    readRequestCollection,
  });

  const list = await gateway.fetch(
    new Request("https://test.local/api/records/request_assets?perPage=1"),
  );
  expect(list.status).toBe(200);
  expect(await list.json()).toEqual({
    data: [{ id: "25", name: "First" }],
    total: 2,
    page: 1,
    perPage: 1,
  });
  expect(readRequestCollection).toHaveBeenCalledWith(
    "request_assets",
    "asset-list",
  );

  const get = await gateway.fetch(
    new Request("https://test.local/api/records/request_assets/26"),
  );
  expect(get.status).toBe(200);
  expect(await get.json()).toEqual({ data: { id: "26", name: "Second" } });

  const create = await gateway.fetch(
    new Request("https://test.local/api/records/request_assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: { name: "Third" } }),
    }),
  );
  expect(create.status).toBe(403);
});
