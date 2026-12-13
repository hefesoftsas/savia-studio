import { afterAll, beforeAll, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { getPlatformProxy } from "wrangler";
import worker from "./index";
import type { Env } from "./env";

let platform: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;

beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  for (const migration of readdirSync("migrations")
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    const statements = readFileSync("migrations/" + migration, "utf8")
      .split(";")
      .map((statement) =>
        statement.replace(/^.*--> statement-breakpoint.*$/gm, ""),
      )
      .filter((statement) => statement.trim());
    for (const statement of statements)
      await platform.env.DB.prepare(statement).run();
  }
});

afterAll(async () => {
  await platform?.dispose();
});

it("runs background health and provider contract checks without a browser", async () => {
  const tenant = "tenant:941";
  const now = Date.now();
  const at = new Date(now).toISOString();
  let providerDocument: Record<string, unknown> = {
    openapi: "3.1.0",
    info: { title: "Synthetic local provider", version: "1" },
    paths: {
      "/orders": {
        post: {
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    id: { type: "string", example: "PRIVATE_FIXTURE_VALUE" },
                  },
                },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        Order: {
          type: "object",
          properties: {
            id: { type: "string", default: "PRIVATE_FIXTURE_VALUE" },
          },
        },
      },
    },
  };
  let providerRequests = 0;
  const server = createServer((_request, response) => {
    providerRequests++;
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(providerDocument));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  (
    platform.env as Env & { PROVIDER_OPENAPI_SPECS?: string }
  ).PROVIDER_OPENAPI_SPECS = JSON.stringify([
    {
      id: "orders-api",
      tenantId: tenant,
      url: `http://127.0.0.1:${port}/openapi.json`,
      flowIds: ["orders"],
    },
  ]);
  const oldDefinition = JSON.stringify({
    id: "orders",
    name: "Orders",
    input: { account_id: "" },
  });
  await platform.env.DB.prepare(
    "INSERT INTO tenant_flow_versions(id,tenant_id,flow_id,definition,created_at) VALUES(?,?,?,?,?)",
  )
    .bind("orders-v1", tenant, "orders", oldDefinition, at)
    .run();
  await platform.env.DB.prepare(
    "INSERT INTO tenant_flow_runs(id,tenant_id,flow_id,version_id,mode,status,created_at,summary) VALUES(?,?,?,?,?,?,?,?)",
  )
    .bind(
      "other-tenant-run",
      "tenant:942",
      "other-flow",
      null,
      "mock",
      "success",
      at,
      JSON.stringify({ durationMs: 3, steps: [] }),
    )
    .run();
  await platform.env.DB.prepare(
    "INSERT INTO tenant_flow_runs(id,tenant_id,flow_id,version_id,mode,status,created_at,summary) VALUES(?,?,?,?,?,?,?,?)",
  )
    .bind(
      "run-1",
      tenant,
      "orders",
      "orders-v1",
      "live",
      "failed",
      at,
      JSON.stringify({ durationMs: 18, steps: [] }),
    )
    .run();
  for (let index = 0; index < 2; index++)
    await platform.env.DB.prepare(
      "INSERT INTO tenant_flow_runs(id,tenant_id,flow_id,version_id,mode,status,created_at,summary) VALUES(?,?,?,?,?,?,?,?)",
    )
      .bind(
        `run-failed-${index}`,
        tenant,
        "orders",
        "orders-v1",
        "live",
        "failed",
        new Date(now - (index + 1) * 1000).toISOString(),
        JSON.stringify({ durationMs: 19 + index, steps: [] }),
      )
      .run();
  for (let index = 0; index < 10; index++)
    await platform.env.DB.prepare(
      "INSERT INTO tenant_flow_runs(id,tenant_id,flow_id,version_id,mode,status,created_at,summary) VALUES(?,?,?,?,?,?,?,?)",
    )
      .bind(
        `run-success-${index}`,
        tenant,
        "orders",
        "orders-v1",
        "mock",
        "success",
        new Date(now - index * 1000).toISOString(),
        JSON.stringify({ durationMs: index < 5 ? 800 : 100, steps: [] }),
      )
      .run();
  await platform.env.DB.prepare(
    "INSERT INTO savia_request_connections(tenant_id,id,name,allowed_hosts,credentials,updated_at,expires_at) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(
      tenant,
      "production::vendor",
      "Vendor",
      "[]",
      "{}",
      at,
      new Date(now + 2 * 86400000).toISOString(),
    )
    .run();
  await platform.env.DB.prepare(
    "INSERT INTO savia_request_connectors(tenant_id,id,revision,definition) VALUES(?,?,?,?)",
  )
    .bind(
      tenant,
      "order-sync",
      "1",
      JSON.stringify({
        id: "order-sync",
        name: "Order sync",
        actions: [{ flowId: "orders", name: "Create order" }],
      }),
    )
    .run();

  try {
    await worker.scheduled(
      { cron: "0 * * * *", scheduledTime: now, noRetry() {} },
      platform.env,
    );
    const first = await platform.env.DB.prepare(
      "SELECT snapshot FROM savia_request_monitor_snapshots WHERE tenant_id=?",
    )
      .bind(tenant)
      .first<{ snapshot: string }>();
    expect(first).not.toBeNull();
    const initial = JSON.parse(first!.snapshot);
    expect(initial.groups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ flow: "orders", status: "failed", total: 3 }),
      ]),
    );
    expect(
      initial.groups.find(
        (group: { status: string }) => group.status === "failed",
      ),
    ).toMatchObject({ total: 3, averageMs: 19, recurrent: true });
    expect(
      initial.groups.find(
        (group: { status: string }) => group.status === "success",
      ),
    ).toMatchObject({ degraded: true });
    expect(initial.expiring[0]).toMatchObject({
      environment: "production",
      name: "Vendor",
    });
    expect(initial.contracts).toEqual([]);
    const otherTenantSnapshot = await platform.env.DB.prepare(
      "SELECT snapshot FROM savia_request_monitor_snapshots WHERE tenant_id=?",
    )
      .bind("tenant:942")
      .first<{ snapshot: string }>();
    expect(JSON.parse(otherTenantSnapshot!.snapshot)).toMatchObject({
      providers: [],
      providerContracts: [],
    });
    expect(providerRequests).toBe(1);
    const savedProvider = await platform.env.DB.prepare(
      "SELECT contract FROM savia_request_provider_contract_state WHERE tenant_id=? AND provider_id=?",
    )
      .bind(tenant, "orders-api")
      .first<{ contract: string }>();
    expect(savedProvider?.contract).not.toContain("PRIVATE_FIXTURE_VALUE");

    const nextDefinition = JSON.stringify({
      id: "orders",
      name: "Orders",
      input: { account_id: "", region: "" },
    });
    await platform.env.DB.prepare(
      "INSERT INTO tenant_flow_versions(id,tenant_id,flow_id,definition,created_at) VALUES(?,?,?,?,?)",
    )
      .bind(
        "orders-v2",
        tenant,
        "orders",
        nextDefinition,
        new Date(now + 1).toISOString(),
      )
      .run();
    providerDocument = {
      openapi: "3.1.0",
      info: { title: "Synthetic local provider", version: "2" },
      paths: {
        "/orders": {
          post: {
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      id: { type: "integer", example: "DO_NOT_PERSIST" },
                      quantity: { type: "number", example: 2 },
                    },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          Order: {
            type: "object",
            properties: {
              id: { type: "integer", default: 2 },
              quantity: { type: "number", example: 2 },
            },
          },
        },
      },
    };

    await worker.scheduled(
      { cron: "0 * * * *", scheduledTime: now + 3600001, noRetry() {} },
      platform.env,
    );
    const second = await platform.env.DB.prepare(
      "SELECT snapshot FROM savia_request_monitor_snapshots WHERE tenant_id=?",
    )
      .bind(tenant)
      .first<{ snapshot: string }>();
    const updated = JSON.parse(second!.snapshot);
    expect(updated.checkedAt).toBe(new Date(now + 3600001).toISOString());
    expect(updated.contracts).toEqual([
      expect.objectContaining({
        flowId: "orders",
        versionId: "orders-v2",
        added: ["/region"],
        removed: [],
        changed: [],
        consumers: [
          {
            connectorId: "order-sync",
            connectorName: "Order sync",
            actions: ["Create order"],
          },
        ],
      }),
    ]);
    expect(updated.providerContracts).toEqual([
      expect.objectContaining({
        providerId: "orders-api",
        added: expect.arrayContaining([expect.stringContaining("quantity")]),
        removed: [],
        changed: expect.arrayContaining([
          expect.objectContaining({
            path: expect.stringContaining("properties/id"),
            from: '{"type":"string"}',
            to: '{"type":"integer"}',
          }),
        ]),
        consumers: [
          {
            connectorId: "order-sync",
            connectorName: "Order sync",
            actions: ["Create order"],
          },
        ],
      }),
    ]);
    const event = await platform.env.DB.prepare(
      "SELECT change_json FROM savia_request_provider_contract_events WHERE tenant_id=? AND provider_id=?",
    )
      .bind(tenant, "orders-api")
      .first<{ change_json: string }>();
    expect(event?.change_json).not.toContain("DO_NOT_PERSIST");
    expect(event?.change_json).not.toContain("PRIVATE_FIXTURE_VALUE");
  } finally {
    delete (platform.env as Env & { PROVIDER_OPENAPI_SPECS?: string })
      .PROVIDER_OPENAPI_SPECS;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
