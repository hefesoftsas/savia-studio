import type { SaviaCollectionEvent } from "@savia/studio-shared/savia-flows";
import { and, eq, gt, lte, or } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { jwtVerify } from "jose";
import type { ApiContext } from "../context";
import {
  createDatabase,
  getOrganizationBillingInfo,
  resolveOrganizationBillingOptions,
  saviaCollectionAdmissions,
  saviaCollectionTriggers,
  workflows,
} from "../db";
import {
  callSaviaCollections,
  SaviaCollectionHostError,
} from "../nodes/savia/collection-client";
import { WorkflowExecutor } from "../services/workflow-executor";
import { enqueueSaviaCollectionEventBatch } from "../services/collection-event-batches";
import { WorkflowStore } from "../stores/workflow-store";
import {
  matchesSaviaCollectionSubscription,
  type SaviaCollectionSubscription,
} from "./savia-collection-trigger";

export const saviaCollectionEventRoutes = new Hono<ApiContext>();
const INLINE_ADMISSION_LEASE_MS = 60_000;

const NORMAL_AUDIENCE = "savia-flows-collection-events";
const RECOVERY_AUDIENCE = "savia-flows-collection-event-recovery";
const RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000;

saviaCollectionEventRoutes.post("/", (c) => handleCollectionEvent(c, false));
saviaCollectionEventRoutes.post("/recover", async (c) => {
  try {
    return await handleCollectionEvent(c, true);
  } catch {
    console.error("Savia event recovery could not be completed");
    return c.json(
      { error: "Savia event recovery is temporarily unavailable" },
      503,
    );
  }
});

async function handleCollectionEvent(
  c: Context<ApiContext>,
  recovery: boolean,
) {
  const secret = c.env.SAVIA_FLOWS_BRIDGE_SECRET;
  if (!secret || new TextEncoder().encode(secret).byteLength < 32) {
    return c.json({ error: "Savia collection events are unavailable" }, 503);
  }
  const token = c.req.header("x-savia-flows-event");
  if (!token) return c.json({ error: "Event signature required" }, 401);

  const rawBody = await readBoundedBody(c.req.raw, 1024 * 1024);
  if (rawBody === null)
    return c.json({ error: "Savia collection event is too large" }, 413);
  let event: SaviaCollectionEvent;
  try {
    event = await verifySaviaCollectionEvent(
      token,
      rawBody,
      secret,
      recovery ? RECOVERY_AUDIENCE : NORMAL_AUDIENCE,
    );
  } catch {
    return c.json({ error: "Invalid Savia collection event signature" }, 401);
  }

  if (recovery) {
    const age = Date.now() - Date.parse(event.timestamp);
    if (age < 0 || age > RECOVERY_WINDOW_MS)
      return c.json(
        { error: "Savia event is outside the recovery window" },
        409,
      );
    const existing = await c.env.DB.prepare(
      "SELECT 1 FROM savia_collection_admissions WHERE event_id = ? LIMIT 1",
    )
      .bind(event.id)
      .first();
    if (existing)
      return c.json({ error: "Savia event already has an admission" }, 409);
  }

  const db = createDatabase(c.env.DB);
  const subscriptions = await db
    .select({
      workflowId: saviaCollectionTriggers.workflowId,
      principalId: saviaCollectionTriggers.principalId,
      config: saviaCollectionTriggers.config,
      createdAt: saviaCollectionTriggers.createdAt,
      organizationId: saviaCollectionTriggers.organizationId,
      enabled: workflows.enabled,
      workflowTrigger: workflows.trigger,
    })
    .from(saviaCollectionTriggers)
    .innerJoin(workflows, eq(saviaCollectionTriggers.workflowId, workflows.id))
    .where(
      and(
        eq(saviaCollectionTriggers.organizationId, event.tenant),
        eq(saviaCollectionTriggers.active, true),
      ),
    );

  // Reserve all qualifying receipts in one serialized statement. The global
  // absence check and inserts must share a transaction, including across
  // concurrent recovery requests. A normal delivery can only claim its own
  // pending or expired receipt, so fresh processing receipts remain ours.
  let recoveryReceipts: Map<string, string> | undefined;
  const recoveryClaimTime = Date.now();
  if (recovery) {
    const candidates = [];
    for (const subscription of subscriptions) {
      const config = JSON.parse(
        subscription.config,
      ) as SaviaCollectionSubscription;
      if (
        !subscription.enabled ||
        subscription.workflowTrigger !== "savia_collection_event" ||
        subscription.createdAt.getTime() > Date.parse(event.timestamp) ||
        !matchesSaviaCollectionSource(event, config)
      )
        continue;
      candidates.push({
        workflowId: subscription.workflowId,
        principalId: subscription.principalId,
        config: subscription.config,
        createdAt: subscription.createdAt.getTime(),
        executionId: `savia-${await shortHash(`${event.id}:${subscription.workflowId}`)}`,
        status:
          config.batchWindowSeconds === 60
            ? "recovery_reserved"
            : "recovery_processing",
      });
    }
    if (!candidates.length)
      return c.json({ error: "No qualifying Savia subscription" }, 409);
    const reserved = await c.env.DB.prepare(
      `
      WITH allowed AS MATERIALIZED (
        SELECT 1 WHERE NOT EXISTS (
          SELECT 1 FROM savia_collection_admissions WHERE event_id = ?
        )
      )
      INSERT INTO savia_collection_admissions
        (event_id, workflow_id, execution_id, status, updated_at)
      SELECT ?, t.workflow_id, json_extract(candidate.value, '$.executionId'),
        json_extract(candidate.value, '$.status'), ?
      FROM json_each(?) AS candidate
      JOIN savia_collection_triggers AS t
        ON t.workflow_id = json_extract(candidate.value, '$.workflowId')
       AND t.principal_id = json_extract(candidate.value, '$.principalId')
       AND t.config = json_extract(candidate.value, '$.config')
       AND t.created_at = json_extract(candidate.value, '$.createdAt')
       AND t.created_at <= ? AND t.active = 1 AND t.organization_id = ?
      JOIN workflows AS w ON w.id = t.workflow_id
       AND w.organization_id = t.organization_id AND w.enabled = 1
       AND w.trigger = 'savia_collection_event'
      CROSS JOIN allowed
      RETURNING workflow_id, execution_id
    `,
    )
      .bind(
        event.id,
        event.id,
        recoveryClaimTime,
        JSON.stringify(candidates),
        Date.parse(event.timestamp),
        event.tenant,
      )
      .all<{ workflow_id: string; execution_id: string }>();
    if (!reserved.results.length)
      return c.json(
        {
          error:
            "Savia event is already admitted or has no qualifying subscription",
        },
        409,
      );
    recoveryReceipts = new Map(
      reserved.results.map((row) => [row.workflow_id, row.execution_id]),
    );
  }

  let accepted = 0;
  let retryExpiredAdmission = false;
  for (const subscription of subscriptions) {
    if (recoveryReceipts && !recoveryReceipts.has(subscription.workflowId))
      continue;
    const config = JSON.parse(
      subscription.config,
    ) as SaviaCollectionSubscription;
    if ((config.batchWindowSeconds ?? 0) === 60) {
      // The wakeup carries routing metadata. Field filters need the event
      // projected under the subscription owner's permissions at flush time.
      if (
        !matchesSaviaCollectionSource(event, config) ||
        Date.parse(event.timestamp) < subscription.createdAt.getTime()
      ) {
        accepted += 1;
        continue;
      }
      const queued = await enqueueSaviaCollectionEventBatch(
        c.env,
        event,
        {
          workflowId: subscription.workflowId,
          organizationId: event.tenant,
          principalId: subscription.principalId,
          configCreatedAt: subscription.createdAt,
        },
        undefined,
        recovery,
      );
      if (["queued", "accepted", "skipped"].includes(queued.status)) {
        accepted += 1;
        continue;
      }
      if (queued.status === "too-large") {
        if (recovery)
          return c.json(
            { error: "Savia event recovery could not be completed" },
            503,
          );
        return c.json(
          {
            error:
              "Savia collection event receipt metadata exceeds the 16 KiB batch limit",
          },
          413,
        );
      }
      return c.json(
        {
          error:
            queued.status === "backpressure"
              ? "Savia collection event batch capacity is full; retry delivery later"
              : queued.status === "wakeup-unavailable"
                ? "Savia collection batch queue is unavailable; retry delivery later"
                : "Savia event admission is already in progress",
        },
        503,
      );
    }

    const executionId = `savia-${await shortHash(`${event.id}:${subscription.workflowId}`)}`;
    const admissionScope = and(
      eq(saviaCollectionAdmissions.eventId, event.id),
      eq(saviaCollectionAdmissions.workflowId, subscription.workflowId),
    );
    const now = new Date();
    let admission: { executionId: string };
    let claimTime: Date;
    if (recoveryReceipts) {
      admission = {
        executionId: recoveryReceipts.get(subscription.workflowId)!,
      };
      claimTime = new Date(recoveryClaimTime);
    } else {
      await db
        .insert(saviaCollectionAdmissions)
        .values({
          eventId: event.id,
          workflowId: subscription.workflowId,
          executionId,
          status: "pending",
          updatedAt: now,
        })
        .onConflictDoNothing();
      const [existingAdmission] = await db
        .select()
        .from(saviaCollectionAdmissions)
        .where(admissionScope)
        .limit(1);
      if (!existingAdmission)
        return c.json(
          { error: "Could not persist Savia event admission" },
          503,
        );
      if (
        existingAdmission.status === "accepted" ||
        existingAdmission.status === "skipped"
      ) {
        accepted += 1;
        continue;
      }
      // A delivery may be redelivered after a manager changed the batching mode.
      // The durable queued receipt owns it; never switch it into inline execution.
      if (existingAdmission.status === "queued") {
        accepted += 1;
        continue;
      }
      claimTime = new Date();
      const claimed = await db
        .update(saviaCollectionAdmissions)
        .set({ status: "processing", updatedAt: claimTime })
        .where(
          and(
            admissionScope,
            or(
              eq(saviaCollectionAdmissions.status, "pending"),
              and(
                eq(saviaCollectionAdmissions.status, "processing"),
                lte(
                  saviaCollectionAdmissions.updatedAt,
                  new Date(claimTime.getTime() - INLINE_ADMISSION_LEASE_MS),
                ),
              ),
            ),
          ),
        )
        .returning({ executionId: saviaCollectionAdmissions.executionId });
      if (!claimed.length)
        return c.json(
          { error: "Savia event admission is already in progress" },
          503,
        );
      admission = existingAdmission;
    }

    const setOwnedStatus = async (
      status: "processing" | "pending" | "skipped" | "accepted",
    ) => {
      const updatedAt = new Date();
      const [owned] = await db
        .update(saviaCollectionAdmissions)
        .set({
          status:
            recovery && status === "processing"
              ? "recovery_processing"
              : status,
          updatedAt,
        })
        .where(
          and(
            admissionScope,
            eq(
              saviaCollectionAdmissions.status,
              recovery ? "recovery_processing" : "processing",
            ),
            eq(saviaCollectionAdmissions.updatedAt, claimTime),
            gt(
              saviaCollectionAdmissions.updatedAt,
              new Date(updatedAt.getTime() - INLINE_ADMISSION_LEASE_MS),
            ),
          ),
        )
        .returning({ eventId: saviaCollectionAdmissions.eventId });
      if (!owned) retryExpiredAdmission = true;
      else claimTime = updatedAt;
      return Boolean(owned);
    };

    const skip = async () => {
      if (await setOwnedStatus("skipped")) accepted += 1;
    };

    if (
      !subscription.enabled ||
      subscription.workflowTrigger !== "savia_collection_event"
    ) {
      await skip();
      continue;
    }
    if (!matchesSaviaCollectionSource(event, config)) {
      await skip();
      continue;
    }
    // Events already queued before enable are not retroactively admitted.
    if (Date.parse(event.timestamp) < subscription.createdAt.getTime()) {
      await skip();
      continue;
    }

    let projected: SaviaCollectionEvent;
    try {
      const authorized = await callSaviaCollections<{
        event: SaviaCollectionEvent;
        authorized: true;
      }>(
        c.env,
        { action: "authorize-event", eventId: event.id },
        {
          principalId: subscription.principalId,
          tenant: event.tenant,
          workflowId: subscription.workflowId,
        },
      );
      projected = authorized.event;
      if (!authorized.authorized || !projected) {
        await skip();
        continue;
      }
    } catch (error) {
      if (isTerminalSaviaAuthorizationSkip(error)) {
        await skip();
        continue;
      }
      console.error("Savia event authorization failed");
      if (!recovery) await setOwnedStatus("pending");
      return c.json(
        { error: "Savia event authorization is temporarily unavailable" },
        503,
      );
    }
    if (
      !matchesSaviaCollectionSubscription(
        projected,
        config,
        event.tenant,
        subscription.workflowId,
      )
    ) {
      await skip();
      continue;
    }

    try {
      const billingInfo = await getOrganizationBillingInfo(db, event.tenant);
      if (!billingInfo)
        throw new Error("Organization billing info is unavailable");

      const store = new WorkflowStore(c.env);
      const saved = await store.getWithData(
        subscription.workflowId,
        event.tenant,
      );
      // A subscription or graph can change while authorization is in flight. Re-read
      // both immediately before admission, and use the current saved graph.
      const [current] = await db
        .select()
        .from(saviaCollectionTriggers)
        .where(
          and(
            eq(saviaCollectionTriggers.workflowId, subscription.workflowId),
            eq(saviaCollectionTriggers.active, true),
          ),
        )
        .limit(1);
      if (
        !current ||
        current.organizationId !== event.tenant ||
        Date.parse(event.timestamp) < current.createdAt.getTime() ||
        !saved?.enabled ||
        saved.data.trigger !== "savia_collection_event" ||
        !saved.data.nodes.some((node) => node.type === "savia-collection-event")
      ) {
        await skip();
        continue;
      }
      const currentConfig = JSON.parse(
        current.config,
      ) as SaviaCollectionSubscription;
      if (!matchesSaviaCollectionSource(event, currentConfig)) {
        await skip();
        continue;
      }
      if (
        !matchesSaviaCollectionSubscription(
          projected,
          currentConfig,
          event.tenant,
          subscription.workflowId,
        )
      ) {
        await skip();
        continue;
      }
      // Reauthorize under the latest configuring principal if the manager changed
      // the subscription while this event was being admitted.
      let currentProjected = projected;
      if (current.principalId !== subscription.principalId) {
        try {
          const refreshed = await callSaviaCollections<{
            event: SaviaCollectionEvent;
            authorized: true;
          }>(
            c.env,
            { action: "authorize-event", eventId: event.id },
            {
              principalId: current.principalId,
              tenant: event.tenant,
              workflowId: subscription.workflowId,
            },
          );
          currentProjected = refreshed.event;
        } catch (error) {
          if (isTerminalSaviaAuthorizationSkip(error)) {
            await skip();
            continue;
          }
          throw error;
        }
      }
      if (
        !matchesSaviaCollectionSubscription(
          currentProjected,
          currentConfig,
          event.tenant,
          subscription.workflowId,
        )
      ) {
        await skip();
        continue;
      }
      if (!(await setOwnedStatus("processing"))) continue;
      const started = await WorkflowExecutor.execute({
        workflow: saved.data,
        userId: current.principalId,
        organizationId: event.tenant,
        ...resolveOrganizationBillingOptions(billingInfo),
        saviaCollectionEvent: currentProjected,
        executionId: admission.executionId,
        env: c.env,
      });
      if (started.execution.admissionRejected) {
        throw new Error(
          started.execution.error ??
            "Workflow execution was rejected by policy",
        );
      }
      if (await setOwnedStatus("accepted")) accepted += 1;
    } catch (error) {
      console.error("Savia workflow admission failed");
      if (!recovery) await setOwnedStatus("pending");
      return c.json(
        { error: "Savia workflow admission is temporarily unavailable" },
        503,
      );
    }
  }

  if (retryExpiredAdmission)
    return c.json({ error: "Savia event admission lease expired" }, 503);
  return recovery
    ? c.json({ recovered: true, accepted })
    : c.json({ accepted });
}

export function isTerminalSaviaAuthorizationSkip(error: unknown): boolean {
  return (
    error instanceof SaviaCollectionHostError &&
    [403, 404, 422].includes(error.status)
  );
}

export function matchesSaviaCollectionSource(
  event: SaviaCollectionEvent,
  subscription: SaviaCollectionSubscription,
): boolean {
  return (
    event.collection === subscription.collection &&
    subscription.operations.includes(event.operation)
  );
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function shortHash(value: string): Promise<string> {
  return (await sha256(value)).slice(0, 40);
}

function isCollectionEvent(value: unknown): value is SaviaCollectionEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  return (
    typeof event.id === "string" &&
    typeof event.tenant === "string" &&
    typeof event.collection === "string" &&
    typeof event.recordId === "string" &&
    typeof event.timestamp === "string" &&
    Array.isArray(event.changedFields) &&
    typeof event.operation === "string" &&
    ["created", "updated", "deleted", "restored"].includes(event.operation)
  );
}

export async function verifySaviaCollectionEvent(
  token: string,
  rawBody: string,
  secret: string,
  audience: typeof NORMAL_AUDIENCE | typeof RECOVERY_AUDIENCE = NORMAL_AUDIENCE,
): Promise<SaviaCollectionEvent> {
  const verified = await jwtVerify(token, new TextEncoder().encode(secret), {
    issuer: "savia",
    audience,
    algorithms: ["HS256"],
    maxTokenAge: "30s",
  });
  if (verified.payload.aud !== audience)
    throw new Error("Invalid event audience");
  const nowSeconds = Math.floor(Date.now() / 1000);
  const issuedAt = verified.payload.iat;
  const expiresAt = verified.payload.exp;
  if (
    typeof issuedAt !== "number" ||
    typeof expiresAt !== "number" ||
    expiresAt <= issuedAt ||
    expiresAt - issuedAt > 30 ||
    issuedAt > nowSeconds + 5
  ) {
    throw new Error("Invalid event token lifetime");
  }
  const digest = await sha256(rawBody);
  if (
    verified.payload.bodyDigest !== digest ||
    typeof verified.payload.tenant !== "string" ||
    typeof verified.payload.eventId !== "string"
  )
    throw new Error("Event token/body mismatch");
  const event = JSON.parse(rawBody) as SaviaCollectionEvent;
  if (
    event.id !== verified.payload.eventId ||
    event.tenant !== verified.payload.tenant
  ) {
    throw new Error("Event token/body mismatch");
  }
  if (
    !isCollectionEvent(event) ||
    !Number.isFinite(Date.parse(event.timestamp))
  )
    throw new Error("Invalid collection event");
  return event;
}

async function readBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<string | null> {
  const statedLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(statedLength) && statedLength > maxBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
}
