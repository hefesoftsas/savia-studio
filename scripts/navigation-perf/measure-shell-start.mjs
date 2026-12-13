// Offline browser diagnostic for the built Admin shell. No login or real API.
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import {
  compressFixtureAsset,
  localCompressionQuality,
} from "./local-compression.mjs";
import { measureSpaBuild } from "../measure-spa-build.mjs";
import {
  applyProfile,
  browserOptions,
  loadPlaywright,
} from "./measure-navigation.mjs";

const [
  directory = "apps/admin/dist",
  profile = "slow-mobile",
  repeat = "3",
  mode,
] = process.argv.slice(2);
if (
  (mode !== undefined && !["--identity", "--studio-assets"].includes(mode)) ||
  !["desktop", "mobile", "slow-mobile"].includes(profile) ||
  !/^[1-9][0-9]?$/.test(repeat)
)
  throw new Error(
    "Expected a build directory, profile and 1–99 trials, optionally followed by --identity or --studio-assets",
  );

const budget = process.env.SAVIA_MAX_SHELL_TO_IDENTITY_MS;
if (
  budget !== undefined &&
  (mode !== "--identity" || !/^[1-9]\d{0,5}$/.test(budget))
)
  throw new Error(
    "SAVIA_MAX_SHELL_TO_IDENTITY_MS requires --identity and a limit of 1–999999 ms",
  );

const refreshBudget = process.env.SAVIA_MAX_REFRESH_TO_IDENTITY_MS;
if (
  refreshBudget !== undefined &&
  (mode !== "--identity" || !/^[1-9]\d{0,5}$/.test(refreshBudget))
)
  throw new Error(
    "SAVIA_MAX_REFRESH_TO_IDENTITY_MS requires --identity and a limit of 1–999999 ms",
  );

const brotliQuality = localCompressionQuality();
const graph = await measureSpaBuild(directory);
const entry = graph.privateShell.assets.find(({ name }) =>
  /^assets\/app-[\w-]{8}\.js$/.test(name),
);
if (!entry) throw new Error("Private app entry missing");
const transferOnly = mode === "--studio-assets";
const shell = new Set(graph.privateShell.assets.map(({ name }) => name));
const additional = graph.studioRecords.assets
  .map(({ name }) => name)
  .filter((name) => !shell.has(name));
if (transferOnly && !additional.length)
  throw new Error("No Studio assets to measure");
const resources = new Map();
for (const name of transferOnly
  ? additional
  : [
      "index.html",
      "savia-splash-192-v1.png",
      ...graph.privateShell.assets.map((a) => a.name),
    ]) {
  let source = await readFile(join(directory, name));
  // Instrument the in-memory response only. The bundle on disk stays unchanged.
  if (name === entry.name)
    source = Buffer.concat([
      source,
      Buffer.from("\n;window.reportShellReady(performance.now());"),
    ]);
  resources.set("/" + name, compressFixtureAsset(source, brotliQuality));
}
const identityPath = "/v1/identity/me";
const refreshPath = "/api/auth/admin/refresh";
const publicPath = "/public/forms/invalid/nested";
const server = createServer((req, res) => {
  let path = req.url.split("?")[0];
  if (transferOnly && path === "/") {
    res.writeHead(200, {
      "Content-Type": "text/html",
      "Content-Security-Policy": "default-src 'self'",
    });
    return res.end("<!doctype html><title>Studio asset transfer</title>");
  }
  if (path === "/" || path === publicPath) path = "/index.html";
  // The fixture is local and has no memberships. Measure the first private
  // session read without connecting to a tenant or exercising real login.
  if (
    mode === "--identity" &&
    (path === refreshPath || path === identityPath)
  ) {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    return res.end(
      JSON.stringify(
        path === refreshPath
          ? {
              access_token: "local-browser-fixture",
              token_type: "Bearer",
              scope: "savia.api.read",
              expires_in: 300,
            }
          : {
              data: {
                id: "fixture",
                attributes: { displayName: "Local fixture" },
              },
            },
      ),
    );
  }
  const data = resources.get(path);
  if (!data) {
    res.writeHead(path === refreshPath ? 401 : 404);
    return res.end("{}");
  }
  const type = path.endsWith(".js")
    ? "application/javascript"
    : path.endsWith(".css")
      ? "text/css"
      : path.endsWith(".png")
        ? "image/png"
        : "text/html";
  // Network interception changes Chromium request scheduling. Constrain
  // resource loads in the document instead of routing browser requests.
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Encoding": "br",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
  });
  res.end(data);
});
const { chromium } = await loadPlaywright();
const browser = await chromium.launch();
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const trials = [];
  const privateOnly = new Set([
    refreshPath,
    identityPath,
    "/api/auth/get-session",
    ...graph.privateShell.assets
      .filter((a) => !graph.boot.assets.some((b) => a.name === b.name))
      .map((a) => "/" + a.name),
  ]);
  for (let i = 0; i < Number(repeat); i++) {
    // A fresh empty document isolates HTTP scheduling from JS execution,
    // authentication and rendering. Never import or mount the private app.
    if (transferOnly) {
      const page = await browser.newPage(browserOptions(profile));
      try {
        await applyProfile(page, { profile, timeout: 15000 });
        await page.goto(base);
        const transferMs = await page.evaluate(
          async (paths) => {
            const start = performance.now();
            const loaded = paths.map(
              (path) =>
                new Promise((resolve, reject) => {
                  const link = document.createElement("link");
                  if (path.endsWith(".js")) {
                    link.rel = "modulepreload";
                    link.as = "script";
                    link.fetchPriority = "low";
                  } else link.rel = "stylesheet";
                  link.href = path;
                  link.onload = () => resolve();
                  link.onerror = () =>
                    reject(new Error("Failed Studio asset: " + path));
                  document.head.append(link);
                }),
            );
            await Promise.race([
              Promise.all(loaded),
              new Promise((_, reject) =>
                setTimeout(
                  () => reject(new Error("Studio asset transfer timed out")),
                  15000,
                ),
              ),
            ]);
            return Math.round(performance.now() - start);
          },
          [...resources.keys()],
        );
        trials.push({ transferMs, assets: resources.size });
      } finally {
        await page.context().close();
      }
      continue;
    }
    const trial = {};
    for (const isPublic of [true, false]) {
      const page = await browser.newPage(browserOptions(profile));
      let timer;
      try {
        await applyProfile(page, { profile, timeout: 15000 });
        const requests = [];
        page.on("request", (r) => requests.push(new URL(r.url()).pathname));
        let mark;
        const ready = new Promise((resolve) => {
          mark = resolve;
        });
        await page.exposeFunction("reportShellReady", mark);
        let markRefresh;
        const refreshed = new Promise((resolve) => {
          markRefresh = resolve;
        });
        await page.exposeFunction("reportRefresh", markRefresh);
        await page.addInitScript((path) => {
          const observer = new PerformanceObserver((list) => {
            const refresh = list
              .getEntries()
              .find((entry) => new URL(entry.name).pathname === path);
            if (refresh) {
              observer.disconnect();
              window.reportRefresh({
                refreshStartMs: Math.round(refresh.startTime),
                refreshDurationMs: Math.round(refresh.duration),
              });
            }
          });
          observer.observe({ type: "resource" });
        }, refreshPath);
        if (!isPublic && mode === "--identity") {
          // Early identity may finish before React mounts. Count requests only
          // after the app actually accepts the synthetic proof for a lease.
          await page.addInitScript(() => {
            const put = IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put = function (...args) {
              const request = put.apply(this, args);
              if (
                this.name === "profiles" &&
                args[0]?.identity?.id === "fixture"
              )
                this.transaction.addEventListener(
                  "complete",
                  () => {
                    window.fixtureLeaseReady = performance.now();
                  },
                  { once: true },
                );
              return request;
            };
          });
        }
        await page.goto(base + (isPublic ? publicPath : "/#/studio"), {
          waitUntil: "commit",
        });
        if (isPublic) {
          await page.getByRole("alert").first().waitFor();
          await page.locator("select").first().waitFor();
          if (requests.some((path) => privateOnly.has(path)))
            throw new Error("Private startup on a public route");
          trial.publicAlertMs = Math.round(
            await page.evaluate(() => performance.now()),
          );
        } else {
          const [shellMs, refresh] = await Promise.race([
            Promise.all([ready, refreshed]),
            new Promise((_, reject) => {
              timer = setTimeout(
                () => reject(new Error("Private startup or refresh timed out")),
                15000,
              );
            }),
          ]);
          trial.shellMs = Math.round(shellMs);
          Object.assign(trial, refresh);
          if (mode === "--identity") {
            const timing = await page.waitForFunction((path) => {
              const identity = performance.getEntriesByName(
                location.origin + path,
                "resource",
              )[0];
              return identity && Math.round(identity.startTime);
            }, identityPath);
            trial.identityStartMs = await timing.jsonValue();
            trial.shellToIdentityMs = trial.identityStartMs - trial.shellMs;
            trial.refreshEndToIdentityStartMs =
              trial.identityStartMs -
              refresh.refreshStartMs -
              refresh.refreshDurationMs;
            const lease = await page.waitForFunction(
              () => Math.round(window.fixtureLeaseReady) || false,
              undefined,
              { timeout: 10000 },
            );
            trial.leaseReadyMs = await lease.jsonValue();
            if (requests.filter((path) => path === identityPath).length !== 1)
              throw new Error("Expected one initial identity request");
          }
          const styles = [...privateOnly].filter((name) =>
            name.endsWith(".css"),
          );
          if (styles.length) {
            trial.shellStylesReadyMs = await page.evaluate((paths) => {
              const applied = new Set(
                Array.from(document.styleSheets, (sheet) =>
                  sheet.href && !sheet.disabled
                    ? new URL(sheet.href).pathname
                    : null,
                ),
              );
              const resources = performance.getEntriesByType("resource");
              return Math.round(
                Math.max(
                  ...paths.map((path) => {
                    const resource = resources.find(
                      (r) => new URL(r.name).pathname === path,
                    );
                    if (!applied.has(path) || !resource?.responseEnd)
                      throw new Error("Missing applied shell style " + path);
                    return resource.responseEnd;
                  }),
                ),
              );
            }, styles);
          }
          if (requests.filter((path) => path === refreshPath).length !== 1)
            throw new Error("Expected one session refresh");
          for (const { name } of graph.privateShell.assets) {
            const count = requests.filter((path) => path === "/" + name).length;
            if (count !== 1)
              throw new Error(`Expected one request for ${name}, saw ${count}`);
          }
        }
        // Static closure checks cannot catch a speculative dynamic import.
        if (
          requests.some((path) =>
            /^\/assets\/(password-reset-page|booking-workspace-picker|cookie-preferences-dialog|pwa-install-steps|account-menu|page-create-options)-[\w-]{8}\.js$/.test(
              path,
            ),
          )
        )
          throw new Error("Unrelated route code requested during startup");
      } finally {
        clearTimeout(timer);
        await page.context().close();
      }
    }
    trials.push(trial);
  }
  console.log(
    JSON.stringify(
      {
        profile,
        brotliQuality,
        ...(mode === "--identity" && { syntheticIdentity: true }),
        ...(transferOnly && { studioAssetsOnly: true }),
        trials,
      },
      null,
      2,
    ),
  );
  for (const [limit, metric] of [
    [budget, "shellToIdentityMs"],
    [refreshBudget, "refreshEndToIdentityStartMs"],
  ]) {
    if (limit === undefined) continue;
    const gaps = trials.map((trial) => trial[metric]).sort((a, b) => a - b);
    const mid = Math.floor(gaps.length / 2);
    const median =
      gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
    if (median > Number(limit)) {
      console.error(
        `Median ${metric} of ${median} ms exceeds ${limit} ms on ${profile}`,
      );
      process.exitCode = 1;
    }
  }
} finally {
  server.close();
  await browser.close();
}
