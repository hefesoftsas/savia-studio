import { compiledWorkspaceEntries } from "../measure-spa-build.mjs";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { officeRequiredContent } from "./audit.mjs";

const routes = {
  "my-day": ["my-day"],
  pages: ["my-pages"],
  "office-suite": ["office-suite"],
  "companion-recordings": ["recordings", "recording-sessions"],
  bookings: ["bookings", "booking-public-one-to-one"],
};

// The home screen must not load the standalone editor or its runtime.
export function isOfficeEditorAsset(path) {
  return /^\/assets\/(?:office|office-page|office-editor|office-document|office-spreadsheet|office-presentation|editor|editor\.all|editor\.api|editor\.worker)-[\w-]{8}\.js$/.test(
    path,
  );
}

async function legacyOfficeEntry(root) {
  const releases = await readdir(
    join(root, "workspace-modules", "custom.personal-office-suite"),
  ).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  if (releases.length) return undefined;
  const files = await readdir(join(root, "assets")).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const matches = files.filter((file) =>
    /^office-suite-page-[\w-]{8}\.js$/.test(file),
  );
  return matches.length === 1 ? "/assets/" + matches[0] : undefined;
}

export async function certifyScreens(root, captures) {
  const plugins = {};
  const compiled = await compiledWorkspaceEntries(root);
  for (const [key, scenarios] of Object.entries(routes)) {
    const issues = [];
    const views = [];
    const id = "custom.personal-" + key;
    const assets = [];
    const rows = captures.filter((c) => scenarios.includes(c.scenario));
    const descriptors = new Set(
      rows
        .flatMap((c) => c.assets)
        .filter((path) => path.endsWith("/manifest.json")),
    );
    const descriptor = [...descriptors][0];
    const version = descriptor?.split("/")[3];
    const base = "/workspace-modules/" + id + "/" + version + "/";
    let bundled;
    const legacyEntry =
      key === "office-suite" && descriptors.size === 0
        ? await legacyOfficeEntry(root)
        : undefined;
    if (legacyEntry) {
      // Older Studio compositions have a separate Office entry and no Office catalog record.
    } else if (
      descriptors.size !== 1 ||
      !/^\d+\.\d+\.\d+$/.test(version ?? "") ||
      descriptor !== base + "manifest.json"
    ) {
      issues.push("Missing or inconsistent release");
    } else {
      const dir = join(root, "workspace-modules", id, version);
      const manifest = JSON.parse(
        await readFile(join(dir, "manifest.json"), "utf8"),
      );
      const slot = Object.values(manifest.routes ?? {})[0];
      if (slot) bundled = compiled.get(JSON.stringify([manifest, slot]));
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
          (legacyEntry
            ? c.assets.length > 0 || !c.scripts?.includes(legacyEntry)
            : isPublic
              ? c.assets.length > 0
              : !c.assets.includes(descriptor) ||
                (bundled
                  ? !c.scripts?.includes(bundled) ||
                    c.assets.includes(base + "screen.js")
                  : !c.assets.includes(base + "screen.js")) ||
                c.assets.some((path) => !path.startsWith(base)))
        )
          issues.push(view + " unexpected module load");
        const audit = c.audit ?? { focus: [], unnamed: [] };
        if (!isPublic && width === 1440 && !audit.sidebarVisible)
          issues.push(view + " missing desktop sidebar");
        if (audit.dark !== (width === 820)) issues.push(view + " wrong theme");
        if (!audit.controls || audit.unnamed.length)
          issues.push(view + " unnamed controls");
        if (
          !audit.action ||
          !audit.focus.some((f) => f.inside) ||
          audit.focus.some((f) => !f.visible)
        )
          issues.push(view + " keyboard focus");
        if (key === "office-suite") {
          if (
            !audit.officeSearch ||
            !officeRequiredContent.every((text) =>
              audit.content?.includes(text),
            )
          )
            issues.push(view + " missing Office content");
          if (
            !(
              audit.action?.mode === "dialog" &&
              audit.action.opened &&
              audit.action.escaped
            ) &&
            !(
              audit.action?.mode === "inline" &&
              audit.action.selected &&
              audit.action.restored
            )
          )
            issues.push(view + " Office keyboard action");
          if (
            !legacyEntry &&
            c.assets.some(
              (path) =>
                ![descriptor, base + "screen.js", base + "screen.css"].includes(
                  path,
                ),
            )
          )
            issues.push(view + " unexpected Office module asset");
          if (
            !Array.isArray(c.scripts) ||
            c.scripts.some(isOfficeEditorAsset) ||
            !Array.isArray(c.editorRequests) ||
            c.editorRequests.length
          )
            issues.push(view + " unexpected Office editor load");
        }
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
      bundled,
      legacyEntry,
      assets,
      views,
      issues,
      passed: issues.length === 0,
    };
  }
  return plugins;
}
