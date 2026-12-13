import { registerPublicTenantRegistrationRoutes } from "../../api/src/tenant-registration/public-routes";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { createAuthHandler } from "../../auth/src/index";
import { cleanupPasswordRegistrations } from "../../auth/src/email-registration";
import { openPostgresDatabase } from "../src/postgres/database";
import { migratePostgres } from "../src/postgres/migrations";
import { postgresTestUrl, withPostgresFixture } from "./postgres-fixture";
import { createApiShell } from "../../api/src/api-shell";
import { registerEmailRegistrationRoutes } from "../../api/src/tenant-registration/provisioning";
import type { SMTPEmail } from "../../auth/src/smtp";

it.skipIf(!postgresTestUrl)(
  "recovers a native PostgreSQL signup and completes verified Viewer registration",
  async () => {
    await withPostgresFixture(async (core, url) => {
      await migratePostgres({
        connectionString: url,
        schema: "savia_core",
        directory: resolve("../../packages/db/postgres"),
        seed: true,
      });
      const db = openPostgresDatabase({
        connectionString: url,
        schema: "savia_auth",
        maxConnections: 3,
      });
      try {
        const origin = "https://savia-native.test";
        const tenantId = 381000;
        await core
          .prepare(
            "INSERT INTO tenants(id,id_slug,name,kind,is_active,created_at,updated_at) VALUES(?,?,?,'commercial',1,?,?)",
          )
          .bind(tenantId, "native", "Native tenant", "now", "now")
          .run();
        let api: ReturnType<typeof createApiShell>;
        let mail: SMTPEmail | undefined;
        let beforeNextDelivery: (() => Promise<void>) | undefined;
        const authEnvironment = {
          AUTH_DB: db,
          BETTER_AUTH_BOOTSTRAP_EMAIL: "bootstrap-native@example.test",
          BETTER_AUTH_BOOTSTRAP_PASSWORD: "Native-bootstrap-password-1234",
          BETTER_AUTH_URL: origin,
          BETTER_AUTH_SECRET: "native-registration-test-secret",
          SAVIA_API_RESOURCE: origin,
          SAVIA_INTERNAL_BRIDGE_KEY: "native-registration",
          SAVIA_IDENTITY: {
            fetch: async (request: Request) => api.fetch(request),
          },
        };
        const auth = createAuthHandler(authEnvironment, {
          database: db.pool,
          sendTransactionalEmail: async (email) => {
            const beforeDelivery = beforeNextDelivery;
            beforeNextDelivery = undefined;
            await beforeDelivery?.();
            mail = email;
          },
        });
        api = createApiShell(core, undefined, auth);
        registerEmailRegistrationRoutes(api, core, auth, "native-registration");
        registerPublicTenantRegistrationRoutes(
          api,
          core,
          auth,
          "native-registration",
          {
            publicOrigin: origin,
            captchaProvider: "altcha",
            altchaSecret: "native-altcha-registration-secret-32-bytes",
            rateLimiter: { limit: async () => ({ success: true }) },
            disableCaptcha: true,
          },
        );
        const headers = {
          "content-type": "application/json",
          "x-savia-bridge-key": "native-registration",
        };
        const saved = await auth.fetch(
          new Request(`${origin}/_internal/tenant-registration/${tenantId}`, {
            method: "PUT",
            headers,
            body: JSON.stringify({
              allowEmailRegistration: true,
              captchaMode: "inherit",
              captchaReady: true,
            }),
          }),
        );
        expect(saved.status, await saved.clone().text()).toBe(200);
        const settings = (await saved.json()) as { revision: string };
        const publicConfig = await api.fetch(
          new Request(
            "https://native.savia-native.test/v1/public/registration",
          ),
        );
        expect(publicConfig.status, await publicConfig.clone().text()).toBe(
          200,
        );
        expect(await publicConfig.json()).toMatchObject({
          tenantId,
          captchaProvider: "altcha",
        });
        const challenge = await api.fetch(
          new Request(
            "https://native.savia-native.test/v1/public/registration/challenge",
          ),
        );
        expect(challenge.status).toBe(200);
        expect(await challenge.json()).toMatchObject({
          parameters: {
            data: { action: "tenant_signup", tenantId: String(tenantId) },
          },
        });
        const email = "new-native@example.test";
        const body = {
          attemptId: crypto.randomUUID(),
          tenantId,
          email,
          name: "Native member",
          password: "Native-password-12345",
          revision: settings.revision,
          origin: "https://native.savia-native.test",
        };
        const start = (attemptId = body.attemptId) =>
          auth.fetch(
            new Request(`${origin}/_internal/email-registration/start`, {
              method: "POST",
              headers,
              body: JSON.stringify({ ...body, attemptId }),
            }),
          );
        let finishFirstDelivery!: () => void;
        const firstDeliveryStarted = new Promise<void>((resolve) => {
          beforeNextDelivery = async () => {
            resolve();
            await new Promise<void>((finish) => {
              finishFirstDelivery = finish;
            });
            throw new Error("Temporary mail delivery failure");
          };
        });
        const firstAttempt = start(crypto.randomUUID());
        await Promise.race([
          firstDeliveryStarted,
          firstAttempt.then(({ status }) => {
            throw new Error(`First signup stopped before delivery (${status})`);
          }),
        ]);
        try {
          expect((await start()).status).toBe(503);
        } finally {
          finishFirstDelivery();
          expect((await firstAttempt).status).toBe(503);
        }
        const started = await start();
        expect(started.status, await started.clone().text()).toBe(200);
        expect(mail).toBeDefined();
        await db.batch([
          db
            .prepare(
              "UPDATE pending_password_registration SET status='creating' WHERE id=?",
            )
            .bind(body.attemptId),
          db
            .prepare(
              "INSERT INTO pending_password_registration_leases(attempt_id,lease_token,lease_until) VALUES(?,?,?)",
            )
            .bind(body.attemptId, "interrupted", Date.now() - 1),
        ]);
        mail = undefined;
        const resumed = await start();
        expect(resumed.status, await resumed.clone().text()).toBe(200);
        expect(mail).toBeDefined();
        expect(
          await db
            .prepare('SELECT count(*) AS count FROM "account" WHERE "userId"=?')
            .bind(`email-${body.attemptId}`)
            .first<number>("count"),
        ).toBe(1);
        // The retry may also be interrupted between mail delivery and its
        // status update. Password sign-in can recover after verification.
        await db
          .prepare(
            "UPDATE pending_password_registration SET status='creating',expires_at=? WHERE id=?",
          )
          .bind(Date.now() - 1, body.attemptId)
          .run();
        const verificationUrl = new URL(
          mail!.text.match(/https?:\/\/[^\s]+token=[^\s]+/)![0],
        );
        verificationUrl.searchParams.delete("callbackURL");
        expect((await auth.fetch(new Request(verificationUrl))).ok).toBe(true);
        await cleanupPasswordRegistrations(authEnvironment);
        const signedIn = await auth.fetch(
          new Request(`${origin}/api/auth/sign-in/email`, {
            method: "POST",
            headers: { "content-type": "application/json", origin },
            body: JSON.stringify({ email, password: body.password }),
          }),
        );
        expect(signedIn.status).toBe(200);
        expect(signedIn.headers.get("set-cookie")).toContain(
          "savia.session_token",
        );
        const sessionCookie = signedIn.headers
          .getSetCookie()
          .find((cookie) => cookie.includes("savia.session_token="));
        if (!sessionCookie) throw new Error("Missing session cookie");
        expect(/;\s*HttpOnly/i.test(sessionCookie)).toBe(true);
        expect(/;\s*Secure/i.test(sessionCookie)).toBe(true);
        expect(/;\s*SameSite=Lax/i.test(sessionCookie)).toBe(true);
        const currentSession = async () => {
          const result = await auth.fetch(
            new Request(origin + "/api/auth/get-session", {
              headers: { cookie: sessionCookie.split(";")[0] },
            }),
          );
          expect(result.status).toBe(200);
          return (await result.json()) as { user: { id: string } } | null;
        };
        const userId = (await currentSession())?.user.id;
        expect(Boolean(userId)).toBe(true);
        const post = (path: string, data: object) =>
          auth.fetch(
            new Request(origin + "/api/auth/" + path, {
              method: "POST",
              headers: { origin, "content-type": "application/json" },
              body: JSON.stringify(data),
            }),
          );
        const beforeRecovery = mail;
        expect((await post("request-password-reset", { email })).status).toBe(
          200,
        );
        await expect
          .poll(() => mail !== beforeRecovery, { timeout: 15000 })
          .toBe(true);
        const link = mail!.text.match(/https?:\/\/[^\s]+/)?.[0];
        if (!link) throw new Error("Missing synthetic recovery link");
        const resetUrl = new URL(link);
        const token =
          resetUrl.searchParams.get("token") ??
          resetUrl.pathname.split("/").filter(Boolean).at(-1);
        const newPassword = crypto.randomUUID() + "Ab3!";
        expect(
          (await post("reset-password", { token, newPassword })).status,
        ).toBe(200);
        expect(
          (
            await post("reset-password", {
              token,
              newPassword: crypto.randomUUID() + "Cd7!",
            })
          ).ok,
        ).toBe(false);
        expect((await currentSession()) === null).toBe(true);
        expect(
          (await post("sign-in/email", { email, password: body.password })).ok,
        ).toBe(false);
        const recovered = await post("sign-in/email", {
          email,
          password: newPassword,
        });
        expect(recovered.status).toBe(200);
        expect(
          ((await recovered.json()) as { user: { id: string } }).user.id ===
            userId,
        ).toBe(true);
        const membership = await core
          .prepare(
            "SELECT role,is_active FROM identity_tenant_membership WHERE tenant_id=?",
          )
          .bind(tenantId)
          .first<{ role: string; is_active: number }>();
        expect(membership).toMatchObject({ role: "viewer", is_active: 1 });
      } finally {
        await db.close();
      }
    });
  },
  120_000,
);
