import {
  CollectionEventOutbox,
  RECOVERY_WINDOW_MS,
  reviewableEventParams,
  reviewableEventSql,
} from "@savia/studio-server/collection-event-outbox";
import type { SaviaFlowsOptions } from "../routes/savia-flows";
import { signCollectionEvent } from "./protocol";

export const flowManagerRoles = new Set([
  "agency_admin",
  "tenant_admin",
  "owner",
  "admin",
]);
export type CollectionOperator = {
  tenant: string;
  principalId: string;
  platform: boolean;
};

// Check persisted authority again inside the single statement that claims
// the event. A session alone must not outlive a membership or role change.
const currentOperatorSql = `SELECT 1 FROM identity_principal p
  JOIN tenants t ON t.id=? AND t.is_active=1
  LEFT JOIN identity_tenant_membership m ON m.principal_id=p.id AND m.tenant_id=t.id AND m.is_active=1
  LEFT JOIN identity_global_role g ON g.principal_id=p.id AND g.role='platform_admin'
  WHERE p.id=? AND p.is_active=1 AND (
    (t.kind='commercial' AND m.role IN (?,?,?,?)) OR
    (?=1 AND g.role='platform_admin' AND (t.kind='commercial' OR (t.kind='platform' AND t.id=0)))
  )`;
function operatorParams(operator: CollectionOperator) {
  return [
    Number(operator.tenant.slice("tenant:".length)),
    operator.principalId,
    ...flowManagerRoles,
    Number(operator.platform),
  ];
}
export async function currentCollectionOperator(
  db: D1Database,
  operator: CollectionOperator,
) {
  return Boolean(
    await db
      .prepare(currentOperatorSql)
      .bind(...operatorParams(operator))
      .first(),
  );
}

export function recoveryBridge(options: SaviaFlowsOptions) {
  const secret = options.bridgeSecret?.trim();
  if (
    !options.service ||
    !secret ||
    new TextEncoder().encode(secret).length < 32
  )
    return;
  return { secret, service: options.service };
}

type Outcome = "blocked" | "unconfirmed" | "delivered";
type Bridge = NonNullable<ReturnType<typeof recoveryBridge>>;

async function reviewedDelivery(
  bridge: Bridge,
  event: NonNullable<Awaited<ReturnType<CollectionEventOutbox["get"]>>>,
): Promise<Outcome> {
  const body = JSON.stringify({
    ...event,
    before: null,
    after: null,
    changedFields: [],
  });
  const token = await signCollectionEvent(
    body,
    event.tenant,
    event.id,
    bridge.secret,
    "recovery",
  );
  const response = await bridge.service.fetch(
    new Request(
      "https://savia-flows.internal/internal/savia/collection-events/recover",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-savia-flows-event": token,
        },
        body,
        // Treat redirects as unconfirmed and keep the signed body on this service.
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      },
    ),
  );
  if (response.status === 409) return "blocked";
  if (response.status !== 200) return "unconfirmed";
  const result = (await response.json()) as {
    recovered?: boolean;
    accepted?: number;
  };
  return result?.recovered === true &&
    Number.isSafeInteger(result.accepted) &&
    result.accepted! > 0
    ? "delivered"
    : "unconfirmed";
}

/**
 * A human review can issue one specifically signed wake-up. Keep the event
 * failed and outside normal dispatch until Flows confirms safe handling.
 * Losing a response, a process, or the final write cannot release the claim.
 */
export async function recoverCollectionEvent(
  db: D1Database,
  bridge: Bridge,
  operator: CollectionOperator,
  eventId: string,
  reason: string,
): Promise<Outcome> {
  const event = await new CollectionEventOutbox(db).get(
    eventId,
    operator.tenant,
  );
  if (!event) return "blocked";
  const now = Date.now();
  const occurred = Date.parse(event.timestamp);
  if (
    !Number.isFinite(occurred) ||
    occurred > now ||
    occurred < now - RECOVERY_WINDOW_MS
  )
    return "blocked";
  const claim = await db
    .prepare(
      `INSERT INTO savia_flows_collection_recoveries(event_id,tenant_id,operator_id,reason,outcome,created_at)
     SELECT e.id,e.tenant_id,?,?,'started',? FROM savia_flows_collection_event_outbox e
     WHERE e.id=? AND e.tenant_id=? AND ${reviewableEventSql}
       AND EXISTS (${currentOperatorSql})
     ON CONFLICT(event_id) DO NOTHING RETURNING event_id`,
    )
    .bind(
      operator.principalId,
      reason,
      now,
      event.id,
      operator.tenant,
      ...reviewableEventParams(now),
      ...operatorParams(operator),
    )
    .first();
  if (!claim) return "blocked";
  const outcome = await reviewedDelivery(bridge, event).catch(
    () => "unconfirmed" as const,
  );
  const finished = Date.now();
  const completion = db
    .prepare(
      `UPDATE savia_flows_collection_recoveries SET outcome=?,finished_at=?
     WHERE event_id=? AND tenant_id=? AND outcome='started'`,
    )
    .bind(outcome, finished, eventId, operator.tenant);
  const statements = [completion];
  if (outcome === "delivered")
    statements.push(
      db
        .prepare(
          `UPDATE savia_flows_collection_event_outbox
     SET status='delivered',delivered_at=?,last_error=NULL
     WHERE id=? AND tenant_id=? AND status='failed' AND lease_token IS NULL`,
        )
        .bind(finished, eventId, operator.tenant),
    );
  const results = await db.batch(statements);
  return results.every((r) => r.meta.changes === 1) ? outcome : "unconfirmed";
}
