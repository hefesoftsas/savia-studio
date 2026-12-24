import {
  draftPatchSchema,
  type DraftPatch,
  type DraftSplice as Change,
} from "./plugin-draft-patch-schema";
export { draftPatchSchema, type DraftPatch } from "./plugin-draft-patch-schema";
import {
  parsePluginOriginalSourceFiles,
  PLUGIN_PROJECT_MAX_BYTES,
  pluginProjectFilesSchema,
  type PluginProjectFiles,
} from "./plugin-projects";

const encoder = new TextEncoder();
const archive = "original-source.json";

/** Digest the schema-ordered source, independent of database JSON key order. */
export async function fingerprint(files: PluginProjectFiles) {
  return digestValidated(pluginProjectFilesSchema.parse(files));
}

async function digestValidated(files: PluginProjectFiles) {
  const bytes = encoder.encode(JSON.stringify(files));
  if (bytes.length > PLUGIN_PROJECT_MAX_BYTES)
    throw new Error("Draft exceeds the project size limit.");
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function canSplit(before: PluginProjectFiles, after: PluginProjectFiles) {
  if (!before[archive] || !after[archive]) return false;
  const left = parsePluginOriginalSourceFiles(before[archive]);
  const right = parsePluginOriginalSourceFiles(after[archive]);
  // Preserve whitespace, escaping and file order exactly. Unusual serializers
  // or a key reorder get a lossless text edit of the archive instead.
  if (
    JSON.stringify(left) !== before[archive] ||
    JSON.stringify(right) !== after[archive]
  )
    return false;
  const targetOrder = Object.keys(right);
  const order = [
    ...Object.keys(left).filter((key) => Object.hasOwn(right, key)),
    ...targetOrder.filter((key) => !Object.hasOwn(left, key)),
  ];
  return order.every((key, i) => key === targetOrder[i]);
}

export function draftEntries(files: PluginProjectFiles, modules: boolean) {
  const entries = new Map<string, string>(Object.entries(files));
  if (files[archive] === undefined) entries.delete(archive);
  if (modules) {
    if (!files[archive]) throw new Error("Missing source archive.");
    entries.delete(archive);
    for (const [path, content] of Object.entries(
      parsePluginOriginalSourceFiles(files[archive]),
    ))
      entries.set("src/" + path, content);
  }
  return entries;
}

export function commonPrefixLength(a: string, b: string) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  return start;
}

function editsFor(a: string, b: string): Change[] {
  const start = commonPrefixLength(a, b);
  let end = a.length,
    nextEnd = b.length;
  while (end > start && nextEnd > start && a[end - 1] === b[nextEnd - 1]) {
    end--;
    nextEnd--;
  }
  const removed = a.slice(start, end);
  const inserted = b.slice(start, nextEnd);
  const single: Change[] = [[start, removed.length, inserted]];
  // Bound the line diff on rewrites and minified bundles. A single splice
  // still skips the common prefix and suffix and preserves trailing newlines.
  if (Math.max(removed.length, inserted.length) < 80) return single;
  if (!removed || !inserted) return single;
  const left = removed.split(/(?<=\n)/, 8193);
  const right = inserted.split(/(?<=\n)/, 8193);
  if (left.length > 8192 || right.length > 8192) return single;

  // Match unchanged lines in order. Per-line queues avoid quadratic scans
  // (including files with thousands of identical lines) in Workers and UI.
  const offsets = new Map<string, { positions: number[]; index: number }>();
  let position = 0;
  for (const line of right) {
    const queue = offsets.get(line) ?? { positions: [], index: 0 };
    queue.positions.push(position);
    offsets.set(line, queue);
    position += line.length;
  }
  const changes: Change[] = [];
  let from = 0,
    to = 0;
  position = 0;
  for (const line of left) {
    const queue = offsets.get(line);
    if (queue) {
      while (queue.positions[queue.index] < to) queue.index++;
      const match = queue.positions[queue.index];
      if (match !== undefined) {
        if (position !== from || match !== to)
          changes.push([
            start + from,
            position - from,
            inserted.slice(to, match),
          ]);
        if (changes.length >= 128) return single;
        from = position + line.length;
        to = match + line.length;
        queue.index++;
      }
    }
    position += line.length;
  }
  if (from !== removed.length || to !== inserted.length)
    changes.push([start + from, removed.length - from, inserted.slice(to)]);
  return changes.length &&
    encoder.encode(JSON.stringify(changes)).length <
      encoder.encode(JSON.stringify(single)).length
    ? changes
    : single;
}

export async function createDraftPatch(
  before: PluginProjectFiles,
  after: PluginProjectFiles,
): Promise<DraftPatch> {
  const [base, target] = await Promise.all([
    fingerprint(before),
    fingerprint(after),
  ]);
  const modules = canSplit(before, after);
  const a = draftEntries(before, modules),
    b = draftEntries(after, modules);
  const edits: DraftPatch["edits"] = [];
  for (const file of new Set([...a.keys(), ...b.keys()])) {
    const old = a.get(file),
      next = b.get(file);
    if (old === next) continue;
    edits.push({
      file,
      changes: next === undefined ? null : editsFor(old ?? "", next),
    });
  }
  return { format: "savia.draft-diff.v1", base, target, modules, edits };
}

export async function applyDraftPatch(
  before: PluginProjectFiles,
  input: unknown,
): Promise<PluginProjectFiles> {
  return applyDraftPatches(before, [input]);
}

/** Verify every link while hashing and validating each intermediate file set only once. */
export async function applyDraftPatches(
  before: PluginProjectFiles,
  inputs: Iterable<unknown> | AsyncIterable<unknown>,
  expectedBase?: string,
): Promise<PluginProjectFiles> {
  let files = pluginProjectFilesSchema.parse(before);
  let hash = await digestValidated(files);
  if (expectedBase !== undefined && hash !== expectedBase)
    throw new Error("Invalid base digest.");
  for await (const input of inputs) {
    const patch = draftPatchSchema.parse(input);
    if (hash !== patch.base) throw new Error("Wrong base revision.");
    files = applyEdits(files, patch);
    hash = await digestValidated(files);
    if (hash !== patch.target)
      throw new Error(
        "Reconstructed revision does not match the expected content.",
      );
  }
  return files;
}

function applyEdits(
  before: PluginProjectFiles,
  patch: DraftPatch,
): PluginProjectFiles {
  const entries = draftEntries(before, patch.modules);
  const seen = new Set<string>();
  for (const { file, changes } of patch.edits) {
    if (seen.has(file) || (patch.modules && file === archive))
      throw new Error("Duplicate or conflicting file edit.");
    seen.add(file);
    if (changes === null) {
      if (!entries.delete(file))
        throw new Error("Cannot delete a missing file.");
      continue;
    }
    const source = entries.get(file) ?? "";
    let at = 0,
      result = "";
    for (const [start, length, insert] of changes) {
      if (start < at || start + length > source.length)
        throw new Error("Overlapping or out-of-range edit.");
      result += source.slice(at, start) + insert;
      at = start + length;
    }
    entries.set(file, result + source.slice(at));
  }
  if (patch.modules) {
    const modules = new Map<string, string>();
    for (const [path, text] of entries) {
      if (!path.startsWith("src/")) continue;
      modules.set(path.slice(4), text);
      entries.delete(path);
    }
    entries.set(archive, JSON.stringify(Object.fromEntries(modules)));
  }
  return pluginProjectFilesSchema.parse(Object.fromEntries(entries));
}
