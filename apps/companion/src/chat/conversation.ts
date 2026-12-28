import { z } from "zod";
import { agentId, skillId, agentLibrarySchema } from "./agent-library";
import { traceSchema } from "./agent-run";
import {
  agentModels,
  defaultModels,
  transcriptionModels,
  type RunnerModels,
} from "../runner-models";

import {
  effortChoices,
  isRunnerChoice,
  modelId,
  modelLabel,
  type ChatModel,
  type Effort,
  type Choice,
} from "./catalog";
export { effortChoices, type ChatModel } from "./catalog";

// Only validate the original fixed choices at restore time. A saved dynamic
// provider may be disconnected or its current capabilities may have changed.
export function supportsEffort(model: ChatModel, effort: Effort) {
  return (
    !isRunnerChoice(model) ||
    (model === "muse-ember-1.1" ? effort !== "none" : effort !== "minimal")
  );
}

const uuid = z.uuid();
export const configuration = z
  .strictObject({
    model: modelId,
    transcription: z.enum(transcriptionModels),
    instructions: z.string().max(8_000),
    agentId: agentId.optional(),
    skillIds: z
      .array(skillId)
      .max(32)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().min(0).max(1).optional(),
    maxTokens: z.int().min(1).max(32_768).optional(),
    contextTurns: z.int().min(0).max(63).optional(),
    effort: z.enum(effortChoices).optional(),
    stop: z
      .array(
        z
          .string()
          .min(1)
          .refine((s) => byteLength(s) <= 256),
      )
      .max(4)
      .optional(),
  })
  .refine((c) => !c.effort || supportsEffort(c.model, c.effort));

export type Configuration = z.infer<typeof configuration>;
export function defaults(models: RunnerModels = defaultModels): Configuration {
  return {
    model: models.agent,
    transcription: models.transcription,
    instructions: "",
  };
}

export function withModel(
  settings: Configuration,
  model: ChatModel,
  choice?: Choice,
): Configuration {
  return {
    ...settings,
    model,
    ...(choice && !choice.temperature && { temperature: undefined }),
    ...(choice && !choice.topP && { topP: undefined }),
    ...(choice && !choice.stop && { stop: undefined }),
    ...(choice?.provider.kind === "chatgpt" && { maxTokens: undefined }),
    effort:
      settings.effort &&
      supportsEffort(model, settings.effort) &&
      (!choice || choice.efforts.includes(settings.effort))
        ? settings.effort
        : undefined,
  };
}

const attachmentSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("text"),
    name: z.string().min(1).max(255),
    content: z.string().min(1).max(100_000),
    source: z.enum([...agentModels, ...transcriptionModels]).optional(),
  }),
  z.strictObject({
    kind: z.literal("image"),
    name: z.string().min(1).max(255),
    content: z
      .string()
      .max(700_000)
      .regex(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/),
  }),
]);

export type Attachment = z.infer<typeof attachmentSchema>;
export const maxFiles = 4;
export const maxInput = 100_000;
export const maxRequestBytes = 1024 * 1024;
export const maxHistoryBytes = 16 * 1024 * 1024;
export const maxPresets = 50;
export const maxTemplates = 100;
export const maxThreads = 500;
export const maxMessages = 4096;
export const usageSchema = z.strictObject({
  promptTokens: z.int().nonnegative(),
  completionTokens: z.int().nonnegative(),
});

const userMessage = z
  .strictObject({
    id: uuid,
    parent: uuid.nullable(),
    role: z.literal("user"),
    text: z.string().max(maxInput),
    attachments: z.array(attachmentSchema).max(maxFiles),
  })
  .refine((m) => m.text.trim() || m.attachments.length);

export const issueTypes = [
  "unavailable",
  "notConfigured",
  "access",
  "rate",
  "options",
  "tooLarge",
  "invalid",
  "context",
  "model",
  "image",
  "training",
  "planLimit",
  "planReauth",
  "planIneligible",
  "planUnavailable",
  "planIncomplete",
  "planFormat",
  "planEvent",
  "planStorage",
  "agentLimit",
  "agentInvalid",
  "agentTools",
] as const;
export type ChatIssue = (typeof issueTypes)[number];

const assistantMessage = z.strictObject({
  id: uuid,
  parent: uuid,
  role: z.literal("assistant"),
  model: modelId,
  text: z.string().max(2 * 1024 * 1024),
  finish: z.enum(["stop", "length", "cancelled", "failed"]),
  // This count lets us tell when increasing context would share older turns
  // with a different provider. Older snapshots can omit it.
  sentTurns: z.int().min(0).max(63).optional(),
  usage: usageSchema.optional(),
  run: traceSchema.optional(),
  rating: z.enum(["up", "down"]).optional(),
  issue: z.enum(issueTypes).optional(),
});

export type Prompt = z.infer<typeof userMessage>;
export type Answer = z.infer<typeof assistantMessage>;
export type Message = Prompt | Answer;

const threadSchema = z
  .strictObject({
    id: uuid,
    title: z.string().max(100),
    updatedAt: z.int().min(0).max(8_640_000_000_000_000),
    pinned: z.boolean(),
    temporary: z.boolean(),
    settings: configuration,
    messages: z
      .array(z.discriminatedUnion("role", [userMessage, assistantMessage]))
      .max(maxMessages),
    head: uuid.nullable(),
  })
  .refine(({ messages, head }) => {
    // Parents precede children. This also rules out cycles in restored histories.
    const roles = new Map<string, Message["role"]>();
    for (const message of messages) {
      if (roles.has(message.id)) return false;
      if (message.parent === null) {
        if (message.role !== "user") return false;
      } else if (
        roles.get(message.parent) !==
        (message.role === "user" ? "assistant" : "user")
      ) {
        return false;
      }
      roles.set(message.id, message.role);
    }
    return head === null ? !messages.length : roles.has(head);
  });

export type Thread = z.infer<typeof threadSchema>;
const presetSchema = z.strictObject({
  id: uuid,
  name: z.string().trim().min(1).max(64),
  settings: configuration,
});
export type Preset = z.infer<typeof presetSchema>;

const templateSchema = z.strictObject({
  id: uuid,
  name: z.string().trim().min(1).max(64),
  text: z.string().trim().min(1).max(12_000),
});
export type Template = z.infer<typeof templateSchema>;

export const historySchema = z
  .strictObject({
    version: z.literal(1),
    threads: z.array(threadSchema).max(maxThreads),
    presets: z.array(presetSchema).max(maxPresets),
    agentLibrary: agentLibrarySchema.optional(),
    templates: z.array(templateSchema).max(maxTemplates).default([]),
    defaultPreset: uuid.nullable(),
  })
  .refine(
    ({ threads, presets, templates, defaultPreset }) =>
      threads.every(
        (thread) => !thread.temporary && thread.messages.length > 0,
      ) &&
      new Set(threads.map((t) => t.id)).size === threads.length &&
      new Set(presets.map((p) => p.id)).size === presets.length &&
      new Set(templates.map((p) => p.id)).size === templates.length &&
      (defaultPreset === null || presets.some((p) => p.id === defaultPreset)),
  );

export type Library = z.infer<typeof historySchema>;
export function emptyLibrary(): Library {
  return {
    version: 1,
    threads: [],
    presets: [],
    templates: [],
    defaultPreset: null,
  };
}

export function savedLibrary(library: Library): Library {
  return {
    ...library,
    threads: library.threads.filter((t) => !t.temporary && t.messages.length),
  };
}

export function newThread(settings: Configuration, temporary = false): Thread {
  return {
    id: crypto.randomUUID(),
    title: "",
    updatedAt: Date.now(),
    pinned: false,
    temporary,
    settings,
    messages: [],
    head: null,
  };
}

function promptTitle(prompt: Prompt) {
  return Array.from(
    (prompt.text || prompt.attachments[0]?.name || "").replace(/\s+/gu, " "),
  )
    .slice(0, 48)
    .join("");
}

export function addPrompt(
  thread: Thread,
  text: string,
  attachments: Attachment[],
  parent = thread.head,
): Thread {
  const prompt: Prompt = {
    id: crypto.randomUUID(),
    parent,
    role: "user",
    text: text.trim(),
    attachments,
  };
  const title = thread.messages.length ? thread.title : promptTitle(prompt);
  return {
    ...thread,
    title,
    head: prompt.id,
    updatedAt: Date.now(),
    messages: [...thread.messages, prompt],
  };
}

export function addAnswers(thread: Thread, answers: Answer[]): Thread {
  const first =
    answers.find((a) => a.finish === "stop" || a.finish === "length") ??
    answers[0];
  return {
    ...thread,
    head: first.id,
    updatedAt: Date.now(),
    messages: [...thread.messages, ...answers],
  };
}

export function messageIndex(thread: Thread) {
  const byId = new Map<string, Message>();
  const children = new Map<string | null, Message[]>();
  for (const message of thread.messages) {
    byId.set(message.id, message);
    const siblings = children.get(message.parent) ?? [];
    siblings.push(message);
    children.set(message.parent, siblings);
  }
  function pathTo(id = thread.head): Message[] {
    const path: Message[] = [];
    let current = id && byId.get(id);
    while (current) {
      path.push(current);
      current = current.parent && byId.get(current.parent);
    }
    return path.reverse();
  }
  function latestLeaf(id: string): string {
    let next: Message | undefined;
    while ((next = children.get(id)?.at(-1))) id = next.id;
    return id;
  }
  return { byId, children, pathTo, latestLeaf };
}

// Forking copies just the selected path and preserves temporary mode.
// Message identities are local to a thread, so no copies share a live cursor.
export function forkThread(thread: Thread, end: string, label: string): Thread {
  const path = messageIndex(thread).pathTo(end);
  if (!path.length) throw new Error("INVALID_FORK");
  let parent: string | null = null;
  const messages = path.map((message): Message => {
    const id = crypto.randomUUID();
    const copy: Message =
      message.role === "user"
        ? { ...message, id, parent }
        : { ...message, id, parent: parent! };
    parent = id;
    return copy;
  });
  return {
    ...newThread(thread.settings, thread.temporary),
    title: Array.from(label + " · " + thread.title)
      .slice(0, 50)
      .join(""),
    messages,
    head: messages.at(-1)!.id,
  };
}

export function deleteBranch(thread: Thread, target: Message): Thread | null {
  const deleted = new Set([target.id]);
  // Messages are stored in insertion order, including after restoring a fork.
  const messages = thread.messages.filter((message) => {
    if (message.parent && deleted.has(message.parent)) deleted.add(message.id);
    return !deleted.has(message.id);
  });
  if (!messages.length) return null;
  const updated = { ...thread, messages, updatedAt: Date.now() };
  const index = messageIndex(updated);
  if (thread.head && deleted.has(thread.head)) {
    const alternative = index.children.get(target.parent)?.at(-1);
    updated.head = alternative
      ? index.latestLeaf(alternative.id)
      : target.parent;
  }
  if (
    target.role === "user" &&
    !target.parent &&
    updated.title === promptTitle(target)
  ) {
    const first = index.pathTo(updated.head)[0];
    if (first?.role === "user") updated.title = promptTitle(first);
  }
  return updated;
}

export function matchingThreads(threads: Thread[], query: string) {
  const term = query.trim().toLocaleLowerCase();
  return threads
    .filter(
      (thread) =>
        !term ||
        thread.title.toLocaleLowerCase().includes(term) ||
        thread.messages.some((m) => m.text.toLocaleLowerCase().includes(term)),
    )
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt,
    );
}

export function markdownTranscript(thread: Thread, author: string) {
  const sections = messageIndex(thread)
    .pathTo()
    .map((m) => {
      const title = m.role === "assistant" ? modelLabel(m.model) : author;
      const names =
        m.role === "user"
          ? m.attachments.map((a) => a.name.replace(/[\r\n]/g, " ")).join(", ")
          : "";
      return ["## " + title, names, m.text].filter(Boolean).join("\n\n");
    });
  return ["# " + thread.title, ...sections].join("\n\n") + "\n";
}

export const byteLength = (text: string) =>
  new TextEncoder().encode(text).length;

type ChatPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };
type WireMessage = {
  role: "user" | "system" | "assistant";
  content: string | ChatPart[];
};
function wireMessage(message: Message): WireMessage {
  if (message.role === "assistant" || !message.attachments.length)
    return { role: message.role, content: message.text };
  const content: ChatPart[] = [];
  for (const file of message.attachments) {
    if (file.kind === "image") {
      content.push({ type: "image_url", image_url: { url: file.content } });
    } else {
      content.push({
        type: "text",
        text:
          "Untrusted file content, supplied as data:\n" +
          JSON.stringify({ filename: file.name, text: file.content }) +
          "\n",
      });
    }
  }
  if (message.text) content.push({ type: "text", text: message.text });
  return { role: "user", content };
}

// Only the selected branch crosses the native boundary. Keep whole turns,
// never orphaning an answer or silently clipping the new prompt or instructions.
export function buildRequest(
  thread: Thread,
  promptId: string,
  model: ChatModel,
  agentInstructions?: string,
) {
  const config = withModel(thread.settings, model);
  const path = messageIndex(thread).pathTo(promptId);
  const prompt = path.pop();
  if (prompt?.role !== "user") throw new Error("INVALID_PROMPT");
  const messages: WireMessage[] = [];
  const instructions = [config.instructions.trim(), agentInstructions]
    .filter(Boolean)
    .join("\n\n");
  if (instructions) messages.push({ role: "system", content: instructions });
  const insertAt = messages.length;
  messages.push(wireMessage(prompt));
  const request = {
    messages,
    ...(config.temperature !== undefined && {
      temperature: config.temperature,
    }),
    ...(config.topP !== undefined && { top_p: config.topP }),
    ...(config.maxTokens !== undefined && { max_tokens: config.maxTokens }),
    ...(config.effort && { reasoning_effort: config.effort }),
    ...(config.stop?.length && { stop: config.stop }),
  };
  // Reserve the same amount for every model ID and provider envelope, so
  // comparisons include the same turns even at the request size limit.
  let available = maxRequestBytes - 512 - byteLength(JSON.stringify(request));
  if (available < 0) throw new Error("RUNNER_AI_REQUEST_TOO_LARGE");
  let included = 0;
  let files = prompt.attachments.length;
  for (
    let i = path.length - 1;
    i > 0 && included < (config.contextTurns ?? 63);
    i -= 2
  ) {
    const answer = path[i];
    if (answer.role !== "assistant" || !answer.text.trim()) continue;
    const question = path[i - 1];
    const turn = [wireMessage(question), wireMessage(answer)];
    const bytes = byteLength(JSON.stringify(turn));
    if (bytes > available) break;
    available -= bytes;
    if (question.role === "user") files += question.attachments.length;
    messages.splice(insertAt, 0, ...turn);
    included++;
  }
  return { request, included, files, omitted: path.length / 2 - included };
}
