import { z } from "zod";

export const saviaInferenceProvider = z.enum(["openrouter", "companion-runner"]);
const toolName = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const toolCallId = z.string().min(1).max(256);
const content = z.string().max(128 * 1024);

const toolCall = z.strictObject({
  id: toolCallId,
  name: toolName,
  arguments: z.record(z.string(), z.unknown()),
});

const message = z.discriminatedUnion("role", [
  z.strictObject({ role: z.literal("user"), content }),
  z.strictObject({
    role: z.literal("assistant"),
    content,
    toolCalls: z.array(toolCall).min(1).max(64).optional(),
  }),
  z.strictObject({
    role: z.literal("tool"),
    content,
    toolCallId,
    toolName,
  }),
]);

export const saviaInferenceRequestSchema = z.strictObject({
  provider: saviaInferenceProvider,
  system: content,
  messages: z.array(message).min(1).max(128),
  tools: z
    .array(
      z.strictObject({
        name: toolName,
        description: z.string().max(8 * 1024),
        parameters: z.record(z.string(), z.unknown()),
      }),
    )
    .max(64)
    .refine((tools) => new Set(tools.map(({ name }) => name)).size === tools.length)
    .optional(),
  schema: z.record(z.string(), z.unknown()).optional(),
  maxTokens: z.number().int().min(1).max(32_768),
});

export const saviaInferenceResponseSchema = z.strictObject({
  data: z.strictObject({
    content: z.string(),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    toolCalls: z.array(toolCall).max(64).optional(),
  }),
});

export type SaviaInferenceProvider = z.infer<typeof saviaInferenceProvider>;
export type SaviaInferenceRequest = z.infer<typeof saviaInferenceRequestSchema>;
export type SaviaInferenceResult = z.infer<typeof saviaInferenceResponseSchema>["data"];
