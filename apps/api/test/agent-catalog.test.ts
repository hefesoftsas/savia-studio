import { env } from "cloudflare:workers";
import { makeConfig } from "@savia/studio-shared/metadata";
import { expect, it } from "vitest";
import type { AppActor } from "../src/auth/types";
import { operationCatalog } from "../src/tenant-mcp/catalog";
import { agentCatalogSources } from "../src/tenant-mcp/agent-screens";
import { toolName } from "../src/tenant-mcp/tool-name";
import { base, fixture } from "./tenant-mcp-fixture";

it("loads only the relevant catalogs for fixed names without inferring dynamic grants from labels", () => {
  const sources = (name: string) => agentCatalogSources({ name });
  expect(sources("savia_read_my_day_widgets")).toMatchObject({
    core: true,
    employees: false,
    studio: false,
    plugins: new Set(),
    solutions: false,
  });
  expect(sources("savia_list_agent_plugins")).toMatchObject({
    core: false,
    employees: false,
    studio: true,
    plugins: undefined,
    solutions: true,
  });
  expect(sources("savia_list_tenant_employees")).toMatchObject({
    core: false,
    employees: true,
    studio: false,
    plugins: new Set(),
  });
  expect(sources("savia_list_collection_sources")).toMatchObject({
    core: false,
    studio: true,
    plugins: new Set(),
  });
  expect(sources(toolName("read_my_day_widgets", "plugin:test"))).toEqual(
    agentCatalogSources({}),
  );
});

const actor = (id: "admin" | "viewer"): AppActor =>
  ({
    principal: { id, isActive: true },
    credential: {
      kind: "oauth",
      scopes: ["savia.api.read", "savia.api.write"],
    },
    globalRoles: [],
    memberships: [
      {
        tenantId: 9471,
        isActive: true,
        role: id === "admin" ? "tenant_admin" : "viewer",
      },
    ],
  }) as AppActor;

it("discovers tenant workspace operations and omits anonymous tools on request", async () => {
  const { app } = fixture();
  const { tools } = await operationCatalog(
    app,
    env.DB,
    9471,
    actor("admin"),
    true,
    base,
    undefined,
    {},
  );
  expect(tools.some((tool) => tool.public)).toBe(false);
  expect(
    tools.some((tool) => tool.id === "GET /v1/tenants/9471/branding"),
  ).toBe(true);
  expect(tools.some((tool) => tool.id === "GET /v1/workspace-options")).toBe(
    true,
  );
  expect(
    tools.find((tool) => tool.id === "GET /v1/workspace-options")?.fixedQuery,
  ).toEqual({ tenantId: 9471 });
  expect(tools.some((tool) => tool.id.includes("/delivery/"))).toBe(false);
  expect(tools.some((tool) => tool.id.includes("/mcp-servers"))).toBe(false);
  expect(tools.some((tool) => tool.id.includes("/calendar"))).toBe(false);
  expect(
    tools.some((tool) => tool.id === "POST /v1/studio/9471/api/workflows"),
  ).toBe(true);
});

it("limits collection history and record fields to the member's grants", async () => {
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES ('tenant:9471','catalog_tasks','Tasks','Tasks',?)",
  )
    .bind(
      JSON.stringify(
        makeConfig({
          title: { type: "Textbox", label: "Title", required: true },
          private_note: { type: "Textbox", label: "Private note" },
        }),
      ),
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO access_roles(id,scope,name,label,description,enabled,protected) VALUES ('catalog-role','tenant:9471','catalog_role','Catalog role','',1,0)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO access_assignments(scope,principal_id,role_id) VALUES ('tenant:9471','viewer','catalog-role')",
  ).run();
  await env.DB.prepare(
    "INSERT INTO access_grants(id,scope,role_id,resource,action,predicate,fields) VALUES ('catalog-read','tenant:9471','catalog-role','collection:catalog_tasks','read','{\"all\":true}','[\"title\"]')",
  ).run();
  const { app } = fixture("viewer");
  const { tools } = await operationCatalog(
    app,
    env.DB,
    9471,
    actor("viewer"),
    false,
    base,
    undefined,
    {},
  );
  expect(
    tools.some(
      (tool) =>
        tool.id === "GET /v1/studio/9471/api/record-history/catalog_tasks/{id}",
    ),
  ).toBe(true);
  expect(
    tools.some(
      (tool) =>
        tool.id ===
        "PUT /v1/studio/9471/api/record-history/catalog_tasks/{id}/{version}/restore",
    ),
  ).toBe(false);
  expect(
    tools.some(
      (tool) =>
        tool.id === "POST /v1/studio/9471/api/record-notes/catalog_tasks/{id}",
    ),
  ).toBe(false);
  const record = tools.find(
    (tool) => tool.id === "GET /v1/studio/9471/api/records/catalog_tasks",
  );
  expect(record).toBeDefined();
  expect(JSON.stringify(record?.inputSchema)).not.toContain("private_note");
  expect(tools.some((tool) => tool.id.includes("9472"))).toBe(false);
});

it("uses only the configured Flows service in the current tenant and never returns node execution data", async () => {
  const { createTestApp } = await import("./test-app");
  const requests: Request[] = [];
  const appFor = (role: "admin" | "viewer", enabled: boolean) =>
    createTestApp({
      auth: { authenticate: async () => actor(role) },
      saviaFlows: enabled
        ? {
            bridgeSecret: crypto.randomUUID(),
            service: {
              fetch: async (request) => {
                requests.push(request);
                const { pathname } = new URL(request.url);
                if (pathname.endsWith("/workflows"))
                  return Response.json({
                    workflows: [
                      {
                        id: flow,
                        name: "Review",
                        trigger: "manual",
                        enabled: true,
                        nodes: [{ input: "private configuration" }],
                      },
                    ],
                  });
                if (pathname.endsWith("/executions"))
                  return Response.json({
                    executions: [
                      {
                        id: "execution",
                        workflowId: flow,
                        status: "error",
                        error: "private error trace",
                        nodeExecutions: [{ data: "private result" }],
                      },
                    ],
                  });
                return Response.json({
                  id: crypto.randomUUID(),
                  workflowId: flow,
                  status: "submitted",
                  nodeExecutions: [{ data: "private node result" }],
                });
              },
            },
          }
        : undefined,
    });
  const flow = crypto.randomUUID();
  const path = base + "/v1/tenants/9471/agent-tools";
  const headers = {
    authorization: "Bearer user",
    "content-type": "application/json",
  };
  async function discover(app: ReturnType<typeof appFor>) {
    const response = await app.request(path + "?screen=savia-flows", {
      headers,
    });
    expect(response.status).toBe(200);
    return (
      (await response.json()) as {
        data: { operations: { name: string; write: boolean }[] };
      }
    ).data.operations;
  }
  expect(await discover(appFor("admin", false))).toEqual([]);
  const member = appFor("viewer", true);
  const allowed = await discover(member);
  expect(allowed).toHaveLength(4);
  expect(allowed.filter((op) => op.write)).toHaveLength(1);
  const run = allowed.find((op) => op.name.startsWith("savia_flows_run_"))!;
  expect(run.write).toBe(true);
  const admin = await discover(appFor("admin", true));
  expect(admin.filter((op) => op.write)).toHaveLength(3);
  const call = (effect: string, input: unknown, name = run.name) =>
    member.request(
      path + "/" + effect,
      {
        headers,
        method: "POST",
        body: JSON.stringify({ name, arguments: input }),
      },
      { DB: env.DB } as never,
    );
  const args = { path: { workflowId: flow }, body: { title: "Example" } };
  expect((await call("read", args)).status).toBe(404);
  expect(
    (await call("write", { ...args, query: { tenant: "tenant:9472" } })).status,
  ).toBe(422);
  expect(requests).toHaveLength(0);
  const response = await call("write", args);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(await response.json()).toEqual({
    data: { id: expect.any(String), workflowId: flow, status: "submitted" },
  });
  expect(requests).toHaveLength(1);
  const request = requests[0];
  const target = new URL(request.url);
  expect(target.pathname).toBe("/tenant:9471/workflows/" + flow + "/execute");
  expect([...target.searchParams.entries()]).toEqual([
    ["tenant", "tenant:9471"],
  ]);
  expect(request.method).toBe("POST");
  expect(request.headers.has("x-savia-flows-context")).toBe(true);
  expect(request.headers.has("authorization")).toBe(false);
  expect(await request.json()).toEqual(args.body);
  const read = async (action: string, input = {}) => {
    const name = allowed.find((op) =>
      op.name.startsWith("savia_flows_" + action + "_"),
    )!.name;
    const response = await call("read", input, name);
    expect(response.status).toBe(200);
    return response.json();
  };
  expect(await read("list")).toEqual({
    data: {
      workflows: [
        { id: flow, name: "Review", trigger: "manual", enabled: true },
      ],
    },
  });
  expect(
    await read("executions", { query: { workflowId: flow, limit: 2 } }),
  ).toEqual({
    data: {
      executions: [{ id: "execution", workflowId: flow, status: "error" }],
    },
  });
  const query = new URL(requests[2].url).searchParams;
  expect(query.get("workflowId")).toBe(flow);
  expect(query.get("limit")).toBe("2");
  expect(query.get("tenant")).toBe("tenant:9471");
});
