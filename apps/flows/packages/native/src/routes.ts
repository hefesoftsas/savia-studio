import { WebhookEndpointRepository } from "./webhook-endpoints";
import { WebhookDestinationRepository } from "./webhook-destinations";
import { webhookDestinationSchema } from "@savia/studio-shared/workflow-webhooks";
import { MAX_WORKFLOW_CURSOR_LENGTH } from "@savia/studio-shared/native-flows";
import {
  isExtensionAvailable,
  type ExtensionOptions,
} from "@savia/studio-server/extensions";
import type { WorkflowBundle } from "@savia/studio-shared/workflow-bundles";
import { storeWorkflowBundles } from "@savia/studio-server/plugin-store";
import { prepareWorkflowBundle } from "./bundles";
import type { Hono, Context } from "hono";
import { z } from "zod";
import type { Env } from "@savia/studio-server/context";
import { fail } from "@savia/studio-server/context";
import { WorkflowRepository } from "./repository";
import { workflowDraftSchema } from "@savia/studio-shared/workflows";
export type WorkflowAction =
  "view" | "design" | "publish" | "execute" | "history" | "resolve";
export type WorkflowOptions = {
  workflowBundles?: readonly WorkflowBundle[];
  authorizeWorkflow?: (request: {
    workspace: string;
    principalId: string;
    action: WorkflowAction;
  }) => Promise<boolean>;
};
export const workflowRequests = {
  list: z.object({
    cursor: z.string().min(1).max(MAX_WORKFLOW_CURSOR_LENGTH).optional(),
  }),
  destination: webhookDestinationSchema,
  destinationUpdate: z
    .object({
      revision: z.number().int().positive(),
      config: webhookDestinationSchema,
    })
    .strict(),
  secret: z.object({ secret: z.string().min(1).max(8192) }).strict(),

  save: z
    .object({
      revision: z.number().int().positive(),
      ...workflowDraftSchema.shape,
    })
    .strict(),
  publish: z.object({ revision: z.number().int().positive() }).strict(),
  enabled: z.object({ enabled: z.boolean() }).strict(),
  start: z
    .object({
      data: z.record(z.string(), z.unknown()).default({}),
      key: z.string().min(1).max(150),
      expectedVersion: z.string().min(1).max(150).optional(),
    })
    .strict(),
};
export function registerWorkflows(
  app: Hono<Env>,
  options: WorkflowOptions & ExtensionOptions = {},
) {
  async function effectiveBundles(
    db: D1Database,
    tenant: string,
  ): Promise<readonly WorkflowBundle[]> {
    return [
      ...(options.workflowBundles ?? []),
      ...(await storeWorkflowBundles(db, tenant)),
    ];
  }
  const repository = async (c: Context<Env>, action: WorkflowAction) => {
    const principalId = c.get("principalId"),
      workspace = c.get("tenant");
    if (
      !principalId ||
      !(await options.authorizeWorkflow?.({ workspace, principalId, action }))
    )
      fail("Workflow permission required", 403);
    return new WorkflowRepository(c.env.DB, workspace);
  };
  const endpoints = async (c: Context<Env>, action: WorkflowAction) => {
    const repo = await repository(c, action);
    return new WebhookEndpointRepository(repo.db, repo.workspace);
  };
  const destinations = async (c: Context<Env>, action: WorkflowAction) => {
    const repo = await repository(c, action);
    return new WebhookDestinationRepository(repo.db, repo.workspace, {
      encryptionKey: c.env.INTEGRATION_KEY,
    });
  };
  app.get("/api/workflows/:id/webhook", async (c) =>
    c.json({
      data: await (await endpoints(c, "view")).metadata(c.req.param("id")),
    }),
  );
  app.post("/api/workflows/:id/webhook", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      data: await (await endpoints(c, "design")).ensure(c.req.param("id")),
    });
  });
  app.post("/api/workflows/:id/webhook/rotate", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      data: await (await endpoints(c, "design")).rotate(c.req.param("id")),
    });
  });
  app.get("/api/workflow-webhook-destinations", async (c) =>
    c.json({ data: await (await destinations(c, "view")).list() }),
  );
  app.post("/api/workflow-webhook-destinations", async (c) => {
    const repo = await destinations(c, "design");
    return c.json({ data: await repo.create(await c.req.json()) }, 201);
  });
  app.put("/api/workflow-webhook-destinations/:id", async (c) => {
    const repo = await destinations(c, "design"),
      body = workflowRequests.destinationUpdate.parse(await c.req.json());
    return c.json({
      data: await repo.update(c.req.param("id"), body.revision, body.config),
    });
  });
  app.post("/api/workflow-webhook-destinations/:id/secret", async (c) => {
    const repo = await destinations(c, "design"),
      body = workflowRequests.secret.parse(await c.req.json());
    return c.json({ data: await repo.rotate(c.req.param("id"), body.secret) });
  });
  app.post("/api/workflow-webhook-destinations/:id/enabled", async (c) => {
    const repo = await destinations(c, "design"),
      body = workflowRequests.enabled.parse(await c.req.json());
    return c.json({
      data: await repo.setEnabled(c.req.param("id"), body.enabled),
    });
  });
  app.get("/api/workflow-bundles", async (c) => {
    await repository(c, "view");
    const objects = await c.env.DB.prepare(
      "SELECT name FROM studio_objects WHERE tenant_id=?",
    )
      .bind(c.get("tenant"))
      .all<{ name: string }>();
    const names = new Set(objects.results.map((o) => o.name));
    const available = [];
    for (const bundle of await effectiveBundles(c.env.DB, c.get("tenant")))
      if (
        !bundle.extensionId ||
        (await isExtensionAvailable(
          c.env.DB,
          c.get("tenant"),
          bundle.extensionId,
          options.extensionRegistry,
        ))
      )
        available.push(bundle);
    return c.json({
      data: available.map((bundle) => ({
        id: bundle.id,
        label: bundle.label,
        description: bundle.description,
        missing: bundle.collections.filter((name) => !names.has(name)),
        workflows: bundle.workflows.map((w) => w.name),
      })),
    });
  });
  app.post("/api/workflow-bundles/:id/prepare", async (c) => {
    await repository(c, "design");
    await repository(c, "publish");
    const bundle = (await effectiveBundles(c.env.DB, c.get("tenant")))?.find(
      (b) => b.id === c.req.param("id"),
    );
    if (
      !bundle ||
      (bundle.extensionId &&
        !(await isExtensionAvailable(
          c.env.DB,
          c.get("tenant"),
          bundle.extensionId,
          options.extensionRegistry,
        )))
    )
      fail("Workflow bundle not found", 404);
    return c.json({
      data: await prepareWorkflowBundle(
        c.env.DB,
        c.get("tenant"),
        c.get("principalId"),
        bundle,
      ),
    });
  });
  app.get("/api/workflows", async (c) => {
    const repo = await repository(c, "view");
    const { cursor } = workflowRequests.list.parse(c.req.query());
    return c.json(await repo.list(cursor));
  });
  app.post("/api/workflows", async (c) =>
    c.json(
      {
        data: await (
          await repository(c, "design")
        ).create(await c.req.json(), c.get("principalId")),
      },
      201,
    ),
  );
  app.get("/api/workflows/:id", async (c) =>
    c.json({
      data: await (await repository(c, "view")).get(c.req.param("id")),
    }),
  );
  app.put("/api/workflows/:id", async (c) => {
    const repo = await repository(c, "design"),
      body = workflowRequests.save.parse(await c.req.json());
    return c.json({
      data: await repo.save(c.req.param("id"), body.revision, {
        name: body.name,
        definition: body.definition,
      }),
    });
  });
  app.post("/api/workflows/:id/publish", async (c) => {
    const repo = await repository(c, "publish"),
      body = workflowRequests.publish.parse(await c.req.json());
    return c.json({
      data: await repo.publish(
        c.req.param("id"),
        body.revision,
        c.get("principalId"),
      ),
    });
  });
  app.post("/api/workflows/:id/enabled", async (c) => {
    const repo = await repository(c, "publish"),
      body = workflowRequests.enabled.parse(await c.req.json());
    return c.json({
      data: await repo.setEnabled(c.req.param("id"), body.enabled),
    });
  });
  app.post("/api/workflows/:id/start", async (c) => {
    const repo = await repository(c, "execute"),
      body = workflowRequests.start.parse(await c.req.json());
    return c.json(
      {
        data: await repo.start(
          c.req.param("id"),
          body.data,
          c.get("principalId"),
          body.key,
          body.expectedVersion,
        ),
      },
      202,
    );
  });
  app.get("/api/workflows/:id/executions", async (c) =>
    c.json({
      data: await (
        await repository(c, "history")
      ).executions(c.req.param("id")),
    }),
  );
  app.get("/api/workflow-receipts", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      data: await (
        await repository(c, "history")
      ).webhookHistory(workflowRequests.list.parse(c.req.query()).cursor),
    });
  });
  app.get("/api/workflow-receipts/:id", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      data: await (
        await repository(c, "history")
      ).inspectWebhook(c.req.param("id")),
    });
  });
  app.post("/api/workflow-receipts/:id/resume", async (c) =>
    c.json(
      {
        data: await (
          await repository(c, "execute")
        ).resumeWebhook(c.req.param("id")),
      },
      202,
    ),
  );
  app.get("/api/workflow-executions/request-health", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      data: await (
        await repository(c, "history")
      ).requestHealth(
        workflowRequests.list.parse({
          cursor: c.req.query("cursor") || undefined,
        }).cursor,
        c.req.query("issues") === "1",
      ),
    });
  });
  app.post("/api/workflow-executions/:id/request-retry", async (c) =>
    c.json(
      {
        data: await (
          await repository(c, "execute")
        ).retrySimulation(c.req.param("id")),
      },
      202,
    ),
  );
  app.post("/api/workflow-executions/:id/request-review", async (c) => {
    const repo = await repository(c, "execute");
    return c.json({
      data: await repo.reviewRequest(c.req.param("id"), c.get("principalId")),
    });
  });
  app.get("/api/workflow-executions/:id", async (c) =>
    c.json({
      data: await (await repository(c, "history")).execution(c.req.param("id")),
    }),
  );
  app.post("/api/workflow-executions/:id/cancel", async (c) =>
    c.json({
      data: await (await repository(c, "execute")).cancel(c.req.param("id")),
    }),
  );
  app.post("/api/workflow-executions/:id/retry", async (c) =>
    c.json({
      data: await (await repository(c, "execute")).retry(c.req.param("id")),
    }),
  );
  app.get("/api/workflow-inbox", async (c) =>
    c.json({
      data: await (await repository(c, "resolve")).inbox(c.get("principalId")),
    }),
  );
  app.post("/api/workflow-inbox/:id/resolve", async (c) => {
    await (
      await repository(c, "resolve")
    ).resolveTask(c.req.param("id"), c.get("principalId"));
    return c.json({ data: { resolved: true } });
  });
}
