import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { z } from "@hono/zod-openapi";
import { companionImageBytes, companionVisionMaxImageBytes } from "./vision";

export const companionRunnerModelId = "muse-ember-1.1";
export const companionAgentModelSchema = z.enum([
  companionRunnerModelId,
  "gpt-6-luna",
  "gpt-5.6-luna",
]);
export const companionTranscriptionModelSchema = z.enum([
  companionRunnerModelId,
  "gemini-4-argon",
]);
export type CompanionTranscriptionModel = z.infer<
  typeof companionTranscriptionModelSchema
>;

const requestSchema = z.object({
  messages: z.array(z.record(z.string(), z.unknown())).min(1).max(128),
  max_tokens: z.number().int().positive().optional(),
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  stop: z.union([z.string(), z.array(z.string())]).optional(),
  tools: z.array(z.record(z.string(), z.unknown())).max(128).optional(),
  reasoning_effort: z.literal("low").optional(),
  tool_choice: z
    .union([z.string(), z.record(z.string(), z.unknown())])
    .optional(),
  response_format: z.record(z.string(), z.unknown()).optional(),
});

const laborTopic = z.enum([
  "despido",
  "contrato",
  "salario",
  "acoso",
  "maternidad",
  "jornada",
  "estabilidad",
]);
const source = z.object({
  title: z.string().max(240),
  excerpt: z.string().max(2000),
});
const evidence = z.object({
  statute: source
    .extend({
      url: z
        .string()
        .regex(
          /^https:\/\/www\.funcionpublica\.gov\.co\/eva\/gestornormativo\/norma\.php\?i=\d+$/,
        ),
    })
    .nullable(),
  court: z
    .array(
      source.extend({
        date: z.string().max(40),
        url: z
          .string()
          .max(450)
          .regex(/^https:\/\/cortesuprema\.gov\.co\/[a-zA-Z0-9_/-]+$/),
      }),
    )
    .max(3)
    .nullable(),
});
export type LaborEvidence = z.infer<typeof evidence>;

export const companionInferenceCompletionSchema = z.object({
  model: companionAgentModelSchema.optional(),
  laborEvidence: evidence.optional(),
  id: z.string().optional(),
  created: z.number().optional(),
  choices: z
    .array(
      z.object({
        index: z.number().int().nonnegative(),
        message: z.object({
          role: z.literal("assistant"),
          content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string(),
                type: z.literal("function"),
                function: z.object({ name: z.string(), arguments: z.string() }),
              }),
            )
            .nullish(),
        }),
        finish_reason: z.string(),
      }),
    )
    .min(1)
    .max(1),
  usage: z
    .object({
      prompt_tokens: z.number().nonnegative(),
      completion_tokens: z.number().nonnegative(),
      total_tokens: z.number().nonnegative(),
    })
    .nullish(),
});

export const companionInferenceRequestSchema = requestSchema.extend({
  laborTopic: laborTopic.optional(),
  model: z.literal(companionRunnerModelId),
  stream: z.literal(false),
});

export function companionInferenceImages(
  messages: readonly Record<string, unknown>[],
) {
  return messages.flatMap((message) =>
    Array.isArray(message.content)
      ? message.content
          .filter((part) => part?.type === "image_url")
          .map((part) =>
            message.role === "user"
              ? companionImageBytes(part.image_url?.url)
              : undefined,
          )
      : [],
  );
}

export const companionVisionRequestSchema =
  companionInferenceRequestSchema.refine(
    ({ messages }) => {
      const images = companionInferenceImages(messages);
      return (
        images.length > 0 &&
        images.every((bytes) => bytes !== undefined) &&
        images.reduce<number>((total, bytes) => total + (bytes ?? 0), 0) <=
          companionVisionMaxImageBytes
      );
    },
    {
      message:
        "Expected supported inline user images within the Runner size limit.",
    },
  );

export type CompanionInferenceRequest = z.infer<
  typeof companionInferenceRequestSchema
>;

export type CompanionModelOptions = {
  structuredOutputs?: { strict: boolean };
  reasoningEffort?: "low";
  labor?: {
    topic: z.infer<typeof laborTopic>;
    received: (value: LaborEvidence) => void;
  };
};

export function createCompanionRunnerModel(
  execute: (
    request: CompanionInferenceRequest,
    signal: AbortSignal,
  ) => Promise<unknown>,
  options: CompanionModelOptions = {},
) {
  return createOpenRouter({
    // Reuse its OpenAI-compatible wire codec. The fetch implementation below
    // submits to Companion without contacting this URL or forwarding headers.
    baseURL: "https://companion-runner.invalid/v1",
    apiKey: "companion-runner",
    compatibility: "compatible",
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (
        request.url !==
          "https://companion-runner.invalid/v1/chat/completions" ||
        request.method !== "POST"
      ) {
        throw new Error("Unsupported Companion inference request");
      }
      const body = (await request.json()) as Record<string, unknown>;
      const result = companionInferenceCompletionSchema.parse(
        await execute(
          {
            ...requestSchema.parse(body),
            ...(options.labor && { laborTopic: options.labor.topic }),
            model: companionRunnerModelId,
            stream: false,
            ...(options.reasoningEffort && {
              reasoning_effort: options.reasoningEffort,
            }),
          },
          request.signal,
        ),
      );
      const { laborEvidence, ...completion } = result;
      if (laborEvidence) options.labor?.received(laborEvidence);
      const metadata = {
        id: result.id,
        created: result.created,
        model: result.model ?? companionRunnerModelId,
      };
      if (body.stream !== true)
        return Response.json({ ...completion, ...metadata });

      const [{ index, message, finish_reason }] = result.choices;
      const { tool_calls, ...delta } = message;
      const event = (payload: unknown) =>
        `data: ${JSON.stringify(payload)}\n\n`;
      const toolCalls = tool_calls?.map((call, index) => ({ ...call, index }));
      return new Response(
        event({
          ...metadata,
          choices: [
            {
              index,
              delta: { ...delta, ...(toolCalls && { tool_calls: toolCalls }) },
              finish_reason: null,
            },
          ],
        }) +
          event({
            ...metadata,
            choices: [{ index, delta: {}, finish_reason }],
            usage: result.usage,
          }) +
          "data: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  }).chat(companionRunnerModelId, {
    structuredOutputs: options.structuredOutputs,
  });
}
