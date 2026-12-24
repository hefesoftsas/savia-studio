import { describe, expect, it } from "vitest";
import { mergeAuthoringResult } from "../plugin-project-review";

const preview = {
  collections: { example_tasks: [{ title: "Oak", status: "Open" }] },
  settings: { mode: "all" },
  checks: [
    {
      name: "Title",
      steps: [{ action: "expectText", testId: "title", text: "Tasks" }],
    },
  ],
};
const base = {
  "entry.tsx": "compiled entry",
  "savia-extension.json": "manifest",
  "store.json": "store",
  "preview.json": JSON.stringify(preview),
  "original-source.json": JSON.stringify({
    "Tasks.tsx": "source",
    "Other.tsx": "other",
  }),
};
const generated = {
  "entry.tsx": "source",
  "savia-extension.json": "manifest",
  "store.json": "store",
  "preview.json": JSON.stringify({
    ...preview,
    checks: [
      ...preview.checks,
      {
        name: "Filter",
        steps: [
          { action: "click", testId: "open" },
          { action: "expectRowCount", testId: "table", count: 1 },
        ],
      },
    ],
  }),
};

describe("generated preview check merge", () => {
  it("retains compiled entry and all original modules", () => {
    expect(
      mergeAuthoringResult(base, generated, "src/Tasks.tsx", true),
    ).toEqual({
      ...base,
      "preview.json": generated["preview.json"],
    });
  });
  it("rejects changes to source, fixtures and existing checks", () => {
    expect(() =>
      mergeAuthoringResult(
        base,
        { ...generated, "entry.tsx": "changed" },
        "src/Tasks.tsx",
        true,
      ),
    ).toThrow();
    expect(() =>
      mergeAuthoringResult(
        base,
        { ...generated, "store.json": "changed" },
        "src/Tasks.tsx",
        true,
      ),
    ).toThrow();
    expect(() =>
      mergeAuthoringResult(
        base,
        {
          ...generated,
          "preview.json": generated["preview.json"].replace("Oak", "Ash"),
        },
        "src/Tasks.tsx",
        true,
      ),
    ).toThrow();
    expect(() =>
      mergeAuthoringResult(
        base,
        {
          ...generated,
          "preview.json": generated["preview.json"].replace("Tasks", "Changed"),
        },
        "src/Tasks.tsx",
        true,
      ),
    ).toThrow();
    expect(() =>
      mergeAuthoringResult(base, generated, "src/Missing.tsx", true),
    ).toThrow();
  });
  it("also locks standalone projects", () => {
    const { "original-source.json": _archive, ...standalone } = base;
    const result = mergeAuthoringResult(
      standalone,
      { ...generated, "entry.tsx": standalone["entry.tsx"] },
      "entry.tsx",
      true,
    );
    expect(result).toEqual({
      ...standalone,
      "preview.json": generated["preview.json"],
    });
  });
});
