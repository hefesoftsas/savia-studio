import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";
import type { Plugin } from "vite";
import {
  buildPersonalModule,
  modules,
  shared,
} from "../scripts/personal-modules.mjs";

const virtual = "virtual:savia-workspace-modules";
const adminExports = virtual + "/shared/ra-core";
// Preserve the import names in immutable releases. Keep optional host code
// behind its own entry even when the release lists it in the manifest.
const hostEntries = new Map([
  ["ra-core", adminExports],
  [
    "@/features/studio-engine/custom-plugin-frame",
    "@/features/personal-plugins/workspace-plugin-frame",
  ],
]);
const prefix = "/workspace-modules/";
const namespace = virtual + "/namespace/";
const sharedPackages = new Set([
  "react-router-dom",
  "ra-core",
  "@tanstack/react-query",
]);
type Key = keyof typeof modules;
const keys = Object.keys(modules) as Key[];

// Compile only first-party source files consisting of direct, named re-exports.
// A release with initialization logic still uses its standalone entry.
export function compiledSlots(source: string, descriptor: unknown): string[] {
  const slots: string[] = [];
  for (const node of parse(source, {
    ecmaVersion: "latest",
    sourceType: "module",
  }).body) {
    if (
      node.type !== "ExportNamedDeclaration" ||
      typeof node.source?.value !== "string" ||
      !node.source.value.startsWith("@/features/")
    )
      return [];
    for (const item of node.specifiers) {
      if (
        item.exported.type !== "Identifier" ||
        item.local.type !== "Identifier" ||
        item.exported.name !== item.local.name
      )
        return [];
      const name = item.exported.name;
      const key = JSON.stringify([descriptor, name]);
      slots.push(
        JSON.stringify(key) +
          ":()=>import(" +
          JSON.stringify(node.source.value) +
          ").then(module=>({" +
          name +
          ":module." +
          name +
          "}))",
      );
    }
  }
  return slots;
}

// Only the platform release directory is executable. Store uploads never write
// here. A publisher can mount a new immutable version alongside the defaults.
export function workspaceModulesPlugin(): Plugin {
  const builds = new Map<Key, ReturnType<typeof buildPersonalModule>>();
  function release(key: Key) {
    if (!builds.has(key))
      builds.set(
        key,
        buildPersonalModule(key).catch((error) => {
          builds.delete(key);
          throw error;
        }),
      );
    return builds.get(key)!;
  }
  function base(key: Key) {
    return prefix + modules[key].id + "/" + modules[key].version + "/";
  }
  let testing = false;
  let productionBuild = false;
  return {
    name: "savia-workspace-modules",
    configResolved(config) {
      testing = config.mode === "test";
      productionBuild = config.command === "build" && !testing;
    },
    resolveId(id) {
      if (id === virtual || id.startsWith(virtual + "/")) return "\0" + id;
    },
    async load(id) {
      // Workspace modules can request the whole namespace. Give that dynamic
      // entry its own boundary so the public locale hooks stay tree-shakable.
      if (id === "\0" + adminExports) return 'export * from "ra-core";';
      if (id.startsWith("\0" + namespace)) {
        const name = id.slice(namespace.length + 1);
        if (!sharedPackages.has(name))
          throw new Error("Invalid shared package");
        return "export * as api from " + JSON.stringify(name) + ";";
      }
      if (id === "\0" + virtual) {
        // A direct dynamic import of a barrel already used by the host can
        // retain its entire namespace in startup. Keep the full v1 ABI on a
        // lazy facade, with the same underlying router and provider contexts.
        const imports = shared.map((name) => {
          const facade = sharedPackages.has(name);
          const target = hostEntries.get(name) ?? (facade ? namespace + name : name);
          return (
            JSON.stringify(name) +
            ":()=>import(" +
            JSON.stringify(target) +
            ")" +
            (facade && !hostEntries.has(name) ? ".then(module=>module.api)" : "")
          );
        });
        // Bind the exact descriptor, including every asset digest and import, to
        // an equivalent first-party entry in this build. The independent ZIP
        // remains complete for other hosts and tenant-selected releases.
        const bundled = productionBuild
          ? (
              await Promise.all(
                keys
                  .filter((key) =>
                    ["pages", "bookings", "my-day", "office-suite"].includes(
                      key,
                    ),
                  )
                  .map(async (key) => {
                    const { manifest } = await release(key);
                    const file = fileURLToPath(
                      new URL(
                        "../workspace-modules/" + key + "/entry.ts",
                        import.meta.url,
                      ),
                    );
                    this.addWatchFile(file);
                    return compiledSlots(readFileSync(file, "utf8"), manifest);
                  }),
              )
            ).flat()
          : [];
        const local = testing
          ? keys.map(
              (key) =>
                JSON.stringify(base(key)) +
                ":()=>import(" +
                JSON.stringify(virtual + "/" + key) +
                ")",
            )
          : [];
        return (
          "export const catalog=" +
          JSON.stringify(modules) +
          ";export const dependencies={" +
          imports.join(",") +
          "};export const bundled={" +
          bundled.join(",") +
          "};export const tests={" +
          local.join(",") +
          "};"
        );
      }
      if (testing && id.startsWith("\0" + virtual + "/")) {
        const key = id.slice(virtual.length + 2) as Key;
        const { files, manifest } = await release(key);
        return (
          new TextDecoder().decode(
            files.find((file) => file.name === "screen.js")!.contents,
          ) +
          "\nexport const manifest=" +
          JSON.stringify(manifest) +
          ";"
        );
      }
    },
    configureServer(server) {
      server.watcher.on("change", (file) => {
        for (const [key, promise] of builds)
          void promise.then(
            (result) => {
              if (
                result.inputs.some(
                  (path) => file === server.config.root + "/" + path,
                )
              )
                builds.delete(key);
            },
            () => {},
          );
      });
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split("?")[0] ?? "";
        const key = keys.find((key) => path.startsWith(base(key)));
        if (!key) return next();
        const name = path.slice(base(key).length);
        void release(key)
          .then(({ files, manifest }) => {
            response.setHeader("Cache-Control", "no-store");
            if (name === "manifest.json") {
              response.setHeader("Content-Type", "application/json");
              return response.end(JSON.stringify(manifest));
            }
            const file = files.find((f) => f.name === name);
            if (!file) return next();
            response.setHeader(
              "Content-Type",
              name.endsWith(".css") ? "text/css" : "text/javascript",
            );
            response.end(file.contents);
          })
          .catch(next);
      });
    },
    async generateBundle() {
      for (const key of keys) {
        const { files, manifest } = await release(key);
        const dir = base(key).slice(1);
        this.emitFile({
          type: "asset",
          fileName: dir + "manifest.json",
          source: JSON.stringify(manifest),
        });
        for (const file of files)
          this.emitFile({
            type: "asset",
            fileName: dir + file.name,
            source: file.contents,
          });
      }
    },
  };
}
