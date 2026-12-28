import { describe, expect, it } from "vitest";
import {
  directory,
  goModels,
  modelId,
  placeholders,
  providerListSchema,
  providerSchema,
  reference,
  searchModels,
  serviceName,
  type Provider,
} from "./catalog";
import {
  addAnswers,
  addPrompt,
  defaults,
  emptyLibrary,
  historySchema,
  newThread,
  withModel,
} from "./conversation";
import { chatIssue } from "./transport";
import { providerError } from "./connections";
import { planDelivery } from "./delivery";

const one = "chatgpt-11111111111111111111111111111111";
const two = "chatgpt-22222222222222222222222222222222";
const profile = (id: string) => ({
  id,
  label: "p•••@example.test · " + id.slice(-6),
  connected: true,
});
function plan(id = one): Provider {
  return {
    kind: "chatgpt",
    id,
    connected: true,
    remembered: true,
    locked: false,
    live: true,
    endpoint: null,
    accounts: [profile(one), profile(two)],
    issue: null,
    revocationUnconfirmed: false,
    welcome: false,
    models: [
      {
        ...goModels[0],
        id: "shared",
        name: "Shared GPT",
        temperature: false,
        topP: false,
        output: null,
        stop: false,
        training: false,
        efforts: ["high"],
      },
    ],
  };
}
const model = reference(one, "shared");
const alternate = reference(two, "shared");
describe("Personal desktop plan", () => {
  it("validates the optional account projection and rejects unscoped IDs and secret-bearing payloads", () => {
    const providers = placeholders();
    expect(providerListSchema.parse([...providers, plan()])).toHaveLength(6);
    expect(
      providerListSchema.safeParse([...providers.slice(1), plan()]).success,
    ).toBe(false);
    for (const invalid of [
      { ...plan(), id: "chatgpt" },
      { ...plan(), accounts: [profile(two)] },
      { ...plan(), accounts: [profile(one), profile(one)] },
      { ...plan(), accounts: [{ ...profile(one), subject: "private" }] },
      { ...plan(), client_id: "not-for-the-webview" },
      { ...plan(), tokens: { access: "not-for-the-webview" } },
      { ...plan(), endpoint: "https://example.com" },
      { ...plan(), accounts: [{ ...profile(one), connected: false }] },
      { ...providers[1], accounts: [] },
      { ...plan(), issue: "untrusted provider text" },
    ])
      expect(providerSchema.safeParse(invalid).success).toBe(false);
    for (const invalid of [
      "chatgpt::shared",
      "chatgpt-a::shared",
      one + "::../shared",
      one.toUpperCase() + "::shared",
    ])
      expect(modelId.safeParse(invalid).success).toBe(false);
    expect(serviceName(plan())).toBe("ChatGPT · 111111");
    expect(serviceName({ ...plan(), accounts: [profile(one)] })).toBe(
      "ChatGPT",
    );
  });
  it("distinguishes plan models from identical API IDs and removes unsupported settings before use", () => {
    const api = {
      ...placeholders()[1],
      connected: true,
      models: plan().models,
    };
    const dir = directory([api, plan()]);
    expect(
      searchModels(dir, "chatgpt", "", false, false).map((m) => m.model),
    ).toEqual([model]);
    expect(dir.choices.has("openai::shared")).toBe(true);
    const changed = withModel(
      {
        ...defaults(),
        temperature: 1,
        topP: 0.8,
        maxTokens: 8192,
        stop: ["end"],
        contextTurns: 4,
        effort: "low",
      },
      model,
      dir.choices.get(model),
    );
    expect(changed).toMatchObject({
      model,
      contextTurns: 4,
      temperature: undefined,
      topP: undefined,
      maxTokens: undefined,
      stop: undefined,
      effort: undefined,
    });
    const thread = addPrompt(
      newThread({ ...changed, effort: "high" }),
      "local",
      [],
    );
    const prepared = planDelivery(thread, thread.head!, undefined, dir);
    expect(prepared).toMatchObject({
      sharing: false,
      deliveries: [{ model, input: { request: { reasoning_effort: "high" } } }],
    });
    const compare = addPrompt(
      newThread({ ...defaults(), model: "openai::shared", maxTokens: 160 }),
      "local",
      [],
    );
    expect(planDelivery(compare, compare.head!, model, dir)).toBe(
      "chatAdjustParameters",
    );
  });
  it("preserves the original account reference and requires review before sharing a branch with a second account", () => {
    const prompt = addPrompt(newThread({ ...defaults(), model }), "first", []);
    const thread = addAnswers(prompt, [
      {
        id: crypto.randomUUID(),
        parent: prompt.head!,
        role: "assistant",
        text: "test",
        finish: "stop",
        model,
      },
    ]);
    const dir = directory([plan(two)]);
    const restored = historySchema.parse({
      ...emptyLibrary(),
      threads: [thread],
    });
    expect(restored.threads[0].settings.model).toBe(model);
    expect(JSON.stringify(restored)).not.toMatch(
      /example\.test|account_id|token|client_id|oaiapp_/,
    );
    const next = addPrompt(thread, "next", []);
    expect(planDelivery(next, next.head!, undefined, dir)).toBe(
      "chatModelMissing",
    );
    expect(
      planDelivery(
        { ...next, settings: { ...next.settings, model: alternate } },
        next.head!,
        undefined,
        dir,
      ),
    ).toMatchObject({ sharing: true });
  });
  it("blocks explicit plan limits in either part of a comparison, with distinct transient errors", () => {
    const api = {
      ...placeholders()[1],
      connected: true,
      models: plan().models,
    };
    const dir = directory([
      api,
      { ...plan(), issue: "CHAT_PLAN_LIMIT", live: false },
    ]);
    for (const [first, second] of [
      [model, "openai::shared"],
      ["openai::shared", model],
    ] as const) {
      const thread = addPrompt(
        newThread({ ...defaults(), model: first }),
        "keep this draft",
        [],
      );
      expect(planDelivery(thread, thread.head!, second, dir)).toBe(
        "chatPlanLimit",
      );
    }
    expect(chatIssue("CHAT_PLAN_LIMIT")).toBe("planLimit");
    expect(chatIssue("CHAT_RATE_LIMITED")).toBe("rate");
    expect(chatIssue("CHAT_PLAN_INCOMPLETE")).toBe("planIncomplete");
    expect(chatIssue("CHAT_PLAN_FORMAT")).toBe("planFormat");
    expect(chatIssue("CHAT_PLAN_EVENT")).toBe("planEvent");
    expect(chatIssue("CHAT_PLAN_REAUTH")).toBe("planReauth");
    expect(providerError("CHAT_PLAN_DENIED")).toBe("chatPlanDenied");
    expect(providerError("CHAT_PLAN_CANCEL_REVOKE_UNCONFIRMED")).toBe(
      "chatPlanCancelRevoke",
    );
    expect(providerError("CHAT_PLAN_SAVE_REVOKE_UNCONFIRMED")).toBe(
      "chatPlanSaveRevoke",
    );
    expect(providerError("arbitrary remote content")).toBe(
      "chatCatalogOffline",
    );
  });
});
