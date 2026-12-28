import type { AgentRun } from "./agent-run";
import type { MessageKey } from "../i18n";
import { unpack, type ChatModel, type Directory, type Choice } from "./catalog";
import {
  buildRequest,
  maxMessages,
  messageIndex,
  type Answer,
  type Thread,
} from "./conversation";

export type Delivery = {
  model: ChatModel;
  input: ReturnType<typeof buildRequest>;
  choice: Choice;
};

export type Plan = {
  agent?: AgentRun;
  deliveries: Delivery[];
  sharing: boolean;
  training: boolean;
};

// Check all destinations before starting either side of a comparison. If
// selected options no longer apply, let the user adjust them before sending.
export function planDelivery(
  thread: Thread,
  prompt: string,
  compare: ChatModel | undefined,
  dir: Directory,
  editedPrompt?: string,
  agent?: AgentRun,
): Plan | MessageKey {
  const models =
    compare && compare !== thread.settings.model
      ? [thread.settings.model, compare]
      : [thread.settings.model];
  if (thread.messages.length + models.length > maxMessages)
    return "chatContextFull";
  const deliveries: Delivery[] = [];
  const index = messageIndex(thread);
  const turns = index
    .pathTo(prompt)
    .filter(
      (message): message is Answer =>
        message.role === "assistant" && !!message.text.trim(),
    );
  const previous = turns.at(-1);
  const priorAnswers = index.children.get(editedPrompt ?? prompt) ?? [];
  let sharing = new Set(models.map((model) => unpack(model).provider)).size > 1;
  for (const model of models) {
    const choice = dir.choices.get(model);
    if (!choice?.provider.connected) return "chatModelMissing";
    if (choice.provider.kind === "chatgpt" && choice.provider.issue)
      return choice.provider.issue === "CHAT_PLAN_LIMIT"
        ? "chatPlanLimit"
        : choice.provider.issue === "CHAT_PLAN_INELIGIBLE"
          ? "chatPlanIneligible"
          : choice.provider.issue === "CHAT_PLAN_REAUTH"
            ? "chatPlanReauth"
            : "chatPlanUnavailable";
    if (agent?.tools.length && choice.tools === false)
      return "chatToolsUnsupported";
    const s = thread.settings;
    if (
      (s.effort && !choice.efforts.includes(s.effort)) ||
      (s.topP !== undefined && !choice.topP) ||
      (s.temperature !== undefined &&
        (!choice.temperature ||
          (choice.provider.kind === "anthropic" && s.temperature > 1))) ||
      (s.stop?.length && !choice.stop) ||
      (s.maxTokens &&
        (choice.provider.kind === "chatgpt" ||
          (choice.output && s.maxTokens > choice.output)))
    )
      return "chatAdjustParameters";
    let input: ReturnType<typeof buildRequest>;
    try {
      input = buildRequest(thread, prompt, model, agent?.instructions);
    } catch {
      return "chatTooLarge";
    }
    if (
      !choice.images &&
      input.request.messages.some(
        (m) =>
          Array.isArray(m.content) &&
          m.content.some((c) => c.type === "image_url"),
      )
    )
      return "chatImageIncompatible";
    // A previous answer from this provider covers only the context it actually
    // received. A longer context, an edit, or a retry may cross a new boundary.
    const provider = choice.provider.id;
    const known =
      previous && unpack(previous.model).provider === provider
        ? 1 + (previous.sentTurns ?? 0)
        : 0;
    const expanded =
      input.included > known &&
      turns
        .slice(turns.length - input.included, turns.length - known)
        .some((turn) => unpack(turn.model).provider !== provider);
    const redirected =
      priorAnswers.length > 0 &&
      !priorAnswers.some(
        (answer) =>
          answer.role === "assistant" &&
          unpack(answer.model).provider === provider,
      );
    if (expanded || redirected) sharing = true;
    deliveries.push({ model, choice, input });
  }
  return {
    deliveries,
    ...(agent && { agent }),
    sharing,
    training: deliveries.some((d) => d.choice.training),
  };
}
