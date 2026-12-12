import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWorkload } from "./build-runner-soak.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const previous = "ca05cdc62b50cbc726e28a85f96884da050edb11";
const scratch = mkdtempSync(join(tmpdir(), "savia-runner-versions-"));
try {
  for (const client of ["current", "previous"]) {
    for (const server of ["current", "previous"]) {
      const probe = join(scratch, client + "-" + server + ".mjs");
      const files = new Set([
        ...(client === "previous" ? ["apps/companion/src/runner-api.ts"] : []),
        ...(server === "previous"
          ? [
              "apps/api/src/companion-runner/routes.ts",
              "apps/api/src/companion-runner/credentials.ts",
            ]
          : []),
      ]);
      await buildWorkload(probe, "runner-version-probe.mjs", [
        {
          name: "historical-runner",
          setup(builder) {
            builder.onLoad({ filter: /\.ts$/ }, ({ path }) => {
              const source = relative(root, path).replaceAll("\\", "/");
              if (!files.delete(source)) return;
              return {
                loader: "ts",
                contents: execFileSync(
                  "git",
                  ["show", previous + ":" + source],
                  { cwd: root, encoding: "utf8" },
                ),
              };
            });
          },
        },
      ]);
      if (files.size) throw Error("Incomplete historical module substitution");
      execFileSync(
        process.execPath,
        [
          "--no-warnings",
          probe,
          client === "current" && server === "current" ? "current" : "previous",
        ],
        { stdio: "inherit" },
      );
      console.log("Passed", client, "client with", server, "API");
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
