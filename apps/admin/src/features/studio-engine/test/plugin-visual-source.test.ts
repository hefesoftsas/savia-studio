import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createPluginProject } from "../plugin-ide-project";
import { analyzeVisualSource } from "../plugin-visual-source-analysis";
import {
  applyVisualEdits,
  bindVisualAnalysis,
} from "../plugin-visual-source-edits";
import type { IdeFiles } from "../plugin-ide-project";

function inspect(files: IdeFiles) {
  return bindVisualAnalysis(files, analyzeVisualSource(files));
}

function tasksArchive(): IdeFiles {
  const directory = mkdtempSync(join(tmpdir(), "savia-visual-source-"));
  try {
    const artifact = join(directory, "tasks.zip");
    execFileSync(process.execPath, [
      resolve("../../scripts/pack-store-plugin.mjs"),
      "packages/plugin-example-tasks",
      "--output",
      artifact,
    ]);
    const extract = (path: string) =>
      execFileSync("unzip", ["-p", artifact, path], {
        encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024,
      });
    return {
      "entry.tsx": extract("dist/plugin.js"),
      "original-source.json": extract("src/original-source.json"),
      "savia-extension.json": extract("savia-extension.json"),
      "store.json": extract("store.json"),
      "preview.json": '{"collections":{},"settings":{}}',
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("visual source editing", () => {
  it("instruments only static starter labels and applies multiple literal edits safely", () => {
    const original = createPluginProject();
    const inspection = inspect(original);
    expect(inspection.targets.map((target) => target.tag)).toEqual([
      "h2",
      "button",
    ]);
    expect(inspection.files["entry.tsx"]).toContain("data-savia-visual=");
    expect(original["entry.tsx"]).not.toContain("data-savia-visual=");
    const [heading, button] = inspection.targets;
    const next = applyVisualEdits(original, inspection.targets, {
      [heading.id]: 'Mis tareas <hoy> & "mañana" 🌱',
      [button.id]: "Sumar una",
    });
    expect(next["entry.tsx"]).toContain(
      '{"Mis tareas <hoy> & \\"mañana\\" 🌱"}',
    );
    expect(next["entry.tsx"]).toContain('{"Sumar una"}');
    expect(next["entry.tsx"]).not.toContain("data-savia-visual=");
    expect(inspect(next).targets.map((target) => target.text)).toEqual([
      'Mis tareas <hoy> & "mañana" 🌱',
      "Sumar una",
    ]);
    expect(() =>
      applyVisualEdits(
        { ...original, "entry.tsx": original["entry.tsx"] + "\n" },
        inspection.targets,
        {},
      ),
    ).toThrow("source changed");
    expect(() =>
      applyVisualEdits(original, [...inspection.targets], {}),
    ).toThrow("source changed");
    expect(() =>
      applyVisualEdits(original, inspection.targets, { unknown: "x" }),
    ).toThrow("Unknown");
    expect(() =>
      applyVisualEdits(original, inspection.targets, {
        [heading.id]: "x".repeat(501),
      }),
    ).toThrow("500");
  });

  it("skips dynamic, repeated, spread, entity and invalid JSX", () => {
    const base = createPluginProject();
    const files = {
      ...base,
      "entry.tsx":
        "const x = <><p>{row.name}</p><p>Count: {count}</p><p {...props}>Spread</p><p>A &amp; B</p>{rows.map(r => <span>Repeated</span>)}<label>Safe</label></>;",
    };
    expect(inspect(files).targets.map((target) => target.text)).toEqual([
      "Safe",
    ]);
    expect(
      inspect({ ...base, "entry.tsx": "const x = <h1>Broken" }).targets,
    ).toEqual([]);
  });

  it("maps the real Tasks archive to its config without editing the shared renderer", () => {
    const original = tasksArchive();
    const before = JSON.parse(original["original-source.json"]!);
    const inspection = inspect(original);
    expect(
      inspection.targets.map(({ property, tag }) => [property, tag]),
    ).toEqual([
      ["title", "h1"],
      ["description", "p"],
      ["createLabel", "button"],
    ]);
    const instrumented = JSON.parse(inspection.files["original-source.json"]!);
    const shared = "packages/plugin-ui/src/workbench.tsx";
    const task = "packages/plugin-example-tasks/entry.tsx";
    expect(instrumented[shared].match(/data-savia-visual=/g)).toHaveLength(3);
    expect(instrumented[task]).toBe(before[task]);
    const changes = Object.fromEntries(
      inspection.targets.map((target) => [
        target.id,
        target.property + ' <&> "ñ"',
      ]),
    );
    const result = applyVisualEdits(original, inspection.targets, changes);
    const after = JSON.parse(result["original-source.json"]!);
    expect(after[shared]).toBe(before[shared]);
    expect(after[task]).toContain('title: "title <&> \\"ñ\\""');
    expect(after[task]).not.toContain("data-savia-visual=");
    expect(
      Object.keys(after).filter((key) => after[key] !== before[key]),
    ).toEqual([task]);
    expect(result["entry.tsx"]).toBe(original["entry.tsx"]);
    expect(() => applyVisualEdits(result, inspection.targets, changes)).toThrow(
      "source changed",
    );
  }, 60_000);

  it("finds a Workbench in another plugin module and rejects multiple instances", () => {
    const original = tasksArchive();
    const archive = JSON.parse(original["original-source.json"]!);
    const oldPath = "packages/plugin-example-tasks/entry.tsx";
    const newPath = "plugins/finance/components/Overview.tsx";
    const source = archive[oldPath]
      .replace("Workbench, type", "Workbench as Board, type")
      .replace("<Workbench ", "<Board ")
      .replace("const config:", "const settings:")
      .replace("config={config}", "config={settings}");
    delete archive[oldPath];
    archive[newPath] = source;
    const files = {
      ...original,
      "original-source.json": JSON.stringify(archive),
    };
    const inspection = inspect(files);
    expect(
      inspection.targets.map(({ file, property }) => [file, property]),
    ).toEqual([
      ["src/" + newPath, "title"],
      ["src/" + newPath, "description"],
      ["src/" + newPath, "createLabel"],
    ]);
    const edited = applyVisualEdits(files, inspection.targets, {
      [inspection.targets[0].id]: "Finance",
    });
    expect(JSON.parse(edited["original-source.json"]!)[newPath]).toContain(
      'title: "Finance"',
    );
    archive["plugins/finance/Other.tsx"] = source;
    expect(
      inspect({ ...files, "original-source.json": JSON.stringify(archive) })
        .targets,
    ).toEqual([]);
  }, 60_000);

  it("refuses dynamic or ambiguous Workbench config", () => {
    const original = tasksArchive();
    const archive = JSON.parse(original["original-source.json"]!);
    const path = "packages/plugin-example-tasks/entry.tsx";
    for (const replacement of [
      "title: getTitle()",
      'title: "A", title: "B"',
      '...props, title: "A"',
    ]) {
      const modified = {
        ...original,
        "original-source.json": JSON.stringify({
          ...archive,
          [path]: archive[path].replace('title: "Example Tasks"', replacement),
        }),
      };
      const targets = inspect(modified).targets;
      expect(targets.some((target) => target.property === "title")).toBe(false);
      if (!replacement.startsWith("title: getTitle"))
        expect(targets).toEqual([]);
    }
    for (const source of [
      archive[path].replace("const config:", "export const config:"),
      archive[path].replace(
        "const plugin =",
        'config.title = "Changed";\nconst plugin =',
      ),
      archive[path].replace(
        "function Screen({ savia }",
        "function Screen({ savia, Workbench }",
      ),
    ]) {
      expect(
        inspect({
          ...original,
          "original-source.json": JSON.stringify({
            ...archive,
            [path]: source,
          }),
        }).targets,
      ).toEqual([]);
    }
  }, 60_000);
});
