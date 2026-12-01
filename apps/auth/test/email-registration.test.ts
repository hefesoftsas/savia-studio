import type { SMTPEmail } from "../src/smtp";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { createAuthHandler, createBetterAuth } from "../src/index";

async function fixture(failMail = false, failFinalize = false) {
  const tenantId = 800000 + Math.floor(Math.random() * 100000);
  const email = `email-${crypto.randomUUID()}@example.test`;
  const deliver = vi.fn(async (_email: SMTPEmail) => {
    if (failMail) throw new Error("Mail unavailable");
  });
  const finalize = vi.fn(
    async (_request: Request) =>
      new Response(null, { status: failFinalize ? 503 : 201 }),
  );
  const environment = {
    ...env,
    SAVIA_API_RESOURCE: "https://savia.hefesoft.com",
    SAVIA_INTERNAL_BRIDGE_KEY: "email-test",
    SAVIA_IDENTITY: { fetch: finalize },
  };
  const handler = createAuthHandler(environment, {
    sendTransactionalEmail: deliver,
  });
  const request = (path: string, body?: unknown, key = "email-test") =>
    new Request(`http://127.0.0.1:8787${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        "x-savia-bridge-key": key,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  await handler.fetch(
    new Request(
      `http://127.0.0.1:8787/_internal/tenant-registration/${tenantId}`,
      {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-savia-bridge-key": "email-test",
        },
        body: JSON.stringify({
          allowEmailRegistration: true,
          captchaMode: "inherit",
          captchaReady: true,
        }),
      },
    ),
  );
  const settings = (await (
    await handler.fetch(request(`/_internal/tenant-registration/${tenantId}`))
  ).json()) as { revision: string };
  const body = {
    attemptId: crypto.randomUUID(),
    tenantId,
    name: "New Member",
    email,
    password: "long-password-1234",
    revision: settings.revision,
    origin: "http://team.127.0.0.1:8787",
  };
  // Use an allowed tenant host, distinct from the canonical host.
  body.origin = "https://team.savia.hefesoft.com";
  const context = await createBetterAuth(environment).$context;
  return {
    tenantId,
    email,
    deliver,
    finalize,
    environment,
    handler,
    request,
    body,
    context,
  };
}

describe("protected email registration", () => {
  it("requires bridge authorization and rejects client privilege fields", async () => {
    const f = await fixture();
    expect(
      (
        await f.handler.fetch(
          f.request("/_internal/email-registration/start", f.body, "wrong"),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await f.handler.fetch(
          f.request("/_internal/email-registration/start", {
            ...f.body,
            role: "admin",
            emailVerified: true,
          }),
        )
      ).status,
    ).toBe(400);
    expect(await f.context.internalAdapter.findUserByEmail(f.email)).toBeNull();
  });
  it("creates an unverified fixed-role account once without membership or session", async () => {
    const f = await fixture();
    const response = await f.handler.fetch(
      f.request("/_internal/email-registration/start", f.body),
    );
    expect(response.status).toBe(200);
    const found = await f.context.internalAdapter.findUserByEmail(f.email);
    expect(found?.user).toMatchObject({
      emailVerified: false,
      role: "user",
      emailTenantId: f.tenantId,
    });
    expect(
      await f.context.internalAdapter.listSessions(found!.user.id),
    ).toEqual([]);
    expect(f.finalize).not.toHaveBeenCalled();
    expect(f.deliver).toHaveBeenCalledTimes(1);
    expect(
      (
        await f.handler.fetch(
          f.request("/_internal/email-registration/start", f.body),
        )
      ).status,
    ).toBe(200);
    expect(f.deliver).toHaveBeenCalledTimes(1);
    expect(
      (
        await f.handler.fetch(
          f.request("/_internal/email-registration/start", {
            ...f.body,
            password: "changed-password-123",
          }),
        )
      ).status,
    ).toBe(409);
  });
  it.each(["before the profile", "before credentials", "before confirmation"])(
    "recovers a registration interrupted %s",
    async (phase) => {
      const f = await fixture();
      const start = () =>
        f.handler.fetch(
          f.request("/_internal/email-registration/start", f.body),
        );
      expect((await start()).status).toBe(200);
      const userId = `email-${f.body.attemptId}`;
      const db = f.environment.AUTH_DB;
      if (phase !== "before confirmation")
        await db
          .prepare('DELETE FROM "account" WHERE "userId"=?')
          .bind(userId)
          .run();
      if (phase === "before the profile")
        await db.prepare('DELETE FROM "user" WHERE id=?').bind(userId).run();
      // Reconstruct the last committed state of an older worker interrupted
      // during signup. The original request fingerprint is unchanged.
      await db
        .prepare(
          "UPDATE pending_password_registration SET status='creating',expires_at=? WHERE id=?",
        )
        .bind(
          Date.now() + 24 * 60 * 60 * 1000 - 10 * 60 * 1000,
          f.body.attemptId,
        )
        .run();
      f.deliver.mockClear();

      expect((await start()).status).toBe(200);
      expect((await start()).status).toBe(200);
      expect(f.deliver).toHaveBeenCalledTimes(1);
      expect(f.finalize).not.toHaveBeenCalled();
      const found = await f.context.internalAdapter.findUserByEmail(f.email);
      expect(found?.user).toMatchObject({ id: userId, emailVerified: false });
      expect(
        await db
          .prepare(
            'SELECT count(*) AS count FROM "account" WHERE "userId"=? AND "providerId"=\'credential\'',
          )
          .bind(userId)
          .first<number>("count"),
      ).toBe(1);
    },
  );
  it("keeps an active registration isolated from an overlapping retry", async () => {
    const f = await fixture();
    const start = () =>
      f.handler.fetch(f.request("/_internal/email-registration/start", f.body));
    f.deliver.mockRejectedValueOnce(new Error("Mail unavailable"));
    expect((await start()).status).toBe(503);
    f.deliver.mockClear();

    const sending = Promise.withResolvers<void>();
    const finishDelivery = Promise.withResolvers<void>();
    f.deliver.mockImplementationOnce(async () => {
      sending.resolve();
      await finishDelivery.promise;
    });
    const active = start();
    try {
      await sending.promise;
      expect((await start()).status).toBe(503);
      // Older workers still acquire retries through the status transition.
      expect(
        await f.environment.AUTH_DB.prepare(
          "UPDATE pending_password_registration SET status='creating' WHERE id=? AND status='failed' RETURNING id",
        )
          .bind(f.body.attemptId)
          .first(),
      ).toBeNull();
      expect(f.deliver).toHaveBeenCalledTimes(1);
    } finally {
      finishDelivery.resolve();
    }
    expect((await active).status).toBe(200);
    expect((await start()).status).toBe(200);
    expect(f.deliver).toHaveBeenCalledTimes(1);
  });
  it("keeps a second attempt retryable while the first attempt owns an unverified user", async () => {
    const f = await fixture();
    const firstStarted = Promise.withResolvers<void>();
    const failFirstDelivery = Promise.withResolvers<void>();
    f.deliver.mockImplementationOnce(async () => {
      firstStarted.resolve();
      await failFirstDelivery.promise;
      throw new Error("Mail unavailable");
    });
    const start = (body: typeof f.body) =>
      f.handler.fetch(f.request("/_internal/email-registration/start", body));

    const firstAttempt = start(f.body);
    await firstStarted.promise;
    const secondBody = { ...f.body, attemptId: crypto.randomUUID() };
    expect((await start(secondBody)).status).toBe(503);
    expect(f.deliver).toHaveBeenCalledTimes(1);

    failFirstDelivery.resolve();
    expect((await firstAttempt).status).toBe(503);
    expect(await f.context.internalAdapter.findUserByEmail(f.email)).toBeNull();

    expect((await start(secondBody)).status).toBe(200);
    expect(f.deliver).toHaveBeenCalledTimes(2);
    expect(
      (await f.context.internalAdapter.findUserByEmail(f.email))?.user.id,
    ).toBe(`email-${secondBody.attemptId}`);
  });
  it("confirms an interrupted registration that already verified its email", async () => {
    const f = await fixture();
    const start = () =>
      f.handler.fetch(f.request("/_internal/email-registration/start", f.body));
    expect((await start()).status).toBe(200);
    const id = `email-${f.body.attemptId}`;
    await f.context.adapter.update({
      model: "user",
      where: [{ field: "id", value: id }],
      update: { emailVerified: true },
    });
    const db = f.environment.AUTH_DB;
    await db.batch([
      db
        .prepare(
          "UPDATE pending_password_registration SET status='creating' WHERE id=?",
        )
        .bind(f.body.attemptId),
      db
        .prepare(
          "INSERT INTO pending_password_registration_leases(attempt_id,lease_token,lease_until) VALUES(?,?,?)",
        )
        .bind(f.body.attemptId, "interrupted", Date.now() - 1),
    ]);
    f.deliver.mockClear();

    expect((await start()).status).toBe(200);
    expect(f.deliver).not.toHaveBeenCalled();
    expect(f.finalize).not.toHaveBeenCalled();
    expect(
      await db
        .prepare("SELECT status FROM pending_password_registration WHERE id=?")
        .bind(f.body.attemptId)
        .first<string>("status"),
    ).toBe("sent");
  });
  it.each([false, true])(
    "checks the original identity at sign-in after interrupted verification delivery (changed=%s)",
    async (changed) => {
      const f = await fixture();
      expect(
        (
          await f.handler.fetch(
            f.request("/_internal/email-registration/start", f.body),
          )
        ).status,
      ).toBe(200);
      const db = f.environment.AUTH_DB;
      const id = `email-${f.body.attemptId}`;
      await db.batch([
        db
          .prepare(
            "UPDATE pending_password_registration SET status='creating' WHERE id=?",
          )
          .bind(f.body.attemptId),
        db
          .prepare(
            "INSERT INTO pending_password_registration_leases(attempt_id,lease_token,lease_until) VALUES(?,?,?)",
          )
          .bind(f.body.attemptId, "interrupted", Date.now() - 1),
      ]);
      const verification = new URL(
        f.deliver.mock.calls[0][0].text.match(
          /https?:\/\/[^\s]+token=[^\s]+/,
        )![0],
      );
      verification.searchParams.delete("callbackURL");
      expect((await f.handler.fetch(new Request(verification))).ok).toBe(true);
      if (changed)
        await db
          .prepare('UPDATE "user" SET name=? WHERE id=?')
          .bind("Administratively changed", id)
          .run();
      const signedIn = await f.handler.fetch(
        new Request("http://127.0.0.1:8787/api/auth/sign-in/email", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://127.0.0.1:8787",
          },
          body: JSON.stringify({ email: f.email, password: f.body.password }),
        }),
      );

      expect(signedIn.status).toBe(changed ? 403 : 200);
      expect(f.finalize).toHaveBeenCalledTimes(changed ? 0 : 1);
      expect(f.deliver).toHaveBeenCalledTimes(1);
      expect(
        (await f.context.internalAdapter.findUserByEmail(f.email))?.user,
      ).toMatchObject({
        id,
        name: changed ? "Administratively changed" : f.body.name,
        emailVerified: true,
      });
      expect(
        await db
          .prepare(
            "SELECT status FROM pending_password_registration WHERE id=?",
          )
          .bind(f.body.attemptId)
          .first<string>("status"),
      ).toBe(changed ? "creating" : "completed");
    },
  );
  it("keeps existing addresses generic and compensates an owned account after mail failure", async () => {
    const f = await fixture(true);
    expect(
      (
        await f.handler.fetch(
          f.request("/_internal/email-registration/start", f.body),
        )
      ).status,
    ).toBe(503);
    expect(await f.context.internalAdapter.findUserByEmail(f.email)).toBeNull();
    await f.context.adapter.create({
      model: "user",
      data: {
        email: f.email,
        name: "Existing",
        emailVerified: true,
        role: "admin",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    expect(
      (
        await f.handler.fetch(
          f.request("/_internal/email-registration/start", {
            ...f.body,
            attemptId: crypto.randomUUID(),
          }),
        )
      ).status,
    ).toBe(200);
    expect(f.deliver).toHaveBeenCalledTimes(1);
    expect(
      (await f.context.internalAdapter.findUserByEmail(f.email))?.user.role,
    ).toBe("admin");
  });
  it("recovers a historical existing attempt after the observed account is removed", async () => {
    const f = await fixture();
    const existing = await f.context.adapter.create({
      model: "user",
      data: {
        email: f.email,
        name: "Existing",
        emailVerified: true,
        role: "admin",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    expect(
      (
        await f.handler.fetch(
          f.request("/_internal/email-registration/start", f.body),
        )
      ).status,
    ).toBe(200);
    expect(f.deliver).not.toHaveBeenCalled();

    await f.environment.AUTH_DB.prepare('DELETE FROM "user" WHERE id=?')
      .bind(existing.id)
      .run();

    expect(
      (
        await f.handler.fetch(
          f.request("/_internal/email-registration/start", f.body),
        )
      ).status,
    ).toBe(200);
    expect(f.deliver).toHaveBeenCalledTimes(1);
    expect(
      (await f.context.internalAdapter.findUserByEmail(f.email))?.user.id,
    ).toBe(`email-${f.body.attemptId}`);
  });
  it("finalizes only after verification and rechecks registration policy before issuing a session", async () => {
    const f = await fixture();
    await f.handler.fetch(
      f.request("/_internal/email-registration/start", f.body),
    );
    const login = () =>
      f.handler.fetch(
        new Request("http://127.0.0.1:8787/api/auth/sign-in/email", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://127.0.0.1:8787",
          },
          body: JSON.stringify({ email: f.email, password: f.body.password }),
        }),
      );
    expect((await login()).status).toBe(403);
    expect(f.finalize).not.toHaveBeenCalled();
    const found = await f.context.internalAdapter.findUserByEmail(f.email);
    const message = f.deliver.mock.calls[0][0].text;
    const verificationUrl = new URL(
      message.match(/https?:\/\/[^\s]+token=[^\s]+/)![0],
    );
    verificationUrl.searchParams.delete("callbackURL");
    const verified = await f.handler.fetch(new Request(verificationUrl));
    expect(verified.ok).toBe(true);
    expect(verified.headers.get("set-cookie")).toBeNull();
    const response = await login();
    expect(response.status).toBe(200);
    expect(f.finalize).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(
        (f.finalize.mock.calls[0] as unknown as [Request])[0].body
          ? await (f.finalize.mock.calls[0] as unknown as [Request])[0].text()
          : "{}",
      ),
    ).toMatchObject({ tenantId: f.tenantId, subject: found!.user.id });
  });
  it("leaves no session on quota failure or changed registration policy", async () => {
    const f = await fixture(false, true);
    await f.handler.fetch(
      f.request("/_internal/email-registration/start", f.body),
    );
    const found = await f.context.internalAdapter.findUserByEmail(f.email);
    await f.context.adapter.update({
      model: "user",
      where: [{ field: "id", value: found!.user.id }],
      update: { emailVerified: true },
    });
    const response = await f.handler.fetch(
      new Request("http://127.0.0.1:8787/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://127.0.0.1:8787",
        },
        body: JSON.stringify({ email: f.email, password: f.body.password }),
      }),
    );
    expect(response.ok).toBe(false);
    expect(
      await f.context.internalAdapter.listSessions(found!.user.id),
    ).toEqual([]);
  });
});

it("exposes registration only for a ready trusted tenant login", async () => {
  const f = await fixture();
  const headers = {
    "x-savia-bridge-key": "email-test",
    "x-savia-tenant-email-id": String(f.tenantId),
    "x-savia-registration-ready": "true",
  };
  const path = "https://team.savia.hefesoft.com/api/auth/login";
  expect(
    await (await f.handler.fetch(new Request(path, { headers }))).text(),
  ).toContain('href="/register"');
  expect(
    await (
      await f.handler.fetch(
        new Request(path, {
          headers: { ...headers, "x-savia-bridge-key": "wrong" },
        }),
      )
    ).text(),
  ).not.toContain('href="/register"');
  expect(
    await (
      await f.handler.fetch(
        new Request("http://127.0.0.1:8787/api/auth/login", { headers }),
      )
    ).text(),
  ).not.toContain('href="/register"');
});

it.each([
  { status: "sent", changed: false, allowed: true },
  { status: "creating", changed: false, allowed: true },
  { status: "failed", changed: false, allowed: true },
  { status: "creating", changed: true, allowed: false },
])(
  "retains verified attempts for late password sign-in after cleanup (status=$status, changed=$changed)",
  async ({ status, changed, allowed }) => {
    const f = await fixture();
    const started = await f.handler.fetch(
      f.request("/_internal/email-registration/start", f.body),
    );
    expect(started.status).toBe(200);
    const userId = `email-${f.body.attemptId}`;
    const name = changed ? "Administratively changed" : f.body.name;
    await f.context.adapter.update({
      model: "user",
      where: [{ field: "id", value: userId }],
      update: { emailVerified: true, name },
    });
    await f.environment.AUTH_DB.prepare(
      "UPDATE pending_password_registration SET status=?,expires_at=? WHERE id=?",
    )
      .bind(status, Date.now() - 1, f.body.attemptId)
      .run();
    const { cleanupPasswordRegistrations } =
      await import("../src/email-registration");
    await cleanupPasswordRegistrations(f.environment);
    await cleanupPasswordRegistrations(f.environment);

    const login = await f.handler.fetch(
      new Request("http://127.0.0.1:8787/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://127.0.0.1:8787",
        },
        body: JSON.stringify({ email: f.email, password: f.body.password }),
      }),
    );
    expect(login.status).toBe(allowed ? 200 : 403);
    expect(f.finalize).toHaveBeenCalledTimes(allowed ? 1 : 0);
    expect(f.deliver).toHaveBeenCalledTimes(1);
    expect(
      (await f.context.internalAdapter.findUserByEmail(f.email))?.user,
    ).toMatchObject({ id: userId, name, emailVerified: true });
  },
);

it("bounds native verification resends by server-owned tenant and address", async () => {
  const f = await fixture();
  await f.handler.fetch(
    f.request("/_internal/email-registration/start", f.body),
  );
  const completions: Promise<unknown>[] = [];
  const execution = {
    waitUntil: (promise: Promise<unknown>) => completions.push(promise),
  } as unknown as ExecutionContext;
  for (let i = 0; i < 5; i++) {
    const sent = await f.handler.fetch(
      new Request("http://127.0.0.1:8787/api/auth/send-verification-email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://127.0.0.1:8787",
        },
        body: JSON.stringify({ email: f.email }),
      }),
      execution,
    );
    expect(sent.status).toBe(200);
    await Promise.all(completions);
  }
  expect(f.deliver).toHaveBeenCalledTimes(5);
});
