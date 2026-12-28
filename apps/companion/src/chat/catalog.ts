import { z } from "zod";
import { agentModels, modelNames, type RunnerModels } from "../runner-models";
import snapshot from "../../src-tauri/src/chat_catalog/go-models.json";

const apiKinds = [
  "opencode-go",
  "openai",
  "anthropic",
  "openrouter",
  "compatible",
] as const;
export const providerKinds = [...apiKinds, "chatgpt"] as const;
export type ProviderKind = (typeof providerKinds)[number];
export const go = "opencode-go";
export type ProviderId =
  | Exclude<ProviderKind, "compatible" | "chatgpt">
  | `compatible-${string}`
  | `chatgpt-${string}`;
export type ChatModel = RunnerModels["agent"] | `${ProviderId}::${string}`;
export const effortChoices = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
export type Effort = (typeof effortChoices)[number];
const rawId = z
  .string()
  .max(200)
  .regex(/^~?[a-zA-Z0-9][a-zA-Z0-9_.:/+@-]*$/)
  .refine((s) => !s.includes("..") && !s.includes("//") && !s.endsWith("/"));
const providerId = z
  .string()
  .regex(
    /^(?:opencode-go|openai|anthropic|openrouter|(?:compatible|chatgpt)-[a-f0-9]{32})$/,
  );

export function isRunnerChoice(id: string): id is RunnerModels["agent"] {
  return agentModels.some((model) => model === id);
}

// The old three Go IDs stay valid in existing histories, presets and drafts.
// Other choices are provider-scoped. A compatible endpoint has its own identity.
export function reference(provider: ProviderId, id: string): ChatModel {
  return provider === go && isRunnerChoice(id) ? id : `${provider}::${id}`;
}
export function unpack(model: ChatModel): { provider: ProviderId; id: string } {
  const separator = model.indexOf("::");
  return separator === -1
    ? { provider: go, id: model }
    : {
        provider: model.slice(0, separator) as ProviderId,
        id: model.slice(separator + 2),
      };
}
export const modelId = z.custom<ChatModel>((value) => {
  if (typeof value !== "string" || value.length > 250) return false;
  const { provider, id } = unpack(value as ChatModel);
  return (
    providerId.safeParse(provider).success &&
    rawId.safeParse(id).success &&
    value === reference(provider, id)
  );
});
const modelSchema = z.strictObject({
  id: rawId,
  name: z.string().trim().min(1).max(256),
  images: z.boolean(),
  tools: z.boolean().optional(),
  context: z.int().positive().nullable(),
  output: z.int().positive().nullable(),
  efforts: z.array(z.enum(effortChoices)).max(7),
  temperature: z.boolean(),
  topP: z.boolean(),
  stop: z.boolean(),
  training: z.boolean(),
});
export type CatalogModel = z.infer<typeof modelSchema>;
export const goModels: CatalogModel[] = modelSchema.array().parse(snapshot);
const accountSchema = z
  .strictObject({
    id: z.string().regex(/^chatgpt-[a-f0-9]{32}$/),
    label: z.string().trim().min(1).max(140),
    connected: z.boolean(),
    needsConsent: z.boolean().optional(),
  })
  .refine((account) => !account.needsConsent || !account.connected);
export const providerSchema = z
  .strictObject({
    kind: z.enum(providerKinds),
    id: z.string().max(50),
    connected: z.boolean(),
    remembered: z.boolean(),
    locked: z.boolean(),
    live: z.boolean(),
    endpoint: z.string().max(350).nullable(),
    models: z.array(modelSchema).max(10000),
    accounts: z.array(accountSchema).max(16).optional(),
    welcome: z.boolean().optional(),
    revocationUnconfirmed: z.boolean().optional(),
    issue: z
      .enum([
        "CHAT_PLAN_LIMIT",
        "CHAT_PLAN_REAUTH",
        "CHAT_PLAN_INELIGIBLE",
        "CHAT_RATE_LIMITED",
        "CHAT_CATALOG_EMPTY",
        "CHAT_CATALOG_UNAVAILABLE",
      ])
      .nullable()
      .optional(),
  })
  .refine((p) => {
    if (p.kind === "chatgpt") {
      const accounts = p.accounts;
      return (
        !!accounts &&
        new Set(accounts.map((a) => a.id)).size === accounts.length &&
        p.endpoint === null &&
        p.remembered === p.connected &&
        (p.connected
          ? !p.locked && accounts.some((a) => a.id === p.id && a.connected)
          : p.id === "chatgpt" && !p.models.length && !p.live)
      );
    }
    if (
      p.accounts !== undefined ||
      p.issue !== undefined ||
      p.welcome !== undefined ||
      p.revocationUnconfirmed !== undefined
    )
      return false;
    if (p.kind === "compatible" && p.connected)
      return (
        p.id.startsWith("compatible-") &&
        providerId.safeParse(p.id).success &&
        !!p.endpoint?.startsWith("https://")
      );
    return p.id === p.kind && !p.endpoint;
  });
export const providerListSchema = z
  .array(providerSchema)
  .min(apiKinds.length)
  .max(providerKinds.length)
  .refine(
    (values) =>
      new Set(values.map((p) => p.kind)).size === values.length &&
      apiKinds.every((kind) => values.some((p) => p.kind === kind)),
  );
export type Provider = z.infer<typeof providerSchema>;
export type Choice = CatalogModel & { model: ChatModel; provider: Provider };
export type Directory = {
  providers: Provider[];
  choices: Map<ChatModel, Choice>;
};

export function placeholders(): Provider[] {
  return apiKinds.map((kind) => ({
    kind,
    id: kind,
    connected: false,
    remembered: false,
    live: false,
    locked: false,
    endpoint: null,
    models: kind === go ? goModels : [],
  }));
}

export function directory(providers: Provider[]): Directory {
  const choices = new Map<ChatModel, Choice>();
  for (const provider of providers) {
    if (provider.kind !== go && !provider.connected) continue;
    const data =
      provider.kind === go
        ? [...provider.models].sort((a, b) => priority(a.id) - priority(b.id))
        : provider.models;
    for (const item of data) {
      const model = reference(provider.id as ProviderId, item.id);
      choices.set(model, { ...item, model, provider });
    }
  }
  return { providers, choices };
}
function priority(id: string) {
  return isRunnerChoice(id) ? agentModels.indexOf(id) : agentModels.length;
}
const brands: Record<Exclude<ProviderKind, "compatible">, string> = {
  "opencode-go": "OpenCode Go",
  openai: "OpenAI API",
  chatgpt: "ChatGPT",
  anthropic: "Claude",
  openrouter: "OpenRouter",
};
export function brand(provider: ProviderId | ProviderKind) {
  if (provider.startsWith("chatgpt-")) return "ChatGPT · " + provider.slice(-6);
  return provider.startsWith("compatible")
    ? "API"
    : brands[provider as keyof typeof brands];
}
export function serviceName(provider: Provider) {
  if (
    provider.kind === "chatgpt" &&
    provider.connected &&
    (provider.accounts?.length ?? 0) > 1
  )
    return brand(provider.id as ProviderId);
  if (provider.endpoint) {
    try {
      return new URL(provider.endpoint).hostname;
    } catch {
      return "API";
    }
  }
  return brand(provider.kind);
}
export function modelName(model: ChatModel, dir?: Directory) {
  const choice = dir?.choices.get(model);
  if (choice) return choice.name;
  if (isRunnerChoice(model)) return modelNames[model];
  const { provider, id } = unpack(model);
  return (provider === go && goModels.find((m) => m.id === id)?.name) || id;
}
export function modelLabel(model: ChatModel, dir?: Directory) {
  const { provider } = unpack(model);
  const choice = dir?.choices.get(model);
  const name = modelName(model, dir);
  const label = choice
    ? serviceName(choice.provider)
    : provider.startsWith("compatible-")
      ? "API " + provider.slice(-8)
      : brand(provider);
  return provider === go ? name : name + " · " + label;
}

export function searchModels(
  dir: Directory,
  term: string,
  filter: string,
  vision: boolean,
  reasoning: boolean,
  exclude?: ChatModel,
  tools = false,
) {
  const hasPlan = dir.providers.some((p) => p.kind === "chatgpt");
  const words = term.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return Array.from(dir.choices.values()).filter(
    (c) =>
      c.model !== exclude &&
      (!filter || c.provider.id === filter) &&
      (!vision || c.images) &&
      (!tools || c.tools === true) &&
      (!reasoning || !!c.efforts.length) &&
      (!words.length ||
        words.every((w) =>
          (
            c.name +
            " " +
            c.id +
            " " +
            serviceName(c.provider) +
            " " +
            c.provider.kind +
            (!hasPlan && c.provider.kind === "openai" ? " ChatGPT" : "")
          )
            .toLocaleLowerCase()
            .includes(w),
        )),
  );
}
