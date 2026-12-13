import { expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { makeConfig } from "@savia/studio-shared/metadata";
import { migrationStatements } from "./migration-statements";
import { createObject } from "../src/schema";
import { WorkflowRepository } from "../src/workflows/repository";
import { processWorkflows } from "../src/workflows/runtime";

async function migrate(db: D1Database) {
  for (const name of readdirSync("migrations")
    .filter((file) => file.endsWith(".sql"))
    .sort())
    for (const sql of migrationStatements(
      readFileSync(`migrations/${name}`, "utf8"),
    ))
      await db.prepare(sql).run();
}

async function collection(db: D1Database, tenant: string) {
  await createObject(db, tenant, {
    name: "sync_orders",
    label: "Sync orders",
    config: makeConfig({
      external_key: {
        type: "Textbox",
        label: "External key",
        config: { unique: true },
      },
      title: { type: "Textbox", label: "Title" },
    }),
  });
}

async function scheduledSync(
  db: D1Database,
  tenant: string,
  owner: string,
  startAt: number,
) {
  const repo = new WorkflowRepository(db, tenant);
  const draft = await repo.create(
    {
      name: "Paged order import",
      definition: {
        trigger: {
          type: "schedule",
          intervalMinutes: 1,
          startAt: new Date(startAt).toISOString(),
        },
        nodes: [
          {
            id: "sync_orders",
            type: "savia_request_sync",
            flowId: "orders",
            versionId: "orders-v1",
            input: {},
            collection: "sync_orders",
            cursorInput: "cursor",
            rowsPath: "items",
            cursorPath: "nextCursor",
            values: { external_key: "id", title: "label" },
            matchField: "external_key",
            conflictPolicy: "skip",
          },
        ],
      },
    },
    owner,
  );
  await repo.publish(draft.id, draft.revision, owner);
  return { repo, workflowId: draft.id };
}

function service(fetch: (cursor: string) => Promise<Response>) {
  return {
    fetch: async (request: Request) => {
      const body = (await request.json()) as {
        input?: Record<string, string>;
      };
      return fetch(body.input?.cursor ?? "");
    },
  };
}

it("resumes a failed row, pages multiple rows, keeps the cursor between schedule runs, and scopes writes", async () => {
  const studio = await getPlatformProxy<{ DB: D1Database }>({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  const db = studio.env.DB;
  const tenant = "tenant:8801";
  const otherTenant = "tenant:8802";
  const owner = "local-owner";
  const now = Date.now();
  try {
    await migrate(db);
    for (const sql of migrationStatements(
      readFileSync(
        new URL(
          "../../db/migrations/0126_request_workflow_sync.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    ))
      await db.prepare(sql).run();
    await collection(db, tenant);
    await collection(db, otherTenant);
    const { repo, workflowId } = await scheduledSync(db, tenant, owner, now);
    let failSecondRow = true;
    const cursors: string[] = [];
    const requests = service(async (cursor) => {
      cursors.push(cursor);
      if (cursor === "")
        return Response.json({
          status: "success",
          result: {
            response: {
              items: [
                { id: "A", label: "First" },
                { id: "B", label: "Second" },
              ],
              nextCursor: "page-2",
            },
          },
        });
      if (cursor === "page-2")
        return Response.json({
          status: "success",
          result: {
            response: {
              items: [{ id: "C", label: "Third" }],
              nextCursor: null,
            },
          },
        });
      return Response.json({
        status: "success",
        result: { response: { items: [], nextCursor: cursor } },
      });
    });
    await db
      .prepare(
        `CREATE TRIGGER fail_sync_second_row BEFORE INSERT ON studio_records
         WHEN NEW.object_name='sync_orders' AND json_extract(NEW.data,'$.external_key')='B'
         BEGIN SELECT CASE WHEN ${failSecondRow ? 1 : 0}=1 THEN RAISE(ABORT,'temporary row failure') END; END`,
      )
      .run();
    await processWorkflows(db, async ({ workspace }) => workspace === tenant, {
      now,
      saviaRequestService: requests,
    });
    const checkpoint = await db
      .prepare(
        "SELECT cursor,row_offset FROM workflow_request_sync_checkpoints WHERE workspace_id=? AND workflow_id=? AND node_id='sync_orders'",
      )
      .bind(tenant, workflowId)
      .first<{ cursor: string; row_offset: number }>();
    expect(checkpoint).toEqual({ cursor: "", row_offset: 1 });
    const firstRows = await db
      .prepare(
        "SELECT id FROM studio_records WHERE tenant_id=? AND object_name='sync_orders'",
      )
      .bind(tenant)
      .all();
    expect(firstRows.results).toHaveLength(1);
    failSecondRow = false;
    await db.prepare("DROP TRIGGER fail_sync_second_row").run();
    await processWorkflows(db, async ({ workspace }) => workspace === tenant, {
      now: now + 6_000,
      saviaRequestService: requests,
    });
    expect(
      (await repo.executions(workflowId)).map((execution) => execution.status),
    ).toEqual(["completed"]);
    const completedExecution = (await repo.executions(workflowId))[0];
    expect(
      await db
        .prepare(
          "SELECT COUNT(*) AS count FROM workflow_request_sync_pages WHERE workspace_id=? AND execution_id=?",
        )
        .bind(tenant, completedExecution.id)
        .first<{ count: number }>(),
    ).toMatchObject({ count: 0 });
    const completedDetails = await repo.execution(completedExecution.id);
    expect(
      JSON.stringify(completedDetails.jobs.map((job) => job.output)),
    ).not.toMatch(/First|Second|Third|items/);
    const resumedRows = await db
      .prepare(
        "SELECT data FROM studio_records WHERE tenant_id=? AND object_name='sync_orders'",
      )
      .bind(tenant)
      .all<{ data: string }>();
    expect(resumedRows.results).toHaveLength(3);
    expect(
      resumedRows.results.map(({ data }) => JSON.parse(data).external_key),
    ).toEqual(["A", "B", "C"]);
    expect(
      await db
        .prepare(
          "SELECT cursor,row_offset FROM workflow_request_sync_checkpoints WHERE workspace_id=? AND workflow_id=? AND node_id='sync_orders'",
        )
        .bind(tenant, workflowId)
        .first(),
    ).toEqual({ cursor: "page-2", row_offset: 0 });

    await processWorkflows(db, async ({ workspace }) => workspace === tenant, {
      now: now + 60_001,
      saviaRequestService: requests,
    });
    expect(cursors).toEqual(["", "page-2", "page-2"]);
    const callsBeforeDenial = cursors.length;
    const otherRows = await db
      .prepare(
        "SELECT COUNT(*) AS count FROM studio_records WHERE tenant_id=? AND object_name='sync_orders'",
      )
      .bind(otherTenant)
      .first<{ count: number }>();
    expect(otherRows?.count).toBe(0);
    expect(
      await db
        .prepare(
          "SELECT COUNT(*) AS count FROM workflow_request_sync_checkpoints WHERE workspace_id=?",
        )
        .bind(otherTenant)
        .first<{ count: number }>(),
    ).toMatchObject({ count: 0 });
    const denied = await scheduledSync(db, otherTenant, owner, now + 120_000);
    await processWorkflows(db, async () => false, {
      now: now + 120_000,
      saviaRequestService: requests,
    });
    expect((await denied.repo.executions(denied.workflowId))[0].status).toBe(
      "blocked",
    );
    expect(cursors).toHaveLength(callsBeforeDenial);
  } finally {
    vi.unstubAllGlobals();
    await studio.dispose();
  }
}, 90_000);

it("serializes overlapping scheduled runs for the same cursor", async () => {
  const studio = await getPlatformProxy<{ DB: D1Database }>({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  const db = studio.env.DB;
  const tenant = "tenant:8811";
  const owner = "local-owner";
  const now = Date.now();
  let signalFirstRequest!: () => void;
  let finishFirstRequest!: () => void;
  const firstRequest = new Promise<void>((resolve) => {
    signalFirstRequest = resolve;
  });
  const firstResponseGate = new Promise<void>((resolve) => {
    finishFirstRequest = resolve;
  });
  let blockedOnce = false;
  let workerOne: Promise<void> | undefined;
  try {
    await migrate(db);
    for (const sql of migrationStatements(
      readFileSync(
        new URL(
          "../../db/migrations/0126_request_workflow_sync.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    ))
      await db.prepare(sql).run();
    await collection(db, tenant);
    const { repo, workflowId } = await scheduledSync(db, tenant, owner, now);
    const requests = service(async (cursor) => {
      if (!blockedOnce) {
        blockedOnce = true;
        signalFirstRequest();
        await firstResponseGate;
      }
      return Response.json({
        status: "success",
        result: {
          response: {
            items: cursor ? [] : [{ id: "A", label: "Only once" }],
            nextCursor: cursor || "page-2",
          },
        },
      });
    });
    workerOne = processWorkflows(db, async () => true, {
      now,
      maxSteps: 1,
      saviaRequestService: requests,
    });
    await firstRequest;
    const published = await repo.get(workflowId);
    await db
      .prepare(
        "INSERT INTO workflow_executions(workspace_id,id,workflow_id,version_id,owner_id,initiator_id,event_key,node_id,context) VALUES (?,?,?,?,?,?,?,?,?)",
      )
      .bind(
        tenant,
        crypto.randomUUID(),
        workflowId,
        published.published_version,
        owner,
        owner,
        "schedule:concurrent-second-run",
        "sync_orders",
        JSON.stringify({
          trigger: { scheduledAt: new Date(now + 60_000).toISOString() },
          before: {},
          steps: {},
          system: { owner, workspace: tenant },
        }),
      )
      .run();
    await processWorkflows(db, async () => true, {
      now: now + 1_000,
      maxSteps: 1,
      saviaRequestService: requests,
    });
    expect(
      (await repo.executions(workflowId))
        .map((execution) => execution.status)
        .sort(),
    ).toEqual(["queued", "running"]);
    finishFirstRequest();
    await workerOne;
    await processWorkflows(db, async () => true, {
      now: now + 7_000,
      maxSteps: 2,
      saviaRequestService: requests,
    });
    expect(
      (await repo.executions(workflowId)).map((execution) => execution.status),
    ).toEqual(["completed", "completed"]);
    const records = await db
      .prepare(
        "SELECT data FROM studio_records WHERE tenant_id=? AND object_name='sync_orders'",
      )
      .bind(tenant)
      .all<{ data: string }>();
    expect(records.results).toHaveLength(1);
    expect(JSON.parse(records.results[0].data).external_key).toBe("A");
  } finally {
    finishFirstRequest?.();
    await workerOne?.catch(() => undefined);
    await studio.dispose();
  }
}, 90_000);
