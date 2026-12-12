import {
  AuthenticationError,
  type AppActor,
  type IdentityPrincipal,
} from "../auth/types";

const tokenPrefix = "savia_runner_";
const tokenPattern = /^savia_runner_[A-Za-z0-9_-]{43}$/;
const credentialLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const runnerRoot = "/v1/companion/runner";
const uuidPattern =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const denied = () =>
  new AuthenticationError(
    "AUTHENTICATION_REQUIRED",
    "A valid Companion Runner credential is required",
  );

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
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

function principalFromRow(row: PrincipalRow): IdentityPrincipal {
  return {
    id: row.id,
    issuer: row.issuer,
    subject: row.subject,
    email: row.email,
    displayName: row.display_name,
    isActive: row.is_active === 1 || row.is_active === true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type PrincipalRow = {
  id: string;
  issuer: string;
  subject: string;
  email: string;
  display_name: string;
  is_active: number | boolean;
  created_at: string;
  updated_at: string;
};

/** Issue one 30-day opaque credential. Only its SHA-256 hash is persisted. */
export async function createRunnerCredential(
  db: D1Database,
  principalId: string,
): Promise<{ token: string; expiresAt: string }> {
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + credentialLifetimeMs,
  ).toISOString();
  const token = `${tokenPrefix}${encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)))}`;
  const tokenHash = await hashToken(token);
  const result = await db
    .prepare(
      `INSERT INTO companion_runner_credentials (principal_id, token_hash, expires_at, created_at)
       SELECT ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM identity_principal WHERE id = ? AND is_active = 1)
       ON CONFLICT(principal_id) DO UPDATE SET
         token_hash = excluded.token_hash,
         expires_at = excluded.expires_at,
         created_at = excluded.created_at`,
    )
    .bind(principalId, tokenHash, expiresAt, createdAt, principalId)
    .run();
  if (result.meta.changes !== 1) {
    throw new AuthenticationError(
      "AUTHORIZATION_FORBIDDEN",
      "An active Savia account is required to create a Runner credential",
    );
  }
  return { token, expiresAt };
}

export async function revokeRunnerCredential(
  db: D1Database,
  principalId: string,
): Promise<void> {
  await db
    .prepare("DELETE FROM companion_runner_credentials WHERE principal_id = ?")
    .bind(principalId)
    .run();
}

function isAllowedRunnerExecutionRequest(request: Request): boolean {
  const path = new URL(request.url).pathname;
  const method = request.method.toUpperCase();
  if ((method === "GET" || method === "POST") && path === `${runnerRoot}/jobs`)
    return true;
  if (method === "POST" && path === `${runnerRoot}/claim`) return true;
  if (
    method === "POST" &&
    new RegExp(
      `^${runnerRoot}/jobs/${uuidPattern}/(?:complete|renew|progress|fail|assets)$`,
    ).test(path)
  ) {
    return true;
  }
  return (
    method === "PUT" &&
    new RegExp(
      `^${runnerRoot}/jobs/${uuidPattern}/artifacts/(?:0|[1-9][0-9]{0,2})$`,
    ).test(path)
  );
}

/** True for the explicitly supported Companion Runner worker operations. */
export function isRunnerExecutionRequest(request: Request): boolean {
  return isAllowedRunnerExecutionRequest(request);
}

/**
 * Authenticate a Runner bearer only on worker execution routes. Returns
 * undefined for credentials owned by other authenticators.
 */
export async function authenticateRunnerCredential(
  request: Request,
  db: D1Database,
): Promise<AppActor | undefined> {
  const authorization = request.headers.get("authorization");
  const bearer = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!bearer?.startsWith(tokenPrefix)) return undefined;
  if (!isAllowedRunnerExecutionRequest(request)) throw denied();
  if (!tokenPattern.test(bearer)) throw denied();

  const tokenHash = await hashToken(bearer);
  const row = await db
    .prepare(
      `SELECT c.expires_at, p.id, p.issuer, p.subject, p.email, p.display_name, p.is_active, p.created_at, p.updated_at
       FROM companion_runner_credentials c
       JOIN identity_principal p ON p.id = c.principal_id
       WHERE c.token_hash = ? AND c.expires_at > ? AND p.is_active = 1`,
    )
    .bind(tokenHash, new Date().toISOString())
    .first<PrincipalRow & { expires_at: string }>();
  if (!row) throw denied();

  return {
    credential: { kind: "companion-runner", expiresAt: row.expires_at },
    principal: principalFromRow(row),
    globalRoles: [],
    memberships: [],
  };
}
