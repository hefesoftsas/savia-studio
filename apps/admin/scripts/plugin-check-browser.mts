import { chromium, webkit } from "@playwright/test";

const engine = process.env.SAVIA_STUDIO_BROWSER ?? "chromium";
if (engine !== "chromium" && engine !== "webkit") {
  throw new Error("SAVIA_STUDIO_BROWSER must be chromium or webkit.");
}
export const pluginCheckBrowser = engine === "webkit" ? webkit : chromium;
