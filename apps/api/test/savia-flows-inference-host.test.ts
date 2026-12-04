import { env } from "cloudflare:workers";
import { OpenAPIHono } from "@hono/zod-openapi";
import { SignJWT } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { AssistantConfigurationRepository } from "../src/assistant/configuration";
import { registerSaviaFlowsInferenceHostRoutes } from "../src/savia-flows/inference-host";

const secret = "savia-flows-inference-host-test-secret-at-least-32-bytes";
const principalId = "flows-inference-host-principal";
const tenant = "tenant:9101";
const input = {
  provider: "openrouter" as const,
  system: "Answer briefly.",
  messages: [{ role: "user" as const, content: "Say hello." }],
  maxTokens: 200,
};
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
    "INSERT INTO tenants(id,id_slug,name,kind,is_active,created_at,updated_at) VALUES(9101,'flows-inference-host-test','Flows inference host test','commercial',1,'2026-12-01','2026-12-01') ON CONFLICT(id) DO NOTHING",
  ).run();
  for (const id of [
    principalId,
    "flows-inference-host-outsider",
    "flows-inference-host-platform-admin",
    "flows-inference-host-viewer",
  ]) {
    await env.DB.prepare(
      "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES(?,'test',?,?,?,1,'2026-12-01','2026-12-01') ON CONFLICT(id) DO NOTHING",
    )
      .bind(id, id, `${id}@savia.test`, id)
      .run();
  }
  await env.DB.prepare(
    "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES('flows-inference-host-membership',?,9101,'tenant_admin',1,'2026-12-01','2026-12-01') ON CONFLICT(id) DO NOTHING",
  )
    .bind(principalId)
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES('flows-inference-host-viewer-membership',?,9101,'viewer',1,'2026-12-01','2026-12-01') ON CONFLICT(id) DO NOTHING",
  )
    .bind("flows-inference-host-viewer")
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_global_role(principal_id,role,created_at) VALUES(?,'platform_admin','2026-12-01') ON CONFLICT(principal_id,role) DO NOTHING",
  )
    .bind("flows-inference-host-platform-admin")
    .run();
});

async function signedRequest(
  body: unknown = input,
  options: {
    subject?: string;
    tenant?: string;
    digestBody?: string;
    expired?: boolean;
  } = {},
) {
  const raw = JSON.stringify(body);
  const digestInput = options.digestBody ?? raw;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(digestInput),
  );
  const bodyDigest = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({
    tenant: options.tenant ?? tenant,
    bodyDigest,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer("savia-flows")
    .setAudience("savia-flows-inference-host")
    .setSubject(options.subject ?? principalId)
    .setIssuedAt(options.expired ? now - 30 : now)
    .setExpirationTime(options.expired ? now - 20 : now + 10)
    .sign(new TextEncoder().encode(secret));
  return new Request("https://savia.local/api/public/savia-flows/inference", {
    method: "POST",
    headers: {
      authorization: `Bearer ${jwt}`,
      "content-type": "application/json",
    },
    body: raw,
  });
}

function route(
  options: {
    generateText?: (input: any) => Promise<any>;
    useRealModelTransport?: boolean;
    resolveCompanionModel?: (principalId: string) => Promise<any>;
    companionAvailable?: (principalId: string) => Promise<boolean>;
    effectiveConfiguration?: (
      principalId: string,
      tenantId: number,
    ) => Promise<any>;
    globalConfiguration?: () => Promise<any>;
  } = {},
) {
  const app = new OpenAPIHono();
  const configuration = {
    effectiveConfigurationForTenant:
      options.effectiveConfiguration ??
      vi.fn(async () => ({ apiKey: "workspace-key", model: "test/model" })),
    effectiveConfigurationForPlatformTenant: vi.fn(async () => ({
      apiKey: "platform-key",
      model: "platform/model",
    })),
    effectiveGlobalConfiguration:
      options.globalConfiguration ??
      vi.fn(async () => ({ apiKey: "global-key", model: "global/model" })),
  } as unknown as AssistantConfigurationRepository;
  const generateText =
    options.generateText ??
    vi.fn(async () => ({
      text: "Hello.",
      usage: { inputTokens: 7, outputTokens: 3 },
    }));
  registerSaviaFlowsInferenceHostRoutes(app, {
    db: env.DB,
    secret,
    configuration,
    generateText: options.useRealModelTransport ? undefined : (generateText as never),
    resolveCompanionModel: options.resolveCompanionModel,
    companionAvailable: options.companionAvailable,
  });
  return { app, configuration, generateText };
}

describe("private Savia Flows inference host", () => {
  it("admits a bounded synthesis prompt with a projected node catalog", async () => {
    const { app, generateText } = route();
    const system = "Workflow node catalog ".repeat(2_200);
    const response = await app.request(
      await signedRequest({ ...input, system }),
      undefined,
      env,
    );

    expect(response.status).toBe(200);
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({ system }),
    );
  });

  it("uses the authorized tenant's configured OpenRouter model and returns token usage", async () => {
    const { app, configuration, generateText } = route();
    const response = await app.request(await signedRequest(), undefined, env);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      data: { content: "Hello.", inputTokens: 7, outputTokens: 3 },
    });
    expect(configuration.effectiveConfigurationForTenant).toHaveBeenCalledWith(
      principalId,
      9101,
    );
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({ system: input.system, maxOutputTokens: 200 }),
    );
    expect((generateText as any).mock.calls[0][0].model.modelId).toBe(
      "test/model",
    );
  });

  it("rejects a body digest mismatch before configuration or inference", async () => {
    const { app, configuration, generateText } = route();
    const request = await signedRequest(input, {
      digestBody: "different body",
    });
    const response = await app.request(request, undefined, env);

    expect(response.status).toBe(401);
    expect(
      configuration.effectiveConfigurationForTenant,
    ).not.toHaveBeenCalled();
    expect(generateText).not.toHaveBeenCalled();
  });

  it("rejects an expired bridge token before inference", async () => {
    const { app, generateText } = route();
    const response = await app.request(
      await signedRequest(input, { expired: true }),
      undefined,
      env,
    );

    expect(response.status).toBe(401);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("rejects principals without current Flows authoring access and API-key placeholders", async () => {
    const { app, generateText } = route();
    const outsider = await app.request(
      await signedRequest(input, { subject: "flows-inference-host-outsider" }),
      undefined,
      env,
    );
    const apiKey = await app.request(
      await signedRequest(input, { subject: "api" }),
      undefined,
      env,
    );
    const viewer = await app.request(
      await signedRequest(input, { subject: "flows-inference-host-viewer" }),
      undefined,
      env,
    );

    expect(outsider.status).toBe(403);
    expect(viewer.status).toBe(403);
    expect(apiKey.status).toBe(401);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("uses the existing platform-admin configuration path for a tenant outside the principal's memberships", async () => {
    const { app, configuration } = route();
    const response = await app.request(
      await signedRequest(input, {
        subject: "flows-inference-host-platform-admin",
      }),
      undefined,
      env,
    );

    expect(response.status).toBe(200);
    expect(
      configuration.effectiveConfigurationForPlatformTenant,
    ).toHaveBeenCalledWith(9101);
    expect(
      configuration.effectiveConfigurationForTenant,
    ).not.toHaveBeenCalled();
  });

  it("routes Companion requests through the account's available Runner without OpenRouter fallback", async () => {
    const runnerModel = { modelId: "muse-spark-1.3-contributor" };
    const generateText = vi.fn(async () => ({
      text: "Runner answer.",
      usage: { inputTokens: 4, outputTokens: 5 },
    }));
    const resolveCompanionModel = vi.fn(async () => runnerModel);
    const companionAvailable = vi.fn(async () => true);
    const { app, configuration } = route({
      generateText,
      resolveCompanionModel,
      companionAvailable,
    });
    const response = await app.request(
      await signedRequest({ ...input, provider: "companion-runner" }),
      undefined,
      env,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { content: "Runner answer.", inputTokens: 4, outputTokens: 5 },
    });
    expect(resolveCompanionModel).toHaveBeenCalledWith(principalId);
    expect((generateText as any).mock.calls[0][0].model).toBe(runnerModel);
    expect(
      configuration.effectiveConfigurationForTenant,
    ).not.toHaveBeenCalled();
  });

  it("fails closed when Runner capability is unavailable", async () => {
    const { app, generateText } = route({
      companionAvailable: vi.fn(async () => false),
    });
    const response = await app.request(
      await signedRequest({ ...input, provider: "companion-runner" }),
      undefined,
      env,
    );

    expect(response.status).toBe(503);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("does not call a model when the authorized workspace has no OpenRouter key", async () => {
    const generateText = vi.fn();
    const { app } = route({
      effectiveConfiguration: vi.fn(async () => ({ model: "test/model" })),
      generateText,
    });
    const response = await app.request(await signedRequest(), undefined, env);

    expect(response.status).toBe(503);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("preserves a requested JSON schema as structured model output", async () => {
    const generateText = vi.fn(async () => ({
      text: '{"answer":"Hello."}',
      usage: { inputTokens: 8, outputTokens: 2 },
    }));
    const { app } = route({ generateText });
    const response = await app.request(
      await signedRequest({
        ...input,
        schema: {
          type: "object",
          properties: { answer: { type: "string" } },
          required: ["answer"],
          additionalProperties: false,
        },
      }),
      undefined,
      env,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: {
        content: '{"answer":"Hello."}',
        inputTokens: 8,
        outputTokens: 2,
      },
    });
    expect((generateText as any).mock.calls[0][0].output).toBeDefined();
  });

  it("returns model tool calls without executing the workflow's tools on the host", async () => {
    const generateText = vi.fn(async () => ({
      text: "",
      toolCalls: [{ toolCallId: "call_2", toolName: "lookup", input: { name: "Ada" } }],
      usage: { inputTokens: 8, outputTokens: 2 },
    }));
    const { app } = route({ generateText });
    const response = await app.request(
      await signedRequest({
        ...input,
        messages: [
          ...input.messages,
          { role: "assistant", content: "", toolCalls: [{ id: "call_1", name: "lookup", arguments: {} }] },
          { role: "tool", content: "No result", toolCallId: "call_1", toolName: "lookup" },
        ],
        tools: [{ name: "lookup", description: "Find a record", parameters: { type: "object" } }],
      }),
      undefined,
      env,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: {
        content: "",
        inputTokens: 8,
        outputTokens: 2,
        toolCalls: [{ id: "call_2", name: "lookup", arguments: { name: "Ada" } }],
      },
    });
    const invocation = generateText.mock.calls[0]?.[0];
    expect(invocation.tools.lookup.execute).toBeUndefined();
    expect(invocation.messages.at(-1)).toEqual({
      role: "tool",
      content: [{ type: "tool-result", toolCallId: "call_1", toolName: "lookup", output: { type: "text", value: "No result" } }],
    });
  });

  it("rejects malformed tool declarations rather than forwarding them", async () => {
    const { app, generateText } = route();
    const response = await app.request(
      await signedRequest({ ...input, tools: [{ name: "arbitrary" }] }),
      undefined,
      env,
    );

    expect(response.status).toBe(400);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("uses the configured OpenRouter HTTP transport for a Flows agent tool call", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      expect(request.url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(request.headers.get("authorization")).toBe("Bearer workspace-key");
      expect(await request.json()).toMatchObject({
        model: "test/model",
        tools: [{ type: "function", function: { name: "lookup" } }],
      });
      return Response.json({
        id: "test-completion",
        model: "test/model",
        choices: [{
          index: 0,
          finish_reason: "tool_calls",
          message: {
            role: "assistant",
            content: null,
            tool_calls: [{
              id: "call_openrouter",
              type: "function",
              function: { name: "lookup", arguments: '{"id":7}' },
            }],
          },
        }],
        usage: { prompt_tokens: 8, completion_tokens: 3, total_tokens: 11 },
      });
    });
    vi.stubGlobal("fetch", fetcher);
    try {
      const { app } = route({ useRealModelTransport: true });
      const response = await app.request(await signedRequest({
        ...input,
        tools: [{ name: "lookup", description: "Look up an item.", parameters: { type: "object" } }],
      }), undefined, env);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ data: {
        toolCalls: [{ id: "call_openrouter", name: "lookup", arguments: { id: 7 } }],
      } });
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reserves output tokens for short structured DeepSeek responses", async () => {
    const model = "deepseek/deepseek-v4-flash";
    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      calls.push(await request.json() as Record<string, unknown>);
      return Response.json({
        id: "brief",
        model,
        choices: [{
          index: 0,
          finish_reason: "stop",
          message: { role: "assistant", content: '{"answer":"Ready"}' },
        }],
        usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
      });
    }));
    try {
      const { app } = route({
        useRealModelTransport: true,
        effectiveConfiguration: async () => ({ apiKey: "workspace-key", model }),
      });
      const schema = {
        type: "object",
        properties: { answer: { type: "string" } },
        required: ["answer"],
        additionalProperties: false,
      };
      for (const call of [
        { maxTokens: 2_048, schema },
        { maxTokens: 16_384, schema },
        { maxTokens: 2_048 },
      ]) {
        const result = await app.request(await signedRequest({ ...input, ...call }), undefined, env);
        expect(result.status).toBe(200);
      }
      expect(calls[0]).toMatchObject({ model, reasoning: { effort: "none" } });
      expect(calls[1]).not.toHaveProperty("reasoning");
      expect(calls[2]).not.toHaveProperty("reasoning");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
