import {
  notificationDefaults,
  type DispatchOptions,
  type DispatchReport,
  type NoticeEventInput,
  type NotificationPolicy,
} from "@savia/studio-shared/notifications";
import { guard } from "../services";
import { resolveAudienceRecipients, type RecipientPage } from "./audience";
import { boundTextArrayRows, parseStoredNotice } from "./types";

const RETRY_DELAYS_MINUTES = [1, 5, 15, 60, 240];
const MAX_RETRIES = 5;

interface EventRow {
  id: string;
  scope_kind: string;
  scope_id: string;
  payload: string;
  cursor: string | null;
  audience_complete: number;
  attempts: number;
  lease_token: string | null;
  lease_until: number;
}

type ResolvedDispatchOptions = Required<
  Omit<DispatchOptions, "now" | "random">
> & {
  now: () => number;
  random: () => number;
};

interface RetryRow {
  recipient_id: string;
  attempts: number;
  next_retry: number;
  status: string;
}

function backoffMs(attempts: number, random: () => number): number {
  const minutes =
    RETRY_DELAYS_MINUTES[Math.min(attempts, RETRY_DELAYS_MINUTES.length - 1)];
  return minutes * 60_000 + Math.floor(random() * 60_000);
}

function readEvent(due: EventRow): NoticeEventInput | undefined {
  const event = parseStoredNotice(due);
  if (!event) return undefined;
  const { scope, audience } = event;
  if (
    scope.kind === "account" &&
    (audience.kind !== "explicit" ||
      audience.principals.length !== 1 ||
      audience.principals[0] !== scope.id)
  )
    return undefined;
  return event;
}

export async function processNotifications(
  db: D1Database,
  policy: NotificationPolicy,
  rawOptions: DispatchOptions & { createdSince?: number },
  callbacks: {
    onDelivery?: (principalId: string) => void;
    onEventStatus?: (principalId: string, eventId: string) => void;
  } = {},
): Promise<DispatchReport> {
  const now = rawOptions.now ?? Date.now;
  const random = rawOptions.random ?? Math.random;
  const options: ResolvedDispatchOptions = {
    maxEvents: notificationDefaults.maxEvents,
    maxRecipients: notificationDefaults.maxRecipients,
    maxRecipientAttempts: notificationDefaults.maxRecipientAttempts,
    softBudgetMs: notificationDefaults.softBudgetMs,
    leaseMs: notificationDefaults.leaseMs,
    ...rawOptions,
    now,
    random,
  };
  const report: DispatchReport = {
    claimed: 0,
    delivered: 0,
    skipped: 0,
    failed: 0,
    retried: 0,
    recoveredLeases: 0,
  };
  const deadline = now() + options.softBudgetMs;
  let recipientAttempts = 0;
  const seen = new Set<string>();
  for (;;) {
    if (
      report.claimed >= options.maxEvents ||
      recipientAttempts >= options.maxRecipientAttempts ||
      now() >= deadline
    ) {
      return report;
    }
    const exclusion = seen.size
      ? ` AND id NOT IN (${[...seen].map(() => "?").join(",")})`
      : "";
    const since = rawOptions.createdSince;
    const recent = since === undefined ? "" : " AND created_at>=?";
    const due = (
      await db
        .prepare(
          `SELECT id,scope_kind,scope_id,payload,cursor,audience_complete,attempts,lease_token,lease_until,status
           FROM notification_events
           WHERE status IN ('pending','processing') AND next_retry<=? AND lease_until<=?${recent}${exclusion}
           ORDER BY CASE WHEN next_retry=0 THEN created_at ELSE next_retry END,created_at,id
           LIMIT 1`,
        )
        .bind(now(), now(), ...(since === undefined ? [] : [since]), ...seen)
        .all<EventRow & { status: string }>()
    ).results[0];
    if (!due) return report;
    if (
      due.status === "processing" ||
      (due.lease_until > 0 && due.lease_until < now())
    )
      report.recoveredLeases += 1;
    const token = `${options.workerId}:${Math.floor(random() * Number.MAX_SAFE_INTEGER).toString(36)}`;
    const claimed = await db
      .prepare(
        `UPDATE notification_events
         SET status='processing',lease_token=?,lease_until=?,attempts=attempts+1
         WHERE id=? AND status IN ('pending','processing') AND next_retry<=? AND lease_until<=?`,
      )
      .bind(token, now() + options.leaseMs, due.id, now(), now())
      .run();
    if ((claimed.meta.changes ?? 0) === 0) continue;
    report.claimed += 1;
    const used = await processEvent(
      db,
      policy,
      Math.min(
        options.maxRecipients,
        options.maxRecipientAttempts - recipientAttempts,
      ),
      deadline,
      now,
      random,
      due,
      token,
      report,
      callbacks,
    );
    recipientAttempts += used;
    seen.add(due.id);
  }
}

async function processEvent(
  db: D1Database,
  policy: NotificationPolicy,
  maxRecipients: number,
  deadline: number,
  now: () => number,
  random: () => number,
  due: EventRow,
  token: string,
  report: DispatchReport,
  callbacks: {
    onDelivery?: (principalId: string) => void;
    onEventStatus?: (principalId: string, eventId: string) => void;
  },
): Promise<number> {
  const local: DispatchReport = {
    claimed: 0,
    delivered: 0,
    skipped: 0,
    failed: 0,
    retried: 0,
    recoveredLeases: 0,
  };
  const event = readEvent(due);
  const notifyStatus = () => {
    if (event?.actor.kind !== "user" || !event.actor.id) return;
    try {
      callbacks.onEventStatus?.(event.actor.id, due.id);
    } catch {
      // Status hints cannot affect a committed dispatch update.
    }
  };
  const markFailed = async (message: string, at: number) => {
    const failed = await db
      .prepare(
        `UPDATE notification_events
         SET status='failed',error=?,lease_token=NULL,lease_until=0
         WHERE id=? AND lease_token=? AND lease_until>?`,
      )
      .bind(message, due.id, token, at)
      .run();
    const updated = failed.meta.changes ?? 0;
    report.failed += updated;
    if (updated) notifyStatus();
  };
  const startedAt = now();
  if (!event || (event.expiresAt !== null && event.expiresAt <= startedAt)) {
    await markFailed(
      event ? "Event expired before delivery" : "Invalid event payload",
      startedAt,
    );
    return 0;
  }
  const eventDeadline = Math.min(deadline, event.expiresAt ?? deadline);
  const delivered = new Set(
    (
      await db
        .prepare(
          "SELECT recipient_id FROM notification_deliveries WHERE event_id=?",
        )
        .bind(due.id)
        .all<{ recipient_id: string }>()
    ).results.map((row) => row.recipient_id),
  );
  const retries = new Map(
    (
      await db
        .prepare(
          "SELECT recipient_id,attempts,next_retry,status FROM notification_recipient_retries WHERE event_id=?",
        )
        .bind(due.id)
        .all<RetryRow>()
    ).results.map((row) => [row.recipient_id, row] as const),
  );
  const scope = {
    kind: due.scope_kind,
    id: due.scope_id,
  } as NoticeEventInput["scope"];
  const statements: D1PreparedStatement[] = [];
  const newDeliveries: string[] = [];
  const newWaits: number[] = [];
  const clearedRetries: string[] = [];
  const clearRetry = (recipient: string) => {
    retries.delete(recipient);
    clearedRetries.push(recipient);
  };
  let usedAttempts = 0;
  let after: string | null = due.cursor;
  const retryOnly = due.audience_complete === 1;
  let exhausted = false;
  let audienceRetryAt: number | null = null;
  audience: while (usedAttempts < maxRecipients && now() < eventDeadline) {
    let page: RecipientPage;
    try {
      page = await resolveAudienceRecipients(
        db,
        policy,
        event,
        after,
        Math.min(100, maxRecipients - usedAttempts),
      );
    } catch {
      audienceRetryAt = now() + backoffMs(0, random);
      local.retried += 1;
      break;
    }
    if (retries.size) {
      const recipients = new Set(page.ids);
      // A missing recipient in the range covered by this page left the audience.
      for (const [recipient, retry] of retries) {
        if (
          retry.status === "pending" &&
          (after === null || recipient > after) &&
          (page.nextCursor === null || recipient <= page.nextCursor) &&
          !recipients.has(recipient)
        )
          clearRetry(recipient);
      }
    }
    for (const recipient of page.ids) {
      if (now() >= eventDeadline) break audience;
      after = recipient;
      usedAttempts += 1;
      const retry = retries.get(recipient);
      if (retryOnly && !retry) continue;
      const isSender =
        event.actor.kind === "user" && event.actor.id === recipient;
      if (delivered.has(recipient) || isSender) {
        if (retry?.status === "pending") clearRetry(recipient);
        if (isSender && !delivered.has(recipient)) local.skipped += 1;
        continue;
      }
      if (retry?.status === "failed") continue;
      if (retry && retry.next_retry > now()) continue;
      let readable = false;
      try {
        readable =
          (await policy.canReadScope(recipient, scope)) &&
          (await policy.canReadSource(recipient, scope, event.source));
      } catch (error) {
        const wait = recordRetry(
          statements,
          db,
          due.id,
          recipient,
          retry,
          now,
          random,
          error,
          local,
        );
        retries.delete(recipient);
        if (wait !== null) newWaits.push(wait);
        continue;
      }
      if (retry) clearRetry(recipient);
      if (!readable) {
        local.skipped += 1;
        continue;
      }
      statements.push(
        db
          .prepare(
            `INSERT INTO notification_deliveries(id,event_id,scope_kind,scope_id,recipient_id,created_at)
             VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
          )
          .bind(
            `dlv_${due.id}_${recipient}`,
            due.id,
            scope.kind,
            scope.id,
            recipient,
            now(),
          ),
      );
      delivered.add(recipient);
      newDeliveries.push(recipient);
      local.delivered += 1;
    }
    after = page.nextCursor;
    if (after === null) {
      exhausted = true;
      break;
    }
  }
  if (clearedRetries.length) {
    statements.push(
      db
        .prepare(
          `DELETE FROM notification_recipient_retries WHERE event_id=?
         AND recipient_id IN (SELECT value FROM ${boundTextArrayRows(db)})`,
        )
        .bind(due.id, JSON.stringify(clearedRetries)),
    );
  }
  const pendingWaits: number[] = [...newWaits];
  for (const retry of retries.values()) {
    if (retry.status === "pending") pendingWaits.push(retry.next_retry);
  }
  const done = exhausted && pendingWaits.length === 0;
  const retryAt = done
    ? 0
    : (audienceRetryAt ?? (exhausted ? Math.min(...pendingWaits) : now()));
  statements.push(
    db
      .prepare(
        `UPDATE notification_events SET status=?,cursor=?,audience_complete=?,next_retry=?,error=?,lease_token=NULL,lease_until=0 WHERE id=?`,
      )
      .bind(
        done ? "completed" : "pending",
        after,
        retryOnly || exhausted ? 1 : 0,
        retryAt,
        audienceRetryAt === null ? null : "Audience lookup failed",
        due.id,
      ),
  );
  const committingAt = now();
  if (event.expiresAt !== null && event.expiresAt <= committingAt) {
    await markFailed("Event expired before delivery", committingAt);
    return usedAttempts;
  }
  const lease = guard(
    db,
    "SELECT EXISTS(SELECT 1 FROM notification_events WHERE id=? AND lease_token=? AND lease_until>?)",
    [due.id, token, committingAt],
  );
  try {
    await db.batch([lease.start, ...statements, lease.end]);
  } catch (error) {
    if (String(error).includes("studio_write_guards")) return usedAttempts;
    throw error;
  }
  for (const principalId of newDeliveries) {
    try {
      callbacks.onDelivery?.(principalId);
    } catch {
      // A delivery hint cannot roll back a committed notification.
    }
  }
  notifyStatus();
  report.delivered += local.delivered;
  report.skipped += local.skipped;
  report.failed += local.failed;
  report.retried += local.retried;
  return usedAttempts;
}

function recordRetry(
  statements: D1PreparedStatement[],
  db: D1Database,
  eventId: string,
  recipient: string,
  retry: RetryRow | undefined,
  now: () => number,
  random: () => number,
  error: unknown,
  report: DispatchReport,
): number | null {
  const attempts = (retry?.attempts ?? 0) + 1;
  const message = error instanceof Error ? error.message : String(error);
  if (attempts >= MAX_RETRIES) {
    statements.push(
      db
        .prepare(
          `INSERT INTO notification_recipient_retries(event_id,recipient_id,attempts,next_retry,error,status)
           VALUES (?,?,?,?,?,'failed')
           ON CONFLICT(event_id,recipient_id) DO UPDATE SET attempts=?,next_retry=?,error=?,status='failed'`,
        )
        .bind(
          eventId,
          recipient,
          attempts,
          now(),
          message.slice(0, 500),
          attempts,
          now(),
          message.slice(0, 500),
        ),
    );
    report.failed += 1;
    return null;
  }
  const wait = backoffMs(attempts - 1, random);
  statements.push(
    db
      .prepare(
        `INSERT INTO notification_recipient_retries(event_id,recipient_id,attempts,next_retry,error,status)
         VALUES (?,?,?,?,?,'pending')
         ON CONFLICT(event_id,recipient_id) DO UPDATE SET attempts=?,next_retry=?,error=?,status='pending'`,
      )
      .bind(
        eventId,
        recipient,
        attempts,
        now() + wait,
        message.slice(0, 500),
        attempts,
        now() + wait,
        message.slice(0, 500),
      ),
  );
  report.retried += 1;
  return now() + wait;
}
