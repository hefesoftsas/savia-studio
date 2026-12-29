import type { SaviaCollectionEvent } from "@savia/studio-shared/savia-flows";
import { dialectFor } from "@savia/db/dialect";

type EventRow = {
  id: string;
  tenant_id: string;
  collection_name: string;
  operation: SaviaCollectionEvent["operation"];
  record_id: string;
  record_version: number;
  occurred_at: string | Date;
  before_snapshot: string | null;
  after_snapshot: string | null;
  changed_fields: string;
  actor_kind: string;
  actor_id: string;
  cause_id: string | null;
};

export type ClaimedCollectionEvent = {
  event: SaviaCollectionEvent;
  lease: string;
};

const MAX_ATTEMPTS = 20;
export const RECOVERY_WINDOW_MS = 24 * 60 * 60_000;

// Both the page and the atomic operator claim use the same eligibility rule.
// The Flows service independently checks subscriptions and admission history.
export const reviewableEventSql = `e.status='failed' AND e.attempt_count>=${MAX_ATTEMPTS}
  AND e.lease_token IS NULL AND e.available_at<=? AND e.created_at BETWEEN ? AND ?
  AND NOT EXISTS (SELECT 1 FROM savia_flows_collection_recoveries r WHERE r.event_id=e.id)`;
export const reviewableEventParams = (now: number) => [
  now,
  now - RECOVERY_WINDOW_MS,
  now,
];
const MAX_BACKOFF_MS = 5 * 60_000;
const LEASE_MS = 60_000;
const DELIVERED_RETENTION_MS = 30 * 24 * 60 * 60_000;
const CLEANUP_BATCH = 100;
const eventColumns = `id,tenant_id,collection_name,operation,record_id,record_version,
  occurred_at,CAST(before_snapshot AS TEXT) AS before_snapshot,
  CAST(after_snapshot AS TEXT) AS after_snapshot,
  CAST(changed_fields AS TEXT) AS changed_fields,actor_kind,actor_id,cause_id`;

export type CollectionOutboxCause =
  "admission_rejected" | "transport_unavailable" | "unknown";

/** Never expose stored error text: it can contain credentials or record data. */
export function collectionOutboxCause(error: string | null): {
  category: CollectionOutboxCause;
  httpStatus?: number;
} {
  const admission = /^Flows event admission returned ([45]\d\d)$/.exec(
    error ?? "",
  );
  if (admission)
    return { category: "admission_rejected", httpStatus: Number(admission[1]) };
  if (
    /^(?:fetch failed|Failed to fetch|Event delivery failed|NetworkError when attempting to fetch resource\.)$/i.test(
      error ?? "",
    )
  )
    return { category: "transport_unavailable" };
  return { category: "unknown" };
}

type DiagnosticRow = {
  id: string;
  collection_name: string;
  operation: SaviaCollectionEvent["operation"];
  attempt_count: number;
  created_at: number;
  last_error: string | null;
  reviewable: number;
};

export type CollectionOutboxDiagnostic = {
  pending: number;
  failed: number;
  oldestPendingAgeMs: number | null;
  oldestFailedAgeMs: number | null;
  failures: {
    id: string;
    collection: string;
    operation: SaviaCollectionEvent["operation"];
    attempts: number;
    createdAt: number;
    ageMs: number;
    cause: ReturnType<typeof collectionOutboxCause>;
    reviewable: boolean;
  }[];
  nextCursor: string | null;
  recovery: "review" | "blocked";
};

/** Cursor contains only the ordering key of the last returned failure. */
export function parseCollectionOutboxCursor(
  cursor?: string,
): [number, string] | null {
  if (!cursor) return null;
  try {
    const value: unknown = JSON.parse(cursor);
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      Number.isSafeInteger(value[0]) &&
      value[0] >= 0 &&
      typeof value[1] === "string" &&
      value[1].length > 0 &&
      value[1].length <= 128
    )
      return [value[0], value[1]];
  } catch {}
  throw new Error("Invalid outbox cursor");
}

function parseCause(value: string | null): SaviaCollectionEvent["cause"] {
  if (!value) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") return undefined;
    const cause = parsed as Record<string, unknown>;
    if (
      typeof cause.rootEventId !== "string" ||
      !Array.isArray(cause.workflowIds) ||
      !cause.workflowIds.every((id) => typeof id === "string") ||
      !Number.isInteger(cause.depth) ||
      (cause.depth as number) < 0
    )
      return undefined;
    return {
      rootEventId: cause.rootEventId,
      workflowIds: cause.workflowIds,
      depth: cause.depth as number,
    };
  } catch {
    // Older writers stored execution IDs and other opaque strings here.
    return undefined;
  }
}

function parseSnapshot(value: string | null): Record<string, unknown> | null {
  if (value === null) return null;
  const parsed: unknown = JSON.parse(value);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

function mapEvent(row: EventRow): SaviaCollectionEvent {
  const cause = parseCause(row.cause_id);
  return {
    id: row.id,
    tenant: row.tenant_id,
    collection: row.collection_name,
    operation: row.operation,
    recordId: row.record_id,
    recordVersion: Number(row.record_version),
    timestamp:
      row.occurred_at instanceof Date
        ? row.occurred_at.toISOString()
        : row.occurred_at,
    before: parseSnapshot(row.before_snapshot),
    after: parseSnapshot(row.after_snapshot),
    changedFields: JSON.parse(row.changed_fields) as string[],
    actor: { kind: row.actor_kind, id: row.actor_id },
    ...(cause ? { cause } : {}),
  };
}

/** Transactional capture is provided by studio_records triggers; this class only leases delivery work. */
export class CollectionEventOutbox {
  constructor(private readonly db: D1Database) {}

  /** Read-only, tenant-scoped diagnostics. No payloads or raw errors leave storage. */
  async diagnose(
    tenant: string,
    options: {
      limit?: number;
      cursor?: string;
      now?: number;
      allowRecovery?: boolean;
    } = {},
  ): Promise<CollectionOutboxDiagnostic> {
    const cursor = parseCollectionOutboxCursor(options.cursor);
    const limit = Math.max(
      1,
      Math.min(100, Math.trunc(options.limit ?? 25) || 1),
    );
    const now = options.now ?? Date.now();
    const [summary, page] = await this.db.batch([
      this.db
        .prepare(
          `SELECT
          COUNT(CASE WHEN status='pending' THEN 1 END) AS pending,
          COUNT(CASE WHEN status='failed' THEN 1 END) AS failed,
          MIN(CASE WHEN status='pending' THEN created_at END) AS oldest_pending,
          MIN(CASE WHEN status='failed' THEN created_at END) AS oldest_failed
         FROM savia_flows_collection_event_outbox
         WHERE tenant_id=? AND (status='pending' OR status='failed')`,
        )
        .bind(tenant),
      this.db
        .prepare(
          `SELECT id,collection_name,operation,attempt_count,created_at,last_error,
          CASE WHEN ${reviewableEventSql} THEN 1 ELSE 0 END AS reviewable
         FROM savia_flows_collection_event_outbox e
         WHERE tenant_id=? AND status='failed'
         ${cursor ? "AND (created_at,id)>(?,?)" : ""}
         ORDER BY created_at,id LIMIT ?`,
        )
        .bind(
          ...reviewableEventParams(now),
          tenant,
          ...(cursor ?? []),
          limit + 1,
        ),
    ]);
    const counts = summary.results[0] as {
      pending: number;
      failed: number;
      oldest_pending: number | null;
      oldest_failed: number | null;
    };
    const rows = page.results as DiagnosticRow[];
    const age = (timestamp: number | null) =>
      timestamp === null ? null : Math.max(0, now - Number(timestamp));
    const visible = rows.slice(0, limit);
    const last = visible.at(-1);
    return {
      pending: Number(counts.pending),
      failed: Number(counts.failed),
      oldestPendingAgeMs: age(counts.oldest_pending),
      oldestFailedAgeMs: age(counts.oldest_failed),
      failures: visible.map((row) => ({
        id: row.id,
        collection: row.collection_name,
        operation: row.operation,
        attempts: Number(row.attempt_count),
        createdAt: Number(row.created_at),
        ageMs: age(row.created_at) ?? 0,
        cause: collectionOutboxCause(row.last_error),
        reviewable: Boolean(options.allowRecovery && Number(row.reviewable)),
      })),
      nextCursor:
        rows.length > limit && last
          ? JSON.stringify([Number(last.created_at), last.id])
          : null,
      recovery: options.allowRecovery ? "review" : "blocked",
    };
  }

  async claim(limit: number, now: number): Promise<ClaimedCollectionEvent[]> {
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit) || 1));
    await this.db
      .prepare(
        `DELETE FROM savia_flows_collection_event_outbox
         WHERE id IN (
           SELECT id FROM savia_flows_collection_event_outbox
           WHERE status='delivered' AND delivered_at<=?
           ORDER BY delivered_at LIMIT ?
         )`,
      )
      .bind(now - DELIVERED_RETENTION_MS, CLEANUP_BATCH)
      .run();

    const lease = crypto.randomUUID();
    const claimLock =
      dialectFor(this.db).name === "postgres" ? " FOR UPDATE SKIP LOCKED" : "";
    const { results = [] } = await this.db
      .prepare(
        `UPDATE savia_flows_collection_event_outbox
         SET lease_token=?, lease_expires_at=?, attempt_count=attempt_count+1
         WHERE id IN (
           SELECT id FROM savia_flows_collection_event_outbox
           WHERE status='pending' AND available_at<=?
             AND (lease_expires_at IS NULL OR lease_expires_at<=?)
           ORDER BY created_at, id LIMIT ?${claimLock}
         )
         RETURNING ${eventColumns},lease_token`,
      )
      .bind(lease, now + LEASE_MS, now, now, bounded)
      .all<EventRow & { lease_token: string }>();
    return results.map((row) => ({
      event: mapEvent(row),
      lease: row.lease_token,
    }));
  }

  async complete(id: string, lease: string, now: number): Promise<void> {
    await this.db
      .prepare(
        `UPDATE savia_flows_collection_event_outbox
         SET status='delivered', delivered_at=?, lease_token=NULL,
             lease_expires_at=NULL, last_error=NULL
         WHERE id=? AND status='pending' AND lease_token=?`,
      )
      .bind(now, id, lease)
      .run();
  }

  async retry(
    id: string,
    lease: string,
    error: string,
    now: number,
  ): Promise<void> {
    const row = await this.db
      .prepare(
        `SELECT attempt_count FROM savia_flows_collection_event_outbox
         WHERE id=? AND status='pending' AND lease_token=?`,
      )
      .bind(id, lease)
      .first<{ attempt_count: number }>();
    if (!row) return;
    const attempt = Number(row.attempt_count);
    const status = attempt >= MAX_ATTEMPTS ? "failed" : "pending";
    const delay = Math.min(
      MAX_BACKOFF_MS,
      1000 * 2 ** Math.min(30, attempt - 1),
    );
    await this.db
      .prepare(
        `UPDATE savia_flows_collection_event_outbox
         SET status=?, available_at=?, lease_token=NULL, lease_expires_at=NULL,
             last_error=?
         WHERE id=? AND status='pending' AND lease_token=?`,
      )
      .bind(status, now + delay, error.slice(0, 2000), id, lease)
      .run();
  }

  async get(id: string, tenant?: string): Promise<SaviaCollectionEvent | null> {
    const row = await this.db
      .prepare(
        `SELECT ${eventColumns}
         FROM savia_flows_collection_event_outbox WHERE id=?${tenant === undefined ? "" : " AND tenant_id=?"}`,
      )
      .bind(id, ...(tenant === undefined ? [] : [tenant]))
      .first<EventRow>();
    return row ? mapEvent(row) : null;
  }
}
