import { Channel } from "@tauri-apps/api/core";
import { z } from "zod";
import { native } from "../client";
import { unpack, type Choice } from "./catalog";
import { newTrace, type AgentRun, type AgentTrace } from "./agent-run";
import type { ToolResult } from "./pi-runtime";
import {
  type buildRequest,
  usageSchema,
  type Answer,
  type ChatIssue,
  type ChatModel,
} from "./conversation";

const completion = z.object({
  text: z
    .string()
    .max(2 * 1024 * 1024)
    .refine((text) => !!text.trim()),
  finishReason: z.enum(["stop", "length"]),
  usage: usageSchema.optional(),
});

export function chatIssue(error: unknown): ChatIssue {
  switch (error instanceof Error ? error.message : error) {
    case "CHAT_AGENT_LIMIT":
      return "agentLimit";
    case "CHAT_AGENT_INVALID":
      return "agentInvalid";
    case "CHAT_AGENT_UNSUPPORTED":
    case "CHAT_AGENT_INVALID_RESPONSE":
      return "agentTools";
    case "CHAT_PLAN_LIMIT":
      return "planLimit";
    case "CHAT_PLAN_REAUTH":
    case "CHAT_PLAN_SCOPE":
    case "CHAT_PLAN_INVALID":
      return "planReauth";
    case "CHAT_PLAN_INELIGIBLE":
      return "planIneligible";
    case "CHAT_PLAN_INCOMPLETE":
      return "planIncomplete";
    case "CHAT_PLAN_FORMAT":
      return "planFormat";
    case "CHAT_PLAN_EVENT":
      return "planEvent";
    case "CHAT_PLAN_UNAVAILABLE":
      return "planUnavailable";
    case "CHAT_PLAN_STORAGE":
      return "planStorage";
    case "CHAT_PROVIDER_MISSING":
    case "CHAT_PROVIDER_CHANGED":
    case "CHAT_MODEL_UNAVAILABLE":
      return "model";
    case "CHAT_TRAINING_CONFIRMATION":
      return "training";
    case "CHAT_IMAGE_UNSUPPORTED":
      return "image";
    case "RUNNER_AI_NOT_CONFIGURED":
      return "notConfigured";
    case "CHAT_ACCESS_DENIED":
      return "access";
    case "CHAT_RATE_LIMITED":
      return "rate";
    case "CHAT_OPTIONS_REJECTED":
      return "options";
    case "RUNNER_AI_REQUEST_TOO_LARGE":
      return "tooLarge";
    case "RUNNER_AI_INVALID_REQUEST":
    case "RUNNER_AI_UNSUPPORTED_REQUEST_FIELD":
    case "RUNNER_AI_UNSUPPORTED_MODALITY":
      return "invalid";
    default:
      return "unavailable";
  }
}

export type LiveAnswer = {
  id: string;
  parent: string;
  model: ChatModel;
  text: string;
  result?: Answer;
  run?: AgentTrace;
};

export function startAnswer(
  sessionId: string,
  promptId: string,
  model: ChatModel,
  { request, omitted, included }: ReturnType<typeof buildRequest>,
  notify: (reply: LiveAnswer) => void,
  trainingConfirmed = false,
  agent?: AgentRun,
  choice?: Choice,
) {
  const id = crypto.randomUUID();
  const base = { id, model, parent: promptId, sentTurns: included };
  let run = agent ? newTrace(agent) : undefined;
  const controller = new AbortController();
  let current: string | undefined;
  const usingTools = !!agent?.tools.length;
  let text = "";
  let done = false;
  let timer: number | undefined;
  const result = (async (): Promise<Answer> => {
    try {
      // Batch the public text for rendering. The resolved native response is
      // authoritative even when the last IPC chunk is still in the queue.
      const generate = async (results: ToolResult[]) => {
        if (controller.signal.aborted) throw new Error("CHAT_CANCELLED");
        // A tool preamble belongs to the preceding turn. It must not be
        // concatenated with the final answer or shown as a partial reply.
        if (results.length && text) {
          text = "";
          notify({ ...base, text, run });
        }
        const requestId = results.length ? crypto.randomUUID() : id;
        current = requestId;
        const onDelta = new Channel<string>((part) => {
          if (done || current !== requestId || typeof part !== "string") return;
          text += part;
          timer ??= window.setTimeout(() => {
            timer = undefined;
            if (!done) notify({ ...base, text, run });
          }, 40);
        });
        try {
          return await native<unknown>("chat_generate", {
            sessionId,
            requestId,
            ...(usingTools && {
              agent: { runId: id, tools: agent!.tools, results },
            }),
            model: unpack(model).id,
            provider: unpack(model).provider,
            trainingConfirmed,
            request,
            onDelta,
          });
        } finally {
          current = undefined;
        }
      };
      if (usingTools && (!choice || choice.model !== model))
        throw new Error("CHAT_AGENT_INVALID");
      const data = completion.parse(
        usingTools
          ? await (
              await import("./pi-runtime")
            ).runPi(
              agent!,
              choice!,
              request,
              controller.signal,
              generate,
              (next) => {
                run = next;
                if (!done) notify({ ...base, text, run });
              },
            )
          : await generate([]),
      );
      if (run && !usingTools) run = { ...run, turns: 1 };
      return {
        ...base,
        run,
        role: "assistant",
        text: data.text,
        finish: data.finishReason,
        usage: data.usage,
      };
    } catch (error) {
      return controller.signal.aborted ||
        error === "CHAT_CANCELLED" ||
        (error instanceof Error && error.message === "CHAT_CANCELLED")
        ? { ...base, run, role: "assistant", text, finish: "cancelled" }
        : {
            ...base,
            run,
            role: "assistant",
            text,
            finish: "failed",
            issue:
              usingTools && chatIssue(error) === "options"
                ? "agentTools"
                : chatIssue(error),
          };
    } finally {
      done = true;
      window.clearTimeout(timer);
      if (usingTools)
        await native("chat_agent_end", { runId: id }).catch(() => {});
    }
  })();
  return {
    id,
    omitted,
    result,
    initial: { ...base, text, run } as LiveAnswer,
    cancel: async () => {
      if (done) return;
      if (usingTools) controller.abort();
      const requestId = current;
      if (!requestId) {
        controller.abort();
        return;
      }
      const cancelled = await native<boolean>("chat_cancel", { requestId });
      if (!cancelled && !done && requestId === current)
        throw new Error("CHAT_CANCEL_FAILED");
      if (cancelled || usingTools) controller.abort();
    },
  };
}
