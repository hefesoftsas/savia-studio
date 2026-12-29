import { makeConfig } from "@savia/studio-shared/metadata";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { fixture, base, chat } from "./tenant-mcp-fixture";

it("advertises the workspace and portable schemas for both public form tools", async () => {
  const { admin, mcp } = fixture("admin", true);
  const response = await admin("POST", {
    name: "Workspace forms",
    handle: "workspace-forms",
    enabled: true,
    operations: ["POST /v1/public-forms", "GET /v1/public-forms"],
  });
  expect(response.status).toBe(200);
  const { data } = (await response.json()) as { data: { id: string } };
  const url = base + "/mcp/workspace-forms/" + data.id;
  const readResult = async (method: string) => {
    const { status, text } = await mcp(url, method, {}, true);
    expect(status).toBe(200);
    const message = JSON.parse(text.match(/^data: (.+)$/m)?.[1] ?? text);
    expect(message.error).toBeUndefined();
    return message.result;
  };
  const { tools } = await readResult("tools/list");
  expect(tools).toHaveLength(2);
  const publish = tools.find(
    (tool: { name: string }) => tool.name === "publicar_formulario",
  );
  const body = publish.inputSchema.properties.body;
  expect(body.properties.publicTitle).toMatchObject({
    type: "string",
    minLength: 1,
    maxLength: 80,
    pattern: "^[^<>]+$",
  });
  expect(body.properties).not.toHaveProperty("tenantId");
  expect(body.required).toEqual(["objectName", "kind"]);
  expect(publish.annotations.readOnlyHint).toBe(false);
  expect(publish.title).toBe("Publicar un formulario");
  expect(publish.annotations.title).toBe(publish.title);
  expect(publish._meta).toMatchObject({
    "openai/toolInvocation/invoking": "Publicando el formulario…",
    "openai/toolInvocation/invoked": "Publicación del formulario",
    securitySchemes: [
      { type: "oauth2", scopes: ["savia.api.read", "savia.api.write"] },
    ],
  });
  expect(tools).toContainEqual(
    expect.objectContaining({
      name: "consultar_formularios_publicos",
      description: expect.stringContaining(
        "formularios públicos de una colección",
      ),
      annotations: expect.objectContaining({ readOnlyHint: true }),
    }),
  );
  const discovery = await readResult("server/discover");
  expect(discovery._meta["io.modelcontextprotocol/serverInfo"]).toMatchObject({
    title: "Workspace forms",
    description: expect.stringContaining("Savia"),
    websiteUrl: base,
    icons: [
      {
        src: base + "/savia-icon-192-v6.png",
        mimeType: "image/png",
        sizes: ["192x192"],
      },
    ],
  });
});

it("checks tenant administration, restricts discovery and execution, and revokes existing URLs", async () => {
  const { admin, mcp } = fixture("admin", true);
  expect((await fixture("viewer").admin()).status).toBe(403);
  expect((await fixture("other").admin()).status).toBe(403);
  const response = await admin();
  expect(response.status, await response.clone().text()).toBe(200);
  const { data } = (await response.json()) as any;
  expect(
    data.operations.some((t: any) => t.id === "GET /v1/public-forms"),
  ).toBe(true);
  expect(JSON.stringify(data)).not.toContain("Private prompt");
  expect(JSON.stringify(data)).not.toContain("Agent 9472");
  const employee = data.operations.find((t: any) =>
    t.id.startsWith("employee:"),
  );
  const config = {
    name: "Limited",
    enabled: true,
    operations: [employee.id, "POST /v1/public-forms"],
  };
  expect(
    (await admin("POST", { ...config, operations: ["GET /v1/tenants/9472"] }))
      .status,
  ).toBe(400);
  const created = await admin("POST", config);
  expect(created.status, await created.clone().text()).toBe(200);
  const {
    data: { id },
  } = (await created.json()) as any;
  const url = base + "/mcp/" + id;
  expect((await fixture("other").mcp(url, "tools/list")).status).toBe(403);
  const init = await mcp(url, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  expect(init.text).toContain("savia-tenant");
  const list = await mcp(url, "tools/list", {}, true);
  expect(list.text).toContain(employee.name);
  expect(list.text).toContain("publicar_formulario");
  expect((await fixture().mcp(url, "tools/list")).text).not.toContain(
    "publicar_formulario",
  );
  const call = { name: employee.name, arguments: { message: "Hi" } };
  expect(
    (await mcp(url, "tools/call", { ...call, name: "savia_execute_command" }))
      .text,
  ).toContain("Tool unavailable");
  expect(
    (
      await mcp(url, "tools/call", {
        ...call,
        arguments: { tenantId: 9472, message: "Hi" },
      })
    ).text,
  ).toContain("Invalid tool arguments");
  expect(chat).not.toHaveBeenCalled();
  const result = await mcp(url, "tools/call", call);
  expect(result.text).toContain("Hello");
  expect(chat).toHaveBeenCalledWith(
    expect.objectContaining({
      responseMode: "text",
      workspaceTenantId: 9471,
      authorization: "Bearer internal",
    }),
  );
  expect(
    (
      await admin(
        "PUT",
        { ...config, operations: ["GET /v1/public-forms"] },
        "/" + id,
      )
    ).status,
  ).toBe(200);
  expect((await mcp(url, "tools/call", call)).text).toContain(
    "Tool unavailable",
  );
  expect(
    (await admin("PUT", { ...config, enabled: false }, "/" + id)).status,
  ).toBe(200);
  expect((await mcp(url, "tools/list")).status).toBe(404);
  expect((await admin("DELETE", undefined, "/" + id)).status).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM access_audit WHERE scope='tenant:9471' AND actor_id='admin' AND target_id=?",
    )
      .bind(id)
      .first("n"),
  ).toBe(4);
  expect((await mcp(url, "tools/list")).status).toBe(404);
});

it("uses tenant-bound collections, forms and installed plugin tools, and drops disabled installations", async () => {
  const { admin, mcp } = fixture("admin", true);
  const manifest = JSON.stringify({
    format: "savia.extension",
    formatVersion: 1,
    id: "custom.tasks",
    version: "1.0.0",
    label: "Tasks",
    description: "Tasks",
    apiVersion: 1,
  });
  const store = JSON.stringify({
    format: "savia.store",
    formatVersion: 1,
    screens: [{ object: "tasks" }],
    actions: [
      {
        id: "example",
        kind: "simulation",
        output: { answer: "Example result" },
      },
    ],
    mcpServers: [
      {
        id: "operations",
        label: "Task operations",
        description: "Read task information.",
        tools: [
          {
            name: "example",
            title: "Consultar el estado de una tarea",
            actionId: "example",
            description: "A task example",
            write: false,
            inputSchema: { type: "object", properties: {} },
          },
        ],
      },
    ],
  });
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES ('tenant:9471','tasks','Tasks','Tasks',?)",
  )
    .bind(
      JSON.stringify(
        makeConfig({
          name: { type: "Textbox", label: "Name", required: true },
        }),
      ),
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) VALUES ('tenant:9471','custom.tasks','1.0.0',?,?,'export default {}','test',17)",
  )
    .bind(manifest, store)
    .run();
  await env.DB.prepare(
    "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) VALUES ('tenant:9471','custom.tasks','1.0.0',?,1)",
  )
    .bind(manifest)
    .run();
  const { data } = (await (await admin()).json()) as any;
  const plugin = data.presets.find((p: any) => p.plugin === "custom.tasks");
  const selected = data.operations.find(
    (op: any) => op.id === plugin.operations[0],
  );
  expect(selected.title).toBe("Consultar el estado de una tarea");
  expect(selected.name).toMatch(/^savia_example_/);
  const operations = [
    ...plugin.operations,
    "GET /v1/studio/9471/api/records/tasks",
    "POST /v1/studio/9471/api/records/tasks",
    "GET /v1/public-forms",
    "GET /api/assistant/mcp/employees",
  ];
  const create = await admin("POST", {
    name: "Tasks",
    enabled: true,
    operations,
  });
  expect(create.status, await create.clone().text()).toBe(200);
  const url = base + "/mcp/" + ((await create.json()) as any).data.id;
  const list = await mcp(url, "tools/list");
  expect(list.text).toContain(selected.title);
  expect(list.text).toContain(selected.name);
  const call = async (key: string, args: unknown = {}, client = mcp) =>
    (
      await client(url, "tools/call", {
        name: data.operations.find((op: any) => op.id === key).name,
        arguments: args,
      })
    ).text;
  const profiles = await call(operations[4]);
  expect(profiles).toContain("Agent 9471");
  expect(profiles).not.toContain("Agent 9472");
  expect(profiles).not.toContain("Private prompt");
  expect(await call(operations[0], {}, fixture().mcp)).toContain(
    "Example result",
  );
  expect(
    await call(operations[2], { body: { name: "Example task" } }),
  ).toContain("Example task");
  expect(await call(operations[1])).toContain("Example task");
  expect(
    await call(operations[3], {
      query: { objectName: "tasks", tenantId: 9472 },
    }),
  ).toContain("Invalid tool arguments");
  expect(
    await call(operations[3], { query: { objectName: "tasks" } }),
  ).toContain("data");
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id='tenant:9471' AND id='custom.tasks'",
  ).run();
  expect(await call(operations[0])).toContain("Tool unavailable");
});

it("requires the exact tenant on a dedicated host and a matching delete revision", async () => {
  const { app, admin } = fixture("admin", true, 9472);
  const path = base + "/v1/tenants/9471/mcp-servers";
  const headers = {
    authorization: "Bearer user",
    "x-savia-tenant-slug": "workspace-9472",
  };
  expect((await app.request(path, { headers })).status).toBe(403);
  expect(
    (
      await app.request(path.replace("9471", "09471"), {
        headers: { authorization: "Bearer user" },
      })
    ).status,
  ).toBe(404);
  const created = await admin("POST", {
    name: "Revision",
    enabled: false,
    operations: [],
  });
  const {
    data: { id },
  } = (await created.json()) as any;
  const drop = async (version: string) =>
    app.request(path + "/" + id, {
      method: "DELETE",
      headers: { authorization: "Bearer user", "if-match": version },
    });
  expect((await drop('"2"')).status).toBe(412);
  expect((await drop('"1"')).status).toBe(200);
});

it("blocks writes on a read-only server even with an older wider token", async () => {
  const { admin, mcp } = fixture("admin", true);
  const created = await admin("POST", {
    name: "Read-only downgrade",
    enabled: true,
    operations: ["GET /v1/public-forms", "POST /v1/public-forms"],
  });
  expect(created.status, await created.clone().text()).toBe(200);
  const {
    data: { id },
  } = (await created.json()) as { data: { id: string } };
  const url = base + "/mcp/" + id;
  expect((await mcp(url, "tools/list", {}, true)).text).toContain(
    "publicar_formulario",
  );
  await env.DB.prepare(
    "UPDATE tenant_mcp_servers SET write_access=0 WHERE id=?",
  )
    .bind(id)
    .run();
  const list = await mcp(url, "tools/list", {}, true);
  expect(list.text).toContain("consultar_formularios_publicos");
  expect(list.text).not.toContain("publicar_formulario");
  expect(
    (
      await mcp(url, "tools/call", {
        name: "publicar_formulario",
        arguments: {},
      })
    ).text,
  ).toContain("Tool unavailable");
  await env.DB.prepare(
    "UPDATE tenant_mcp_servers SET write_access=1 WHERE id=?",
  )
    .bind(id)
    .run();
  expect((await mcp(url, "tools/list", {}, true)).text).toContain(
    "publicar_formulario",
  );
});
