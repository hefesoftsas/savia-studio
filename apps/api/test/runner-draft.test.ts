import { it, expect } from "vitest";
import { checkedDraft, runnerDraft } from "../src/studio/runner-draft";
it("requires the original slots in each line and rejects added numbers", () => {
  const original = ["First [D1] then [D2]", "Second [D3]"];
  expect(checkedDraft(original, JSON.stringify({ lines: original }))).toEqual(
    original,
  );
  for (const lines of [
    original.slice(1),
    [...original].reverse(),
    ["First [D2] then [D1]", "Second [D3]"],
    ["First [D1] then [D2] [D4]", "Second [D3]"],
    ["First [D1] then [D2] 2026", "Second [D3]"],
    ["First [D1] then [D1]", "Second [D3]"],
  ]) {
    expect(() => checkedDraft(original, JSON.stringify({ lines }))).toThrow();
  }
  expect(() => checkedDraft(original, "not json")).toThrow();
  expect(() =>
    checkedDraft(original, JSON.stringify({ lines: original, extra: true })),
  ).toThrow();
});
it("checks record access before looking up the connected runner", async () => {
  const req = new Request("https://savia.test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      object: "examples",
      recordId: crypto.randomUUID(),
      lines: ["Example [D1]"],
    }),
  });
  expect(
    (
      await runnerDraft({
        db: {} as D1Database,
        request: req,
        principalId: "qa",
        authorize: async () => false,
      })
    ).status,
  ).toBe(403);
});
