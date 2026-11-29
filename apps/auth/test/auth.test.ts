import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import authWorker, { createAuthHandler, createBetterAuth } from "../src/index";
import { oauthProviderOptions, oauthRuntime } from "../src/oauth";

const origin = "http://127.0.0.1:8787";

it("reuses successful auth bootstrap checks across handler instances", async () => {
  const environment = {
    ...env,
    BETTER_AUTH_BOOTSTRAP_NAME: "Bootstrap cache regression test",
  };
  const prepare = vi.spyOn(environment.AUTH_DB, "prepare");
  const bootstrapQueries = () =>
    prepare.mock.calls.filter(([query]) =>
      /SELECT id FROM "user" WHERE email = \? LIMIT 1|FROM "oauthClient" WHERE name = \? LIMIT 1/.test(
        String(query),
      ),
    ).length;

  try {
    const responses = await Promise.all([
      createAuthHandler(environment).fetch(
        new Request(`${origin}/_internal/session`),
      ),
      createAuthHandler(environment).fetch(
        new Request(`${origin}/_internal/session`),
      ),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(bootstrapQueries()).toBe(3);

    const later = await createAuthHandler(environment).fetch(
      new Request(`${origin}/_internal/session`),
    );
    expect(later.status).toBe(200);
    expect(bootstrapQueries()).toBe(3);

    const changedEnvironment = {
      ...environment,
      BETTER_AUTH_BOOTSTRAP_NAME: "Changed bootstrap configuration",
    };
    const changed = await createAuthHandler(changedEnvironment).fetch(
      new Request(`${origin}/_internal/session`),
    );
    expect(changed.status).toBe(200);
    expect(bootstrapQueries()).toBe(6);
  } finally {
    prepare.mockRestore();
  }
});

it("retries auth bootstrap after a transient initialization failure", async () => {
  const environment = {
    ...env,
    BETTER_AUTH_BOOTSTRAP_NAME: "Bootstrap retry regression test",
  };
  const prepareDatabase = environment.AUTH_DB.prepare.bind(environment.AUTH_DB);
  let failOnce = true;
  const prepare = vi
    .spyOn(environment.AUTH_DB, "prepare")
    .mockImplementation((query) => {
      if (
        failOnce &&
        String(query).includes('FROM "oauthClient" WHERE name = ?')
      ) {
        failOnce = false;
        throw new Error("transient bootstrap database failure");
      }
      return prepareDatabase(query);
    });

  try {
    await expect(
      createAuthHandler(environment).fetch(
        new Request(`${origin}/_internal/session`),
      ),
    ).rejects.toThrow("transient bootstrap database failure");

    const retry = await createAuthHandler(environment).fetch(
      new Request(`${origin}/_internal/session`),
    );
    expect(retry.status).toBe(200);
  } finally {
    prepare.mockRestore();
  }
});

it("reports schema, bootstrap, and dispatch timings on every auth response", async () => {
  const handler = createAuthHandler({
    ...env,
    BETTER_AUTH_BOOTSTRAP_NAME: "Server timing regression test",
  });
  const responses = await Promise.all([
    handler.fetch(new Request(`${origin}/_internal/session`)),
    handler.fetch(new Request(`${origin}/not-found`)),
  ]);

  for (const response of responses) {
    const timing = response.headers.get("server-timing");
    expect(timing ?? "").toMatch(
      /^auth_schema;dur=\d+(?:\.\d+)?, auth_bootstrap;dur=\d+(?:\.\d+)?, auth_dispatch;dur=\d+(?:\.\d+)?$/,
    );
    expect(timing).not.toContain("Server timing regression test");
  }
  expect(responses.map((response) => response.status)).toEqual([200, 404]);
}, 15_000);

async function authRequest(
  path: string,
  init?: RequestInit,
  environment: typeof env = env,
): Promise<Response> {
  const url = path.startsWith("http") ? path : `${origin}${path}`;
  return authWorker.fetch(new Request(url, init), environment);
}

async function internalAuthRequest(
  path: string,
  init?: RequestInit,
  environment: typeof env = env,
): Promise<Response> {
  return authWorker.fetch(
    new Request(`https://savia-auth.internal${path}`, init),
    environment,
  );
}

it("requires the API bridge key on internal user administration routes", async () => {
  const environment = {
    ...env,
    SAVIA_INTERNAL_BRIDGE_KEY: "test-only-identity-admin-bridge",
  };
  const missing = await createAuthHandler({
    ...environment,
    SAVIA_INTERNAL_BRIDGE_KEY: undefined,
  }).fetch(new Request(`${origin}/_internal/users`));
  const wrong = await createAuthHandler(environment).fetch(
    new Request(`${origin}/_internal/users`, {
      headers: { "x-savia-bridge-key": "wrong-key" },
    }),
  );
  const valid = await createAuthHandler(environment).fetch(
    new Request(`${origin}/_internal/users`, {
      headers: { "x-savia-bridge-key": "test-only-identity-admin-bridge" },
    }),
  );

  expect(missing.status).toBe(403);
  expect(wrong.status).toBe(403);
  expect(valid.status).toBe(200);
});

it("bridge suspension revokes existing Better Auth sessions", async () => {
  const bridgeKey = "test-only-identity-ban-bridge";
  const handler = createAuthHandler({
    ...env,
    SAVIA_INTERNAL_BRIDGE_KEY: bridgeKey,
  });
  const email = `bridge-ban-${crypto.randomUUID()}@savia.test`;
  const password = "Bridge-Ban-Password-123!";
  const createdResponse = await handler.fetch(
    new Request(`${origin}/_internal/users`, {
      method: "POST",
      headers: {
        "x-savia-bridge-key": bridgeKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email,
        name: "Bridge Ban",
        password,
        role: "user",
        emailVerified: true,
      }),
    }),
  );
  const created = (await createdResponse.json()) as { user: { id: string } };
  const signIn = await handler.fetch(
    new Request(`${origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),
  );
  const cookie = signIn.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const activeSession = await handler.fetch(
    new Request(`${origin}/_internal/session`, { headers: { cookie } }),
  );
  const banned = await handler.fetch(
    new Request(`${origin}/_internal/users/${created.user.id}/ban`, {
      method: "POST",
      headers: { "x-savia-bridge-key": bridgeKey },
    }),
  );
  const revokedSession = await handler.fetch(
    new Request(`${origin}/_internal/session`, { headers: { cookie } }),
  );

  expect(createdResponse.status).toBe(201);
  expect(signIn.status).toBe(200);
  expect(activeSession.status).toBe(200);
  expect((await activeSession.json()).user).not.toBeNull();
  expect(banned.status).toBe(200);
  expect(revokedSession.status).toBe(200);
  expect((await revokedSession.json()).user).toBeNull();
});

function originalTotpSecret(totpURI: string): string {
  const encoded = new URL(totpURI).searchParams.get("secret");
  if (!encoded) throw new Error("TOTP URI does not contain a secret");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const character of encoded) {
    const value = alphabet.indexOf(character);
    if (value < 0) throw new Error("TOTP URI contains an invalid secret");
    buffer = (buffer << 5) | value;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new TextDecoder().decode(Uint8Array.from(bytes));
}

async function submitOAuthLogin(
  script: string,
  search = "?sig=signed&ba_param=client_id&client_id=scalar",
  restartUrl?: string,
): Promise<{
  requests: string[];
  assignedUrl: string | undefined;
}> {
  const requests: string[] = [];
  let submit:
    ((event: { preventDefault(): void }) => Promise<void>) | undefined;
  let assignedUrl: string | undefined;
  const loginForm = {
    dataset: { oauthForm: "sign-in" },
    hidden: false,
    querySelector: () => ({ disabled: false }),
    addEventListener: (
      event: string,
      listener: (input: { preventDefault(): void }) => Promise<void>,
    ) => {
      if (event === "submit") submit = listener;
    },
  };
  const document = {
    body: { dataset: { oauthRestartUrl: restartUrl } },
    querySelector: (selector: string) => {
      if (selector === "#oauth-status") return { textContent: "" };
      if (selector === '[data-oauth-form="sign-in"]') return loginForm;
      return null;
    },
    querySelectorAll: () => [loginForm],
  };
  class TestFormData {
    constructor(_: unknown) {}
    get(name: string) {
      return name === "email" ? "user@example.test" : "password";
    }
  }
  const execute = new Function(
    "window",
    "document",
    "fetch",
    "FormData",
    script,
  );
  execute(
    {
      location: {
        search,
        replace: (url: string) => {
          assignedUrl = url;
        },
        assign: (url: string) => {
          assignedUrl = url;
        },
      },
    },
    document,
    async (path: string) => {
      requests.push(path);
      return Response.json(
        path.endsWith("oauth2/continue")
          ? { url: "http://127.0.0.1:8787/docs?code=authorized" }
          : {},
      );
    },
    TestFormData,
  );
  await submit?.({ preventDefault() {} });
  return { requests, assignedUrl };
}

async function submitExpiredOAuthLogin(
  script: string,
  configuredRestartUrl: string,
  failure: Record<string, string> = { error: "invalid_signature" },
  formKind = "sign-in",
): Promise<{
  restartUrl: string | undefined;
  status: string;
}> {
  let submit:
    ((event: { preventDefault(): void }) => Promise<void>) | undefined;
  let restartUrl: string | undefined;
  const status = { textContent: "" };
  const loginForm = {
    dataset: { oauthForm: formKind },
    hidden: false,
    querySelector: (selector: string) =>
      selector === 'input[name="code"]' ? { focus() {} } : { disabled: false },
    addEventListener: (
      event: string,
      listener: (input: { preventDefault(): void }) => Promise<void>,
    ) => {
      if (event === "submit") submit = listener;
    },
  };
  const document = {
    body: { dataset: { oauthRestartUrl: configuredRestartUrl } },
    querySelector: (selector: string) => {
      if (selector === "#oauth-status") return status;
      if (selector === '[data-oauth-form="sign-in"]') return loginForm;
      return null;
    },
    querySelectorAll: () => [loginForm],
  };
  class TestFormData {
    constructor(_: unknown) {}
    get(name: string) {
      return name === "email" ? "user@example.test" : "password";
    }
  }
  const execute = new Function(
    "window",
    "document",
    "fetch",
    "FormData",
    script,
  );
  execute(
    {
      location: {
        search: "?sig=expired&ba_param=client_id&client_id=admin",
        assign: () => undefined,
        replace: (url: string) => {
          restartUrl = url;
        },
      },
    },
    document,
    async () => Response.json(failure, { status: 401 }),
    TestFormData,
  );
  await submit?.({ preventDefault() {} });
  return { restartUrl, status: status.textContent };
}

function passwordVisibilityControl(script: string): {
  click(): void;
  password: { type: string };
  attributes: Map<string, string>;
} {
  let click: (() => void) | undefined;
  const password = { type: "password" };
  const attributes = new Map<string, string>();
  const control = {
    addEventListener: (event: string, listener: () => void) => {
      if (event === "click") click = listener;
    },
    setAttribute: (name: string, value: string) => attributes.set(name, value),
  };
  const document = {
    querySelector: (selector: string) => {
      if (selector === "#oauth-status") return { textContent: "" };
      if (selector === "#password") return password;
      if (selector === "[data-oauth-password-toggle]") return control;
      return null;
    },
    querySelectorAll: () => [],
  };
  const execute = new Function(
    "window",
    "document",
    "fetch",
    "FormData",
    script,
  );
  execute(
    { location: { search: "" } },
    document,
    async () => Response.json({}),
    class TestFormData {},
  );

  if (!click) {
    throw new Error(
      "The password visibility control did not bind a click event.",
    );
  }

  return { click, password, attributes };
}

describe("Savia Better Auth worker", () => {
  it("publishes OAuth discovery, JWKS, and fixed public clients for Scalar and the admin", async () => {
    const [oidc, authorizationServer, jwks, scalar, admin] = await Promise.all([
      authRequest("/api/auth/.well-known/openid-configuration"),
      authRequest("/.well-known/oauth-authorization-server/api/auth"),
      authRequest("/api/auth/jwks"),
      authRequest("/_internal/oauth/scalar-client"),
      internalAuthRequest("/_internal/oauth/admin-client"),
    ]);

    expect(oidc.status).toBe(200);
    expect(authorizationServer.status).toBe(200);
    expect(jwks.status).toBe(200);
    expect(await jwks.json()).toEqual({ keys: expect.any(Array) });
    const scalarClient = (await scalar.json()) as { clientId: string };
    const adminClient = (await admin.json()) as { clientId: string };

    expect(scalarClient).toEqual({
      clientId: expect.any(String),
      redirectUri: "http://127.0.0.1:8787/docs",
      resource: "http://127.0.0.1:8787",
      scopes: expect.arrayContaining(["openid", "savia.api.read"]),
    });
    expect(adminClient).toEqual({
      clientId: expect.any(String),
      redirectUri: "http://127.0.0.1:5173/auth/callback",
      resource: "http://127.0.0.1:8787",
      scopes: expect.arrayContaining([
        "openid",
        "savia.api.read",
        "savia.api.write",
        "offline_access",
      ]),
    });
    const clientResourceLinks = await env.AUTH_DB.prepare(
      'SELECT "clientId" AS client_id FROM "oauthClientResource" WHERE "resourceId" = ?',
    )
      .bind("http://127.0.0.1:8787")
      .all<{ client_id: string }>();
    expect(clientResourceLinks.results.map((link) => link.client_id)).toEqual(
      expect.arrayContaining([scalarClient.clientId, adminClient.clientId]),
    );
    const apiResource = await env.AUTH_DB.prepare(
      'SELECT "allowedScopes" AS allowed_scopes FROM "oauthResource" WHERE identifier = ?',
    )
      .bind("http://127.0.0.1:8787")
      .first<{ allowed_scopes: string }>();
    expect(JSON.parse(apiResource?.allowed_scopes ?? "[]")).toContain(
      "offline_access",
    );
  }, 15_000);

  it("upgrades the existing admin client with the refresh-token scope", async () => {
    const current = (await (
      await internalAuthRequest("/_internal/oauth/admin-client")
    ).json()) as { clientId: string };
    await env.AUTH_DB.prepare(
      'UPDATE "oauthClient" SET scopes = ? WHERE "clientId" = ?',
    )
      .bind(
        JSON.stringify([
          "openid",
          "profile",
          "email",
          "savia.api.read",
          "savia.api.write",
        ]),
        current.clientId,
      )
      .run();

    await internalAuthRequest("/_internal/oauth/admin-client", undefined, {
      ...env,
      BETTER_AUTH_BOOTSTRAP_NAME: "Refresh token scope repair",
    });

    const upgraded = await env.AUTH_DB.prepare(
      'SELECT scopes FROM "oauthClient" WHERE "clientId" = ?',
    )
      .bind(current.clientId)
      .first<{ scopes: string }>();
    expect(JSON.parse(upgraded?.scopes ?? "[]")).toContain("offline_access");
  });

  it("serves the issuer's OpenID metadata at the public discovery alias", async () => {
    const [canonical, alias] = await Promise.all([
      authRequest("/api/auth/.well-known/openid-configuration"),
      authRequest("/.well-known/openid-configuration"),
    ]);

    expect(canonical.status).toBe(200);
    expect(alias.status).toBe(200);
    const metadata = await canonical.json();
    expect(metadata).toMatchObject({ issuer: `${origin}/api/auth` });
    expect(await alias.json()).toEqual(metadata);
  });

  it("enables the refresh-token grant for Savia OAuth sessions", () => {
    expect(oauthProviderOptions(env).grantTypes).toEqual(
      expect.arrayContaining(["authorization_code", "refresh_token"]),
    );
  });

  it("derives fixed OAuth client redirects from the public Savia origin", () => {
    const runtime = oauthRuntime({
      ...env,
      BETTER_AUTH_URL: "https://savia.example.workers.dev",
      SAVIA_API_RESOURCE: "https://savia.example.workers.dev",
      SAVIA_ADMIN_REDIRECT_URI:
        "https://savia.example.workers.dev/auth/callback",
      SAVIA_SCALAR_REDIRECT_URI: "https://savia.example.workers.dev/docs",
    } as Parameters<typeof oauthRuntime>[0]);

    expect(runtime).toMatchObject({
      adminRedirectUri: "https://savia.example.workers.dev/auth/callback",
      apiResource: "https://savia.example.workers.dev",
      scalarRedirectUri: "https://savia.example.workers.dev/docs",
    });
  });

  it("rejects a Scalar callback outside the public Savia origin", () => {
    expect(() =>
      createBetterAuth({
        ...env,
        SAVIA_SCALAR_REDIRECT_URI: "https://evil.example/callback",
      } as Parameters<typeof createBetterAuth>[0]),
    ).toThrow("SAVIA_SCALAR_REDIRECT_URI");
  });

  it("serves same-origin OAuth login and consent screens without credentials in HTML", async () => {
    const [login, consent] = await Promise.all([
      authRequest("/api/auth/login?client_id=scalar&sig=signed"),
      authRequest("/api/auth/consent?client_id=scalar&scope=openid"),
    ]);

    expect(login.headers.get("content-type")).toContain("text/html");
    expect(login.headers.get("cache-control")).toBe("no-store");
    expect(login.headers.get("content-security-policy")).toContain(
      "default-src 'self'",
    );
    expect(login.headers.get("content-security-policy")).toContain(
      "img-src 'self' data:",
    );
    const loginHtml = await login.text();
    expect(loginHtml).toContain('action="sign-in"');
    expect(loginHtml).not.toContain(env.BETTER_AUTH_BOOTSTRAP_PASSWORD);
    expect(consent.headers.get("content-type")).toContain("text/html");
    expect(await consent.text()).toContain("Autorizar acceso");
  });

  it("serves the Shadcn login surface with a same-origin stylesheet", async () => {
    const [login, styles] = await Promise.all([
      authRequest("/api/auth/login?client_id=scalar&sig=signed"),
      authRequest("/api/auth/oauth-ui.css"),
    ]);

    expect(login.headers.get("content-type")).toContain("text/html");
    expect(await login.text()).toContain(
      'rel="stylesheet" href="/api/auth/oauth-ui.css"',
    );
    expect(styles.headers.get("content-type")).toContain("text/css");
    const stylesheet = await styles.text();
    expect(stylesheet).toContain("--background:");
    expect(stylesheet).toMatch(
      /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/,
    );
  });

  it("serves tenant-branded login surface when accessed via tenant subdomain", async () => {
    const login = await authRequest(
      "https://example-organization.savia.hefesoft.com/api/auth/login?client_id=scalar&sig=signed",
    );
    expect(login.headers.get("content-type")).toContain("text/html");
    const html = await login.text();
    expect(html).toContain("Espacio de trabajo · example-organization");
    expect(html).toContain("Iniciar sesión en example-organization | Savia");
  });

  it("exposes an accessible control to reveal the login password", async () => {
    const login = await authRequest(
      "/api/auth/login?client_id=scalar&sig=signed",
    );
    const loginHtml = await login.text();

    expect(loginHtml).toContain("data-oauth-password-toggle");
    expect(loginHtml).toContain('aria-controls="password"');
    expect(loginHtml).toContain('aria-label="Mostrar contraseña"');
  });

  it("keeps a high-contrast focus outline on the password visibility control", async () => {
    const styles = await (await authRequest("/api/auth/oauth-ui.css")).text();

    expect(styles).toMatch(
      /\.oauth-password-toggle:focus-visible\s*\{\s*outline: 2px solid var\(--primary\);\s*outline-offset: 2px;\s*\}/,
    );
  });

  it("toggles the login password visibility and accessible state", async () => {
    const script = await (await authRequest("/api/auth/oauth-ui.js")).text();
    const control = passwordVisibilityControl(script);

    control.click();
    expect(control.password.type).toBe("text");
    expect(control.attributes).toEqual(
      new Map([
        ["aria-label", "Ocultar contraseña"],
        ["aria-pressed", "true"],
      ]),
    );

    control.click();
    expect(control.password.type).toBe("password");
    expect(control.attributes).toEqual(
      new Map([
        ["aria-label", "Mostrar contraseña"],
        ["aria-pressed", "false"],
      ]),
    );
  });

  it("continues OAuth after a password sign-in that returns only a session", async () => {
    const script = await (await authRequest("/api/auth/oauth-ui.js")).text();

    await expect(submitOAuthLogin(script)).resolves.toEqual({
      requests: ["/api/auth/sign-in/email", "/api/auth/oauth2/continue"],
      assignedUrl: "http://127.0.0.1:8787/docs?code=authorized",
    });
  });

  it.each(["", "?client_id=admin", "?sig=incomplete"])(
    "restarts admin authorization after sign-in without a signed OAuth query (%s)",
    async (search) => {
      const loginHtml = await (await authRequest("/api/auth/login")).text();
      const restartUrl = loginHtml.match(
        /data-oauth-restart-url="([^"]+)"/,
      )?.[1];
      const script = await (await authRequest("/api/auth/oauth-ui.js")).text();

      expect(restartUrl).toBe("http://127.0.0.1:5173/#/login");
      await expect(
        submitOAuthLogin(script, search, restartUrl),
      ).resolves.toEqual({
        requests: ["/api/auth/sign-in/email"],
        assignedUrl: restartUrl,
      });
    },
  );

  it("provides the admin restart route on MFA enrollment without OAuth context", async () => {
    const html = await (await authRequest("/api/auth/mfa-enroll")).text();
    expect(html).toContain(
      'data-oauth-restart-url="http://127.0.0.1:5173/#/login"',
    );
  });

  it("reports an unauthorized session when MFA setup no longer has a sign-in cookie", async () => {
    const response = await authRequest("/api/auth/two-factor/enable", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
        method: "totp",
      }),
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("verifies the existing authenticator when enrollment was already completed", async () => {
    const script = await (await authRequest("/api/auth/oauth-ui.js")).text();
    const handlers = new Map<string, () => Promise<void>>();
    const forms = ["enable-totp", "verify-enrollment"].map((kind) => ({
      dataset: { oauthForm: kind },
      hidden: false,
      querySelector: () => ({ disabled: false }),
      addEventListener(
        _event: string,
        submit: (event: { preventDefault(): void }) => Promise<void>,
      ) {
        handlers.set(kind, () => submit({ preventDefault() {} }));
      },
    }));
    const setup = { hidden: false };
    const enrollment = {
      hidden: true,
      querySelector: (selector: string) =>
        selector === "[data-oauth-enrollment-setup]" ? setup : null,
    };
    const status = { textContent: "" };
    const elements = new Map<string, unknown>([
      ["#oauth-status", status],
      ["[data-oauth-enrollment]", enrollment],
    ]);
    const destination = "http://127.0.0.1:8787/docs?code=authorized";
    const assign = vi.fn();
    const fetchAuth = vi.fn(async (path: string) => {
      if (path.endsWith("/enable"))
        return Response.json({ code: "TOTP_ALREADY_ENABLED" }, { status: 400 });
      if (path.endsWith("/verify-totp"))
        return Response.json({ url: destination });
      throw new Error(`Unexpected endpoint: ${path}`);
    });
    new Function(
      "window",
      "document",
      "fetch",
      "FormData",
      "setTimeout",
      script,
    )(
      {
        location: {
          assign,
          search: "?sig=active&ba_param=client_id&client_id=admin",
        },
      },
      {
        querySelector: (selector: string) => elements.get(selector) ?? null,
        querySelectorAll: (selector: string) =>
          selector === "[data-oauth-form]" ? forms : [],
      },
      fetchAuth,
      class {
        get(name: string) {
          return name === "code" ? "placeholder-code" : "password";
        }
      },
      () => undefined,
    );

    await handlers.get("enable-totp")?.();
    expect(forms[0].hidden).toBe(true);
    expect(enrollment.hidden).toBe(false);
    expect(setup.hidden).toBe(true);
    expect(status.textContent).toContain(
      "Tu autenticador ya está configurado.",
    );
    expect(assign).not.toHaveBeenCalled();

    await handlers.get("verify-enrollment")?.();
    expect(fetchAuth.mock.calls.map(([path]) => path)).toEqual([
      "/api/auth/two-factor/enable",
      "/api/auth/two-factor/verify-totp",
    ]);
    expect(assign).toHaveBeenCalledWith(destination);
  });

  it("restarts configured admin access after a signed authorization expires", async () => {
    const [login, scriptResponse] = await Promise.all([
      authRequest("/api/auth/login?client_id=admin&sig=expired"),
      authRequest("/api/auth/oauth-ui.js"),
    ]);
    const loginHtml = await login.text();
    const configuredRestartUrl = loginHtml.match(
      /data-oauth-restart-url="([^"]+)"/,
    )?.[1];

    expect(configuredRestartUrl).toBe("http://127.0.0.1:5173/#/login");

    await expect(
      submitExpiredOAuthLogin(
        await scriptResponse.text(),
        configuredRestartUrl ?? "",
      ),
    ).resolves.toEqual({
      restartUrl: "http://127.0.0.1:5173/#/login",
      status: "",
    });
  });

  it.each(["login", "mfa-enroll", "sso-complete"])(
    "keeps the requested Bookings view when restarting from %s",
    async (path) => {
      const environment = {
        ...env,
        SAVIA_ADMIN_REDIRECT_URI:
          "https://savia-preview.hefesoft.com/auth/callback",
      };
      const url = new URL(
        `https://agency.savia-preview.hefesoft.com/api/auth/${path}`,
      );
      url.search = new URLSearchParams({
        state: `${"a".repeat(43)}.bookings?tab=reservations&date=2026-11-25&next=https://unrelated.example`,
        sig: "expired",
        ba_param: "state",
      }).toString();
      const response = await authWorker.fetch(new Request(url), environment);
      const html = await response.text();
      const encodedRestartUrl = html.match(
        /data-oauth-restart-url="([^"]+)"/,
      )?.[1];
      const restartUrl = encodedRestartUrl?.replace(/&amp;/g, "&");
      expect(restartUrl).toBe(
        "https://agency.savia-preview.hefesoft.com/#/login?resume=bookings&tab=reservations&date=2026-11-25",
      );
      if (path === "sso-complete") {
        expect(html).toContain(`href="${encodedRestartUrl}"`);
        expect(html).toContain("data-sso-continue");
        expect(html).toContain("data-oauth-resume");
      }
    },
  );

  it("restarts Studio on the original workspace host when MFA expires", async () => {
    const environment = {
      ...env,
      SAVIA_ADMIN_REDIRECT_URI:
        "https://savia-preview.hefesoft.com/auth/callback",
    };
    const url = new URL(
      "https://savia-preview.hefesoft.com/api/auth/mfa-enroll",
    );
    const destination = new URLSearchParams({
      tenantId: "14",
      object: "ventas",
      view: "collection-sources",
      return_to: "https://demo.savia-preview.hefesoft.com",
    });
    url.search = new URLSearchParams({
      state: `${"a".repeat(43)}.studio?${destination}`,
      sig: "expired",
      ba_param: "state",
    }).toString();
    const response = await authWorker.fetch(new Request(url), environment);
    const html = await response.text();
    expect(html).toContain(
      'data-oauth-restart-url="https://demo.savia-preview.hefesoft.com/#/login?resume=studio&amp;tenantId=14&amp;object=ventas&amp;view=collection-sources"',
    );
  });

  it.each([
    [
      "https://clinic.savia-preview.hefesoft.com",
      "https://clinic.savia-preview.hefesoft.com",
    ],
    ["https://unrelated.example", "https://savia-preview.hefesoft.com"],
  ])(
    "restarts Bookings from a separate API origin with return origin %s",
    async (returnTo, expectedOrigin) => {
      const environment = {
        ...env,
        SAVIA_ADMIN_REDIRECT_URI:
          "https://savia-preview.hefesoft.com/auth/callback",
      };
      const booking = new URLSearchParams({
        tab: "reservations",
        date: "2026-11-25",
        return_to: returnTo,
      });
      const url = new URL(
        "https://savia-preview.hefesoft.com/api/auth/mfa-enroll",
      );
      url.search = new URLSearchParams({
        state: `${"a".repeat(43)}.bookings?${booking}`,
        sig: "expired",
        ba_param: "state",
      }).toString();
      const response = await authWorker.fetch(new Request(url), environment);
      const html = await response.text();
      const restartUrl = html.match(/data-oauth-restart-url="([^"]+)"/)?.[1];
      expect(restartUrl?.replace(/&amp;/g, "&")).toBe(
        `${expectedOrigin}/#/login?resume=bookings&tab=reservations&date=2026-11-25`,
      );
    },
  );

  it.each([
    ["verify-totp", "INVALID_TWO_FACTOR_COOKIE"],
    ["verify-backup-code", "INVALID_TWO_FACTOR_COOKIE"],
    ["verify-totp", "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"],
    ["verify-backup-code", "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"],
  ])(
    "restarts authorization for %s after %s invalidates the challenge",
    async (formKind, code) => {
      const script = await (await authRequest("/api/auth/oauth-ui.js")).text();
      await expect(
        submitExpiredOAuthLogin(
          script,
          "https://agency.savia-preview.hefesoft.com/#/login",
          {
            code,
            message: "This MFA challenge is no longer usable",
          },
          formKind,
        ),
      ).resolves.toEqual({
        restartUrl: "https://agency.savia-preview.hefesoft.com/#/login",
        status: "",
      });
    },
  );

  it.each([
    ["INVALID_CODE", "Invalid code"],
    ["ACCOUNT_TEMPORARILY_LOCKED", "Your account is temporarily locked"],
  ])("keeps the server message visible for %s", async (code, message) => {
    const script = await (await authRequest("/api/auth/oauth-ui.js")).text();
    await expect(
      submitExpiredOAuthLogin(
        script,
        "https://agency.savia-preview.hefesoft.com/#/login",
        { code, message },
        "verify-totp",
      ),
    ).resolves.toEqual({ restartUrl: undefined, status: message });
  });

  it("requires unenrolled administrators to enroll TOTP before OAuth continues", async () => {
    const postLogin = oauthProviderOptions(env).postLogin as {
      shouldRedirect: (input: { user: Record<string, unknown> }) => boolean;
    };

    expect(
      postLogin.shouldRedirect({
        user: { role: "admin", twoFactorEnabled: false },
      }),
    ).toBe(true);
    expect(
      postLogin.shouldRedirect({
        user: { role: "user", twoFactorEnabled: false },
      }),
    ).toBe(false);
  });

  it("keeps OAuth client management private and rejects unsafe or fixed clients", async () => {
    const signIn = await authRequest("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "savia.admin@example.test",
        password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
      }),
    });
    const cookie = signIn.headers.get("set-cookie") ?? "";
    const privateHeaders = {
      "content-type": "application/json",
      cookie,
    };
    const [publicRequest, unsafeClient, clients] = await Promise.all([
      authRequest("/_internal/oauth/clients", { headers: privateHeaders }),
      internalAuthRequest("/_internal/oauth/clients", {
        method: "POST",
        headers: privateHeaders,
        body: JSON.stringify({
          clientAuthentication: "none",
          clientName: "Unsafe client",
          redirectUris: ["http://evil.example/callback"],
          scopes: ["openid", "savia.api.read"],
          trusted: false,
        }),
      }),
      internalAuthRequest("/_internal/oauth/clients", {
        headers: privateHeaders,
      }),
    ]);

    expect(publicRequest.status).toBe(404);
    expect(unsafeClient.status).toBe(400);
    const listed = (await clients.json()) as {
      data: Array<{ clientId: string; clientName: string }>;
    };
    const scalar = listed.data.find(
      (client) => client.clientName === "Savia Scalar",
    );
    expect(scalar).toBeDefined();
    const removeScalar = await internalAuthRequest(
      `/_internal/oauth/clients/${encodeURIComponent(scalar?.clientId ?? "")}`,
      { method: "DELETE", headers: privateHeaders },
    );
    expect(removeScalar.status).toBe(400);
  });

  it("creates the bootstrap administrator and resolves cookie and bearer sessions", async () => {
    const signIn = await authRequest("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "savia.admin@example.test",
        password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
      }),
    });

    expect(signIn.status).toBe(200);
    const cookie = signIn.headers.get("set-cookie");
    const bearerToken = signIn.headers.get("set-auth-token");
    expect(cookie).toContain("savia.session_token=");
    expect(bearerToken).toBeTruthy();

    const [cookieSession, bearerSession] = await Promise.all([
      authRequest("/_internal/session", { headers: { cookie: cookie ?? "" } }),
      authRequest("/_internal/session", {
        headers: { authorization: `Bearer ${bearerToken}` },
      }),
    ]);

    expect(await cookieSession.json()).toMatchObject({
      user: {
        email: "savia.admin@example.test",
        role: "admin",
      },
    });
    expect(await bearerSession.json()).toMatchObject({
      user: {
        email: "savia.admin@example.test",
        role: "admin",
      },
    });
  });

  it("terminates a Better Auth session on sign-out with trusted origin", async () => {
    const signIn = await authRequest("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "savia.admin@example.test",
        password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
      }),
    });
    expect(signIn.status).toBe(200);
    const cookie = signIn.headers.get("set-cookie")!;
    expect(cookie).toContain("savia.session_token=");

    const activeSession = await authRequest("/_internal/session", {
      headers: { cookie },
    });
    expect(await activeSession.json()).toMatchObject({
      user: { email: "savia.admin@example.test" },
    });

    const signOut = await internalAuthRequest("/api/auth/sign-out", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        origin: "http://127.0.0.1:5173",
        cookie,
      },
      body: "{}",
    });
    expect(signOut.status).toBe(200);
    expect(await signOut.json()).toEqual({ success: true });

    const sessionAfterSignOut = await authRequest("/_internal/session", {
      headers: { cookie },
    });
    expect(await sessionAfterSignOut.json()).toEqual({ user: null });
  });

  it("seeds the local accounts with the bootstrap password", async () => {
    await authRequest("/_internal/session");
    const accounts = [
      {
        email: "savia.admin@example.test",
        role: "admin",
      },
    ] as const;

    for (const account of accounts) {
      const signIn = await authRequest("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: account.email,
          password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
        }),
      });
      expect(signIn.status, account.email).toBe(200);
      const session = await authRequest("/_internal/session", {
        headers: { cookie: signIn.headers.get("set-cookie") ?? "" },
      });
      expect(await session.json()).toMatchObject({
        user: { email: account.email, role: account.role },
      });
    }
  });

  it("includes the Better Auth image in the internal session", async () => {
    const image = "https://api.savia.test/v1/account/avatar?v=avatar-version";
    await env.AUTH_DB.prepare('UPDATE "user" SET image = ? WHERE email = ?')
      .bind(image, "savia.admin@example.test")
      .run();
    const signIn = await authRequest("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "savia.admin@example.test",
        password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
      }),
    });

    const session = await authRequest("/_internal/session", {
      headers: { cookie: signIn.headers.get("set-cookie") ?? "" },
    });

    expect(await session.json()).toEqual({
      user: expect.objectContaining({ image }),
      sessionCreatedAt: expect.any(Number),
    });
  });

  it("creates a password-reset email through the configured transactional sender", async () => {
    await authRequest("/_internal/session");
    const delivered: Array<{
      to: string;
      subject: string;
      text: string;
    }> = [];
    const auth = createBetterAuth(env, {
      sendTransactionalEmail: async (email) => {
        delivered.push(email);
      },
    });

    const response = await auth.handler(
      new Request(`${origin}/api/auth/request-password-reset`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "savia.admin@example.test" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: true,
      message:
        "If this email exists in our system, check your email for the reset link",
    });
    expect(delivered).toEqual([
      {
        to: "savia.admin@example.test",
        subject: "Restablece tu contraseña de Savia",
        text: expect.stringContaining("/reset-password/"),
      },
    ]);
  });

  it("starts TOTP enrollment only from an authenticated Savia session", async () => {
    const signIn = await authRequest("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "savia.admin@example.test",
        password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
      }),
    });
    const cookie = signIn.headers.get("set-cookie");

    const enrollment = await authRequest("/api/auth/two-factor/enable", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: cookie ?? "",
        origin,
      },
      body: JSON.stringify({
        password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
        method: "totp",
      }),
    });

    expect(enrollment.status).toBe(200);
    expect(await enrollment.json()).toEqual({
      method: "totp",
      totpURI: expect.stringMatching(/^otpauth:\/\/totp\/Savia:/),
      totpQrDataUrl: expect.stringMatching(/^data:image\/svg\+xml;base64,/),
      backupCodes: expect.arrayContaining([expect.any(String)]),
    });
  });

  it("withholds a session token until an enrolled administrator completes TOTP", async () => {
    const initialSignIn = await authRequest("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "savia.admin@example.test",
        password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
      }),
    });
    const enrollment = await authRequest("/api/auth/two-factor/enable", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: initialSignIn.headers.get("set-cookie") ?? "",
        origin,
      },
      body: JSON.stringify({
        password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
        method: "totp",
      }),
    });
    expect(enrollment.status).toBe(200);
    const enrollmentData = (await enrollment.json()) as { totpURI: string };
    const generated = await createBetterAuth(env).api.generateTOTP({
      body: { secret: originalTotpSecret(enrollmentData.totpURI) },
    });

    const completion = await authRequest("/api/auth/two-factor/verify-totp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: initialSignIn.headers.get("set-cookie") ?? "",
        origin,
      },
      body: JSON.stringify({ code: generated.code }),
    });
    const bearerToken = completion.headers.get("set-auth-token");
    expect(completion.status).toBe(200);
    expect(bearerToken).toBeTruthy();

    const confirmedSession = await authRequest("/_internal/session", {
      headers: { authorization: `Bearer ${bearerToken}` },
    });
    expect(await confirmedSession.json()).toMatchObject({
      user: { twoFactorEnabled: true },
    });

    const challengedSignIn = await authRequest("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "savia.admin@example.test",
        password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
      }),
    });
    expect(challengedSignIn.status).toBe(200);
    expect(challengedSignIn.headers.get("set-auth-token")).toBeNull();
    expect(await challengedSignIn.json()).toEqual({
      twoFactorRedirect: true,
      twoFactorMethods: ["totp"],
    });

    const challengeCookies = challengedSignIn.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const secondFactor = await authRequest("/api/auth/two-factor/verify-totp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: challengeCookies,
        origin,
      },
      body: JSON.stringify({ code: generated.code }),
    });
    expect(await secondFactor.clone().json()).not.toMatchObject({
      code: "INVALID_TWO_FACTOR_COOKIE",
    });
    expect(secondFactor.status).toBe(200);
    expect(secondFactor.headers.get("set-auth-token")).toBeTruthy();

    const replay = await authRequest("/api/auth/two-factor/verify-totp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: challengeCookies,
        origin,
      },
      body: JSON.stringify({ code: generated.code }),
    });
    expect(replay.status).toBe(401);
    expect(await replay.json()).toMatchObject({
      code: "INVALID_TWO_FACTOR_COOKIE",
    });
  });

  it("links fixed OAuth clients without requiring an interactive MFA session", async () => {
    const scalar = await env.AUTH_DB.prepare(
      'SELECT "clientId" AS client_id FROM "oauthClient" WHERE name = ?',
    )
      .bind("Savia Scalar")
      .first<{ client_id: string }>();
    expect(scalar?.client_id).toEqual(expect.any(String));

    await env.AUTH_DB.prepare(
      'DELETE FROM "oauthClientResource" WHERE "clientId" = ? AND "resourceId" = ?',
    )
      .bind(scalar?.client_id, origin)
      .run();

    const discovery = await authRequest(
      "/api/auth/.well-known/openid-configuration",
      undefined,
      { ...env, BETTER_AUTH_BOOTSTRAP_NAME: "OAuth resource link repair" },
    );

    expect(discovery.status).toBe(200);
    const linked = await env.AUTH_DB.prepare(
      'SELECT 1 AS linked FROM "oauthClientResource" WHERE "clientId" = ? AND "resourceId" = ?',
    )
      .bind(scalar?.client_id, origin)
      .first<{ linked: number }>();
    expect(linked).toEqual({ linked: 1 });
  });

  it("updates imported fixed OAuth client redirects to the public origin", async () => {
    const [admin, scalar] = await Promise.all([
      env.AUTH_DB.prepare(
        'SELECT "clientId" AS client_id FROM "oauthClient" WHERE name = ? LIMIT 1',
      )
        .bind("Savia Admin")
        .first<{ client_id: string }>(),
      env.AUTH_DB.prepare(
        'SELECT "clientId" AS client_id FROM "oauthClient" WHERE name = ? LIMIT 1',
      )
        .bind("Savia Scalar")
        .first<{ client_id: string }>(),
    ]);
    expect(admin?.client_id).toEqual(expect.any(String));
    expect(scalar?.client_id).toEqual(expect.any(String));

    await env.AUTH_DB.prepare(
      'UPDATE "oauthClient" SET "redirectUris" = ? WHERE "clientId" IN (?, ?)',
    )
      .bind(
        JSON.stringify(["https://stale.example.test/callback"]),
        admin?.client_id,
        scalar?.client_id,
      )
      .run();

    const discovery = await authRequest(
      "/api/auth/.well-known/openid-configuration",
      undefined,
      { ...env, BETTER_AUTH_BOOTSTRAP_NAME: "OAuth redirect repair" },
    );
    expect(discovery.status).toBe(200);

    const clients = await env.AUTH_DB.prepare(
      'SELECT name, "redirectUris" AS redirect_uris FROM "oauthClient" WHERE "clientId" IN (?, ?) ORDER BY name',
    )
      .bind(admin?.client_id, scalar?.client_id)
      .all<{ name: string; redirect_uris: string }>();
    expect(clients.results).toEqual([
      {
        name: "Savia Admin",
        redirect_uris: JSON.stringify(["http://127.0.0.1:5173/auth/callback"]),
      },
      {
        name: "Savia Scalar",
        redirect_uris: JSON.stringify(["http://127.0.0.1:8787/docs"]),
      },
    ]);
  });

  it("allows trusted origins from tenant subdomains under the canonical host", async () => {
    const response = await authWorker.fetch(
      new Request("http://127.0.0.1:8787/api/auth/ok", {
        headers: {
          origin: "https://example-organization.savia.hefesoft.com",
        },
      }),
      env,
    );
    expect(response.status).toBe(200);
  });
});

it("adds accessible password recovery and verification states to the login screen", async () => {
  const handler = createAuthHandler(env, {
    sendTransactionalEmail: async () => {},
  });
  const requestPage = (path: string) =>
    handler.fetch(new Request(`${origin}${path}`));
  const [login, forgot, verified, expired] = await Promise.all([
    requestPage("/api/auth/login?client_id=scalar&sig=signed"),
    requestPage("/api/auth/forgot-password"),
    requestPage("/api/auth/email-verified"),
    requestPage("/api/auth/email-verified?error=token_expired"),
  ]);
  const loginHtml = await login.text();
  const forgotHtml = await forgot.text();
  const verifiedHtml = await verified.text();
  const expiredHtml = await expired.text();

  expect(loginHtml).toContain('data-oauth-form="request-password-reset"');
  expect(loginHtml).toContain('data-oauth-form="send-verification-email"');
  expect(loginHtml).toContain('aria-live="polite"');
  expect(forgot.status).toBe(200);
  expect(forgotHtml).toContain('data-oauth-form="request-password-reset"');
  expect(forgotHtml).toMatch(/data-oauth-panel="forgot"(?! hidden)/);
  expect(verified.status).toBe(200);
  expect(verifiedHtml).toContain("Correo verificado");
  expect(verifiedHtml).toContain('href="/api/auth/login"');
  expect(expiredHtml).toContain("El enlace expiró o no es válido");
  expect(expiredHtml).toMatch(/data-oauth-panel="verify"(?! hidden)/);
});

it("blocks unverified bridge users until their one-time verification link is consumed", async () => {
  const bridgeKey = "test-only-verification-bridge";
  const delivered: Array<{ to: string; subject: string; text: string }> = [];
  const handler = createAuthHandler(
    { ...env, SAVIA_INTERNAL_BRIDGE_KEY: bridgeKey },
    { sendTransactionalEmail: async (email) => void delivered.push(email) },
  );
  const email = `verify-${crypto.randomUUID()}@savia.test`;
  const password = "Verify-Account-Password-123!";
  const created = await handler.fetch(
    new Request(`${origin}/_internal/users`, {
      method: "POST",
      headers: {
        "x-savia-bridge-key": bridgeKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email, name: "Verify User", password }),
    }),
  );
  const loginBeforeVerification = await handler.fetch(
    new Request(`${origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),
  );

  expect(created.status).toBe(201);
  expect((await created.json()).user).toMatchObject({ emailVerified: false });
  expect(delivered).toHaveLength(1);
  expect(delivered[0]).toMatchObject({
    to: email,
    subject: expect.stringContaining("Verifica"),
  });
  expect(loginBeforeVerification.status).toBe(403);

  const verificationUrl = delivered[0].text.match(/https?:\/\/[^\s]+/)?.[0];
  expect(verificationUrl).toBeTruthy();
  const verified = await handler.fetch(new Request(verificationUrl!));
  const loginAfterVerification = await handler.fetch(
    new Request(`${origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),
  );

  expect(verified.status).toBe(302);
  expect(verified.headers.get("location")).toContain("email-verified");
  expect(loginAfterVerification.status).toBe(200);
});

it("allows bridge administrators to explicitly bypass verification for one user", async () => {
  const bridgeKey = "test-only-verification-bypass-bridge";
  const delivered: Array<{ to: string; subject: string; text: string }> = [];
  const handler = createAuthHandler(
    { ...env, SAVIA_INTERNAL_BRIDGE_KEY: bridgeKey },
    { sendTransactionalEmail: async (email) => void delivered.push(email) },
  );
  const email = `verified-${crypto.randomUUID()}@savia.test`;
  const created = await handler.fetch(
    new Request(`${origin}/_internal/users`, {
      method: "POST",
      headers: {
        "x-savia-bridge-key": bridgeKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email,
        name: "Verified User",
        password: "Verified-Account-Password-123!",
        emailVerified: true,
        tenantId: 42,
      }),
    }),
  );
  const login = await handler.fetch(
    new Request(`${origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        email,
        password: "Verified-Account-Password-123!",
      }),
    }),
  );
  const account = await env.AUTH_DB.prepare(
    'SELECT emailVerified, emailTenantId FROM "user" WHERE email = ?',
  )
    .bind(email)
    .first<{ emailVerified: number; emailTenantId: number }>();

  expect(created.status).toBe(201);
  expect((await created.json()).user).toMatchObject({ emailVerified: true });
  expect(login.status).toBe(200);
  expect(delivered).toHaveLength(0);
  expect(account).toEqual({ emailVerified: 1, emailTenantId: 42 });
});

it("returns a conflict when bridge provisioning reuses an existing email", async () => {
  const bridgeKey = "test-only-duplicate-email-bridge";
  const handler = createAuthHandler({
    ...env,
    SAVIA_INTERNAL_BRIDGE_KEY: bridgeKey,
  });
  const email = `duplicate-${crypto.randomUUID()}@savia.test`;
  const provision = (tenantId: number) =>
    handler.fetch(
      new Request(`${origin}/_internal/users`, {
        method: "POST",
        headers: {
          "x-savia-bridge-key": bridgeKey,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          email,
          name: "Existing User",
          password: "Duplicate-Fixture-Password-123!",
          emailVerified: true,
          tenantId,
        }),
      }),
    );
  const created = await provision(42);
  expect(created.status).toBe(201);
  const original = (await created.json()) as { user: { id: string } };
  const duplicate = await provision(43);
  expect(duplicate.status).toBe(409);
  expect(await duplicate.json()).toMatchObject({
    error: { code: "IDENTITY_EMAIL_CONFLICT" },
  });
  const account = await env.AUTH_DB.prepare(
    'SELECT id,emailTenantId FROM "user" WHERE email=?',
  )
    .bind(email)
    .first();
  expect(account).toMatchObject({ id: original.user.id, emailTenantId: 42 });
});

it("uses generic password recovery responses and consumes reset tokens once", async () => {
  const delivered: Array<{ to: string; subject: string; text: string }> = [];
  const auth = createBetterAuth(env, {
    sendTransactionalEmail: async (email) => void delivered.push(email),
  });
  const known = await auth.handler(
    new Request(`${origin}/api/auth/request-password-reset`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email: "savia.admin@example.test" }),
    }),
  );
  const unknown = await auth.handler(
    new Request(`${origin}/api/auth/request-password-reset`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        email: `missing-${crypto.randomUUID()}@savia.test`,
      }),
    }),
  );
  expect(await known.json()).toEqual(await unknown.json());
  expect(unknown.status).toBe(200);
  expect(delivered).toHaveLength(1);

  const resetUrl = new URL(delivered[0].text.match(/https?:\/\/[^\s]+/)![0]);
  const token =
    resetUrl.searchParams.get("token") ??
    resetUrl.pathname.split("/").filter(Boolean).at(-1);
  expect(token).toBeTruthy();
  const reset = await auth.handler(
    new Request(`${origin}/api/auth/reset-password`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        token,
        newPassword: "Changed-Admin-Password-456!",
      }),
    }),
  );
  const replay = await auth.handler(
    new Request(`${origin}/api/auth/reset-password`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        token,
        newPassword: "Changed-Admin-Password-789!",
      }),
    }),
  );

  expect(reset.status).toBe(200);
  expect(replay.ok).toBe(false);
});

it("keeps password recovery generic when email delivery is unavailable", async () => {
  const handler = createAuthHandler(env);
  const postRecovery = (email: string) =>
    handler.fetch(
      new Request(`${origin}/api/auth/request-password-reset`, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ email }),
      }),
    );
  const [known, unknown] = await Promise.all([
    postRecovery("savia.admin@example.test"),
    postRecovery(`missing-${crypto.randomUUID()}@savia.test`),
  ]);

  expect(known.status).toBe(200);
  expect(await known.json()).toEqual(await unknown.json());
});

it("reports delivery failure to the private password setup bridge", async () => {
  const bridgeKey = "test-password-setup-bridge";
  const email = `setup-${crypto.randomUUID()}@savia.test`;
  const sendTransactionalEmail = vi
    .fn()
    .mockRejectedValueOnce(new Error("Delivery unavailable"))
    .mockResolvedValueOnce(undefined);
  const handler = createAuthHandler(
    { ...env, SAVIA_INTERNAL_BRIDGE_KEY: bridgeKey },
    { sendTransactionalEmail },
  );
  const created = await handler.fetch(
    new Request(`${origin}/_internal/users`, {
      method: "POST",
      headers: {
        "x-savia-bridge-key": bridgeKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email,
        name: "Password Setup",
        password: "Password-Setup-Fixture-123!",
        emailVerified: true,
      }),
    }),
  );
  expect(created.status).toBe(201);
  const { user } = (await created.json()) as { user: { id: string } };
  const setupPassword = () =>
    handler.fetch(
      new Request(`${origin}/_internal/users/${user.id}/password-reset`, {
        method: "POST",
        headers: { "x-savia-bridge-key": bridgeKey },
      }),
    );

  const failure = await setupPassword();
  expect(sendTransactionalEmail).toHaveBeenCalledWith(
    expect.objectContaining({ to: email }),
  );
  expect(failure.status).toBe(503);
  expect(await failure.json()).toEqual({
    error: { code: "PASSWORD_RESET_EMAIL_UNAVAILABLE" },
  });
  expect((await setupPassword()).status).toBe(204);
});
