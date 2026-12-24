import {
  parsePluginOriginalSourceFiles,
  pluginProjectFilesSchema,
} from "@savia/studio-shared/plugin-projects";
import type { IdeFiles } from "./plugin-ide-project";
import type {
  VisualAnalysis,
  VisualRange,
  VisualTarget,
} from "./plugin-visual-source-types";

type EditLocation = { file: string; text: string; range: VisualRange };
type Snapshot = { files: IdeFiles; locations: Map<string, EditLocation> };

// The array identity ties edits to a single inspection. The public target objects
// contain no source offsets and cannot redirect an edit to a different file.
const snapshots = new WeakMap<VisualTarget[], Snapshot>();

export function bindVisualAnalysis(files: IdeFiles, analysis: VisualAnalysis) {
  const locations = new Map<string, EditLocation>();
  for (const target of analysis.targets) {
    const range = analysis.ranges[target.id];
    if (!range || locations.has(target.id))
      throw new Error("Invalid visual inspection.");
    locations.set(target.id, {
      file: target.file,
      text: target.text,
      range: { ...range },
    });
  }
  snapshots.set(analysis.targets, { files: { ...files }, locations });
  return { targets: analysis.targets, files: analysis.files };
}

function sameFiles(a: IdeFiles, b: IdeFiles) {
  const left = Object.entries(a);
  return (
    left.length === Object.keys(b).length &&
    left.every(
      ([key, value]) =>
        Object.hasOwn(b, key) && b[key as keyof IdeFiles] === value,
    )
  );
}

/** Apply only literal replacements from the same, still-current inspection. */
export function applyVisualEdits(
  files: IdeFiles,
  targets: VisualTarget[],
  changes: Readonly<Record<string, string>>,
): IdeFiles {
  const snapshot = snapshots.get(targets);
  if (!snapshot || !sameFiles(files, snapshot.files))
    throw new Error("The source changed. Inspect the preview again.");

  const archive = files["original-source.json"];
  const modules =
    archive !== undefined ? parsePluginOriginalSourceFiles(archive) : undefined;
  const edits = new Map<string, { range: VisualRange; value: string }[]>();
  for (const [id, value] of Object.entries(changes)) {
    const location = snapshot.locations.get(id);
    if (!location) throw new Error("Unknown visual target.");
    if (typeof value !== "string" || value.length > 500)
      throw new Error("Visual text must be at most 500 characters.");
    if (value === location.text) continue;
    const { file, range } = location;
    const list = edits.get(file) ?? [];
    list.push({ range, value });
    edits.set(file, list);
  }

  if (!edits.size) return { ...files };
  const result = { ...files };
  for (const [file, replacements] of edits) {
    const modulePath = file.startsWith("src/") ? file.slice(4) : undefined;
    const source =
      modules && modulePath && Object.hasOwn(modules, modulePath)
        ? modules[modulePath]
        : !modules && file === "entry.tsx"
          ? files["entry.tsx"]
          : undefined;
    if (source === undefined)
      throw new Error("The visual source is unavailable.");
    let updated = source;
    let previousStart = source.length;
    for (const { range, value } of replacements.sort(
      (a, b) => b.range.start - a.range.start,
    )) {
      if (
        range.start < 0 ||
        range.end > previousStart ||
        range.start >= range.end
      )
        throw new Error("Overlapping or invalid visual edits.");
      const literal = JSON.stringify(value)
        .replaceAll("\u2028", "\\u2028")
        .replaceAll("\u2029", "\\u2029");
      const replacement = range.kind === "jsx" ? "{" + literal + "}" : literal;
      updated =
        updated.slice(0, range.start) + replacement + updated.slice(range.end);
      previousStart = range.start;
    }
    if (modules && modulePath) modules[modulePath] = updated;
    else result["entry.tsx"] = updated;
  }
  if (modules) result["original-source.json"] = JSON.stringify(modules);
  return pluginProjectFilesSchema.parse(result);
}
