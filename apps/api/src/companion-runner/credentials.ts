import { HTTPException } from "hono/http-exception";
import {
  credentialLifetimeMs,
  describeRenewal,
  type RenewalRow,
} from "./credential-renewal";
import {
  AuthenticationError,
  type AppActor,
  type IdentityPrincipal,
} from "../auth/types";

const tokenPrefix = "savia_runner_";
const tokenPattern = /^savia_runner_[A-Za-z0-9_-]{43}$/;
const runnerRoot = "/v1/companion/runner";
const renewPath = runnerRoot + "/credential/renew";
const proposePath = runnerRoot + "/credential/renewal/request";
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

function requestBearer(request: Request) {
  return request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
}

export function runnerBearerHash(request: Request) {
  const token = requestBearer(request);
  if (!token || !tokenPattern.test(token)) throw denied();
  return hashToken(token);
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
         created_at = excluded.created_at,
         renewal_token_hash = NULL,
         renewal_requested_at = NULL,
         renewal_approved_at = NULL`,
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

export type LinuxRunnerCredentialSummary = {
  id: string;
  name: string;
  expiresAt: string;
  createdAt: string;
};

/** Issue an independently revocable Linux device credential. */
export async function createLinuxRunnerCredential(
  db: D1Database,
  principalId: string,
  name: string,
): Promise<LinuxRunnerCredentialSummary & { token: string }> {
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + credentialLifetimeMs,
  ).toISOString();
  const id = crypto.randomUUID();
  const token = `${tokenPrefix}${encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)))}`;
  const tokenHash = await hashToken(token);
  const result = await db
    .prepare(
      `INSERT INTO companion_runner_linux_credentials (id, principal_id, name, token_hash, expires_at, created_at)
       SELECT ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM identity_principal WHERE id = ? AND is_active = 1)
       ON CONFLICT (principal_id, name) DO NOTHING`,
    )
    .bind(id, principalId, name, tokenHash, expiresAt, createdAt, principalId)
    .run();
  if (result.meta.changes !== 1) {
    const existing = await db
      .prepare(
        `SELECT c.id
         FROM companion_runner_linux_credentials c
         JOIN identity_principal p ON p.id = c.principal_id
         WHERE c.principal_id = ? AND c.name = ? AND p.is_active = 1`,
      )
      .bind(principalId, name)
      .first<{ id: string }>();
    if (existing) {
      throw new HTTPException(409, {
        message: "A Linux Runner device already uses this name",
      });
    }
    throw new AuthenticationError(
      "AUTHORIZATION_FORBIDDEN",
      "An active Savia account is required to create a Linux Runner credential",
    );
  }
  return { id, name, expiresAt, createdAt, token };
}

export async function listLinuxRunnerCredentials(
  db: D1Database,
  principalId: string,
): Promise<LinuxRunnerCredentialSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT id, name, expires_at, created_at
       FROM companion_runner_linux_credentials
       WHERE principal_id = ?
       ORDER BY created_at DESC, id`,
    )
    .bind(principalId)
    .all<{
      id: string;
      name: string;
      expires_at: string;
      created_at: string;
    }>();
  return results.map((row) => ({
    id: row.id,
    name: row.name,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  }));
}

export async function revokeLinuxRunnerCredential(
  db: D1Database,
  principalId: string,
  id: string,
): Promise<void> {
  await db
    .prepare(
      "DELETE FROM companion_runner_linux_credentials WHERE principal_id = ? AND id = ?",
    )
    .bind(principalId, id)
    .run();
}

function isAllowedRunnerExecutionRequest(request: Request): boolean {
  const path = new URL(request.url).pathname;
  const method = request.method.toUpperCase();
  if ((method === "GET" || method === "POST") && path === `${runnerRoot}/jobs`)
    return true;
  if (
    method === "POST" &&
    (path === `${runnerRoot}/claim` ||
      path === renewPath ||
      path === proposePath)
  )
    return true;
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
  const bearer = requestBearer(request);
  if (!bearer?.startsWith(tokenPrefix)) return undefined;
  if (!isAllowedRunnerExecutionRequest(request)) throw denied();
  if (!tokenPattern.test(bearer)) throw denied();

  const tokenHash = await hashToken(bearer);
  const now = new Date().toISOString();
  const path = new URL(request.url).pathname;
  const rotation = path === renewPath;
  const desktopOnly = rotation || path === proposePath;
  // A successor is usable only on the single promotion route. It has no
  // worker permissions until the server commits the rotation.
  const desktopPredicate = rotation
    ? "renewal_token_hash = ? AND renewal_approved_at IS NOT NULL"
    : "token_hash = ?";
  const linux = desktopOnly
    ? ""
    : `UNION ALL
       SELECT principal_id, expires_at, NULL, NULL, NULL, 0 FROM companion_runner_linux_credentials
       WHERE token_hash = ? AND expires_at > ?`;
  const row = await db
    .prepare(
      `SELECT c.expires_at, c.renewal_token_hash, c.renewal_requested_at, c.renewal_approved_at,
              c.desktop, p.id, p.issuer, p.subject, p.email, p.display_name, p.is_active, p.created_at, p.updated_at
       FROM (
         SELECT principal_id, expires_at, renewal_token_hash, renewal_requested_at, renewal_approved_at, 1 AS desktop
         FROM companion_runner_credentials WHERE ${desktopPredicate} AND expires_at > ?
         ${linux}
       ) c
       JOIN identity_principal p ON p.id = c.principal_id
       WHERE p.is_active = 1`,
    )
    .bind(tokenHash, now, ...(desktopOnly ? [] : [tokenHash, now]))
    .first<PrincipalRow & RenewalRow & { desktop: number }>();
  if (!row) throw denied();

  return {
    credential: {
      kind: "companion-runner",
      expiresAt: row.expires_at,
      ...(row.desktop === 1 && !rotation
        ? { renewal: describeRenewal(row) }
        : {}),
    },
    principal: principalFromRow(row),
    globalRoles: [],
    memberships: [],
  };
}
