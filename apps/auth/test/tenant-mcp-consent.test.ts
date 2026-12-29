import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { oauthRuntime } from "../src/oauth";
import { oauthPageResponse } from "../src/oauth-pages";
import {
  confirmMcpAccount,
  mcpConsentAccount,
} from "../src/tenant-mcp-consent";

const runtime = oauthRuntime(env);
const address = "recordings/" + crypto.randomUUID();
const target = runtime.apiResource + "/mcp/" + address;
const authorize = runtime.issuer + "/oauth2/authorize";
const query = new URLSearchParams({
  client_id: "client",
  resource: target,
  state: "same-state",
  scope: "openid email profile offline_access savia.api.read",
  code_challenge: "same-challenge",
  code_challenge_method: "S256",
});
const signed = new URLSearchParams(query);
signed.set("sig", "fixture");
signed.set("ba_pl", "session");
for (const key of [...signed.keys()]) signed.append("ba_param", key);
const consent = new Request(runtime.issuer + "/consent?" + signed);
const session = async () => ({
  user: { id: "subject", email: "member@example.test" },
  session: { id: "session" },
});
const ready = {
  status: "ready",
  personal: true,
  server: "Meetings",
  workspace: "Task team",
};
const bridge = (value: unknown) => ({
  ...env,
  SAVIA_INTERNAL_BRIDGE_KEY: "fixture-bridge",
  SAVIA_IDENTITY: {
    fetch: vi.fn(async (_request: Request) =>
      Response.json({ writeAccess: false, ...(value as object) }),
    ),
  },
});

it("requests explicit confirmation on a tenant reconnect while preserving the PKCE authorization", () => {
  for (const [prompt, expected] of [
    [undefined, "consent"],
    ["consent", "consent"],
    ["login", "login consent"],
    ["select_account", "login consent"],
    ["none", "none"],
  ] as const) {
    const params = new URLSearchParams(query);
    if (prompt) params.set("prompt", prompt);
    const req = new Request(authorize + "?" + params);
    const result = new URL(confirmMcpAccount(req, runtime).url);
    expect(result.searchParams.get("prompt")).toBe(expected);
    result.searchParams.delete("prompt");
    expect(result.searchParams.toString()).toBe(query.toString());
  }
  for (const resource of [
    runtime.apiResource,
    runtime.apiResource + "/mcp",
    "https://example.org/mcp/" + address,
    target + "?other=1",
    target + "/more",
  ]) {
    const req = new Request(
      authorize + "?" + new URLSearchParams({ resource }),
    );
    expect(confirmMcpAccount(req, runtime)).toBe(req);
  }
  const preSigned = new Request(authorize + "?" + signed);
  expect(confirmMcpAccount(preSigned, runtime)).toBe(preSigned);
});

it("only forwards the authenticated subject and canonical address to the internal identity service", async () => {
  const environment = bridge(ready);
  const account = await mcpConsentAccount(
    consent,
    runtime,
    environment,
    session,
  );
  expect(account).toEqual({ ...ready, email: "member@example.test" });
  const call = environment.SAVIA_IDENTITY.fetch.mock.calls[0][0];
  expect(call.redirect).toBe("manual");
  expect(call.url).toBe(
    "https://savia-api.internal/_internal/oauth/mcp-account",
  );
  expect(await call.json()).toEqual({ address, subject: "subject" });
  expect(call.headers.get("x-savia-bridge-key")).toBe("fixture-bridge");
  expect(call.headers.has("authorization")).toBe(false);
  expect(call.headers.has("cookie")).toBe(false);
  const page = oauthPageResponse(consent, { mcpAccount: account })!;
  const html = await page.text();
  expect(page.headers.get("cache-control")).toBe("no-store");
  expect(html).toContain("member@example.test");
  expect(html).toContain("Task team");
  expect(html).toContain("Meetings");
  expect(html).toContain("Usar otra cuenta");
  expect(html).toContain("Autorizar acceso");
  expect(html).not.toContain("fixture-bridge");
});

it("blocks stale account choices and accepts only a fresh account for the signed request", async () => {
  const environment = bridge(ready);
  const submit = () =>
    new Request(runtime.issuer + "/oauth2/consent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ oauth_query: signed.toString(), accept: true }),
    });
  for (const req of [consent, submit()]) {
    expect(
      await mcpConsentAccount(req, runtime, environment, async () => null),
    ).toEqual({ status: "signed-out" });
    expect(
      await mcpConsentAccount(req, runtime, environment, async () => ({
        ...(await session()),
        session: { id: "another-tab" },
      })),
    ).toEqual({ status: "signed-out" });
  }
  expect(environment.SAVIA_IDENTITY.fetch).not.toHaveBeenCalled();
  const request = submit();
  expect(
    await mcpConsentAccount(request, runtime, environment, session),
  ).toMatchObject(ready);
  expect(await request.json()).toEqual({
    oauth_query: signed.toString(),
    accept: true,
  });
});

it("makes account switching the primary action on limited or inaccessible servers", async () => {
  for (const status of ["limited", "switch"] as const) {
    const environment = bridge({
      ...ready,
      status,
      server: "<img onerror=bad>",
    });
    const account = await mcpConsentAccount(
      consent,
      runtime,
      environment,
      session,
    );
    const html = await oauthPageResponse(consent, {
      mcpAccount: account,
    })!.text();
    expect(html).toContain("Usar otra cuenta");
    expect(html).toContain("Esta cuenta no pertenece");
    expect(html).not.toContain("Autorizar acceso");
    expect(html).not.toContain("<img onerror");
    if (status === "limited") {
      expect(html).toContain("Continuar sin herramientas personales");
      expect(html).toContain("&lt;img onerror=bad&gt;");
    } else {
      expect(html).not.toContain("Task team");
      expect(html).not.toContain('data-oauth-form="consent"');
    }
  }
});

it("fails closed on missing managed identity bindings, service failure and malformed responses", async () => {
  const broken = bridge(ready);
  broken.SAVIA_IDENTITY.fetch.mockRejectedValueOnce(new Error("unavailable"));
  for (const environment of [
    broken,
    bridge({ status: "ready" }),
    {
      ...env,
      SAVIA_AUTH_DEPLOYMENT_REVISION: "managed",
      SAVIA_IDENTITY: undefined,
    },
  ]) {
    const account = await mcpConsentAccount(
      consent,
      runtime,
      environment,
      session,
    );
    expect(account).toEqual({ status: "unavailable" });
    const html = await oauthPageResponse(consent, {
      mcpAccount: account,
    })!.text();
    expect(html).not.toContain('data-oauth-form="consent"');
    expect(html).not.toContain("member@example.test");
    expect(html).toMatch(/<a [^>]*href=""[^>]*>Volver a comprobar<\/a>/);
  }
});

function consentRequests(params: URLSearchParams) {
  return [
    new Request(runtime.issuer + "/consent?" + params),
    new Request(runtime.issuer + "/oauth2/consent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accept: true, oauth_query: params.toString() }),
    }),
  ];
}

it("blocks stale write consent when the live server no longer permits writes", async () => {
  const params = new URLSearchParams(signed);
  params.set("scope", "openid savia.api.read savia.api.write");
  const environment = bridge({ ...ready, writeAccess: true });
  for (const request of consentRequests(params)) {
    expect(
      await mcpConsentAccount(request, runtime, environment, session),
    ).toMatchObject(ready);
  }
  // The same signed consent is now stale after an administrator narrows access.
  environment.SAVIA_IDENTITY.fetch.mockImplementation(async () =>
    Response.json({ ...ready, writeAccess: false }),
  );
  for (const request of consentRequests(params)) {
    const account = await mcpConsentAccount(
      request,
      runtime,
      environment,
      session,
    );
    expect(account).toEqual({ status: "scope" });
    if (request.method === "GET") {
      const html = await oauthPageResponse(request, {
        mcpAccount: account,
      })!.text();
      expect(html).toContain("Los permisos solicitados ya no coinciden");
      expect(html).not.toContain('data-oauth-form="consent"');
      expect(html).not.toContain("member@example.test");
    }
  }
  for (const writeAccess of [undefined, null, 1, "true"]) {
    const missing = bridge({ ...ready, writeAccess });
    expect(
      await mcpConsentAccount(
        consentRequests(params)[1],
        runtime,
        missing,
        session,
      ),
    ).toEqual({ status: "scope" });
  }
});

it("rejects recording scopes and ambiguous signed requests on display and approval", async () => {
  const variants: URLSearchParams[] = [];
  for (const scope of [
    "savia.api.read recordings:read",
    "savia.api.read recordings:upload",
    "savia.api.read recordings:process",
    "savia.api.read unknown.scope",
    "savia.api.read savia.api.read",
    "openid",
  ]) {
    const params = new URLSearchParams(signed);
    params.set("scope", scope);
    variants.push(params);
  }
  for (const [key, value] of [
    ["scope", "savia.api.read"],
    ["resource", target],
    ["resource", runtime.apiResource],
    ["resource", runtime.apiResource + "/mcp/" + crypto.randomUUID()],
    ["sig", "duplicate"],
  ]) {
    const params = new URLSearchParams(signed);
    params.append(key, value);
    variants.push(params);
  }
  const environment = bridge(ready);
  for (const params of variants) {
    for (const request of consentRequests(params)) {
      expect(
        await mcpConsentAccount(request, runtime, environment, session),
      ).toEqual({ status: "scope" });
    }
  }
  expect(environment.SAVIA_IDENTITY.fetch).not.toHaveBeenCalled();
});

it("leaves non MCP consent to the general OAuth provider", async () => {
  const params = new URLSearchParams(signed);
  params.set("resource", runtime.apiResource);
  params.set("scope", "recordings:read recordings:upload");
  const environment = bridge(ready);
  for (const request of consentRequests(params))
    expect(
      await mcpConsentAccount(request, runtime, environment, session),
    ).toBeUndefined();
  expect(environment.SAVIA_IDENTITY.fetch).not.toHaveBeenCalled();
});
