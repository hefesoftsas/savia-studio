import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { OpenAPIHono } from "@hono/zod-openapi";
import { beforeAll, it, expect } from "vitest";
import { registerWorkflowWebhookRoutes } from "../src/workflow-webhooks";
import { nativeExecutionPolicyFromEnvironment } from "../src/workflows";
import { processWorkflows } from "@savia/flows-native/runtime";
import { WorkflowRepository } from "@savia/studio-server/workflows/repository";
import { WebhookEndpointRepository } from "@savia/studio-server/workflows/webhook-endpoints";
import { WebhookDestinationRepository } from "@savia/studio-server/workflows/webhook-destinations";
import { executionPolicyRoutes } from "../../flows/api/src/services/execution-policy-routes";
const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, sql]) => sql);
beforeAll(async () => {
  for (const sql of migrations)
    for (const statement of sql
      .split("--> statement-breakpoint")
      .map((v) =>
        v
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean))
      await env.DB.exec(statement);
});
it("accepts a secret-authenticated event without a session and documents the route", async () => {
  const repo = new WorkflowRepository(env.DB, "tenant:99007");
  const flow = await repo.create(
    {
      name: "Hook",
      definition: {
        trigger: { type: "webhook" },
        nodes: [{ id: "data", type: "transform", values: {} }],
      },
    },
    "owner",
  );
  await repo.publish(flow.id, flow.revision, "owner");
  const endpoint = await new WebhookEndpointRepository(
    env.DB,
    "tenant:99007",
  ).ensure(flow.id);
  const app = new OpenAPIHono();
  registerWorkflowWebhookRoutes(app, env.DB, { authorize: async () => true });
  const path = `/api/public/workflow-webhooks/${endpoint.id}`;
  const req = () =>
    app.request(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${endpoint.secret}`,
        "idempotency-key": "test",
      },
      body: '{"x":1}',
    });
  const first = await req();
  expect(first.status).toBe(202);
  expect(first.headers.get("cache-control")).toBe("no-store");
  const duplicate = (await (await req()).json()) as {
    data: { duplicate: boolean };
  };
  expect(duplicate.data.duplicate).toBe(true);
  expect(
    (
      await app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      })
    ).status,
  ).toBe(404);
  expect(
    app.getOpenAPI31Document({
      openapi: "3.1.0",
      info: { title: "Test", version: "1" },
    }).paths,
  ).toHaveProperty("/api/public/workflow-webhooks/{endpointId}");
  const document = app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: { title: "Test", version: "1" },
  });
  expect(
    document.paths?.["/api/public/workflow-webhooks/{endpointId}"].post
      ?.requestBody,
  ).toMatchObject({
    required: true,
    content: { "application/json": { schema: { type: "object" } } },
  });
  await repo.cancel((await repo.executions(flow.id))[0].id);
});

it("retries a native webhook after its existing quota reservation was marked completed", async () => {
  const workspace = "tenant:99008";
  const sentKeys: (string | null)[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    if (new URL(String(url)).hostname === "cloudflare-dns.com") {
      return Response.json({
        Status: 0,
        Answer: [{ type: 1, data: "93.184.216.34" }],
      });
    }
    sentKeys.push(new Headers(init?.headers).get("idempotency-key"));
    return Response.json({}, { status: sentKeys.length === 1 ? 400 : 200 });
  };
  const webhooks = { fetcher };
  const repo = new WorkflowRepository(env.DB, workspace);
  const destination = await new WebhookDestinationRepository(
    env.DB,
    workspace,
    webhooks,
  ).create({
    name: "Retry target",
    url: "https://hooks.hefesoft.com/events",
    authType: "none",
  });
  const flow = await repo.create(
    {
      name: "Quota-aware retry",
      definition: {
        trigger: { type: "manual" },
        nodes: [
          {
            id: "send",
            type: "webhook",
            destinationId: destination.id,
            destinationRevision: 1,
            values: {},
          },
        ],
      },
    },
    "owner",
  );
  await repo.publish(flow.id, flow.revision, "owner");
  const run = await repo.start(flow.id, {}, "owner", "retry-quota");
  const policyEnv = {
    ...env,
    CLOUDFLARE_ENV: "preview",
    SAVIA_FLOWS_POLICY_GENERATION: "10",
    SAVIA_FLOWS_EXECUTION_ENABLED: "true",
    SAVIA_FLOWS_QUOTAS_ENABLED: "true",
    SAVIA_FLOWS_MAX_DAILY_RUNS: "1",
    SAVIA_FLOWS_MAX_MONTHLY_RUNS: "1",
    SAVIA_FLOWS_MAX_CONCURRENT_RUNS: "1",
    SAVIA_FLOWS_MAX_NODES_PER_RUN: "1",
    SAVIA_FLOWS_MAX_STEPS_PER_RUN: "2",
    SAVIA_FLOWS_BRIDGE_SECRET: "test-bridge-secret-for-native-workflows",
  };
  const worker = new Hono().route(
    "/internal/savia/execution-policy",
    executionPolicyRoutes,
  );
  const executionPolicy = nativeExecutionPolicyFromEnvironment({
    ...policyEnv,
    SAVIA_FLOWS: { fetch: (request) => worker.fetch(request, policyEnv) },
  })!;
  const tick = () =>
    processWorkflows(env.DB, async () => true, {
      executionPolicy,
      webhooks,
      maxSteps: 1,
    });
  const policyId = `native:${workspace}:${run.id}`;

  await tick();
  expect(await repo.execution(run.id)).toMatchObject({
    status: "failed",
    error: "Webhook returned HTTP 400",
  });
  expect(
    await env.DB.prepare(
      "SELECT state, active, steps FROM savia_flows_execution_policy WHERE id=?",
    )
      .bind(policyId)
      .first(),
  ).toEqual({ state: "completed", active: 0, steps: 1 });
  await repo.retry(run.id);
  await tick();

  expect(await repo.execution(run.id)).toMatchObject({
    status: "completed",
    deliveries: [
      expect.objectContaining({ status: 400 }),
      expect.objectContaining({ status: 200 }),
    ],
  });
  expect(sentKeys).toEqual([expect.any(String), sentKeys[0]]);
  expect(
    await env.DB.prepare(
      "SELECT id, state, active, steps FROM savia_flows_execution_policy",
    ).all(),
  ).toMatchObject({
    results: [{ id: policyId, state: "completed", active: 0, steps: 2 }],
  });
});
