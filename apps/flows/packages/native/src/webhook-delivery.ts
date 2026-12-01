import type {
  WorkflowContext,
  WorkflowNode,
} from "@savia/studio-shared/workflows";
import { resolveWorkflowValue } from "@savia/studio-shared/workflows";
import { retryDatabaseConflicts } from "@savia/db/errors";
import { HTTPException } from "hono/http-exception";
import type { ExecutionRow } from "./repository";
import {
  WebhookDestinationRepository,
  type WebhookDependencies,
} from "./webhook-destinations";
import { sendWorkflowWebhook } from "./webhook-transport";
import {
  CONTEXT_TOO_LARGE,
  exceedsUtf8Limit,
  MAX_WORKFLOW_CONTEXT_BYTES,
} from "./limits";
import { webhookHash } from "./webhook-endpoints";
import { guard, transaction } from "@savia/studio-server/services";
import { fail } from "@savia/studio-server/context";
type Delivery = {
  payload: string;
  stable_key: string;
  attempt_count: number;
  generation_attempts: number;
};
type WebhookCheckpoint = {
  sequence: number;
  status: number | null;
  output: unknown;
  error: string | null;
  retryAt: number | null;
  recorded?: true;
};
type WebhookNode = Extract<WorkflowNode, { type: "webhook" }>;
type WebhookConfirmation = {
  sequence: number;
  status: number;
  output: string | null;
};

export async function validateWebhookStep(
  db: D1Database,
  run: ExecutionRow,
  node: WebhookNode,
) {
  const accepted = await db
    .prepare(
      "SELECT sequence,status,output FROM workflow_webhook_attempts WHERE workspace_id=? AND execution_id=? AND node_id=? AND finished_at IS NOT NULL AND status>=200 AND status<300 ORDER BY sequence LIMIT 1",
    )
    .bind(run.workspace_id, run.id, node.id)
    .first<WebhookConfirmation>();
  if (!accepted)
    await new WebhookDestinationRepository(db, run.workspace_id).validate(
      node.destinationId,
      node.destinationRevision,
    );
  return accepted;
}

export async function executeWebhookNode(
  db: D1Database,
  run: ExecutionRow,
  node: WebhookNode,
  context: WorkflowContext,
  token: string,
  now: number,
  dependencies: WebhookDependencies,
  accepted: WebhookConfirmation | null,
) {
  const scoped = [run.workspace_id, run.id, node.id];
  const leaseQuery =
    "SELECT 1 FROM workflow_executions WHERE workspace_id=? AND id=? AND lease_token=? AND status='running' AND lease_until>?";
  const leaseArgs = () => [run.workspace_id, run.id, token, Date.now()];
  const fencing = () => guard(db, `SELECT EXISTS(${leaseQuery})`, leaseArgs());
  if (accepted) {
    await saveCheckpoint({
      sequence: accepted.sequence,
      status: accepted.status,
      output:
        accepted.output === null
          ? { status: accepted.status, body: null, truncated: true }
          : JSON.parse(accepted.output),
      error: null,
      retryAt: null,
      recorded: true,
    });
    return;
  }
  const destinations = new WebhookDestinationRepository(
    db,
    run.workspace_id,
    dependencies,
  );
  const url = await destinations.validate(
    node.destinationId,
    node.destinationRevision,
  );
  let delivery = await db
    .prepare(
      "SELECT * FROM workflow_webhook_deliveries WHERE workspace_id=? AND execution_id=? AND node_id=?",
    )
    .bind(...scoped)
    .first<Delivery>();
  if (!delivery) {
    const payload = JSON.stringify(
      Object.fromEntries(
        Object.entries(node.values).map(([k, v]) => [
          k,
          resolveWorkflowValue(v, context),
        ]),
      ),
    );
    if (new TextEncoder().encode(payload).length > 32768)
      fail("Webhook payload exceeds 32 KiB", 413);
    const key = await webhookHash(JSON.stringify(scoped)),
      g = fencing();
    await transaction(db, [
      g.start,
      db
        .prepare(
          "INSERT INTO workflow_webhook_deliveries(workspace_id,execution_id,node_id,destination_id,destination_revision,payload,stable_key) VALUES (?,?,?,?,?,?,?)",
        )
        .bind(
          ...scoped,
          node.destinationId,
          node.destinationRevision,
          payload,
          key,
        ),
      g.end,
    ]);
    delivery = {
      payload,
      stable_key: key,
      attempt_count: 0,
      generation_attempts: 0,
    };
  }
  if (delivery.generation_attempts >= 3) {
    const expired = fencing();
    await transaction(db, [
      expired.start,
      db
        .prepare(
          "UPDATE workflow_webhook_attempts SET finished_at=?,error='Delivery outcome unknown after lease expiry' WHERE workspace_id=? AND execution_id=? AND node_id=? AND finished_at IS NULL",
        )
        .bind(Date.now(), ...scoped),
      db
        .prepare(
          "UPDATE workflow_webhook_deliveries SET state='failed' WHERE workspace_id=? AND execution_id=? AND node_id=?",
        )
        .bind(...scoped),
      expired.end,
    ]);
    fail(
      "Webhook automatic attempts exhausted; prior delivery may have been accepted",
      422,
    );
  }
  const sequence = delivery.attempt_count + 1,
    g = fencing();
  await transaction(db, [
    g.start,
    db
      .prepare(
        "UPDATE workflow_webhook_attempts SET finished_at=?,error='Delivery outcome unknown after lease expiry' WHERE workspace_id=? AND execution_id=? AND node_id=? AND finished_at IS NULL",
      )
      .bind(Date.now(), ...scoped),
    db
      .prepare(
        "UPDATE workflow_webhook_deliveries SET attempt_count=attempt_count+1,generation_attempts=generation_attempts+1,state='sending' WHERE workspace_id=? AND execution_id=? AND node_id=?",
      )
      .bind(...scoped),
    db
      .prepare(
        "INSERT INTO workflow_webhook_attempts(workspace_id,execution_id,node_id,sequence,lease_token,started_at) VALUES (?,?,?,?,?,?)",
      )
      .bind(...scoped, sequence, token, Date.now()),
    g.end,
  ]);
  const result = await sendWorkflowWebhook(
    {
      url,
      payload: delivery.payload,
      key: delivery.stable_key,
      executionId: run.id,
      nodeId: node.id,
      authorizeSend: async () => {
        const authorization = await destinations
          .resolve(node.destinationId, node.destinationRevision)
          .catch((error: unknown) => {
            if (error instanceof HTTPException) return { error: error.message };
            throw error;
          });
        const lease = await db
          .prepare(leaseQuery)
          .bind(...leaseArgs())
          .first();
        return lease ? authorization : null;
      },
    },
    dependencies,
  );
  if (result.skipped) return;
  const retry = result.retryable && delivery.generation_attempts + 1 < 3;
  const retryAt = retry
    ? Math.max(now, dependencies.now?.() ?? Date.now()) +
      (result.retryAfterMs ??
        (delivery.generation_attempts === 0 ? 5000 : 30000))
    : null;
  await saveCheckpoint({
    sequence,
    status: result.status,
    output: result.output,
    error: result.error,
    retryAt,
  });

  async function saveCheckpoint({
    sequence,
    status,
    output,
    error,
    retryAt,
    recorded,
  }: WebhookCheckpoint) {
    const success = status !== null && status >= 200 && status < 300;
    const retry = retryAt !== null;
    const updated = success
      ? JSON.stringify({
          ...context,
          steps: { ...context.steps, [node.id]: output },
        })
      : run.context;
    const contextTooLarge =
      success && exceedsUtf8Limit(updated, MAX_WORKFLOW_CONTEXT_BYTES);
    const finished = success && !contextTooLarge;
    const outputJson = JSON.stringify(output);
    await retryDatabaseConflicts(() => {
      const checkpoint = fencing();
      const statements = [checkpoint.start];
      if (!recorded) {
        statements.push(
          db
            .prepare(
              "UPDATE workflow_webhook_attempts SET finished_at=?,status=?,error=?,output=? WHERE workspace_id=? AND execution_id=? AND node_id=? AND sequence=? AND lease_token=?",
            )
            .bind(
              Date.now(),
              status,
              error,
              outputJson,
              ...scoped,
              sequence,
              token,
            ),
        );
      }
      statements.push(
        db
          .prepare(
            "UPDATE workflow_webhook_deliveries SET state=? WHERE workspace_id=? AND execution_id=? AND node_id=?",
          )
          .bind(
            success ? "completed" : retry ? "waiting" : "failed",
            ...scoped,
          ),
      );
      if (finished)
        statements.push(
          db
            .prepare(
              "INSERT INTO workflow_jobs(workspace_id,execution_id,node_id,sequence,type,input,output,attempts) VALUES (?,?,?,?,?,?,?,?)",
            )
            .bind(
              ...scoped,
              Object.keys(context.steps).length,
              "webhook",
              JSON.stringify(node),
              outputJson,
              sequence,
            ),
        );
      statements.push(
        db
          .prepare(
            "UPDATE workflow_executions SET status=?,node_id=?,context=?,wake_at=?,attempts=0,error=?,lease_token=NULL,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?",
          )
          .bind(
            finished
              ? node.next
                ? "queued"
                : "completed"
              : retry
                ? "waiting"
                : "failed",
            finished ? (node.next ?? null) : node.id,
            finished ? updated : run.context,
            retryAt ?? 0,
            contextTooLarge ? CONTEXT_TOO_LARGE : error,
            run.workspace_id,
            run.id,
          ),
        checkpoint.end,
      );
      return transaction(db, statements);
    });
  }
}
