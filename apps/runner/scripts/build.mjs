import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

if (process.versions.bun !== "1.5.0") {
  throw new Error("Build Savia Runner with Bun 1.5.0.");
}

const runnerDir = fileURLToPath(new URL("../", import.meta.url));
mkdirSync(new URL("../dist/", import.meta.url), { recursive: true });
const binary = new URL("../dist/savia-runner", import.meta.url);
const buildArchitecture = new URL(
  "../dist/build-architecture",
  import.meta.url,
);
rmSync(binary, { force: true });
rmSync(buildArchitecture, { force: true });

// Compile on the target host. Bun's experimental AOT errors must fail the build.
const result = spawnSync(
  process.execPath,
  [
    "build",
    "src/cli.ts",
    "--compile",
    "--aot",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    "--no-compile-autoload-tsconfig",
    "--no-compile-autoload-package-json",
    "--legal-comments=inline",
    "--env=disable",
    "--outfile=dist/savia-runner",
  ],
  { cwd: runnerDir, stdio: "inherit" },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
writeFileSync(buildArchitecture, `${process.platform}-${process.arch}\n`);
