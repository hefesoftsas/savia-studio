// Local, release-free certification. Run from the checkout with installed dependencies.
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
if (!process.argv[2])
  throw Error("Provide a fresh output directory for the report.");
const output = resolve(process.argv[2]);
mkdirSync(output, { mode: 0o700 });
const scratch = mkdtempSync(join(tmpdir(), "savia-personal-cert-"));
const web = join(scratch, "web");
const soak = join(scratch, "soak.mjs");
const evidence = join(output, "screens");
const report = {
  startedAt: new Date().toISOString(),
  passed: false,
  checks: [],
};
function run(check, command, ...args) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    env: {
      ...process.env,
      SAVIA_ADMIN_IGNORE_ENV_FILES: "true",
      SAVIA_DEV_USE_LOCAL_API: "true",
      SAVIA_ADMIN_OUT_DIR: web,
      SAVIA_PERSONAL_CERTIFY: "1",
      SAVIA_SOAK_SECONDS: "10",
      SAVIA_SOAK_PROGRESS: "0",
    },
  });
  report.checks.push({ check, passed: result.status === 0 });
  if (result.status !== 0) throw result.error ?? Error(check + " failed");
}
try {
  run(
    "Packaging and dependency boundaries",
    process.execPath,
    "--test",
    "scripts/personal-plugins.test.mjs",
    "apps/admin/scripts/personal-modules.node.mjs",
    "scripts/verify-runner-soak.test.mjs",
    "scripts/personal-visual/certification.test.mjs",
  );
  run(
    "Installation, restore, reservations and isolation",
    "pnpm",
    "--filter",
    "@savia/api",
    "exec",
    "vitest",
    "run",
    "test/personal-plugin-lifecycle.test.ts",
    "test/bookings.test.ts",
    "test/tenant-workspaces.test.ts",
    "test/companion-runner-credentials.test.ts",
    "test/companion-runner-presence.test.ts",
    "--maxWorkers=1",
  );
  run(
    "Host and public appointments",
    "pnpm",
    "--filter",
    "@savia/admin",
    "exec",
    "vitest",
    "run",
    "src/bootstrap.test.tsx",
    "src/features/personal-plugins/",
    "test/public-booking-live-flow.test.tsx",
    "--maxWorkers=1",
  );
  run(
    "Runner protocol compatibility",
    process.execPath,
    "scripts/check-runner-versions.mjs",
  );
  run("Runner", "pnpm", "--filter", "@savia/companion", "test");
  run(
    "Production assets",
    "pnpm",
    "--filter",
    "@savia/admin",
    "exec",
    "vite",
    "build",
  );
  run(
    "Offline workload",
    process.execPath,
    "scripts/build-runner-soak.mjs",
    soak,
  );
  run(
    "Isolated screens and concurrent claims",
    process.execPath,
    "scripts/personal-regression.mjs",
    web,
    soak,
    evidence,
  );
  report.passed = true;
} finally {
  try {
    const path = join(evidence, "compatibility.json");
    try {
      const { certification, runner } = JSON.parse(readFileSync(path, "utf8"));
      report.plugins = certification;
      report.runner = runner;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    report.finishedAt = new Date().toISOString();
    writeFileSync(
      join(output, "certification.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
