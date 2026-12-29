import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { ZodError } from "zod";
import {
  compileAuthoringProject,
  parsePluginProject,
  serializePluginProject,
  type IdeFiles,
} from "@savia/plugin-authoring/project";
import { PLUGIN_PROJECT_MAX_BYTES } from "@savia/studio-shared/plugin-projects";
import { buildPluginIdeBundles } from "../build/plugin-ide-runtime.ts";
import { createPluginPreviewDocument } from "../src/features/studio-engine/plugin-ide-preview.ts";
import {
  applyDraftPatch,
  commonPrefixLength,
  createDraftPatch,
  draftEntries,
  type DraftPatch,
} from "@savia/studio-shared/plugin-draft-diff";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const bytes = (value: string) => Buffer.byteLength(value, "utf8");

// Build only the source graph for the checked-in example. User-supplied drafts
// go through the same bounded compiler as the IDE, never through esbuild.
export async function exampleDrafts() {
  const entry = "packages/plugin-example-tasks/entry.tsx";
  const graph = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    jsx: "automatic",
    outdir: "out",
    minify: true,
    nodePaths: [
      join(root, "apps/admin/node_modules"),
      join(root, "node_modules"),
    ],
  });
  const sources: Record<string, string> = {};
  for (const path of Object.keys(graph.metafile.inputs).sort()) {
    if (
      path.startsWith("packages/") &&
      !path.includes("node_modules/") &&
      /\.(tsx?|jsx?|css|json|svg)$/.test(path)
    )
      sources[path] = await readFile(join(root, path), "utf8");
  }
  const read = (name: string) =>
    readFile(join(root, "packages/plugin-example-tasks", name), "utf8");
  const base: IdeFiles = {
    "entry.tsx": graph.outputFiles.find((file) => file.path.endsWith(".js"))!
      .text,
    "savia-extension.json": await read("savia-extension.json"),
    "store.json": await read("store.json"),
    "preview.json": JSON.stringify({
      collections: {
        example_tasks: [
          "Revisar presupuesto",
          "Urgente · Confirmar entrega",
          "Enviar propuesta",
          "Urgente · Validar pedido",
        ].map((name, index) => ({ id: String(index + 1), name, _version: 1 })),
      },
      settings: {},
    }),
    "original-source.json": JSON.stringify(sources),
  };
  const edited = sources[entry]
    .replace('title: "Example Tasks"', 'title: "Tareas del equipo"')
    .replace(
      'filters: [{ value: "all", label: "All" }]',
      'filters: [{ value: "all", label: "Todas" }, { value: "urgent", label: "Urgentes" }]',
    )
    .replace(
      "matches: () => true",
      'matches: (record, filter) => filter === "all" || String(record.name).startsWith("Urgente")',
    );
  if (
    !edited.includes('title: "Tareas del equipo"') ||
    !edited.includes('label: "Urgentes"') ||
    !edited.includes("startsWith")
  )
    throw new Error("The Tasks example has changed. Refresh the demo edits.");
  return {
    base,
    next: {
      ...base,
      "original-source.json": JSON.stringify({ ...sources, [entry]: edited }),
    },
  };
}

// Keep the original example and shared Workbench untouched. Only this local
// demonstration copy receives stable selectors for its generated checks.
export function privateTasksDraft(base: IdeFiles): IdeFiles {
  const sources = JSON.parse(base["original-source.json"]!) as Record<
    string,
    string
  >;
  const workbench = "packages/plugin-ui/src/workbench.tsx";
  const renderer = sources[workbench];
  const filter = /<button\s+key=\{item\.value\}/g;
  const table = /<table>/g;
  const search = /<input\s+type="search"/g;
  const summary = /(<footer className="iw-pagination">\s*)<span>/g;
  if (
    renderer.match(table)?.length !== 1 ||
    renderer.match(search)?.length !== 1 ||
    renderer.match(summary)?.length !== 1 ||
    renderer.match(filter)?.length !== 1
  )
    throw new Error("The Tasks renderer changed. Check the demo selectors.");
  sources[workbench] = renderer
    .replace(filter, '$& data-testid={"filter-" + item.value}')
    .replace(search, '$& data-testid="tasks-search"')
    .replace(summary, '$1<span data-testid="tasks-summary">')
    .replace(table, '<table data-testid="tasks-table">');
  const manifest = JSON.parse(base["savia-extension.json"]);
  return {
    ...base,
    "savia-extension.json": JSON.stringify(
      {
        ...manifest,
        id: "custom.tasks-example-" + randomUUID(),
        version: "1.0.0",
        label: "Tareas · Visual 2.0",
      },
      null,
      2,
    ),
    "original-source.json": JSON.stringify(sources),
  };
}

function describeEdits(base: IdeFiles, patch: DraftPatch) {
  const files = draftEntries(base, patch.modules);
  const snippet = (text: string) =>
    text.length > 360 ? text.slice(0, 360) + "…" : text;
  return patch.edits.map(({ file, changes }) => {
    const previous = files.get(file) ?? "";
    if (!changes) return { file, kind: "Eliminado", lines: [] };
    const kind = files.has(file) ? "Modificado" : "Nuevo";
    if (/\.(png|webp)$/.test(file)) return { file, kind, lines: [] };
    let cursor = 0,
      line = 1;
    const lines = changes.map(([at, count, insert]) => {
      while (cursor < at) if (previous[cursor++] === "\n") line++;
      const removed = previous.slice(at, at + count);
      const prefix =
        previous
          .slice(Math.max(0, at - 120), at)
          .split("\n")
          .at(-1) ?? "";
      const suffix =
        removed.endsWith("\n") || insert.endsWith("\n")
          ? ""
          : previous.slice(at + count, at + count + 120).split("\n")[0];
      return {
        line,
        before: snippet(prefix + removed + suffix),
        after: snippet(prefix + insert + suffix),
      };
    });
    return { file, kind, lines };
  });
}

export async function buildComparison(base: IdeFiles, patch: DraftPatch) {
  const restored = await applyDraftPatch(base, patch);
  const bundles = await buildPluginIdeBundles();
  const frames = [];
  for (const files of [base, restored]) {
    const session = randomUUID();
    try {
      const { entryJs, fixtures, store } = await compileAuthoringProject(
        files,
        bundles,
      );
      frames.push({
        session,
        html: createPluginPreviewDocument(
          entryJs,
          fixtures,
          store,
          session,
          "es",
        ),
      });
    } catch (reason) {
      // Preserve the diff and the other preview even when one draft is incomplete.
      frames.push({
        session,
        error:
          reason instanceof Error
            ? reason.message.slice(0, 1200)
            : "Compilation failed.",
      });
    }
  }
  const project = serializePluginProject(restored);
  const sizes = {
    project: bytes(project),
    patch: bytes(JSON.stringify(patch)),
  };
  // Reuse the shared runtime in the disposable HTML as well. This artifact
  // never needs to travel with the patch or be persisted in revision history.
  const common = commonPrefixLength(frames[0].html ?? "", frames[1].html ?? "");
  if (frames[1].html) frames[1].html = frames[1].html.slice(common);
  const data = { frames, common, sizes, edits: describeEdits(base, patch) };
  const template = await readFile(
    new URL("./plugin-draft-preview.html", import.meta.url),
    "utf8",
  );
  // Only base64 enters the outer HTML. Plugin code runs inside the opaque IDE frame.
  const html = template.replace(
    "__SAVIA_DATA__",
    gzipSync(JSON.stringify(data)).toString("base64"),
  );
  return {
    html,
    project,
    sizes,
    compiled: frames.map((frame) => !("error" in frame)),
  };
}

async function readInput(path: string) {
  // bun executes this script in apps/admin. Resolve the caller's project
  // paths from the repository root, like plugin:dev and store:pack.
  const file = resolve(root, path);
  const metadata = await stat(file);
  if (!metadata.isFile() || metadata.size > 2 * PLUGIN_PROJECT_MAX_BYTES)
    throw new Error("Expected a bounded local JSON file.");
  return readFile(file, "utf8");
}

export async function loadDrafts(paths: string[]) {
  if (paths.length === 1 && paths[0] === "--demo") return exampleDrafts();
  if (paths.length < 2)
    throw new Error(
      "Pass --demo, two exported projects, or a base project followed by ordered patches. Use --export to save the reconstructed project.",
    );
  const base = parsePluginProject(await readInput(paths[0]));
  let next = base;
  for (const path of paths.slice(1)) {
    const text = await readInput(path);
    const data = JSON.parse(text);
    if (data?.format === "savia.draft-diff.v1") {
      next = await applyDraftPatch(next, data);
    } else if (paths.length === 2) {
      next = parsePluginProject(text);
    } else {
      throw new Error(
        "A revision chain needs one base followed only by ordered patches.",
      );
    }
  }
  return { base, next };
}

async function run(args: string[]) {
  const saveProject = args.includes("--export");
  const paths = args.filter((arg) => arg !== "--export");
  const { base, next } = await loadDrafts(paths);
  const patch = await createDraftPatch(base, next);
  const { html, project, sizes, compiled } = await buildComparison(base, patch);
  const output = join(root, ".superpowers", "plugin-diffs");
  await mkdir(output, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(output, "review-"));
  const write = (name: string, contents: string) =>
    writeFile(join(directory, name), contents, { flag: "wx", mode: 0o600 });
  await write("changes.json", JSON.stringify(patch));
  await write("preview.html", html);
  if (paths[0] === "--demo") {
    await write("base.json", serializePluginProject(base));
    await write(
      "tasks-starter.json",
      serializePluginProject(privateTasksDraft(base)),
    );
    console.log("Private Tasks starter", join(directory, "tasks-starter.json"));
  }
  if (saveProject) await write("restored.json", project);
  console.log("Export bytes", sizes.project, "Patch bytes", sizes.patch);
  console.log("Preview", pathToFileURL(join(directory, "preview.html")).href);
  if (compiled.includes(false)) {
    console.error(
      "At least one draft failed to compile. See the individual preview for details.",
    );
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    await run(process.argv.slice(2));
  } catch (reason) {
    // Raw parser diagnostics may include source code from the submitted project.
    const invalid = reason instanceof SyntaxError || reason instanceof ZodError;
    console.error(
      invalid
        ? "Invalid project or patch JSON. Check the format, paths and size limits."
        : reason instanceof Error
          ? reason.message
          : "Could not compare drafts.",
    );
    process.exitCode = 1;
  }
}
