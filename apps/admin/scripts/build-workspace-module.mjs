import { build } from "esbuild";
import { createHash } from "node:crypto";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const admin = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(admin, "src");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Compile a first-party module separately from the SPA. Share React and host
// contexts by identity. Everything outside the declared host imports is bundled.
export async function buildWorkspaceModule({ entry, shared }) {
  const hostImports = new Set(shared);
  const result = await build({
    absWorkingDir: admin,
    stdin: { contents: entry, resolveDir: source, loader: "tsx" },
    bundle: true,
    write: false,
    outdir: "dist",
    platform: "browser",
    target: "es2022",
    format: "cjs",
    jsx: "automatic",
    minify: true,
    metafile: true,
    define: {
      "import.meta.env.VITE_SAVIA_API_URL": "undefined",
      "process.env.NODE_ENV": '"production"',
    },
    banner: {
      js: "export function createModule(require){const module={exports:{}};",
    },
    footer: { js: "return module.exports;}" },
    plugins: [
      {
        name: "workspace-host-imports",
        setup(builder) {
          builder.onLoad(
            { filter: /.*/, namespace: "host-dynamic" },
            ({ path }) => ({
              contents: "module.exports=require(" + JSON.stringify(path) + ")",
              loader: "js",
            }),
          );
          builder.onResolve({ filter: /.*/ }, (args) => {
            const path =
              args.path.startsWith(".") &&
              args.resolveDir.startsWith(source + sep)
                ? "@/" +
                  relative(source, resolve(args.resolveDir, args.path))
                    .split(sep)
                    .join("/")
                : args.path;
            if (!hostImports.has(path)) return;
            if (args.kind === "dynamic-import")
              return { path, namespace: "host-dynamic" };
            return { path, external: true };
          });
        },
      },
    ],
  });
  const files = result.outputFiles.map(({ path, contents }) => ({
    name: path.endsWith(".js") ? "screen.js" : "screen.css",
    contents,
    sha256: digest(contents),
  }));
  const imports = new Set();
  for (const output of Object.values(result.metafile.outputs)) {
    for (const dependency of output.imports) {
      if (
        !dependency.external ||
        !hostImports.has(dependency.path) ||
        dependency.kind !== "require-call"
      )
        throw new Error("Unresolved workspace dependency: " + dependency.path);
      imports.add(dependency.path);
    }
  }
  return {
    files,
    imports: [...imports].sort(),
    inputs: Object.keys(result.metafile.inputs),
  };
}
