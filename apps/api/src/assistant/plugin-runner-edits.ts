import { z } from "@hono/zod-openapi";
import type {
  PluginAuthoringFiles,
  PluginRunnerEdit,
} from "@savia/studio-shared/plugin-authoring";

const fileSchema = z.enum([
  "entry.tsx",
  "savia-extension.json",
  "store.json",
  "preview.json",
]);
export const runnerEditResultSchema = z
  .object({
    message: z.string().min(1).max(2000),
    edits: z
      .array(
        z
          .object({
            file: fileSchema,
            find: z.string().min(1).max(12000),
            replace: z.string().max(24000),
          })
          .strict(),
      )
      .min(1)
      .max(12),
  })
  .strict();

const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

export function oversizedRunnerFile(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return Object.values(value).some(
    (file) =>
      typeof file === "string" &&
      new TextEncoder().encode(file).length > 100 * 1024,
  );
}

export const runnerFileLimitMessage =
  "A Companion Runner source file exceeds the 100 KiB authoring limit. Select a smaller source module.";

// Leave space for the completion envelope and JSON escaping in the Runner's
// 64 KiB result. The full reconstructed files never travel in the job result.
export function applyRunnerEdits(
  input: PluginAuthoringFiles,
  target: PluginRunnerEdit,
  value: unknown,
): { message: string; files: PluginAuthoringFiles } {
  const parsed = runnerEditResultSchema.safeParse(value);
  if (!parsed.success || bytes(value) > 30 * 1024)
    throw new Error(
      "Return a bounded list of exact edits within the Runner result limit.",
    );
  const changes = new Map<
    keyof PluginAuthoringFiles,
    Array<{ start: number; end: number; replace: string }>
  >();
  for (const edit of parsed.data.edits) {
    if (target.repairPreview && edit.file === "preview.json")
      throw new Error(
        "Keep the original preview.json and its checks unchanged during repair.",
      );
    if (target.path.startsWith("src/") && edit.file !== "entry.tsx")
      throw new Error(
        "Retained source edits may only change the selected module.",
      );
    if (edit.find === edit.replace)
      throw new Error("An edit must change its matching text.");
    const original = input[edit.file];
    const start = original.indexOf(edit.find);
    if (start < 0 || original.indexOf(edit.find, start + 1) >= 0)
      throw new Error(
        "Each find must match exactly once in its original file.",
      );
    const ranges = changes.get(edit.file) ?? [];
    const end = start + edit.find.length;
    if (ranges.some((range) => start < range.end && end > range.start))
      throw new Error("Edits must not overlap in the original file.");
    ranges.push({ start, end, replace: edit.replace });
    changes.set(edit.file, ranges);
  }
  const files = { ...input };
  for (const [file, ranges] of changes) {
    let content = input[file];
    for (const range of ranges.sort((a, b) => b.start - a.start))
      content =
        content.slice(0, range.start) +
        range.replace +
        content.slice(range.end);
    files[file] = content;
  }
  if (target.path.startsWith("src/"))
    validateRetainedModule(target.path, files["entry.tsx"]);
  return { message: parsed.data.message, files };
}

function validateRetainedModule(path: string, source: string) {
  if (/\.json$/.test(path)) {
    try {
      JSON.parse(source);
    } catch {
      throw new Error("The edited JSON module must be valid JSON.");
    }
    return;
  }
  // The client compiles the full retained source graph before preview. Imports
  // are resolved against that graph and its allowlist by the compiler.
  if (
    /\.svg$/.test(path) &&
    /<\s*(?:script|foreignObject)\b|\bon\w+\s*=|(?:href|src)\s*=\s*["']\s*(?:https?:|javascript:|\/\/)/i.test(
      source,
    )
  )
    throw new Error(
      "The edited SVG must not contain active content or remote references.",
    );
  if (
    /\.(?:tsx?|jsx?)$/.test(path) &&
    /\beval\s*\(|\b(?:new\s+)?Function\s*\(|\b(?:XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB)\b|document\.cookie|process\.(?:env|argv|exit|cwd)|\b(?:D1Database|R2Bucket|KVNamespace|DurableObjectNamespace)\b|\bfetch\s*\(/.test(
      source,
    )
  )
    throw new Error(
      "The edited module uses unsupported runtime or network APIs.",
    );
}
