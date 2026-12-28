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
type Key = keyof typeof modules;
const keys = Object.keys(modules) as Key[];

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
  return {
    name: "savia-workspace-modules",
    configResolved(config) {
      testing = config.mode === "test";
    },
    resolveId(id) {
      if (id === virtual || id.startsWith(virtual + "/")) return "\0" + id;
    },
    async load(id) {
      // Workspace modules can request the whole namespace. Give that dynamic
      // entry its own boundary so the public locale hooks stay tree-shakable.
      if (id === "\0" + adminExports) return 'export * from "ra-core";';
      if (id === "\0" + virtual) {
        const imports = shared.map(
          (name) =>
            JSON.stringify(name) +
            ":()=>import(" +
            JSON.stringify(hostEntries.get(name) ?? name) +
            ")",
        );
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
