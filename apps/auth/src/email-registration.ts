import { APIError } from "better-auth/api";
import type { BetterAuthOptions } from "better-auth";
import type { AuthWorkerEnvironment, createBetterAuth } from "./index";
import { readTenantRegistrationSettings } from "./tenant-registration-settings";
import {
  accountEmailAvailable,
  type AccountEmailDependencies,
} from "./account-email";
import { authNoticeBridgeAuthorized } from "./notification-events";
import { assertPasswordAllowed, type TenantSSOAdapter } from "./tenant-sso";
import { assertTenantAuthenticationActive } from "./tenant-auth-state";
import {
  isAllowedPublicOrigin,
  normalizeCanonicalHost,
} from "@savia/tenant-host/tenant-host";
import { limitVerificationMail } from "./pending-email-verification";

const schema = `CREATE TABLE IF NOT EXISTS pending_password_registration (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, tenant_id BIGINT NOT NULL,
 email TEXT NOT NULL, name TEXT NOT NULL, revision TEXT NOT NULL,
 fingerprint TEXT NOT NULL, status TEXT NOT NULL, expires_at BIGINT NOT NULL)`.replace(
  /\n/g,
  " ",
);
const registrationLifetimeMs = 24 * 60 * 60 * 1000;
const registrationLeaseMs = 90_000;
const leaseSchema = `CREATE TABLE IF NOT EXISTS pending_password_registration_leases (
 attempt_id TEXT PRIMARY KEY REFERENCES pending_password_registration(id) ON DELETE CASCADE,
 lease_token TEXT NOT NULL, lease_until BIGINT NOT NULL)`;
const activeLease = `EXISTS (SELECT 1 FROM pending_password_registration_leases
 WHERE attempt_id=? AND lease_token=? AND lease_until>?)`;

export async function initializeEmailRegistrationSchema(
  environment: AuthWorkerEnvironment,
): Promise<void> {
  const db = environment.AUTH_DB;
  await db.batch([db.prepare(schema), db.prepare(leaseSchema)]);
}
async function ensureEmailRegistrationSchema(
  environment: AuthWorkerEnvironment,
): Promise<void> {
  if (!environment.SAVIA_AUTH_DEPLOYMENT_REVISION)
    await initializeEmailRegistrationSchema(environment);
}
type Pending = {
  id: string;
  user_id: string;
  tenant_id: number;
  email: string;
  name: string;
  revision: string;
  fingerprint: string;
  status: string;
  expires_at: number;
};
type LocalUser = {
  id: string;
  email: string;
  name: string;
  role?: string | null;
  banned?: boolean | null;
  emailVerified: boolean;
  emailTenantId?: number | null;
};
type RegistrationLease = { attemptId: string; token: string };
type RegistrationStatus = "sent" | "failed";

function isInterruptedRegistration(status: string): boolean {
  return (
    status === "creating" ||
    status === "failed" ||
    status === "verified_interrupted"
  );
}

function isVerifiedRegistrationUser(
  user: LocalUser | null | undefined,
  pending: Pending,
): user is LocalUser {
  return (
    !!user &&
    user.emailVerified &&
    user.email === pending.email &&
    user.emailTenantId === pending.tenant_id &&
    user.role === "user" &&
    !user.banned
  );
}

type Auth = ReturnType<typeof createBetterAuth>;
const response = (status = 200) =>
  Response.json(
    { status: status === 200 },
    { status, headers: { "cache-control": "no-store" } },
  );
export async function registrationPasswordAllowed(
  adapter: TenantSSOAdapter,
  tenantId: number,
) {
  try {
    await Promise.all([
      assertTenantAuthenticationActive(adapter, tenantId),
      assertPasswordAllowed(adapter, {
        email: "",
        role: "user",
        emailTenantId: tenantId,
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}
async function policy(
  environment: AuthWorkerEnvironment,
  adapter: TenantSSOAdapter,
  tenantId: number,
  revision: string,
) {
  const settings = await readTenantRegistrationSettings(environment, tenantId);
  if (
    !settings.allowEmailRegistration ||
    settings.revision !== revision ||
    !(await registrationPasswordAllowed(adapter, tenantId))
  )
    throw new APIError("FORBIDDEN", {
      message: "Registration is unavailable for this tenant",
    });
}
async function fingerprint(secret: string, input: unknown) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(JSON.stringify(input)),
    ),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function claimRegistration(
  db: D1Database,
  pending: Pending,
  newAttempt: boolean,
): Promise<RegistrationLease | undefined> {
  const now = Date.now();
  const token = crypto.randomUUID();
  const [claimed, started] = await db.batch<{ lease_token: string }>([
    db
      .prepare(
        `INSERT INTO pending_password_registration_leases(attempt_id,lease_token,lease_until)
         SELECT p.id,?,? FROM pending_password_registration p
         WHERE p.id=? AND p.status=? AND p.status IN ('creating','failed','existing') AND p.expires_at>?
           AND (?=1 OR p.status IN ('failed','existing') OR p.expires_at<=?
             OR EXISTS (SELECT 1 FROM pending_password_registration_leases l WHERE l.attempt_id=p.id))
         ON CONFLICT(attempt_id) DO UPDATE
         SET (lease_token,lease_until) = (excluded.lease_token,excluded.lease_until)
         WHERE pending_password_registration_leases.lease_until<=?
         RETURNING lease_token`,
      )
      .bind(
        token,
        now + registrationLeaseMs,
        pending.id,
        pending.status,
        now,
        newAttempt ? 1 : 0,
        now + registrationLifetimeMs - registrationLeaseMs,
        now,
      ),
    // Older workers still claim failed attempts directly from this status.
    db
      .prepare(
        `UPDATE pending_password_registration SET status='creating'
         WHERE id=? AND status=? AND ${activeLease}`,
      )
      .bind(pending.id, pending.status, pending.id, token, now),
  ]);
  if (claimed.results[0]?.lease_token === token && started.meta.changes === 1)
    return { attemptId: pending.id, token };
}

async function finishExistingRegistration(
  db: D1Database,
  lease: RegistrationLease,
  observedUser: LocalUser,
): Promise<boolean> {
  const now = Date.now();
  const result = await db
    .prepare(
      `UPDATE pending_password_registration SET status='existing'
       WHERE id=? AND status IN ('creating','failed') AND ${activeLease}
         AND EXISTS (SELECT 1 FROM "user" u WHERE u.id=? AND u.email=?)
         AND NOT EXISTS (
           SELECT 1 FROM pending_password_registration owner
           JOIN "user" u ON u.id=owner.user_id
           WHERE owner.id<>? AND owner.status IN ('creating','failed')
             AND u.id=? AND u.email=owner.email AND u.name=owner.name
             AND u."emailTenantId"=owner.tenant_id AND u."emailVerified"=FALSE
             AND u.role='user' AND (u.banned IS NULL OR u.banned=FALSE)
             AND NOT EXISTS (SELECT 1 FROM "session" s WHERE s."userId"=u.id)
         )`,
    )
    .bind(
      lease.attemptId,
      lease.attemptId,
      lease.token,
      now,
      observedUser.id,
      observedUser.email,
      lease.attemptId,
      observedUser.id,
    )
    .run();
  return result.meta.changes === 1;
}

async function renewRegistrationLease(
  db: D1Database,
  lease: RegistrationLease,
): Promise<void> {
  const now = Date.now();
  const result = await db
    .prepare(
      "UPDATE pending_password_registration_leases SET lease_until=? WHERE attempt_id=? AND lease_token=? AND lease_until>?",
    )
    .bind(now + registrationLeaseMs, lease.attemptId, lease.token, now)
    .run();
  if (result.meta.changes !== 1) throw new Error("Registration lease expired.");
}

async function finishRegistration(
  db: D1Database,
  lease: RegistrationLease,
  status: RegistrationStatus,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE pending_password_registration SET status=?
       WHERE id=? AND status IN ('creating','failed') AND ${activeLease}`,
    )
    .bind(status, lease.attemptId, lease.attemptId, lease.token, Date.now())
    .run();
  return result.meta.changes === 1;
}

async function removeOwnedUnverified(
  env: AuthWorkerEnvironment,
  pending: Pending,
  lease?: RegistrationLease,
) {
  const leaseCondition = lease ? ` AND ${activeLease}` : "";
  // The predicate is evaluated atomically. Verification or administrative edits preserve the account.
  const deleted = await env.AUTH_DB.prepare(
    `DELETE FROM "user" WHERE id=? AND email=? AND name=? AND "emailTenantId"=? AND "emailVerified"=FALSE AND role='user' AND (banned IS NULL OR banned=FALSE) AND NOT EXISTS(SELECT 1 FROM "session" WHERE "userId"=?)${leaseCondition} RETURNING id`,
  )
    .bind(
      pending.user_id,
      pending.email,
      pending.name,
      pending.tenant_id,
      pending.user_id,
      ...(lease ? [lease.attemptId, lease.token, Date.now()] : []),
    )
    .first<{ id: string }>();
  if (deleted)
    await env.AUTH_DB.prepare(
      `DELETE FROM "account" WHERE "userId"=?${leaseCondition}`,
    )
      .bind(
        pending.user_id,
        ...(lease ? [lease.attemptId, lease.token, Date.now()] : []),
      )
      .run();
}
export async function cleanupPasswordRegistrations(env: AuthWorkerEnvironment) {
  await ensureEmailRegistrationSchema(env);
  const now = Date.now();
  const rows = await env.AUTH_DB.prepare(
    `SELECT p.* FROM pending_password_registration p
     WHERE p.expires_at<? AND p.status NOT IN ('expired','verified_pending','verified_interrupted')
       AND NOT EXISTS (SELECT 1 FROM pending_password_registration_leases l WHERE l.attempt_id=p.id AND l.lease_until>?)
     LIMIT 25`,
  )
    .bind(now, now)
    .all<Pending>();
  for (const row of rows.results ?? []) {
    if (row.status !== "completed" && row.status !== "existing")
      await removeOwnedUnverified(env, row);
    // Preserve the guard for verified or administratively changed pending users: expiration cannot grant access.
    const user = await env.AUTH_DB.prepare('SELECT * FROM "user" WHERE id=?')
      .bind(row.user_id)
      .first<LocalUser>();
    if (!user || ["completed", "existing"].includes(row.status)) {
      await env.AUTH_DB.prepare(
        "DELETE FROM pending_password_registration WHERE id=? AND status=? AND expires_at<?",
      )
        .bind(row.id, row.status, now)
        .run();
      continue;
    }
    let status = "expired";
    if (isVerifiedRegistrationUser(user, row)) {
      if (row.status === "sent") status = "verified_pending";
      else if (isInterruptedRegistration(row.status) && user.name === row.name)
        status = "verified_interrupted";
    }
    await env.AUTH_DB.prepare(
      "UPDATE pending_password_registration SET status=? WHERE id=? AND status=? AND expires_at<?",
    )
      .bind(status, row.id, row.status, now)
      .run();
  }
}
export async function emailRegistrationResponse(
  request: Request,
  env: AuthWorkerEnvironment,
  deps: AccountEmailDependencies,
  auth: Auth,
): Promise<Response | null> {
  if (new URL(request.url).pathname !== "/_internal/email-registration/start")
    return null;
  if (!authNoticeBridgeAuthorized(env.SAVIA_INTERNAL_BRIDGE_KEY, request))
    return response(403);
  if (request.method !== "POST") return response(405);
  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (
    !body ||
    Object.keys(body).some(
      (k) =>
        ![
          "attemptId",
          "tenantId",
          "name",
          "email",
          "password",
          "revision",
          "origin",
        ].includes(k),
    ) ||
    typeof body.attemptId !== "string" ||
    !/^[a-f0-9-]{36}$/i.test(body.attemptId) ||
    !Number.isSafeInteger(body.tenantId) ||
    Number(body.tenantId) <= 0 ||
    typeof body.name !== "string" ||
    !body.name.trim() ||
    body.name.length > 100 ||
    typeof body.email !== "string" ||
    body.email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email) ||
    typeof body.password !== "string" ||
    body.password.length < 12 ||
    body.password.length > 128 ||
    typeof body.revision !== "string" ||
    typeof body.origin !== "string"
  )
    return response(400);
  const input = {
    attemptId: body.attemptId,
    tenantId: body.tenantId as number,
    name: body.name.trim(),
    email: body.email.trim().toLowerCase(),
    password: body.password,
    revision: body.revision,
    origin: body.origin,
  };
  const canonical = normalizeCanonicalHost(
    new URL(env.SAVIA_API_RESOURCE ?? env.BETTER_AUTH_URL).hostname,
  );
  // API supplies the authoritative hostname; this second guard rejects arbitrary callback origins.
  if (!isAllowedPublicOrigin(input.origin, canonical)) return response(400);
  const context = await auth.$context;
  const db = env.AUTH_DB;
  let lease: RegistrationLease | undefined;
  let owned: Pending | undefined;
  let mailAccepted = false;
  try {
    await policy(env, context.adapter, input.tenantId, input.revision);
    if (!(await accountEmailAvailable(env, deps, input.tenantId)))
      return response(503);
    await cleanupPasswordRegistrations(env);
    const digest = await fingerprint(env.BETTER_AUTH_SECRET, input);
    let pending = await db
      .prepare("SELECT * FROM pending_password_registration WHERE id=?")
      .bind(input.attemptId)
      .first<Pending>();
    if (pending && pending.fingerprint !== digest) return response(409);
    if (
      pending &&
      ["sent", "verified_pending", "completed"].includes(pending.status)
    )
      return response();
    if (pending?.status === "existing" && pending.expires_at <= Date.now())
      return response();
    if (pending && pending.expires_at <= Date.now()) return response(403);
    const newAttempt = !pending;
    const userId = `email-${input.attemptId}`;
    if (!pending) {
      pending = await db
        .prepare(
          "INSERT INTO pending_password_registration(id,user_id,tenant_id,email,name,revision,fingerprint,status,expires_at) VALUES(?,?,?,?,?,?,?,'creating',?) ON CONFLICT(id) DO NOTHING RETURNING *",
        )
        .bind(
          input.attemptId,
          userId,
          input.tenantId,
          input.email,
          input.name,
          input.revision,
          digest,
          Date.now() + registrationLifetimeMs,
        )
        .first<Pending>();
      if (!pending) return response(503);
    }
    // Give a recent attempt from an older deployment time to finish before
    // reclaiming it. Current attempts coordinate through their stored lease.
    const acquired = await claimRegistration(db, pending, newAttempt);
    if (!acquired) return response(503);
    lease = acquired;
    const finishSent = async () =>
      response((await finishRegistration(db, acquired, "sent")) ? 200 : 503);
    const existing = await context.internalAdapter.findUserByEmail(
      input.email,
      {
        includeAccounts: true,
      },
    );
    const user: LocalUser | undefined = existing?.user;
    if (user && user.id !== pending.user_id) {
      if (await finishExistingRegistration(db, acquired, user))
        return response();
      await finishRegistration(db, acquired, "failed");
      return response(503);
    }
    const [credential, ...otherAccounts] = existing?.accounts ?? [];
    if (
      user &&
      (user.email !== pending.email ||
        user.name !== pending.name ||
        user.emailTenantId !== pending.tenant_id ||
        user.role !== "user" ||
        user.banned ||
        (await context.internalAdapter.listSessions(userId)).length > 0 ||
        otherAccounts.length > 0 ||
        (credential &&
          (credential.providerId !== "credential" ||
            credential.accountId !== userId ||
            !credential.password ||
            !(await context.password.verify({
              hash: credential.password,
              password: input.password,
            })))))
    )
      return response(503);
    if (user?.emailVerified) {
      return credential ? await finishSent() : response(503);
    }
    await limitVerificationMail(env, {
      tenantId: input.tenantId,
      email: input.email,
    });
    if (!user) {
      await renewRegistrationLease(db, acquired);
      owned = pending;
      await context.adapter.create<Record<string, unknown>, LocalUser>({
        model: "user",
        forceAllowId: true,
        data: {
          id: userId,
          email: input.email,
          name: input.name,
          emailVerified: false,
          role: "user",
          banned: false,
          emailTenantId: input.tenantId,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    }
    if (!credential) {
      const password = await context.password.hash(input.password);
      await renewRegistrationLease(db, acquired);
      await context.adapter.create({
        model: "account",
        forceAllowId: true,
        data: {
          id: `credential-${userId}`,
          accountId: userId,
          userId,
          providerId: "credential",
          password,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    }
    await renewRegistrationLease(db, acquired);
    await auth.api.sendVerificationEmail({
      body: {
        email: input.email,
        callbackURL: new URL("/api/auth/email-verified", input.origin).href,
      },
    });
    mailAccepted = true;
    return await finishSent();
  } catch {
    if (lease) {
      try {
        if (owned && !mailAccepted)
          await removeOwnedUnverified(env, owned, lease);
      } finally {
        await finishRegistration(db, lease, "failed");
      }
    }
    return response(503);
  } finally {
    if (lease)
      await db
        .prepare(
          "DELETE FROM pending_password_registration_leases WHERE attempt_id=? AND lease_token=?",
        )
        .bind(lease.attemptId, lease.token)
        .run()
        .catch(() => undefined);
  }
}
export function emailRegistrationHooks(
  environment: AuthWorkerEnvironment,
): NonNullable<BetterAuthOptions["databaseHooks"]> {
  return {
    session: {
      create: {
        before: async (session, ctx) => {
          await ensureEmailRegistrationSchema(environment);
          const pending = await environment.AUTH_DB.prepare(
            "SELECT * FROM pending_password_registration WHERE user_id=? AND status NOT IN ('completed','existing')",
          )
            .bind(session.userId)
            .first<Pending>();
          if (!pending) return;
          const interrupted =
            ctx?.path === "/sign-in/email" &&
            isInterruptedRegistration(pending.status);
          if (
            !ctx ||
            (!interrupted &&
              !["sent", "verified_pending"].includes(pending.status))
          )
            throw new APIError("FORBIDDEN", {
              message: "Complete registration before signing in",
            });
          const user = await ctx.context.adapter.findOne<LocalUser>({
            model: "user",
            where: [{ field: "id", value: session.userId }],
          });
          if (
            !isVerifiedRegistrationUser(user, pending) ||
            (interrupted && user.name !== pending.name)
          )
            throw new APIError("FORBIDDEN", {
              message: "Registration identity changed",
            });
          await policy(
            environment,
            ctx.context.adapter,
            pending.tenant_id,
            pending.revision,
          );
          if (interrupted) {
            const recovered = await environment.AUTH_DB.prepare(
              `UPDATE pending_password_registration AS p SET status='sent'
               WHERE p.id=? AND p.status=?
                 AND NOT EXISTS (SELECT 1 FROM pending_password_registration_leases l WHERE l.attempt_id=p.id AND l.lease_until>?)
                 AND EXISTS (SELECT 1 FROM "user" u WHERE u.id=p.user_id AND u.email=p.email AND u.name=p.name
                   AND u."emailTenantId"=p.tenant_id AND u."emailVerified"=TRUE AND u.role='user' AND (u.banned IS NULL OR u.banned=FALSE))`,
            )
              .bind(pending.id, pending.status, Date.now())
              .run();
            if (recovered.meta.changes !== 1)
              throw new APIError("FORBIDDEN", {
                message: "Complete registration before signing in",
              });
          }
          if (
            !environment.SAVIA_IDENTITY ||
            !environment.SAVIA_INTERNAL_BRIDGE_KEY
          )
            throw new APIError("SERVICE_UNAVAILABLE", {
              message: "Registration service unavailable",
            });
          let result: Response;
          try {
            result = await environment.SAVIA_IDENTITY.fetch(
              new Request(
                "https://savia-api.internal/_internal/email-registration",
                {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-savia-bridge-key": environment.SAVIA_INTERNAL_BRIDGE_KEY,
                  },
                  body: JSON.stringify({
                    attemptId: pending.id,
                    tenantId: pending.tenant_id,
                    subject: pending.user_id,
                    email: pending.email,
                    displayName: user.name,
                    revision: pending.revision,
                  }),
                },
              ),
            );
          } catch {
            throw new APIError("SERVICE_UNAVAILABLE", {
              message: "Registration service unavailable",
            });
          }
          if (!result.ok)
            throw new APIError("FORBIDDEN", {
              message:
                "Registration cannot be completed. Contact your administrator.",
            });
          await environment.AUTH_DB.prepare(
            "UPDATE pending_password_registration SET status='completed' WHERE id=? AND status IN ('sent','verified_pending')",
          )
            .bind(pending.id)
            .run();
        },
      },
    },
  };
}
