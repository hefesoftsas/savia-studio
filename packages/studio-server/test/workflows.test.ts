import { migrationStatements } from "./migration-statements";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { readFileSync, readdirSync } from "node:fs";
import { makeConfig } from "@savia/studio-shared/metadata";
import {
  createRecord,
  updateRecord,
  getRecord,
  deleteRecord,
  restoreRecord,
} from "../src/services";
import { WorkflowRepository } from "../src/workflows/repository";
import { processWorkflows } from "../src/workflows/runtime";
import type { WorkflowDefinition } from "@savia/studio-shared/workflows";
import { createStudioApp } from "../src/index";
import { createObject } from "../src/schema";
let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
let db: D1Database;
const tenant = "domain:general",
  owner = "user-general";
let serial = 0;
async function published(definition: WorkflowDefinition) {
  const repo = new WorkflowRepository(db, tenant);
  const draft = await repo.create(
    { name: `Flow ${++serial}`, definition },
    owner,
  );
  await repo.publish(draft.id, draft.revision, owner);
  return { repo, id: draft.id };
}
const manual = (nodes: WorkflowDefinition["nodes"]): WorkflowDefinition => ({
  trigger: { type: "manual", collection: "requests" },
  nodes,
});
const valueFlow = (value: string): WorkflowDefinition =>
  manual([{ id: "value", type: "transform", values: { result: value } }]);
beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  db = platform.env.DB;
  for (const name of readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    for (const sql of migrationStatements(
      readFileSync(`migrations/${name}`, "utf8"),
    ))
      await db.prepare(sql).run();
  }
  for (const scope of [tenant, "domain:other"]) {
    await db
      .prepare(
        "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES (?,?,?,?)",
      )
      .bind(
        scope,
        "requests",
        "Requests",
        JSON.stringify(
          makeConfig({
            title: { type: "Textbox", label: "Title" },
            amount: { type: "Number", label: "Amount" },
            status: { type: "Textbox", label: "Status" },
          }),
        ),
      )
      .run();
  }
});
afterAll(async () => platform?.dispose());
describe("general workflows on real D1", () => {
  it("synchronizes unique external keys with explicit skip and update policies", async () => {
    const collection = "synced_contacts";
    await createObject(db, tenant, {
      name: collection,
      label: "External contacts",
      config: makeConfig({
        external_key: {
          type: "Textbox",
          label: "Key",
          config: { unique: true },
        },
        title: { type: "Textbox", label: "Title" },
      }),
    });
    const definition = (
      conflictPolicy: "skip" | "update",
      matchField = "external_key",
    ) =>
      manual([
        {
          id: "sync",
          type: "create",
          collection,
          matchField,
          conflictPolicy,
          values: {
            external_key: { ref: "trigger.key" },
            title: { ref: "trigger.title" },
          },
        },
      ]);
    await expect(published(definition("skip", "title"))).rejects.toThrow(
      /unique/i,
    );
    for (const [policy, title, expected] of [
      ["skip", "initial", "initial"],
      ["skip", "ignored", "initial"],
      ["update", "changed", "changed"],
    ] as const) {
      const { repo, id } = await published(definition(policy));
      const run = await repo.start(
        id,
        { key: "Ref-001", title },
        owner,
        crypto.randomUUID(),
      );
      await processWorkflows(db, async () => true);
      const result = await repo.execution(run.id);
      expect(result.status).toBe("completed");
      const records = await db
        .prepare(
          "SELECT data FROM studio_records WHERE tenant_id=? AND object_name=?",
        )
        .bind(tenant, collection)
        .all<{ data: string }>();
      expect(records.results).toHaveLength(1);
      expect(JSON.parse(records.results[0].data).title).toBe(expected);
    }
  }, 30000);
  it("runs pinned Savia Request steps through the tenant-scoped mock service", async () => {
    const { repo, id } = await published(
      manual([
        {
          id: "request_1",
          type: "savia_request",
          flowId: "quote-service",
          versionId: "version-7",
          input: { "postal.code": { ref: "trigger.postal_code" }, empty: null },
        },
      ]),
    );
    const started = await repo.start(
      id,
      { postal_code: 42 },
      owner,
      "savia-request-mock",
    );
    let request: Request | undefined;
    await processWorkflows(db, async () => true, {
      saviaRequestService: {
        fetch: async (value) => {
          request = value;
          return Response.json({
            id: "request-run-1",
            status: "success",
            result: { answer: 8 },
            steps: [{ responseJson: { secret: "must not be copied" } }],
          });
        },
      },
    });
    expect(request?.url).toBe(
      "https://savia-request.internal/v1/flows/quote-service/runs",
    );
    expect(request?.headers.get("x-savia-tenant")).toBe(tenant);
    expect(request?.headers.get("x-savia-actor")).toBe(owner);
    expect(await request?.json()).toEqual({
      versionId: "version-7",
      mode: "mock",
      input: { "postal.code": "42", empty: "" },
    });
    const execution = await repo.execution(started.id);
    expect(execution.status).toBe("completed");
    expect(execution.jobs[0].output).toEqual({
      status: "success",
      runId: "request-run-1",
      result: { answer: 8 },
    });
    const health = await repo.requestHealth();
    expect(health.items.find((item) => item.id === started.id)).toMatchObject({
      workflow_id: id,
      requests: [{ id: "request-run-1", flow: "quote-service" }],
    });
    expect(JSON.stringify(health)).not.toContain("answer");
  });

  it.each(["success", "lost response", "expired lease"])(
    "claims a live connector once on %s",
    async (scenario) => {
      const liveConnector = { id: "crm", revision: crypto.randomUUID() };
      const { repo, id } = await published(
        manual([
          {
            id: "send",
            type: "savia_request",
            flowId: "lookup",
            versionId: "v1",
            liveConnector,
            input: { city: { ref: "trigger.city" } },
            next: "copy",
          },
          {
            id: "copy",
            type: "transform",
            values: { answer: { ref: "steps.send.result.answer" } },
          },
        ]),
      );
      const started = await repo.start(
        id,
        { city: "sample" },
        owner,
        crypto.randomUUID(),
      );
      const fetch = vi.fn(async (request: Request) => {
        if (scenario === "expired lease")
          await db
            .prepare(
              "UPDATE workflow_executions SET lease_until=0 WHERE workspace_id=? AND id=?",
            )
            .bind(tenant, started.id)
            .run();
        if (scenario !== "success") throw new Error("delivery uncertain");
        return Response.json({
          id: "request-run",
          status: "success",
          mode: "live",
          versionId: "v1",
          result: { answer: 42 },
        });
      });
      const service = { fetch };
      await processWorkflows(db, async () => true, {
        saviaRequestService: service,
      });
      await processWorkflows(db, async () => true, {
        saviaRequestService: service,
        now: Date.now() + 60000,
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      const request = fetch.mock.calls[0][0];
      expect(request.url).toBe(
        "https://savia-request.internal/api/connectors/crm/actions/lookup",
      );
      expect(request.headers.get("x-savia-workflow-execution")).toBe(
        started.id,
      );
      expect(await request.json()).toEqual({
        revision: liveConnector.revision,
        mode: "live",
        versionId: "v1",
        input: { city: "sample" },
      });
      const run = await repo.execution(started.id);
      expect(run.status).toBe(scenario === "success" ? "completed" : "failed");
      if (scenario === "success")
        expect(run.jobs[1].output).toEqual({ answer: 42 });
      else {
        expect(run.jobs[0].output).toEqual({ status: "unconfirmed" });
        expect(
          (await repo.requestHealth()).items.find(
            (item) => item.id === started.id,
          ),
        ).toMatchObject({ delivery: "unconfirmed", recoverable: false });
        await expect(repo.retrySimulation(started.id)).rejects.toThrow();
        await expect(repo.retry(started.id)).rejects.toThrow(/claimed/);
        await repo.reviewRequest(started.id, owner);
        await expect(repo.reviewRequest(started.id, owner)).rejects.toThrow();
        await expect(repo.retry(started.id)).rejects.toThrow();
        expect(
          (await repo.requestHealth()).items.find(
            (item) => item.id === started.id,
          ),
        ).toMatchObject({ delivery: "reviewed", status: "failed" });
        expect(
          (await new WorkflowRepository(db, "domain:other").requestHealth())
            .items,
        ).toEqual([]);
      }
    },
  );

  it("accepts one webhook per event, writes its mapped result and prevents a sync echo", async () => {
    const { WebhookEndpointRepository, acceptWorkflowWebhook } =
      await import("../src/workflows/webhook-endpoints");
    const record = await createRecord(db, tenant, "requests", {
      title: "original",
      status: "pending",
    });
    const outbound = await published({
      trigger: {
        type: "updated",
        collection: "requests",
        changedFields: ["title"],
      },
      nodes: [
        {
          id: "send",
          type: "savia_request",
          flowId: "sync",
          versionId: "v1",
          input: { name: { ref: "trigger.title" } },
          next: "save",
        },
        {
          id: "save",
          type: "update",
          collection: "requests",
          recordId: { ref: "trigger.id" },
          expectedVersion: { ref: "trigger._version" },
          values: { status: { ref: "steps.send.result.status" } },
        },
      ],
    });
    const incoming = await published({
      trigger: { type: "webhook" },
      nodes: [
        {
          id: "lookup",
          type: "savia_request",
          flowId: "lookup",
          versionId: "v1",
          input: { name: { ref: "trigger.name" } },
          next: "save",
        },
        {
          id: "save",
          type: "update",
          collection: "requests",
          recordId: { ref: "trigger.id" },
          expectedVersion: { ref: "trigger._version" },
          values: { status: { ref: "steps.lookup.result.status" } },
        },
      ],
    });
    try {
      const endpoint = await new WebhookEndpointRepository(db, tenant).ensure(
        incoming.id,
      );
      const message = {
        endpointId: endpoint.id,
        secret: endpoint.secret!,
        key: "ev-a",
        data: { id: record.id, _version: 1, name: "remote" },
      };
      const accept = (m: typeof message) =>
        acceptWorkflowWebhook(db, m, async () => true);
      await expect(accept({ ...message, secret: "invalid" })).rejects.toThrow();
      await accept(message);
      expect((await accept(message)).duplicate).toBe(true);
      await expect(
        accept({ ...message, data: { ...message.data, name: "different" } }),
      ).rejects.toThrow();
      const fetch = vi.fn(async (req: Request) => {
        const body = (await req.json()) as { input: { name: string } };
        return Response.json({
          status: "success",
          result: { status: body.input.name },
        });
      });
      const tick = () =>
        processWorkflows(db, async () => true, {
          saviaRequestService: { fetch },
        });
      await tick();
      expect((await getRecord(db, tenant, "requests", record.id)).status).toBe(
        "remote",
      );
      expect(await outbound.repo.executions(outbound.id)).toHaveLength(0);
      await updateRecord(
        db,
        tenant,
        "requests",
        record.id,
        { title: "local" },
        { version: 2 },
      );
      await tick();
      await tick();
      expect((await getRecord(db, tenant, "requests", record.id)).status).toBe(
        "local",
      );
      expect(await outbound.repo.executions(outbound.id)).toHaveLength(1);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      await incoming.repo.setEnabled(incoming.id, false);
      await outbound.repo.setEnabled(outbound.id, false);
    }
  });

  it("tracks direct webhook sync and leaves conflicting changes for review", async () => {
    const { WebhookEndpointRepository, acceptWorkflowWebhook } =
      await import("../src/workflows/webhook-endpoints");
    const record = await createRecord(db, tenant, "requests", {
      status: "local",
    });
    const { repo, id } = await published({
      trigger: { type: "webhook" },
      nodes: [
        {
          id: "update_source",
          type: "update",
          collection: "requests",
          recordId: { ref: "trigger.id" },
          expectedVersion: { ref: "trigger._version" },
          values: { status: { ref: "trigger.state" } },
        },
      ],
    });
    try {
      const endpoint = await new WebhookEndpointRepository(db, tenant).ensure(
        id,
      );
      const send = async (key: string, state: string) => {
        const receipt = await acceptWorkflowWebhook(
          db,
          {
            endpointId: endpoint.id,
            secret: endpoint.secret!,
            key,
            data: { id: record.id, _version: 1, state },
          },
          async () => true,
        );
        await processWorkflows(db, async () => true);
        return receipt.executionId;
      };
      await send("first", "approved");
      const conflict = await send("second", "stale");
      expect((await getRecord(db, tenant, "requests", record.id)).status).toBe(
        "approved",
      );
      const item = (await repo.requestHealth()).items.find(
        (r) => r.id === conflict,
      );
      expect(item).toMatchObject({
        status: "failed",
        reason: "conflict",
        recoverable: false,
        flow: "Webhook",
      });
      await expect(repo.retrySimulation(conflict)).rejects.toThrow();
      const history = await repo.webhookHistory();
      expect(history.items.map((item) => item.id)).toContain(conflict);
      const inspection = await repo.inspectWebhook(conflict);
      expect(inspection.fields).toContainEqual({
        path: "trigger.state",
        type: "string",
      });
      expect(JSON.stringify(inspection)).not.toContain("stale");
      await expect(
        new WorkflowRepository(db, "domain:other").inspectWebhook(conflict),
      ).rejects.toThrow();
      await repo.resumeWebhook(conflict);
      await expect(repo.resumeWebhook(conflict)).rejects.toThrow();
      await processWorkflows(db, async () => true);
      expect((await getRecord(db, tenant, "requests", record.id)).status).toBe(
        "approved",
      );
      expect(
        (await repo.requestHealth(undefined, true)).items.some(
          (row) => row.id === conflict,
        ),
      ).toBe(true);
      await repo.setEnabled(id, false);
      await expect(repo.resumeWebhook(conflict)).rejects.toThrow();
    } finally {
      await repo.setEnabled(id, false);
    }
  });

  it("recovers a failed simulation without exposing input through health", async () => {
    const { repo, id } = await published(
      manual([
        {
          id: "lookup",
          type: "savia_request",
          flowId: "lookup",
          versionId: "v1",
          input: { city: { ref: "trigger.city" } },
        },
      ]),
    );
    const run = await repo.start(
      id,
      { city: "private-value" },
      owner,
      crypto.randomUUID(),
    );
    const execute = (ok: boolean) =>
      processWorkflows(db, async () => true, {
        saviaRequestService: {
          fetch: () =>
            Response.json(
              { status: ok ? "success" : "failed", result: {} },
              { status: ok ? 200 : 409 },
            ),
        },
      });
    await execute(false);
    const report = await repo.requestHealth();
    expect(report.items.find((item) => item.id === run.id)).toMatchObject({
      recoverable: true,
      status: "failed",
    });
    expect(JSON.stringify(report)).not.toContain("private-value");
    await repo.retrySimulation(run.id);
    await expect(repo.retrySimulation(run.id)).rejects.toThrow();
    await execute(true);
    expect((await repo.execution(run.id)).status).toBe("completed");
  });

  it.each([false, true])(
    "maps a created record to a connector and guards against intervening edits (%s)",
    async (edited) => {
      const { repo, id } = await published({
        trigger: { type: "created", collection: "requests" },
        nodes: [
          {
            id: "lookup",
            type: "savia_request",
            flowId: "lookup",
            versionId: "v1",
            input: { query: { ref: "trigger.title" } },
            next: "write",
          },
          {
            id: "write",
            type: "update",
            collection: "requests",
            recordId: { ref: "trigger.id" },
            expectedVersion: { ref: "trigger._version" },
            values: { status: { ref: "steps.lookup.result.status" } },
          },
        ],
      });
      const record = await createRecord(db, tenant, "requests", {
        title: "sample",
        status: "new",
      });
      const fetch = vi.fn(async (request: Request) => {
        if (edited)
          await updateRecord(
            db,
            tenant,
            "requests",
            record.id,
            { status: "manual" },
            { version: 1 },
          );
        return Response.json({
          id: "result",
          status: "success",
          result: { status: "synced" },
        });
      });
      await processWorkflows(db, async () => true, {
        saviaRequestService: { fetch },
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await fetch.mock.calls[0][0].json()).toMatchObject({
        input: { query: "sample" },
      });
      expect((await getRecord(db, tenant, "requests", record.id)).status).toBe(
        edited ? "manual" : "synced",
      );
      const runs = await repo.executions(id);
      expect(runs).toHaveLength(1);
      expect(runs[0].status).toBe(edited ? "failed" : "completed");
      await repo.setEnabled(id, false);
    },
  );

  it("filters combined events before creating executions and preserves snapshots", async () => {
    const { repo, id } = await published({
      trigger: {
        type: "created_or_updated",
        collection: "requests",
        changedFields: ["status"],
        conditions: [{ field: "status", operator: "eq", value: "approved" }],
      },
      nodes: [
        {
          id: "copy",
          type: "transform",
          values: { status: { ref: "trigger.status" } },
        },
      ],
    });
    const record = await createRecord(db, tenant, "requests", {
      title: "Filtered",
      status: "new",
    });
    expect(await repo.executions(id)).toHaveLength(0);
    await updateRecord(
      db,
      tenant,
      "requests",
      record.id,
      { status: "approved" },
      { version: 1 },
    );
    await updateRecord(
      db,
      tenant,
      "requests",
      record.id,
      { title: "Unwatched" },
      { version: 2 },
    );
    await createRecord(db, tenant, "requests", { status: "approved" });
    await createRecord(db, "domain:other", "requests", { status: "approved" });
    const runs = await repo.executions(id);
    expect(runs).toHaveLength(2);
    const contexts = await Promise.all(
      runs.map(async (run) => (await repo.execution(run.id)).context),
    );
    expect(contexts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          before: expect.objectContaining({ status: "new" }),
          trigger: expect.objectContaining({ status: "approved" }),
          system: expect.objectContaining({ eventType: "updated" }),
        }),
      ]),
    );
    await repo.setEnabled(id, false);
  });
  it("dispatches deletion once with the removed record, including hard deletion", async () => {
    const { repo, id } = await published({
      trigger: {
        type: "deleted",
        collection: "requests",
        conditions: [{ field: "status", operator: "eq", value: "approved" }],
      },
      nodes: [
        {
          id: "copy",
          type: "transform",
          values: {
            title: { ref: "trigger.title" },
            previous: { ref: "before.status" },
          },
        },
      ],
    });
    const record = await createRecord(db, tenant, "requests", {
      title: "Removed",
      status: "approved",
    });
    await deleteRecord(db, tenant, "requests", record.id, { version: 1 });
    expect(await repo.executions(id)).toHaveLength(1);
    await db
      .prepare("DELETE FROM studio_records WHERE tenant_id=? AND id=?")
      .bind(tenant, record.id)
      .run();
    expect(await repo.executions(id)).toHaveLength(1);
    await processWorkflows(db, async () => true);
    const run = await repo.execution((await repo.executions(id))[0].id);
    expect(run.status).toBe("completed");
    expect(run.jobs[0].output).toEqual({
      title: "Removed",
      previous: "approved",
    });
    const hard = await createRecord(db, tenant, "requests", {
      title: "Hard",
      status: "approved",
    });
    await db
      .prepare("DELETE FROM studio_records WHERE tenant_id=? AND id=?")
      .bind(tenant, hard.id)
      .run();
    expect(await repo.executions(id)).toHaveLength(2);
    await repo.setEnabled(id, false);
  });
  it("rejects filter fields that do not belong to the trigger collection", async () => {
    await expect(
      published({
        trigger: {
          type: "created",
          collection: "requests",
          conditions: [{ field: "missing", operator: "eq", value: "x" }],
        },
        nodes: [{ id: "done", type: "transform", values: {} }],
      }),
    ).rejects.toThrow("Unknown field");
  });
  it("compares typed scalar filters without coercing missing, null, false or zero", async () => {
    const cases = [
      {
        operator: "eq",
        value: null,
        yes: [null],
        no: [undefined, "", false, 0],
      },
      {
        operator: "eq",
        value: false,
        yes: [false],
        no: [0, "false", undefined],
      },
      {
        operator: "neq",
        value: 0,
        yes: [false, "0", 1, null],
        no: [0, undefined],
      },
      { operator: "gt", value: 2, yes: [3], no: [2, "3", true, null] },
      { operator: "gte", value: 2, yes: [2, 3], no: [1, "3", null] },
      { operator: "lt", value: 2, yes: [1], no: [2, "1", false, null] },
      { operator: "lte", value: 2, yes: [1, 2], no: [3, "1", null] },
      {
        operator: "contains",
        value: "app",
        yes: ["approved"],
        no: ["APPROVED", 1, null],
      },
      {
        operator: "empty",
        value: null,
        yes: [undefined, null, ""],
        no: [false, 0, " "],
      },
      {
        operator: "not_empty",
        value: null,
        yes: [false, 0, " "],
        no: [undefined, null, ""],
      },
    ] as const;
    for (const test of cases) {
      const { repo, id } = await published({
        trigger: {
          type: "created",
          collection: "requests",
          conditions: [
            { field: "amount", operator: test.operator, value: test.value },
          ],
        },
        nodes: [{ id: "done", type: "transform", values: {} }],
      });
      for (const value of [...test.yes, ...test.no]) {
        await db
          .prepare(
            "INSERT INTO studio_records(tenant_id,object_name,id,data) VALUES (?,?,?,?)",
          )
          .bind(
            tenant,
            "requests",
            crypto.randomUUID(),
            JSON.stringify({ amount: value }),
          )
          .run();
      }
      expect((await repo.executions(id)).length, test.operator).toBe(
        test.yes.length,
      );
      await repo.setEnabled(id, false);
    }
  });
  it("combines filters with all or any and treats no conditions as unfiltered", async () => {
    for (const conditionMode of ["all", "any"] as const) {
      const { repo, id } = await published({
        trigger: {
          type: "created",
          collection: "requests",
          conditionMode,
          conditions: [
            { field: "status", operator: "eq", value: "approved" },
            { field: "amount", operator: "gte", value: 10 },
          ],
        },
        nodes: [{ id: "done", type: "transform", values: {} }],
      });
      await createRecord(db, tenant, "requests", {
        status: "approved",
        amount: 1,
      });
      await createRecord(db, tenant, "requests", { status: "new", amount: 10 });
      await createRecord(db, tenant, "requests", {
        status: "approved",
        amount: 10,
      });
      await createRecord(db, tenant, "requests", { status: "new", amount: 1 });
      expect(await repo.executions(id)).toHaveLength(
        conditionMode === "all" ? 1 : 3,
      );
      await repo.setEnabled(id, false);
    }
    const { repo, id } = await published({
      trigger: {
        type: "created",
        collection: "requests",
        conditionMode: "any",
        conditions: [],
      },
      nodes: [{ id: "done", type: "transform", values: {} }],
    });
    await createRecord(db, tenant, "requests", { title: "Unfiltered" });
    expect(await repo.executions(id)).toHaveLength(1);
    await repo.setEnabled(id, false);
  });
  it("does not dispatch on restoration and rolls back failed deletion transactions", async () => {
    const { repo, id } = await published({
      trigger: { type: "deleted", collection: "requests" },
      nodes: [{ id: "done", type: "transform", values: {} }],
    });
    const record = await createRecord(db, tenant, "requests", {
      title: "Restorable",
    });
    await deleteRecord(db, tenant, "requests", record.id, { version: 1 });
    await restoreRecord(db, tenant, "requests", record.id, 2);
    expect(await repo.executions(id)).toHaveLength(1);
    await expect(
      db.batch([
        db
          .prepare(
            "UPDATE studio_records SET deleted_at='now' WHERE tenant_id=? AND id=?",
          )
          .bind(tenant, record.id),
        db
          .prepare(
            "INSERT INTO workflows(workspace_id,id,name,definition,created_by) VALUES (?,?,?,?,?)",
          )
          .bind(tenant, "invalid", "Invalid", "invalid json", owner),
      ]),
    ).rejects.toThrow();
    expect(await repo.executions(id)).toHaveLength(1);
    expect(
      (await getRecord(db, tenant, "requests", record.id)).deleted_at,
    ).toBeNull();
    await deleteRecord(db, tenant, "requests", record.id, { version: 3 });
    expect(await repo.executions(id)).toHaveLength(2);
    await repo.setEnabled(id, false);
  });
  it("fences a worker cancelled after authorization and before a native write", async () => {
    // Earlier tests assert admission and leave their executions queued.
    await db
      .prepare(
        "UPDATE workflow_executions SET status='cancelled' WHERE workspace_id=? AND status='queued'",
      )
      .bind(tenant)
      .run();
    const { repo, id } = await published(
      manual([
        {
          id: "write",
          type: "create",
          collection: "requests",
          values: { title: "Must not be written" },
        },
      ]),
    );
    const run = await repo.start(id, {}, owner, "cancel-before-write");
    await processWorkflows(
      db,
      async () => {
        expect((await repo.execution(run.id)).status).toBe("running");
        await repo.cancel(run.id);
        return true;
      },
      { maxSteps: 1 },
    );
    expect((await repo.execution(run.id)).status).toBe("cancelled");
    expect(
      (
        await db
          .prepare(
            "SELECT count(*) n FROM studio_records WHERE tenant_id=? AND json_extract(data,'$.title')='Must not be written'",
          )
          .bind(tenant)
          .first<{ n: number }>()
      )?.n,
    ).toBe(0);
  });
  it.each(["admission", "step charging"])(
    "releases the policy reservation when an execution is cancelled during %s",
    async (stage) => {
      const { repo, id } = await published(valueFlow("cancelled"));
      const run = await repo.start(id, {}, owner, "cancel-during-admission");
      const consumeStep = vi.fn(async () => {
        await repo.cancel(run.id);
        throw new Error("Step admission request failed");
      });
      const release = vi.fn(async () => {});
      await processWorkflows(db, async () => true, {
        executionPolicy: {
          paused: () => false,
          admit: async () => {
            if (stage === "admission") await repo.cancel(run.id);
            return { allowed: true };
          },
          consumeStep,
          release,
        },
      });

      expect(await repo.execution(run.id)).toMatchObject({
        status: "cancelled",
        jobs: [],
      });
      expect(consumeStep).toHaveBeenCalledTimes(stage === "admission" ? 0 : 1);
      expect(release).toHaveBeenCalledExactlyOnceWith(
        `native:${tenant}:${run.id}`,
        true,
      );
    },
  );
  it("bounds automatic retries and allows explicit retry of only the failed step", async () => {
    const { repo, id } = await published(
      manual([
        {
          id: "missing",
          type: "transform",
          values: { value: { ref: "trigger.missing" } },
        },
      ]),
    );
    const run = await repo.start(id, {}, owner, "missing-variable");
    const now = Date.now();
    for (let tick = 0; tick < 3; tick++)
      await processWorkflows(db, async () => true, { now: now + tick * 60000 });
    expect((await repo.execution(run.id)).status).toBe("failed");
    await repo.retry(run.id);
    expect((await repo.execution(run.id)).status).toBe("queued");
    await repo.cancel(run.id);
  });
  it.each([
    ["Daily execution limit reached", "blocked", 0],
    ["Concurrent execution limit reached", "queued", 30_000],
  ])(
    "records a policy rejection as %s according to whether it can be retried",
    async (reason, status, delay) => {
      const { repo, id } = await published(valueFlow("not admitted"));
      const now = Date.now();
      const run = await repo.start(id, {}, owner, "admission-denied");
      try {
        await processWorkflows(db, async () => true, {
          now,
          executionPolicy: {
            paused: () => false,
            admit: async () => ({ allowed: false, reason }),
            consumeStep: async () => {
              throw new Error("Rejected executions cannot consume steps");
            },
            release: async () => {},
          },
        });
        expect(await repo.execution(run.id)).toMatchObject({
          status,
          error: reason,
          wake_at: delay ? now + delay : 0,
          jobs: [],
        });
      } finally {
        await repo.cancel(run.id);
      }
    },
  );
  it.each([
    ["admit", "Policy database unavailable", "queued"],
    ["step", "Policy database unavailable", "queued"],
    ["step", "Workflow execution reservation is not active", "queued"],
    ["step", "Workflow execution step limit reached", "failed"],
    ["step", "Execution policy configuration is invalid", "failed"],
  ])(
    "handles a policy service 503 during %s for %s",
    async (stage, message, status) => {
      const { repo, id } = await published(valueFlow("requires policy"));
      const run = await repo.start(id, {}, owner, "policy-unavailable");
      const now = Date.now();
      const failure = Object.assign(new Error(message), { status: 503 });
      let available = false;
      const executionPolicy = {
        paused: () => false,
        admit: async () => {
          if (!available && stage === "admit") throw failure;
          return { allowed: true };
        },
        consumeStep: async () => {
          if (!available) throw failure;
        },
        release: async () => {},
      };
      try {
        await processWorkflows(db, async () => true, {
          now,
          executionPolicy,
        });
        expect(await repo.execution(run.id)).toMatchObject({
          status,
          attempts: status === "queued" ? 0 : 1,
          wake_at: now + (status === "queued" ? 30_000 : 5000),
          error: `Error: ${message}`,
          jobs: [],
        });
        if (status === "queued") {
          available = true;
          await processWorkflows(db, async () => true, {
            now: now + 30_000,
            executionPolicy,
          });
          expect(await repo.execution(run.id)).toMatchObject({
            status: "completed",
            error: null,
            jobs: [expect.objectContaining({ node_id: "value" })],
          });
        }
      } finally {
        await repo.cancel(run.id);
      }
    },
  );
  it.each([
    ["admission", "Workflow executions are paused"],
    ["admission", "Concurrent execution limit reached"],
    ["admission", "Policy database unavailable"],
    ["step charging", "Concurrent execution limit reached"],
  ])(
    "preserves prior step attempts after %s reports %s",
    async (stage, reason) => {
      const { repo, id } = await published(
        manual([
          {
            id: "read",
            type: "transform",
            values: { value: { ref: "trigger.missing" } },
          },
        ]),
      );
      const run = await repo.start(id, {}, owner, "metered-retry");
      const now = Date.now();
      try {
        await processWorkflows(db, async () => true, { now });
        expect(await repo.execution(run.id)).toMatchObject({
          status: "queued",
          attempts: 1,
        });

        await processWorkflows(db, async () => true, {
          now: now + 5_000,
          executionPolicy: {
            paused: () => false,
            admit: async () => {
              if (stage === "step charging") return { allowed: true };
              if (reason === "Policy database unavailable")
                throw Object.assign(new Error(reason), { status: 503 });
              return { allowed: false, reason };
            },
            consumeStep: async () => {
              throw Object.assign(new Error(reason), { status: 503 });
            },
            release: async () => {},
          },
        });
        expect(await repo.execution(run.id)).toMatchObject({
          status: "queued",
          attempts: 1,
          wake_at: now + 35_000,
        });

        await processWorkflows(db, async () => true, { now: now + 35_000 });
        expect(await repo.execution(run.id)).toMatchObject({
          status: "queued",
          attempts: 2,
        });
        await processWorkflows(db, async () => true, { now: now + 45_000 });
        expect(await repo.execution(run.id)).toMatchObject({
          status: "failed",
          attempts: 3,
        });
      } finally {
        await repo.cancel(run.id);
      }
    },
  );
  it.each(["step failure", "policy denial", "policy error"] as const)(
    "starts retry backoff when processing reports a %s",
    async (failure) => {
      const { repo, id } = await published(
        manual([
          {
            id: "read",
            type: "transform",
            values: { value: { ref: "trigger.missing" } },
          },
        ]),
      );
      const run = await repo.start(id, {}, owner, "slow-failure");
      const started = Date.now();
      const failedAt = started + 8_000;
      let now = started;
      const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
      const executionPolicy =
        failure === "step failure"
          ? undefined
          : {
              paused: () => false,
              admit: async () => {
                now = failedAt;
                if (failure === "policy error") {
                  throw Object.assign(
                    new Error("Policy database unavailable"),
                    {
                      status: 503,
                    },
                  );
                }
                return {
                  allowed: false,
                  reason: "Concurrent execution limit reached",
                };
              },
              consumeStep: async () => {},
              release: async () => {},
            };
      try {
        await processWorkflows(
          db,
          async () => {
            if (failure === "step failure") now = failedAt;
            return true;
          },
          { maxSteps: 1, executionPolicy },
        );
        expect(await repo.execution(run.id)).toMatchObject({
          status: "queued",
          wake_at: failedAt + (failure === "step failure" ? 5_000 : 30_000),
        });
      } finally {
        clock.mockRestore();
        await repo.cancel(run.id);
      }
    },
  );
  it("bounds causation when a workflow writes to its own trigger collection", async () => {
    const { repo, id } = await published({
      trigger: { type: "created", collection: "requests" },
      nodes: [
        {
          id: "again",
          type: "create",
          collection: "requests",
          values: { title: "Causal chain" },
        },
      ],
    });
    await createRecord(db, tenant, "requests", { title: "Chain start" });
    await processWorkflows(db, async () => true);
    expect(await repo.executions(id)).toHaveLength(5);
    await repo.setEnabled(id, false);
  });
  it("publishes the same revision idempotently and rejects stale edits", async () => {
    const { repo, id } = await published(valueFlow("stable"));
    const draft = await repo.get(id);
    expect(
      (await repo.publish(id, draft.revision, owner)).published_version,
    ).toBe(draft.published_version);
    await repo.save(id, draft.revision, {
      name: "Changed",
      definition: valueFlow("new"),
    });
    await expect(repo.publish(id, draft.revision, owner)).rejects.toMatchObject(
      {
        status: 409,
      },
    );
    expect((await repo.get(id)).published_version).toBe(
      draft.published_version,
    );
    await expect(
      repo.save(id, draft.revision, {
        name: "Stale",
        definition: valueFlow("old"),
      }),
    ).rejects.toThrow();
  });
  it("resumes from the committed checkpoint in a new processor invocation", async () => {
    const { repo, id } = await published(
      manual([
        {
          id: "create",
          type: "create",
          collection: "requests",
          values: { title: "Restart checkpoint" },
          next: "done",
        },
        {
          id: "done",
          type: "transform",
          values: { record: { ref: "steps.create.id" } },
        },
      ]),
    );
    const run = await repo.start(id, {}, owner, "restart");
    await processWorkflows(db, async () => true, { maxSteps: 1 });
    expect((await repo.execution(run.id)).jobs).toHaveLength(1);
    await processWorkflows(db, async () => true);
    const detail = await repo.execution(run.id);
    expect(detail.status).toBe("completed");
    expect(detail.jobs).toHaveLength(2);
    expect(detail.jobs[1].output.record).toBe(detail.jobs[0].output.id);
    expect(
      (
        await db
          .prepare(
            "SELECT count(*) n FROM studio_records WHERE tenant_id=? AND json_extract(data,'$.title')='Restart checkpoint'",
          )
          .bind(tenant)
          .first<{ n: number }>()
      )?.n,
    ).toBe(1);
  });
  it("authorizes the health report separately from delivery review and recovery", async () => {
    const app = createStudioApp(tenant, {
      principalId: owner,
      authorizeWorkflow: async ({ action }) => action === "history",
    });
    const base = "/api/workflow-executions/";
    const report = await app.request(base + "request-health", {}, { DB: db });
    expect(report.status).toBe(200);
    expect(report.headers.get("cache-control")).toContain("no-store");
    expect(await report.json()).toMatchObject({
      data: { items: expect.any(Array) },
    });
    const receipts = await app.request(
      "/api/workflow-receipts",
      {},
      { DB: db },
    );
    expect(receipts.status).toBe(200);
    expect(receipts.headers.get("cache-control")).toContain("no-store");
    expect(
      (
        await app.request(
          "/api/workflow-receipts/missing/resume",
          { method: "POST" },
          { DB: db },
        )
      ).status,
    ).toBe(403);
    for (const action of ["request-review", "request-retry"]) {
      const response = await app.request(
        base + "missing/" + action,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        },
        { DB: db },
      );
      expect(response.status).toBe(403);
    }
  });

  it("denies workflow access without explicit host authorization and distinguishes actions", async () => {
    const denied = createStudioApp(tenant, { principalId: owner });
    expect(
      (await denied.request("/api/workflow-receipts", {}, { DB: db })).status,
    ).toBe(403);
    expect(
      (await denied.request("/api/workflows", {}, { DB: db })).status,
    ).toBe(403);
    const app = createStudioApp(tenant, {
      principalId: owner,
      authorizeWorkflow: async ({ action }) => action === "view",
    });
    expect((await app.request("/api/workflows", {}, { DB: db })).status).toBe(
      200,
    );
    expect(
      (
        await app.request(
          "/api/workflows",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              name: "Forbidden",
              definition: valueFlow("x"),
            }),
          },
          { DB: db },
        )
      ).status,
    ).toBe(403);
  });
  it("lists older workflows after a full page without skipping equal timestamps", async () => {
    const workspace = "domain:workflow-catalog";
    const definition = JSON.stringify(valueFlow("catalog"));
    const createdAt = "2025-01-01 00:00:00";
    await db
      .prepare(
        `WITH RECURSIVE catalog(n) AS (
          VALUES(1) UNION ALL SELECT n+1 FROM catalog WHERE n<202
        ) INSERT INTO workflows(workspace_id,id,name,definition,created_by,created_at)
        SELECT ?,printf('flow-%03d',n),'Catalog flow',?,?,? FROM catalog`,
      )
      .bind(workspace, definition, owner, createdAt)
      .run();
    const app = createStudioApp(workspace, {
      principalId: owner,
      authorizeWorkflow: async () => true,
    });
    const read = (cursor?: string) =>
      app.request(
        cursor
          ? `/api/workflows?${new URLSearchParams({ cursor })}`
          : "/api/workflows",
        {},
        { DB: db },
      );
    type Page = { data: { id: string }[]; nextCursor: string | null };
    const first = await (await read()).json<Page>();
    expect(first.data).toHaveLength(200);
    expect(first.data[199].id).toBe("flow-200");
    expect(first.nextCursor).toEqual(expect.any(String));

    await db
      .prepare(
        "INSERT INTO workflows(workspace_id,id,name,definition,created_by,created_at) VALUES (?,?,?,?,?,?)",
      )
      .bind(
        workspace,
        "new-flow",
        "After first page",
        definition,
        owner,
        "2025-01-02 00:00:00",
      )
      .run();
    const second = await (await read(first.nextCursor!)).json<Page>();
    expect(second.data.map((row) => row.id)).toEqual(["flow-201", "flow-202"]);
    expect(second.nextCursor).toBeNull();
    expect((await read("invalid-cursor")).status).toBe(422);
  });
  it("pins a published version and deduplicates manual delivery", async () => {
    const { repo, id } = await published(valueFlow("original"));
    const firstInput = {
      label: "Savia",
      aliases: { é: "composed", "e\u0301": "decomposed" },
      rows: [
        { name: "Ada", value: 1 },
        { name: "Bob", value: 2 },
      ],
    };
    const run = await repo.start(id, firstInput, owner, "delivery-1");
    const reorderedInput = {
      rows: [
        { value: 1, name: "Ada" },
        { value: 2, name: "Bob" },
      ],
      aliases: { "e\u0301": "decomposed", é: "composed" },
      label: "Savia",
    };
    expect(
      await repo.start(id, reorderedInput, owner, "delivery-1"),
    ).toMatchObject({ id: run.id, context: run.context });
    await expect(
      repo.start(
        id,
        { ...reorderedInput, rows: [...reorderedInput.rows].reverse() },
        owner,
        "delivery-1",
      ),
    ).rejects.toMatchObject({
      status: 409,
      message: "Execution key was used with different input",
    });
    const other = await repo.start(
      id,
      firstInput,
      "another-owner",
      "delivery-1",
    );
    expect(other.id).not.toBe(run.id);
    await repo.cancel(other.id);
    await repo.setEnabled(id, false);
    expect(
      await repo.start(id, reorderedInput, owner, "delivery-1"),
    ).toMatchObject({
      id: run.id,
      context: run.context,
    });
    expect(
      await repo.start(id, firstInput, "another-owner", "delivery-1"),
    ).toMatchObject({
      id: other.id,
    });
    await expect(
      repo.start(id, firstInput, owner, "new-delivery"),
    ).rejects.toMatchObject({
      status: 409,
      message: "Workflow is not active",
    });
    await expect(
      repo.start(id, { ...firstInput, label: "Changed" }, owner, "delivery-1"),
    ).rejects.toMatchObject({
      status: 409,
      message: "Execution key was used with different input",
    });
    const current = await repo.get(id);
    await repo.save(id, current.revision, {
      name: "Changed",
      definition: valueFlow("changed"),
    });
    await repo.publish(id, current.revision + 1, owner);
    await processWorkflows(db, async () => true);
    const detail = await repo.execution(run.id);
    expect(detail.status).toBe("completed");
    expect(detail.jobs[0].output).toEqual({ result: "original" });
    await expect(
      new WorkflowRepository(db, "domain:other").get(id),
    ).rejects.toThrow();
    await expect(
      new WorkflowRepository(db, "domain:other").execution(run.id),
    ).rejects.toThrow();
  });
  it("reports the published manual input even when the draft changes its trigger", async () => {
    const { repo, id } = await published(valueFlow("original"));
    const current = await repo.get(id);
    const draft = await repo.save(id, current.revision, {
      name: current.name,
      definition: {
        ...current.definition,
        trigger: { type: "webhook" },
      },
    });
    const app = createStudioApp(tenant, {
      principalId: owner,
      authorizeWorkflow: async () => true,
    });
    const read = () => app.request(`/api/workflows/${id}`, {}, { DB: db });
    expect(await (await read()).json()).toMatchObject({
      data: {
        definition: { trigger: { type: "webhook" } },
        published_version: current.published_version,
        published_trigger: { type: "manual", collection: "requests" },
      },
    });
    expect(
      await (await app.request("/api/workflows", {}, { DB: db })).json(),
    ).toMatchObject({
      data: expect.arrayContaining([
        expect.objectContaining({
          id,
          published_version: current.published_version,
          published_trigger: { type: "manual", collection: "requests" },
        }),
      ]),
    });
    const updated = await repo.publish(id, draft.revision, owner);
    expect(await (await read()).json()).toMatchObject({
      data: {
        published_version: updated.published_version,
        published_trigger: { type: "webhook" },
      },
    });
  });
  it("checks the expected publication on new starts and preserves accepted receipts", async () => {
    const { repo, id } = await published(valueFlow("original"));
    const current = await repo.get(id);
    const app = createStudioApp(tenant, {
      principalId: owner,
      authorizeWorkflow: async () => true,
    });
    const start = (key: string, expectedVersion: string) =>
      app.request(
        `/api/workflows/${id}/start`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            key,
            expectedVersion,
            data: { title: "Test" },
          }),
        },
        { DB: db },
      );
    const originalVersion = current.published_version!;
    const accepted = await start("accepted", originalVersion);
    expect(accepted.status).toBe(202);
    const receipt = (await accepted.json<{ data: { id: string } }>()).data;

    const draft = await repo.save(id, current.revision, {
      name: current.name,
      definition: valueFlow("updated"),
    });
    const updated = await repo.publish(id, draft.revision, owner);
    expect((await start("stale", originalVersion)).status).toBe(409);
    expect(await repo.executions(id)).toHaveLength(1);
    expect(
      await (await start("accepted", originalVersion)).json(),
    ).toMatchObject({
      data: { id: receipt.id, version_id: originalVersion },
    });
    expect((await start("accepted", updated.published_version!)).status).toBe(
      409,
    );

    const fresh = await start("fresh", updated.published_version!);
    expect(fresh.status).toBe(202);
    const { data: freshReceipt } = await fresh.json<{
      data: { id: string; version_id: string };
    }>();
    expect(freshReceipt.version_id).toBe(updated.published_version);
    await repo.cancel(receipt.id);
    await repo.cancel(freshReceipt.id);
  });
  it("returns the accepted manual execution when disable races with its duplicate", async () => {
    const { repo, id } = await published(valueFlow("accepted"));
    let acceptedId: string | undefined;
    const racingDb = new Proxy(db, {
      get(target, property) {
        if (property === "batch")
          return async (statements: D1PreparedStatement[]) => {
            if (!acceptedId) {
              acceptedId = (await repo.start(id, {}, owner, "racing-start")).id;
              await repo.setEnabled(id, false);
            }
            return target.batch(statements);
          };
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    try {
      const duplicate = await new WorkflowRepository(racingDb, tenant).start(
        id,
        {},
        owner,
        "racing-start",
      );
      expect(duplicate.id).toBe(acceptedId);
      expect(await repo.executions(id)).toHaveLength(1);
    } finally {
      if (acceptedId) await repo.cancel(acceptedId);
    }
  });
  it("bounds new manual inputs by UTF-8 bytes and returns an existing legacy execution", async () => {
    const { repo, id } = await published(valueFlow("accepted input"));
    const size = (data: unknown) =>
      new TextEncoder().encode(JSON.stringify(data)).byteLength;
    const withinLimit = { text: "é".repeat(15_994) + "a" };
    const aboveLimit = { text: withinLimit.text + "a" };
    expect(size(withinLimit)).toBe(32_000);
    expect(size(aboveLimit)).toBe(32_001);
    const legacyRun = await repo.start(id, withinLimit, owner, "existing");
    try {
      await expect(
        repo.start(id, aboveLimit, owner, "new"),
      ).rejects.toMatchObject({
        status: 422,
        message: "Invalid execution input",
      });
      const context = { ...JSON.parse(legacyRun.context), trigger: aboveLimit };
      await db
        .prepare(
          "UPDATE workflow_executions SET context=? WHERE workspace_id=? AND id=?",
        )
        .bind(JSON.stringify(context), tenant, legacyRun.id)
        .run();
      expect(await repo.start(id, aboveLimit, owner, "existing")).toMatchObject(
        {
          id: legacyRun.id,
        },
      );
      expect(await repo.executions(id)).toHaveLength(1);
    } finally {
      await repo.cancel(legacyRun.id);
    }
  });
  it("keeps the previous checkpoint when native output exceeds the UTF-8 context limit", async () => {
    const { repo, id } = await published(valueFlow("🙂".repeat(600)));
    const run = await repo.start(id, {}, owner, "context-limit");
    const context = {
      ...JSON.parse(run.context),
      steps: { previous: { payload: "é".repeat(127_000) } },
    };
    await db
      .prepare(
        "UPDATE workflow_executions SET context=?,attempts=2 WHERE workspace_id=? AND id=?",
      )
      .bind(JSON.stringify(context), tenant, run.id)
      .run();
    await processWorkflows(db, async () => true);
    expect(await repo.execution(run.id)).toMatchObject({
      status: "failed",
      context,
      jobs: [],
      error: "Error: Execution context exceeds 256 KB",
    });
  });
  it("captures every native transition with the active version in the write transaction", async () => {
    const { repo, id } = await published({
      trigger: {
        type: "updated",
        collection: "requests",
        changedFields: ["status"],
      },
      nodes: [
        {
          id: "value",
          type: "transform",
          values: { status: { ref: "trigger.status" } },
        },
      ],
    });
    const record = await createRecord(db, tenant, "requests", {
      title: "Tracked",
      status: "new",
    });
    await updateRecord(
      db,
      tenant,
      "requests",
      record.id,
      { status: "review" },
      { version: 1 },
    );
    await updateRecord(
      db,
      tenant,
      "requests",
      record.id,
      { status: "done" },
      { version: 2 },
    );
    await repo.setEnabled(id, false);
    await processWorkflows(db, async () => true);
    const runs = await repo.executions(id);
    expect(runs).toHaveLength(2);
    const outputs = await Promise.all(
      runs.map(async (run) => (await repo.execution(run.id)).jobs[0].output),
    );
    expect(outputs).toEqual(
      expect.arrayContaining([{ status: "review" }, { status: "done" }]),
    );
    await updateRecord(
      db,
      tenant,
      "requests",
      record.id,
      { status: "archived" },
      { version: 3 },
    );
    expect(await repo.executions(id)).toHaveLength(2);
  });
  it("rolls back event capture when the native transaction fails", async () => {
    const { repo, id } = await published({
      trigger: { type: "created", collection: "requests" },
      nodes: [{ id: "value", type: "transform", values: {} }],
    });
    await expect(
      db.batch([
        db
          .prepare(
            "INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES ('rollback',?,'requests','{}')",
          )
          .bind(tenant),
        db.prepare(
          "INSERT INTO studio_write_guards(id,valid) VALUES ('invalid-workflow',0)",
        ),
      ]),
    ).rejects.toThrow();
    expect(await repo.executions(id)).toHaveLength(0);
    await repo.setEnabled(id, false);
  });
  it("executes the correct branch and atomically checkpoints record writes under competing workers", async () => {
    const { repo, id } = await published(
      manual([
        {
          id: "check",
          type: "condition",
          left: { ref: "trigger.amount" },
          operator: "gte",
          right: 10,
          next: "create",
          otherwise: "small",
        },
        {
          id: "create",
          type: "create",
          collection: "requests",
          values: { title: "Generated", status: "new" },
          next: "update",
        },
        {
          id: "update",
          type: "update",
          collection: "requests",
          recordId: { ref: "steps.create.id" },
          values: { status: "complete" },
        },
        { id: "small", type: "transform", values: { skipped: true } },
      ]),
    );
    const run = await repo.start(id, { amount: 20 }, owner, "branch-1");
    await Promise.all([
      processWorkflows(db, async () => true),
      processWorkflows(db, async () => true),
    ]);
    await processWorkflows(db, async () => true);
    const detail = await repo.execution(run.id);
    expect(detail.status).toBe("completed");
    expect(detail.jobs.map((j) => j.node_id)).toEqual([
      "check",
      "create",
      "update",
    ]);
    const result = detail.jobs[1].output as { id: string };
    expect(detail.jobs[1].output).toMatchObject({ created_by: owner });
    expect(detail.jobs[2].output).toMatchObject({ created_by: owner });
    expect(await getRecord(db, tenant, "requests", result.id)).toMatchObject({
      created_by: owner,
    });
    expect((await getRecord(db, tenant, "requests", result.id)).status).toBe(
      "complete",
    );
    const count = await db
      .prepare(
        "SELECT count(*) n FROM studio_records WHERE tenant_id=? AND json_extract(data,'$.title')='Generated'",
      )
      .bind(tenant)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
  });
  it("recovers an expired lease and refuses execution after permission revocation", async () => {
    const { repo, id } = await published(valueFlow("recovery"));
    const run = await repo.start(id, {}, owner, "recover");
    await db
      .prepare(
        "UPDATE workflow_executions SET status='running',lease_token='dead',lease_until=1 WHERE id=?",
      )
      .bind(run.id)
      .run();
    await processWorkflows(db, async () => false);
    expect((await repo.execution(run.id)).status).toBe("blocked");
    expect((await repo.execution(run.id)).jobs).toHaveLength(0);
  });
  it("matches native query values by scalar type", async () => {
    const collection = "typed_query_records";
    await createObject(db, tenant, {
      name: collection,
      label: "Typed query records",
      config: makeConfig({
        amount: { type: "Number", label: "Amount" },
        active: { type: "Toggle", label: "Active" },
        label: { type: "Textbox", label: "Label" },
      }),
    });
    const numericId = await createRecord(
      db,
      tenant,
      collection,
      { amount: 1, active: true, label: "[1]" },
      { id: "1" },
    );
    // Imported records can have values from an earlier collection schema.
    await db
      .prepare(
        "INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES (?,?,?,?)",
      )
      .bind(
        "legacy",
        tenant,
        collection,
        JSON.stringify({ amount: true, active: 1, label: [1] }),
      )
      .run();
    const queries = [
      { id: "number", field: "amount", value: 1 },
      { id: "boolean", field: "active", value: true },
      { id: "text", field: "label", value: "[1]" },
      { id: "text_id", field: "id", value: "1" },
      { id: "number_id", field: "id", value: 1 },
    ];
    const { repo, id } = await published(
      manual(
        queries.map((query, index) => ({
          type: "query",
          collection,
          limit: 20,
          ...query,
          next: queries[index + 1]?.id,
        })),
      ),
    );
    const run = await repo.start(id, {}, owner, "typed-query");
    await processWorkflows(db, async () => true);
    const result = await repo.execution(run.id);
    expect(result.status).toBe("completed");
    expect(result.jobs.map((job) => job.node_id)).toEqual(
      queries.map(({ id }) => id),
    );
    for (const job of result.jobs.slice(0, -1)) {
      expect(job.output, job.node_id).toMatchObject({
        count: 1,
        records: [{ id: numericId.id }],
      });
    }
    expect(result.jobs.at(-1)?.output).toEqual({ count: 0, records: [] });
  });
  it("applies the query limit after sorting by update time and record ID", async () => {
    const collection = "ordered_query_records";
    await createObject(db, tenant, {
      name: collection,
      label: "Ordered query records",
      config: makeConfig({ stage: { type: "Textbox", label: "Stage" } }),
    });
    const insert = db.prepare(
      "INSERT INTO studio_records(id,tenant_id,object_name,data,updated_at) VALUES (?,?,?,?,?)",
    );
    const records = [
      ["z-older", "open", "2026-10-01T00:00:00.000Z"],
      ["b-recent", "open", "2026-10-02T00:00:00.000Z"],
      ["a-recent", "open", "2026-10-02T00:00:00.000Z"],
      ["recent-closed", "closed", "2026-10-03T00:00:00.000Z"],
    ];
    await db.batch(
      records.map(([id, stage, updatedAt]) =>
        insert.bind(
          id,
          tenant,
          collection,
          JSON.stringify({ stage }),
          updatedAt,
        ),
      ),
    );
    await db
      .prepare(
        "CREATE INDEX workflow_query_order_fixture ON studio_records(tenant_id,object_name,deleted_at,json_extract(data,'$.stage'),id DESC)",
      )
      .run();
    try {
      const { repo, id } = await published(
        manual([
          {
            id: "match",
            type: "query",
            collection,
            field: "stage",
            value: "open",
            limit: 2,
            next: "pick",
          },
          {
            id: "pick",
            type: "transform",
            values: { first_id: { ref: "steps.match.records.0.id" } },
          },
        ]),
      );
      const run = await repo.start(id, {}, owner, "ordered-query");
      await processWorkflows(db, async () => true);
      const result = await repo.execution(run.id);
      expect(result.status).toBe("completed");
      expect(result.jobs[0].output).toMatchObject({
        count: 2,
        records: [{ id: "a-recent" }, { id: "b-recent" }],
      });
      expect(result.jobs[1].output).toEqual({ first_id: "a-recent" });
    } finally {
      await db.prepare("DROP INDEX workflow_query_order_fixture").run();
    }
  });
  it.each(["authorization", "admission", "step charging", "terminal wait"])(
    "keeps the run claimable when its lease expires during %s",
    async (stage) => {
      const terminalWait = stage === "terminal wait";
      const { repo, id } = await published(
        terminalWait
          ? manual([{ id: "wait", type: "delay", seconds: 1 }])
          : valueFlow("recovered"),
      );
      const run = await repo.start(id, {}, owner, "expiry-during-transition");
      let now = Date.now();
      if (terminalWait) {
        await processWorkflows(db, async () => true, { maxSteps: 1, now });
        now += 1000;
      }
      const expire = async () => {
        await db
          .prepare(
            "UPDATE workflow_executions SET lease_until=0 WHERE workspace_id=? AND id=?",
          )
          .bind(tenant, run.id)
          .run();
      };
      try {
        await processWorkflows(
          db,
          async () => {
            if (stage === "authorization" || terminalWait) await expire();
            return stage !== "authorization";
          },
          {
            now,
            maxSteps: 1,
            executionPolicy:
              stage === "admission" || stage === "step charging"
                ? {
                    paused: () => false,
                    admit: async () => {
                      if (stage === "step charging") return { allowed: true };
                      await expire();
                      return {
                        allowed: false,
                        reason: "Daily execution limit reached",
                      };
                    },
                    consumeStep: async () => {
                      await expire();
                      throw Object.assign(
                        new Error("Policy database unavailable"),
                        { status: 503 },
                      );
                    },
                    release: async () => {},
                  }
                : undefined,
          },
        );
        expect(await repo.execution(run.id)).toMatchObject({
          status: "running",
          lease_until: 0,
          error: null,
          jobs: terminalWait
            ? [expect.objectContaining({ node_id: "wait" })]
            : [],
        });

        await processWorkflows(db, async () => true, { maxSteps: 1, now });
        expect(await repo.execution(run.id)).toMatchObject({
          status: "completed",
          error: null,
          jobs: [
            expect.objectContaining({
              node_id: terminalWait ? "wait" : "value",
            }),
          ],
        });
      } finally {
        await repo.cancel(run.id);
      }
    },
  );
  it("suspends a delay durably and resumes only when due", async () => {
    const { repo, id } = await published(
      manual([
        { id: "wait", type: "delay", seconds: 60, next: "done" },
        { id: "done", type: "transform", values: { resumed: true } },
      ]),
    );
    const run = await repo.start(id, {}, owner, "delay");
    const now = Date.now();
    await processWorkflows(db, async () => true, { now });
    expect((await repo.execution(run.id)).status).toBe("waiting");
    await processWorkflows(db, async () => true, { now: now + 30_000 });
    expect((await repo.execution(run.id)).status).toBe("waiting");
    await processWorkflows(db, async () => true, { now: now + 61_000 });
    expect((await repo.execution(run.id)).status).toBe("completed");
  });
  it("starts a relative delay after the wait step reaches execution", async () => {
    const { repo, id } = await published(
      manual([
        { id: "wait", type: "delay", seconds: 5, next: "done" },
        { id: "done", type: "transform", values: { resumed: true } },
      ]),
    );
    const run = await repo.start(id, {}, owner, "delayed-wait-step");
    const started = Date.now();
    const stepStarted = started + 8_000;
    const wakeAt = stepStarted + 5_000;
    let now = started;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      await processWorkflows(
        db,
        async () => {
          now = stepStarted;
          return true;
        },
        { maxSteps: 1 },
      );
      expect(await repo.execution(run.id)).toMatchObject({
        status: "waiting",
        wake_at: wakeAt,
        jobs: [
          expect.objectContaining({
            node_id: "wait",
            output: { resumeAt: new Date(wakeAt).toISOString() },
          }),
        ],
      });
      now = wakeAt - 1;
      await processWorkflows(db, async () => true);
      expect((await repo.execution(run.id)).status).toBe("waiting");
      now = wakeAt;
      await processWorkflows(db, async () => true);
      expect((await repo.execution(run.id)).status).toBe("completed");
    } finally {
      clock.mockRestore();
      await repo.cancel(run.id);
    }
  });
  it("resumes a wait that is due by the next claim in the same tick", async () => {
    const { repo, id } = await published(
      manual([
        {
          id: "wait",
          type: "delay",
          until: "2000-01-01T00:00:00Z",
          next: "done",
        },
        { id: "done", type: "transform", values: { resumed: true } },
      ]),
    );
    const run = await repo.start(id, {}, owner, "already-due-wait");
    const started = Date.now();
    let now = started;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      await processWorkflows(
        db,
        async () => {
          now = started + 8_000;
          return true;
        },
        { maxSteps: 2 },
      );
      const result = await repo.execution(run.id);
      expect(result.status).toBe("completed");
      expect(result.jobs.map(({ node_id }) => node_id)).toEqual([
        "wait",
        "done",
      ]);
    } finally {
      clock.mockRestore();
      await repo.cancel(run.id);
    }
  });
  it("finishes a terminal delay after using the last allowed step", async () => {
    const { repo, id } = await published(
      manual([{ id: "wait", type: "delay", seconds: 60 }]),
    );
    const run = await repo.start(id, {}, owner, "terminal-delay-at-step-limit");
    const now = Date.now();
    const executionId = `native:${tenant}:${run.id}`;
    const admit = vi
      .fn()
      .mockResolvedValueOnce({ allowed: true })
      .mockRejectedValueOnce(
        Object.assign(new Error("Policy database unavailable"), {
          status: 503,
        }),
      )
      .mockResolvedValue({ allowed: true });
    const consumeStep = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new Error("Workflow execution step limit reached"));
    const release = vi.fn(async () => {});
    const executionPolicy = {
      paused: () => false,
      admit,
      consumeStep,
      release,
    };
    const tick = (at: number) =>
      processWorkflows(db, async () => true, {
        now: at,
        maxSteps: 1,
        executionPolicy,
      });
    try {
      await tick(now);
      await tick(now + 59_999);
      expect(await repo.execution(run.id)).toMatchObject({
        status: "waiting",
        wake_at: now + 60_000,
      });
      expect(consumeStep).toHaveBeenCalledExactlyOnceWith(executionId);
      expect(release).toHaveBeenCalledExactlyOnceWith(executionId, false);

      await tick(now + 60_000);
      expect(await repo.execution(run.id)).toMatchObject({
        status: "queued",
        wake_at: now + 90_000,
        error: "Error: Policy database unavailable",
      });
      await tick(now + 90_000);
      expect(await repo.execution(run.id)).toMatchObject({
        status: "completed",
        wake_at: 0,
        attempts: 0,
        error: null,
        jobs: [expect.objectContaining({ node_id: "wait" })],
      });
      expect(consumeStep).toHaveBeenCalledTimes(1);
      expect(release.mock.calls).toEqual([
        [executionId, false],
        [executionId, true],
      ]);
    } finally {
      await repo.cancel(run.id);
    }
  });
  it("uses the default reminder delay when the reviewed date is absent", async () => {
    const { repo, id } = await published(
      manual([
        {
          id: "choose",
          type: "condition",
          left: { ref: "trigger.reviewed_at" },
          operator: "empty",
          right: { ref: "steps.reviewed_wait.resumeAt" },
          next: "default_wait",
          otherwise: "reviewed_wait",
        },
        { id: "default_wait", type: "delay", seconds: 120, next: "done" },
        {
          id: "reviewed_wait",
          type: "delay",
          until: { ref: "trigger.reviewed_at" },
          next: "done",
        },
        { id: "done", type: "transform", values: { resumed: true } },
      ]),
    );
    const reviewedAt = Date.now() + 60_000;
    const fallback = await repo.start(id, {}, owner, "reminder-default");
    const reviewed = await repo.start(
      id,
      { reviewed_at: new Date(reviewedAt).toISOString() },
      owner,
      "reminder-reviewed",
    );
    const now = Date.now();
    await processWorkflows(db, async () => true, { now });
    expect(await repo.execution(fallback.id)).toMatchObject({
      status: "waiting",
      error: null,
    });
    expect((await repo.execution(reviewed.id)).status).toBe("waiting");

    await processWorkflows(db, async () => true, { now: reviewedAt });
    expect((await repo.execution(fallback.id)).status).toBe("waiting");
    expect((await repo.execution(reviewed.id)).status).toBe("completed");

    await processWorkflows(db, async () => true, { now: now + 120_000 });
    const executed = await repo.execution(fallback.id);
    expect(executed.status).toBe("completed");
    expect(executed.jobs.map((job) => job.node_id)).toEqual([
      "choose",
      "default_wait",
      "done",
    ]);
  });
  it("creates a scoped task and notification once and resolves only the assigned user's item", async () => {
    const { repo, id } = await published(
      manual([
        {
          id: "task",
          type: "task",
          title: "Review request",
          assignee: { ref: "system.owner" },
          dueDays: 1,
          next: "notify",
        },
        {
          id: "notify",
          type: "notification",
          title: "Task ready",
          assignee: { ref: "system.owner" },
        },
      ]),
    );
    await repo.start(id, {}, owner, "inbox");
    await processWorkflows(db, async () => true);
    const items = await repo.inbox(owner);
    expect(items).toHaveLength(2);
    await expect(
      repo.resolveTask(items[0].id, "someone-else"),
    ).rejects.toThrow();
    await repo.resolveTask(items[0].id, owner);
    expect(
      (await repo.inbox(owner)).filter((i) => i.status === "done"),
    ).toHaveLength(1);
  });
  it("keeps an older open task visible ahead of a full page of resolved items", async () => {
    const workspace = "domain:workflow-inbox-limit";
    const repo = new WorkflowRepository(db, workspace);
    const draft = await repo.create(
      {
        name: "Inbox flow",
        definition: {
          trigger: { type: "manual" },
          nodes: [{ id: "finish", type: "transform", values: {} }],
        },
      },
      owner,
    );
    await repo.publish(draft.id, draft.revision, owner);
    const run = await repo.start(draft.id, {}, owner, "inbox-page");
    await repo.cancel(run.id);
    await db.batch([
      db
        .prepare(
          `INSERT INTO workflow_tasks(
            workspace_id,id,execution_id,node_id,kind,title,assignee,created_at
          ) VALUES(?,'older-open',?,'older-open','task','Review older request',?,'2025-01-01 00:00:00')`,
        )
        .bind(workspace, run.id, owner),
      db
        .prepare(
          `WITH RECURSIVE completed(n) AS (
            VALUES(1) UNION ALL SELECT n+1 FROM completed WHERE n<200
          ) INSERT INTO workflow_tasks(
            workspace_id,id,execution_id,node_id,kind,title,assignee,status,created_at
          ) SELECT ?, 'done-'||n, ?, 'done-'||n, 'task', 'Resolved task',
                   ?, 'done', '2025-01-02 00:00:00' FROM completed`,
        )
        .bind(workspace, run.id, owner),
    ]);
    const app = createStudioApp(workspace, {
      principalId: owner,
      authorizeWorkflow: async () => true,
    });
    const response = await app.request("/api/workflow-inbox", {}, { DB: db });
    expect(response.status).toBe(200);
    const { data } = await response.json<{
      data: { id: string; status: string }[];
    }>();
    expect(data).toHaveLength(200);
    expect(data[0]).toMatchObject({ id: "older-open", status: "open" });
    expect(data.filter((item) => item.status === "done")).toHaveLength(199);
  });
  it("dispatches one scheduled connector per occurrence and supplies its timestamp without a browser", async () => {
    const now = Date.now();
    const { repo, id } = await published({
      trigger: {
        type: "schedule",
        intervalMinutes: 5,
        startAt: new Date(now).toISOString(),
      },
      nodes: [
        {
          id: "scheduled",
          type: "savia_request",
          flowId: "lookup",
          versionId: "v1",
          input: { at: { ref: "trigger.scheduledAt" } },
        },
      ],
    });
    try {
      const fetch = vi.fn(async (request: Request) =>
        Response.json({ id: "run", status: "success", result: { ok: true } }),
      );
      const tick = () =>
        processWorkflows(db, async () => true, {
          now,
          saviaRequestService: { fetch },
        });
      await Promise.all([tick(), tick()]);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await fetch.mock.calls[0][0].json()).toMatchObject({
        mode: "mock",
        input: { at: new Date(now).toISOString() },
      });
      expect((await repo.executions(id))[0].status).toBe("completed");
    } finally {
      await repo.setEnabled(id, false);
    }
  });
  it("schedules one run per occurrence across concurrent ticks", async () => {
    const now = Date.now();
    const { repo, id } = await published({
      trigger: {
        type: "schedule",
        intervalMinutes: 1,
        startAt: new Date(now).toISOString(),
      },
      nodes: [{ id: "value", type: "transform", values: {} }],
    });
    await Promise.all([
      processWorkflows(db, async () => true, { now }),
      processWorkflows(db, async () => true, { now }),
    ]);
    expect(await repo.executions(id)).toHaveLength(1);
    await processWorkflows(db, async () => true, { now: now + 60_001 });
    expect(await repo.executions(id)).toHaveLength(2);
    await repo.setEnabled(id, false);
  });
  it("takes the oldest due schedules first when more than one batch is due", async () => {
    const workspace = "schedule-backlog";
    const now = Date.now();
    const definition = JSON.stringify({
      trigger: {
        type: "schedule",
        intervalMinutes: 1,
        startAt: new Date(now - 60_000).toISOString(),
      },
      nodes: [{ id: "value", type: "transform", values: {} }],
    });
    const ids = Array.from({ length: 51 }, (_, index) => `flow-${index}`);
    const oldest = ids[50];
    try {
      await db.batch(
        ids.map((id) =>
          db
            .prepare(
              "INSERT INTO workflows(workspace_id,id,name,definition,enabled,published_version,created_by,next_run_at) VALUES (?,?,?,?,1,?,?,?)",
            )
            .bind(
              workspace,
              id,
              id,
              definition,
              `${id}:1`,
              owner,
              id === oldest ? now - 60_000 : now,
            ),
        ),
      );
      await db.batch(
        ids.map((id) =>
          db
            .prepare(
              "INSERT INTO workflow_versions(workspace_id,id,workflow_id,definition,owner_id,revision) VALUES (?,?,?,?,?,1)",
            )
            .bind(workspace, `${id}:1`, id, definition, owner),
        ),
      );

      await processWorkflows(db, async () => true, { now, maxSteps: 0 });
      const runs = () =>
        db
          .prepare(
            "SELECT workflow_id FROM workflow_executions WHERE workspace_id=?",
          )
          .bind(workspace)
          .all<{ workflow_id: string }>();
      const first = (await runs()).results.map(
        ({ workflow_id }) => workflow_id,
      );
      expect(first).toHaveLength(50);
      expect(first).toContain(oldest);

      await processWorkflows(db, async () => true, {
        now: now + 60_000,
        maxSteps: 0,
      });
      expect(
        new Set((await runs()).results.map(({ workflow_id }) => workflow_id)),
      ).toEqual(new Set(ids));
    } finally {
      await db.batch([
        db
          .prepare("DELETE FROM workflow_executions WHERE workspace_id=?")
          .bind(workspace),
        db
          .prepare("DELETE FROM workflow_versions WHERE workspace_id=?")
          .bind(workspace),
        db
          .prepare("DELETE FROM workflows WHERE workspace_id=?")
          .bind(workspace),
      ]);
    }
  });
  it("keeps the published schedule cadence across late and missed ticks", async () => {
    const start = Date.now();
    const minute = 60_000;
    const { repo, id } = await published({
      trigger: {
        type: "schedule",
        intervalMinutes: 1,
        startAt: new Date(start).toISOString(),
      },
      nodes: [{ id: "value", type: "transform", values: {} }],
    });
    try {
      await processWorkflows(db, async () => true, { now: start + 500 });
      expect((await repo.get(id)).next_run_at).toBe(start + minute);

      await processWorkflows(db, async () => true, { now: start + minute });
      expect(await repo.executions(id)).toHaveLength(2);

      await processWorkflows(db, async () => true, {
        now: start + 4 * minute + 500,
      });
      expect(await repo.executions(id)).toHaveLength(3);
      expect((await repo.get(id)).next_run_at).toBe(start + 5 * minute);

      const legacyDueAt = start + 5 * minute + 250;
      await db
        .prepare(
          "UPDATE workflows SET next_run_at=? WHERE workspace_id=? AND id=?",
        )
        .bind(legacyDueAt, tenant, id)
        .run();
      await processWorkflows(db, async () => true, { now: legacyDueAt });
      expect((await repo.get(id)).next_run_at).toBe(start + 6 * minute);
    } finally {
      await repo.setEnabled(id, false);
    }
  });
  it("keeps the next scheduled run when publishing steps with the same schedule", async () => {
    const start = Date.now();
    const minute = 60_000;
    const definition: WorkflowDefinition = {
      trigger: {
        type: "schedule",
        intervalMinutes: 1,
        startAt: new Date(start).toISOString(),
      },
      nodes: [{ id: "value", type: "transform", values: { revision: 1 } }],
    };
    const { repo, id } = await published(definition);
    try {
      await processWorkflows(db, async () => true, { now: start });
      const original = await repo.get(id);
      const updated = await repo.save(id, original.revision, {
        name: original.name,
        definition: {
          ...definition,
          nodes: [{ id: "value", type: "transform", values: { revision: 2 } }],
        },
      });
      const publishedUpdate = await repo.publish(id, updated.revision, owner);
      expect(publishedUpdate.next_run_at).toBe(start + minute);

      await processWorkflows(db, async () => true, { now: start + 1 });
      expect(await repo.executions(id)).toHaveLength(1);
      await processWorkflows(db, async () => true, { now: start + minute });
      expect(await repo.executions(id)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            version_id: publishedUpdate.published_version,
            event_key: `schedule:${publishedUpdate.published_version}:${start + minute}`,
          }),
        ]),
      );

      const rescheduledAt = start + 4 * minute;
      const rescheduled = await repo.save(id, updated.revision, {
        name: original.name,
        definition: {
          ...definition,
          trigger: {
            type: "schedule",
            intervalMinutes: 1,
            startAt: new Date(rescheduledAt).toISOString(),
          },
        },
      });
      expect(
        (await repo.publish(id, rescheduled.revision, owner)).next_run_at,
      ).toBe(rescheduledAt);
    } finally {
      await repo.setEnabled(id, false);
    }
  });
  it("isolates an invalid published schedule and resumes it after a corrected publication", async () => {
    const now = Date.now();
    const definition: WorkflowDefinition = {
      trigger: {
        type: "schedule",
        intervalMinutes: 1,
        startAt: new Date(now).toISOString(),
      },
      nodes: [{ id: "value", type: "transform", values: {} }],
    };
    const broken = await published(definition);
    const healthy = await published(definition);
    const original = await broken.repo.get(broken.id);
    try {
      await db
        .prepare(
          "UPDATE workflow_versions SET definition=? WHERE workspace_id=? AND id=?",
        )
        .bind(
          JSON.stringify({ ...definition, nodes: [] }),
          tenant,
          original.published_version,
        )
        .run();

      await processWorkflows(db, async () => true, { now });
      expect(await healthy.repo.executions(healthy.id)).toEqual([
        expect.objectContaining({ status: "completed" }),
      ]);
      expect(await broken.repo.executions(broken.id)).toHaveLength(0);
      expect((await broken.repo.get(broken.id)).next_run_at).toBeNull();

      const corrected = await broken.repo.save(broken.id, original.revision, {
        name: original.name,
        definition,
      });
      await broken.repo.publish(broken.id, corrected.revision, owner);
      await processWorkflows(db, async () => true, { now });
      expect(await broken.repo.executions(broken.id)).toEqual([
        expect.objectContaining({ status: "completed" }),
      ]);
    } finally {
      await broken.repo.setEnabled(broken.id, false);
      await healthy.repo.setEnabled(healthy.id, false);
    }
  });
  it("calls realtime transition hooks with committed workspace execution IDs", async () => {
    const { repo, id } = await published(valueFlow("realtime"));
    const run = await repo.start(id, {}, owner, "realtime-transition");
    const transitions: Array<{ workspace: string; executionId: string }> = [];
    await processWorkflows(db, async () => true, {
      onExecutionTransition(workspace, executionId) {
        transitions.push({ workspace, executionId });
      },
    });
    expect(transitions.length).toBeGreaterThan(0);
    expect(transitions.every((event) => event.workspace === tenant)).toBe(true);
    expect(transitions.every((event) => event.executionId === run.id)).toBe(
      true,
    );
    expect((await repo.execution(run.id)).status).toBe("completed");
  });
});
