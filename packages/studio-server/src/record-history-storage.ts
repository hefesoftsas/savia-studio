import {
  dialectFor,
  inheritDialect,
  serializeBatchOn,
} from "@savia/db/dialect";
import { databaseIdentity, inheritAccessPolicy } from "./access-authorization";

export type RecordHistoryActor = {
  kind: "user" | "workflow" | "public-form" | "system";
  id: string | null;
  causeId?: string;
};

// History writes share one context row per tenant. Queue them before taking
// a PostgreSQL connection so independent readers and tenants can still run.
// The PostgreSQL adapter takes the matching cross-process lock before BEGIN.
const writeTails = new WeakMap<object, Map<string, Promise<void>>>();
async function withHistorySlot<T>(
  db: D1Database,
  tenant: string,
  write: () => Promise<T>,
) {
  const key = databaseIdentity(db);
  let tails = writeTails.get(key);
  if (!tails) {
    tails = new Map();
    writeTails.set(key, tails);
  }
  const previous = tails.get(tenant);
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  tails.set(tenant, current);
  if (previous) await previous;
  try {
    return await write();
  } finally {
    release();
    if (tails.get(tenant) === current) tails.delete(tenant);
  }
}
const historySources = new WeakMap<D1Database, D1Database>();

function sqlStatementStart(sql: string, postgres: boolean): number {
  let offset = 0;
  while (offset < sql.length) {
    if (/\s/.test(sql[offset])) {
      offset++;
    } else if (sql.startsWith("--", offset)) {
      offset += 2;
      while (
        offset < sql.length &&
        sql[offset] !== "\n" &&
        !(postgres && sql[offset] === "\r")
      )
        offset++;
    } else if (sql.startsWith("/*", offset)) {
      let depth = 1;
      offset += 2;
      while (depth > 0 && offset < sql.length) {
        if (sql.startsWith("*/", offset)) {
          depth--;
          offset += 2;
        } else if (postgres && sql.startsWith("/*", offset)) {
          depth++;
          offset += 2;
        } else {
          offset++;
        }
      }
    } else {
      break;
    }
  }
  return offset;
}

/** Context exists only within the mutation transaction, never between requests. */
export function historyDatabase(
  db: D1Database,
  tenant: string,
  actor: RecordHistoryActor,
): D1Database {
  const source = db;
  const postgres = dialectFor(source).name === "postgres";
  db = historySources.get(db) ?? db;
  const originals = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
  const knownStatements = new WeakSet<D1PreparedStatement>();
  const recordWrites = new WeakSet<D1PreparedStatement>();
  const leadingLocks = new WeakSet<D1PreparedStatement>();
  const batch = async <T = unknown>(
    statements: D1PreparedStatement[],
  ): Promise<D1Result<T>[]> => {
    let lockPrefix = 0;
    while (
      lockPrefix < statements.length &&
      leadingLocks.has(statements[lockPrefix])
    )
      lockPrefix++;
    const raw = statements.map(
      (statement) => originals.get(statement) ?? statement,
    );
    // Queries and unrelated settings writes need no history context or extra D1 writes.
    // Unknown statements remain conservative because checkpoints can come from another wrapper.
    if (
      statements.every(
        (statement) =>
          knownStatements.has(statement) && !recordWrites.has(statement),
      )
    )
      return db.batch<T>(raw);
    const context = db
      .prepare(
        "INSERT INTO studio_record_history_context(tenant_id,actor_kind,actor_id,cause_id) VALUES (?,?,?,?)",
      )
      .bind(tenant, actor.kind, actor.id, actor.causeId ?? null);
    const write = () =>
      db.batch<T>([
        ...raw.slice(0, lockPrefix),
        postgres
          ? serializeBatchOn(context, "studio:history:" + tenant)
          : context,
        ...raw.slice(lockPrefix),
        db
          .prepare(
            "DELETE FROM studio_record_history_context WHERE tenant_id=?",
          )
          .bind(tenant),
      ]);
    const result = postgres
      ? await withHistorySlot(db, tenant, write)
      : await write();
    return [
      ...result.slice(0, lockPrefix),
      ...result.slice(lockPrefix + 1, -1),
    ];
  };
  const wrap = (
    statement: D1PreparedStatement,
    writes: boolean,
    leadingLock = false,
  ): D1PreparedStatement => {
    const proxy = new Proxy(statement, {
      get(target, key) {
        if (key === "bind")
          return (...args: unknown[]) =>
            wrap(target.bind(...args), writes, leadingLock);
        if (writes && (key === "run" || key === "all"))
          return async () => (await batch([target]))[0];
        if (writes && key === "first")
          return async (column?: string) => {
            const row = (await batch<Record<string, unknown>>([target]))[0]
              .results[0];
            return column ? (row?.[column] ?? null) : (row ?? null);
          };
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    originals.set(proxy, statement);
    knownStatements.add(proxy);
    knownStatements.add(statement);
    if (writes && !leadingLock) {
      recordWrites.add(proxy);
      recordWrites.add(statement);
    }
    if (leadingLock) leadingLocks.add(proxy);
    return proxy;
  };
  const wrapped = new Proxy(db, {
    get(target, key) {
      if (key === "batch") return batch;
      if (key === "prepare")
        return (sql: string) => {
          const statement = sql.slice(sqlStatementStart(sql, postgres));
          const isLeadingLock = /^LOCK\s+TABLE\b/i.test(statement);
          return wrap(
            target.prepare(sql),
            !/^(?:SELECT|EXPLAIN)\b/i.test(statement) &&
              /\bstudio_records\b/i.test(statement),
            isLeadingLock,
          );
        };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  inheritDialect(source, wrapped);
  const result = inheritAccessPolicy(source, wrapped);
  historySources.set(result, db);
  return result;
}

/** Bounded indexed cleanup; readers must also filter expires_at immediately. */
export async function purgeExpiredRecordHistory(db: D1Database, limit = 500) {
  const bounded = Math.min(
    500,
    Math.max(1, Math.trunc(Number.isFinite(limit) ? limit : 500)),
  );
  return db
    .prepare(
      `DELETE FROM studio_record_history WHERE (tenant_id,object_name,record_id,version) IN (SELECT tenant_id,object_name,record_id,version FROM studio_record_history WHERE expires_at<=${dialectFor(db).utcNow()} ORDER BY expires_at LIMIT ?)`,
    )
    .bind(bounded)
    .run();
}

/** One indexed probe after cleanup exposes lag without counting the entire backlog. */
export async function maintainRecordHistory(db: D1Database, limit = 500) {
  const result = await purgeExpiredRecordHistory(db, limit);
  const row = await db
    .prepare(
      `SELECT expires_at FROM studio_record_history WHERE expires_at<=${dialectFor(db).utcNow()} ORDER BY expires_at LIMIT 1`,
    )
    .first<{ expires_at: string }>();
  return {
    deleted: result.meta.changes,
    oldestExpiredAt: row?.expires_at ?? null,
    lagSeconds: row
      ? Math.max(
          0,
          Math.floor((Date.now() - Date.parse(row.expires_at)) / 1000),
        )
      : 0,
  };
}
