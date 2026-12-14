import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestApp } from "./test-app";
import {
  platformAdministratorAuthenticator,
  agencyAdministratorAuthenticator,
  agencyMemberAuthenticator,
} from "./auth-fixtures";
import type { Authenticator } from "../src/auth/types";
import { generateRequestPage } from "@savia/studio-shared/request-page";
import type { RealtimeHubClient } from "../src/realtime/hub-client";
const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, sql]) => sql);
const document = {
  openapi: "3.1.0",
  paths: {
    "/api/flows/test-request/runs": {
      post: {
        operationId: "execute_test-request",
        summary: "Test request",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  input: {
                    type: "object",
                    properties: {
                      plate: { type: "string", title: "Placa" },
                      reference: { type: "string", title: "Reference" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};
const object = generateRequestPage(document, {
  name: "generated",
  label: "Generated",
  operationIds: ["test-request"],
});
const provider = vi.fn(async (request: Request) => {
  const path = new URL(request.url).pathname;
  if (path === "/api/openapi.json") return Response.json(document);
  if (path === "/api/flows/test-request")
    return Response.json({
      id: "test-request",
      name: "Test",
      kind: "request",
      steps: [],
    });
  if (path === "/api/flows/test-request/runs")
    return Response.json({
      id: crypto.randomUUID(),
      flowId: "test-request",
      mode: "mock",
      status: "success",
      createdAt: new Date().toISOString(),
      versionId: null,
      steps: [],
      result: { simulated: true },
    });
  throw new Error("Unexpected path");
});
function appFor(
  auth: Authenticator = platformAdministratorAuthenticator(),
  realtime?: RealtimeHubClient,
) {
  return createTestApp({
    auth,
    saviaRequestService: { fetch: provider },
    realtime,
  });
}
const input = () => ({
  id: crypto.randomUUID(),
  tenantId: 0,
  pageName: "generated",
  actionId: "test-request",
  mode: "mock",
  values: { plate: "TESTCAR", reference: "TEST" },
});
const post = (app: ReturnType<typeof appFor>, body: unknown) =>
  app.request("/v1/request-pages/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
beforeAll(async () => {
  for (const sql of migrations)
    for (const statement of sql
      .split("--> statement-breakpoint")
      .map((v) =>
        v
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean))
      await env.DB.exec(statement);
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES(?,?,?,?,?)",
  )
    .bind(
      "tenant:0",
      object.name,
      object.label,
      object.description,
      JSON.stringify(object.config),
    )
    .run();
});
describe("generated request pages", () => {
  it("publishes a private completion hint after persisting a run", async () => {
    const events: Array<{ room: string; event: Record<string, unknown> }> = [];
    const realtime: RealtimeHubClient = {
      publish: (room, event) => events.push({ room, event }),
      issue: async () => ({
        ticket: "ticket",
        expiresAt: new Date().toISOString(),
      }),
      forward: async () => new Response(),
    };
    const body = input();
    const response = await post(
      appFor(platformAdministratorAuthenticator(), realtime),
      body,
    );
    expect(response.status).toBe(200);
    expect(events).toContainEqual({
      room: "principal:test-platform-admin",
      event: expect.objectContaining({
        topic: "request-pages",
        type: "updated",
        collection: "generated",
        id: body.id,
      }),
    });
  });

  it("persists results and does not repeat a provider call on replay or history reads", async () => {
    const app = appFor(),
      body = input();
    provider.mockClear();
    const response = await post(app, body);
    expect(response.status).toBe(200);
    const run = (await response.json()) as any;
    expect(run.status).toBe("complete");
    expect(run.values.plate).toBe("TESTCAR");
    expect((await post(app, body)).status).toBe(200);
    const history = await app.request(
      "/v1/request-pages/runs?tenantId=0&pageName=generated",
    );
    expect(
      ((await history.json()) as any).data.some((r: any) => r.id === body.id),
    ).toBe(true);
    expect(
      provider.mock.calls.filter(([r]) => r.method === "POST"),
    ).toHaveLength(1);
    expect(
      (
        await post(app, {
          ...body,
          values: { ...body.values, plate: "CHANGED" },
        })
      ).status,
    ).toBe(409);
  });
  it("reuses a saved execution when the same values arrive in another key order", async () => {
    const app = appFor();
    const body = input();
    provider.mockClear();
    const created = await post(app, body);
    expect(created.status, await created.text()).toBe(200);
    const replay = await post(app, {
      ...body,
      values: { reference: "TEST", plate: "TESTCAR" },
    });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({
      id: body.id,
      status: "complete",
    });
    expect(
      provider.mock.calls.filter(([request]) => request.method === "POST"),
    ).toHaveLength(1);
  });

  it("reuses one execution for simultaneous submissions with reordered values", async () => {
    const app = appFor();
    const body = input();
    provider.mockClear();
    const responses = await Promise.all([
      post(app, body),
      post(app, { ...body, values: { reference: "TEST", plate: "TESTCAR" } }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    for (const response of responses)
      expect(await response.json()).toMatchObject({ id: body.id });
    expect(
      provider.mock.calls.filter(([request]) => request.method === "POST"),
    ).toHaveLength(1);
  });

  it("rejects undeclared actions and invalid forms before contacting providers", async () => {
    provider.mockClear();
    expect(
      (await post(appFor(), { ...input(), actionId: "arbitrary-flow" })).status,
    ).toBe(404);
    expect(
      (
        await post(appFor(), {
          ...input(),
          values: { plate: "", reference: "TEST" },
        })
      ).status,
    ).toBe(400);
    expect(
      provider.mock.calls.filter(([r]) => r.method === "POST"),
    ).toHaveLength(0);
  });
  it("validates changed contracts including serialized JSON before execution", async () => {
    const properties =
      document.paths["/api/flows/test-request/runs"].post.requestBody.content[
        "application/json"
      ].schema.properties.input.properties;
    const original = properties.plate;
    try {
      for (const schema of [
        { type: "string", enum: ["OTHER"] },
        {
          type: "string",
          contentSchema: {
            type: "object",
            required: ["year"],
            properties: { year: { type: "integer" } },
          },
        },
      ]) {
        properties.plate = schema as typeof original;
        provider.mockClear();
        const response = await post(appFor(), {
          ...input(),
          values: { plate: '{"year":"invalid"}', reference: "TEST" },
        });
        expect(response.status).toBe(400);
        expect(await response.text()).toContain("contrato vigente de plate");
        expect(
          provider.mock.calls.filter(([r]) => r.method === "POST"),
        ).toHaveLength(0);
      }
    } finally {
      properties.plate = original;
    }
  });
  it("retains the existing request execution permissions and isolates user histories", async () => {
    expect(
      (await post(appFor(agencyMemberAuthenticator()), input())).status,
    ).toBe(403);
    const original = platformAdministratorAuthenticator();
    const other: Authenticator = {
      async authenticate(request) {
        const actor = await original.authenticate(request);
        return {
          ...actor,
          principal: { ...actor.principal, id: "another-admin" },
        };
      },
    };
    const response = await appFor(other).request(
      "/v1/request-pages/runs?tenantId=0&pageName=generated",
    );
    expect(((await response.json()) as any).data).toEqual([]);
  });
});

it("keeps request results generic across solution installations", async () => {
  const serviceDocument = JSON.parse(
    JSON.stringify(document).replaceAll(
      "test-request",
      "example-lookup-autos-provider",
    ),
  );
  const page = generateRequestPage(serviceDocument, {
    name: "service_lookup",
    label: "Lookup",
    operationIds: ["example-lookup-autos-provider"],
  });
  for (const scope of ["tenant:0"]) {
    await env.DB.prepare(
      "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES(?,?,?,?,?)",
    )
      .bind(
        scope,
        page.name,
        page.label,
        page.description,
        JSON.stringify(page.config),
      )
      .run();
  }
  const api = createTestApp({
    auth: platformAdministratorAuthenticator(),
    saviaRequestService: {
      fetch: async (request: Request) => {
        if (new URL(request.url).pathname === "/api/openapi.json")
          return Response.json(serviceDocument);
        if (request.method === "GET")
          return Response.json({
            id: "example-lookup-autos-provider",
            kind: "lookup",
          });
        return Response.json({
          id: crypto.randomUUID(),
          flowId: "example-lookup-autos-provider",
          mode: "mock",
          status: "success",
          createdAt: new Date().toISOString(),
          versionId: null,
          steps: [],
          result: { response: { placa: "TESTCAR", modelo: 2024 } },
        });
      },
    },
  });
  for (const tenantId of [0]) {
    const response = await post(api, {
      ...input(),
      tenantId,
      pageName: page.name,
      actionId: "example-lookup-autos-provider",
    });
    expect(response.status).toBe(200);
    const saved = await response.json<any>();
    expect(saved.result?.type, JSON.stringify(saved)).toBe("request");
    expect(saved.result.data.result.placa).toBe("TESTCAR");
  }
});

it("scopes configured CRUD lists to active tenant administrators", async () => {
  const field = { type: "string" };
  const fields = {
    "asset-list": {},
    "asset-create": { name: field },
    "asset-update": { id: field, name: field },
    "asset-delete": { id: field },
  };
  const catalog = {
    openapi: "3.1.0",
    paths: Object.fromEntries(
      Object.entries(fields).map(([id, properties]) => [
        `/api/flows/${id}/runs`,
        {
          post: {
            operationId: `execute_${id}`,
            requestBody: {
              content: {
                "application/json": {
                  schema: { properties: { input: { properties } } },
                },
              },
            },
          },
        },
      ]),
    ),
  };
  const page = generateRequestPage(catalog, {
    name: "tenant_assets",
    label: "Assets",
    operationIds: [],
    crud: {
      list: "asset-list",
      create: "asset-create",
      update: "asset-update",
      delete: "asset-delete",
      idField: "record_id",
      rowIdKey: "externalId",
      responseFields: { name: "displayName" },
      rowsPointer: "/items",
    },
  });
  await env.DB.prepare(
    "INSERT INTO tenants(id,id_slug,name,kind,is_active,created_at,updated_at) VALUES(101,'request-assets','Request assets','commercial',1,'2026-01-01','2026-01-01')",
  ).run();
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES(?,?,?,?,?)",
  )
    .bind(
      "tenant:101",
      page.name,
      page.label,
      page.description,
      JSON.stringify(page.config),
    )
    .run();
  const fetch = vi.fn(async (request: Request) => {
    expect(request.headers.get("x-savia-tenant")).toBe("tenant:101");
    const path = new URL(request.url).pathname;
    if (path === "/api/openapi.json") return Response.json(catalog);
    if (path === "/api/flows/asset-list")
      return Response.json({ id: "asset-list", kind: "request" });
    expect(path).toBe("/api/flows/asset-list/runs");
    return Response.json({
      id: crypto.randomUUID(),
      flowId: "asset-list",
      status: "success",
      mode: "mock",
      createdAt: new Date().toISOString(),
      versionId: null,
      steps: [],
      result: {
        items: [{ externalId: "asset-1", displayName: "Example", extra: 42 }],
      },
    });
  });
  const admin = createTestApp({
    auth: agencyAdministratorAuthenticator(),
    saviaRequestService: { fetch },
  });
  const viewer = createTestApp({
    auth: agencyMemberAuthenticator(),
    saviaRequestService: { fetch },
  });
  const body = {
    ...input(),
    tenantId: 101,
    pageName: page.name,
    actionId: "asset-list",
    values: {},
  };

  expect((await admin.request("/v1/request-pages/openapi.json")).status).toBe(
    403,
  );
  expect((await post(viewer, body)).status).toBe(403);
  expect((await post(admin, { ...body, tenantId: 102 })).status).toBe(403);
  const undeclared = await post(admin, { ...body, actionId: "other-flow" });
  expect(undeclared.status, await undeclared.text()).toBe(404);
  expect(fetch).not.toHaveBeenCalled();

  const response = await post(admin, body);
  expect(response.status).toBe(200);
  const run = await response.json<{
    status: string;
    result: { data: unknown };
  }>();
  expect(run.status).toBe("complete");
  expect(run.result.data).toEqual([
    { externalId: "asset-1", displayName: "Example" },
  ]);
  expect(fetch).toHaveBeenCalledTimes(3);

  await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=101").run();
  expect((await post(admin, { ...body, id: crypto.randomUUID() })).status).toBe(
    404,
  );
  expect(fetch).toHaveBeenCalledTimes(3);
});
