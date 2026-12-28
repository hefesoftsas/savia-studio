import { describe, expect, it } from "vitest";
import { agentModels } from "../runner-models";
import {
  directory,
  go,
  goModels,
  modelId,
  modelLabel,
  placeholders,
  providerListSchema,
  providerSchema,
  reference,
  searchModels,
  unpack,
  type Provider,
} from "./catalog";
import {
  addPrompt,
  defaults,
  emptyLibrary,
  historySchema,
  newThread,
} from "./conversation";

const alias = "~vendor/model-latest:free";
const api = "compatible-0123456789abcdef0123456789abcdef";

function connected(kind: Provider["kind"], id: string): Provider {
  return {
    ...placeholders().find((p) => p.kind === kind)!,
    connected: true,
    live: true,
    models: [{ ...goModels[0], id, name: "Shared model" }],
  };
}

describe("Chat provider directory", () => {
  it("filters only models with explicitly advertised tool support", () => {
    const provider = connected("openrouter", "visible");
    provider.models = [
      { ...provider.models[0], tools: true },
      { ...provider.models[0], id: "unknown", tools: undefined },
      { ...provider.models[0], id: "off", tools: false },
    ];
    const dir = directory([provider]);
    expect(
      searchModels(dir, "", "", false, false, undefined, true).map((m) => m.id),
    ).toEqual(["visible"]);
    expect(searchModels(dir, "", "", false, false)).toHaveLength(3);
  });

  it("keeps each original Go choice in its existing serialized form", () => {
    const dir = directory(placeholders());
    expect([...dir.choices.keys()].slice(0, 3)).toEqual(agentModels);
    for (const model of agentModels) {
      expect(reference(go, model)).toBe(model);
      expect(modelId.parse(model)).toBe(model);
      expect(modelId.safeParse("opencode-go::" + model).success).toBe(false);
      expect(unpack(model)).toEqual({ provider: go, id: model });
    }
    for (const item of goModels) {
      const model = reference(go, item.id);
      expect(modelId.parse(model)).toBe(model);
      expect(dir.choices.get(model)?.training).toBe(item.training);
    }
    expect(goModels.some((item) => item.training)).toBe(true);
  });

  it("preserves provider identity and accepts OpenRouter aliases in saved threads", () => {
    const model = reference("openrouter", alias);
    const thread = addPrompt(newThread({ ...defaults(), model }), "Hello", []);
    const history = historySchema.parse({
      ...emptyLibrary(),
      threads: [thread],
    });
    expect(unpack(history.threads[0].settings.model)).toEqual({
      provider: "openrouter",
      id: alias,
    });
    const dir = directory([
      connected("openai", "same"),
      connected("openrouter", "same"),
    ]);
    expect(dir.choices.size).toBe(2);
    expect(modelLabel("openai::same", dir)).toContain("OpenAI");
    expect(modelLabel("openrouter::same", dir)).toContain("OpenRouter");
    expect(
      searchModels(dir, "CHATGPT shared", "", false, false).map((m) => m.model),
    ).toEqual(["openai::same"]);
    expect(
      searchModels(dir, "same", "openrouter", true, true).map((m) => m.model),
    ).toEqual(["openrouter::same"]);
    expect(
      searchModels(dir, "same", "openrouter", false, false, "openrouter::same"),
    ).toEqual([]);
  });

  it("does not redirect a saved chat when a compatible server changes", () => {
    const old = reference(api, "same");
    expect(modelId.parse(old)).toBe(old);
    const next = providerSchema.parse({
      ...connected("compatible", "same"),
      id: "compatible-11111111111111111111111111111111",
      endpoint: "https://example.org/v1",
    });
    const dir = directory([next]);
    expect(dir.choices.has(old)).toBe(false);
    expect(modelLabel(old, dir)).not.toContain("example.org");
    expect([...dir.choices.values()][0].provider.endpoint).toBe(next.endpoint);
  });

  it("rejects invalid or unscoped references and malformed IPC metadata", () => {
    for (const input of [
      "unknown",
      "compatible::model",
      "other::model",
      "openai::",
      "openai::../model",
      "openrouter::/model",
      "openrouter::a//b",
      "openrouter::~~model",
      "openrouter::a/",
      "openai::https://example.org",
      "openai::" + "x".repeat(201),
      "openai::line\nbreak",
    ])
      expect(modelId.safeParse(input).success, input).toBe(false);
    const providers = placeholders();
    expect(providerListSchema.safeParse(providers).success).toBe(true);
    expect(
      providerListSchema.safeParse([...providers.slice(0, 4), providers[0]])
        .success,
    ).toBe(false);
    const provider = connected("openai", "example");
    for (const extra of [
      { apiKey: "never-serialized" },
      { endpoint: "https://example.org" },
      { id: "anthropic" },
      { models: [{ ...goModels[0], context: Number.MAX_SAFE_INTEGER + 1 }] },
      { models: [{ ...goModels[0], efforts: ["other"] }] },
    ])
      expect(providerSchema.safeParse({ ...provider, ...extra }).success).toBe(
        false,
      );
  });
});
