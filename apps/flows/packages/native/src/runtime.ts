import { dialectFor } from "@savia/db/dialect";
import { databaseConflict } from "@savia/db/errors";
import { nativeFlowWriteCause } from "@savia/studio-shared/flow-causation";
import { executeWebhookNode, validateWebhookStep } from "./webhook-delivery";
import {
  CONTEXT_TOO_LARGE,
  exceedsUtf8Limit,
  MAX_WORKFLOW_CONTEXT_BYTES,
} from "./limits";
import type { WebhookDependencies } from "./webhook-destinations";
import { workflowResumeAt } from "@savia/studio-shared/workflows";
import { workflowTaskNotice } from "@savia/studio-server/notifications/collection-events";
import type { SaviaRequestService } from "@savia/studio-shared/savia-request-quotes";
import { historyDatabase } from "@savia/studio-server/record-history-storage";
import {
  evaluateWorkflowCondition,
  resolveWorkflowValue,
  workflowDefinitionSchema,
  type WorkflowContext,
  type WorkflowDefinition,
  type WorkflowNode,
} from "@savia/studio-shared/workflows";
import {
  createRecord,
  getObject,
  updateRecord,
  getRecord,
  guard,
  parseRecord,
  transaction,
} from "@savia/studio-server/services";
import { WorkflowRepository, type ExecutionRow } from "./repository";

export type WorkflowAuthorization = (identity: {
  workspace: string;
  principalId: string;
}) => Promise<boolean>;
export interface NativeExecutionPolicy {
  paused(): boolean;
  admit(input: {
    executionId: string;
    organizationId: string;
    workflowId: string;
    nodeCount: number;
  }): Promise<{ allowed: boolean; reason?: string }>;
  consumeStep(executionId: string): Promise<void>;
  release(executionId: string, terminal: boolean): Promise<void>;
}
const json = (value: unknown) => JSON.stringify(value);
const activeLease =
  "workspace_id=? AND id=? AND lease_token=? AND status='running' AND lease_until>?";

async function schedule(db: D1Database, now: number) {
  const due = await db
    .prepare(
      "SELECT w.*,v.definition AS published_definition,v.owner_id FROM workflows w JOIN workflow_versions v ON v.workspace_id=w.workspace_id AND v.id=w.published_version WHERE w.enabled=1 AND w.next_run_at<=? ORDER BY w.next_run_at,w.workspace_id,w.id LIMIT 50",
    )
    .bind(now)
    .all<{
      workspace_id: string;
      id: string;
      published_version: string;
      published_definition: string;
      owner_id: string;
      next_run_at: number;
    }>();
  for (const row of due.results) {
    let definition: WorkflowDefinition | undefined;
    try {
      definition = workflowDefinitionSchema.parse(
        JSON.parse(row.published_definition),
      );
    } catch {
      // An invalid stored version cannot produce a scheduled execution.
    }
    if (definition?.trigger.type !== "schedule") {
      const result = await db
        .prepare(
          "UPDATE workflows SET next_run_at=NULL WHERE workspace_id=? AND id=? AND published_version=? AND next_run_at=? AND enabled=1",
        )
        .bind(row.workspace_id, row.id, row.published_version, row.next_run_at)
        .run();
      if (result.meta.changes) {
        console.error(
          `[NativeWorkflow] Suspended schedule with an invalid published definition: workspace=${row.workspace_id} workflow=${row.id} version=${row.published_version}`,
        );
      }
      continue;
    }
    const startAt = Date.parse(definition.trigger.startAt);
    const intervalMs = definition.trigger.intervalMinutes * 60_000;
    const nextInterval = Math.max(
      0,
      Math.floor((now - startAt) / intervalMs) + 1,
    );
    const nextRunAt = startAt + nextInterval * intervalMs;
    const g = guard(
      db,
      "SELECT enabled=1 AND next_run_at=? AND published_version=? FROM workflows WHERE workspace_id=? AND id=?",
      [row.next_run_at, row.published_version, row.workspace_id, row.id],
    );
    try {
      await transaction(db, [
        g.start,
        db
          .prepare(
            "INSERT INTO workflow_executions(workspace_id,id,workflow_id,version_id,owner_id,initiator_id,event_key,node_id,context) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace_id,workflow_id,event_key) DO NOTHING",
          )
          .bind(
            row.workspace_id,
            crypto.randomUUID(),
            row.id,
            row.published_version,
            row.owner_id,
            row.owner_id,
            `schedule:${row.published_version}:${row.next_run_at}`,
            definition.nodes[0].id,
            json({
              trigger: { scheduledAt: new Date(row.next_run_at).toISOString() },
              before: {},
              steps: {},
              system: { owner: row.owner_id, workspace: row.workspace_id },
            }),
          ),
        db
          .prepare(
            "UPDATE workflows SET next_run_at=? WHERE workspace_id=? AND id=?",
          )
          .bind(nextRunAt, row.workspace_id, row.id),
        g.end,
      ]);
    } catch (error) {
      if (
        databaseConflict(error) ||
        (error instanceof Error && "status" in error && error.status === 409)
      )
        continue;
      throw error;
    }
  }
}

/** A bounded tick. Leases fence every checkpoint, including native side effects. */
export async function processWorkflows(
  db: D1Database,
  authorize: WorkflowAuthorization,
  options: {
    now?: number;
    maxSteps?: number;
    webhooks?: WebhookDependencies;
    onExecutionTransition?: (workspace: string, executionId: string) => void;
    executionPolicy?: NativeExecutionPolicy;
    saviaRequestService?: SaviaRequestService;
  } = {},
) {
  const notifyTransition = (workspace: string, executionId: string) => {
    try {
      options.onExecutionTransition?.(workspace, executionId);
    } catch {
      // Realtime is advisory and must not affect workflow execution.
    }
  };
  const currentTime = () => options.now ?? Date.now();
  if (options.executionPolicy?.paused()) return;
  await schedule(db, currentTime());
  // PostgreSQL must lock the candidate before updating its lease. SQLite's
  // single write statement already serializes the candidate selection and claim.
  const claimLock =
    dialectFor(db).name === "postgres" ? " FOR UPDATE SKIP LOCKED" : "";
  for (let step = 0; step < Math.min(options.maxSteps ?? 100, 200); step++) {
    const token = crypto.randomUUID();
    const claimAt = currentTime();
    const run = await db
      .prepare(
        `UPDATE workflow_executions SET status='running',lease_token=?,lease_until=?,attempts=attempts+1 WHERE (workspace_id,id)=(SELECT workspace_id,id FROM workflow_executions WHERE (status IN ('queued','waiting') AND wake_at<=?) OR (status='running' AND lease_until<=?) ORDER BY created_at,id LIMIT 1${claimLock}) RETURNING *`,
      )
      .bind(token, Date.now() + 30000, claimAt, claimAt)
      .first<ExecutionRow>();
    if (!run) break;
    const activeLeaseArgs = () => [run.workspace_id, run.id, token, Date.now()];
    const attemptsBeforeClaim = Math.max(0, run.attempts - 1);
    notifyTransition(run.workspace_id, run.id);
    const policyExecutionId = `native:${run.workspace_id}:${run.id}`;
    const readLease = () =>
      db
        .prepare(
          "SELECT status,lease_token,lease_until FROM workflow_executions WHERE workspace_id=? AND id=?",
        )
        .bind(run.workspace_id, run.id)
        .first<Pick<ExecutionRow, "status" | "lease_token" | "lease_until">>();
    let policyReserved = false;
    let requestingPolicy = false;
    try {
      if (
        !(await authorize({
          workspace: run.workspace_id,
          principalId: run.owner_id,
        }))
      ) {
        const updated = await db
          .prepare(
            `UPDATE workflow_executions SET status='blocked',error='Execution permission revoked',lease_token=NULL WHERE ${activeLease}`,
          )
          .bind(...activeLeaseArgs())
          .run();
        if (updated.meta.changes) notifyTransition(run.workspace_id, run.id);
        continue;
      }
      const version = await db
        .prepare(
          "SELECT definition FROM workflow_versions WHERE workspace_id=? AND id=?",
        )
        .bind(run.workspace_id, run.version_id)
        .first<{ definition: string }>();
      if (!version) throw new Error("Published version missing");
      const definition = workflowDefinitionSchema.parse(
        JSON.parse(version.definition),
      );
      await new WorkflowRepository(db, run.workspace_id).validateCollections(
        definition,
      );

      const node = definition.nodes.find((n) => n.id === run.node_id);
      const webhookConfirmation =
        node?.type === "webhook"
          ? await validateWebhookStep(db, run, node)
          : null;
      if (options.executionPolicy) {
        requestingPolicy = true;
        const admission = await options.executionPolicy.admit({
          executionId: policyExecutionId,
          organizationId: run.workspace_id,
          workflowId: run.workflow_id,
          nodeCount: definition.nodes.length,
        });
        requestingPolicy = false;
        if (!admission.allowed) {
          const deferred =
            /workflow executions are paused|policy bridge is unavailable|concurrent execution limit/i.test(
              admission.reason ?? "",
            );
          const updated = await db
            .prepare(
              `UPDATE workflow_executions SET status=?,error=?,wake_at=?,attempts=?,lease_token=NULL,updated_at=CURRENT_TIMESTAMP WHERE ${activeLease}`,
            )
            .bind(
              deferred ? "queued" : "blocked",
              admission.reason ?? "Execution rejected by policy",
              deferred ? currentTime() + 30_000 : 0,
              deferred ? attemptsBeforeClaim : run.attempts,
              ...activeLeaseArgs(),
            )
            .run();
          if (updated.meta.changes) notifyTransition(run.workspace_id, run.id);
          continue;
        }
        policyReserved = true;
        const lease = await readLease();
        if (
          lease?.status !== "running" ||
          lease.lease_token !== token ||
          lease.lease_until <= Date.now()
        )
          continue;
        // A terminal delay has already recorded its step before waiting.
        if (node) {
          requestingPolicy = true;
          await options.executionPolicy.consumeStep(policyExecutionId);
          requestingPolicy = false;
        }
      }

      if (!node) {
        const updated = await db
          .prepare(
            `UPDATE workflow_executions SET status='completed',wake_at=0,attempts=0,error=NULL,lease_token=NULL,updated_at=CURRENT_TIMESTAMP WHERE ${activeLease}`,
          )
          .bind(...activeLeaseArgs())
          .run();
        if (updated.meta.changes) notifyTransition(run.workspace_id, run.id);
        continue;
      }
      const context = JSON.parse(run.context) as WorkflowContext;
      const stepStartedAt = currentTime();
      if (node.type === "webhook")
        await executeWebhookNode(
          db,
          run,
          node,
          context,
          token,
          stepStartedAt,
          options.webhooks ?? {},
          webhookConfirmation,
        );
      else
        await executeNode(
          db,
          run,
          node,
          context,
          token,
          stepStartedAt,
          options.saviaRequestService,
        );
      notifyTransition(run.workspace_id, run.id);
    } catch (error) {
      const message = String(error);
      const status =
        error && typeof error === "object" && "status" in error
          ? Number(error.status)
          : 0;
      const permanentQuotaFailure =
        /step limit|execution (?:quota|policy) configuration/i.test(message);
      const retryableConcurrency = /concurrent execution limit/i.test(message);
      const retryablePolicyAvailability =
        !permanentQuotaFailure &&
        ((requestingPolicy &&
          (retryableConcurrency ||
            /execution reservation is not active/i.test(message) ||
            (status >= 500 && status < 600))) ||
          /workflow executions are paused|execution policy bridge is unavailable|execution policy returned an invalid response/i.test(
            message,
          ));
      const retry =
        (!status || retryableConcurrency || retryablePolicyAvailability) &&
        !permanentQuotaFailure &&
        (retryablePolicyAvailability || run.attempts < 3);
      const updated = await db
        .prepare(
          `UPDATE workflow_executions SET status=?,error=?,wake_at=?,attempts=?,lease_token=NULL,updated_at=CURRENT_TIMESTAMP WHERE ${activeLease}`,
        )
        .bind(
          retry ? "queued" : "failed",
          message.slice(0, 1000),
          currentTime() +
            (retryablePolicyAvailability ? 30_000 : run.attempts * 5000),
          retryablePolicyAvailability ? attemptsBeforeClaim : run.attempts,
          ...activeLeaseArgs(),
        )
        .run();
      if (updated.meta.changes) notifyTransition(run.workspace_id, run.id);
    } finally {
      if (policyReserved) {
        try {
          const lease = await readLease();
          // A replacement worker owns the reservation for the same execution ID.
          if (lease?.status !== "running" || lease.lease_token === token) {
            const terminal =
              !lease ||
              ["completed", "failed", "blocked", "cancelled"].includes(
                lease.status,
              );
            await options.executionPolicy?.release(policyExecutionId, terminal);
          }
        } catch (error) {
          console.error(
            `[NativeWorkflow] Failed to release execution policy reservation for execution=${policyExecutionId}`,
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    }
  }
}

async function executeNode(
  db: D1Database,
  run: ExecutionRow,
  node: WorkflowNode,
  context: WorkflowContext,
  token: string,
  now: number,
  saviaRequestService?: SaviaRequestService,
) {
  const writeCause = nativeFlowWriteCause({
    workflowId: run.workflow_id,
    executionId: run.id,
    depth: run.depth,
    cause: context.system.cause,
  });
  db = historyDatabase(db, run.workspace_id, {
    kind: "workflow",
    id: run.owner_id,
    causeId: run.id,
  });
  const value = (v: Parameters<typeof resolveWorkflowValue>[0]) =>
    resolveWorkflowValue(v, context);
  const mapped = (values: Record<string, Parameters<typeof value>[0]>) =>
    Object.fromEntries(
      Object.entries(values).map(([key, v]) => [key, value(v)]),
    );
  const g = guard(
    db,
    `SELECT EXISTS(SELECT 1 FROM workflow_executions WHERE ${activeLease})`,
    [run.workspace_id, run.id, token, Date.now()],
  );
  let next = node.next ?? null;
  const finish = (output: unknown) => {
    const updated = json({
      ...context,
      steps: { ...context.steps, [node.id]: output },
    });
    if (exceedsUtf8Limit(updated, MAX_WORKFLOW_CONTEXT_BYTES))
      throw new Error(CONTEXT_TOO_LARGE);
    return [
      node.type === "savia_request" && node.liveConnector
        ? db
            .prepare(
              "UPDATE workflow_jobs SET output=? WHERE workspace_id=? AND execution_id=? AND node_id=?",
            )
            .bind(json(output), run.workspace_id, run.id, node.id)
        : db
            .prepare(
              "INSERT INTO workflow_jobs(workspace_id,execution_id,node_id,sequence,type,input,output,attempts) VALUES (?,?,?,?,?,?,?,?)",
            )
            .bind(
              run.workspace_id,
              run.id,
              node.id,
              Object.keys(context.steps).length,
              node.type,
              json(node),
              json(output),
              run.attempts,
            ),
      db
        .prepare(
          "UPDATE workflow_executions SET node_id=?,context=?,status=?,wake_at=?,attempts=0,error=NULL,lease_token=NULL,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=?",
        )
        .bind(
          next,
          updated,
          node.type === "delay" ? "waiting" : next ? "queued" : "completed",
          node.type === "delay" ? workflowResumeAt(node, context, now) : 0,
          run.workspace_id,
          run.id,
        ),
      g.end,
    ];
  };
  const nativeCheckpoint = (
    id: string,
    afterWrite: D1PreparedStatement[] = [],
  ) => ({
    before: [
      g.start,
      db
        .prepare(
          "INSERT INTO workflow_write_context(workspace_id,record_id,depth,cause) VALUES (?,?,?,?)",
        )
        .bind(
          run.workspace_id,
          id,
          writeCause.depth,
          JSON.stringify(writeCause),
        ),
    ],
    after: (output: unknown) => [
      ...finish(output),
      ...afterWrite,
      db
        .prepare(
          "DELETE FROM workflow_write_context WHERE workspace_id=? AND record_id=?",
        )
        .bind(run.workspace_id, id),
    ],
  });
  if (node.type === "savia_request_sync") {
    if (!saviaRequestService)
      throw new Error("Savia Request execution service is unavailable");
    const configHash = await (async () => {
      const value = JSON.stringify([
        node.flowId,
        node.versionId,
        node.cursorInput,
        node.rowsPath,
        node.cursorPath,
        node.collection,
        node.matchField,
      ]);
      const bytes = new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
      );
      return Array.from(bytes, (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
    })();
    const acquiredAt = Date.now();
    const checkpoint = await db
      .prepare(
        `INSERT INTO workflow_request_sync_checkpoints(workspace_id,workflow_id,node_id,config_hash,cursor,row_offset,lease_owner,lease_until)
         VALUES (?,?,?,?,'',0,?,?)
         ON CONFLICT(workspace_id,workflow_id,node_id) DO UPDATE SET
           cursor=CASE WHEN workflow_request_sync_checkpoints.config_hash<>excluded.config_hash THEN '' ELSE workflow_request_sync_checkpoints.cursor END,
           row_offset=CASE WHEN workflow_request_sync_checkpoints.config_hash<>excluded.config_hash THEN 0 ELSE workflow_request_sync_checkpoints.row_offset END,
           config_hash=excluded.config_hash,lease_owner=excluded.lease_owner,lease_until=excluded.lease_until
         WHERE workflow_request_sync_checkpoints.lease_until<=? OR workflow_request_sync_checkpoints.lease_owner=?
         RETURNING cursor,row_offset`,
      )
      .bind(
        run.workspace_id,
        run.workflow_id,
        node.id,
        configHash,
        run.id,
        acquiredAt + 120_000,
        acquiredAt,
        run.id,
      )
      .first<{ cursor: string; row_offset: number }>();
    if (!checkpoint)
      throw new Error(
        "concurrent execution limit: request sync is already running",
      );
    let cursor = checkpoint.cursor;
    let rowOffset = checkpoint.row_offset;
    let rowsWritten = 0;
    let pagesRead = 0;
    const seenCursors = new Set(cursor ? [cursor] : []);
    const cursorHash = async (value: string) => {
      const bytes = new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
      );
      return Array.from(bytes, (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
    };
    const pathValue = (source: unknown, path: string) => {
      let current = source;
      for (const part of path.split(".")) {
        if (!current || typeof current !== "object" || Array.isArray(current))
          return undefined;
        current = (current as Record<string, unknown>)[part];
      }
      return current;
    };
    const saveCheckpoint = async (nextCursor: string, nextOffset: number) => {
      const updated = await db
        .prepare(
          "UPDATE workflow_request_sync_checkpoints SET cursor=?,row_offset=?,lease_until=?,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND workflow_id=? AND node_id=? AND lease_owner=? AND lease_until>?",
        )
        .bind(
          nextCursor,
          nextOffset,
          Date.now() + 120_000,
          run.workspace_id,
          run.workflow_id,
          node.id,
          run.id,
          Date.now(),
        )
        .run();
      if (!updated.meta.changes)
        throw Object.assign(
          new Error("Request sync checkpoint lease expired"),
          { status: 0 },
        );
    };
    const buildInput = () => {
      const input: Record<string, string> = {};
      for (const [key, expression] of Object.entries(node.input)) {
        const resolved = value(expression);
        if (
          resolved !== null &&
          !["string", "number", "boolean"].includes(typeof resolved)
        )
          throw new Error(`Savia Request input ${key} must be scalar`);
        input[key] = resolved === null ? "" : String(resolved);
      }
      input[node.cursorInput] = cursor;
      return input;
    };
    try {
      const matchObject = await getObject(
        db,
        run.workspace_id,
        node.collection,
      );
      if (
        !matchObject.config.fields[node.matchField]?.config?.unique ||
        matchObject.config.fields[node.matchField]?.config?.multiple ||
        !["Textbox", "Dropdown"].includes(
          matchObject.config.fields[node.matchField]?.type,
        ) ||
        !(node.matchField in node.values)
      )
        throw new Error(
          "Matched synchronization requires a mapped unique field",
        );
      for (let page = 0; page < 100; page++) {
        const input = buildInput();
        const pageKey = `${node.id}:page:${await cursorHash(cursor)}`;
        let responseBody: unknown;
        const savedPage = await db
          .prepare(
            "SELECT response FROM workflow_request_sync_pages WHERE workspace_id=? AND execution_id=? AND node_id=?",
          )
          .bind(run.workspace_id, run.id, pageKey)
          .first<{ response: string }>();
        if (savedPage) {
          responseBody = JSON.parse(savedPage.response);
        } else {
          const live = node.liveConnector;
          const headers = new Headers({
            "content-type": "application/json",
            "x-savia-tenant": run.workspace_id,
            "x-savia-actor": run.owner_id,
          });
          if (live) {
            const claim = await db
              .prepare(
                `INSERT INTO workflow_jobs(workspace_id,execution_id,node_id,sequence,type,input,output,attempts)
                 SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM workflow_executions WHERE ${activeLease})
                 ON CONFLICT(workspace_id,execution_id,node_id) DO NOTHING`,
              )
              .bind(
                run.workspace_id,
                run.id,
                pageKey,
                Object.keys(context.steps).length + page,
                node.type,
                json({ ...node, input }),
                json({ status: "unconfirmed" }),
                run.attempts,
                run.workspace_id,
                run.id,
                token,
                Date.now(),
              )
              .run();
            if (!claim.meta.changes)
              throw Object.assign(
                new Error(
                  "Savia Request delivery already claimed. Review the run before resubmitting.",
                ),
                { status: 409 },
              );
            headers.set("x-savia-workflow-execution", run.id);
          }
          const path = live
            ? `/api/connectors/${live.id}/actions/${node.flowId}`
            : `/v1/flows/${node.flowId}/runs`;
          const response = await Promise.resolve()
            .then(() =>
              saviaRequestService.fetch(
                new Request("https://savia-request.internal" + path, {
                  method: "POST",
                  headers,
                  body: JSON.stringify({
                    versionId: node.versionId,
                    mode: live ? "live" : "mock",
                    input,
                    ...(live ? { revision: live.revision } : {}),
                  }),
                }),
              ),
            )
            .catch(() => null);
          const result: unknown = await response?.json().catch(() => null);
          if (
            !response?.ok ||
            !result ||
            typeof result !== "object" ||
            !("status" in result) ||
            result.status !== "success" ||
            (live &&
              (!("versionId" in result) ||
                result.versionId !== node.versionId ||
                !("mode" in result) ||
                result.mode !== "live"))
          )
            throw Object.assign(
              new Error(
                "Savia Request page did not succeed. Check connector permissions, version and history.",
              ),
              {
                status: live
                  ? 409
                  : response?.status && response.status < 500
                    ? response.status
                    : 0,
              },
            );
          const runResult = result as { id?: unknown; result?: unknown };
          responseBody =
            runResult.result && typeof runResult.result === "object"
              ? (runResult.result as Record<string, unknown>).response
              : null;
          const serializedResponse = json(responseBody);
          if (
            new TextEncoder().encode(serializedResponse).length >
            MAX_WORKFLOW_CONTEXT_BYTES
          )
            throw new Error(
              "Savia Request page response exceeds the sync limit",
            );
          const summary = json({
            status: "success",
            ...(typeof runResult.id === "string"
              ? { runId: runResult.id }
              : {}),
            flowId: node.flowId,
          });
          const pageLeaseGuard = guard(
            db,
            "SELECT EXISTS(SELECT 1 FROM workflow_request_sync_checkpoints WHERE workspace_id=? AND workflow_id=? AND node_id=? AND lease_owner=? AND lease_until>?)",
            [run.workspace_id, run.workflow_id, node.id, run.id, Date.now()],
          );
          await transaction(db, [
            g.start,
            pageLeaseGuard.start,
            db
              .prepare(
                `INSERT INTO workflow_request_sync_pages(workspace_id,execution_id,node_id,response)
                 VALUES (?,?,?,?) ON CONFLICT(workspace_id,execution_id,node_id) DO UPDATE SET response=excluded.response`,
              )
              .bind(run.workspace_id, run.id, pageKey, serializedResponse),
            db
              .prepare(
                `INSERT INTO workflow_jobs(workspace_id,execution_id,node_id,sequence,type,input,output,attempts)
                 VALUES (?,?,?,?,?,?,?,?)
                 ON CONFLICT(workspace_id,execution_id,node_id) DO UPDATE SET output=excluded.output`,
              )
              .bind(
                run.workspace_id,
                run.id,
                pageKey,
                Object.keys(context.steps).length + page,
                node.type,
                json({ flowId: node.flowId, versionId: node.versionId, input }),
                summary,
                run.attempts,
              ),
            g.end,
            pageLeaseGuard.end,
          ]);
        }
        const rows = pathValue(responseBody, node.rowsPath);
        if (!Array.isArray(rows))
          throw new Error(
            `Savia Request response ${node.rowsPath} must be an array`,
          );
        const nextValue = pathValue(responseBody, node.cursorPath);
        if (
          nextValue !== null &&
          nextValue !== undefined &&
          !["string", "number"].includes(typeof nextValue)
        )
          throw new Error(
            `Savia Request cursor ${node.cursorPath} must be text or a number`,
          );
        const nextCursor =
          nextValue === null || nextValue === undefined
            ? ""
            : String(nextValue);
        if (rows.length > 1000)
          throw new Error("Savia Request page contains more than 1000 records");
        const startingOffset = rowOffset;
        for (let index = startingOffset; index < rows.length; index++) {
          const row = rows[index];
          if (!row || typeof row !== "object" || Array.isArray(row))
            throw new Error(`Savia Request row ${index + 1} must be an object`);
          const recordValues = Object.fromEntries(
            Object.entries(node.values).map(([field, path]) => {
              const item = pathValue(row, path);
              if (item === undefined)
                throw new Error(
                  `Savia Request row ${index + 1} is missing ${path}`,
                );
              return [field, item];
            }),
          );
          const matchValue = recordValues[node.matchField];
          if (typeof matchValue !== "string" || !matchValue.trim())
            throw new Error(
              "Synchronized records require a nonempty unique text key",
            );
          const findMatch = async () => {
            const match = await db
              .prepare(
                "SELECT record_id FROM studio_unique_values WHERE tenant_id=? AND object_name=? AND field_name=? AND value=?",
              )
              .bind(
                run.workspace_id,
                node.collection,
                node.matchField,
                matchValue.trim().toLocaleLowerCase(),
              )
              .first<{ record_id: string }>();
            return match
              ? getRecord(
                  db,
                  run.workspace_id,
                  node.collection,
                  match.record_id,
                )
              : null;
          };
          const persistRow = () =>
            db
              .prepare(
                "UPDATE workflow_request_sync_checkpoints SET row_offset=?,lease_until=?,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND workflow_id=? AND node_id=? AND lease_owner=? AND lease_until>?",
              )
              .bind(
                index + 1,
                Date.now() + 120_000,
                run.workspace_id,
                run.workflow_id,
                node.id,
                run.id,
                Date.now(),
              );
          const syncRowCheckpoint = (recordId: string) => {
            const leaseGuard = guard(
              db,
              "SELECT EXISTS(SELECT 1 FROM workflow_request_sync_checkpoints WHERE workspace_id=? AND workflow_id=? AND node_id=? AND lease_owner=? AND lease_until>?)",
              [run.workspace_id, run.workflow_id, node.id, run.id, Date.now()],
            );
            return {
              before: [
                g.start,
                leaseGuard.start,
                db
                  .prepare(
                    "INSERT INTO workflow_write_context(workspace_id,record_id,depth,cause) VALUES (?,?,?,?)",
                  )
                  .bind(
                    run.workspace_id,
                    recordId,
                    writeCause.depth,
                    JSON.stringify(writeCause),
                  ),
              ],
              after: () => [
                persistRow(),
                g.end,
                leaseGuard.end,
                db
                  .prepare(
                    "DELETE FROM workflow_write_context WHERE workspace_id=? AND record_id=?",
                  )
                  .bind(run.workspace_id, recordId),
              ],
            };
          };
          const existing = await findMatch();
          if (existing) {
            if (node.conflictPolicy === "update") {
              if (
                !Number.isSafeInteger(existing._version) ||
                existing._version! < 1
              )
                throw new Error(
                  "Matched record has no safe version for update",
                );
              await updateRecord(
                db,
                run.workspace_id,
                node.collection,
                existing.id,
                recordValues,
                {
                  version: existing._version!,
                  checkpoint: syncRowCheckpoint(existing.id),
                },
              );
            } else {
              const leaseGuard = guard(
                db,
                "SELECT EXISTS(SELECT 1 FROM workflow_request_sync_checkpoints WHERE workspace_id=? AND workflow_id=? AND node_id=? AND lease_owner=? AND lease_until>?)",
                [
                  run.workspace_id,
                  run.workflow_id,
                  node.id,
                  run.id,
                  Date.now(),
                ],
              );
              await transaction(db, [
                g.start,
                leaseGuard.start,
                persistRow(),
                g.end,
                leaseGuard.end,
              ]);
            }
          } else {
            const id = crypto.randomUUID();
            try {
              await createRecord(
                db,
                run.workspace_id,
                node.collection,
                recordValues,
                {
                  id,
                  createdBy: run.owner_id,
                  checkpoint: syncRowCheckpoint(id),
                },
              );
            } catch (error) {
              const winner = await findMatch();
              if (!winner) throw error;
              if (node.conflictPolicy === "update") {
                if (
                  !Number.isSafeInteger(winner._version) ||
                  winner._version! < 1
                )
                  throw new Error(
                    "Matched record has no safe version for update",
                  );
                await updateRecord(
                  db,
                  run.workspace_id,
                  node.collection,
                  winner.id,
                  recordValues,
                  {
                    version: winner._version!,
                    checkpoint: syncRowCheckpoint(winner.id),
                  },
                );
              } else {
                const leaseGuard = guard(
                  db,
                  "SELECT EXISTS(SELECT 1 FROM workflow_request_sync_checkpoints WHERE workspace_id=? AND workflow_id=? AND node_id=? AND lease_owner=? AND lease_until>?)",
                  [
                    run.workspace_id,
                    run.workflow_id,
                    node.id,
                    run.id,
                    Date.now(),
                  ],
                );
                await transaction(db, [
                  g.start,
                  leaseGuard.start,
                  persistRow(),
                  g.end,
                  leaseGuard.end,
                ]);
              }
            }
          }
          rowOffset = index + 1;
          rowsWritten++;
        }
        pagesRead++;
        if (nextCursor && nextCursor !== cursor && seenCursors.has(nextCursor))
          throw new Error(
            "Savia Request returned a repeated pagination cursor",
          );
        const repeatedCurrentCursor = Boolean(
          nextCursor && nextCursor === cursor,
        );
        cursor = nextCursor || cursor;
        rowOffset = 0;
        await saveCheckpoint(cursor, 0);
        if (!nextCursor || repeatedCurrentCursor) break;
        seenCursors.add(nextCursor);
        if (page === 99)
          throw new Error("Savia Request pagination exceeded 100 pages");
      }
      await transaction(db, [
        g.start,
        ...finish({
          pages: pagesRead,
          records: rowsWritten,
          cursor: cursor || null,
        }),
        db
          .prepare(
            "UPDATE workflow_request_sync_checkpoints SET lease_owner=NULL,lease_until=0 WHERE workspace_id=? AND workflow_id=? AND node_id=? AND lease_owner=?",
          )
          .bind(run.workspace_id, run.workflow_id, node.id, run.id),
        db
          .prepare(
            "DELETE FROM workflow_request_sync_pages WHERE workspace_id=? AND execution_id=? AND node_id LIKE ?",
          )
          .bind(run.workspace_id, run.id, `${node.id}:page:%`),
        g.end,
      ]);
    } catch (error) {
      await db
        .prepare(
          "UPDATE workflow_request_sync_checkpoints SET lease_owner=NULL,lease_until=0 WHERE workspace_id=? AND workflow_id=? AND node_id=? AND lease_owner=?",
        )
        .bind(run.workspace_id, run.workflow_id, node.id, run.id)
        .run();
      throw error;
    }
    return;
  }
  if (node.type === "savia_request") {
    if (!saviaRequestService)
      throw new Error("Savia Request execution service is unavailable");
    const input: Record<string, string> = {};
    for (const [key, expression] of Object.entries(node.input)) {
      const resolved = value(expression);
      if (
        resolved !== null &&
        !["string", "number", "boolean"].includes(typeof resolved)
      )
        throw new Error(`Savia Request input ${key} must be scalar`);
      input[key] = resolved === null ? "" : String(resolved);
    }
    const live = node.liveConnector;
    const headers = new Headers({
      "content-type": "application/json",
      "x-savia-tenant": run.workspace_id,
      "x-savia-actor": run.owner_id,
    });
    if (live) {
      // Claim before dispatch. A worker losing its lease after sending must never
      // replay a possibly successful write, even if there was no response.
      const claim = await db
        .prepare(
          `INSERT INTO workflow_jobs(workspace_id,execution_id,node_id,sequence,type,input,output,attempts)
          SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM workflow_executions WHERE ${activeLease})
          ON CONFLICT(workspace_id,execution_id,node_id) DO NOTHING`,
        )
        .bind(
          run.workspace_id,
          run.id,
          node.id,
          Object.keys(context.steps).length,
          node.type,
          json(node),
          json({ status: "unconfirmed" }),
          run.attempts,
          run.workspace_id,
          run.id,
          token,
          Date.now(),
        )
        .run();
      if (!claim.meta.changes)
        throw Object.assign(
          new Error(
            "Savia Request delivery already claimed. Review the run before resubmitting.",
          ),
          { status: 409 },
        );
      headers.set("x-savia-workflow-execution", run.id);
    }
    const path = live
      ? `/api/connectors/${live.id}/actions/${node.flowId}`
      : `/v1/flows/${node.flowId}/runs`;
    const response = await Promise.resolve()
      .then(() =>
        saviaRequestService.fetch(
          new Request("https://savia-request.internal" + path, {
            method: "POST",
            headers,
            body: JSON.stringify({
              versionId: node.versionId,
              mode: live ? "live" : "mock",
              input,
              ...(live ? { revision: live.revision } : {}),
            }),
          }),
        ),
      )
      .catch(() => null);
    const result: unknown = await response?.json().catch(() => null);
    if (
      !response?.ok ||
      !result ||
      typeof result !== "object" ||
      !("status" in result) ||
      result.status !== "success" ||
      (live &&
        (!("versionId" in result) ||
          result.versionId !== node.versionId ||
          !("mode" in result) ||
          result.mode !== "live"))
    ) {
      throw Object.assign(
        new Error(
          "Savia Request run did not succeed. Check connector permissions, version and history.",
        ),
        {
          status: live
            ? 409
            : response?.status && response.status < 500
              ? response.status
              : 0,
        },
      );
    }
    const downstreamRun = result as { id?: unknown; result?: unknown };
    await transaction(db, [
      g.start,
      ...finish({
        status: "success",
        ...(typeof downstreamRun.id === "string"
          ? { runId: downstreamRun.id }
          : {}),
        result: downstreamRun.result ?? null,
      }),
    ]);
    return;
  }
  if (node.type === "create") {
    const input = mapped(node.values);
    const findMatch = async () => {
      if (!node.matchField) return null;
      const object = await getObject(db, run.workspace_id, node.collection);
      if (
        !object.config.fields[node.matchField]?.config?.unique ||
        object.config.fields[node.matchField]?.config?.multiple ||
        !["Textbox", "Dropdown"].includes(
          object.config.fields[node.matchField]?.type,
        )
      )
        throw new Error("Matched creation requires a unique field");
      const match = input[node.matchField];
      if (typeof match !== "string" || !match.trim())
        throw new Error("Matched creation requires a nonempty text key");
      const row = await db
        .prepare(
          "SELECT record_id FROM studio_unique_values WHERE tenant_id=? AND object_name=? AND field_name=? AND value=?",
        )
        .bind(
          run.workspace_id,
          node.collection,
          node.matchField,
          match.trim().toLocaleLowerCase(),
        )
        .first<{ record_id: string }>();
      return row
        ? getRecord(db, run.workspace_id, node.collection, row.record_id)
        : null;
    };
    const existing = await findMatch();
    if (existing) {
      if (node.conflictPolicy === "update") {
        if (!Number.isSafeInteger(existing._version) || existing._version! < 1)
          throw new Error("Matched record has no safe version for update");
        const updated = await updateRecord(
          db,
          run.workspace_id,
          node.collection,
          existing.id,
          input,
          {
            version: existing._version!,
            checkpoint: nativeCheckpoint(existing.id),
          },
        );
        await transaction(db, [g.start, ...finish(updated)]);
      } else {
        await transaction(db, [g.start, ...finish(existing)]);
      }
      return;
    }
    const id = crypto.randomUUID();
    try {
      await createRecord(db, run.workspace_id, node.collection, input, {
        id,
        createdBy: run.owner_id,
        checkpoint: nativeCheckpoint(id),
      });
    } catch (error) {
      // Unique index arbitrates concurrent source events. A replay returns the
      // existing record and checkpoints this execution without overwriting it.
      const winner = await findMatch();
      if (!winner) throw error;
      if (node.conflictPolicy === "update") {
        if (!Number.isSafeInteger(winner._version) || winner._version! < 1)
          throw new Error("Matched record has no safe version for update");
        const updated = await updateRecord(
          db,
          run.workspace_id,
          node.collection,
          winner.id,
          input,
          {
            version: winner._version!,
            checkpoint: nativeCheckpoint(winner.id),
          },
        );
        await transaction(db, [g.start, ...finish(updated)]);
      } else {
        await transaction(db, [g.start, ...finish(winner)]);
      }
    }
    return;
  }
  if (node.type === "update") {
    const id = value(node.recordId);
    if (typeof id !== "string" || !id)
      throw new Error("Update requires a record identifier");
    const record = await getRecord(db, run.workspace_id, node.collection, id);
    if (
      node.expectedVersion !== undefined &&
      value(node.expectedVersion) !== record._version
    )
      throw Object.assign(
        new Error(
          "Record changed since the workflow event. Review before applying results.",
        ),
        { status: 409 },
      );
    await updateRecord(
      db,
      run.workspace_id,
      node.collection,
      id,
      mapped(node.values),
      { version: record._version!, checkpoint: nativeCheckpoint(id) },
    );
    return;
  }
  let output: unknown;
  const effects: D1PreparedStatement[] = [];
  switch (node.type) {
    case "condition": {
      const matches = evaluateWorkflowCondition(node, context);
      next = (matches ? node.next : node.otherwise) ?? null;
      output = { matches };
      break;
    }
    case "transform":
      output = mapped(node.values);
      break;
    case "query": {
      const expected = value(node.value);
      if (
        expected !== null &&
        !["string", "number", "boolean"].includes(typeof expected)
      )
        throw new Error("Query value must be scalar");
      const dialect = dialectFor(db);
      const path = `$.${node.field}`;
      const comparison =
        node.field === "id"
          ? typeof expected === "string"
            ? { sql: "id=?", parameters: [expected] }
            : { sql: "FALSE", parameters: [] }
          : dialect.jsonCompare("data", path, "eq", expected);
      const scalarTypes =
        typeof expected === "number"
          ? "'integer','real'"
          : typeof expected === "boolean"
            ? "'true','false'"
            : "'text'";
      const typeFilter =
        node.field === "id" || expected === null
          ? ""
          : ` AND ${dialect.jsonType("data", path)} IN (${scalarTypes})`;
      const rows = await db
        .prepare(
          `SELECT * FROM studio_records WHERE tenant_id=? AND object_name=? AND deleted_at IS NULL AND ${comparison.sql}${typeFilter} ORDER BY updated_at DESC,id ASC LIMIT ?`,
        )
        .bind(
          run.workspace_id,
          node.collection,
          ...comparison.parameters,
          node.limit,
        )
        .all();
      output = {
        records: rows.results.map(parseRecord),
        count: rows.results.length,
      };
      break;
    }
    case "task":
    case "notification": {
      const title = value(node.title),
        assignee = value(node.assignee);
      if (
        typeof title !== "string" ||
        !title.trim() ||
        title.length > 500 ||
        typeof assignee !== "string" ||
        !assignee ||
        assignee.length > 200
      )
        throw new Error("Task requires a title and assignee");
      const id = crypto.randomUUID();
      effects.push(
        db
          .prepare(
            "INSERT INTO workflow_tasks(workspace_id,id,execution_id,node_id,kind,title,assignee,due_at) VALUES (?,?,?,?,?,?,?,?)",
          )
          .bind(
            run.workspace_id,
            id,
            run.id,
            node.id,
            node.type,
            title,
            assignee,
            node.type === "task" ? now + node.dueDays * 86400000 : null,
          ),
      );
      if (node.type === "task") {
        effects.push(
          ...workflowTaskNotice(
            db,
            run.workspace_id,
            run.id,
            node.id,
            id,
            title.slice(0, 500),
            "",
            assignee,
            now,
          ),
        );
      }
      output = { id };
      break;
    }
    case "delay":
      output = {
        resumeAt: new Date(workflowResumeAt(node, context, now)).toISOString(),
      };
      break;
  }
  await transaction(db, [g.start, ...effects, ...finish(output)]);
}
