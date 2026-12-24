import {
  parsePluginOriginalSourceFiles,
  pluginProjectFilesSchema,
} from "@savia/studio-shared/plugin-projects";
import type { IdeFiles } from "./plugin-ide-project";
import type {
  VisualAnalysis,
  VisualLocation,
  VisualStructureEdit,
  VisualStyle,
  VisualTarget,
} from "./plugin-visual-source-types";

type Snapshot = {
  files: IdeFiles;
  locations: Map<string, VisualLocation>;
  texts: Map<string, string>;
};
type Patch = { start: number; end: number; value: string };

// The array identity ties edits to a single inspection. Public target objects
// cannot redirect edits or grant capabilities.
const snapshots = new WeakMap<VisualTarget[], Snapshot>();

export function bindVisualAnalysis(files: IdeFiles, analysis: VisualAnalysis) {
  const locations = new Map<string, VisualLocation>();
  const texts = new Map<string, string>();
  for (const target of analysis.targets) {
    const location = analysis.ranges[target.id];
    if (!location || locations.has(target.id))
      throw new Error("Invalid visual inspection.");
    locations.set(target.id, structuredClone(location));
    texts.set(target.id, target.text);
  }
  snapshots.set(analysis.targets, { files: { ...files }, locations, texts });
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

function literal(value: string | number) {
  return JSON.stringify(value)
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function checkedStyle(style: VisualStyle): [string, string | number][] {
  if (!style || typeof style !== "object" || Array.isArray(style))
    throw new Error("Invalid visual style.");
  const entries = Object.entries(style);
  for (const [key, value] of entries) {
    if (key === "color" || key === "backgroundColor") {
      if (
        typeof value !== "string" ||
        !/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)
      )
        throw new Error("Visual colors must be hex values.");
    } else if (
      [
        "fontSize",
        "margin",
        "padding",
        "borderRadius",
        "width",
        "height",
      ].includes(key)
    ) {
      const max = key === "width" || key === "height" ? 4096 : 256;
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < (key === "fontSize" ? 1 : 0) ||
        value > max
      )
        throw new Error("Visual style length is out of bounds.");
    } else throw new Error("Unsupported visual style property.");
  }
  return entries;
}

function patchText(source: string, patches: Patch[]) {
  let end = source.length;
  let result = source;
  for (const patch of [...patches].sort(
    (a, b) => b.start - a.start || b.end - a.end,
  )) {
    if (patch.start < 0 || patch.end < patch.start || patch.end > end)
      throw new Error("Overlapping or invalid visual edits.");
    result =
      result.slice(0, patch.start) + patch.value + result.slice(patch.end);
    end = patch.start;
  }
  return result;
}

// Translate source boundaries after text and style edits, before a structural edit.
function offset(position: number, patches: Patch[]) {
  let shift = 0;
  for (const patch of patches) {
    if (position > patch.start && position < patch.end)
      throw new Error("Overlapping or invalid visual edits.");
    if (patch.end <= position)
      shift += patch.value.length - (patch.end - patch.start);
  }
  return position + shift;
}

/** Apply guarded edits from one still-current inspection. Styles are property deltas. */
export function applyVisualEdits(
  files: IdeFiles,
  targets: VisualTarget[],
  changes: Readonly<Record<string, string>>,
  styles: Readonly<Record<string, VisualStyle>> = {},
  operation?: VisualStructureEdit,
): IdeFiles {
  const snapshot = snapshots.get(targets);
  if (!snapshot || !sameFiles(files, snapshot.files))
    throw new Error("The source changed. Inspect the preview again.");

  const archive = files["original-source.json"];
  const modules =
    archive !== undefined ? parsePluginOriginalSourceFiles(archive) : undefined;
  const read = (file: string) => {
    const modulePath = file.startsWith("src/") ? file.slice(4) : undefined;
    const source =
      modules && modulePath && Object.hasOwn(modules, modulePath)
        ? modules[modulePath]
        : !modules && file === "entry.tsx"
          ? files["entry.tsx"]
          : undefined;
    if (source === undefined)
      throw new Error("The visual source is unavailable.");
    return source;
  };
  const location = (id: string) => {
    const found = snapshot.locations.get(id);
    if (!found) throw new Error("Unknown visual target.");
    return found;
  };
  const patches = new Map<string, Patch[]>();
  const add = (file: string, patch: Patch) => {
    const list = patches.get(file) ?? [];
    list.push(patch);
    patches.set(file, list);
  };
  for (const [id, value] of Object.entries(changes)) {
    const found = location(id);
    if (!found.text) throw new Error("Visual text is read only.");
    if (typeof value !== "string" || value.length > 500)
      throw new Error("Visual text must be at most 500 characters.");
    if (value === snapshot.texts.get(id)) continue;
    const text = found.text;
    const replacement = literal(value);
    add(found.file, {
      ...text,
      value: text.kind === "jsx" ? "{" + replacement + "}" : replacement,
    });
  }
  for (const [id, style] of Object.entries(styles)) {
    const found = location(id);
    const range = found.style;
    if (!range) throw new Error("Visual style is read only.");
    const entries = checkedStyle(style);
    if (!entries.length) continue;
    const values = entries.map(([key, value]) => key + ": " + literal(value));
    if (range.kind === "insert") {
      add(found.renderFile, {
        start: range.start,
        end: range.end,
        value: " style={{ " + values.join(", ") + " }}",
      });
      continue;
    }
    const source = read(found.renderFile);
    const original = source.slice(range.start, range.end);
    let replacement: string;
    if (range.wrap) {
      replacement = "{ ..." + original + ", " + values.join(", ") + " }";
    } else {
      const local: Patch[] = [];
      const missing: string[] = [];
      for (const [key, value] of entries) {
        const property = range.properties?.[key];
        if (property)
          local.push({
            start: property.start - range.start,
            end: property.end - range.start,
            value: literal(value),
          });
        else missing.push(key + ": " + literal(value));
      }
      if (missing.length) {
        const at = (range.appendAt ?? range.start + 1) - range.start;
        const hasProperties = at > 1;
        local.push({
          start: at,
          end: at,
          value: (hasProperties ? ", " : "") + missing.join(", "),
        });
      }
      replacement = patchText(original, local);
    }
    add(found.renderFile, {
      start: range.start,
      end: range.end,
      value: replacement,
    });
  }

  const updated = new Map<string, string>();
  for (const [file, list] of patches)
    updated.set(file, patchText(read(file), list));
  if (operation) {
    const sourceLocation = location(operation.id);
    const structure = sourceLocation.structure;
    if (!structure) throw new Error("Visual structure is read only.");
    const file = structure.file;
    const source = updated.get(file) ?? read(file);
    const list = patches.get(file) ?? [];
    const bounds = (item: NonNullable<VisualLocation["structure"]>) => ({
      start: offset(item.start, list),
      end: offset(item.end, list),
    });
    const from = bounds(structure);
    const node = source.slice(from.start, from.end);
    if (operation.kind === "delete") {
      updated.set(file, source.slice(0, from.start) + source.slice(from.end));
    } else if (operation.kind === "duplicate") {
      let clone = node;
      if (structure.binding && structure.cloneAt !== undefined) {
        const binding = structure.binding;
        const local = (position: number) => offset(position, list) - from.start;
        const value = changes[operation.id] ?? snapshot.texts.get(operation.id);
        if (value === undefined) throw new Error("Invalid visual binding.");
        clone = patchText(node, [
          {
            start: local(binding.start),
            end: local(binding.end),
            value: "{" + literal(value) + "}",
          },
          {
            start: local(structure.cloneAt),
            end: local(structure.cloneAt),
            value: ' data-savia-visual-copy="true"',
          },
        ]);
      }
      const lineStart = source.lastIndexOf("\n", from.start - 1) + 1;
      const indent = source.slice(lineStart, from.start);
      const gap = /^[ \t]*$/.test(indent) ? "\n" + indent : "";
      updated.set(
        file,
        source.slice(0, from.end) + gap + clone + source.slice(from.end),
      );
    } else if (operation.kind === "move") {
      if (operation.position !== "before" && operation.position !== "after")
        throw new Error("Invalid visual move.");
      const destination = location(operation.to).structure;
      if (
        !structure.group ||
        !destination ||
        destination.group !== structure.group ||
        destination.file !== file ||
        operation.id === operation.to
      )
        throw new Error(
          "Visual targets must be direct siblings in the same group.",
        );
      const members = [...snapshot.locations.entries()]
        .filter(
          ([, item]) =>
            item.structure?.group === structure.group &&
            item.structure?.file === file,
        )
        .map(([id, item]) => ({ id, ...bounds(item.structure!) }))
        .sort((a, b) => a.start - b.start);
      const index = members.findIndex((member) => member.id === operation.id);
      const dest = members.findIndex((member) => member.id === operation.to);
      if (index < 0 || dest < 0) throw new Error("Invalid visual move.");
      const pieces = members.map((member) =>
        source.slice(member.start, member.end),
      );
      const gaps = members
        .slice(1)
        .map((member, i) => source.slice(members[i].end, member.start));
      const [piece] = pieces.splice(index, 1);
      const reordered = members.filter((member) => member.id !== operation.id);
      const targetIndex = reordered.findIndex(
        (member) => member.id === operation.to,
      );
      pieces.splice(
        targetIndex + (operation.position === "after" ? 1 : 0),
        0,
        piece,
      );
      const block = pieces.map((part, i) => part + (gaps[i] ?? "")).join("");
      updated.set(
        file,
        source.slice(0, members[0].start) +
          block +
          source.slice(members[members.length - 1].end),
      );
    } else throw new Error("Invalid visual structure operation.");
  }

  const result = { ...files };
  for (const [file, source] of updated) {
    const modulePath = file.startsWith("src/") ? file.slice(4) : undefined;
    if (modules && modulePath && Object.hasOwn(modules, modulePath))
      modules[modulePath] = source;
    else if (!modules && file === "entry.tsx") result["entry.tsx"] = source;
    else throw new Error("The visual source is unavailable.");
  }
  if (modules && updated.size)
    result["original-source.json"] = JSON.stringify(modules);
  return pluginProjectFilesSchema.parse(result);
}
