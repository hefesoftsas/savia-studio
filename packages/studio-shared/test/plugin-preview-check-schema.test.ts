import { describe, expect, it } from "vitest";
import {
  appendPluginPreviewChecks,
  assertPluginPreviewChecksAppended,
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

  it("validates generation targets and bounds row assertions", () => {
    const target = { testId: "tasks-table", tag: "table" };
    expect(
      pluginRunnerEditSchema.safeParse({
        path: "src/Tasks.tsx",
        generateChecks: true,
        testTargets: [target],
      }).success,
    ).toBe(true);
    for (const edit of [
      { testTargets: [target] },
      { generateChecks: true, repairPreview: true },
      { generateChecks: true, testTargets: [target, target] },
      { generateChecks: true, testTargets: [{ ...target, html: "<table>" }] },
      {
        generateChecks: true,
        testTargets: [{ ...target, testId: "table > tr" }],
      },
      {
        generateChecks: true,
        testTargets: [{ ...target, tag: "table onclick" }],
      },
    ])
      expect(
        pluginRunnerEditSchema.safeParse({ path: "entry.tsx", ...edit })
          .success,
      ).toBe(false);
    for (const count of [-1, 0.5, 1001, "2"]) {
      expect(
        pluginAuthoringPreviewSchema.safeParse({
          ...fixture,
          checks: [
            {
              name: "Rows",
              steps: [
                { action: "expectRowCount", testId: "tasks-table", count },
              ],
            },
          ],
        }).success,
      ).toBe(false);
    }
  });

  it("inserts only new check text even when fixtures have nested arrays and irregular whitespace", () => {
    const additions = [
      {
        name: "Visible result",
        steps: [
          step,
          { action: "expectText", testId: "counter-value", text: "Counter: 1" },
        ],
      },
    ];
    const settings =
      '  "settings" : {"checks":[{"sample":"quoted ] } [ test"}] }';
    const records =
      '"collections" : { "tasks" : [ { "title" : "Example 1" } ] }';
    for (const existing of [
      "",
      '"checks":[],',
      '"checks": [ ' + JSON.stringify(check) + " ],",
    ]) {
      const before =
        "{\r\n" +
        existing +
        "\r\n" +
        settings +
        ",\r\n" +
        records +
        "\r\n}\r\n";
      const after = appendPluginPreviewChecks(before, additions);
      expect(after).toContain(settings);
      expect(after).toContain(records);
      expect(after).toMatch(/\r\n}\r\n$/);
      if (existing.includes("Increment"))
        expect(after).toContain(JSON.stringify(check));
      expect(JSON.parse(after).checks.at(-1)).toEqual(additions[0]);
      assertPluginPreviewChecksAppended(before, after);
      expect(() =>
        assertPluginPreviewChecksAppended(before, after, [
          { testId: "counter-add", tag: "button" },
        ]),
      ).toThrow(/targets/);
    }
  });

  it("appends checks without changing fixtures or prior checks", () => {
    const original = JSON.stringify({
      collections: { example_tasks: [{ title: "Oak" }] },
      settings: { mode: "all" },
      checks: [check],
    });
    const additions = [
      {
        name: "Filter",
        steps: [
          { action: "click", testId: "open" },
          { action: "expectRowCount", testId: "tasks-table", count: 2 },
        ],
      },
    ];
    const targets = [
      { testId: "open", tag: "button" },
      { testId: "tasks-table", tag: "table" },
    ];
    const next = appendPluginPreviewChecks(original, additions, targets);
    expect(JSON.parse(next)).toEqual({
      ...JSON.parse(original),
      checks: [check, ...additions],
    });
    expect(() =>
      assertPluginPreviewChecksAppended(original, next),
    ).not.toThrow();
    expect(() =>
      appendPluginPreviewChecks(original, additions, targets.slice(0, 1)),
    ).toThrow(/targets/);
    expect(() =>
      appendPluginPreviewChecks(original, additions, [
        { testId: "open", tag: "button" },
        { testId: "tasks-table", tag: "div" },
      ]),
    ).toThrow(/table/);
    expect(() =>
      appendPluginPreviewChecks(original, [
        { name: "No assertion", steps: [step] },
      ]),
    ).toThrow(/interaction and an assertion/);
    expect(() =>
      assertPluginPreviewChecksAppended(original, next.replace("Oak", "Ash")),
    ).toThrow(/preserve/);
    const changed = JSON.parse(next);
    changed.checks[0].steps = [];
    expect(() =>
      assertPluginPreviewChecksAppended(original, JSON.stringify(changed)),
    ).toThrow();
  });
});
