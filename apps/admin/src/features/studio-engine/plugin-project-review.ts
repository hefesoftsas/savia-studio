import {
  parsePluginOriginalSourceFiles,
  pluginProjectFilesSchema,
  type PluginProjectFiles,
} from "@savia/studio-shared/plugin-projects";
import {
  assertPluginPreviewChecksAppended,
  pluginAuthoringFilesSchema,
  pluginRunnerEditPathSchema,
  pluginRunnerEditSchema,
  type PluginRunnerEdit,
  type PluginAuthoringFiles,
} from "@savia/studio-shared/plugin-authoring";

// Never compare a serialized module map or send a compiled recovery bundle to
// the model when the editable original modules are available.
export function reviewFiles(files: PluginProjectFiles): Record<string, string> {
  const {
    "original-source.json": archive,
    "entry.tsx": entry,
    ...metadata
  } = files;
  if (!archive) return { "entry.tsx": entry, ...metadata };
  const modules = Object.entries(parsePluginOriginalSourceFiles(archive));
  return {
    ...metadata,
    ...Object.fromEntries(modules.map(([name, text]) => ["src/" + name, text])),
  };
}

export function compareProjectFiles(
  current: PluginProjectFiles,
  candidate: PluginProjectFiles,
) {
  const before = reviewFiles(current);
  const after = reviewFiles(candidate);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((file) => before[file] !== after[file])
    .map((file) => ({
      file,
      original: before[file] ?? "",
      modified: after[file] ?? "",
      binary: /\.(png|webp)$/.test(file),
    }));
}

export type FileComparison = ReturnType<typeof compareProjectFiles>[number];

export function authoringContext(
  files: PluginProjectFiles,
  selected: string | null,
  runner: boolean,
  followUp: boolean,
  focus?: Omit<PluginRunnerEdit, "path">,
) {
  const { "original-source.json": archive, ...project } = files;
  const path = archive ? "src/" + selected : "entry.tsx";
  if (archive) {
    if (
      !runner ||
      !selected ||
      !pluginRunnerEditPathSchema.safeParse(path).success
    )
      return null;
    const modules = parsePluginOriginalSourceFiles(archive);
    if (!Object.hasOwn(modules, selected)) return null;
    project["entry.tsx"] = modules[selected];
  }
  if (!pluginAuthoringFilesSchema.safeParse(project).success) return null;
  if (focus && !runner) return null;
  const focused =
    runner &&
    (focus ||
      archive ||
      followUp ||
      new TextEncoder().encode(JSON.stringify(project)).length > 40 * 1024);
  if (!focused) return { files: project };
  const target = pluginRunnerEditSchema.safeParse({ ...focus, path });
  return target.success ? { files: project, runnerEdit: target.data } : null;
}

export function mergeAuthoringResult(
  base: PluginProjectFiles,
  generated: PluginAuthoringFiles,
  path?: string,
  generateChecks?: boolean,
  testTargets?: PluginRunnerEdit["testTargets"],
): PluginProjectFiles {
  const archive = base["original-source.json"];
  if (generateChecks) {
    let originalEntry = base["entry.tsx"];
    if (archive) {
      const modules = parsePluginOriginalSourceFiles(archive);
      const name = path?.slice(4);
      if (
        !path?.startsWith("src/") ||
        !pluginRunnerEditPathSchema.safeParse(path).success ||
        !name ||
        !Object.hasOwn(modules, name)
      )
        throw new Error("The source module is no longer available.");
      originalEntry = modules[name];
    }
    if (
      generated["entry.tsx"] !== originalEntry ||
      generated["store.json"] !== base["store.json"] ||
      generated["savia-extension.json"] !== base["savia-extension.json"]
    )
      throw new Error("Generated checks changed files outside preview.json.");
    assertPluginPreviewChecksAppended(
      base["preview.json"],
      generated["preview.json"],
      testTargets,
    );
    return pluginProjectFilesSchema.parse({
      ...base,
      "preview.json": generated["preview.json"],
    });
  }
  if (!archive) return generated;
  const modules = parsePluginOriginalSourceFiles(archive);
  const name = path?.slice(4);
  if (
    !path?.startsWith("src/") ||
    !pluginRunnerEditPathSchema.safeParse(path).success ||
    !name ||
    !Object.hasOwn(modules, name)
  )
    throw new Error("The source module is no longer available.");
  for (const key of [
    "store.json",
    "preview.json",
    "savia-extension.json",
  ] as const)
    if (generated[key] !== base[key])
      throw new Error(
        "A focused edit changed files outside the selected module.",
      );
  return pluginProjectFilesSchema.parse({
    ...base,
    "original-source.json": JSON.stringify({
      ...modules,
      [name]: generated["entry.tsx"],
    }),
  });
}
