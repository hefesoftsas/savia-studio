import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Plugin } from "vite";

const execute = promisify(execFile);

/** Avoid shipping server connector implementations and schemas in data-only releases. */
export function releaseUiPlugin(): Plugin {
  const directory = fileURLToPath(new URL("../", import.meta.url));
  return {
    name: "savia-release-ui",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      // Older hosted overlays import the pure version comparator through
      // this schema barrel. Its declarations have no registration side effects.
      if (id.endsWith("/packages/studio-shared/src/solution-package.ts"))
        return { code, map: null, moduleSideEffects: false };
    },
    async load(id) {
      if (!id.endsWith("/apps/admin/src/features/release-ui.ts")) return;
      // Bun resolves TypeScript workspace exports in both the public checkout
      // and the pinned release overlay. Keep deployment secrets out of the child.
      const { stdout } = await execute(
        "bun",
        ["--no-env-file", "--no-install", "build/emit-release-ui.ts"],
        { cwd: directory, env: { PATH: process.env.PATH } },
      );
      const ui = JSON.parse(stdout);
      if (ui !== null)
        return "export const releaseUi = " + JSON.stringify(ui) + ";";
    },
  };
}
