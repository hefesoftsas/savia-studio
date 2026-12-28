// Pi owns the model/tool loop. The only transport is the existing native chat
// command, so Pi cannot choose a different account, provider, or API key.
import { runAgentLoop, type AgentTool } from "@earendil-works/pi-agent-core";
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type Model,
} from "@earendil-works/pi-ai";
import { arr, obj, str } from "@earendil-works/pi-schema";
import { z } from "zod";
import { agentToolNames, type AgentToolName } from "./agent-library";
import { newTrace, type AgentRun, type AgentTrace } from "./agent-run";
import { runLocalTool } from "./agent-tools";
import { usageSchema, type buildRequest } from "./conversation";
import { unpack, type Choice } from "./catalog";

const tools = {
  calculator: obj({ expression: str() }),
  clock: obj({}),
  search_text: obj({ query: str() }),
  plan: obj({ items: arr(str()) }),
  read_skill: obj({ name: str() }),
} satisfies Record<AgentToolName, object>;

const output = z.discriminatedUnion("finishReason", [
  z.object({
    finishReason: z.literal("toolCalls"),
    text: z.literal(""),
    usage: usageSchema.optional(),
    calls: z
      .array(
        z.strictObject({
          id: z.string().regex(/^[a-zA-Z0-9_.:-]{1,200}$/),
          name: z.enum(agentToolNames),
          arguments: z.record(
            z.string(),
            z.union([z.string(), z.array(z.string())]),
          ),
        }),
      )
      .min(1)
      .max(4),
  }),
  z.object({
    text: z
      .string()
      .min(1)
      .max(2 * 1024 * 1024),
    finishReason: z.enum(["stop", "length"]),
    usage: usageSchema.optional(),
  }),
]);

export type ToolResult = { id: string; text: string; isError: boolean };
const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export async function runPi(
  agent: AgentRun,
  choice: Choice,
  request: ReturnType<typeof buildRequest>["request"],
  signal: AbortSignal,
  generate: (results: ToolResult[]) => Promise<unknown>,
  progress: (trace: AgentTrace) => void,
) {
  let trace = newTrace(agent);
  const report = (patch: Partial<AgentTrace>) => {
    trace = { ...trace, ...patch };
    progress(trace);
  };
  const check = () => {
    if (signal.aborted) throw new Error("CHAT_CANCELLED");
  };
  const local: AgentTool[] = agent.tools.map((name) => ({
    name,
    label: name,
    description: name,
    parameters: tools[name],
    execute: async (_id, params) => {
      check();
      const previous = trace.tools;
      const entry = { name, summary: "", at: Date.now() };
      report({ tools: [...previous, { ...entry, state: "working" }] });
      try {
        const result = runLocalTool(
          agent,
          request,
          name,
          params as Record<string, unknown>,
        );
        report({
          tools: [
            ...previous,
            {
              ...entry,
              state: "done",
              summary: result.summary,
              plan: result.plan,
            },
          ],
        });
        return { content: [{ type: "text", text: result.text }], details: {} };
      } catch {
        report({ tools: [...previous, { ...entry, state: "error" }] });
        // Do not echo arguments, local exceptions, or unrelated skill names.
        return {
          content: [
            {
              type: "text",
              text: "Tool could not process this input. Check the arguments or continue without it.",
            },
          ],
          details: {},
          isError: true,
        };
      }
    },
  }));
  const { id, provider } = unpack(choice.model);
  const model: Model<"savia-native"> = {
    id,
    provider,
    name: choice.name,
    api: "savia-native",
    baseUrl: "",
    reasoning: !!choice.efforts.length,
    input: choice.images ? ["text", "image"] : ["text"],
    contextWindow: choice.context ?? 0,
    maxTokens: choice.output ?? 0,
    cost: zero,
  };
  let totalIn = 0,
    totalOut = 0,
    known = true;
  let final:
    | {
        text: string;
        finishReason: "stop" | "length";
        usage?: z.infer<typeof usageSchema>;
      }
    | undefined;
  const prompt = request.messages.at(-1)?.content;
  const text =
    typeof prompt === "string"
      ? prompt
      : (prompt ?? [])
          .flatMap((p) => (p.type === "text" ? [p.text] : []))
          .join("\n");
  check();
  await runAgentLoop(
    [{ role: "user", content: text, timestamp: Date.now() }],
    { messages: [], tools: local },
    {
      model,
      toolExecution: "sequential",
      convertToLlm: (messages) => messages,
    },
    () => {},
    signal,
    async (_model, context) => {
      check();
      if (trace.turns >= 6) throw new Error("CHAT_AGENT_LIMIT");
      const results: ToolResult[] = [];
      for (let index = context.messages.length - 1; index >= 0; index--) {
        const m = context.messages[index];
        if (m.role === "assistant") break;
        if (m.role === "toolResult")
          results.unshift({
            id: m.toolCallId,
            text: m.content
              .flatMap((part) => (part.type === "text" ? [part.text] : []))
              .join("\n"),
            isError: m.isError,
          });
      }
      if (trace.turns > 0 !== results.length > 0)
        throw new Error("CHAT_AGENT_INVALID_RESPONSE");
      report({ turns: trace.turns + 1 });
      const data = output.safeParse(await generate(results));
      check();
      if (!data.success) throw new Error("CHAT_AGENT_INVALID_RESPONSE");
      const response = data.data;
      const input = response.usage?.promptTokens ?? 0,
        out = response.usage?.completionTokens ?? 0;
      totalIn += input;
      totalOut += out;
      known =
        known &&
        !!response.usage &&
        Number.isSafeInteger(totalIn) &&
        Number.isSafeInteger(totalOut);
      const content: AssistantMessage["content"] = [];
      if (response.finishReason === "toolCalls") {
        if (trace.turns >= 6) throw new Error("CHAT_AGENT_LIMIT");
        if (
          response.calls.some((call) => !agent.tools.includes(call.name)) ||
          new Set(response.calls.map((c) => c.id)).size !==
            response.calls.length
        )
          throw new Error("CHAT_AGENT_INVALID_RESPONSE");
        for (const call of response.calls)
          content.push({ type: "toolCall", ...call });
      } else {
        if (!response.text.trim())
          throw new Error("CHAT_AGENT_INVALID_RESPONSE");
        final = {
          text: response.text,
          finishReason: response.finishReason,
          usage: known
            ? { promptTokens: totalIn, completionTokens: totalOut }
            : undefined,
        };
        content.push({ type: "text", text: response.text });
      }
      const reason =
        response.finishReason === "toolCalls"
          ? "toolUse"
          : response.finishReason;
      const stream = createAssistantMessageEventStream();
      stream.push({
        type: "done",
        reason,
        message: {
          role: "assistant",
          api: model.api,
          model: id,
          provider,
          timestamp: Date.now(),
          content,
          stopReason: reason,
          usage: {
            ...zero,
            input,
            output: out,
            totalTokens: input + out,
            cost: { ...zero, total: 0 },
          },
        },
      });
      return stream;
    },
  );
  check();
  if (!final) throw new Error("CHAT_AGENT_INVALID_RESPONSE");
  return final;
}
