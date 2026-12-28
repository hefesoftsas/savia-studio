import { HTTPException } from "hono/http-exception";

const day = 24 * 60 * 60 * 1000;
export const credentialLifetimeMs = 30 * day;
const renewalWindowMs = 7 * day;
const approvalWindowMs = 15 * 60 * 1000;

export type RenewalRow = {
  expires_at: string;
  renewal_token_hash: string | null;
  renewal_requested_at: string | null;
  renewal_approved_at: string | null;
};

export type RunnerRenewal = {
  state: "available" | "pending" | "enabled";
  expiresAt: string;
  code?: string;
  due?: boolean;
};

const cutoff = (now: number) => new Date(now - approvalWindowMs).toISOString();
const windowEnd = (now: number) =>
  new Date(now + renewalWindowMs).toISOString();

// Only a short public fingerprint goes to the two approval surfaces. It is
// never sufficient for authentication or activation of a prepared key.
export function describeRenewal(
  row: RenewalRow,
  now = Date.now(),
): RunnerRenewal {
  const expiresAt = row.expires_at;
  const code = row.renewal_token_hash?.slice(0, 16);
  if (code && row.renewal_approved_at)
    return {
      state: "enabled",
      expiresAt,
      code,
      due: expiresAt <= windowEnd(now),
    };
  if (
    code &&
    row.renewal_requested_at &&
    row.renewal_requested_at > cutoff(now)
  )
    return { state: "pending", expiresAt, code };
  return { state: "available", expiresAt };
}

const fields =
  "expires_at, renewal_token_hash, renewal_requested_at, renewal_approved_at";
const activeOwner = `EXISTS (SELECT 1 FROM identity_principal p
  WHERE p.id = companion_runner_credentials.principal_id AND p.is_active = 1)`;
const unused = `NOT EXISTS (SELECT 1 FROM companion_runner_credentials WHERE token_hash = ?)
  AND NOT EXISTS (SELECT 1 FROM companion_runner_linux_credentials WHERE token_hash = ?)`;

function conflict(): never {
  throw new HTTPException(409, {
    message:
      "The Runner key or its renewal state changed. Check the connection and try again.",
  });
}

async function updated(statement: D1PreparedStatement) {
  let row: RenewalRow | null;
  try {
    row = await statement.first<RenewalRow>();
  } catch (error) {
    // A concurrent proposal can lose the unique constraint race.
    if (
      error instanceof Error &&
      (/UNIQUE constraint failed|violates unique constraint/i.test(
        error.message,
      ) ||
        Reflect.get(error, "code") === "23505")
    )
      conflict();
    throw error;
  }
  return row ?? conflict();
}

export async function ownerRenewal(db: D1Database, owner: string) {
  const row = await db
    .prepare(
      `SELECT ${fields} FROM companion_runner_credentials
     WHERE principal_id = ? AND expires_at > ? AND ${activeOwner}`,
    )
    .bind(owner, new Date().toISOString())
    .first<RenewalRow>();
  return row ? describeRenewal(row) : undefined;
}

// The running desktop can propose only a digest. Approval belongs to the
// signed-in account. A second device cannot overwrite a pending or active pair.
export async function requestRenewal(
  db: D1Database,
  owner: string,
  currentHash: string,
  tokenHash: string,
) {
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  const row = await updated(
    db
      .prepare(
        `UPDATE companion_runner_credentials
     SET renewal_token_hash = ?, renewal_requested_at = ?
     WHERE principal_id = ? AND token_hash = ? AND expires_at > ?
       AND renewal_approved_at IS NULL AND ${activeOwner}
       AND (renewal_token_hash IS NULL OR renewal_token_hash = ? OR renewal_requested_at <= ?)
       AND ${unused}
     RETURNING ${fields}`,
      )
      .bind(
        tokenHash,
        timestamp,
        owner,
        currentHash,
        timestamp,
        tokenHash,
        cutoff(now),
        tokenHash,
        tokenHash,
      ),
  );
  return describeRenewal(row, now);
}

export async function changeRenewal(
  db: D1Database,
  owner: string,
  enabled: boolean,
  code: string,
) {
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  const where = `principal_id = ? AND expires_at > ? AND ${activeOwner}
    AND substr(renewal_token_hash, 1, 16) = ?`;
  const mutation = enabled
    ? db
        .prepare(
          `UPDATE companion_runner_credentials SET renewal_approved_at = ?
       WHERE ${where} AND renewal_requested_at > ? AND renewal_approved_at IS NULL
       RETURNING ${fields}`,
        )
        .bind(timestamp, owner, timestamp, code, cutoff(now))
    : db
        .prepare(
          `UPDATE companion_runner_credentials SET renewal_token_hash = NULL,
         renewal_requested_at = NULL, renewal_approved_at = NULL
       WHERE ${where} RETURNING ${fields}`,
        )
        .bind(owner, timestamp, code);
  return describeRenewal(await updated(mutation), now);
}

// Authenticate with the already approved successor, not the normal worker
// token. Both the promotion and the *next* commitment happen in a single CAS.
// Revocation, replacement or a concurrent rotation invalidates this update.
export async function renewRunnerCredential(
  db: D1Database,
  owner: string,
  approvedHash: string,
  tokenHash: string,
) {
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  if (approvedHash === tokenHash) conflict();
  const row = await updated(
    db
      .prepare(
        `UPDATE companion_runner_credentials
     SET token_hash = renewal_token_hash, created_at = ?, expires_at = ?,
       renewal_token_hash = ?, renewal_requested_at = ?
     WHERE principal_id = ? AND renewal_token_hash = ?
       AND renewal_approved_at IS NOT NULL AND expires_at > ? AND expires_at <= ?
       AND ${activeOwner} AND ${unused}
     RETURNING ${fields}`,
      )
      .bind(
        timestamp,
        new Date(now + credentialLifetimeMs).toISOString(),
        tokenHash,
        timestamp,
        owner,
        approvedHash,
        timestamp,
        windowEnd(now),
        tokenHash,
        tokenHash,
      ),
  );
  return { expiresAt: row.expires_at };
}
