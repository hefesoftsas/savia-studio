import {
  generateText,
  jsonSchema,
  Output,
  stepCountIs,
  streamText,
  tool,
} from "ai";
import { expect, it, vi } from "vitest";
import { z } from "@hono/zod-openapi";
import {
  companionVisionRequestSchema,
  createCompanionRunnerModel,
} from "../src/companion-runner/model";

const modelId = "muse-ember-1.1";

it("preserves an allowlisted Runner model in response metadata", async () => {
  const run = vi.fn().mockResolvedValue({
    ...completion({ content: "Selected model." }),
    model: "gpt-5.6-luna",
  });
  const result = await generateText({
    model: createCompanionRunnerModel(run),
    prompt: "Hello",
  });
  expect(result.response.modelId).toBe("gpt-5.6-luna");
  expect(run.mock.calls[0][0].model).toBe(modelId);
  run.mockResolvedValue({
    ...completion({ content: "Hello" }),
    model: "unknown-model",
  });
  await expect(
    generateText({
      model: createCompanionRunnerModel(run),
      prompt: "Hello",
      maxRetries: 0,
    }),
  ).rejects.toThrow();
});

function completion(message: Record<string, unknown>, finishReason = "stop") {
  return {
    id: "runner-completion",
    model: modelId,
    choices: [
      {
        index: 0,
        message: { role: "assistant", ...message },
        finish_reason: finishReason,
      },
    ],
    usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
  };
}

it("encodes a Savia image as a user-scoped inline vision job", async () => {
  const url = "data:image/png;base64,iVBORw0KGgo=";
  const run = vi.fn().mockResolvedValue(completion({ content: "Green." }));
  const result = await generateText({
    model: createCompanionRunnerModel(run),
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Name the color." },
          { type: "image", image: new URL(url) },
        ],
      },
    ],
  });
  expect(result.text).toBe("Green.");
  const request = companionVisionRequestSchema.parse(run.mock.calls[0][0]);
  expect(request.messages[0]).toMatchObject({
    role: "user",
    content: [
      { type: "text", text: "Name the color." },
      { type: "image_url", image_url: { url } },
    ],
  });
  expect(
    companionVisionRequestSchema.safeParse({
      ...request,
      messages: [{ ...request.messages[0], role: "assistant" }],
    }).success,
  ).toBe(false);
});

it("uses the Companion model and executes registered tools on the Savia server", async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce(
      completion(
        {
          content: null,
          tool_calls: [
            {
              id: "tool-1",
              type: "function",
              function: { name: "lookup", arguments: '{"id":"example"}' },
            },
          ],
        },
        "tool_calls",
      ),
    )
    .mockResolvedValueOnce(completion({ content: "The record exists." }));
  const execute = vi.fn().mockResolvedValue({ exists: true });
  const result = await generateText({
    model: createCompanionRunnerModel(run),
    prompt: "Look up the sample record.",
    tools: {
      lookup: tool({ inputSchema: z.object({ id: z.string() }), execute }),
    },
    stopWhen: stepCountIs(2),
  });

  expect(result.text).toBe("The record exists.");
  expect(execute).toHaveBeenCalledWith({ id: "example" }, expect.anything());
  expect(run.mock.calls[0]?.[0]).toMatchObject({
    model: modelId,
    stream: false,
  });
  expect(run.mock.calls[1]?.[0].messages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ role: "tool", tool_call_id: "tool-1" }),
    ]),
  );
});

it("delivers Runner text through the normal Savia streaming interface", async () => {
  const run = vi
    .fn()
    .mockResolvedValue(completion({ content: "Hello, Savia." }));
  const result = streamText({
    model: createCompanionRunnerModel(run),
    prompt: "Say hello.",
  });
  const chunks: string[] = [];
  for await (const text of result.textStream) chunks.push(text);
  expect(chunks.join("")).toBe("Hello, Savia.");
  expect(run).toHaveBeenCalledTimes(1);
});

it("preserves branch-specific optional fields in a Flows output schema", async () => {
  const schema = {
    type: "object" as const,
    properties: { title: { type: "string" }, destination: { type: "string" } },
    required: ["title"],
  };
  const run = vi
    .fn()
    .mockResolvedValue(completion({ content: '{"title":"Manual flow"}' }));
  const result = await generateText({
    model: createCompanionRunnerModel(run, {
      structuredOutputs: { strict: false },
      reasoningEffort: "low",
    }),
    prompt: "Draft a manual flow.",
    output: Output.object({ schema: jsonSchema(schema) }),
  });

  expect(result.output).toEqual({ title: "Manual flow" });
  expect(run.mock.calls[0]?.[0].reasoning_effort).toBe("low");
  expect(run.mock.calls[0]?.[0].response_format).toMatchObject({
    type: "json_schema",
    json_schema: { schema, strict: false },
  });
});

it("keeps labor research separate from model output and rejects foreign URLs", async () => {
  const received = vi.fn();
  const laborEvidence = { statute: null, court: [] };
  const result = { ...completion({ content: "Respuesta" }), laborEvidence };
  const run = vi.fn().mockResolvedValue(result);
  const model = createCompanionRunnerModel(run, {
    labor: { topic: "despido", received },
  });
  expect((await generateText({ model, prompt: "caso" })).text).toBe(
    "Respuesta",
  );
  expect(run.mock.calls[0][0].laborTopic).toBe("despido");
  expect(received).toHaveBeenCalledWith(laborEvidence);
  run.mockResolvedValue({
    ...result,
    laborEvidence: {
      statute: { title: "Ley", excerpt: "texto", url: "https://example.org/" },
      court: [],
    },
  });
  await expect(
    generateText({ model, prompt: "caso", maxRetries: 0 }),
  ).rejects.toThrow();
  expect(received).toHaveBeenCalledTimes(1);
});
