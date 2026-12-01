import { isDnsOverHttpsRequest } from "./fixtures/is-dns-over-https";
import { migrationStatements } from "./migration-statements";
import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { readFileSync, readdirSync } from "node:fs";
let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
let db: D1Database;
beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  db = platform.env.DB;
  for (const name of readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort())
    for (const sql of migrationStatements(
      readFileSync(`migrations/${name}`, "utf8"),
    ))
      await db.prepare(sql).run();
});
afterAll(async () => platform?.dispose());
beforeEach(async () => {
  await db
    .prepare(
      "UPDATE workflow_executions SET status='cancelled' WHERE status IN ('queued','running','waiting')",
    )
    .run();
});
it("installs isolated webhook storage", async () => {
  const rows = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'workflow_webhook_%'",
    )
    .all();
  expect(rows.results).toHaveLength(7);
});
import { WorkflowRepository } from "../src/workflows/repository";
import {
  WebhookEndpointRepository,
  acceptWorkflowWebhook,
  readWebhookJson,
} from "../src/workflows/webhook-endpoints";
const workspace = "domain:hooks";
async function incoming() {
  const repo = new WorkflowRepository(db, workspace);
  const flow = await repo.create(
    {
      name: "Incoming",
      definition: {
        trigger: { type: "webhook" },
        nodes: [
          {
            id: "data",
            type: "transform",
            values: { name: { ref: "trigger.name" } },
          },
        ],
      },
    },
    "owner",
  );
  await repo.publish(flow.id, flow.revision, "owner");
  const endpoints = new WebhookEndpointRepository(db, workspace);
  const endpoint = await endpoints.ensure(flow.id);
  const accept = (
    key = "event",
    data: Record<string, unknown> = { name: "Ada" },
    secret = endpoint.secret!,
  ) =>
    acceptWorkflowWebhook(
      db,
      { endpointId: endpoint.id, secret, key, data },
      async () => true,
    );
  return { repo, flow, endpoints, endpoint, accept };
}
it("deduplicates concurrent incoming events and rejects conflicting payloads", async () => {
  const f = await incoming();
  const results = await Promise.all([f.accept(), f.accept()]);
  expect(new Set(results.map((r) => r.executionId)).size).toBe(1);
  expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
  await expect(f.accept("event", { name: "Bob" })).rejects.toMatchObject({
    status: 409,
  });
  await expect(f.accept("new", {}, "invalid")).rejects.toMatchObject({
    status: 404,
  });
  await f.repo.setEnabled(f.flow.id, false);
  expect((await f.accept()).duplicate).toBe(true);
  await expect(f.accept("new")).rejects.toMatchObject({ status: 409 });
});
it("rotates credentials and isolates endpoints by workspace", async () => {
  const f = await incoming();
  await expect(
    new WebhookEndpointRepository(db, "other").rotate(f.flow.id),
  ).rejects.toMatchObject({ status: 404 });
  const rotated = await f.endpoints.rotate(f.flow.id);
  await expect(f.accept()).rejects.toMatchObject({ status: 404 });
  expect(
    (await f.accept("rotated", { name: "Ada" }, rotated.secret)).duplicate,
  ).toBe(false);
  const row = await db
    .prepare("SELECT * FROM workflow_webhook_endpoints WHERE id=?")
    .bind(f.endpoint.id)
    .first();
  expect(JSON.stringify(row)).not.toContain(rotated.secret);
});
it("canonicalizes objects but preserves array order and checks owner permission", async () => {
  const f = await incoming();
  await f.accept("nested", { name: "Ada", obj: { b: 2, a: 1 }, arr: [1, 2] });
  expect(
    (
      await f.accept("nested", {
        arr: [1, 2],
        obj: { a: 1, b: 2 },
        name: "Ada",
      })
    ).duplicate,
  ).toBe(true);
  await expect(
    f.accept("nested", { arr: [2, 1], obj: { a: 1, b: 2 }, name: "Ada" }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    acceptWorkflowWebhook(
      db,
      {
        endpointId: f.endpoint.id,
        secret: f.endpoint.secret!,
        key: "denied",
        data: {},
      },
      async () => false,
    ),
  ).rejects.toMatchObject({ status: 403 });
});
it("enforces durable quota without charging duplicates", async () => {
  const f = await incoming();
  const clock = vi.spyOn(Date, "now").mockReturnValue(1800000000000);
  try {
    for (let i = 0; i < 60; i++) await f.accept(String(i));
    await expect(f.accept("overflow")).rejects.toMatchObject({ status: 429 });
    expect((await f.accept("0")).duplicate).toBe(true);
  } finally {
    clock.mockRestore();
  }
}, 60000);
it("bounds raw streamed UTF-8 JSON and rejects invalid input", async () => {
  const req = (text: string) =>
    new Request("https://savia.test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: text,
    });
  await expect(
    readWebhookJson(req(JSON.stringify({ x: "é".repeat(17000) }))),
  ).rejects.toMatchObject({ status: 413 });
  await expect(readWebhookJson(req("[]"))).rejects.toMatchObject({
    status: 422,
  });
  expect(await readWebhookJson(req('{"ok":true}'))).toEqual({ ok: true });
});
import { WebhookDestinationRepository } from "../src/workflows/webhook-destinations";
const dependencies = {
  encryptionKey: "test-key-for-workflows-at-least-32-characters",
};
it("pins destination revisions and rotates credentials without leaking them", async () => {
  const repo = new WebhookDestinationRepository(db, workspace, dependencies);
  const first = await repo.create({
    name: "Receiver",
    url: "https://hooks.hefesoft.com/one",
    authType: "bearer",
    secret: "private-token",
  });
  expect(JSON.stringify(first)).not.toContain("private-token");
  const second = await repo.update(first.id, 1, {
    name: "Receiver",
    url: "https://hooks.hefesoft.com/two",
    authType: "bearer",
  });
  expect(second.revision).toBe(2);
  expect((await repo.resolve(first.id, 1)).url).toContain("/one");
  await repo.rotate(first.id, "rotated-token");
  expect((await repo.resolve(first.id, 1)).secret).toBe("rotated-token");
  await expect(
    new WebhookDestinationRepository(db, "other", dependencies).resolve(
      first.id,
      1,
    ),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    repo.update(first.id, 1, {
      name: "Stale",
      url: "https://hooks.hefesoft.com/three",
      authType: "none",
    }),
  ).rejects.toMatchObject({ status: 409 });
  await repo.setEnabled(first.id, false);
  await expect(repo.resolve(first.id, 1)).rejects.toMatchObject({
    status: 409,
  });
});
it("rejects unsafe destinations and missing encryption keys", async () => {
  const repo = new WebhookDestinationRepository(db, workspace, dependencies);
  await expect(
    repo.create({ name: "Private", url: "http://127.0.0.1", authType: "none" }),
  ).rejects.toBeDefined();
  await expect(
    new WebhookDestinationRepository(db, workspace, {}).create({
      name: "Receiver",
      url: "https://hooks.hefesoft.com/one",
      authType: "bearer",
      secret: "token",
    }),
  ).rejects.toBeDefined();
});
import { processWorkflows } from "../src/workflows/runtime";
async function outgoing({
  bypassWebhook = false,
  bearerToken,
}: { bypassWebhook?: boolean; bearerToken?: string } = {}) {
  const destinations = new WebhookDestinationRepository(
    db,
    workspace,
    dependencies,
  );
  const destination = await destinations.create({
    name: "Delivery",
    url: "https://hooks.hefesoft.com/events",
    authType: bearerToken ? "bearer" : "none",
    secret: bearerToken,
  });
  const repo = new WorkflowRepository(db, workspace);
  const flow = await repo.create(
    {
      name: "Outgoing",
      definition: {
        trigger: { type: "manual" },
        nodes: [
          ...(bypassWebhook
            ? [
                {
                  id: "choose",
                  type: "condition",
                  left: { ref: "trigger.name" },
                  operator: "eq",
                  right: "Ada",
                  next: "finish",
                  otherwise: "send",
                },
                {
                  id: "finish",
                  type: "transform",
                  values: { completed: true },
                },
              ]
            : []),
          {
            id: "send",
            type: "webhook",
            destinationId: destination.id,
            destinationRevision: 1,
            values: { name: { ref: "trigger.name" } },
          },
        ],
      },
    },
    "owner",
  );
  await repo.publish(flow.id, flow.revision, "owner");
  const run = await repo.start(
    flow.id,
    { name: "Ada" },
    "owner",
    crypto.randomUUID(),
  );
  return { repo, run, destinations, destination };
}
function receiver(
  requests: { key: string | null; body: string }[],
  status: number,
): typeof fetch {
  return (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (isDnsOverHttpsRequest(url))
      return Response.json({
        Status: 0,
        Answer: [{ type: 1, data: "93.184.216.34" }],
      });
    requests.push({
      key: new Headers(init?.headers).get("idempotency-key"),
      body: String(init?.body),
    });
    return Response.json({ ok: status === 200 }, { status });
  }) as typeof fetch;
}
it("completes an independent branch when an unused webhook destination is disabled", async () => {
  const f = await outgoing({ bypassWebhook: true });
  await f.destinations.setEnabled(f.destination.id, false);
  const requests: { key: string | null; body: string }[] = [];
  await processWorkflows(db, async () => true, {
    webhooks: { ...dependencies, fetcher: receiver(requests, 200) },
  });
  const execution = await f.repo.execution(f.run.id);
  expect(execution.status).toBe("completed");
  expect(execution.jobs.map(({ node_id }) => node_id)).toEqual([
    "choose",
    "finish",
  ]);
  expect(execution.deliveries).toEqual([]);
  expect(requests).toHaveLength(0);
});
it("delivers with stable bytes and keys across retries and records history", async () => {
  const f = await outgoing(),
    requests: { key: string | null; body: string }[] = [];
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { ...dependencies, fetcher: receiver(requests, 503) },
  });
  expect((await f.repo.execution(f.run.id)).status).toBe("waiting");
  await db
    .prepare(
      "UPDATE workflow_executions SET wake_at=0 WHERE workspace_id=? AND id=?",
    )
    .bind(workspace, f.run.id)
    .run();
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { ...dependencies, fetcher: receiver(requests, 200) },
  });
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  const result = await f.repo.execution(f.run.id);
  expect(result.status).toBe("completed");
  expect(result.jobs[0].output).toMatchObject({ status: 200 });
  expect(result.deliveries).toHaveLength(2);
});
it.each([
  { status: 400, expectedStatus: "failed", error: "Webhook returned HTTP 400" },
  {
    status: 503,
    expectedStatus: "waiting",
    error: "Webhook returned HTTP 503",
  },
  {
    status: 200,
    expectedStatus: "failed",
    error: "Execution context exceeds 256 KB",
  },
])(
  "records the correct error for HTTP $status when its output would exceed the execution context limit",
  async ({ status, expectedStatus, error }) => {
    const f = await outgoing();
    const context = {
      ...JSON.parse(f.run.context),
      steps: { previous: { payload: "é".repeat(125_000) } },
    };
    await db
      .prepare(
        "UPDATE workflow_executions SET context=? WHERE workspace_id=? AND id=?",
      )
      .bind(JSON.stringify(context), workspace, f.run.id)
      .run();

    const receive = receiver([], status);
    const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (isDnsOverHttpsRequest(url)) return receive(url, init);
      return Response.json({ detail: "y".repeat(12_000) }, { status });
    }) as typeof fetch;
    await processWorkflows(db, async () => true, {
      maxSteps: 1,
      webhooks: { ...dependencies, fetcher },
    });

    const execution = await f.repo.execution(f.run.id);
    expect(execution).toMatchObject({ status: expectedStatus, error });
    expect(execution.context).toEqual(context);
    expect(execution.deliveries).toEqual([
      expect.objectContaining({
        status,
        error: status >= 400 ? error : null,
      }),
    ]);
  },
);
it("reuses a confirmed webhook response after the execution context limit blocks completion", async () => {
  const f = await outgoing();
  const requests: { key: string | null; body: string }[] = [];
  const accept = receiver(requests, 200);
  const body = { detail: "y".repeat(12_000) };
  const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const response = await accept(url, init);
    if (isDnsOverHttpsRequest(url)) return response;
    return Response.json(body);
  }) as typeof fetch;
  const tick = () =>
    processWorkflows(db, async () => true, {
      maxSteps: 1,
      webhooks: { ...dependencies, fetcher },
    });
  const setContext = (context: string) =>
    db
      .prepare(
        "UPDATE workflow_executions SET context=? WHERE workspace_id=? AND id=?",
      )
      .bind(context, workspace, f.run.id)
      .run();
  const largeContext = {
    ...JSON.parse(f.run.context),
    steps: { previous: { payload: "é".repeat(125_000) } },
  };
  await setContext(JSON.stringify(largeContext));
  await tick();
  const first = await f.repo.execution(f.run.id);
  expect(first).toMatchObject({
    status: "failed",
    error: "Execution context exceeds 256 KB",
    deliveries: [expect.objectContaining({ status: 200 })],
    jobs: [],
  });

  // Older workers recorded a successful HTTP attempt as a failed delivery in this case.
  await db
    .prepare(
      "UPDATE workflow_webhook_deliveries SET state='failed' WHERE workspace_id=? AND execution_id=?",
    )
    .bind(workspace, f.run.id)
    .run();
  await f.repo.retry(f.run.id);
  await tick();
  expect(requests).toHaveLength(1);
  expect(await f.repo.execution(f.run.id)).toMatchObject({
    status: "failed",
    error: "Execution context exceeds 256 KB",
    context: largeContext,
    deliveries: first.deliveries,
  });

  await setContext(f.run.context);
  await f.destinations.setEnabled(f.destination.id, false);
  await f.repo.retry(f.run.id);
  await tick();
  expect(requests).toHaveLength(1);
  const completed = await f.repo.execution(f.run.id);
  const output = { status: 200, body, truncated: false };
  expect(completed).toMatchObject({
    status: "completed",
    error: null,
    context: { steps: { send: output } },
    jobs: [expect.objectContaining({ node_id: "send", output, attempts: 1 })],
    deliveries: first.deliveries,
  });
});
it("retries a checkpoint database conflict with the response it already received", async () => {
  const f = await outgoing();
  const requests: { key: string | null; body: string }[] = [];
  let conflicted = false;
  const racingDb = new Proxy(db, {
    get(target, property) {
      if (property === "batch")
        return async (statements: D1PreparedStatement[]) => {
          if (requests.length && !conflicted) {
            conflicted = true;
            throw Object.assign(new Error("Concurrent checkpoint update"), {
              code: "40001",
            });
          }
          return target.batch(statements);
        };
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await processWorkflows(racingDb, async () => true, {
    maxSteps: 1,
    webhooks: { ...dependencies, fetcher: receiver(requests, 200) },
  });
  expect(conflicted).toBe(true);
  expect(requests).toHaveLength(1);
  expect(await f.repo.execution(f.run.id)).toMatchObject({
    status: "completed",
    jobs: [expect.objectContaining({ node_id: "send" })],
    deliveries: [expect.objectContaining({ status: 200 })],
  });
});
it.each(["seconds", "date", "default"] as const)(
  "starts a webhook retry delay at the response time for %s",
  async (mode) => {
    const f = await outgoing();
    const start = Math.floor(Date.now() / 1000) * 1000;
    const responseAt = start + 4000;
    const retryAt = responseAt + (mode === "default" ? 5000 : 45_000);
    const requests: { key: string | null; body: string }[] = [];
    const reject = receiver(requests, 429);
    let clock = start;
    const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const response = await reject(url, init);
      if (isDnsOverHttpsRequest(url)) return response;
      clock = responseAt;
      const retryAfter =
        mode === "seconds" ? "45" : new Date(retryAt).toUTCString();
      return new Response(response.body, {
        status: 429,
        headers: mode === "default" ? {} : { "retry-after": retryAfter },
      });
    }) as typeof fetch;
    await processWorkflows(db, async () => true, {
      maxSteps: 1,
      now: start,
      webhooks: { ...dependencies, fetcher, now: () => clock },
    });
    expect(await f.repo.execution(f.run.id)).toMatchObject({
      status: "waiting",
      wake_at: retryAt,
    });

    const webhooks = { ...dependencies, fetcher: receiver(requests, 200) };
    await processWorkflows(db, async () => true, {
      maxSteps: 1,
      now: retryAt - 1,
      webhooks,
    });
    expect(requests).toHaveLength(1);
    await processWorkflows(db, async () => true, {
      maxSteps: 1,
      now: retryAt,
      webhooks,
    });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect((await f.repo.execution(f.run.id)).status).toBe("completed");
  },
);
it("completes an accepted webhook without resending when only the response body fails", async () => {
  const f = await outgoing();
  const now = Date.now();
  const requests: { key: string | null; body: string }[] = [];
  const accept = receiver(requests, 200);
  const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const response = await accept(url, init);
    if (isDnsOverHttpsRequest(url)) return response;
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error("Interrupted response body"));
        },
      }),
      { status: 200 },
    );
  }) as typeof fetch;
  const webhooks = { ...dependencies, fetcher };
  await processWorkflows(db, async () => true, { now, maxSteps: 1, webhooks });
  const execution = await f.repo.execution(f.run.id);
  expect(execution.status).toBe("completed");
  expect(execution.jobs[0].output).toMatchObject({
    status: 200,
    truncated: true,
  });
  expect(execution.deliveries).toEqual([
    expect.objectContaining({ status: 200 }),
  ]);

  await processWorkflows(db, async () => true, {
    now: now + 60_000,
    maxSteps: 1,
    webhooks,
  });
  expect(requests).toHaveLength(1);
});
it("exhausts automatic attempts and preserves the key on manual retry", async () => {
  const f = await outgoing(),
    requests: { key: string | null; body: string }[] = [];
  for (let i = 0; i < 3; i++) {
    await db
      .prepare(
        "UPDATE workflow_executions SET wake_at=0 WHERE workspace_id=? AND id=?",
      )
      .bind(workspace, f.run.id)
      .run();
    await processWorkflows(db, async () => true, {
      maxSteps: 1,
      webhooks: { fetcher: receiver(requests, 503) },
    });
  }
  expect((await f.repo.execution(f.run.id)).status).toBe("failed");
  await f.repo.retry(f.run.id);
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { fetcher: receiver(requests, 200) },
  });
  expect(requests).toHaveLength(4);
  expect(new Set(requests.map((r) => r.key)).size).toBe(1);
  expect((await f.repo.execution(f.run.id)).status).toBe("completed");
});
it("closes the uncertain delivery history when a workflow is cancelled in flight", async () => {
  const f = await outgoing();
  const fetcher: typeof fetch = (async (
    url: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    if (isDnsOverHttpsRequest(url))
      return Response.json({
        Status: 0,
        Answer: [{ type: 1, data: "93.184.216.34" }],
      });
    await f.repo.cancel(f.run.id);
    return Response.json({ ok: true });
  }) as typeof fetch;
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { fetcher },
  });
  const result = await f.repo.execution(f.run.id);
  expect(result.status).toBe("cancelled");
  expect(result.jobs).toHaveLength(0);
  expect(result.deliveries).toEqual([
    expect.objectContaining({
      finished_at: expect.any(Number),
      status: null,
      error: "Delivery outcome unknown after execution cancellation",
    }),
  ]);
  const state = async () =>
    db
      .prepare(
        "SELECT state FROM workflow_webhook_deliveries WHERE workspace_id=? AND execution_id=?",
      )
      .bind(workspace, f.run.id)
      .first("state");
  expect(await state()).toBe("cancelled");
  expect((await f.repo.cancel(f.run.id)).deliveries).toEqual(result.deliveries);
  expect(await state()).toBe("cancelled");
});
it.each(["cancelled", "expired"])(
  "does not start a webhook POST when the lease is %s during DNS validation",
  async (reason) => {
    const f = await outgoing();
    let posts = 0;
    let interrupted = false;
    const fetcher = (async (url: RequestInfo | URL) => {
      if (isDnsOverHttpsRequest(url)) {
        if (!interrupted) {
          interrupted = true;
          if (reason === "cancelled") await f.repo.cancel(f.run.id);
          else
            await db
              .prepare(
                "UPDATE workflow_executions SET lease_until=0 WHERE workspace_id=? AND id=?",
              )
              .bind(workspace, f.run.id)
              .run();
        }
        return Response.json({
          Status: 0,
          Answer: [{ type: 1, data: "93.184.216.34" }],
        });
      }
      posts++;
      return Response.json({ ok: true });
    }) as typeof fetch;

    await processWorkflows(db, async () => true, {
      maxSteps: 1,
      webhooks: { ...dependencies, fetcher },
    });
    expect(posts).toBe(0);
    expect((await f.repo.execution(f.run.id)).status).toBe(
      reason === "cancelled" ? "cancelled" : "running",
    );
    if (reason === "expired") {
      const requests: { key: string | null; body: string }[] = [];
      await processWorkflows(db, async () => true, {
        maxSteps: 1,
        webhooks: { ...dependencies, fetcher: receiver(requests, 200) },
      });
      expect(requests).toHaveLength(1);
      expect((await f.repo.execution(f.run.id)).status).toBe("completed");
    }
  },
);
it("stops the webhook POST when its destination is disabled during DNS validation", async () => {
  const f = await outgoing();
  const requests: { key: string | null; body: string }[] = [];
  const respond = receiver(requests, 200);
  let disabled = false;
  const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (!disabled && isDnsOverHttpsRequest(url)) {
      disabled = true;
      await f.destinations.setEnabled(f.destination.id, false);
    }
    return respond(url, init);
  }) as typeof fetch;
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { ...dependencies, fetcher },
  });

  expect(requests).toHaveLength(0);
  expect(await f.repo.execution(f.run.id)).toMatchObject({
    status: "failed",
    error: "Webhook destination is disabled",
    deliveries: [
      expect.objectContaining({
        status: null,
        finished_at: expect.any(Number),
        error: "Webhook destination is disabled",
      }),
    ],
  });

  await f.destinations.setEnabled(f.destination.id, true);
  await f.repo.retry(f.run.id);
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { ...dependencies, fetcher },
  });
  expect(requests).toHaveLength(1);
  expect((await f.repo.execution(f.run.id)).status).toBe("completed");
});
it("uses and redacts a credential rotated during DNS validation", async () => {
  const f = await outgoing({ bearerToken: "before-rotation" });
  const headers: (string | null)[] = [];
  let rotated = false;
  const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (isDnsOverHttpsRequest(url)) {
      if (!rotated) {
        rotated = true;
        await f.destinations.rotate(f.destination.id, "after-rotation");
      }
      return Response.json({
        Status: 0,
        Answer: [{ type: 1, data: "93.184.216.34" }],
      });
    }
    const credential = new Headers(init?.headers).get("authorization");
    headers.push(credential);
    return Response.json({ echo: credential });
  }) as typeof fetch;
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { ...dependencies, fetcher },
  });
  expect(headers).toEqual(["Bearer after-rotation"]);
  const output = {
    status: 200,
    body: { echo: "Bearer [redacted]" },
    truncated: false,
  };
  expect(await f.repo.execution(f.run.id)).toMatchObject({
    status: "completed",
    jobs: [expect.objectContaining({ output })],
    deliveries: [expect.objectContaining({ output: JSON.stringify(output) })],
  });
});
it("recovers a webhook when the worker lease expires before its response is recorded", async () => {
  const f = await outgoing();
  const requests: { key: string | null; body: string }[] = [];
  const send = receiver(requests, 200);
  const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const response = await send(url, init);
    if (!isDnsOverHttpsRequest(url) && requests.length === 1) {
      await db
        .prepare(
          "UPDATE workflow_executions SET lease_until=0 WHERE workspace_id=? AND id=?",
        )
        .bind(workspace, f.run.id)
        .run();
    }
    return response;
  }) as typeof fetch;
  const webhooks = { ...dependencies, fetcher };

  await processWorkflows(db, async () => true, { maxSteps: 1, webhooks });
  expect(await f.repo.execution(f.run.id)).toMatchObject({
    status: "running",
    error: null,
    deliveries: [expect.objectContaining({ finished_at: null, status: null })],
  });

  await processWorkflows(db, async () => true, { maxSteps: 1, webhooks });
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(await f.repo.execution(f.run.id)).toMatchObject({
    status: "completed",
    error: null,
    jobs: [expect.objectContaining({ node_id: "send" })],
    deliveries: [
      expect.objectContaining({
        error: "Delivery outcome unknown after lease expiry",
      }),
      expect.objectContaining({ status: 200 }),
    ],
  });
});
it("cancels a scheduled webhook retry while preserving the finished attempt", async () => {
  const f = await outgoing();
  const requests: { key: string | null; body: string }[] = [];
  const now = Date.now();
  const webhooks = { ...dependencies, fetcher: receiver(requests, 503) };
  await processWorkflows(db, async () => true, { now, maxSteps: 1, webhooks });
  const waiting = await f.repo.execution(f.run.id);
  expect(waiting.status).toBe("waiting");
  expect(waiting.deliveries).toEqual([
    expect.objectContaining({ finished_at: expect.any(Number), status: 503 }),
  ]);

  const cancelled = await f.repo.cancel(f.run.id);
  expect(cancelled.status).toBe("cancelled");
  expect(cancelled.deliveries).toEqual(waiting.deliveries);
  await processWorkflows(db, async () => true, {
    now: now + 60_000,
    maxSteps: 1,
    webhooks,
  });
  expect(requests).toHaveLength(1);
  expect((await f.repo.execution(f.run.id)).deliveries).toEqual(
    waiting.deliveries,
  );
});
import { createStudioApp } from "../src/index";
it("protects endpoint and destination management with workflow permission", async () => {
  const f = await incoming();
  const app = createStudioApp(workspace, {
    principalId: "owner",
    authorizeWorkflow: async () => false,
  });
  const response = await app.request(
    `/api/workflows/${f.flow.id}/webhook`,
    { method: "POST" },
    { DB: db, POC_LOCAL: "1" } as any,
  );
  expect(response.status).toBe(403);
});
it("fences acceptance when credentials rotate during owner authorization", async () => {
  const f = await incoming();
  await expect(
    acceptWorkflowWebhook(
      db,
      {
        endpointId: f.endpoint.id,
        secret: f.endpoint.secret!,
        key: "race",
        data: {},
      },
      async () => {
        await f.endpoints.rotate(f.flow.id);
        return true;
      },
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect(await f.repo.executions(f.flow.id)).toHaveLength(0);
});
it("fences acceptance when the workflow is disabled during authorization", async () => {
  const f = await incoming();
  await expect(
    acceptWorkflowWebhook(
      db,
      {
        endpointId: f.endpoint.id,
        secret: f.endpoint.secret!,
        key: "race",
        data: {},
      },
      async () => {
        await f.repo.setEnabled(f.flow.id, false);
        return true;
      },
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect(await f.repo.executions(f.flow.id)).toHaveLength(0);
});
it("keeps published destination URL and blocks disabled destinations", async () => {
  const f = await outgoing();
  await f.destinations.update(f.destination.id, 1, {
    name: "Changed",
    url: "https://hooks.hefesoft.com/changed",
    authType: "none",
  });
  const urls: string[] = [];
  const fetcher: typeof fetch = (async (url: RequestInfo | URL) => {
    if (isDnsOverHttpsRequest(url))
      return Response.json({
        Status: 0,
        Answer: [{ type: 1, data: "93.184.216.34" }],
      });
    urls.push(String(url));
    return Response.json({ ok: true });
  }) as typeof fetch;
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { fetcher },
  });
  expect(urls).toEqual(["https://hooks.hefesoft.com/events"]);
  const second = await outgoing();
  await second.destinations.setEnabled(second.destination.id, false);
  const admit = vi.fn(async () => ({ allowed: true }));
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { fetcher },
    executionPolicy: {
      paused: () => false,
      admit,
      consumeStep: async () => {},
      release: async () => {},
    },
  });
  expect(admit).not.toHaveBeenCalled();
  expect(urls).toHaveLength(1);
  expect(await second.repo.execution(second.run.id)).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Webhook destination is disabled"),
    jobs: [],
    deliveries: [],
  });
});
it("recovers a lost delivery outcome using identical bytes and identity", async () => {
  const f = await outgoing(),
    requests: { key: string | null; body: string }[] = [];
  const fetcher: typeof fetch = (async (
    url: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    if (isDnsOverHttpsRequest(url))
      return Response.json({
        Status: 0,
        Answer: [{ type: 1, data: "93.184.216.34" }],
      });
    requests.push({
      key: new Headers(init?.headers).get("idempotency-key"),
      body: String(init?.body),
    });
    await db
      .prepare(
        "UPDATE workflow_executions SET lease_token='lost',lease_until=0 WHERE workspace_id=? AND id=?",
      )
      .bind(workspace, f.run.id)
      .run();
    return Response.json({ accepted: true });
  }) as typeof fetch;
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { fetcher },
  });
  expect((await f.repo.execution(f.run.id)).status).toBe("running");
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { fetcher: receiver(requests, 200) },
  });
  expect(requests[1]).toEqual(requests[0]);
  expect((await f.repo.execution(f.run.id)).status).toBe("completed");
  const attempts = (await f.repo.execution(f.run.id)).deliveries;
  expect(attempts[0].error).toContain("unknown");
});
it("does not undo a credential rotation concurrent with a URL edit", async () => {
  const repo = new WebhookDestinationRepository(db, workspace, dependencies);
  const d = await repo.create({
    name: "Concurrent",
    url: "https://hooks.hefesoft.com/old",
    authType: "bearer",
    secret: "original-secret",
  });
  let intercept = true;
  const racingDb = new Proxy(db, {
    get(target, property) {
      if (property === "batch")
        return async (statements: D1PreparedStatement[]) => {
          if (intercept) {
            intercept = false;
            await repo.rotate(d.id, "fresh-secret");
          }
          return target.batch(statements);
        };
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await new WebhookDestinationRepository(
    racingDb,
    workspace,
    dependencies,
  ).update(d.id, 1, {
    name: "Concurrent",
    url: "https://hooks.hefesoft.com/new",
    authType: "bearer",
  });
  expect((await repo.resolve(d.id, 1)).secret).toBe("fresh-secret");
  expect((await repo.resolve(d.id, 2)).secret).toBe("fresh-secret");
});
it("closes the last uncertain attempt when repeated lost outcomes exhaust the budget", async () => {
  const f = await outgoing();
  let sends = 0;
  const fetcher = (async (url: RequestInfo | URL) => {
    if (isDnsOverHttpsRequest(url))
      return Response.json({
        Status: 0,
        Answer: [{ type: 1, data: "93.184.216.34" }],
      });
    sends++;
    await db
      .prepare(
        "UPDATE workflow_executions SET lease_token='lost',lease_until=0 WHERE workspace_id=? AND id=?",
      )
      .bind(workspace, f.run.id)
      .run();
    return Response.json({ accepted: true });
  }) as typeof fetch;
  for (let i = 0; i < 4; i++)
    await processWorkflows(db, async () => true, {
      maxSteps: 1,
      webhooks: { fetcher },
    });
  const result = await f.repo.execution(f.run.id);
  expect(sends).toBe(3);
  expect(result.status).toBe("failed");
  expect(result.deliveries).toHaveLength(3);
  expect(
    result.deliveries.every(
      (a) => a.finished_at !== null && String(a.error).includes("unknown"),
    ),
  ).toBe(true);
  expect(
    (
      await db
        .prepare(
          "SELECT state FROM workflow_webhook_deliveries WHERE workspace_id=? AND execution_id=?",
        )
        .bind(workspace, f.run.id)
        .first()
    )?.state,
  ).toBe("failed");
});
it("records a retryable DNS failure as a finished attempt and resumes delivery", async () => {
  const f = await outgoing();
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: {
      fetcher: (async () =>
        new Response("dns unavailable", { status: 503 })) as typeof fetch,
    },
  });
  let result = await f.repo.execution(f.run.id);
  expect(result.status).toBe("waiting");
  expect(result.deliveries[0].finished_at).not.toBeNull();
  await db
    .prepare(
      "UPDATE workflow_executions SET wake_at=0 WHERE workspace_id=? AND id=?",
    )
    .bind(workspace, f.run.id)
    .run();
  await processWorkflows(db, async () => true, {
    maxSteps: 1,
    webhooks: { fetcher: receiver([], 200) },
  });
  result = await f.repo.execution(f.run.id);
  expect(result.status).toBe("completed");
  expect(result.deliveries).toHaveLength(2);
});
