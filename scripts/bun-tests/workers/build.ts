import { builtinModules, createRequire } from "node:module";
import { resolve } from "node:path";
import { projectConfig, root, type Project } from "./projects";

// Wrangler already depends on esbuild. Use its installed version to bundle actual
// Durable Object classes for workerd, without launching a Node.js process.
const requireApi = createRequire(resolve(root, "apps/api/package.json"));
const requireWrangler = createRequire(requireApi.resolve("wrangler"));
const esbuild = requireWrangler("esbuild") as typeof import("esbuild");

export async function buildWorker(project: Project, destination: string) {
  const spec = projectConfig(project);
  if (!("entry" in spec)) {
    await bundleWorker(
      project,
      "scripts/bun-tests/workers/bridge-entry.ts",
      destination,
    );
    return;
  }
  await bundleWorker(project, spec.entry, destination);
}

export async function buildExecutor(destination: string) {
  await bundleWorker(
    "flows-api",
    "scripts/bun-tests/workers/executor-entry.ts",
    destination,
    true,
  );
}

async function bundleWorker(
  project: Project,
  entry: string,
  destination: string,
  executor = false,
) {
  // Match the existing Flows unit-test configuration, which substitutes
  // image/container dependencies that are not exercised by these suites.
  // Fail explicitly if a test actually calls one of those dependencies.
  const unused = new Set([
    "@cloudflare/sandbox",
    "@cloudflare/containers",
    "@cf-wasm/photon",
    "@cf-wasm/png",
    "@cf-wasm/resvg",
    "twilio",
  ]);
  const builtins = new Set(
    builtinModules.map((name) => name.replace(/^node:/, "")),
  );
  const result = await esbuild.build({
    entryPoints: [resolve(root, entry)],
    outfile: destination,
    write: false,
    platform: "browser",
    format: "esm",
    bundle: true,
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*", "node:*"],
    plugins: [
      ...(executor
        ? [
            {
              name: "quickjs-wasm",
              setup(build: any) {
                build.onResolve({ filter: /\.wasm$/ }, () => ({
                  path: "./quickjs.wasm",
                  external: true,
                }));
              },
            },
          ]
        : []),
      {
        name: "workerd-node-builtins",
        setup(build: any) {
          build.onResolve({ filter: /^[a-z][a-z0-9_/-]*$/ }, (args: any) =>
            builtins.has(args.path)
              ? { path: `node:${args.path}`, external: true }
              : undefined,
          );
        },
      },
      ...(project === "flows-api"
        ? [
            {
              name: "flows-unused-test-dependencies",
              setup(build: any) {
                build.onResolve({ filter: /.*/ }, (args: any) =>
                  unused.has(args.path)
                    ? { path: args.path, namespace: "unused-test-dependency" }
                    : undefined,
                );
                build.onLoad(
                  { filter: /.*/, namespace: "unused-test-dependency" },
                  (args: any) => ({
                    contents: `module.exports = new Proxy({}, { get: (_, name) => function () { throw new Error(${JSON.stringify(args.path)} + "." + String(name) + " is unavailable in unit tests"); } });`,
                    loader: "js",
                  }),
                );
              },
            },
          ]
        : []),
    ],
    logLevel: "error",
  });
  const source = result.outputFiles[0].text;
  // esbuild leaves CommonJS requires of builtins in ESM bundles. Workerd has
  // node: modules, but no global require, so provide only the imports used.
  const required = [
    ...new Set(
      [...source.matchAll(/__require\("([^"]+)"\)/g)]
        .map((match: RegExpMatchArray) => match[1])
        .filter(
          (name: string) => name.startsWith("node:") || builtins.has(name),
        ),
    ),
  ];
  const imports = required.map(
    (name, index) =>
      `import * as __builtin${index} from ${JSON.stringify(name.startsWith("node:") ? name : `node:${name}`)};`,
  );
  const entries = required.map(
    (name, index) =>
      `${JSON.stringify(name)}: __builtin${index}.default ?? __builtin${index}`,
  );
  const shim = imports.length
    ? `${imports.join("\n")}\nconst __builtins = { ${entries.join(", ")} };\nconst require = (name) => { if (name in __builtins) return __builtins[name]; throw new Error("Unsupported require: " + name); };\n`
    : "";
  await Bun.write(destination, shim + source);
}
