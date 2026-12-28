import { findPrincipal, loadActor } from "./identity-repository";
import type { ActorImpersonation, AppActor } from "./types";

export const IMPERSONATION_COOKIE_NAME = "savia.impersonation";
export const IMPERSONATION_TTL_SECONDS = 30 * 60;
// Keep the browser cookie past the server TTL so expired sessions return
// 401 IMPERSONATION_EXPIRED instead of silently falling back to admin.
export const IMPERSONATION_COOKIE_MAX_AGE_SECONDS = 24 * 60 * 60;

type ImpersonationRow = {
  id: string;
  token_hash: string;
  actor_principal_id: string;
  target_principal_id: string;
  tenant_id: number;
  reason: string | null;
  created_at: string;
  expires_at: string;
  ended_at: string | null;
};

export class ImpersonationError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function generateToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function impersonationTokenFromRequest(
  request: Request,
): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  const prefix = `${IMPERSONATION_COOKIE_NAME}=`;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) continue;
    const raw = trimmed.slice(prefix.length);
    if (!raw) return undefined;
    try {
      const value = decodeURIComponent(raw);
      return value.length >= 32 ? value : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function impersonationCookie(
  token: string,
  requestUrl: string,
  cookieDomain?: string,
): string {
  const attributes = [
    `${IMPERSONATION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "HttpOnly",
    `Max-Age=${IMPERSONATION_COOKIE_MAX_AGE_SECONDS}`,
    "Path=/",
    "SameSite=Lax",
  ];
  if (cookieDomain) attributes.push(`Domain=${cookieDomain}`);
  if (new URL(requestUrl).protocol === "https:") attributes.push("Secure");
  return attributes.join("; ");
}

function clearImpersonationCookie(
  requestUrl: string,
  cookieDomain?: string,
): string {
  const attributes = [
    `${IMPERSONATION_COOKIE_NAME}=`,
    "HttpOnly",
    "Max-Age=0",
    "Path=/",
    "SameSite=Lax",
  ];
  if (cookieDomain) attributes.push(`Domain=${cookieDomain}`);
  if (new URL(requestUrl).protocol === "https:") attributes.push("Secure");
  return attributes.join("; ");
}

export function clearImpersonationCookies(
  requestUrl: string,
  cookieDomain?: string,
): string[] {
  const cookies = [clearImpersonationCookie(requestUrl)];
  if (cookieDomain)
    cookies.push(clearImpersonationCookie(requestUrl, cookieDomain));
  return cookies;
}

function isTenantAdminRole(role: string): boolean {
  return role === "tenant_admin" || role === "agency_admin";
}

function isAllowedTargetTenantRole(role: string): boolean {
  return role === "operator" || role === "viewer";
}

export function canImpersonateTarget(
  realActor: AppActor,
  targetActor: AppActor,
  tenantId: number,
): boolean {
  if (!Number.isSafeInteger(tenantId) || tenantId < 1) return false;
  if (realActor.impersonation) return false;
  if (
    realActor.credential?.kind === "personal-api-key" ||
    realActor.credential?.kind === "companion-runner"
  ) {
    return false;
  }
  if (realActor.principal.id === targetActor.principal.id) return false;

  const isPlatformAdmin = realActor.globalRoles.includes("platform_admin");
  const isTenantAdmin = realActor.memberships.some(
    (entry) =>
      entry.isActive &&
      (entry.tenantId ?? entry.agencyId) === tenantId &&
      isTenantAdminRole(entry.role),
  );
  if (!isPlatformAdmin && !isTenantAdmin) return false;

  if (
    !targetActor.principal.isActive ||
    targetActor.principal.deletionStartedAt
  )
    return false;
  if (targetActor.globalRoles.includes("platform_admin")) return false;

  const targetMembership = targetActor.memberships.find(
    (entry) =>
      entry.isActive && (entry.tenantId ?? entry.agencyId) === tenantId,
  );
  if (!targetMembership) return false;

  if (!isPlatformAdmin && !isAllowedTargetTenantRole(targetMembership.role))
    return false;

  return true;
}

function buildImpersonatedActor(
  realActor: AppActor,
  targetActor: AppActor,
  session: { id: string; tenantId: number; expiresAt: string },
): AppActor {
  const impersonation: ActorImpersonation = {
    sessionId: session.id,
    tenantId: session.tenantId,
    expiresAt: session.expiresAt,
    actor: {
      id: realActor.principal.id,
      email: realActor.principal.email,
      displayName: realActor.principal.displayName,
    },
  };
  return {
    credential: realActor.credential,
    principal: targetActor.principal,
    globalRoles: [],
    workspaceTenantId: session.tenantId,
    memberships: targetActor.memberships.filter(
      (entry) =>
        entry.isActive &&
        (entry.tenantId ?? entry.agencyId) === session.tenantId,
    ),
    impersonation,
  };
}

export async function startImpersonation(
  d1: D1Database,
  realActor: AppActor,
  input: { targetPrincipalId: string; tenantId: number; reason?: string },
): Promise<{
  token: string;
  sessionId: string;
  expiresAt: string;
  actor: AppActor;
}> {
  if (realActor.impersonation) {
    throw new ImpersonationError(
      403,
      "AUTHORIZATION_FORBIDDEN",
      "Cannot start impersonation while impersonating another user.",
    );
  }
  if (
    realActor.credential?.kind === "personal-api-key" ||
    realActor.credential?.kind === "companion-runner"
  ) {
    throw new ImpersonationError(
      403,
      "AUTHORIZATION_FORBIDDEN",
      "This credential cannot start an impersonation session.",
    );
  }

  const targetPrincipal = await findPrincipal(d1, input.targetPrincipalId);
  if (!targetPrincipal) {
    throw new ImpersonationError(
      404,
      "NOT_FOUND",
      "Identity principal not found.",
    );
  }
  const targetActor = await loadActor(d1, targetPrincipal);
  if (!canImpersonateTarget(realActor, targetActor, input.tenantId)) {
    throw new ImpersonationError(
      403,
      "AUTHORIZATION_FORBIDDEN",
      "You are not allowed to impersonate this user in the selected workspace.",
    );
  }

  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + IMPERSONATION_TTL_SECONDS * 1000,
  ).toISOString();
  const sessionId = crypto.randomUUID();
  const token = generateToken();
  const tokenHash = await hashToken(token);
  const reason = input.reason?.trim()
    ? input.reason.trim().slice(0, 500)
    : null;

  await d1.batch([
    d1
      .prepare(
        "UPDATE identity_impersonation_sessions SET ended_at=? WHERE actor_principal_id=? AND ended_at IS NULL",
      )
      .bind(createdAt, realActor.principal.id),
    d1
      .prepare(
        `INSERT INTO identity_impersonation_sessions
          (id, token_hash, actor_principal_id, target_principal_id, tenant_id, reason, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        sessionId,
        tokenHash,
        realActor.principal.id,
        targetPrincipal.id,
        input.tenantId,
        reason,
        createdAt,
        expiresAt,
      ),
    d1
      .prepare(
        `INSERT INTO access_audit(id, scope, actor_id, action, target_id, before_state, after_state, created_at)
         VALUES (?, ?, ?, 'impersonation.started', ?, NULL, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        `tenant:${input.tenantId}`,
        realActor.principal.id,
        targetPrincipal.id,
        JSON.stringify({
          sessionId,
          tenantId: input.tenantId,
          targetEmail: targetPrincipal.email,
          expiresAt,
          reason,
        }),
        createdAt,
      ),
  ]);

  return {
    token,
    sessionId,
    expiresAt,
    actor: buildImpersonatedActor(realActor, targetActor, {
      id: sessionId,
      tenantId: input.tenantId,
      expiresAt,
    }),
  };
}

export async function resolveImpersonatedActor(
  d1: D1Database,
  request: Request,
  realActor: AppActor,
): Promise<{ actor: AppActor; expired: boolean }> {
  if (
    !realActor ||
    realActor.credential?.kind === "personal-api-key" ||
    realActor.credential?.kind === "companion-runner"
  ) {
    return { actor: realActor, expired: false };
  }
  const token = impersonationTokenFromRequest(request);
  if (!token) return { actor: realActor, expired: false };

  const tokenHash = await hashToken(token);
  const session = await d1
    .prepare(
      `SELECT id, token_hash, actor_principal_id, target_principal_id, tenant_id, reason, created_at, expires_at, ended_at
       FROM identity_impersonation_sessions
       WHERE token_hash=? AND actor_principal_id=?
       LIMIT 1`,
    )
    .bind(tokenHash, realActor.principal.id)
    .first<ImpersonationRow>();

  if (!session || session.ended_at !== null) {
    return { actor: realActor, expired: true };
  }

  const now = new Date();
  const expiredAt = Date.parse(session.expires_at);
  const targetPrincipal = await findPrincipal(d1, session.target_principal_id);
  const targetActor = targetPrincipal
    ? await loadActor(d1, targetPrincipal)
    : null;

  if (
    !Number.isFinite(expiredAt) ||
    expiredAt <= now.getTime() ||
    !targetActor ||
    !canImpersonateTarget(realActor, targetActor, session.tenant_id)
  ) {
    await d1
      .prepare(
        "UPDATE identity_impersonation_sessions SET ended_at=? WHERE id=? AND ended_at IS NULL",
      )
      .bind(now.toISOString(), session.id)
      .run();
    return { actor: realActor, expired: true };
  }

  return {
    actor: buildImpersonatedActor(realActor, targetActor, {
      id: session.id,
      tenantId: session.tenant_id,
      expiresAt: session.expires_at,
    }),
    expired: false,
  };
}

export async function stopImpersonation(
  d1: D1Database,
  request: Request,
  realActor?: AppActor,
): Promise<boolean> {
  const token = impersonationTokenFromRequest(request);
  if (!token) return false;

  const tokenHash = await hashToken(token);
  const session = realActor
    ? await d1
        .prepare(
          `SELECT id, actor_principal_id, target_principal_id, tenant_id, ended_at
           FROM identity_impersonation_sessions
           WHERE token_hash=? AND actor_principal_id=?
           LIMIT 1`,
        )
        .bind(tokenHash, realActor.principal.id)
        .first<
          Pick<
            ImpersonationRow,
            | "id"
            | "actor_principal_id"
            | "target_principal_id"
            | "tenant_id"
            | "ended_at"
          >
        >()
    : await d1
        .prepare(
          `SELECT id, actor_principal_id, target_principal_id, tenant_id, ended_at
           FROM identity_impersonation_sessions
           WHERE token_hash=?
           LIMIT 1`,
        )
        .bind(tokenHash)
        .first<
          Pick<
            ImpersonationRow,
            | "id"
            | "actor_principal_id"
            | "target_principal_id"
            | "tenant_id"
            | "ended_at"
          >
        >();

  if (!session || session.ended_at !== null) return false;

  const now = new Date().toISOString();
  await d1.batch([
    d1
      .prepare(
        "UPDATE identity_impersonation_sessions SET ended_at=? WHERE id=? AND ended_at IS NULL",
      )
      .bind(now, session.id),
    d1
      .prepare(
        `INSERT INTO access_audit(id, scope, actor_id, action, target_id, before_state, after_state, created_at)
         VALUES (?, ?, ?, 'impersonation.stopped', ?, NULL, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        `tenant:${session.tenant_id}`,
        session.actor_principal_id,
        session.target_principal_id,
        JSON.stringify({
          sessionId: session.id,
          tenantId: session.tenant_id,
          endedAt: now,
        }),
        now,
      ),
  ]);
  return true;
}

const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);

export function isBlockedWhileImpersonating(
  method: string,
  path: string,
): boolean {
  const upper = method.toUpperCase();
  if (upper === "POST" && path === "/v1/identity/impersonation") return true;
  if (
    path === "/v1/identity/api-keys" ||
    path.startsWith("/v1/identity/api-keys/") ||
    path === "/v1/account/api-keys" ||
    path.startsWith("/v1/account/api-keys/") ||
    /^\/v1\/tenants\/[^/]+\/api-keys(?:\/|$)/.test(path)
  )
    return true;
  if (
    path === "/v1/identity/oauth-clients" ||
    path.startsWith("/v1/identity/oauth-clients/")
  )
    return true;
  if (/^\/v1\/tenants\/[^/]+\/purge(?:\/|$)/.test(path)) return true;
  if (
    !readMethods.has(upper) &&
    (path === "/v1/identity/users" ||
      path.startsWith("/v1/identity/users/") ||
      path === "/v1/access" ||
      path.startsWith("/v1/access/") ||
      path === "/v1/access-control" ||
      path.startsWith("/v1/access-control/"))
  ) {
    return true;
  }
  return false;
}

const blockedBetterAuthPaths = [
  "/api/auth/change-password",
  "/api/auth/set-password",
  "/api/auth/delete-user",
  "/api/auth/update-user",
  "/api/auth/change-email",
  "/api/auth/revoke-session",
  "/api/auth/revoke-sessions",
  "/api/auth/revoke-other-sessions",
];

export function isBlockedBetterAuthPathWhileImpersonating(
  method: string,
  path: string,
): boolean {
  if (readMethods.has(method.toUpperCase())) return false;
  if (blockedBetterAuthPaths.includes(path)) return true;
  if (path.startsWith("/api/auth/two-factor/")) return true;
  if (path.startsWith("/api/auth/passkey/")) return true;
  return false;
}
