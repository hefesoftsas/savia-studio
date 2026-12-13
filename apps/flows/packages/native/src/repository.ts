import { retryDatabaseConflicts } from "@savia/db/errors";
import { dialectFor } from "@savia/db/dialect";
import { exceedsUtf8Limit, MAX_MANUAL_INPUT_BYTES } from "./limits";
import { WebhookDestinationRepository } from "./webhook-destinations";
import {
  jsonWithSortedKeys,
  workflowDraftSchema,
  type WorkflowDefinition,
  type WorkflowTriggerSummary,
} from "@savia/studio-shared/workflows";
import { fieldEntries } from "@savia/studio-shared/metadata";
import { fail } from "@savia/studio-server/context";
import {
  assertLocalCollection,
  getObject,
  guard,
  transaction,
} from "@savia/studio-server/services";

export type WorkflowRow = {
  workspace_id: string;
  id: string;
  name: string;
  definition: string;
  revision: number;
  enabled: number;
  published_version: string | null;
  created_by: string;
  created_at: string;
  next_run_at: number | null;
};
const WORKFLOW_PAGE_SIZE = 200;

function decodeWorkflowCursor(cursor: string): [string, string] {
  try {
    const parts: unknown = JSON.parse(decodeURIComponent(atob(cursor)));
    if (
      Array.isArray(parts) &&
      parts.length === 2 &&
      parts.every((part) => typeof part === "string" && part.length > 0)
    )
      return [parts[0], parts[1]];
  } catch {
    // Return the same validation error for malformed tokens and tuples.
  }
  return fail("Invalid workflow cursor", 422);
}
type WorkflowWithPublishedTrigger = WorkflowRow & {
  published_trigger_json: string | null;
};
export type ExecutionRow = {
  workspace_id: string;
  id: string;
  workflow_id: string;
  version_id: string;
  owner_id: string;
  initiator_id: string;
  event_key: string;
  status: string;
  node_id: string | null;
  context: string;
  depth: number;
  wake_at: number;
  lease_token: string | null;
  lease_until: number;
  attempts: number;
  error: string | null;
};
function summarizePublishedTrigger(
  value: string | null,
): WorkflowTriggerSummary | null {
  if (!value) return null;
  try {
    const trigger = JSON.parse(value) as WorkflowDefinition["trigger"] | null;
    if (!trigger || typeof trigger.type !== "string") return null;
    return trigger.type === "manual" && typeof trigger.collection === "string"
      ? { type: trigger.type, collection: trigger.collection }
      : { type: trigger.type };
  } catch {
    return null;
  }
}

const parse = ({
  published_trigger_json,
  ...row
}: WorkflowWithPublishedTrigger) => ({
  ...row,
  definition: JSON.parse(row.definition) as WorkflowDefinition,
  published_trigger: summarizePublishedTrigger(published_trigger_json),
});

function safeSimulation(
  nodes: WorkflowDefinition["nodes"],
  current: string | null,
) {
  return (
    nodes.some(
      (node) => node.id === current && node.type === "savia_request",
    ) &&
    nodes.every((node) =>
      node.type === "savia_request"
        ? !node.liveConnector
        : ["condition", "transform", "query", "delay"].includes(node.type),
    )
  );
}

/** All public operations are workspace scoped. The host authorizes the action first. */
export class WorkflowRepository {
  constructor(
    readonly db: D1Database,
    readonly workspace: string,
  ) {}
  private selectWithPublishedTrigger() {
    const trigger = dialectFor(this.db).jsonText("v.definition", "$.trigger");
    return `SELECT w.*,${trigger} AS published_trigger_json FROM workflows w LEFT JOIN workflow_versions v ON v.workspace_id=w.workspace_id AND v.workflow_id=w.id AND v.id=w.published_version`;
  }
  async list(cursor?: string) {
    const qualifiers = ["w.workspace_id=?"];
    const parameters: (string | number)[] = [this.workspace];
    if (cursor) {
      const [createdAt, id] = decodeWorkflowCursor(cursor);
      qualifiers.push("(w.created_at<? OR (w.created_at=? AND w.id>?))");
      parameters.push(createdAt, createdAt, id);
    }
    const { results } = await this.db
      .prepare(
        `${this.selectWithPublishedTrigger()} WHERE ${qualifiers.join(" AND ")} ORDER BY w.created_at DESC,w.id LIMIT ?`,
      )
      .bind(...parameters, WORKFLOW_PAGE_SIZE + 1)
      .all<WorkflowWithPublishedTrigger>();
    const page = results.slice(0, WORKFLOW_PAGE_SIZE);
    const last = page.at(-1);
    return {
      data: page.map(parse),
      nextCursor:
        results.length > WORKFLOW_PAGE_SIZE && last
          ? btoa(encodeURIComponent(JSON.stringify([last.created_at, last.id])))
          : null,
    };
  }
  async get(id: string) {
    const row = await this.db
      .prepare(
        `${this.selectWithPublishedTrigger()} WHERE w.workspace_id=? AND w.id=?`,
      )
      .bind(this.workspace, id)
      .first<WorkflowWithPublishedTrigger>();
    if (!row) fail("Workflow not found", 404);
    return parse(row);
  }
  async create(input: unknown, owner: string) {
    const draft = workflowDraftSchema.parse(input),
      id = crypto.randomUUID();
    await this.db
      .prepare(
        "INSERT INTO workflows(workspace_id,id,name,definition,created_by) VALUES (?,?,?,?,?)",
      )
      .bind(
        this.workspace,
        id,
        draft.name,
        JSON.stringify(draft.definition),
        owner,
      )
      .run();
    return this.get(id);
  }
  async save(id: string, revision: number, input: unknown) {
    const draft = workflowDraftSchema.parse(input);
    const result = await this.db
      .prepare(
        "UPDATE workflows SET name=?,definition=?,revision=revision+1 WHERE workspace_id=? AND id=? AND revision=?",
      )
      .bind(
        draft.name,
        JSON.stringify(draft.definition),
        this.workspace,
        id,
        revision,
      )
      .run();
    if (!result.meta.changes) fail("Draft changed; reload before saving", 409);
    return this.get(id);
  }
  async validate(definition: WorkflowDefinition) {
    for (const node of definition.nodes)
      if (node.type === "webhook")
        await new WebhookDestinationRepository(
          this.db,
          this.workspace,
        ).validate(node.destinationId, node.destinationRevision);
    await this.validateCollections(definition);
  }
  async validateCollections(definition: WorkflowDefinition) {
    for (const item of [definition.trigger, ...definition.nodes]) {
      if (!("collection" in item) || !item.collection) continue;
      await assertLocalCollection(this.db, this.workspace, item.collection);
      const object = await getObject(this.db, this.workspace, item.collection);
      const kind = object.config.studio?.collection?.kind;
      if (kind && kind !== "crm")
        fail("Workflow steps currently support native collections only", 422);
      const fields = new Set(fieldEntries(object).map(([name]) => name));
      if ("type" in item && item.type === "query") fields.add("id");
      if (item.type === "create" || item.type === "savia_request_sync") {
        const { matchField, conflictPolicy, values } = item;
        if (matchField) {
          const field = object.config.fields[matchField];
          if (
            !field?.config?.unique ||
            field.config?.multiple ||
            !["Textbox", "Dropdown"].includes(field.type) ||
            !(matchField in values)
          )
            fail("Matched synchronization requires a mapped unique field", 422);
        }
        if (!matchField && conflictPolicy)
          fail("A conflict policy requires a matched field", 422);
      }
      const used =
        "values" in item
          ? Object.keys(item.values)
          : "field" in item
            ? [item.field]
            : "changedFields" in item
              ? item.changedFields
              : [];
      if (used.some((name) => !fields.has(name)))
        fail(`Unknown field in ${item.collection}`, 422);
      if (
        "conditions" in item &&
        item.conditions?.some(
          (condition) =>
            !fields.has(condition.field) && condition.field !== "id",
        )
      )
        fail(`Unknown field in ${item.collection}`, 422);
    }
  }
  private async publishedScheduleMatches(
    version: string,
    startAt: number,
    intervalMinutes: number,
  ) {
    const row = await this.db
      .prepare(
        "SELECT definition FROM workflow_versions WHERE workspace_id=? AND id=?",
      )
      .bind(this.workspace, version)
      .first<{ definition: string }>();
    if (!row) return false;
    let previous: WorkflowDefinition["trigger"] | undefined;
    try {
      previous = JSON.parse(row.definition)?.trigger;
    } catch {
      // Publishing a corrected draft can also replace unreadable definitions.
      return false;
    }
    return (
      previous?.type === "schedule" &&
      previous.intervalMinutes === intervalMinutes &&
      typeof previous.startAt === "string" &&
      Date.parse(previous.startAt) === startAt
    );
  }
  async publish(id: string, revision: number, owner: string) {
    const draft = await this.get(id);
    if (draft.revision !== revision)
      fail("Draft changed; reload before publishing", 409);
    await this.validate(draft.definition);
    // Lock the draft before inserting its deterministic version ID.
    const draftLock =
      dialectFor(this.db).name === "postgres" ? " FOR UPDATE" : "";
    const version = `${id}:${revision}`,
      g = guard(
        this.db,
        `SELECT revision=? FROM workflows WHERE workspace_id=? AND id=?${draftLock}`,
        [revision, this.workspace, id],
      );
    const trigger = draft.definition.trigger;
    let due: number | null = null;
    let preservedVersion: string | null = null;
    if (trigger.type === "schedule") {
      due = Date.parse(trigger.startAt);
      if (
        draft.published_version &&
        draft.published_version !== version &&
        (await this.publishedScheduleMatches(
          draft.published_version,
          due,
          trigger.intervalMinutes,
        ))
      )
        preservedVersion = draft.published_version;
    }
    const statements = [
      g.start,
      this.db
        .prepare(
          "INSERT INTO workflow_versions(workspace_id,id,workflow_id,definition,owner_id,revision) VALUES (?,?,?,?,?,?) ON CONFLICT(workspace_id,workflow_id,revision) DO NOTHING",
        )
        .bind(
          this.workspace,
          version,
          id,
          JSON.stringify(draft.definition),
          owner,
          revision,
        ),
      this.db
        .prepare(
          "UPDATE workflows SET next_run_at=CASE WHEN published_version=? OR (published_version=? AND next_run_at IS NOT NULL) THEN next_run_at ELSE ? END,published_version=?,enabled=1 WHERE workspace_id=? AND id=?",
        )
        .bind(version, preservedVersion, due, version, this.workspace, id),
      g.end,
    ];
    await retryDatabaseConflicts(() => transaction(this.db, statements));
    return this.get(id);
  }
  async setEnabled(id: string, enabled: boolean) {
    const row = await this.get(id);
    if (enabled && !row.published_version) fail("Publish a version first", 422);
    await this.db
      .prepare("UPDATE workflows SET enabled=? WHERE workspace_id=? AND id=?")
      .bind(enabled ? 1 : 0, this.workspace, id)
      .run();
    return this.get(id);
  }
  async start(
    id: string,
    data: Record<string, unknown>,
    initiator: string,
    key: string,
    expectedVersion?: string,
  ) {
    if (!key || key.length > 150) fail("Invalid execution input", 422);
    const inputJson = JSON.stringify(data);
    if (inputJson.length > MAX_MANUAL_INPUT_BYTES)
      fail("Invalid execution input", 422);
    const eventKey = `manual:${initiator}:${key}`;
    const input = jsonWithSortedKeys(data);
    const readAccepted = async () => {
      const run = await this.db
        .prepare(
          "SELECT * FROM workflow_executions WHERE workspace_id=? AND workflow_id=? AND event_key=? AND initiator_id=?",
        )
        .bind(this.workspace, id, eventKey, initiator)
        .first<ExecutionRow>();
      if (
        run &&
        expectedVersion !== undefined &&
        run.version_id !== expectedVersion
      )
        fail("Execution key was used with a different published version", 409);
      if (run && jsonWithSortedKeys(JSON.parse(run.context).trigger) !== input)
        fail("Execution key was used with different input", 409);
      return run;
    };
    const existing = await readAccepted();
    if (existing) return existing;

    try {
      // Existing executions may have been admitted using the previous limit.
      if (exceedsUtf8Limit(inputJson, MAX_MANUAL_INPUT_BYTES))
        fail("Invalid execution input", 422);
      const row = await this.get(id);
      if (!row.enabled || !row.published_version)
        fail("Workflow is not active", 409);
      if (
        expectedVersion !== undefined &&
        row.published_version !== expectedVersion
      )
        fail("Published workflow changed; refresh and try again", 409);
      const version = await this.db
        .prepare(
          "SELECT definition,owner_id FROM workflow_versions WHERE workspace_id=? AND workflow_id=? AND id=?",
        )
        .bind(this.workspace, id, row.published_version)
        .first<{ definition: string; owner_id: string }>();
      if (!version) fail("Workflow is not active", 409);
      const definition = JSON.parse(version.definition) as WorkflowDefinition;
      if (definition.trigger.type !== "manual")
        fail("This workflow does not accept manual starts", 422);
      const run = crypto.randomUUID();
      const g = guard(
        this.db,
        "SELECT enabled=1 AND published_version=? FROM workflows WHERE workspace_id=? AND id=?",
        [row.published_version, this.workspace, id],
      );
      const statements = [
        g.start,
        this.db
          .prepare(
            "INSERT INTO workflow_executions(workspace_id,id,workflow_id,version_id,owner_id,initiator_id,event_key,node_id,context) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace_id,workflow_id,event_key) DO NOTHING",
          )
          .bind(
            this.workspace,
            run,
            id,
            row.published_version,
            version.owner_id,
            initiator,
            eventKey,
            definition.nodes[0].id,
            JSON.stringify({
              trigger: data,
              before: {},
              steps: {},
              system: {
                owner: version.owner_id,
                workspace: this.workspace,
                initiator,
              },
            }),
          ),
        g.end,
      ];
      await retryDatabaseConflicts(() => transaction(this.db, statements));
    } catch (error) {
      const accepted = await readAccepted();
      if (accepted) return accepted;
      throw error;
    }
    const result = await readAccepted();
    if (!result) fail("Execution key was used with different input", 409);
    return result;
  }
  async executions(id: string) {
    await this.get(id);
    return (
      await this.db
        .prepare(
          "SELECT * FROM workflow_executions WHERE workspace_id=? AND workflow_id=? ORDER BY created_at DESC,id LIMIT 100",
        )
        .bind(this.workspace, id)
        .all<ExecutionRow>()
    ).results;
  }
  async execution(id: string) {
    const row = await this.db
      .prepare(
        "SELECT * FROM workflow_executions WHERE workspace_id=? AND id=?",
      )
      .bind(this.workspace, id)
      .first<ExecutionRow>();
    if (!row) fail("Execution not found", 404);
    const jobs = (
      await this.db
        .prepare(
          "SELECT * FROM workflow_jobs WHERE workspace_id=? AND execution_id=? ORDER BY sequence",
        )
        .bind(this.workspace, id)
        .all<{ node_id: string; input: string; output: string }>()
    ).results.map((j) => ({
      ...j,
      input: JSON.parse(j.input),
      output: JSON.parse(j.output),
    }));
    const deliveries = (
      await this.db
        .prepare(
          "SELECT node_id,sequence,started_at,finished_at,status,error,output FROM workflow_webhook_attempts WHERE workspace_id=? AND execution_id=? ORDER BY node_id,sequence",
        )
        .bind(this.workspace, id)
        .all()
    ).results;
    return { ...row, context: JSON.parse(row.context), jobs, deliveries };
  }
  async cancel(id: string) {
    await this.execution(id);
    const cancelled =
      "EXISTS(SELECT 1 FROM workflow_executions WHERE workspace_id=? AND id=? AND status='cancelled')";
    await retryDatabaseConflicts(() =>
      transaction(this.db, [
        this.db
          .prepare(
            "UPDATE workflow_executions SET status='cancelled',lease_token=NULL,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=? AND status IN ('queued','running','waiting')",
          )
          .bind(this.workspace, id),
        this.db
          .prepare(
            `UPDATE workflow_webhook_attempts SET finished_at=?,error='Delivery outcome unknown after execution cancellation' WHERE workspace_id=? AND execution_id=? AND finished_at IS NULL AND ${cancelled}`,
          )
          .bind(Date.now(), this.workspace, id, this.workspace, id),
        this.db
          .prepare(
            `UPDATE workflow_webhook_deliveries SET state='cancelled' WHERE workspace_id=? AND execution_id=? AND state IN ('prepared','sending','waiting') AND ${cancelled}`,
          )
          .bind(this.workspace, id, this.workspace, id),
      ]),
    );
    return this.execution(id);
  }
  async webhookHistory(cursor?: string) {
    const [time, key] = cursor ? decodeWorkflowCursor(cursor) : ["", ""];
    const rows = await this.db
      .prepare(
        `SELECT e.id,e.status,e.created_at,e.node_id,e.attempts,r.endpoint_id,w.name
    FROM workflow_webhook_receipts r JOIN workflow_executions e ON e.workspace_id=r.workspace_id AND e.id=r.execution_id
    JOIN workflows w ON w.workspace_id=e.workspace_id AND w.id=e.workflow_id
    WHERE r.workspace_id=? AND (?='' OR e.created_at<? OR (e.created_at=? AND e.id<?))
    ORDER BY e.created_at DESC,e.id DESC LIMIT 26`,
      )
      .bind(this.workspace, time, time, time, key)
      .all<{ id: string; created_at: string }>();
    const items = rows.results.slice(0, 25),
      last = items.at(-1);
    return {
      items,
      nextCursor:
        rows.results.length > 25 && last
          ? btoa(encodeURIComponent(JSON.stringify([last.created_at, last.id])))
          : null,
    };
  }
  private async received(id: string) {
    const row = await this.db
      .prepare(
        `SELECT e.id,e.status,e.node_id,e.context,e.version_id,v.definition,w.enabled,w.published_version
    FROM workflow_webhook_receipts r JOIN workflow_executions e ON e.workspace_id=r.workspace_id AND e.id=r.execution_id
    JOIN workflow_versions v ON e.workspace_id=v.workspace_id AND e.version_id=v.id
    JOIN workflows w ON w.workspace_id=e.workspace_id AND w.id=e.workflow_id
    WHERE r.workspace_id=? AND e.id=?`,
      )
      .bind(this.workspace, id)
      .first<{
        id: string;
        status: string;
        node_id: string;
        context: string;
        version_id: string;
        definition: string;
        enabled: number;
        published_version: string;
      }>();
    if (!row) fail("Webhook receipt not found", 404);
    const { nodes, trigger } = JSON.parse(row.definition) as WorkflowDefinition;
    const current = nodes.find((n) => n.id === row.node_id);
    // Resume a checkpoint, never replay a successful step or an external write.
    const allowed =
      row.status === "failed" &&
      row.enabled === 1 &&
      row.version_id === row.published_version &&
      trigger.type === "webhook" &&
      !!current &&
      nodes.every((n) =>
        n.type === "savia_request"
          ? !n.liveConnector
          : ["transform", "condition", "query", "delay"].includes(n.type) ||
            (n.type === "update" &&
              typeof n.expectedVersion === "object" &&
              n.expectedVersion !== null &&
              "ref" in n.expectedVersion &&
              n.expectedVersion.ref === "trigger._version"),
      );
    return { row, allowed };
  }
  async inspectWebhook(id: string) {
    const { row, allowed } = await this.received(id);
    const fields: { path: string; type: string }[] = [];
    const walk = (value: unknown, path: string, depth: number) => {
      if (depth > 8 || fields.length >= 100) return;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [key, child] of Object.entries(value)) {
          if (
            !/^[a-zA-Z_][a-zA-Z_0-9-]{0,79}$/.test(key) ||
            /authorization|cookie|secret|password|token|credential|key/i.test(
              key,
            )
          )
            continue;
          walk(child, path + "." + key, depth + 1);
        }
      } else
        fields.push({
          path,
          type: Array.isArray(value)
            ? "array"
            : value === null
              ? "null"
              : typeof value,
        });
    };
    walk(JSON.parse(row.context).trigger, "trigger", 0);
    return { id, fields, allowed, version: row.version_id, node: row.node_id };
  }
  async resumeWebhook(id: string) {
    const { row, allowed } = await this.received(id);
    if (!allowed) fail("Webhook execution is not safe to resume", 409);
    const change = await this.db
      .prepare(
        `UPDATE workflow_executions SET status='queued',wake_at=0,error=NULL,attempts=0,updated_at=CURRENT_TIMESTAMP
      WHERE workspace_id=? AND id=? AND node_id=? AND status='failed' AND version_id=? AND EXISTS(SELECT 1 FROM workflows WHERE workspace_id=? AND enabled=1 AND published_version=?)`,
      )
      .bind(
        this.workspace,
        id,
        row.node_id,
        row.version_id,
        this.workspace,
        row.version_id,
      )
      .run();
    if (!change.meta.changes) fail("Execution changed", 409);
    return { id, status: "queued" };
  }
  async requestHealth(cursor?: string, issues = false) {
    const [time, key] = cursor ? decodeWorkflowCursor(cursor) : ["", ""];
    const rows = await this.db
      .prepare(
        `SELECT e.id,e.workflow_id,e.status,e.node_id,e.attempts,e.created_at,e.error,w.name,v.definition,j.output,
      (SELECT json_group_array(json_object('node',t.node_id,'id',json_extract(t.output,'$.runId'),'flow',json_extract(t.output,'$.flowId')))
       FROM workflow_jobs t WHERE t.workspace_id=e.workspace_id AND t.execution_id=e.id
       AND t.type IN ('savia_request','savia_request_sync') AND json_type(t.output,'$.runId')='text') AS trace
      FROM workflow_executions e JOIN workflow_versions v ON v.workspace_id=e.workspace_id AND v.id=e.version_id
      JOIN workflows w ON w.workspace_id=e.workspace_id AND w.id=e.workflow_id
      LEFT JOIN workflow_jobs j ON j.workspace_id=e.workspace_id AND j.execution_id=e.id AND j.node_id=e.node_id
      WHERE e.workspace_id=? AND (v.definition LIKE '%"savia_request"%' OR v.definition LIKE '%"savia_request_sync"%' OR v.definition LIKE '%"webhook"%')
      AND (?='' OR e.created_at<? OR (e.created_at=? AND e.id<?))
      ${issues ? "AND (e.status IN ('failed','blocked') OR (e.status='cancelled' AND j.output LIKE '%unconfirmed%')) AND (j.output IS NULL OR j.output NOT LIKE '%\"reviewed\"%')" : ""}
      ORDER BY e.created_at DESC,e.id DESC LIMIT 101`,
      )
      .bind(this.workspace, time, time, time, key)
      .all<{
        id: string;
        status: string;
        node_id: string | null;
        attempts: number;
        created_at: string;
        name: string;
        definition: string;
        output: string | null;
        workflow_id: string;
        trace: string;
        error: string | null;
      }>();
    return {
      nextCursor:
        rows.results.length > 100
          ? btoa(
              encodeURIComponent(
                JSON.stringify([
                  rows.results[99].created_at,
                  rows.results[99].id,
                ]),
              ),
            )
          : null,
      truncated: rows.results.length > 100,
      items: rows.results
        .slice(0, 100)
        .flatMap(({ definition, output, error, trace, ...row }) => {
          const { nodes, trigger } = JSON.parse(
            definition,
          ) as WorkflowDefinition;
          const inbound = trigger.type === "webhook";
          if (
            !inbound &&
            !nodes.some(
              (n) =>
                n.type === "savia_request" || n.type === "savia_request_sync",
            )
          )
            return [];
          const node = nodes.find((n) => n.id === row.node_id);
          const terminal = ["failed", "blocked", "cancelled"].includes(
            row.status,
          );
          const delivery =
            node?.type === "savia_request" && node.liveConnector && output
              ? JSON.parse(output)?.status
              : null;
          const recoverable =
            row.status === "failed" && safeSimulation(nodes, row.node_id);
          const reason =
            row.status === "blocked"
              ? "permission"
              : row.status !== "failed"
                ? null
                : error?.includes("Record changed since")
                  ? "conflict"
                  : error?.includes("Variable unavailable")
                    ? "mapping"
                    : node?.type === "savia_request" ||
                        node?.type === "savia_request_sync"
                      ? "request"
                      : "workflow";
          return [
            {
              ...row,
              requests: (
                JSON.parse(trace) as {
                  node: string;
                  id: string;
                  flow?: string;
                }[]
              ).flatMap((job) => {
                const step = nodes.find((n) => n.id === job.node);
                return step?.type === "savia_request"
                  ? [{ ...job, flow: step.flowId }]
                  : step?.type === "savia_request_sync" && job.flow
                    ? [{ ...job, flow: job.flow }]
                    : [];
              }),
              delivery:
                terminal && ["unconfirmed", "reviewed"].includes(delivery)
                  ? delivery
                  : null,
              recoverable,
              reason,
              flow:
                node?.type === "savia_request" ||
                node?.type === "savia_request_sync"
                  ? node.flowId
                  : inbound
                    ? "Webhook"
                    : null,
            },
          ];
        }),
    };
  }

  async retrySimulation(id: string) {
    const row = await this.db
      .prepare(
        "SELECT e.node_id,e.version_id,v.definition FROM workflow_executions e JOIN workflow_versions v ON e.workspace_id=v.workspace_id AND e.version_id=v.id WHERE e.workspace_id=? AND e.id=? AND e.status='failed'",
      )
      .bind(this.workspace, id)
      .first<{ node_id: string; version_id: string; definition: string }>();
    if (!row || !safeSimulation(JSON.parse(row.definition).nodes, row.node_id))
      fail("Only failed read-only simulations can be recovered", 409);
    const change = await this.db
      .prepare(
        "UPDATE workflow_executions SET status='queued',attempts=0,wake_at=0,error=NULL,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=? AND id=? AND version_id=? AND node_id=? AND status='failed'",
      )
      .bind(this.workspace, id, row.version_id, row.node_id)
      .run();
    if (!change.meta.changes) fail("Execution is no longer eligible", 409);
    return { id, status: "queued" };
  }

  async reviewRequest(id: string, principal: string) {
    const result = await this.db
      .prepare(
        `UPDATE workflow_jobs SET output=? WHERE workspace_id=? AND execution_id=? AND type IN ('savia_request','savia_request_sync') AND output=?
      AND (node_id=(SELECT node_id FROM workflow_executions WHERE workspace_id=? AND id=? AND status IN ('failed','cancelled','blocked'))
        OR node_id LIKE (SELECT node_id || ':page:%' FROM workflow_executions WHERE workspace_id=? AND id=? AND status IN ('failed','cancelled','blocked')))`,
      )
      .bind(
        JSON.stringify({
          status: "reviewed",
          reviewedBy: principal,
          reviewedAt: new Date().toISOString(),
        }),
        this.workspace,
        id,
        JSON.stringify({ status: "unconfirmed" }),
        this.workspace,
        id,
        this.workspace,
        id,
      )
      .run();
    if (!result.meta.changes) fail("No unconfirmed delivery to review", 409);
    return { id, status: "reviewed" };
  }

  async retry(id: string) {
    const sent = await this.db
      .prepare(
        `SELECT 1 FROM workflow_jobs j JOIN workflow_executions e ON e.workspace_id=j.workspace_id AND e.id=j.execution_id
         WHERE j.workspace_id=? AND j.execution_id=? AND
         ((j.type='savia_request' AND j.node_id=e.node_id) OR
          (j.type='savia_request_sync' AND j.node_id LIKE e.node_id || ':page:%' AND j.output LIKE '%"unconfirmed"%'))`,
      )
      .bind(this.workspace, id)
      .first();
    if (sent)
      fail(
        "Savia Request delivery already claimed. Review before starting a new execution.",
        409,
      );
    const g = guard(
      this.db,
      "SELECT EXISTS(SELECT 1 FROM workflow_executions WHERE workspace_id=? AND id=? AND status IN ('failed','blocked'))",
      [this.workspace, id],
    );
    await transaction(this.db, [
      g.start,
      this.db
        .prepare(
          "UPDATE workflow_webhook_deliveries SET generation_attempts=0,retry_generation=retry_generation+1 WHERE workspace_id=? AND execution_id=? AND node_id=(SELECT node_id FROM workflow_executions WHERE workspace_id=? AND id=?)",
        )
        .bind(this.workspace, id, this.workspace, id),
      this.db
        .prepare(
          "UPDATE workflow_executions SET status='queued',attempts=0,wake_at=0,error=NULL WHERE workspace_id=? AND id=?",
        )
        .bind(this.workspace, id),
      g.end,
    ]);
    return this.execution(id);
  }
  async inbox(user: string) {
    return (
      await this.db
        .prepare(
          "SELECT * FROM workflow_tasks WHERE workspace_id=? AND assignee=? ORDER BY CASE WHEN status='open' THEN 0 ELSE 1 END,created_at DESC,id LIMIT 200",
        )
        .bind(this.workspace, user)
        .all<{ id: string; status: string; title: string; kind: string }>()
    ).results;
  }
  async resolveTask(id: string, user: string) {
    const result = await this.db
      .prepare(
        "UPDATE workflow_tasks SET status='done' WHERE workspace_id=? AND id=? AND assignee=?",
      )
      .bind(this.workspace, id, user)
      .run();
    if (!result.meta.changes) fail("Assigned item not found", 404);
  }
}
