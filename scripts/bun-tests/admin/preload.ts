import { plugin } from "bun";
import { afterEach } from "bun:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { readFileSync, readdirSync } from "node:fs";
import {
  buildPersonalModule,
  modules,
  shared,
} from "../../../apps/admin/scripts/personal-modules.mjs";
import "../plugin-authoring";
import { reactSandboxPlugin } from "../../../apps/admin/build/react-sandbox-plugin";

const admin = fileURLToPath(new URL("../../../apps/admin/", import.meta.url));
const virtual = "virtual:savia-workspace-modules";
const reactSandbox = reactSandboxPlugin();

// vi.stubEnv changes process.env after modules have been loaded. Read it at
// access time while providing Vite's boolean test constants.
Object.assign(globalThis, {
  __saviaTestImportMetaEnv: new Proxy(process.env, {
    get(target, key) {
      if (typeof key === "string" && !(key in target))
        return (
          {
            MODE: "test",
            DEV: true,
            PROD: false,
            SSR: false,
            BASE_URL: "/",
          } as Record<string, unknown>
        )[key];
      return Reflect.get(target, key);
    },
  }),
});

// Vite expands these globs at transform time. Preserve lazy imports and the
// original keys used by the host while keeping Bun as the only test runner.
function globExpression(directory: string, names: string[], eager = false) {
  return (
    "({" +
    names
      .map((name) => {
        const path = resolve(directory, name);
        const value = eager
          ? JSON.stringify(readFileSync(path, "utf8"))
          : "()=>import(" + JSON.stringify(path) + ")";
        return JSON.stringify(path) + ":" + value;
      })
      .join(",") +
    "})"
  );
}
function transformAdminSource(path: string, source: string) {
  source = source.replaceAll(
    "import.meta.env",
    "globalThis.__saviaTestImportMetaEnv",
  );
  const icon = path.endsWith("/thesvg-lookup-icon.tsx");
  const lucide = path.endsWith("/lucide-icon-catalog.ts");
  const libraries = path.endsWith("/plugin-editor-typescript-libraries.ts");
  const loader = path.endsWith("/personal-plugins/module-loader.ts");
  const coverage = path.endsWith("/i18n/coverage.test.ts");
  if (coverage) {
    source = source.replace(
      /import\.meta\.glob(?:<[^>]+>)?\([\s\S]*?\)/g,
      (match) => {
        const patterns = [...match.matchAll(/"([.!][^"]*)"/g)].map((m) => m[1]);
        const files = new Set<string>();
        for (const pattern of patterns) {
          const excluded = pattern.startsWith("!");
          if (excluded) {
            const exclusion = pattern.slice(1);
            for (const file of files) {
              if (
                (exclusion === "**/*.test.tsx" && file.endsWith(".test.tsx")) ||
                (!exclusion.includes("*") &&
                  resolve(dirname(path), exclusion) ===
                    resolve(dirname(path), file))
              )
                files.delete(file);
            }
            continue;
          }
          for (const file of new Bun.Glob(
            excluded ? pattern.slice(1) : pattern,
          ).scanSync({ cwd: dirname(path), onlyFiles: true })) {
            files.add(file);
          }
        }
        return (
          "({" +
          [...files]
            .map((file) => {
              const absolute = resolve(dirname(path), file);
              const value = match.includes('"?raw"')
                ? JSON.stringify(readFileSync(absolute, "utf8"))
                : "require(" + JSON.stringify(absolute) + ")";
              return JSON.stringify(file) + ":" + value;
            })
            .join(",") +
          "})"
        );
      },
    );
  } else if (icon || lucide || libraries || loader) {
    const expression = /import\.meta\.glob(?:<[^>]+>)?\([\s\S]*?\)/g;
    if (icon || lucide || libraries) {
      const directory = icon
        ? resolve(admin, "node_modules/@thesvg/react/dist")
        : lucide
          ? resolve(admin, "node_modules/lucide-react/dist/esm/icons")
          : resolve(admin, "node_modules/typescript/lib");
      const names = readdirSync(directory).filter((name) =>
        icon
          ? name.endsWith(".js") && name !== "index.js" && name !== "types.js"
          : lucide
            ? name.endsWith(".mjs") && name !== "index.mjs"
            : /^lib\.es.*\.d\.ts$/.test(name),
      );
      source = source.replace(expression, () =>
        globExpression(directory, names, libraries),
      );
    } else {
      // These keys are relative to module-loader.ts and are indexed literally.
      source = source.replace(expression, (match) => {
        const names = [...match.matchAll(/"(\.\.\/[^\"]+)"/g)].map((m) => m[1]);
        return (
          "({" +
          names
            .map(
              (name) =>
                JSON.stringify(name) +
                ":()=>import(" +
                JSON.stringify(resolve(dirname(path), name)) +
                ")",
            )
            .join(",") +
          "})"
        );
      });
    }
  }
  return source;
}

// Match the test-mode virtual module supplied by workspaceModulesPlugin.
plugin({
  name: "savia-admin-test-modules",
  setup(build) {
    // Vite turns worker imports into constructors. Loading the underlying
    // Monaco worker as an ordinary module would execute it in the test page.
    build.onResolve({ filter: /\?worker(?:&url)?$/ }, ({ path, importer }) => {
      const url = path.endsWith("&url");
      const specifier = path.slice(0, path.indexOf("?"));
      return {
        path:
          Bun.resolveSync(specifier, dirname(importer)) + (url ? "?url" : ""),
        namespace: "savia-admin-worker",
      };
    });
    build.onLoad(
      { filter: /.*/, namespace: "savia-admin-worker" },
      ({ path }) => {
        const urlOnly = path.endsWith("?url");
        const url = pathToFileURL(urlOnly ? path.slice(0, -4) : path).href;
        return {
          contents: urlOnly
            ? "export default " + JSON.stringify(url)
            : "export default class { constructor(options) { return new Worker(" +
              JSON.stringify(url) +
              ",{...options,type:'module'}); } }",
          loader: "js",
        };
      },
    );
    build.onResolve(
      { filter: /^virtual:savia-react-runtime$/ },
      ({ path }) => ({ path, namespace: "savia-admin-runtime" }),
    );
    build.onLoad(
      { filter: /.*/, namespace: "savia-admin-runtime" },
      async ({ path }) => {
        // Use the same bundles and integrity of shared React as the Vite plugin.
        if (typeof reactSandbox.load !== "function")
          throw new Error("Missing React sandbox loader");
        const contents = await Reflect.apply(reactSandbox.load, reactSandbox, [
          "\0" + path,
        ]);
        if (!contents) throw new Error("Unknown Admin runtime: " + path);
        return { contents, loader: "js" };
      },
    );
    build.onResolve({ filter: /^@\// }, ({ path }) => ({
      path: resolve(admin, "src", path.slice(2)),
    }));
    build.onResolve({ filter: /\?raw$/ }, ({ path, importer }) => ({
      path: Bun.resolveSync(path.slice(0, -4), dirname(importer)),
      namespace: "savia-admin-raw",
    }));
    build.onLoad(
      { filter: /.*/, namespace: "savia-admin-raw" },
      ({ path }) => ({
        contents:
          "export default " + JSON.stringify(readFileSync(path, "utf8")),
        loader: "js",
      }),
    );
    build.onLoad({ filter: /\/apps\/admin\/src\/.*\.[jt]sx?$/ }, ({ path }) => {
      const source = readFileSync(path, "utf8");
      if (
        !source.includes("import.meta.env") &&
        !source.includes("import.meta.glob")
      )
        return;
      return {
        contents: transformAdminSource(path, source),
        loader: path.endsWith(".tsx")
          ? "tsx"
          : path.endsWith(".jsx")
            ? "jsx"
            : path.endsWith(".ts")
              ? "ts"
              : "js",
      };
    });
    build.onResolve(
      { filter: /^virtual:savia-workspace-modules(?:\/|$)/ },
      ({ path }) => ({
        path,
        namespace: "savia-admin-test",
      }),
    );
    build.onLoad(
      { filter: /.*/, namespace: "savia-admin-test" },
      async ({ path }) => {
        if (path !== virtual) {
          const key = path.slice(virtual.length + 1) as keyof typeof modules;
          if (!Object.hasOwn(modules, key))
            throw new Error("Unknown workspace module: " + key);
          const { files, manifest } = await buildPersonalModule(key);
          const screen = files.find((file) => file.name === "screen.js");
          if (!screen) throw new Error("Missing workspace screen: " + key);
          return {
            contents:
              new TextDecoder().decode(screen.contents) +
              "\nexport const manifest=" +
              JSON.stringify(manifest) +
              ";",
            loader: "js",
            resolveDir: admin,
          };
        }
        const dependencies = shared.map((name) => {
          const target =
            name === "@/features/studio-engine/custom-plugin-frame"
              ? "@/features/personal-plugins/workspace-plugin-frame"
              : name;
          const resolved = target.startsWith("@/")
            ? Bun.resolveSync(resolve(admin, "src", target.slice(2)), admin)
            : Bun.resolveSync(target, admin);
          return (
            JSON.stringify(name) +
            ":()=>import(" +
            JSON.stringify(resolved) +
            ")"
          );
        });
        const tests = Object.entries(modules).map(
          ([key, descriptor]) =>
            JSON.stringify(
              "/workspace-modules/" +
                descriptor.id +
                "/" +
                descriptor.version +
                "/",
            ) +
            ":()=>import(" +
            JSON.stringify(virtual + "/" + key) +
            ")",
        );
        return {
          contents:
            "export const catalog=" +
            JSON.stringify(modules) +
            ";export const dependencies={" +
            dependencies.join(",") +
            "};export const bundled={};export const tests={" +
            tests.join(",") +
            "};",
          loader: "js",
          resolveDir: admin + "src",
        };
      },
    );
  },
});

await import("../../../apps/admin/src/test/setup");

// Monaco's clipboard listener uses ClipboardItem when jsdom's clipboard is
// available. jsdom does not provide the constructor used by browsers.
if (
  typeof window !== "undefined" &&
  typeof globalThis.ClipboardItem === "undefined"
) {
  class TestClipboardItem {
    readonly types: readonly string[];
    readonly presentationStyle = "unspecified";
    constructor(
      private readonly data: Record<
        string,
        Blob | string | Promise<Blob | string>
      >,
    ) {
      this.types = Object.keys(data);
    }
    async getType(type: string): Promise<Blob> {
      if (!Object.hasOwn(this.data, type))
        throw new TypeError("Unknown clipboard type");
      const value = await this.data[type];
      return typeof value === "string" ? new Blob([value], { type }) : value;
    }
  }
  Object.defineProperty(globalThis, "ClipboardItem", {
    value: TestClipboardItem,
    configurable: true,
    writable: true,
  });
  if (typeof window.ClipboardItem === "undefined")
    Object.defineProperty(window, "ClipboardItem", {
      value: TestClipboardItem,
      configurable: true,
      writable: true,
    });
}

const { cleanup } =
  await import("../../../apps/admin/node_modules/@testing-library/react");
afterEach(cleanup);
