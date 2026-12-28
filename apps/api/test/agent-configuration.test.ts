import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { AssistantConfigurationRepository } from "../src/assistant/configuration";
import type { AppActor } from "../src/auth/types";
import { configurationTools } from "../src/tenant-mcp/configuration-tools";
import { find, run } from "./agent-fixture";
import { fixture } from "./tenant-mcp-fixture";
import { createTestApp } from "./test-app";

function administrator(): AppActor {
  return {
    principal: { id: "admin", isActive: true },
    credential: {
      kind: "oauth",
      scopes: ["savia.api.read", "savia.api.write"],
    },
    globalRoles: [],
    memberships: [{ tenantId: 9471, isActive: true, role: "tenant_admin" }],
  } as AppActor;
}

it("projects only current workspace configuration and never exposes credentials or other tenants", async () => {
  const repository = new AssistantConfigurationRepository(env.DB, {
    encryptionKey: btoa("a".repeat(32)),
    deploymentApiKey: "deployment-secret",
  });
  await repository.saveTenantOverride(9471, {
    actorId: "admin",
    apiKey: "workspace-secret",
    model: "openai/gpt-4.1",
  });
  await repository.saveTenantOverride(9472, {
    actorId: "admin",
    apiKey: "other-secret",
    model: "anthropic/claude-sonnet-4",
  });
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO studio_geocoding_settings(tenant_id,encrypted_geoapify_key) VALUES ('tenant:9471','encrypted-workspace-secret')",
    ),
    env.DB.prepare(
      "INSERT INTO studio_geocoding_settings(tenant_id,encrypted_geoapify_key) VALUES ('tenant:9472','encrypted-other-secret')",
    ),
  ]);
  const app = createTestApp({
    documents: env.DOCUMENTS,
    auth: { authenticate: async () => administrator() },
    assistantConfiguration: repository,
  });
  const assistant = await find(app, "?screen=assistant-configuration");
  expect(assistant.operations.map((op) => op.name)).toEqual([
    "savia_read_assistant_configuration",
  ]);
  const result = await run(app, "read", assistant.operations[0].name);
  expect(result.status, await result.clone().text()).toBe(200);
  const text = await result.text();
  expect(text).toContain("openai/gpt-4.1");
  for (const hidden of [
    "9472",
    "anthropic/claude-sonnet-4",
    "workspace-secret",
    "other-secret",
    "deployment-secret",
    "updatedBy",
    "global",
    "keyState",
  ])
    expect(text).not.toContain(hidden);
  expect(JSON.parse(text)).toMatchObject({
    data: {
      data: {
        tenantId: 9471,
        overrideConfigured: true,
        tenantCredentialConfigured: true,
      },
    },
  });
  const geocoding = await find(app, "?screen=service-credentials");
  expect(geocoding.operations.map((op) => op.name)).toEqual([
    "savia_read_geocoding_status",
  ]);
  const geo = await run(app, "read", geocoding.operations[0].name);
  expect(geo.status, await geo.clone().text()).toBe(200);
  expect(await geo.json()).toEqual({
    data: { geoapifyConfigured: true, geoapifyStored: true },
  });
  expect(
    (await run(app, "read", assistant.operations[0].name, { tenantId: 9472 }))
      .status,
  ).toBe(422);
});

it("limits configuration discovery by role and feature, and exposes only provider directory metadata", async () => {
  const viewer = fixture("viewer", true).app;
  expect((await find(viewer, "?screen=service-credentials")).total).toBe(0);
  expect((await find(viewer, "?screen=assistant-configuration")).total).toBe(0);
  const adminWithoutAssistant = fixture("admin", true).app;
  expect(
    (await find(adminWithoutAssistant, "?screen=assistant-configuration"))
      .total,
  ).toBe(0);
  const directory = await find(viewer, "?screen=integrations");
  expect(directory.operations.map((op) => op.name)).toEqual([
    "savia_list_integration_providers",
  ]);
  const response = await run(viewer, "read", directory.operations[0].name);
  expect(response.status, await response.clone().text()).toBe(200);
  const body = (await response.json()) as {
    data: { data: Array<Record<string, unknown>> };
  };
  expect(body.data.data).toContainEqual(
    expect.objectContaining({
      id: "google_drive",
      name: "Google Drive",
      capabilities: expect.any(Array),
    }),
  );
  expect(
    body.data.data.every(
      (entry) => Object.keys(entry).sort().join() === "capabilities,id,name",
    ),
  ).toBe(true);
  expect(
    (await run(viewer, "write", directory.operations[0].name)).status,
  ).toBe(404);
});

it("drops extra fields from untrusted status responses", async () => {
  const tools = configurationTools("/v1/studio/9471/api", 9471, true, true);
  const assistant = tools.find(
    (tool) => tool.name === "savia_read_assistant_configuration",
  )!;
  const project = assistant.project!;
  const value = project({
    global: { apiKey: "global-secret" },
    deployment: { keyState: "deployment_fallback" },
    tenants: [
      {
        scope: "tenant",
        tenantId: 9472,
        keyState: "configured",
        model: "other-model",
      },
      {
        scope: "tenant",
        tenantId: 9471,
        keyState: "configured",
        model: "openai/gpt-4.1",
        apiKey: "secret",
        maskedKey: "***",
        updatedBy: "private-user",
      },
    ],
  });
  const text = JSON.stringify(value);
  for (const hidden of [
    "9472",
    "other-model",
    "global-secret",
    "secret",
    "maskedKey",
    "private-user",
  ])
    expect(text).not.toContain(hidden);
  expect(value).toMatchObject({
    data: { tenantId: 9471, tenantCredentialConfigured: true },
  });
  const geocoding = tools.find(
    (tool) => tool.name === "savia_read_geocoding_status",
  )!;
  expect(
    geocoding.project!({
      geoapifyConfigured: true,
      geoapifyStored: false,
      key: "secret",
    }),
  ).toEqual({ geoapifyConfigured: true, geoapifyStored: false });
});
