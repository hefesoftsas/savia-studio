import { defineConfig } from "@playwright/test";
import { webMcpFlags } from "./e2e/chrome-devtools.mjs";

const origin = process.env.SAVIA_E2E_ORIGIN;
if (
  !origin ||
  !/^http:\/\/localhost:\d+$/.test(origin) ||
  !/^savia-mcp-e2e-[a-z0-9]+$/.test(process.env.SAVIA_E2E_PROJECT ?? "")
)
  throw new Error(
    "Run through bun run test:e2e:mcp; only disposable loopback fixtures are allowed.",
  );

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.mjs",
  workers: 1,
  retries: 0,
  // The WebMCP journey reviews writes, waits for the plugin replica and
  // can launch a second browser for the DevTools check.
  timeout: process.env.SAVIA_E2E_WEBMCP === "1" ? 300_000 : 120_000,
  expect: { timeout: 15_000 },
  outputDir: process.env.SAVIA_E2E_OUTPUT,
  reporter: "list",
  use: {
    baseURL: origin,
    browserName: "chromium",
    ...(process.env.SAVIA_E2E_WEBMCP === "1"
      ? {
          channel: "chrome",
          launchOptions: { args: webMcpFlags },
        }
      : {}),
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
