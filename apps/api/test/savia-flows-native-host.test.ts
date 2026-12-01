import { env } from "cloudflare:workers";
import { OpenAPIHono } from "@hono/zod-openapi";
import { SignJWT } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createExtensionRegistry } from "@savia/studio-shared/extension-package";
import type { WorkflowBundle } from "@savia/studio-shared/workflow-bundles";
import { WorkflowRepository } from "@savia/flows-native/repository";
import { registerSaviaNativeHostRoutes } from "../src/savia-flows/native-host";
import { createTestApp } from "./test-app";

const secret = "savia-native-host-test-secret-at-least-32-bytes";
const principalId = "native-host-principal";
const tenant = "tenant:1101";
const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([a], [b]) => a.localeCompare(b));

beforeAll(async () => {
  for (const [, sql] of migrations)
    for (const part of sql.split("--> statement-breakpoint")) {
      const statement = part
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (statement) await env.DB.exec(statement);
    }
  await env.DB.prepare(
    "INSERT INTO tenants(id,id_slug,name,kind,is_active,created_at,updated_at) VALUES(1101,'native-host-test','Native host test','commercial',1,'2026-10-12','2026-10-12') ON CONFLICT(id) DO NOTHING",
  ).run();
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES(?,'test',?,'native-host@savia.test','Native host test',1,'2026-10-12','2026-10-12') ON CONFLICT(id) DO NOTHING",
  )
    .bind(principalId, principalId)
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES('native-host-membership',?,1101,'tenant_admin',1,'2026-10-12','2026-10-12') ON CONFLICT(id) DO NOTHING",
  )
    .bind(principalId)
    .run();
});

async function request(
  method: "GET" | "POST" | "PUT",
  path: string,
  options: {
    tokenTenant?: string;
    signedBody?: string;
    body?: unknown;
    cursor?: string;
    app?: ReturnType<typeof createTestApp>;
  } = {},
) {
  const body = JSON.stringify({
    method,
    path,
    ...(options.body === undefined ? {} : { body: options.body }),
    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
  });
  const digestInput = options.signedBody ?? body;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(digestInput),
  );
  const bodyDigest = [...new Uint8Array(digest)]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
  const token = await new SignJWT({
    tenant: options.tokenTenant ?? tenant,
    bodyDigest,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("savia-flows")
    .setAudience("savia-flows-native-host")
    .setSubject(principalId)
    .setIssuedAt()
    .setExpirationTime("10s")
    .sign(new TextEncoder().encode(secret));
  const app =
    options.app ?? createTestApp({ saviaFlows: { bridgeSecret: secret } });
  return app.request(
    "/api/public/savia-flows/native",
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body,
    },
    env,
  );
}

describe("private native workflow host", () => {
  it("dispatches a body-bound authorized request to the canonical workflow runtime", async () => {
    const response = await request("GET", "/workflows");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: [] });
  });

  it("forwards the signed workflow catalog cursor to Core", async () => {
    const cursor = btoa(
      encodeURIComponent(JSON.stringify(["2025-01-01", "flow-id"])),
    );
    const page = await request("GET", "/workflows", { cursor });
    expect(page.status).toBe(200);
    expect(await page.json()).toEqual({ data: [], nextCursor: null });
    expect(
      (await request("GET", "/workflows", { cursor: "invalid-cursor" })).status,
    ).toBe(422);
    expect((await request("GET", "/objects", { cursor })).status).toBe(400);
  });

  it("publishes task and notification inbox hints only when a task is resolved", async () => {
    const repository = new WorkflowRepository(env.DB, tenant);
    const suffix = crypto.randomUUID();
    const nodeId = "task_node";
    const draft = await repository.create(
      {
        name: "Resolve hint fixture",
        definition: {
          trigger: { type: "manual" },
          nodes: [
            {
              id: nodeId,
              type: "task",
              title: "Resolve this item",
              assignee: principalId,
              dueDays: 1,
            },
          ],
        },
      },
      principalId,
    );
    const published = await repository.publish(
      draft.id,
      draft.revision,
      principalId,
    );
    const execution = await repository.start(
      draft.id,
      {},
      principalId,
      `resolve-hint-${suffix}`,
      published.published_version!,
    );
    const taskId = `native-host-task-${suffix}`;
    await env.DB.prepare(
      "INSERT INTO workflow_tasks(workspace_id,id,execution_id,node_id,kind,title,assignee) VALUES(?,?,?,?,?,?,?)",
    )
      .bind(
        tenant,
        taskId,
        execution.id,
        nodeId,
        "task",
        "Resolve this item",
        principalId,
      )
      .run();

    const realtime = {
      publish: vi.fn(),
      issue: vi.fn(),
      forward: vi.fn(),
    };
    const app = createTestApp({
      saviaFlows: { bridgeSecret: secret },
      realtime,
    });
    const resolved = await request(
      "POST",
      `/workflow-inbox/${taskId}/resolve`,
      { app },
    );
    expect(resolved.status).toBe(200);
    expect(realtime.publish).toHaveBeenCalledWith(
      "tenant:1101",
      expect.objectContaining({
        topic: "workflows",
        collection: "inbox",
        type: "updated",
      }),
    );
    expect(realtime.publish).toHaveBeenCalledWith(
      `principal:${principalId}`,
      expect.objectContaining({
        topic: "notifications",
        collection: "inbox",
        type: "updated",
      }),
    );
    expect(realtime.publish).toHaveBeenCalledTimes(2);

    realtime.publish.mockClear();
    const missing = await request(
      "POST",
      `/workflow-inbox/missing-${suffix}/resolve`,
      { app },
    );
    expect(missing.status).toBe(404);
    expect(realtime.publish).not.toHaveBeenCalled();
  });

  it("uses the compiled extension registry when listing enabled workflow bundles", async () => {
    const extensionId = "native-compiled-test";
    const registry = createExtensionRegistry([
      {
        builtIn: true,
        manifest: {
          format: "savia.extension",
          formatVersion: 1,
          id: extensionId,
          version: "1.0.0",
          label: "Native compiled test",
          description: "Compiled workflow contribution test.",
          requires: [],
          apiVersion: 1,
        },
      },
    ]);
    const bundle: WorkflowBundle = {
      id: "native_compiled_bundle",
      extensionId,
      label: "Native compiled bundle",
      description: "A compiled workflow bundle.",
      collections: [],
      fields: [],
      workflows: [],
    };
    const app = new OpenAPIHono();
    registerSaviaNativeHostRoutes(app, {
      db: env.DB,
      secret,
      workflowBundles: [bundle],
      extensionRegistry: registry,
    });

    const response = await request("GET", "/workflow-bundles", { app });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [{ id: "native_compiled_bundle" }],
    });
  });

  it("rejects a token whose digest does not match the call", async () => {
    const response = await request("GET", "/workflows", {
      signedBody: "different body",
    });
    expect(response.status).toBe(401);
  });

  it("rejects client-selected identity fields", async () => {
    const response = await request("GET", "/workflows", {
      body: { principalId: "forged" },
    });
    expect(response.status).toBe(400);
  });

  it("rejects a tenant without current active membership", async () => {
    const response = await request("GET", "/workflows", {
      tokenTenant: "tenant:1102",
    });
    expect(response.status).toBe(403);
  });
});
