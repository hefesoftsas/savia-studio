import { env } from "cloudflare:workers";
import { makeConfig } from "@savia/studio-shared/metadata";
import { expect, it, vi } from "vitest";
import type { AppActor } from "../src/auth/types";
import { sourceDirectory } from "../src/tenant-mcp/source-tools";
import { find, run } from "./agent-fixture";
import { fixture } from "./tenant-mcp-fixture";
import { createTestApp } from "./test-app";

it("discovers only configured fields and reads options through the existing workspace service", async () => {
  const list = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    expect(request.method).toBe("GET");
    expect(url.pathname).toBe(
      "/v1/studio/9471/api/collection-options/order_form/category",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({ page: "2" });
    return Response.json({
      data: [{ value: "A", label: "Option A", providerMetadata: "private" }],
      hasNext: false,
      trace: "private",
    });
  });
  const actor = {
    principal: { id: "admin", isActive: true },
    credential: {
      kind: "oauth",
      scopes: ["savia.api.read", "savia.api.write"],
    },
    globalRoles: [],
    memberships: [{ tenantId: 9471, isActive: true, role: "tenant_admin" }],
  } as AppActor;
  const app = createTestApp({
    documents: env.DOCUMENTS,
    auth: { authenticate: async () => actor },
    externalCollections: { fetch: list },
  });
  const config = makeConfig({
    category: {
      label: "Category",
      type: "Dropdown",
      required: true,
      config: {
        collectionOptions: {
          domain: "reference",
          collection: "classifications",
          valueField: "code",
          labelField: "name",
        },
      },
    },
    status: {
      label: "Status",
      type: "Dropdown",
      required: true,
      options: [{ value: "open", label: "Open" }],
    },
  });
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES ('tenant:9471','order_form','Orders','Orders',?)",
  )
    .bind(JSON.stringify(config))
    .run();
  const query = "?collection=order_form&limit=25";
  const lookup = (response: Awaited<ReturnType<typeof find>>) =>
    response.operations.find((entry) =>
      entry.name.startsWith("savia_order_form_field_options_"),
    );
  const catalog = await find(app, query);
  const options = lookup(catalog)!;
  expect(options).toMatchObject({
    write: false,
    inputSchema: {
      properties: { path: { properties: { field: { enum: ["category"] } } } },
    },
  });
  expect(lookup(await find(fixture("admin").app, query))).toBeUndefined();
  const create = catalog.operations.find((entry) =>
    entry.name.startsWith("savia_order_form_create_"),
  )!;
  expect(create.inputSchema).toMatchObject({
    properties: {
      body: {
        properties: {
          category: { type: "string" },
          status: { enum: ["open"] },
        },
      },
    },
  });
  expect(JSON.stringify(create.inputSchema)).not.toContain('"enum":[]');
  expect(JSON.stringify(options.inputSchema)).not.toContain("classifications");
  for (const args of [
    { path: { field: "status" } },
    { path: { field: "category", object: "other" } },
    { path: { field: "category" }, query: { page: 0 } },
    { path: { field: "category" }, query: { url: "https://untrusted.test" } },
  ])
    expect((await run(app, "read", options.name, args)).status).toBe(422);
  const preflight = await run(app, "validate", options.name, {
    path: { field: "category" },
    query: { page: 2 },
  });
  expect(await preflight.json()).toMatchObject({
    data: { valid: true, operation: { write: false } },
  });
  expect(list).not.toHaveBeenCalled();
  const response = await run(app, "read", options.name, {
    path: { field: "category" },
    query: { page: 2 },
  });
  expect(response.status, await response.clone().text()).toBe(200);
  expect(await response.json()).toEqual({
    data: { data: [{ value: "A", label: "Option A" }], hasNext: false },
  });
  expect(list).toHaveBeenCalledTimes(1);
});

it("lists source metadata without addresses, mappings or credentials", () => {
  const tool = sourceDirectory("/v1/studio/0/api");
  const entry = { id: "source", kind: "mcp", label: "Inventory" };
  expect(
    tool.project?.({
      data: [
        { ...entry, url: "private", token: "private", mapping: "private" },
      ],
    }),
  ).toEqual({ data: [entry] });
});
