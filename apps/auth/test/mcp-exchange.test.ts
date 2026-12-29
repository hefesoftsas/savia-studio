import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { createLocalJWKSet, jwtVerify } from "jose";
import worker, { createBetterAuth } from "../src/index";
import { oauthRuntime } from "../src/oauth";

const runtime = oauthRuntime(env);
const resource = `${runtime.apiResource}/mcp`;
const claim = "https://savia.hefesoft.com/";

async function token(overrides: Record<string, unknown> = {}) {
  return (
    await createBetterAuth(env).api.signJWT({
      body: {
        payload: {
          iss: runtime.issuer,
          aud: resource,
          sub: "mcp-user",
          scope: "savia.api.read offline_access",
          exp: Math.floor(Date.now() / 1000) + 300,
          [`${claim}email`]: "mcp@example.test",
          [`${claim}name`]: "MCP User",
          [`${claim}roles`]: ["user"],
          [`${claim}two-factor-enabled`]: false,
          ...overrides,
        },
      },
    })
  ).token;
}
async function exchange(
  accessToken?: string,
  serverId?: string,
  readOnly = false,
) {
  return worker.fetch(
    new Request("https://savia-auth.internal/_internal/oauth/mcp-exchange", {
      method: "POST",
      headers: accessToken
        ? {
            ...(serverId ? { "x-savia-mcp-server": serverId } : {}),
            ...(readOnly ? { "x-savia-mcp-read-only": "1" } : {}),
            authorization: `Bearer ${accessToken}`,
          }
        : {},
    }),
    env,
  );
}
beforeAll(async () => {
  await worker.fetch(
    new Request("https://savia-auth.internal/_internal/session"),
    env,
  );
});

describe("MCP token exchange", () => {
  it("narrows an earlier write grant when the tenant server becomes read-only", async () => {
    const id = "cases/" + crypto.randomUUID();
    const bearer = await token({
      aud: resource + "/" + id,
      scope: "savia.api.read savia.api.write offline_access",
    });
    const keys = createLocalJWKSet(await createBetterAuth(env).api.getJwks());
    for (const readOnly of [false, true]) {
      const response = await exchange(bearer, id, readOnly);
      expect(response.status).toBe(200);
      const result = await response.json<{ access_token: string }>();
      const { payload } = await jwtVerify(result.access_token, keys, {
        issuer: runtime.issuer,
        audience: runtime.apiResource,
      });
      expect(payload.scope).toBe(
        readOnly ? "savia.api.read" : "savia.api.read savia.api.write",
      );
    }
  });
  it("issues a different short-lived API token without increasing privileges", async () => {
    const external = await token();
    const response = await exchange(external);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { access_token: string };
    expect(body.access_token).not.toBe(external);
    const keys = await createBetterAuth(env).api.getJwks();
    const { payload } = await jwtVerify(
      body.access_token,
      createLocalJWKSet(keys),
      { issuer: runtime.issuer, audience: runtime.apiResource },
    );
    expect(payload.sub).toBe("mcp-user");
    expect(payload.scope).toBe("savia.api.read");
    expect(payload.exp! - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(
      120,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("never extends the incoming token lifetime", async () => {
    const exp = Math.floor(Date.now() / 1000) + 30;
    const response = await exchange(await token({ exp }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { access_token: string };
    const { payload } = await jwtVerify(
      body.access_token,
      createLocalJWKSet(await createBetterAuth(env).api.getJwks()),
    );
    expect(payload.exp).toBe(exp);
  });
  it("preserves an administrator's original session time", async () => {
    const sessionCreatedAt = Date.now() - 60_000;
    const response = await exchange(
      await token({
        [`${claim}roles`]: ["admin"],
        [`${claim}two-factor-enabled`]: true,
        [`${claim}session-created-at`]: sessionCreatedAt,
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { access_token: string };
    const { payload } = await jwtVerify(
      body.access_token,
      createLocalJWKSet(await createBetterAuth(env).api.getJwks()),
    );
    expect(payload[`${claim}session-created-at`]).toBe(sessionCreatedAt);
  });
  it("rejects missing, expired, API-audience and forged tokens", async () => {
    for (const value of [
      undefined,
      "forged",
      await token({ aud: runtime.apiResource }),
      await token({ exp: 1 }),
      await token({ iss: "https://wrong.test" }),
      await token({ cnf: { jkt: "bound-key" } }),
    ]) {
      expect((await exchange(value)).status).toBe(401);
    }
  });
  it("requires a read grant and complete identity claims", async () => {
    expect((await exchange(await token({ scope: "openid" }))).status).toBe(403);
    expect(
      (await exchange(await token({ [`${claim}email`]: undefined }))).status,
    ).toBe(401);
  });
  it("publishes DCR and registers untrusted MCP clients with PKCE", async () => {
    const metadata = await worker.fetch(
      new Request(
        `${runtime.apiResource}/.well-known/oauth-authorization-server/api/auth`,
      ),
      env,
    );
    const discovery = (await metadata.json()) as Record<string, any>;
    expect(discovery.registration_endpoint).toContain("/oauth2/register");
    expect(discovery.code_challenge_methods_supported).toContain("S256");
    const registration = await worker.fetch(
      new Request(discovery.registration_endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "MCP test client",
          redirect_uris: ["https://client.example/callback"],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          scope: "savia.api.read offline_access",
        }),
      }),
      env,
    );
    expect(registration.status).toBe(201);
    const client = (await registration.json()) as { client_id: string };
    const row = await env.AUTH_DB.prepare(
      'SELECT "skipConsent", "requirePKCE" FROM "oauthClient" WHERE "clientId" = ?',
    )
      .bind(client.client_id)
      .first();
    expect(row?.skipConsent).not.toBe(1);
    const authorizationUrl = new URL(discovery.authorization_endpoint);
    authorizationUrl.search = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: "https://client.example/callback",
      response_type: "code",
      scope: "savia.api.read",
      resource,
    }).toString();
    const withoutPkce = await worker.fetch(new Request(authorizationUrl), env);
    const failure = new URL(withoutPkce.headers.get("location")!);
    expect(failure.searchParams.get("error")).toBe("invalid_request");
    expect(failure.searchParams.get("error_description")).toMatch(
      /pkce|code.challenge/i,
    );
  });
});

// These are redirect URI contract fixtures. All requests go to the local
// Auth worker. The tests inspect the location and never contact a vendor.
it.each([
  ["general", "https://client.example/callback"],
  ["uuid", "https://client.example/callback"],
  ["custom-handle", "https://chatgpt.com/connector_platform_oauth_redirect"],
  ["default-scope", "https://chatgpt.com/connector/oauth/example-callback-id"],
  ["broad-scope", "https://chatgpt.com/connector/oauth/example-callback-id"],
  ["custom-handle", "https://chatgpt.com/connector/oauth/example-callback-id"],
  ["custom-handle", "https://claude.ai/api/mcp/auth_callback"],
  ["custom-handle", "https://antigravity.google/oauth-callback"],
  ["custom-handle", "https://antigravity.google.com/oauth/callback"],
])(
  "completes PKCE, reauthentication, consent and refresh for the %s resource with %s",
  async (variant, redirectUri) => {
    const id =
      variant === "general"
        ? undefined
        : (variant === "uuid" ? "" : "my-service/") + crypto.randomUUID();
    const resource = runtime.apiResource + "/mcp" + (id ? "/" + id : "");
    if (id)
      expect(
        (
          await worker.fetch(
            new Request(
              runtime.apiResource + "/_internal/oauth/mcp-resources/" + id,
              { method: "PUT" },
            ),
            env,
          )
        ).status,
      ).toBe(204);
    const auth = createBetterAuth(env);
    const email = `mcp-flow-${crypto.randomUUID()}@example.test`;
    const password = "TestPassword321!";
    await auth.api.createUser({
      body: {
        email,
        name: "MCP Flow User",
        password,
        role: "user",
        data: { emailVerified: true },
      },
    });
    const signIn = (oauthQuery?: string) =>
      worker.fetch(
        new Request(`${runtime.apiResource}/api/auth/sign-in/email`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: runtime.apiResource,
          },
          body: JSON.stringify({ email, password, oauth_query: oauthQuery }),
        }),
        env,
      );
    const initialSession = await signIn();
    expect(initialSession.status).toBe(200);
    const cookie = initialSession.headers.get("set-cookie")!;
    const registration = await worker.fetch(
      new Request(`${runtime.issuer}/oauth2/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Full flow",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          scope: "openid savia.api.read offline_access",
        }),
      }),
      env,
    );
    expect(registration.status).toBe(201);
    const { client_id } = (await registration.json()) as { client_id: string };
    const verifier = "v".repeat(64);
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(verifier),
    );
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
    const query = new URLSearchParams({
      client_id,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: "openid savia.api.read offline_access",
      resource,
      state: "test-state",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    // A DCR client can omit scope or send all the authorization server's
    // capabilities. Both must yield a read-only grant for this tenant URL.
    const readOnly = variant === "default-scope" || variant === "broad-scope";
    if (variant === "default-scope") query.delete("scope");
    if (variant === "broad-scope")
      query.set(
        "scope",
        "savia.api.read savia.api.write recordings:read recordings:upload recordings:process offline_access",
      );
    const verifyReadOnly = async (accessToken: string) => {
      const { payload } = await jwtVerify(
        accessToken,
        createLocalJWKSet(await auth.api.getJwks()),
        { issuer: runtime.issuer, audience: resource },
      );
      const scopes = String(payload.scope).split(" ");
      expect(scopes).toContain("savia.api.read");
      expect(
        scopes.filter(
          (scope) => scope !== "savia.api.read" && scope !== "offline_access",
        ),
      ).toEqual([]);
    };
    const authorize = await worker.fetch(
      new Request(`${runtime.issuer}/oauth2/authorize?${query}`, {
        headers: { cookie },
      }),
      env,
    );
    expect(authorize.status).toBe(302);
    const consentUrl = new URL(
      authorize.headers.get("location")!,
      runtime.apiResource,
    );
    expect(consentUrl.pathname).toBe("/api/auth/consent");
    if (readOnly)
      expect(consentUrl.searchParams.get("scope")!.split(" ").sort()).toEqual([
        "offline_access",
        "savia.api.read",
      ]);
    const submitConsent = (authorization: URL, session?: string) =>
      worker.fetch(
        new Request(`${runtime.issuer}/oauth2/consent`, {
          method: "POST",
          headers: {
            ...(session ? { cookie: session } : {}),
            "content-type": "application/json",
            origin: runtime.apiResource,
          },
          body: JSON.stringify({
            accept: true,
            oauth_query: authorization.search.slice(1),
          }),
        }),
        env,
      );
    expect((await submitConsent(consentUrl)).status).toBe(401);
    const recovered = await signIn(consentUrl.search.slice(1));
    expect(recovered.status).toBe(200);
    const recoveredCookie = recovered.headers.get("set-cookie")!;
    expect(recoveredCookie).toBeTruthy();
    expect(recoveredCookie).not.toBe(cookie);
    const { url } = (await recovered.json()) as { url: string };
    expect(url).toBeTruthy();
    const recoveredConsent = new URL(url, runtime.apiResource);
    expect(recoveredConsent.pathname).toBe("/api/auth/consent");
    expect(recoveredConsent.searchParams.get("client_id")).toBe(client_id);
    expect(recoveredConsent.searchParams.get("state")).toBe("test-state");
    if (readOnly)
      expect(recoveredConsent.searchParams.get("scope")).toEqual(
        consentUrl.searchParams.get("scope"),
      );
    if (id) {
      const accountPage = await worker.fetch(
        new Request(recoveredConsent, { headers: { cookie: recoveredCookie } }),
        env,
      );
      expect(accountPage.status).toBe(200);
      expect(accountPage.headers.get("cache-control")).toBe("no-store");
      const page = await accountPage.text();
      expect(page).toContain(email);
      expect(page).toContain("data-oauth-switch-account");
      // A second tab must not approve the request under a different session.
      expect((await submitConsent(recoveredConsent, cookie)).status).toBe(401);
    }
    const consent = await submitConsent(recoveredConsent, recoveredCookie);
    expect(consent.status).toBe(200);
    const approved = (await consent.json()) as { url: string };
    const callback = new URL(approved.url);
    expect(callback.origin + callback.pathname).toBe(redirectUri);
    expect(callback.searchParams.get("state")).toBe("test-state");
    const code = callback.searchParams.get("code");
    expect(code).toBeTruthy();
    const tokenRequest = (body: URLSearchParams) =>
      worker.fetch(
        new Request(`${runtime.issuer}/oauth2/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
        }),
        env,
      );
    const issued = await tokenRequest(
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id,
        code: code!,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        resource,
      }),
    );
    expect(issued.status).toBe(200);
    const credentials = (await issued.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(credentials.refresh_token).toBeTruthy();
    if (readOnly) await verifyReadOnly(credentials.access_token);
    expect((await exchange(credentials.access_token, id)).status).toBe(200);
    if (id) {
      // A remembered grant must still let the user change accounts.
      const reconnect = await worker.fetch(
        new Request(`${runtime.issuer}/oauth2/authorize?${query}`, {
          headers: { cookie: recoveredCookie },
        }),
        env,
      );
      expect(reconnect.status).toBe(302);
      const target = new URL(
        reconnect.headers.get("location")!,
        runtime.apiResource,
      );
      expect(target.pathname).toBe("/api/auth/consent");
      expect(target.searchParams.get("resource")).toBe(resource);
      expect(target.searchParams.get("code_challenge")).toBe(challenge);
    }
    if (variant === "custom-handle") {
      expect(
        (
          await exchange(
            credentials.access_token,
            id!.slice("my-service/".length),
          )
        ).status,
      ).toBe(401);
      expect(
        (
          await exchange(
            credentials.access_token,
            id!.replace("my-service", "unrelated"),
          )
        ).status,
      ).toBe(401);
    }
    const refreshed = await tokenRequest(
      new URLSearchParams({
        grant_type: "refresh_token",
        client_id,
        refresh_token: credentials.refresh_token,
        resource,
      }),
    );
    expect(refreshed.status).toBe(200);
    const renewed = (await refreshed.json()) as { access_token: string };
    if (readOnly) await verifyReadOnly(renewed.access_token);
    expect((await exchange(renewed.access_token, id)).status).toBe(200);
  },
);

it("provisions a distinct audience, links only approved MCP clients and rejects replay", async () => {
  const id = crypto.randomUUID();
  const endpoint =
    "https://savia-auth.internal/_internal/oauth/mcp-resources/" + id;
  const audience = resource + "/" + id;
  const create = await worker.fetch(
    new Request(endpoint, { method: "PUT" }),
    env,
  );
  expect(create.status).toBe(204);
  const registration = await worker.fetch(
    new Request(runtime.issuer + "/oauth2/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "MCP integration",
        redirect_uris: ["https://example.test/callback"],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        scope: "savia.api.read offline_access",
      }),
    }),
    env,
  );
  expect(registration.status).toBe(201);
  const { client_id } = (await registration.json()) as { client_id: string };
  const params = new URLSearchParams({
    client_id,
    resource: audience,
    response_type: "code",
    redirect_uri: "https://example.test/callback",
    scope: "savia.api.read",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
    state: "test",
  });
  await worker.fetch(
    new Request(runtime.issuer + "/oauth2/authorize?" + params),
    env,
  );
  expect(
    await env.AUTH_DB.prepare(
      'SELECT 1 FROM "oauthClientResource" WHERE "clientId"=? AND "resourceId"=?',
    )
      .bind(client_id, audience)
      .first(),
  ).toBeTruthy();
  const external = await token({ aud: audience });
  const custom = (id: string, t = external) =>
    worker.fetch(
      new Request("https://savia-auth.internal/_internal/oauth/mcp-exchange", {
        method: "POST",
        headers: { "x-savia-mcp-server": id, authorization: "Bearer " + t },
      }),
      env,
    );
  expect((await custom(id)).status).toBe(200);
  expect((await custom(crypto.randomUUID())).status).toBe(401);
  expect((await custom(id, await token())).status).toBe(401);
  expect((await exchange(external)).status).toBe(401);
  expect(
    (await worker.fetch(new Request(endpoint, { method: "DELETE" }), env))
      .status,
  ).toBe(204);
});
