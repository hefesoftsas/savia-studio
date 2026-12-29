import { env } from "cloudflare:workers";
import { beforeAll, expect, vi } from "vitest";
import { createApp } from "../src/app";
import type { CompanionOptions } from "../src/companion/routes";
import { remoteMcpResponse } from "../src/mcp-gateway";
import { VirtualEmployeesRepository } from "../src/assistant/virtual-employees";
import type { AppActor } from "../src/auth/types";
const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([left], [right]) => left.localeCompare(right));

beforeAll(async () => {
  for (const [, sql] of migrations) {
    for (const statement of sql.split("--> statement-breakpoint")) {
      const normalized = statement.replace(/^--.*$/gm, "").trim();
      if (normalized) await env.DB.exec(normalized.replace(/\s+/g, " "));
    }
  }
  for (const tenantId of [9471, 9472]) {
    await env.DB.prepare(
      "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at) VALUES (?,?,?,1,'2026-09-05','2026-09-05')",
    )
      .bind(tenantId, `workspace-${tenantId}`, `Workspace ${tenantId}`)
      .run();
  }
  for (const [id, tenantId, role] of [
    ["admin", 9471, "tenant_admin"],
    ["viewer", 9471, "viewer"],
    ["other", 9472, "viewer"],
  ] as const) {
    await env.DB.prepare(
      "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'savia:test',?,?,?,1,'2026-09-05','2026-09-05')",
    )
      .bind(id, id, `${id}@example.test`, id)
      .run();
    await env.DB.prepare(
      "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES (?,?,?,?,1,'2026-09-05','2026-09-05')",
    )
      .bind(id, id, tenantId, role)
      .run();
  }
  for (const agencyId of [9471, 9472])
    await new VirtualEmployeesRepository(env.DB).create({
      agencyId,
      name: "Agent " + agencyId,
      handle: "agent" + agencyId,
      systemPrompt: "Private prompt",
    });
});
const base = "https://savia.test",
  path = "/v1/tenants/9471/mcp-servers";
const chat = vi.fn(
  async () =>
    new Response(
      'data: {"type":"text-delta","delta":"Hello"}\n\ndata: {"type":"finish"}\n\n',
      { headers: { "content-type": "text/event-stream" } },
    ),
);
const AUTH = {
  fetch: vi.fn(async (req: Request) =>
    req.method === "POST"
      ? Response.json({ access_token: "internal" })
      : new Response(null, { status: 204 }),
  ),
};
function fixture(
  id = "admin",
  write = false,
  additionalTenant?: number,
  companion?: CompanionOptions,
  options: {
    platform?: boolean;
    interactive?: boolean;
    saviaRequest?: Parameters<typeof createApp>[14];
  } = {},
) {
  const actor = {
    principal: { id, isActive: true },
    credential: options.interactive
      ? { kind: "interactive" }
      : {
          kind: "oauth",
          scopes: ["savia.api.read", ...(write ? ["savia.api.write"] : [])],
        },
    globalRoles: options.platform ? ["platform_admin"] : [],
    memberships: options.platform
      ? []
      : [
          {
            tenantId: id === "other" ? 9472 : 9471,
            isActive: true,
            role: id === "admin" ? "tenant_admin" : "viewer",
          },
          ...(additionalTenant
            ? [
                {
                  tenantId: additionalTenant,
                  isActive: true,
                  role: "tenant_admin",
                },
              ]
            : []),
        ],
  } as AppActor;
  const args: Parameters<typeof createApp> = [
    env.DB,
    env.DOCUMENTS,
    undefined,
    { authenticate: async () => actor },
    undefined,
    AUTH,
    undefined,
    {
      configuration: { issuer: base + "/api/auth", resource: base },
      authenticate: vi.fn(),
    },
    undefined,
    undefined,
    { chat, confirmAction: vi.fn(), cancelAction: vi.fn() },
  ];
  if (options.saviaRequest) args[14] = options.saviaRequest;
  if (companion) args[25] = companion;
  const app = createApp(...args);
  const admin = (method = "GET", body?: unknown, suffix = "") =>
    app.request(base + path + suffix, {
      method,
      headers: {
        authorization: "Bearer user",
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const mcp = async (
    url: string,
    method: string,
    params: Record<string, unknown> = {},
    modern = false,
    anonymous = false,
  ) => {
    const response = await remoteMcpResponse(
      new Request(url, {
        method: "POST",
        headers: {
          ...(anonymous ? {} : { authorization: "Bearer external" }),
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(modern
            ? {
                "mcp-protocol-version": "2026-07-28",
                "mcp-method": method,
                ...(typeof params.name === "string"
                  ? { "mcp-name": params.name }
                  : {}),
              }
            : {}),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method,
          params: {
            ...params,
            ...(modern
              ? {
                  _meta: {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": {},
                    "io.modelcontextprotocol/clientInfo": {
                      name: "test",
                      version: "1",
                    },
                  },
                }
              : {}),
          },
        }),
      }),
      {
        AUTH,
        DB: env.DB,
        PUBLIC_FORMS_RATE_LIMITER: testLimiter,
        SAVIA_API_RESOURCE: base,
        SAVIA_OAUTH_ISSUER: base + "/api/auth",
      },
      async (request) => app.fetch(request),
    );
    const text = await response!.text();
    return { status: response!.status, text };
  };
  const publicMcp = (
    url: string,
    method: string,
    params: Record<string, unknown> = {},
    modern = false,
  ) => mcp(url, method, params, modern, true);
  return { admin, mcp, publicMcp, app };
}

const testLimiter = {
  limit: vi.fn(async (_input: { key: string }) => ({ success: true })),
};
const publicMcp = (
  url: string,
  method: string,
  params: Record<string, unknown> = {},
  modern = false,
) => fixture().publicMcp(url, method, params, modern);
export { fixture, base, chat, AUTH, publicMcp, testLimiter };

export async function installPersonal(id: string) {
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM studio_extension_installations WHERE tenant_id='tenant:9471' AND id=?",
    ).bind(id),
    env.DB.prepare(
      "DELETE FROM plugin_store_artifacts WHERE tenant_id='tenant:9471' AND id=?",
    ).bind(id),
    env.DB.prepare(
      "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) SELECT 'tenant:9471',id,version,manifest,store_json,entry_js,sha256,size_bytes FROM personal_screen_defaults WHERE id=?",
    ).bind(id),
    env.DB.prepare(
      "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) SELECT 'tenant:9471',id,version,manifest,1 FROM personal_screen_defaults WHERE id=?",
    ).bind(id),
  ]);
}

export type Operation = {
  id: string;
  name: string;
  legacyName?: string;
  title: string;
  plugin?: string;
  write: boolean;
  public: boolean;
};
type Catalog = {
  operations: Operation[];
  presets: { plugin: string; operations: string[] }[];
};
export async function catalog(
  client = fixture("admin", true),
): Promise<Catalog> {
  const response = await client.admin();
  expect(response.status, await response.clone().text()).toBe(200);
  return ((await response.json()) as { data: Catalog }).data;
}
export function mcpResult(text: string) {
  const message = JSON.parse(text.match(/^data: (.+)$/m)?.[1] ?? text);
  expect(message.error).toBeUndefined();
  return message.result;
}
