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
      "section",
      "h2",
      "p",
      "button",
    ]);
    expect(inspection.files["entry.tsx"]).toContain("data-savia-visual=");
    expect(original["entry.tsx"]).not.toContain("data-savia-visual=");
    const heading = inspection.targets.find((target) => target.tag === "h2")!;
    const button = inspection.targets.find(
      (target) => target.tag === "button",
    )!;
    const next = applyVisualEdits(original, inspection.targets, {
      [heading.id]: 'Mis tareas <hoy> & "mañana" 🌱',
      [button.id]: "Sumar una",
    });
    expect(next["entry.tsx"]).toContain(
      '{"Mis tareas <hoy> & \\"mañana\\" 🌱"}',
    );
    expect(next["entry.tsx"]).toContain('{"Sumar una"}');
    expect(next["entry.tsx"]).not.toContain("data-savia-visual=");
    expect(
      inspect(next)
        .targets.filter((target) => target.textEditable !== false)
        .map((target) => target.text),
    ).toEqual(['Mis tareas <hoy> & "mañana" 🌱', "Sumar una"]);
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
    const targets = inspect(files).targets;
    expect(
      targets
        .filter((target) => target.textEditable !== false)
        .map((target) => target.text),
    ).toEqual(["Safe"]);
    expect(
      targets.filter((target) => target.textEditable === false),
    ).toHaveLength(3);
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
      [undefined, "table"],
    ]);
    const instrumented = JSON.parse(inspection.files["original-source.json"]!);
    const shared = "packages/plugin-ui/src/workbench.tsx";
    const task = "packages/plugin-example-tasks/entry.tsx";
    expect(instrumented[shared].match(/data-savia-visual=/g)).toHaveLength(4);
    expect(instrumented[task]).toBe(before[task]);
    const changes = Object.fromEntries(
      inspection.targets
        .filter((target) => target.property)
        .map((target) => [target.id, target.property + ' <&> "ñ"']),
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
      .replace("  Workbench,", "  Workbench as Board,")
      .replace("<Workbench ", "<Board ")
      .replace("const config:", "const settings:")
      .replace(
        "localizeWorkbenchConfig(config,",
        "localizeWorkbenchConfig(settings,",
      );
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
      ["src/" + newPath, undefined],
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

  it("requires an immutable localized binding and recognizes the hosted Workbench", () => {
    const original = tasksArchive();
    const archive = JSON.parse(original["original-source.json"]!);
    const entry = "packages/plugin-example-tasks/entry.tsx";
    const renderer = "packages/plugin-ui/src/workbench.tsx";
    const source = archive[entry] as string;
    for (const changed of [
      source.replace("[locale]", "[]"),
      source.replace(
        "config, locale, messages",
        "config, locale, getMessages()",
      ),
      source.replace("savia.i18n?.locale", "getLocale()"),
      source.replace("const messages = {", "const messages = { ...other,"),
      source.replace(
        "const plugin =",
        'config.title = "Changed";\nconst plugin =',
      ),
      source.replace('from "react"', 'from "other"'),
      source.replace('from "@savia/plugin-ui";', 'from "other";'),
    ]) {
      expect(changed).not.toBe(source);
      expect(
        inspect({
          ...original,
          "original-source.json": JSON.stringify({
            ...archive,
            [entry]: changed,
          }),
        }).targets,
      ).toEqual([]);
    }
    const hosted = `
      import { PluginButton } from "./button";
      import { useWorkbenchMessages } from "./localization";
      function WorkbenchList({ config }) {
        const t = useWorkbenchMessages(config.messages);
        const createButton = <PluginButton action="add" type="button">{t(config.createLabel)}</PluginButton>;
        return <section><h1>{t(config.title)}</h1>
          {config.description && <p>{t(config.description)}</p>}
          {createButton}<table role="table"></table></section>;
      }
    `;
    const files = {
      ...original,
      "original-source.json": JSON.stringify({
        ...archive,
        [renderer]: hosted,
      }),
    };
    const inspection = inspect(files);
    expect(
      inspection.targets.map(({ property, tag }) => [property, tag]),
    ).toEqual([
      ["title", "h1"],
      ["description", "p"],
      ["createLabel", "button"],
      [undefined, "table"],
    ]);
    expect(inspection.files["original-source.json"]).toContain("PluginButton");
    const edited = applyVisualEdits(files, inspection.targets, {
      [inspection.targets[0].id]: "Edited title",
    });
    expect(JSON.parse(edited["original-source.json"]!)[entry]).toContain(
      'title: "Edited title"',
    );
    expect(JSON.parse(edited["original-source.json"]!)[renderer]).toBe(hosted);
  }, 60_000);
});

describe("visual styles and structure", () => {
  it("preserves dynamic style expressions and unrelated properties", () => {
    const files = {
      ...createPluginProject(),
      "entry.tsx":
        "const x = <div><p style={{ color: theme.color, opacity: state.opacity }}>One</p><p style={{ ...theme.style, width: size }}>Two</p></div>;",
    };
    const inspection = inspect(files);
    const [one, two] = inspection.targets.filter(
      (target) => target.tag === "p",
    );
    expect(one.style).toEqual({});
    expect(one.group).toBe(two.group);
    const next = applyVisualEdits(
      files,
      inspection.targets,
      { [one.id]: "Edited" },
      {
        [one.id]: { color: "#aabbcc", fontSize: 20 },
        [two.id]: { width: 320, backgroundColor: "#123" },
      },
    );
    expect(next["entry.tsx"]).toContain(
      'color: "#aabbcc", opacity: state.opacity',
    );
    expect(next["entry.tsx"]).toContain("...{ ...theme.style, width: size }");
    expect(next["entry.tsx"]).toContain('{"Edited"}');
    const after = inspect(next);
    expect(
      after.targets
        .filter((target) => target.tag === "p")
        .map((target) => target.style),
    ).toEqual([
      { color: "#aabbcc", fontSize: 20 },
      { width: 320, backgroundColor: "#123" },
    ]);
    expect(() =>
      applyVisualEdits(
        files,
        inspection.targets,
        {},
        { [one.id]: { color: "red" } },
      ),
    ).toThrow("hex");
    expect(() =>
      applyVisualEdits(
        files,
        inspection.targets,
        {},
        { [one.id]: { width: 4097 } },
      ),
    ).toThrow("bounds");
    expect(() =>
      applyVisualEdits(
        files,
        inspection.targets,
        {},
        { [one.id]: { fontSize: NaN } },
      ),
    ).toThrow("bounds");
    expect(() =>
      applyVisualEdits(
        files,
        inspection.targets,
        {},
        { [one.id]: { padding: -1 } },
      ),
    ).toThrow("bounds");
    expect(() =>
      applyVisualEdits(
        files,
        inspection.targets,
        {},
        { [one.id]: { position: "fixed" } as never },
      ),
    ).toThrow("Unsupported");
  });

  it("reorders only contiguous safe siblings and preserves simultaneous edits", () => {
    const files = {
      ...createPluginProject(),
      "entry.tsx":
        'const x = <><p>One</p>\n<p>Two</p>\n<p>Three</p><p key="x">Unsafe</p><p>Four</p></>;',
    };
    const inspection = inspect(files);
    const [one, two, three, unsafe, four] = inspection.targets;
    expect(one.group).toBeTruthy();
    expect(two.group).toBe(one.group);
    expect(three.group).toBe(one.group);
    expect(unsafe.canDuplicate).toBeUndefined();
    expect(four.group).toBeUndefined();
    const moved = applyVisualEdits(
      files,
      inspection.targets,
      { [three.id]: "Last" },
      {
        [three.id]: { color: "#123456" },
      },
      { kind: "move", id: three.id, to: one.id, position: "before" },
    );
    expect(inspect(moved).targets.map((target) => target.text)).toEqual([
      "Last",
      "One",
      "Two",
      "Unsafe",
      "Four",
    ]);
    expect(() =>
      applyVisualEdits(
        files,
        inspection.targets,
        {},
        {},
        {
          kind: "move",
          id: one.id,
          to: four.id,
          position: "after",
        },
      ),
    ).toThrow("direct siblings");
    expect(() =>
      applyVisualEdits(
        files,
        inspection.targets,
        {},
        {},
        {
          kind: "duplicate",
          id: unsafe.id,
        },
      ),
    ).toThrow("read only");
    // Mutating public capabilities cannot grant permission.
    unsafe.canDelete = true;
    expect(() =>
      applyVisualEdits(
        files,
        inspection.targets,
        {},
        {},
        {
          kind: "delete",
          id: unsafe.id,
        },
      ),
    ).toThrow("read only");
    const duplicated = applyVisualEdits(
      files,
      inspection.targets,
      { [one.id]: "Copy" },
      {},
      {
        kind: "duplicate",
        id: one.id,
      },
    );
    const copies = inspect(duplicated);
    expect(copies.targets.slice(0, 2).map((target) => target.text)).toEqual([
      "Copy",
      "Copy",
    ]);
    const deleted = applyVisualEdits(
      duplicated,
      copies.targets,
      {},
      {},
      {
        kind: "delete",
        id: copies.targets[1].id,
      },
    );
    expect(inspect(deleted).targets.map((target) => target.text)).toEqual([
      "Copy",
      "Two",
      "Three",
      "Unsafe",
      "Four",
    ]);
  });

  it("keeps dynamic text read only and rejects unsafe style attributes", () => {
    const files = {
      ...createPluginProject(),
      "entry.tsx":
        "const x = <section><p>{value}</p><p {...props}>Spread</p><p style={dynamic}>Style</p>{rows.map(row => <p>Repeat</p>)}</section>;",
    };
    const inspection = inspect(files);
    const dynamic = inspection.targets.find(
      (target) => target.tag === "p" && target.textEditable === false,
    )!;
    const styled = inspection.targets.find(
      (target) => target.text === "Style",
    )!;
    expect(dynamic.style).toEqual({});
    expect(dynamic.canDelete).toBeUndefined();
    expect(styled.style).toBeUndefined();
    expect(() =>
      applyVisualEdits(files, inspection.targets, { [dynamic.id]: "No" }),
    ).toThrow("read only");
    expect(() =>
      applyVisualEdits(
        files,
        inspection.targets,
        {},
        { [styled.id]: { color: "#fff" } },
      ),
    ).toThrow("read only");
    expect(inspection.targets.some((target) => target.text === "Repeat")).toBe(
      false,
    );
  });

  it("skips locally repeated components and clears style values hidden by spreads", () => {
    const files = {
      ...createPluginProject(),
      "entry.tsx":
        'function Row() { return <p>Repeated</p>; } const x = <><Row/><Row/><p style={{ color: "#abc", ...theme }}>Single</p></>;',
    };
    const inspection = inspect(files);
    expect(inspection.targets.map((target) => target.text)).toEqual(["Single"]);
    expect(inspection.targets[0].style).toEqual({});
    const next = applyVisualEdits(
      files,
      inspection.targets,
      {},
      {
        [inspection.targets[0].id]: { color: "#123" },
      },
    );
    expect(inspect(next).targets[0].style).toEqual({ color: "#123" });
  });

  it("edits the private Tasks graph through duplicate, move, delete and table focus", () => {
    const original = tasksArchive();
    const archive = JSON.parse(original["original-source.json"]!);
    const renderer = "packages/plugin-ui/src/workbench.tsx";
    const entry = "packages/plugin-example-tasks/entry.tsx";
    archive[renderer] = archive[renderer].replace(
      "<table>",
      '<table data-testid="records-table">',
    );
    const files = {
      ...original,
      "original-source.json": JSON.stringify(archive),
    };
    const initial = inspect(files);
    const title = initial.targets.find(
      (target) => target.property === "title",
    )!;
    const description = initial.targets.find(
      (target) => target.property === "description",
    )!;
    const table = initial.targets.find((target) => target.tag === "table")!;
    expect(title.group).toBeTruthy();
    expect(title.group).toBe(description.group);
    expect(table.file).toBe("src/" + entry);
    expect(table.textEditable).toBe(false);
    expect(archive[entry].split("\n")[table.line - 1]).toContain("columns:");
    expect(table.style).toEqual({});
    const first = applyVisualEdits(
      files,
      initial.targets,
      { [title.id]: "My tasks" },
      {
        [title.id]: { color: "#123456", fontSize: 32 },
        [table.id]: { width: 640 },
      },
      { kind: "duplicate", id: title.id },
    );
    const firstArchive = JSON.parse(first["original-source.json"]!);
    expect(firstArchive[entry]).toContain('title: "My tasks"');
    expect(firstArchive[renderer]).toContain('data-testid="records-table"');
    expect(firstArchive[renderer]).toContain("width: 640");
    expect(firstArchive[renderer]).toContain('data-savia-visual-copy="true"');
    expect(firstArchive[renderer]).not.toContain("data-savia-visual=");
    const second = inspect(first);
    const originalTitle = second.targets.find(
      (target) => target.property === "title",
    )!;
    const copy = second.targets.find(
      (target) => target.text === "My tasks" && !target.property,
    )!;
    const desc = second.targets.find(
      (target) => target.property === "description",
    )!;
    expect(copy.group).toBe(originalTitle.group);
    expect(copy.style).toEqual({ color: "#123456", fontSize: 32 });
    const moved = applyVisualEdits(
      first,
      second.targets,
      { [copy.id]: "Independent" },
      {
        [copy.id]: { backgroundColor: "#abc" },
      },
      { kind: "move", id: desc.id, to: originalTitle.id, position: "before" },
    );
    const third = inspect(moved);
    const copyAgain = third.targets.find(
      (target) => target.text === "Independent",
    )!;
    const descAgain = third.targets.find(
      (target) => target.property === "description",
    )!;
    expect(copyAgain.style?.backgroundColor).toBe("#abc");
    const deleted = applyVisualEdits(
      moved,
      third.targets,
      {},
      {},
      { kind: "delete", id: descAgain.id },
    );
    const final = inspect(deleted);
    expect(
      final.targets.some((target) => target.property === "description"),
    ).toBe(false);
    expect(final.targets.some((target) => target.text === "Independent")).toBe(
      true,
    );
    const finalArchive = JSON.parse(deleted["original-source.json"]!);
    expect(finalArchive[entry]).toContain(
      'description: "Create and manage tasks in this workspace."',
    );
    expect(finalArchive[entry]).toContain('title: "My tasks"');
    expect(original["entry.tsx"]).toBe(deleted["entry.tsx"]);
  }, 60_000);
});

describe("static layout blocks", () => {
  it("moves and duplicates whole blocks without detaching their editable children", () => {
    const files = {
      ...createPluginProject(),
      "entry.tsx":
        'const view=<main><article className="card"><h2>Title A</h2><p>Body A</p></article><article><h2>Title B</h2><p>Body B</p></article></main>;',
    };
    const { targets } = inspect(files);
    const cards = targets.filter((item) => item.tag === "article");
    expect(cards).toHaveLength(2);
    expect(cards[0].group).toBeTruthy();
    expect(cards[0].group).toBe(cards[1].group);
    const title = targets.find((item) => item.text === "Title A")!;
    expect(title.parentId).toBe(cards[0].id);
    expect(title.group).not.toBe(cards[0].group);
    const moved = applyVisualEdits(
      files,
      targets,
      { [title.id]: "New A" },
      { [cards[0].id]: { padding: 12 } },
      { kind: "move", id: cards[0].id, to: cards[1].id, position: "after" },
    );
    expect(moved["entry.tsx"]).toMatch(
      /Title B.*Body B.*padding: 12.*New A.*Body A/,
    );
    const duplicate = applyVisualEdits(
      files,
      targets,
      {},
      {},
      { kind: "duplicate", id: cards[1].id },
    );
    expect(duplicate["entry.tsx"].match(/Body B/g)).toHaveLength(2);
    const again = inspect(duplicate);
    const last = again.targets.filter((item) => item.tag === "article").at(-1)!;
    const removed = applyVisualEdits(
      duplicate,
      again.targets,
      {},
      {},
      { kind: "delete", id: last.id },
    );
    expect(removed).toEqual(files);
  });
  it("keeps root expressions, dynamic children and interactive subtrees out of structural editing", () => {
    const files = {
      ...createPluginProject(),
      "entry.tsx":
        'const root=<p>Single</p>; const x=<><article><button onClick={save}>Save</button></article><section><p>{count}</p></section><aside><span id="once">Unique</span></aside>{flag && <p>Conditional</p>}</>;',
    };
    const { targets } = inspect(files);
    expect(targets.length).toBeGreaterThan(3);
    expect(targets.every((item) => !item.canDelete && !item.canDuplicate)).toBe(
      true,
    );
  });
});
