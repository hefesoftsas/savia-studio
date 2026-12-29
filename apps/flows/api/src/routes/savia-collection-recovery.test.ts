import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { Hono } from "hono";
import { SignJWT } from "jose";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SaviaCollectionEvent } from "@savia/studio-shared/savia-flows";
import type { ApiContext, Bindings } from "../context";
import {
  createDatabase,
  organizations,
  saviaCollectionTriggers,
  workflows,
} from "../db";
import { saviaCollectionEventRoutes } from "./savia-collection-events";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  execute: vi.fn(),
  getWorkflow: vi.fn(),
  queue: vi.fn(),
  HostError: class extends Error {
    constructor(public status: number) {
      super("Authorization rejected");
    }
  },
}));
vi.mock("../nodes/savia/collection-client", () => ({
  callSaviaCollections: mocks.authorize,
  SaviaCollectionHostError: mocks.HostError,
}));
vi.mock("../services/workflow-executor", () => ({
  WorkflowExecutor: { execute: mocks.execute },
}));
vi.mock("../stores/workflow-store", () => ({
  WorkflowStore: class {
    getWithData = mocks.getWorkflow;
  },
}));

const testEnv = env as Bindings & { TEST_MIGRATIONS: D1Migration[] };
const db = createDatabase(testEnv.DB);
const secret = crypto.randomUUID();
const tenant = "recovery-tenant";
const base = "/internal/savia/collection-events";
const normalAudience = "savia-flows-collection-events";
const recoveryAudience = "savia-flows-collection-event-recovery";
const app = new Hono<ApiContext>();
app.route(base, saviaCollectionEventRoutes);
const bindings = {
  ...testEnv,
  SAVIA_FLOWS_BRIDGE_SECRET: secret,
  WORKFLOW_QUEUE: { send: mocks.queue },
} as unknown as Bindings;
const events = new Map<string, SaviaCollectionEvent>();

function event(
  id: string,
  timestamp = new Date().toISOString(),
): SaviaCollectionEvent {
  const value: SaviaCollectionEvent = {
    id,
    tenant,
    collection: "Tasks",
    operation: "updated",
    recordId: "task-1",
    recordVersion: 1,
    timestamp,
    before: null,
    after: null,
    changedFields: [],
    actor: { kind: "user", id: "user-1" },
  };
  events.set(id, value);
  return value;
}

async function post(
  source: SaviaCollectionEvent,
  path = "/recover",
  audience: string | string[] = recoveryAudience,
) {
  const body = JSON.stringify(source);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  const bodyDigest = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const token = await new SignJWT({
    tenant: source.tenant,
    eventId: source.id,
    bodyDigest,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("savia")
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime("30s")
    .sign(new TextEncoder().encode(secret));
  return app.request(
    path === "/" ? base : base + path,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-savia-flows-event": token,
      },
      body,
    },
    bindings,
  );
}

async function subscription(
  id = "workflow-1",
  options: {
    active?: boolean;
    enabled?: boolean;
    collection?: string;
    createdAt?: Date;
    batch?: boolean;
  } = {},
) {
  const createdAt = options.createdAt ?? new Date(Date.now() - 60_000);
  await db.insert(workflows).values({
    id,
    name: id,
    organizationId: tenant,
    trigger: "savia_collection_event",
    enabled: options.enabled ?? true,
  });
  await db.insert(saviaCollectionTriggers).values({
    workflowId: id,
    organizationId: tenant,
    principalId: "owner",
    active: options.active ?? true,
    createdAt,
    updatedAt: createdAt,
    config: JSON.stringify({
      collection: options.collection ?? "Tasks",
      operations: ["updated"],
      ignoreOwnChanges: true,
      batchWindowSeconds: options.batch ? 60 : 0,
    }),
  });
}

async function admissions(id: string) {
  return (
    await testEnv.DB.prepare(
      "SELECT workflow_id, execution_id, status FROM savia_collection_admissions WHERE event_id = ? ORDER BY workflow_id",
    )
      .bind(id)
      .all<{ workflow_id: string; execution_id: string; status: string }>()
  ).results;
}

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});
beforeEach(async () => {
  await testEnv.DB.prepare("DELETE FROM workflows WHERE organization_id = ?")
    .bind(tenant)
    .run();
  await testEnv.DB.prepare("DELETE FROM organizations WHERE id = ?")
    .bind(tenant)
    .run();
  await db.insert(organizations).values({ id: tenant, name: "Recovery test" });
  events.clear();
  vi.clearAllMocks();
  mocks.queue.mockResolvedValue(undefined);
  mocks.authorize.mockImplementation(async (_env, request) => {
    const source = events.get(request.eventId)!;
    return {
      authorized: true,
      event: {
        ...source,
        changedFields: ["status"],
        after: { status: "done" },
      },
    };
  });
  mocks.getWorkflow.mockImplementation(async (id: string) => ({
    enabled: true,
    data: {
      id,
      name: id,
      trigger: "savia_collection_event",
      nodes: [{ type: "savia-collection-event" }],
      edges: [],
    },
  }));
  mocks.execute.mockResolvedValue({ execution: { error: null } });
});

describe("Savia collection recovery", () => {
  it("separates normal and recovery signatures, including combined audiences", async () => {
    await subscription();
    const source = event("signature");
    expect((await post(source, "/recover", normalAudience)).status).toBe(401);
    expect((await post(source, "/", recoveryAudience)).status).toBe(401);
    expect(
      (await post(source, "/recover", [normalAudience, recoveryAudience]))
        .status,
    ).toBe(401);
    expect(
      (await post(source, "/", [normalAudience, recoveryAudience])).status,
    ).toBe(401);
    expect(await admissions(source.id)).toHaveLength(0);
    expect(mocks.execute).not.toHaveBeenCalled();
    const normal = await post(source, "/", normalAudience);
    expect(normal.status).toBe(200);
    expect(await normal.json()).toEqual({ accepted: 1 });
    expect((await post(source)).status).toBe(409);
  });

  it.each([
    "pending",
    "processing",
    "accepted",
    "skipped",
    "queued",
    "wakeup_pending",
    "recovery_processing",
  ])("rejects any pre-existing %s admission before effects", async (status) => {
    await subscription();
    const source = event("existing-" + status);
    await testEnv.DB.prepare(
      "INSERT INTO savia_collection_admissions (event_id, workflow_id, execution_id, status, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(source.id, "workflow-1", "existing-" + status, status, Date.now())
      .run();
    expect((await post(source)).status).toBe(409);
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect((await admissions(source.id))[0].status).toBe(status);
  });

  it("rejects expired, future, revoked, disabled, unmatched and pre-subscription events", async () => {
    await subscription("revoked", { active: false });
    await subscription("disabled", { enabled: false });
    await subscription("unmatched", { collection: "Other" });
    await subscription("new", { createdAt: new Date(Date.now() + 60_000) });
    for (const source of [
      event("expired", new Date(Date.now() - 86_400_001).toISOString()),
      event("future", new Date(Date.now() + 60_000).toISOString()),
      event("unmatched"),
    ]) {
      expect((await post(source)).status).toBe(409);
      expect(await admissions(source.id)).toHaveLength(0);
    }
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("reserves multiple workflows atomically and admits a concurrent recovery only once", async () => {
    await subscription("workflow-1");
    await subscription("workflow-2");
    const source = event("race");
    const responses = await Promise.all([post(source), post(source)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const success = responses.find((r) => r.status === 200)!;
    expect(await success.json()).toEqual({ recovered: true, accepted: 2 });
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    const rows = await admissions(source.id);
    expect(rows.map((r) => r.status)).toEqual(["accepted", "accepted"]);
    expect(
      mocks.execute.mock.calls.map(([args]) => args.executionId).sort(),
    ).toEqual(rows.map((r) => r.execution_id).sort());
  });

  it("does not let an ordinary delivery claim a recovery in flight", async () => {
    await subscription();
    const source = event("normal-race");
    let release!: () => void;
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mocks.authorize.mockImplementationOnce(async () => {
      entered();
      await gate;
      return { authorized: true, event: source };
    });
    const recovering = post(source);
    await enteredPromise;
    try {
      expect((await post(source, "/", normalAudience)).status).toBe(503);
    } finally {
      release();
    }
    expect((await recovering).status).toBe(200);
    expect(mocks.execute).toHaveBeenCalledTimes(1);
  });

  it("leaves an interrupted attempt blocked and never resumes it through recovery", async () => {
    await subscription();
    const source = event("interrupted");
    mocks.execute.mockRejectedValueOnce(new Error("uncertain execution"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await post(source)).status).toBe(503);
      expect((await admissions(source.id))[0].status).toBe(
        "recovery_processing",
      );
      expect((await post(source)).status).toBe(409);
      expect((await post(source, "/", normalAudience)).status).toBe(503);
      expect(mocks.execute).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  it("rechecks projected filters, ancestry, graph and current authorization", async () => {
    await subscription("filtered");
    await subscription("graph");
    await subscription("denied");
    await testEnv.DB.prepare(
      "UPDATE savia_collection_triggers SET config = json_set(config, '$.conditions', json(?)) WHERE workflow_id = ?",
    )
      .bind(
        JSON.stringify([{ field: "status", source: "after", equals: "open" }]),
        "filtered",
      )
      .run();
    mocks.authorize.mockImplementation(async (_env, request, options) => {
      if (options.workflowId === "denied") throw new mocks.HostError(403);
      return {
        authorized: true,
        event: { ...events.get(request.eventId), after: { status: "done" } },
      };
    });
    mocks.getWorkflow.mockResolvedValue({
      enabled: true,
      data: { trigger: "savia_collection_event", nodes: [], edges: [] },
    });
    const source = event("filters");
    expect((await post(source)).status).toBe(200);
    expect((await admissions(source.id)).map((row) => row.status)).toEqual([
      "skipped",
      "skipped",
      "skipped",
    ]);
    expect(mocks.execute).not.toHaveBeenCalled();

    mocks.authorize.mockImplementation(async (_env, request) => ({
      authorized: true,
      event: {
        ...events.get(request.eventId),
        cause: { depth: 8, workflowIds: [] },
      },
    }));
    const nested = event("ancestry");
    expect((await post(nested)).status).toBe(200);
    expect(
      (await admissions(nested.id)).every((row) => row.status === "skipped"),
    ).toBe(true);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("reauthorizes if the configuring principal changes before execution", async () => {
    await subscription();
    const source = event("principal-change");
    mocks.authorize
      .mockImplementationOnce(async () => {
        await testEnv.DB.prepare(
          "UPDATE savia_collection_triggers SET principal_id = ? WHERE workflow_id = ?",
        )
          .bind("new-owner", "workflow-1")
          .run();
        return { authorized: true, event: source };
      })
      .mockRejectedValueOnce(new mocks.HostError(403));
    expect((await post(source)).status).toBe(200);
    expect(
      mocks.authorize.mock.calls.map(([, , options]) => options.principalId),
    ).toEqual(["owner", "new-owner"]);
    expect((await admissions(source.id))[0].status).toBe("skipped");
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("leaves a transient authorization failure blocked for review", async () => {
    await subscription();
    const source = event("auth-unavailable");
    mocks.authorize.mockRejectedValueOnce(new Error("unavailable"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await post(source)).status).toBe(503);
      expect((await admissions(source.id))[0].status).toBe(
        "recovery_processing",
      );
      expect((await post(source)).status).toBe(409);
      expect(mocks.execute).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("does not bypass batch capacity when promoting a recovery reservation", async () => {
    await subscription("workflow-1", { batch: true });
    const now = Date.now();
    const trigger = await testEnv.DB.prepare(
      "SELECT created_at FROM savia_collection_triggers WHERE workflow_id = ?",
    )
      .bind("workflow-1")
      .first<{ created_at: number }>();
    await testEnv.DB.prepare(
      `INSERT INTO savia_collection_event_batch_groups
       (group_key, bucket_key, workflow_id, organization_id, config_created_at,
        chunk_index, status, due_at, next_attempt_at, created_at, updated_at)
       VALUES ('capacity-group', 'capacity-bucket', ?, ?, ?, 0, 'pending', ?, ?, ?, ?)`,
    )
      .bind("workflow-1", tenant, trigger!.created_at, now, now, now, now)
      .run();
    await testEnv.DB.prepare(
      `WITH RECURSIVE entries(n) AS (
         SELECT 0 UNION ALL SELECT n + 1 FROM entries WHERE n < 4999
       )
       INSERT INTO savia_collection_event_batch_items
       (event_id, workflow_id, bucket_key, chunk_index, group_key, event_json, status, created_at, updated_at)
       SELECT 'capacity-' || n, ?, 'capacity-bucket', 0, 'capacity-group', '{}', 'pending', ?, ?
       FROM entries`,
    )
      .bind("workflow-1", now, now)
      .run();
    const source = event("capacity-recovery");
    expect((await post(source)).status).toBe(503);
    expect((await admissions(source.id))[0].status).toBe("recovery_reserved");
    expect((await post(source)).status).toBe(409);
    expect(mocks.queue).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    const item = await testEnv.DB.prepare(
      "SELECT 1 FROM savia_collection_event_batch_items WHERE event_id = ?",
    )
      .bind(source.id)
      .first();
    expect(item).toBeNull();
  });

  it("deduplicates batched recovery and preserves the ordinary batch queue path", async () => {
    await subscription("workflow-1", { batch: true });
    const source = event("batch");
    const responses = await Promise.all([post(source), post(source)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await responses.find((r) => r.status === 200)!.json()).toEqual({
      recovered: true,
      accepted: 1,
    });
    expect((await admissions(source.id))[0].status).toBe("queued");
    expect(mocks.queue).toHaveBeenCalledTimes(1);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect((await post(source, "/", normalAudience)).status).toBe(200);
    expect(mocks.queue).toHaveBeenCalledTimes(1);
  });
});
