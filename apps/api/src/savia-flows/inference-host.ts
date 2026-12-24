import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import {
  saviaInferenceRequestSchema,
  saviaInferenceResponseSchema,
  type SaviaInferenceRequest,
} from "@savia/studio-shared/savia-flows-inference";
import { generateText, jsonSchema, Output, stepCountIs, tool } from "ai";
import type { LanguageModel, ModelMessage } from "ai";
import { bodyLimit } from "hono/body-limit";
import { jwtVerify } from "jose";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AssistantConfigurationRepository } from "../assistant/configuration";
import { findPrincipal, loadActor } from "../auth/identity-repository";
import type { AppActor } from "../auth/types";
import {
  companionInferenceAvailable,
  companionInferenceModel,
} from "../companion-runner/inference";
import { canManageSaviaFlows } from "../routes/savia-flows";

const path = "/api/public/savia-flows/inference";
const tenantPattern = /^tenant:(0|[1-9]\d*)$/;
// Flows schemas contain fields that only apply to some branches. Preserve
// those optional fields and let the generator validate the returned draft.
const structuredOutputs = { strict: false };
const inferenceBodyLimitBytes = 256 * 1024;
const inferenceSchemaLimitBytes = 48 * 1024;

function modelMessage(
  message: SaviaInferenceRequest["messages"][number],
): ModelMessage {
  if (message.role === "tool") {
    return {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: message.toolCallId,
          toolName: message.toolName,
          output: { type: "text", value: message.content },
        },
      ],
    };
  }
  if (message.role === "assistant" && message.toolCalls) {
    return {
      role: "assistant",
      content: [
        ...(message.content
          ? [{ type: "text" as const, text: message.content }]
          : []),
        ...message.toolCalls.map((call) => ({
          type: "tool-call" as const,
          toolCallId: call.id,
          toolName: call.name,
          input: call.arguments,
        })),
      ],
    };
  }
  return { role: message.role, content: message.content };
}

type GenerateText = typeof generateText;
type InferenceConfiguration = Pick<
  AssistantConfigurationRepository,
  | "effectiveConfigurationForTenant"
  | "effectiveConfigurationForPlatformTenant"
  | "effectiveGlobalConfiguration"
>;

export type SaviaFlowsInferenceHostOptions = {
  db: D1Database;
  secret?: string;
  configuration?: InferenceConfiguration;
  generateText?: GenerateText;
  companionAvailable?: (principalId: string) => Promise<boolean>;
  resolveCompanionModel?: (
    principalId: string,
  ) => Promise<LanguageModel | undefined>;
};

function errorResponse(code: string, message: string, status: number) {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
}

async function bodyDigest(value: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(hash)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function authorizeTenant(
  db: D1Database,
  principalId: string,
  tenant: string,
): Promise<{ actor: AppActor; tenantId: number } | undefined> {
  const tenantId = Number(tenant.slice("tenant:".length));
  if (!Number.isSafeInteger(tenantId)) return undefined;
  const principal = await findPrincipal(db, principalId);
  if (!principal?.isActive) return undefined;
  const [scope, actor] = await Promise.all([
    db
      .prepare("SELECT id,kind FROM tenants WHERE id=? AND is_active=1")
      .bind(tenantId)
      .first<{ id: number; kind: string }>(),
    loadActor(db, principal),
  ]);
  if (
    !scope ||
    !(
      scope.kind === "commercial" ||
      (scope.kind === "platform" && tenantId === 0)
    )
  )
    return undefined;
  if (
    !canManageSaviaFlows(actor, tenant) ||
    (tenantId === 0 && !actor.globalRoles.includes("platform_admin"))
  )
    return undefined;
  return { actor, tenantId };
}

export function registerSaviaFlowsInferenceHostRoutes(
  app: OpenAPIHono,
  options: SaviaFlowsInferenceHostOptions,
) {
  app.use(path, bodyLimit({ maxSize: inferenceBodyLimitBytes }));
  app.post(path, async (c) => {
    const secret = options.secret?.trim();
    if (!secret || new TextEncoder().encode(secret).byteLength < 32)
      return errorResponse(
        "INFERENCE_HOST_UNAVAILABLE",
        "Savia Flows inference is unavailable.",
        503,
      );

    const authorization = c.req.header("authorization") ?? "";
    const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(authorization);
    if (!match)
      return errorResponse(
        "UNAUTHORIZED",
        "Savia Flows authority is required.",
        401,
      );

    const raw = await c.req.text();
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(raw);
    } catch {
      return errorResponse(
        "INVALID_CALL",
        "The request is not valid JSON.",
        400,
      );
    }
    const parsed = saviaInferenceRequestSchema.safeParse(parsedBody);
    if (
      !parsed.success ||
      (parsed.data.schema !== undefined &&
        new TextEncoder().encode(JSON.stringify(parsed.data.schema))
          .byteLength > inferenceSchemaLimitBytes)
    )
      return errorResponse(
        "INVALID_CALL",
        "The inference request is not allowed.",
        400,
      );

    let claims;
    try {
      claims = await jwtVerify(match[1]!, new TextEncoder().encode(secret), {
        issuer: "savia-flows",
        audience: "savia-flows-inference-host",
        algorithms: ["HS256"],
        maxTokenAge: "10s",
      });
    } catch {
      return errorResponse(
        "UNAUTHORIZED",
        "Savia Flows authority is invalid or expired.",
        401,
      );
    }
    const payload = claims.payload;
    if (
      typeof payload.sub !== "string" ||
      payload.sub.length < 1 ||
      payload.sub.length > 200 ||
      payload.sub === "api" ||
      payload.sub === "anonymous" ||
      typeof payload.tenant !== "string" ||
      !tenantPattern.test(payload.tenant) ||
      !Number.isSafeInteger(Number(payload.tenant.slice("tenant:".length))) ||
      !Number.isInteger(payload.iat) ||
      !Number.isInteger(payload.exp) ||
      payload.exp! <= payload.iat! ||
      payload.exp! - payload.iat! > 10 ||
      payload.bodyDigest !== (await bodyDigest(raw))
    )
      return errorResponse(
        "UNAUTHORIZED",
        "Savia Flows authority does not match this call.",
        401,
      );

    const authorized = await authorizeTenant(
      options.db,
      payload.sub,
      payload.tenant,
    ).catch(() => undefined);
    if (!authorized)
      return errorResponse(
        "FORBIDDEN",
        "Current tenant access is required.",
        403,
      );

    const request = parsed.data;
    const deadline = AbortSignal.timeout(55_000);
    const signal = AbortSignal.any([c.req.raw.signal, deadline]);
    try {
      let model: LanguageModel;
      if (request.provider === "companion-runner") {
        const available = await (
          options.companionAvailable ??
          ((principalId: string) =>
            companionInferenceAvailable(options.db, principalId))
        )(authorized.actor.principal.id);
        if (!available)
          return errorResponse(
            "COMPANION_UNAVAILABLE",
            "The selected Companion Runner is unavailable.",
            503,
          );
        const runnerModel = await (
          options.resolveCompanionModel ??
          (async (principalId: string) =>
            companionInferenceModel(options.db, principalId, {
              structuredOutputs,
              reasoningEffort: "low",
            }))
        )(authorized.actor.principal.id);
        if (!runnerModel)
          return errorResponse(
            "COMPANION_UNAVAILABLE",
            "The selected Companion Runner is unavailable.",
            503,
          );
        model = runnerModel;
      } else {
        const configuration = options.configuration;
        if (!configuration)
          return errorResponse(
            "INFERENCE_NOT_CONFIGURED",
            "OpenRouter is not configured for this workspace.",
            503,
          );
        let effective;
        try {
          effective =
            authorized.tenantId === 0
              ? await configuration.effectiveGlobalConfiguration()
              : authorized.actor.globalRoles.includes("platform_admin") &&
                  !authorized.actor.memberships.some(
                    (membership) =>
                      membership.isActive &&
                      (membership.tenantId ?? membership.agencyId) ===
                        authorized.tenantId,
                  )
                ? await configuration.effectiveConfigurationForPlatformTenant(
                    authorized.tenantId,
                  )
                : await configuration.effectiveConfigurationForTenant(
                    authorized.actor.principal.id,
                    authorized.tenantId,
                  );
        } catch {
          return errorResponse(
            "INFERENCE_NOT_CONFIGURED",
            "OpenRouter is not configured for this workspace.",
            503,
          );
        }
        if (!effective.apiKey)
          return errorResponse(
            "INFERENCE_NOT_CONFIGURED",
            "OpenRouter is not configured for this workspace.",
            503,
          );
        // DeepSeek can spend the entire short brief budget on reasoning and
        // leave no JSON. Keep synthesis and tool calls on the model defaults.
        const shortDeepSeekBrief =
          effective.model === "deepseek/deepseek-v4-flash" &&
          request.schema !== undefined &&
          request.maxTokens <= 2_048;
        model = createOpenRouter({ apiKey: effective.apiKey }).chat(
          effective.model,
          {
            structuredOutputs,
            ...(shortDeepSeekBrief && { reasoning: { effort: "none" } }),
          },
        );
      }

      const generate = options.generateText ?? generateText;
      const result = await generate({
        model,
        system: request.system,
        messages: request.messages.map(modelMessage),
        ...(request.tools?.length
          ? {
              tools: Object.fromEntries(
                request.tools.map(({ name, description, parameters }) => [
                  name,
                  tool({ description, inputSchema: jsonSchema(parameters) }),
                ]),
              ),
              stopWhen: stepCountIs(1),
            }
          : {}),
        maxOutputTokens: request.maxTokens,
        ...(request.schema && {
          output: Output.object({
            schema: jsonSchema(request.schema),
            name: "savia_flows_result",
          }),
        }),
        abortSignal: signal,
        maxRetries: 0,
      });
      const toolCalls = result.toolCalls?.map((call) => ({
        id: call.toolCallId,
        name: call.toolName,
        arguments: call.input,
      }));
      if (
        toolCalls?.some(
          (call) => !request.tools?.some(({ name }) => name === call.name),
        )
      ) {
        throw new Error("The model selected an undeclared Flows tool");
      }
      const response = saviaInferenceResponseSchema.parse({
        data: {
          content: result.text,
          inputTokens: result.usage.inputTokens ?? 0,
          outputTokens: result.usage.outputTokens ?? 0,
          ...(toolCalls?.length ? { toolCalls } : {}),
        },
      });
      return c.json(response, 200, { "Cache-Control": "private, no-store" });
    } catch {
      if (signal.aborted)
        return errorResponse(
          "INFERENCE_TIMEOUT",
          "The inference request timed out or was cancelled.",
          504,
        );
      return errorResponse(
        "INFERENCE_FAILED",
        "The inference request could not be completed.",
        502,
      );
    }
  });
}
