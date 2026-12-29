import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { oauthRuntime } from "../src/oauth";
import { scopeTenantMcpAuthorization } from "../src/tenant-mcp-scopes";

const runtime = oauthRuntime(env);
const address = "quotes/" + crypto.randomUUID();
const resource = runtime.apiResource + "/mcp/" + address;
const read = "savia.api.read";
const write = "savia.api.write";
const offline = "offline_access";
const metadata = {
  resource,
  authorization_servers: [runtime.issuer],
  scopes_supported: [read, offline],
};
function authorize(scope: string, target = resource) {
  return new URLSearchParams({
    client_id: "client",
    response_type: "code",
    redirect_uri: "https://client.example/callback",
    state: "preserve this state",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
    resource: target,
    scope,
  });
}
const request = (params: URLSearchParams) =>
  new Request(runtime.issuer + "/oauth2/authorize?" + params, {
    headers: { cookie: "test=fixture", authorization: "Bearer fixture" },
  });
function withPolicy(response: () => Response) {
  return {
    ...env,
    SAVIA_INTERNAL_BRIDGE_KEY: "test-only",
    SAVIA_IDENTITY: { fetch: vi.fn(async (_request: Request) => response()) },
  };
}

it("uses only the canonical resource policy and preserves PKCE, state and the browser session", async () => {
  const environment = withPolicy(() => Response.json(metadata));
  const query = authorize(
    [read, write, offline, "recordings:upload"].join(" "),
  );
  const result = await scopeTenantMcpAuthorization(
    request(query),
    runtime,
    environment,
  );
  expect(result).toBeInstanceOf(Request);
  query.set("scope", read + " " + offline);
  expect(new URL(result.url).searchParams.toString()).toBe(query.toString());
  expect(result.headers.get("cookie")).toBe("test=fixture");
  const calls = environment.SAVIA_IDENTITY.fetch.mock.calls;
  expect(calls).toHaveLength(1);
  const [lookup] = calls[0];
  expect(lookup.url).toBe(
    runtime.apiResource +
      "/.well-known/oauth-protected-resource/mcp/" +
      address,
  );
  expect(lookup.method).toBe("GET");
  expect(lookup.redirect).toBe("manual");
  for (const name of ["cookie", "authorization", "x-savia-bridge-key"]) {
    expect(lookup.headers.has(name)).toBe(false);
  }
});

it("keeps explicit OIDC and write requests on writable servers without expanding a smaller request", async () => {
  const environment = withPolicy(() =>
    Response.json({
      ...metadata,
      scopes_supported: [read, write, offline],
    }),
  );
  const writable = request(
    authorize("openid email profile " + read + " " + write),
  );
  expect(
    await scopeTenantMcpAuthorization(writable, runtime, environment),
  ).toBe(writable);
  for (const scope of [read, read + " " + offline]) {
    const smaller = request(authorize(scope));
    expect(
      await scopeTenantMcpAuthorization(smaller, runtime, environment),
    ).toBe(smaller);
  }
  expect(environment.SAVIA_IDENTITY.fetch).toHaveBeenCalledTimes(1);
});

it("leaves the general API, global MCP and foreign resources to the provider", async () => {
  const environment = withPolicy(() => Response.json(metadata));
  for (const target of [
    runtime.apiResource,
    runtime.apiResource + "/mcp",
    "https://other.test/mcp/" + address,
  ]) {
    const original = request(authorize("recordings:read " + write, target));
    expect(
      await scopeTenantMcpAuthorization(original, runtime, environment),
    ).toBe(original);
  }
  expect(environment.SAVIA_IDENTITY.fetch).not.toHaveBeenCalled();
});

it("rejects ambiguous requests, refuses to alter a signed scope and never adds a missing read permission", async () => {
  const environment = withPolicy(() => Response.json(metadata));
  const duplicate = authorize(read);
  duplicate.append("scope", write);
  const mixed = authorize(read, runtime.apiResource);
  mixed.append("resource", resource);
  const signed = authorize(read + " recordings:read");
  signed.set("sig", "already-signed");
  for (const params of [
    authorize(""),
    authorize(write),
    authorize("openid"),
    duplicate,
    mixed,
    signed,
  ]) {
    const response = await scopeTenantMcpAuthorization(
      request(params),
      runtime,
      environment,
    );
    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect(environment.SAVIA_IDENTITY.fetch).not.toHaveBeenCalled();
});

it("fails closed on a disabled server, unavailable binding, invalid issuer, redirected or mismatched policy", async () => {
  for (const [status, response] of [
    [400, () => new Response(null, { status: 404 })],
    [503, () => Response.redirect("https://other.example", 307)],
    [503, () => Response.json({ ...metadata, resource: resource + "x" })],
    [
      503,
      () =>
        Response.json({
          ...metadata,
          authorization_servers: ["https://other.example"],
        }),
    ],
    [503, () => Response.json({ ...metadata, scopes_supported: [write] })],
    [
      503,
      () => {
        throw new Error("temporary fault");
      },
    ],
  ] as const) {
    const result = await scopeTenantMcpAuthorization(
      request(authorize(read + " " + write)),
      runtime,
      withPolicy(response),
    );
    expect((result as Response).status).toBe(status);
  }
});
