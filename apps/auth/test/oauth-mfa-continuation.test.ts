import { env } from "cloudflare:workers";
import { beforeAll, expect, it, vi } from "vitest";
import { symmetricEncrypt } from "better-auth/crypto";
import { createApiShell } from "../../api/src/api-shell";
import { createAuthHandler, createBetterAuth } from "../src/index";
import baseline from "../../../packages/db/migrations/0001_initial.sql?raw";
import origins from "../../../packages/db/migrations/0016_admin_session_origins.sql?raw";

beforeAll(async () => {
  // Only the two Admin bridge tables are needed alongside the Auth fixture.
  for (const sql of [baseline, origins]) {
    for (const statement of sql.split("--> statement-breakpoint")) {
      if (statement.includes("`admin_oauth_")) {
        await env.AUTH_DB.prepare(statement.trim()).run();
      }
    }
  }
});

it.each([
  { route: "bookings", query: "tab=reservations&date=2026-11-25" },
  {
    route: "studio",
    query: "tenantId=14&object=ventas&view=collection-sources",
  },
])("resumes the original $route login after MFA", async ({ route, query }) => {
  const origin = "http://127.0.0.1:8787";
  const auth = createAuthHandler(env);
  const clientResponse = await auth.fetch(
    new Request(origin + "/_internal/oauth/admin-client"),
  );
  expect(clientResponse.status).toBe(200);
  const client = (await clientResponse.json()) as { redirectUri: string };
  const betterAuth = createBetterAuth(env);
  const context = await betterAuth.$context;
  const user = await context.adapter.findOne<{ id: string }>({
    model: "user",
    where: [{ field: "email", value: env.BETTER_AUTH_BOOTSTRAP_EMAIL }],
  });
  expect(user).toBeTruthy();
  const secret = "oauth-mfa-continuation-secret";
  await context.adapter.update({
    model: "user",
    where: [{ field: "id", value: user!.id }],
    update: { twoFactorEnabled: true },
  });
  await context.adapter.create({
    model: "twoFactor",
    data: {
      userId: user!.id,
      secret: await symmetricEncrypt({
        key: env.BETTER_AUTH_SECRET,
        data: secret,
      }),
      backupCodes: await symmetricEncrypt({
        key: env.BETTER_AUTH_SECRET,
        data: "[]",
      }),
      verified: true,
    },
  });

  const api = createApiShell(env.AUTH_DB, undefined, auth);
  const authorization = new URL(origin + "/api/auth/admin/authorize");
  authorization.searchParams.set("resume", route);
  authorization.searchParams.set(
    route === "studio" ? "studio_query" : "booking_query",
    query,
  );
  // Open the form six minutes before submitting it. Previously the provider
  // accepted it and completed MFA, but the bridge had already expired.
  vi.useFakeTimers({ toFake: ["Date"] });
  let start: Response;
  try {
    vi.setSystemTime(Date.now() - 6 * 60_000);
    start = await api.request(authorization);
  } finally {
    vi.useRealTimers();
  }
  expect(start.status).toBe(302);
  const login = new URL(start.headers.get("location")!, origin);
  expect(login.pathname).toBe("/api/auth/login");
  const state = login.searchParams.get("state");
  expect(state).toBeTruthy();
  const issuedAt = Number(login.searchParams.get("ba_iat"));
  expect(
    Number(login.searchParams.get("exp")) - Math.floor(issuedAt / 1000),
  ).toBe(600);
  const loginPage = await auth.fetch(new Request(login));
  expect(await loginPage.text()).toContain(
    `data-oauth-restart-url="http://127.0.0.1:5173/#/login?resume=${route}&amp;${query.replaceAll("&", "&amp;")}"`,
  );
  const oauthQuery = login.search.slice(1);
  const post = (path: string, body: unknown, cookie = "") =>
    api.request(origin + "/api/auth/" + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        origin:
          path === "admin/callback"
            ? new URL(client.redirectUri).origin
            : origin,
        cookie,
      },
      body: JSON.stringify(body),
    });
  const signIn = await post("sign-in/email", {
    email: env.BETTER_AUTH_BOOTSTRAP_EMAIL,
    password: env.BETTER_AUTH_BOOTSTRAP_PASSWORD,
    oauth_query: oauthQuery,
  });
  expect(await signIn.json()).toMatchObject({ twoFactorRedirect: true });
  const cookies = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
  const attemptTime = Date.now();
  const clock = vi.spyOn(Date, "now");
  const codeAt = async (offset: number) => {
    clock.mockReturnValue(attemptTime + offset);
    return (await betterAuth.api.generateTOTP({ body: { secret } })).code;
  };
  const challengeCookies = cookies(signIn);
  let verified: Response;
  try {
    const previous = await codeAt(-30_000);
    const next = await codeAt(30_000);
    const code = await codeAt(0);
    const invalidCode = ["000000", "111111", "222222", "333333"].find(
      (candidate) => ![previous, code, next].includes(candidate),
    )!;
    const rejected = await post(
      "two-factor/verify-totp",
      { code: invalidCode, oauth_query: oauthQuery },
      challengeCookies,
    );
    expect(rejected.status).toBe(401);
    expect(await rejected.json()).toMatchObject({ code: "INVALID_CODE" });
    verified = await post(
      "two-factor/verify-totp",
      { code, oauth_query: oauthQuery },
      challengeCookies,
    );
  } finally {
    clock.mockRestore();
  }
  expect(verified.status).toBe(200);
  const result = (await verified.json()) as { url?: string };
  // The OAuth hook normally returns the callback on the session-creating request.
  // A stripped query falls back to continuation and previously reopened login.
  const continuation = result.url
    ? result
    : ((await (
        await post(
          "oauth2/continue",
          { postLogin: true, oauth_query: oauthQuery },
          cookies(verified),
        )
      ).json()) as { url: string });
  expect(continuation.url).toBeTruthy();
  const destination = new URL(continuation.url!, origin);
  expect(destination.origin + destination.pathname).toBe(client.redirectUri);
  expect(destination.searchParams.get("code")).toBeTruthy();
  expect(destination.searchParams.get("state")).toBe(state);

  const complete = () =>
    post("admin/callback", {
      state,
      code: destination.searchParams.get("code"),
    });
  const callback = await complete();
  expect(callback.status).toBe(200);
  const completed = (await callback.json()) as {
    returnRoute?: string;
    access_token?: string;
  };
  expect(completed.returnRoute).toBe(route);
  expect(Boolean(completed.access_token)).toBe(true);
  expect((await complete()).status).toBe(400);
});
