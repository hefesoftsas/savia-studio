import { z } from "@hono/zod-openapi";
import type {
  PluginAuthoringFiles,
  PluginRunnerEdit,
} from "@savia/studio-shared/plugin-authoring";
import {
  appendPluginPreviewChecks,
  pluginPreviewChecksSchema,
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

// Companion's configured structured-output endpoint does not accept nested
// discriminated unions. Keep one strict wire shape and validate its decoded
// form against the same preview schema used by the editor and runtime.
export const runnerChecksResultSchema = z
  .object({
    message: z.string().min(1).max(2000),
    checks: z
      .array(
        z
          .object({
            name: z.string().min(1).max(80),
            steps: z
              .array(
                z
                  .object({
                    action: z.enum([
                      "click",
                      "fill",
                      "expectText",
                      "expectRowCount",
                    ]),
                    testId: z.string().min(1).max(64),
                    value: z.string().max(160),
                  })
                  .strict(),
              )
              .min(1)
              .max(8),
          })
          .strict(),
      )
      .min(1)
      .max(8),
  })
  .strict();

function decodeRunnerChecks(
  input: z.infer<typeof runnerChecksResultSchema>["checks"],
) {
  const decoded = input.map((check) => ({
    name: check.name,
    steps: check.steps.map(({ action, testId, value }) => {
      if (action === "click" && value === "") return { action, testId };
      if (action === "fill") return { action, testId, value };
      if (action === "expectText") return { action, testId, text: value };
      if (action === "expectRowCount" && /^(0|[1-9][0-9]{0,3})$/.test(value))
        return { action, testId, count: Number(value) };
      throw new Error(
        "Use an empty value for clicks and a decimal row count for table checks.",
      );
    }),
  }));
  const parsed = pluginPreviewChecksSchema.safeParse(decoded);
  if (!parsed.success) throw new Error("Return valid, bounded preview steps.");
  return parsed.data;
}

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

export function applyRunnerChecks(
  input: PluginAuthoringFiles,
  target: PluginRunnerEdit,
  value: unknown,
): { message: string; files: PluginAuthoringFiles } {
  const parsed = runnerChecksResultSchema.safeParse(value);
  if (!target.generateChecks || !parsed.success || bytes(value) > 30 * 1024)
    throw new Error("Return only a message and bounded declarative checks.");
  const checks = decodeRunnerChecks(parsed.data.checks);
  if (!target.testTargets) {
    for (const check of checks)
      for (const step of check.steps)
        if (
          !quotedTestId(step.testId).some((literal) =>
            input["entry.tsx"].includes(literal),
          )
        )
          throw new Error(
            "Use test IDs present in the supplied source or provide preview test targets.",
          );
  }
  return {
    message: parsed.data.message,
    files: {
      ...input,
      "preview.json": appendPluginPreviewChecks(
        input["preview.json"],
        checks,
        target.testTargets,
      ),
    },
  };
}

function quotedTestId(id: string) {
  return [JSON.stringify(id), `'${id}'`, "`" + id + "`"];
}

function readChecks(preview: string) {
  try {
    const fixture: unknown = JSON.parse(preview);
    if (fixture && typeof fixture === "object" && "checks" in fixture) {
      const parsed = pluginPreviewChecksSchema.safeParse(fixture.checks);
      if (parsed.success) return parsed.data;
    }
  } catch {
    // An incomplete draft can still be repaired by a focused edit.
  }
  return [];
}

function preserveChecks(before: string, after: string) {
  const original = readChecks(before);
  const updated = readChecks(after);
  if (
    JSON.stringify(original) !==
    JSON.stringify(updated.slice(0, original.length))
  )
    throw new Error("Existing preview checks cannot be removed or weakened.");
}

// Leave space for the completion envelope and JSON escaping in the Runner's
// 64 KiB result. The full reconstructed files never travel in the job result.
export function applyRunnerEdits(
  input: PluginAuthoringFiles,
  target: PluginRunnerEdit,
  value: unknown,
): { message: string; files: PluginAuthoringFiles } {
  if (target.generateChecks)
    throw new Error("Check generation cannot edit source or fixture files.");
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
    if (target.repairPreview && edit.file !== "entry.tsx")
      throw new Error(
        "Keep the original preview.json and other files unchanged during repair.",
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
  if (changes.has("preview.json"))
    preserveChecks(input["preview.json"], files["preview.json"]);
  if (changes.has("entry.tsx")) {
    const checks = readChecks(input["preview.json"]);
    const ids = new Set(
      checks.flatMap((check) => check.steps.map((step) => step.testId)),
    );
    for (const id of ids) {
      // Preserve identifiers present in the selected module, including quoted
      // IDs in retained modules. Runtime verification checks behavior itself.
      const quoted = quotedTestId(id);
      if (
        quoted.some((literal) => input["entry.tsx"].includes(literal)) &&
        !quoted.some((literal) => files["entry.tsx"].includes(literal))
      )
        throw new Error(
          "Source edits must preserve the original preview test IDs.",
        );
    }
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
