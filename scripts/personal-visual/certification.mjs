import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const routes = {
  "my-day": ["my-day"],
  pages: ["my-pages"],
  "companion-recordings": ["recordings", "recording-sessions"],
  bookings: ["bookings", "booking-public-one-to-one"],
};

export async function certifyScreens(root, captures) {
  const plugins = {};
  for (const [key, scenarios] of Object.entries(routes)) {
    const issues = [];
    const views = [];
    const id = "custom.personal-" + key;
    const assets = [];
    const rows = captures.filter((c) => scenarios.includes(c.scenario));
    const scripts = new Set(
      rows
        .flatMap((c) => c.assets)
        .filter((path) => path.endsWith("/screen.js")),
    );
    const script = [...scripts][0];
    const version = script?.split("/")[3];
    if (
      scripts.size !== 1 ||
      !/^\d+\.\d+\.\d+$/.test(version ?? "") ||
      script !== "/workspace-modules/" + id + "/" + version + "/screen.js"
    ) {
      issues.push("Missing or inconsistent release");
    } else {
      const dir = join(root, "workspace-modules", id, version);
      const manifest = JSON.parse(
        await readFile(join(dir, "manifest.json"), "utf8"),
      );
      if (
        manifest.id !== id ||
        manifest.version !== version ||
        manifest.apiVersion !== 1
      )
        issues.push("Wrong release coordinates");
      for (const entry of manifest.assets) {
        if (
          !["screen.js", "screen.css"].includes(entry.name) ||
          assets.some((asset) => asset.name === entry.name)
        ) {
          issues.push("Unexpected asset");
          continue;
        }
        const bytes = await readFile(join(dir, entry.name));
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        if (sha256 !== entry.sha256) issues.push("Asset integrity failure");
        assets.push({
          name: entry.name,
          bytes: bytes.length,
          gzipBytes: gzipSync(bytes).length,
          sha256,
        });
      }
      if (!assets.some((a) => a.name === "screen.js"))
        issues.push("No entry script");
    }
    for (const scenario of scenarios) {
      for (const width of [390, 820, 1440]) {
        const matches = rows.filter(
          (c) => c.scenario === scenario && c.viewport.width === width,
        );
        const view = scenario + "/" + width;
        if (matches.length !== 1) {
          issues.push(view + " missing or duplicated");
          continue;
        }
        const [c] = matches;
        const isPublic = scenario === "booking-public-one-to-one";
        if (
          c.screen !== key ||
          (isPublic
            ? c.assets.length > 0
            : !c.assets.includes(script) ||
              c.assets.some(
                (path) =>
                  !path.startsWith(
                    "/workspace-modules/" + id + "/" + version + "/",
                  ),
              ))
        )
          issues.push(view + " unexpected module load");
        const audit = c.audit;
        if (audit.dark !== (width === 820)) issues.push(view + " wrong theme");
        if (!audit.controls || audit.unnamed.length)
          issues.push(view + " unnamed controls");
        if (
          !audit.action ||
          !audit.focus.some((f) => f.inside) ||
          audit.focus.some((f) => !f.visible)
        )
          issues.push(view + " keyboard focus");
        if (
          !(c.readyMs > 0) ||
          c.horizontalOverflow ||
          [
            c.consoleErrors,
            c.failedResponses,
            c.failedRequests,
            c.networkViolations,
            c.unexpectedApiRequests,
          ].some((errors) => errors.length)
        )
          issues.push(view + " runtime failure");
        views.push({
          scenario,
          width,
          readyMs: c.readyMs,
          controls: audit.controls,
          focusStops: audit.focus.length,
          keyboardAction: audit.action,
        });
      }
    }
    plugins[key] = {
      version,
      assets,
      views,
      issues,
      passed: issues.length === 0,
    };
  }
  return plugins;
}
