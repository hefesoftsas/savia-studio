import { dispatchInbox, runScheduledNotifications } from "../notifications";
import {
  createRealtimeHubClient,
  type RealtimeHubClient,
} from "../realtime/hub-client";
import { deliverWebPush, type PushConfiguration } from "./delivery";

// This name is outside the set of user-addressable realtime rooms. One
// hibernating instance coordinates all batches without a periodic timer.
export const pushRoom = "internal:web-push";

export function mayCreateNotices(request: Request) {
  if (!["POST", "PATCH", "PUT", "DELETE"].includes(request.method))
    return false;
  const path = new URL(request.url).pathname;
  if (path.startsWith("/api/notifications/"))
    return path.startsWith("/api/notifications/admin/");
  return (
    !path.startsWith("/api/realtime/") && !path.startsWith("/v1/realtime/")
  );
}

export async function wakeWebPush(
  db: D1Database,
  namespace: DurableObjectNamespace,
) {
  // Record writes can create notices in a database trigger. Use installation
  // time as the inbox cutoff so opting out on the last device never stops
  // in-app delivery. Device-specific consent is enforced by the outbox.
  const pending = await db
    .prepare(
      `SELECT 1 AS ready WHERE EXISTS (SELECT 1 FROM web_push_outbox)
      OR EXISTS (
        SELECT 1 FROM notification_events WHERE status IN ('pending','processing')
        AND created_at >= (SELECT created_at FROM web_push_identity WHERE id='installation'))`,
    )
    .first();
  if (!pending) return;
  const target = namespace.get(namespace.idFromName(pushRoom));
  const response = await target.fetch(
    "https://realtime.internal/wake-notifications",
    { method: "POST" },
  );
  if (!response.ok) throw new Error("Web Push dispatcher unavailable");
}

type AlarmStorage = Pick<DurableObjectStorage, "getAlarm" | "setAlarm">;

export async function scheduleWebPush(
  storage: AlarmStorage,
  when = Date.now() + 500,
) {
  const scheduled = await storage.getAlarm();
  if (scheduled === null || scheduled > when) await storage.setAlarm(when);
}

export async function runWebPushAlarm(
  db: D1Database,
  namespace: DurableObjectNamespace,
  storage: AlarmStorage,
  config: PushConfiguration,
) {
  if (
    !config.secret ||
    config.secret.length < 32 ||
    !config.publicOrigin?.startsWith("https://")
  )
    return;
  const since = await db
    .prepare(
      "SELECT created_at AS since FROM web_push_identity WHERE id='installation'",
    )
    .first<number>("since");
  if (since === null) return;
  await dispatchInbox(db, createRealtimeHubClient(namespace), since);
  await deliverWebPush(db, config);
  const next = await db
    .prepare(
      `SELECT MIN(CASE WHEN lease_until>next_retry THEN lease_until ELSE next_retry END) AS due
      FROM (
        SELECT next_retry,lease_until FROM notification_events
        WHERE status IN ('pending','processing') AND created_at>=?
        UNION ALL
        SELECT next_retry,lease_until FROM web_push_outbox
      ) AS remaining`,
    )
    .bind(since)
    .first<number>("due");
  if (next !== null)
    await scheduleWebPush(storage, Math.max(Date.now() + 1000, next));
}

export async function runScheduledInboxAndPush(
  db: D1Database,
  realtime: RealtimeHubClient,
  config: PushConfiguration,
) {
  const report = await runScheduledNotifications(db, realtime);
  try {
    await deliverWebPush(db, config);
  } catch {
    console.warn("Unable to process device notifications");
  }
  return report;
}
