import { describe, expect, it } from "vitest";
import { directory, goModels, placeholders, type ChatModel } from "./catalog";
import {
  addAnswers,
  addPrompt,
  defaults,
  newThread,
  type Thread,
  type Answer,
} from "./conversation";
import { planDelivery } from "./delivery";

const local = "muse-ember-1.1";
const external = "anthropic::claude-example";
function fixture() {
  const providers = placeholders();
  providers[0].connected = true;
  const claude = providers.find((p) => p.kind === "anthropic")!;
  claude.connected = true;
  claude.models = [
    {
      ...goModels[0],
      id: "claude-example",
      name: "Example Claude",
      efforts: ["high"],
      images: false,
      output: 8192,
      temperature: true,
      topP: true,
      stop: false,
      training: false,
    },
  ];
  return directory(providers);
}

function addTurn(
  thread: Thread,
  model: ChatModel,
  sentTurns = 0,
  text = "reply",
) {
  const q = addPrompt(thread, "question", []);
  const reply: Answer = {
    id: crypto.randomUUID(),
    parent: q.head!,
    role: "assistant",
    text,
    model,
    sentTurns,
    finish: text ? "stop" : "failed",
  };
  return addAnswers(q, [reply]);
}
function next(thread: Thread, model: ChatModel, contextTurns = 63) {
  return addPrompt(
    { ...thread, settings: { ...thread.settings, model, contextTurns } },
    "next",
    [],
  );
}
function plan(thread: Thread, compare?: ChatModel) {
  return planDelivery(thread, thread.head!, compare, fixture());
}
describe("Chat send review", () => {
  it("reviews only turns actually sent, including restored context after a shorter request", () => {
    const first = addTurn(newThread(defaults()), local);
    expect(plan(next(first, external))).toMatchObject({ sharing: true });
    expect(plan(next(first, external, 0))).toMatchObject({ sharing: false });
    const limited = addTurn(first, external, 0);
    expect(plan(next(limited, external, 1))).toMatchObject({ sharing: false });
    expect(plan(next(limited, external, 2))).toMatchObject({ sharing: true });
    const approved = addTurn(first, external, 1);
    expect(plan(next(approved, external, 2))).toMatchObject({ sharing: false });
    const failed = addTurn(first, external, 0, "");
    expect(plan(next(failed, external, 1))).toMatchObject({ sharing: true });
  });
  it("checks the original destination when editing a root question or regenerating", () => {
    const original = addTurn(newThread(defaults()), local);
    const switched = {
      ...original,
      settings: { ...defaults(), model: external as ChatModel },
    };
    const prompt = original.messages[0].id;
    expect(planDelivery(switched, prompt, undefined, fixture())).toMatchObject({
      sharing: true,
    });
    const edited = addPrompt(switched, "edited", [], null);
    expect(
      planDelivery(edited, edited.head!, undefined, fixture(), prompt),
    ).toMatchObject({ sharing: true });
    expect(
      planDelivery(edited, edited.head!, undefined, fixture()),
    ).toMatchObject({ sharing: false });
  });
  it("checks both requests before a comparison and does not remove unsupported options", () => {
    const thread = next(newThread(defaults()), local);
    expect(plan(thread, external)).toMatchObject({
      sharing: true,
      training: false,
    });
    expect(plan(thread, local)).toMatchObject({
      sharing: false,
      deliveries: [{ model: local }],
    });
    expect(plan(thread, "openrouter::removed")).toBe("chatModelMissing");
    for (const options of [
      { temperature: 1.5 },
      { stop: ["end"] },
      { maxTokens: 9000 },
      { effort: "low" as const },
    ]) {
      expect(
        plan(
          { ...thread, settings: { ...thread.settings, ...options } },
          external,
        ),
      ).toBe("chatAdjustParameters");
    }
  });
  it("checks images in both the draft and the selected branch", () => {
    const q = addPrompt(newThread(defaults()), "image", [
      {
        kind: "image",
        name: "pixel.png",
        content: "data:image/png;base64,iVBORw0KGgo=",
      },
    ]);
    expect(plan(q, external)).toBe("chatImageIncompatible");
    const done = addAnswers(q, [
      {
        id: crypto.randomUUID(),
        role: "assistant",
        parent: q.head!,
        model: local,
        text: "ok",
        finish: "stop",
      },
    ]);
    expect(plan(next(done, external))).toBe("chatImageIncompatible");
    expect(plan(next(done, external, 0))).toMatchObject({ sharing: false });
  });
  it("requires an explicit training decision even when comparing two Go models", () => {
    const thread = next(newThread(defaults()), local);
    expect(plan(thread, "opencode-go::beam-contributor")).toMatchObject({
      sharing: false,
      training: true,
    });
    expect(plan(thread, "gpt-6-luna")).toMatchObject({
      sharing: false,
      training: false,
    });
  });
});
