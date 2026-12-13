import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

const origin = "http://127.0.0.1:5198";
export default defineConfig({
  testDir: ".",
  testMatch: "requests.spec.mjs",
  workers: 1,
  timeout: 90000,
  outputDir: join(tmpdir(), "savia-requests-visual-results"),
  snapshotPathTemplate: "{testDir}/baselines/{projectName}/{arg}{ext}",
  updateSnapshots: "none",
  expect: {
    timeout: 15000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.002,
      animations: "disabled",
      caret: "hide",
    },
  },
  use: {
    baseURL: origin,
    serviceWorkers: "block",
    locale: "es-CO",
    timezoneId: "America/Bogota",
  },
  projects: ["chromium", "webkit"].map((browserName) => ({
    name: browserName,
    use: { browserName },
  })),
  webServer: {
    command:
      "node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5198 --strictPort",
    cwd: "../../admin",
    url: origin,
    reuseExistingServer: false,
    env: {
      SAVIA_DEV_USE_LOCAL_API: "true",
      SAVIA_ADMIN_IGNORE_ENV_FILES: "true",
    },
  },
});
