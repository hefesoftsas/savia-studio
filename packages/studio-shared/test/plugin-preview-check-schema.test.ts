import { describe, expect, it } from "vitest";
import {
  pluginAuthoringPreviewSchema,
  pluginRunnerEditSchema,
} from "../src/plugin-authoring";

describe("plugin preview checks", () => {
  const fixture = { collections: {}, settings: {} };
  const step = { action: "click", testId: "counter-add" };
  const check = { name: "Increment", steps: [step] };

  it("accepts legacy fixtures and bounded declarative checks", () => {
    expect(pluginAuthoringPreviewSchema.parse(fixture)).toEqual(fixture);
    expect(
      pluginAuthoringPreviewSchema.parse({ ...fixture, checks: [check] })
        .checks,
    ).toEqual([check]);
    expect(
      pluginAuthoringPreviewSchema.safeParse({
        ...fixture,
        checks: [
          {
            name: "Fill",
            steps: [
              { action: "fill", testId: "input", value: "hello" },
              { action: "expectText", testId: "value", text: "Hello" },
            ],
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("rejects selectors, scripts, extra fields, and excessive steps", () => {
    for (const bad of [
      { action: "click", testId: "button:not(*)" },
      { action: "click", testId: "add", selector: "body" },
      { action: "evaluate", testId: "add" },
      { action: "expectText", testId: "value", text: "" },
    ]) {
      expect(
        pluginAuthoringPreviewSchema.safeParse({
          ...fixture,
          checks: [{ name: "Bad", steps: [bad] }],
        }).success,
      ).toBe(false);
    }
    expect(
      pluginAuthoringPreviewSchema.safeParse({
        ...fixture,
        checks: Array(5).fill({ name: "Many", steps: Array(8).fill(step) }),
      }).success,
    ).toBe(false);
  });

  it("accepts bounded visual selections only", () => {
    expect(
      pluginRunnerEditSchema.safeParse({
        path: "src/Widget.tsx",
        selection: { tag: "Button", line: 12, property: "className" },
      }).success,
    ).toBe(true);
    for (const selection of [
      { tag: "div", line: 0 },
      { tag: "div", line: 1.5 },
      { tag: "div[onclick]", line: 1 },
      { tag: "div", line: 1, property: "style.color" },
      { tag: "div", line: 1, html: "<div>" },
    ]) {
      expect(
        pluginRunnerEditSchema.safeParse({ path: "entry.tsx", selection })
          .success,
      ).toBe(false);
    }
  });
});
