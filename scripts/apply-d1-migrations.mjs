/**
 * Apply reviewed D1 SQL as transactional statement batches. Statement
 * breakpoints preserve trigger bodies; migration ledger updates commit in the
 * same batch. Incompatible histories require a matching checkout or reconciliation.
 * Requires CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_DATABASE_ID and CLOUDFLARE_API_TOKEN.
 */
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const databaseId = process.env.CLOUDFLARE_DATABASE_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const dryRun = process.argv.includes("--dry-run");
const checkOnly = process.argv.includes("--check");
const allowPending = process.argv.includes("--allow-pending");
const requestTimeoutMs = 30_000;

if (dryRun && checkOnly) throw new Error("Use either --dry-run or --check");
if (allowPending && !checkOnly)
  throw new Error("--allow-pending requires --check");

if (
  accountId === undefined ||
  databaseId === undefined ||
  token === undefined
) {
  console.error(
    "CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_DATABASE_ID and CLOUDFLARE_API_TOKEN are required",
  );
  process.exit(1);
}

const migrationsFlag = process.argv.indexOf("--migrations-dir");
if (
  migrationsFlag >= 0 &&
  (!process.argv[migrationsFlag + 1] ||
    process.argv[migrationsFlag + 1].startsWith("--"))
)
  throw new Error("--migrations-dir requires a directory");
const migrationsDir =
  migrationsFlag >= 0
    ? resolve(process.argv[migrationsFlag + 1])
    : fileURLToPath(new URL("../packages/db/migrations/", import.meta.url));
const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;

class D1StatementRejected extends Error {}

class D1QueueOverloaded extends Error {
  constructor(message, retryAfter) {
    super(message);
    this.retryAfter = retryAfter;
  }
}

async function retryD1Overload(operation, alreadyApplied) {
  for (let retry = 0; ; retry++) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof D1QueueOverloaded) || retry === 2) throw error;
      const header = error.retryAfter;
      const seconds = Number(header);
      const requestedDelay = Number.isFinite(seconds)
        ? seconds * 1000
        : Date.parse(header) - Date.now();
      if (requestedDelay > 5000) throw error;
      const backoff = 500 * 2 ** retry + Math.floor(Math.random() * 250);
      await delay(Math.max(backoff, requestedDelay || 0));
      if (await alreadyApplied?.()) return null;
    }
  }
}

async function query(sql, operation) {
  const signal = AbortSignal.timeout(requestTimeoutMs);
  let response;
  let payload;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(
        Array.isArray(sql)
          ? { batch: sql.map((statement) => ({ sql: statement })) }
          : { sql },
      ),
      signal,
    });
    payload = await response.json();
  } catch (error) {
    if (signal.aborted)
      throw new Error(`D1 query timed out after 30 seconds (${operation}).`);
    if (response)
      throw new Error(
        `D1 query failed (${response.status}): could not read a JSON response (${operation}).`,
      );
    throw error;
  }
  if (response.ok === false || payload?.success === false) {
    const message = `D1 query failed (${response.status}): ${JSON.stringify(payload?.errors ?? payload)}`;
    if (
      response.status === 429 &&
      Array.isArray(payload?.errors) &&
      payload.errors.some((error) => error?.code === 7429)
    )
      throw new D1QueueOverloaded(
        message,
        response.headers?.get("retry-after"),
      );
    if (response.status === 400 || response.status === 409)
      throw new D1StatementRejected(message);
    throw new Error(message);
  }
  if (!Array.isArray(payload?.result) || payload.result.length === 0)
    throw new Error(`D1 query did not return results (${operation}).`);
  if (payload.result.some((statement) => statement?.success === false))
    throw new D1StatementRejected(`D1 statement failed (${operation}).`);
  if (
    Array.isArray(sql) &&
    (payload.result.length !== sql.length ||
      payload.result.some((statement) => statement?.success !== true))
  )
    throw new Error(`D1 batch result is incomplete (${operation}).`);
  return payload.result;
}

// These checksum-tracked files predate consistent breakpoints. Each of their
// top-level statements ends on its own line. Keep this rule local to them:
// trigger bodies and SQL literals in other files can contain semicolons.
const legacyLineDelimited = new Set([
  "0009_issue_connections.sql",
  "0015_jira_privacy_reporting.sql",
  "0017_github_issue_connections.sql",
  "0032_assistant_threads.sql",
  "0034_assistant_thread_context_tenant.sql",
  "0035_zoom_personal_meetings.sql",
  "0049_whatsapp_conversation_reset.sql",
  "0050_whatsapp_dispatch_indexes.sql",
  "0060_office_document_source.sql",
  "0081_companion_runner_jobs.sql",
  "0123_companion_runner_linux_credentials.sql",
]);

function splitStatements(file, sql) {
  if (legacyLineDelimited.has(file))
    sql = sql.replace(/;[ \t]*\r?\n/g, ";\n--> statement-breakpoint\n");
  return sql
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

const files = (await readdir(migrationsDir))
  .filter((file) => file.endsWith(".sql"))
  .sort();

if (dryRun) {
  let total = 0;
  for (const file of files) {
    const statements = splitStatements(
      file,
      await readFile(join(migrationsDir, file), "utf8"),
    );
    total += statements.length;
  }
  console.log(`${files.length} migrations, ${total} statements`);
  process.exit(0);
}

if (!checkOnly)
  await retryD1Overload(() =>
    query(
      "CREATE TABLE IF NOT EXISTS _savia_migrations (filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
      "initialize migration history",
    ),
  );

async function migrationHistoryExists() {
  const [schema] = await retryD1Overload(() =>
    query(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name = '_savia_migrations' COLLATE NOCASE",
      "check migration history table",
    ),
  );
  if (!Array.isArray(schema?.results))
    throw new Error("D1 did not return the migration history table status.");
  return schema.results.length > 0;
}

async function readMigrationHistory() {
  const [appliedRows] = await retryD1Overload(() =>
    query("SELECT filename FROM _savia_migrations", "read migration history"),
  );
  if (!Array.isArray(appliedRows?.results))
    throw new Error("D1 did not return the migration history.");
  const applied = new Set(appliedRows.results.map((row) => row.filename));
  if ([...applied].some((filename) => !files.includes(filename)))
    throw new Error(
      "D1 migration history contains migrations missing from this checkout. Use a matching checkout or reconcile the verified database schema before continuing.",
    );
  return applied;
}

let applied =
  allowPending && !(await migrationHistoryExists())
    ? new Set()
    : await readMigrationHistory();
if (checkOnly) {
  const pending = files.filter((file) => !applied.has(file)).length;
  const message = pending
    ? `D1 schema has pending Savia migrations (${pending}).`
    : "D1 schema is up to date.";
  if (pending && !allowPending) {
    console.error(message);
    process.exit(1);
  }
  console.log(message);
  process.exit(0);
}

let pending = 0;
for (const file of files) {
  if (applied.has(file)) continue;
  const statements = splitStatements(
    file,
    await readFile(join(migrationsDir, file), "utf8"),
  );
  const escaped = file.replaceAll("'", "''");
  const alreadyApplied = async () => {
    applied = await readMigrationHistory();
    return applied.has(file);
  };
  // One transactional D1 batch preserves complete trigger bodies and prevents
  // partially applied initial schemas or bootstrap rows on retry.
  const batch = [
    ...statements,
    `INSERT INTO _savia_migrations(filename,applied_at) VALUES ('${escaped}',datetime('now'))`,
  ];
  let completedElsewhere;
  try {
    completedElsewhere =
      (await retryD1Overload(() => query(batch, file), alreadyApplied)) ===
      null;
  } catch (error) {
    // Another publisher may have committed this file after our history read.
    if (!(error instanceof D1StatementRejected) || !(await alreadyApplied()))
      throw error;
    completedElsewhere = true;
  }
  if (completedElsewhere) {
    console.log(`Already applied ${file} (confirmed in D1 migration history).`);
    continue;
  }
  pending += 1;
  console.log(`Applied ${file} (${statements.length} statements).`);
}
console.log(
  pending
    ? `Applied ${pending} pending migration(s).`
    : "D1 schema is up to date.",
);
