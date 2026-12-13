import { it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { makeConfig } from "@savia/studio-shared/metadata";
import { migrationStatements } from "./migration-statements";
import { createObject } from "../src/schema";
import { WorkflowRepository } from "../src/workflows/repository";
import { processWorkflows } from "../src/workflows/runtime";
import requests from "../../../apps/savia-request/src/server/index";
import type { Env } from "../../../apps/savia-request/src/server/env";

async function migrate(db: D1Database, dir: string) {
  for (const name of readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    for (const sql of migrationStatements(
      readFileSync(dir + "/" + name, "utf8"),
    ))
      await db.prepare(sql).run();
  }
}

it("runs a pinned Request through native Workflows and writes an isolated Studio record without an external fetch", async () => {
  const studio = await getPlatformProxy<{ DB: D1Database }>({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  const root = "../../apps/savia-request";
  const worker = await getPlatformProxy<Env>({
    configPath: root + "/wrangler.jsonc",
    persist: false,
  });
  try {
    const db = studio.env.DB,
      tenant = "tenant:101",
      owner = "local-owner";
    await migrate(db, "migrations");
    await migrate(worker.env.DB, root + "/migrations");
    const env = {
      ...worker.env,
      DB: worker.env.DB,
      ENCRYPTION_KEY: Buffer.alloc(32, 3).toString("base64"),
    };
    const call = (path: string, method: string, body?: unknown) =>
      requests.fetch(
        new Request(
          "https://savia-request.internal/api/flows/local-orders" + path,
          {
            method,
            headers: {
              "x-savia-tenant": tenant,
              "x-savia-actor": owner,
              "content-type": "application/json",
            },
            body: JSON.stringify(body),
          },
        ),
        env,
      );
    const save = (title: string) =>
      call("", "PUT", {
        id: "local-orders",
        name: "Local orders",
        description: "",
        input: {},
        variables: [],
        steps: [
          {
            id: "load",
            name: "Orders",
            method: "GET",
            url: "https://orders.invalid/",
            body: "",
            headers: {},
            pre: "",
            post: "",
            mock: {
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ title, external_key: "ORDER-001" }),
            },
          },
        ],
      });
    expect((await save("Original")).status).toBe(200);
    const version = (await (await call("/publish", "POST")).json()) as {
      id: string;
    };
    expect(version.id).toBeTruthy();
    expect((await save("Edited")).status).toBe(200);
    await createObject(db, tenant, {
      name: "orders",
      label: "Orders",
      config: makeConfig({ title: { type: "Textbox", label: "Title" } }),
    });
    const repo = new WorkflowRepository(db, tenant);
    const draft = await repo.create(
      {
        name: "Local sync",
        definition: {
          trigger: { type: "manual" },
          nodes: [
            {
              id: "lookup",
              type: "savia_request",
              flowId: "local-orders",
              versionId: version.id,
              input: {},
              next: "gate",
            },
            {
              id: "gate",
              type: "condition",
              left: { ref: "trigger.write" },
              operator: "eq",
              right: "yes",
              next: "save",
              otherwise: "preview",
            },
            {
              id: "preview",
              type: "transform",
              values: { title: { ref: "steps.lookup.result.response.title" } },
            },
            {
              id: "save",
              type: "create",
              collection: "orders",
              values: { title: { ref: "steps.lookup.result.response.title" } },
            },
          ],
        },
      },
      owner,
    );
    await repo.publish(draft.id, draft.revision, owner);
    const execution = await repo.start(
      draft.id,
      { write: "yes" },
      owner,
      "first",
    );
    const network = vi.fn(() => {
      throw Error("Unexpected provider call");
    });
    vi.stubGlobal("fetch", network);
    const service = { fetch: (r: Request) => requests.fetch(r, env) };
    for (let i = 0; i < 3; i++) {
      await processWorkflows(db, async () => true, {
        saviaRequestService: service,
      });
      if ((await repo.execution(execution.id)).status === "completed") break;
    }
    const result = await repo.execution(execution.id);
    expect(result.status, result.error ?? "").toBe("completed");
    expect(network).not.toHaveBeenCalled();
    expect(
      (await repo.start(draft.id, { write: "yes" }, owner, "first")).id,
    ).toBe(execution.id);
    const rows = await db
      .prepare(
        "SELECT tenant_id,data FROM studio_records WHERE object_name='orders'",
      )
      .all<{ tenant_id: string; data: string }>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0].tenant_id).toBe(tenant);
    expect(JSON.parse(rows.results[0].data).title).toBe("Original");
    const trace = (await repo.requestHealth()).items[0].requests[0];
    expect(trace.flow).toBe("local-orders");
    expect((await call("/runs/" + trace.id, "GET")).status).toBe(200);
    const other = new WorkflowRepository(db, "tenant:202");
    await expect(other.execution(execution.id)).rejects.toThrow();
    const crossTenant = await requests.fetch(
      new Request(
        "https://savia-request.internal/api/flows/local-orders/runs/" +
          trace.id,
        { headers: { "x-savia-tenant": "tenant:202", "x-savia-actor": owner } },
      ),
      env,
    );
    expect(crossTenant.status).toBe(404);
    const preview = await repo.start(
      draft.id,
      { write: "no" },
      owner,
      "preview",
    );
    await processWorkflows(db, async () => true, {
      saviaRequestService: service,
    });
    const previewResult = await repo.execution(preview.id);
    expect(previewResult.status).toBe("completed");
    expect(previewResult.jobs.map((job) => job.output)).toContainEqual({
      title: "Original",
    });
    const denied = await repo.start(
      draft.id,
      { write: "yes" },
      owner,
      "permission-revoked",
    );
    await processWorkflows(db, async () => false, {
      saviaRequestService: service,
    });
    expect((await repo.execution(denied.id)).status).toBe("blocked");
    expect(
      await db
        .prepare(
          "SELECT COUNT(*) AS n FROM studio_records WHERE object_name='orders'",
        )
        .first("n"),
    ).toBe(1);
    await createObject(db, tenant, {
      name: "synced_orders",
      label: "Synced orders",
      config: makeConfig({
        external_key: {
          type: "Textbox",
          label: "External key",
          config: { unique: true },
        },
        title: { type: "Textbox", label: "Title" },
      }),
    });
    const now = Date.now() + 60_000;
    const scheduled = await repo.create(
      {
        name: "Scheduled source",
        definition: {
          trigger: {
            type: "schedule",
            intervalMinutes: 1,
            startAt: new Date(now).toISOString(),
          },
          nodes: [
            {
              id: "request_1",
              type: "savia_request",
              flowId: "local-orders",
              versionId: version.id,
              input: {},
              next: "sync_external",
            },
            {
              id: "sync_external",
              type: "create",
              collection: "synced_orders",
              matchField: "external_key",
              conflictPolicy: "update",
              values: {
                external_key: {
                  ref: "steps.request_1.result.response.external_key",
                },
                title: { ref: "steps.request_1.result.response.title" },
              },
            },
          ],
        },
      },
      owner,
    );
    await repo.publish(scheduled.id, scheduled.revision, owner);
    for (const tick of [now, now + 60_001])
      await processWorkflows(db, async () => true, {
        now: tick,
        saviaRequestService: service,
      });
    expect((await repo.executions(scheduled.id)).map((r) => r.status)).toEqual([
      "completed",
      "completed",
    ]);
    const synced = await db
      .prepare(
        "SELECT tenant_id,data FROM studio_records WHERE object_name='synced_orders'",
      )
      .all<{ tenant_id: string; data: string }>();
    expect(synced.results).toHaveLength(1);
    expect(synced.results[0].tenant_id).toBe(tenant);
    expect(JSON.parse(synced.results[0].data)).toMatchObject({
      external_key: "ORDER-001",
      title: "Original",
    });
    await processWorkflows(db, async () => false, {
      now: now + 120_001,
      saviaRequestService: service,
    });
    expect(
      (await repo.executions(scheduled.id)).some(
        (row) => row.status === "blocked",
      ),
    ).toBe(true);
    expect(network).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    await Promise.all([worker.dispose(), studio.dispose()]);
  }
}, 90000);
