import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Run serially so the local Workers fixtures and browser have predictable resources.
const checks = [
  [
    "apps/admin",
    "test",
    "src/features/savia-request",
    "src/features/savia-flows",
    "src/components/ui/help-tooltip.test.tsx",
    "--timeout=90000",
  ],
  [
    "apps/savia-request",
    "test",
    "--timeout=90000",
  ],
  ["apps/admin", "tsc", "--noEmit"],
  ["apps/savia-request", "tsc", "--noEmit"],
  [
    "apps/self-hosted",
    "playwright",
    "test",
    "--config",
    "request-visual/playwright.config.mjs",
  ],
];
const failures = [];
for (const [workspace, tool, ...args] of checks) {
  const label = workspace + " " + tool;
  console.log("\n" + label);
  const result = spawnSync(
    "bun",
    ["run", "--cwd", workspace, tool, ...args],
    {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      stdio: "inherit",
      env: {
        ...process.env,
        WRANGLER_SEND_METRICS: "false",
        SAVIA_ADMIN_IGNORE_ENV_FILES: "true",
        SAVIA_DEV_USE_LOCAL_API: "true",
      },
    },
  );
  if (result.error) throw result.error;
  if (result.signal)
    throw new Error(label + " interrupted by " + result.signal);
  if (result.status !== 0) failures.push(label);
}
if (failures.length) throw new Error("Failed checks — " + failures.join(", "));
