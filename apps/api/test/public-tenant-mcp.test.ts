import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { remoteMcpResponse } from "../src/mcp-gateway";
import {
  AUTH,
  base,
  fixture,
  mcpResult,
  publicMcp,
  testLimiter,
} from "./tenant-mcp-fixture";

async function install(tenant: number, reply: string) {
  const manifest = JSON.stringify({
    format: "savia.extension",
    formatVersion: 1,
    id: "custom.directory",
    version: "1.0.0",
    label: "Directory",
    description: "Directory tools",
    apiVersion: 1,
  });
  const store = JSON.stringify({
    format: "savia.store",
    formatVersion: 1,
    screens: [{ object: "entries" }],
    actions: [
      {
        id: "greet",
        kind: "simulation",
        output: { reply, subject: "{{input.name}}" },
      },
      { id: "internal", kind: "simulation", output: { private: true } },
    ],
    mcpServers: [
      {
        id: "greetings",
        label: "Greetings",
        description: "Greet a visitor.",
        tools: ["greet", "internal"].map((name) => ({
          name,
          actionId: name,
          write: false,
          description: "Greet " + name,
          ...(name === "greet"
            ? { public: true, title: "Saludar al visitante" }
            : {}),
          inputSchema: {
            type: "object",
            properties: { name: { type: "string" } },
            required: ["name"],
          },
        })),
      },
    ],
  });
  const scope = "tenant:" + tenant;
  await env.DB.prepare(
    "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) VALUES (?,'custom.directory','1.0.0',?,?,'export default {}','test',17)",
  )
    .bind(scope, manifest, store)
    .run();
  await env.DB.prepare(
    "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) VALUES (?,'custom.directory','1.0.0',?,1)",
  )
    .bind(scope, manifest)
    .run();
}

async function createServer(access: "public" | "oauth" = "public") {
  await env.DB.prepare("UPDATE tenants SET is_active=1 WHERE id=9471").run();
  await env.DB.prepare(
    "DELETE FROM studio_extension_installations WHERE id='custom.directory'",
  ).run();
  await env.DB.prepare(
    "DELETE FROM plugin_store_artifacts WHERE id='custom.directory'",
  ).run();
  await install(9471, "Welcome");
  await install(9472, "Other workspace");
  const { admin } = fixture("admin", true);
  const { data } = (await (await admin()).json()) as any;
  const available = data.operations.filter((op: any) => op.public);
  expect(available).toHaveLength(1);
  const [tool] = available;
  const privateTool = data.operations.find((op: any) =>
    op.id.includes(":internal:"),
  );
  const config = {
    name: "Directory",
    access,
    enabled: true,
    handle: "visit-us",
    operations: [tool.id],
  };
  const create = await admin("POST", config);
  expect(create.status, await create.clone().text()).toBe(200);
  const { id } = ((await create.json()) as any).data;
  const server = ((await (await admin()).json()) as any).data.servers.find(
    (s: any) => s.id === id,
  );
  expect(server).toMatchObject({
    ...config,
    id,
    revision: 1,
    url: base + "/mcp/visit-us/" + id,
  });
  return { admin, config, url: server.url as string, tool, privateTool, id };
}

function gateway(url: string, init?: RequestInit) {
  return remoteMcpResponse(new Request(url, init), {
    DB: env.DB,
    AUTH,
    SAVIA_API_RESOURCE: base,
    SAVIA_OAUTH_ISSUER: base + "/api/auth",
    PUBLIC_FORMS_RATE_LIMITER: testLimiter,
  });
}

it("publishes only explicit public templates, without OAuth, admin credentials, receipts or other tenants", async () => {
  AUTH.fetch.mockClear();
  const { admin, config, url, tool, privateTool, id } = await createServer();
  const metadata = url.replace(
    "/mcp/",
    "/.well-known/oauth-protected-resource/mcp/",
  );
  expect((await gateway(metadata))?.status).toBe(404);
  expect((await publicMcp(base + "/mcp/" + id, "tools/list")).status).toBe(404);
  expect(
    (await publicMcp(url.replace("visit-us", "another"), "tools/list")).status,
  ).toBe(404);
  const init = await publicMcp(url, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "browser", version: "1" },
  });
  expect(init.text).toContain("savia-tenant");
  const list = await publicMcp(url, "tools/list", {}, true);
  expect(list.status, list.text).toBe(200);
  expect(list.text).toContain(tool.name);
  expect(list.text).toContain("noauth");
  expect(list.text).not.toContain(privateTool.name);
  expect(list.text).not.toContain("Agent 9471");
  expect(mcpResult(list.text).tools).toContainEqual(
    expect.objectContaining({
      name: tool.name,
      title: "Saludar al visitante",
      _meta: expect.objectContaining({
        "openai/toolInvocation/invoking": "Saludar al visitante…",
        "openai/toolInvocation/invoked": "Saludar al visitante",
        securitySchemes: [{ type: "noauth" }],
      }),
      annotations: expect.objectContaining({
        title: "Saludar al visitante",
        readOnlyHint: true,
      }),
    }),
  );
  const call = { name: tool.name, arguments: { name: "Ada" } };
  for (const modern of [true, false]) {
    const result = await publicMcp(url, "tools/call", call, modern);
    expect(result.text, result.text).toContain("Welcome");
    expect(result.text).toContain("Ada");
    expect(result.text).not.toContain("Other workspace");
  }
  expect(
    (
      await publicMcp(url, "tools/call", {
        ...call,
        arguments: { name: "Ada", tenantId: 9472 },
      })
    ).text,
  ).toContain("Invalid plugin arguments");
  expect(
    (await publicMcp(url, "tools/call", { ...call, name: privateTool.name }))
      .text,
  ).toContain("Tool unavailable");
  expect((await fixture().mcp(url, "tools/list")).status).toBe(400);
  for (const op of [
    privateTool.id,
    "GET /v1/public-forms",
    "POST /v1/public-forms",
  ]) {
    expect(
      (
        await admin(
          "PUT",
          { ...config, operations: [...config.operations, op] },
          "/" + id,
        )
      ).status,
    ).toBe(400);
  }
  expect(
    (await admin("PUT", { ...config, access: "oauth" }, "/" + id)).status,
  ).toBe(400);
  expect(
    (await admin("PUT", { ...config, handle: "different" }, "/" + id)).status,
  ).toBe(400);
  expect(
    (await admin("PUT", { ...config, revision: 2 }, "/" + id)).status,
  ).toBe(409);
  // Even a bad saved operation list cannot make an authenticated route public.
  await env.DB.prepare("UPDATE tenant_mcp_servers SET operations=? WHERE id=?")
    .bind(JSON.stringify([privateTool.id, "GET /v1/public-forms"]), id)
    .run();
  expect(
    (await publicMcp(url, "tools/call", { ...call, name: privateTool.name }))
      .text,
  ).toContain("Tool unavailable");
  expect(
    (await admin("PUT", { ...config, revision: 1 }, "/" + id)).status,
  ).toBe(200);
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id='tenant:9471'",
  ).run();
  expect((await publicMcp(url, "tools/call", call)).text).toContain(
    "Tool unavailable",
  );
  expect(
    (await admin("PUT", { ...config, enabled: false, revision: 2 }, "/" + id))
      .status,
  ).toBe(200);
  expect((await publicMcp(url, "tools/list")).status).toBe(404);
  expect((await admin("DELETE", undefined, "/" + id)).status).toBe(200);
  expect(AUTH.fetch).not.toHaveBeenCalled();
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM extension_action_runs",
    ).first("n"),
  ).toBe(0);
});

it("limits anonymous traffic, rejects forged origins and stops serving inactive tenants", async () => {
  const { url } = await createServer();
  expect(
    (await gateway(url, { headers: { origin: "https://foreign.test" } }))
      ?.status,
  ).toBe(403);
  expect(
    (await gateway(url.replace("savia.test", "foreign.savia.test")))?.status,
  ).toBe(404);
  expect((await gateway(url + "?tenantId=9472"))?.status).toBe(404);
  expect(
    (
      await gateway(url, {
        headers: { "x-savia-tenant-slug": "workspace-9472" },
      })
    )?.status,
  ).toBe(404);
  expect(
    (await gateway(url, { method: "POST", body: "a".repeat(65537) }))?.status,
  ).toBe(413);
  testLimiter.limit.mockResolvedValueOnce({ success: false });
  expect((await gateway(url))?.status).toBe(429);
  expect(testLimiter.limit).toHaveBeenCalledWith({
    key: expect.stringMatching(/^mcp:[a-f0-9]{64}$/),
  });
  await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=9471").run();
  expect((await publicMcp(url, "tools/list")).status).toBe(404);
});

it("defaults to OAuth and binds discovery, scopes and token exchange to the full URL", async () => {
  const { admin, config, url, id, tool } = await createServer("oauth");
  const metadata = url.replace(
    "/mcp/",
    "/.well-known/oauth-protected-resource/mcp/",
  );
  const readOnly = await gateway(metadata);
  expect(await readOnly?.json()).toMatchObject({
    resource: url,
    scopes_supported: ["savia.api.read", "offline_access"],
  });
  expect((await gateway(url))?.status).toBe(401);
  expect((await gateway(url))?.headers.get("www-authenticate")).toContain(
    metadata,
  );
  expect((await fixture().mcp(url, "tools/list")).text).toContain("oauth2");
  expect(
    AUTH.fetch.mock.calls.at(-1)?.[0].headers.get("x-savia-mcp-server"),
  ).toBe("visit-us/" + id);
  expect((await fixture("other").mcp(url, "tools/list")).status).toBe(403);
  expect(
    (await admin("PUT", { ...config, access: "public" }, "/" + id)).status,
  ).toBe(400);
  expect(
    (
      await admin(
        "PUT",
        { ...config, operations: [tool.id, "POST /v1/public-forms"] },
        "/" + id,
      )
    ).status,
  ).toBe(200);
  expect((await gateway(url))?.headers.get("www-authenticate")).toContain(
    'scope="savia.api.read savia.api.write"',
  );
  for (const handle of ["a/b", "UPPER", "-test", "foo-", "..", "x".repeat(49)])
    expect((await admin("POST", { ...config, handle })).status).toBe(400);
  expect((await fixture().admin("POST", config)).status).toBe(403);
});

it("rechecks grants if the request body stalls during revocation", async () => {
  const { id, url } = await createServer();
  testLimiter.limit.mockImplementationOnce(async () => {
    await env.DB.prepare(
      "UPDATE tenant_mcp_servers SET enabled=0,revision=revision+1 WHERE id=?",
    )
      .bind(id)
      .run();
    return { success: true };
  });
  expect((await publicMcp(url, "tools/list")).status).toBe(404);
});
