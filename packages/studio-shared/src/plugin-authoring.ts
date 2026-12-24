import { z } from "zod";

const MAX_FILE_BYTES = 100 * 1024;
const MAX_TOTAL_REQUEST_BYTES = 512 * 1024;

const authoringFileSchema = z
  .string()
  .max(MAX_FILE_BYTES)
  .refine(
    (value) => new TextEncoder().encode(value).byteLength <= MAX_FILE_BYTES,
    { message: "File exceeds the 100 KB authoring limit" },
  );

export const pluginAuthoringFilesSchema = z
  .object({
    "entry.tsx": authoringFileSchema,
    "savia-extension.json": authoringFileSchema,
    "store.json": authoringFileSchema,
    "preview.json": authoringFileSchema,
  })
  .strict();

export type PluginAuthoringFiles = z.infer<typeof pluginAuthoringFilesSchema>;

// Retained source paths use the same canonical workspace-relative convention
// as plugin projects. Binary assets cannot be edited through the Runner.
export const pluginRunnerEditPathSchema = z
  .string()
  .max(240)
  .refine((path) => {
    if (path === "entry.tsx") return true;
    if (!path.startsWith("src/")) return false;
    const source = path.slice(4);
    return (
      !/[\u0000-\u001f\u007f?#]/.test(source) &&
      /\.(?:tsx?|jsx?|css|json|svg)$/.test(source) &&
      source
        .split("/")
        .every(
          (part) =>
            !!part &&
            part !== "." &&
            part !== ".." &&
            !/[\\:]/.test(part) &&
            !["__proto__", "prototype", "constructor"].includes(
              part.replace(/\.[^.]*$/, ""),
            ),
        )
    );
  }, "Expected a canonical editable plugin source path");

const previewTestIdSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
export const pluginRunnerTestTargetSchema = z
  .object({
    testId: previewTestIdSchema,
    tag: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/),
  })
  .strict();

export const pluginRunnerEditSchema = z
  .object({
    path: pluginRunnerEditPathSchema,
    repairPreview: z.literal(true).optional(),
    generateChecks: z.literal(true).optional(),
    testTargets: z.array(pluginRunnerTestTargetSchema).max(100).optional(),
    selection: z
      .object({
        tag: z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,63}$/),
        line: z.number().int().min(1).max(100000),
        property: z
          .string()
          .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((edit, context) => {
    if (edit.repairPreview && edit.generateChecks)
      context.addIssue({
        code: "custom",
        message: "Choose repair or generation.",
      });
    if (edit.testTargets && !edit.generateChecks)
      context.addIssue({
        code: "custom",
        message: "Test targets require check generation.",
      });
    if (
      edit.testTargets &&
      new Set(edit.testTargets.map((target) => target.testId)).size !==
        edit.testTargets.length
    )
      context.addIssue({
        code: "custom",
        message: "Test target IDs must be unique.",
      });
  });
export type PluginRunnerEdit = z.infer<typeof pluginRunnerEditSchema>;

const reservedFixtureKeys = new Set(["__proto__", "prototype", "constructor"]);
const fixtureIdentifierSchema = z
  .string()
  .max(120)
  .refine((key) => !reservedFixtureKeys.has(key));

export const pluginPreviewStepSchema = z.discriminatedUnion("action", [
  z
    .object({ action: z.literal("click"), testId: previewTestIdSchema })
    .strict(),
  z
    .object({
      action: z.literal("fill"),
      testId: previewTestIdSchema,
      value: z.string().max(160),
    })
    .strict(),
  z
    .object({
      action: z.literal("expectText"),
      testId: previewTestIdSchema,
      text: z.string().trim().min(1).max(160),
    })
    .strict(),
  z
    .object({
      action: z.literal("expectRowCount"),
      testId: previewTestIdSchema,
      count: z.number().int().min(0).max(1000),
    })
    .strict(),
]);
export const pluginPreviewChecksSchema = z
  .array(
    z
      .object({
        name: z.string().trim().min(1).max(80),
        steps: z.array(pluginPreviewStepSchema).min(1).max(8),
      })
      .strict(),
  )
  .max(8)
  .refine(
    (checks) =>
      checks.reduce((total, check) => total + check.steps.length, 0) <= 32,
    {
      message: "Preview checks may contain at most 32 steps in total",
    },
  );
export type PluginPreviewChecks = z.infer<typeof pluginPreviewChecksSchema>;

const previewFixtureSchema = z
  .object({
    collections: z.record(
      fixtureIdentifierSchema,
      z.array(z.record(fixtureIdentifierSchema, z.unknown())).max(200),
    ),
    settings: z.record(fixtureIdentifierSchema, z.unknown()),
    checks: pluginPreviewChecksSchema.optional(),
  })
  .strict()
  .superRefine((fixture, context) => {
    const inspect = (value: unknown, path: (string | number)[]) => {
      if (!value || typeof value !== "object") return;
      if (Array.isArray(value)) {
        value.forEach((entry, index) => inspect(entry, [...path, index]));
        return;
      }
      for (const [key, child] of Object.entries(value)) {
        if (reservedFixtureKeys.has(key)) {
          context.addIssue({
            code: "custom",
            path: [...path, key],
            message: "Preview fixtures cannot use prototype keys",
          });
        }
        inspect(child, [...path, key]);
      }
    };
    inspect(fixture, []);
  });

const historyEntrySchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(4_000),
  })
  .strict();

export const pluginAuthoringRequestSchema = z
  .object({
    tenantId: z.number().int().positive(),
    prompt: z.string().trim().min(1).max(8_000),
    files: pluginAuthoringFilesSchema,
    history: z.array(historyEntrySchema).max(10).optional(),
    diagnostics: z.string().max(12_000).optional(),
    provider: z.enum(["openrouter", "companion-runner"]).optional(),
    runnerEdit: pluginRunnerEditSchema.optional(),
  })
  .strict()
  .superRefine((request, context) => {
    if (request.runnerEdit && request.provider !== "companion-runner") {
      context.addIssue({
        code: "custom",
        path: ["runnerEdit"],
        message: "Runner edits require the Companion Runner provider",
      });
    }
    const totalBytes = new TextEncoder().encode(
      JSON.stringify({
        prompt: request.prompt,
        files: request.files,
        history: request.history,
        diagnostics: request.diagnostics,
        runnerEdit: request.runnerEdit,
      }),
    ).byteLength;
    if (totalBytes > MAX_TOTAL_REQUEST_BYTES) {
      context.addIssue({
        code: "custom",
        path: ["files"],
        message: "Authoring request is too large",
      });
    }
  });

export const pluginAuthoringResultSchema = z
  .object({
    message: z.string().trim().min(1).max(2_000),
    files: pluginAuthoringFilesSchema,
  })
  .strict();

/** The browser preview is inert JSON fixture data; generated code is never run here. */
export const pluginAuthoringPreviewSchema = previewFixtureSchema;

export type PluginRunnerTestTarget = z.infer<
  typeof pluginRunnerTestTargetSchema
>;

function readPreview(value: string): z.infer<typeof previewFixtureSchema> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("Preview must contain valid JSON.");
  }
  if (!previewFixtureSchema.safeParse(parsed).success)
    throw new Error("Preview must satisfy the Savia fixture schema.");
  // Retain the original values, including whitespace in existing check text.
  return parsed as z.infer<typeof previewFixtureSchema>;
}

// The validated fixture has exactly one possible top-level array, checks.
// Find its end without treating quoted keys, labels or nested arrays as syntax.
// Reformatting the entire fixture would put unchanged records into the diff.
function checksInsertionPoint(source: string) {
  let depth = 0;
  let end = -1;
  for (const token of source.matchAll(/"(?:[^"\\]|\\.)*"|[\[\]{}]/g)) {
    const char = token[0];
    if (char === "[" || char === "{") depth++;
    if (char === "]" || char === "}") {
      if (depth === 2 && char === "]") end = token.index;
      depth--;
    }
  }
  if (end < 0) throw new Error("Missing preview checks array.");
  return end;
}

/** Append declarative interaction checks without changing fixture data. */
export function appendPluginPreviewChecks(
  previewJson: string,
  additions: unknown,
  targets?: PluginRunnerTestTarget[],
): string {
  const original = readPreview(previewJson);
  const parsed = pluginPreviewChecksSchema.safeParse(additions);
  if (!parsed.success || !parsed.data.length)
    throw new Error("Return at least one valid bounded preview check.");
  const allowed = targets && new Set(targets.map((target) => target.testId));
  const names = new Set(
    (original.checks ?? []).map((check) => check.name.trim().toLowerCase()),
  );
  for (const check of parsed.data) {
    const name = check.name.toLowerCase();
    if (names.has(name)) throw new Error("Preview check names must be unique.");
    names.add(name);
    if (
      !check.steps.some(
        (step) => step.action === "click" || step.action === "fill",
      ) ||
      !check.steps.some(
        (step) =>
          step.action === "expectText" || step.action === "expectRowCount",
      )
    )
      throw new Error(
        "Each generated check must include an interaction and an assertion.",
      );
    if (allowed && check.steps.some((step) => !allowed.has(step.testId)))
      throw new Error("Generated checks must use the supplied test targets.");
    if (
      targets &&
      check.steps.some((step) => {
        const tag = targets
          .find((target) => target.testId === step.testId)
          ?.tag.toLowerCase();
        return (
          (step.action === "click" && tag !== "button" && tag !== "input") ||
          (step.action === "fill" && tag !== "input" && tag !== "textarea")
        );
      })
    )
      throw new Error("Interactions must target supported controls.");
    if (
      targets &&
      check.steps.some(
        (step) =>
          step.action === "expectRowCount" &&
          !targets.some(
            (target) =>
              target.testId === step.testId &&
              target.tag.toLowerCase() === "table",
          ),
      )
    )
      throw new Error("Row count assertions must target a supplied table.");
  }
  const result = {
    ...original,
    checks: [...(original.checks ?? []), ...parsed.data],
  };
  if (!previewFixtureSchema.safeParse(result).success)
    throw new Error("The combined preview checks exceed the supported limits.");
  const hasChecks = original.checks !== undefined;
  const end = hasChecks
    ? checksInsertionPoint(previewJson)
    : previewJson.lastIndexOf("}");
  const prefix = previewJson.slice(0, end).trimEnd();
  const suffix = previewJson.slice(prefix.length);
  const indent = previewJson.match(/\n([ \t]+)"/)?.[1]?.slice(0, 10) ?? "";
  const newline = indent ? (previewJson.includes("\r\n") ? "\r\n" : "\n") : "";
  const comma = hasChecks && !original.checks?.length ? "" : ",";
  const padding = hasChecks ? indent + indent : indent;
  const additionsJson = hasChecks
    ? parsed.data
        .map((check) => JSON.stringify(check, null, indent))
        .join("," + (indent ? "\n" : ""))
    : '"checks":' +
      (indent ? " " : "") +
      JSON.stringify(parsed.data, null, indent);
  const insert =
    comma +
    newline +
    padding +
    additionsJson.replaceAll("\n", newline + padding);
  const next = prefix + insert + suffix;
  if (JSON.stringify(JSON.parse(next)) !== JSON.stringify(result))
    throw new Error("Could not append checks without changing the fixture.");
  return next;
}

/** Verify a returned preview contains only an append to the original checks. */
export function assertPluginPreviewChecksAppended(
  before: string,
  after: string,
  targets?: PluginRunnerTestTarget[],
): void {
  const original = readPreview(before);
  const candidate = readPreview(after);
  const previous = original.checks ?? [];
  const next = candidate.checks ?? [];
  if (
    JSON.stringify(original.collections) !==
      JSON.stringify(candidate.collections) ||
    JSON.stringify(original.settings) !== JSON.stringify(candidate.settings) ||
    JSON.stringify(previous) !==
      JSON.stringify(next.slice(0, previous.length)) ||
    next.length <= previous.length
  )
    throw new Error(
      "Generated checks must preserve fixtures and existing checks.",
    );
  // Apply the same generation rules to the appended portion.
  appendPluginPreviewChecks(before, next.slice(previous.length), targets);
}
