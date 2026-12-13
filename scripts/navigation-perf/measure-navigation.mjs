/**
 * Measure cold load and SPA returns for Studio, Request, Office, Pages and
 * Flows. See docs/guides/spa-build-performance.md for environment variables,
 * profile settings and the meaning of each threshold.
 * Use --route-studio /crm for older builds.
 */

import { verifyRequestSave } from "./request-save-recovery.mjs";
import { assertFixtureOrigin, verifySaveRecovery } from "./save-recovery.mjs";
import { memoryLimits, cpuSnapshot, startCpuCapture } from "./cpu.mjs";
import { createHmac, randomUUID } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";

export const JOURNEY_DEFS = [
  ...["office", "pages", "flows"].map((name) => ({
    name: name + "-myday-" + name,
    steps: [name, "myDay", name],
  })),
  { name: "studio-myday-studio", steps: ["studio", "myDay", "studio"] },
  {
    name: "studio-request-studio",
    steps: ["studio", "saviaRequest", "studio"],
  },
  {
    name: "request-myday-request",
    steps: ["saviaRequest", "myDay", "saviaRequest"],
  },
];

// Keep the independent cold test grid unchanged. This opt-in run measures
// subscription churn and every return inside one authenticated document.
const workspace = ["studio", "saviaRequest", "office", "pages", "flows"];
export const WORKSPACE_LOOP = "workspace-loop";

export function selectJourneys(name) {
  if (name === WORKSPACE_LOOP)
    return [{ name, steps: [...workspace, ...workspace, workspace[0]] }];
  if (name === undefined) return JOURNEY_DEFS;
  const selection = JOURNEY_DEFS.filter((journey) => journey.name === name);
  if (!selection.length) throw new Error("Unknown navigation journey");
  return selection;
}

export function isTestTopology(name) {
  return ["local-loopback", "nas-loopback", "local-browser-nas"].includes(name);
}

export function parseArgs(argv) {
  const out = {
    base: "http://127.0.0.1:5173",
    out: "scripts/navigation-perf/after.json",
    headed: false,
    profile: "desktop",
    check: false,
    timeout: 60000,
    routeFlows: "/savia-flows",
    routeStudio: "/studio",
    routeMyDay: "/my-day",
    routeSaviaRequest: "/savia-request",
  };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--base") out.base = argv[++i];
    else if (argv[i] === "--out") out.out = argv[++i];
    else if (argv[i] === "--timeout-ms") out.timeout = Number(argv[++i]);
    else if (argv[i] === "--journey") out.journey = argv[++i] ?? "";
    else if (argv[i] === "--after-return") out.afterReturn = true;
    else if (argv[i] === "--server-rejection") out.serverRejection = true;
    else if (argv[i] === "--lost-ack") out.lostAck = true;
    else if (argv[i] === "--request-save-fixture") out.requestSave = true;
    else if (argv[i] === "--save-fixture") out.saveFixture = true;
    else if (argv[i] === "--stall-studio-catalog") out.stallCatalog = true;
    else if (argv[i] === "--row-feedback") out.rowFeedback = true;
    else if (argv[i] === "--row-feedback-samples") {
      out.rowFeedback = true;
      out.rowFeedbackSamples = Number(argv[++i]);
      if (
        !Number.isSafeInteger(out.rowFeedbackSamples) ||
        out.rowFeedbackSamples < 1 ||
        out.rowFeedbackSamples > 30
      )
        throw new Error("Expected 1 to 30 row feedback samples");
    } else if (argv[i] === "--control-feedback") out.controlFeedback = true;
    else if (argv[i] === "--flows-routes") out.flowsRoutes = true;
    else if (argv[i] === "--scroll") out.scroll = true;
    else if (argv[i] === "--cpu") out.cpu = true;
    else if (argv[i] === "--check") out.check = true;
    else if (argv[i] === "--topology") {
      const topology = argv[++i];
      if (!isTestTopology(topology)) throw new Error("Unknown test topology");
      out.topology = topology;
    } else if (argv[i] === "--profile") out.profile = argv[++i];
    else if (argv[i] === "--route-flows") out.routeFlows = argv[++i];
    else if (argv[i] === "--headed") out.headed = true;
    else if (argv[i] === "--route-studio") out.routeStudio = argv[++i];
    else if (argv[i] === "--route-myday") out.routeMyDay = argv[++i];
    else if (argv[i] === "--route-request") out.routeSaviaRequest = argv[++i];
  }
  if (!["desktop", "mobile", "slow-mobile"].includes(out.profile))
    throw new Error("Unknown navigation profile");
  if (!Number.isSafeInteger(out.timeout) || out.timeout <= 0)
    throw new Error("Invalid navigation timeout");
  if (out.requestSave) {
    if (
      out.saveFixture ||
      out.afterReturn ||
      out.serverRejection ||
      out.lostAck ||
      out.journey
    )
      throw new Error("Request save requires a separate fixture run");
    out.saveFixture = true;
  }
  if (out.serverRejection && !out.saveFixture)
    throw new Error("Server rejection requires --save-fixture");
  if (out.serverRejection && out.lostAck)
    throw new Error("Choose either --server-rejection or --lost-ack");
  if (out.lostAck && !out.saveFixture)
    throw new Error("Lost acknowledgement requires --save-fixture");
  if (out.afterReturn && !out.saveFixture)
    throw new Error("Return recovery requires --save-fixture");
  if (out.cpu && out.saveFixture)
    throw new Error("CPU capture requires a navigation journey");
  if (out.saveFixture) assertFixtureOrigin(out.base);
  out.journeys = selectJourneys(out.journey);
  if (out.stallCatalog) {
    assertFixtureOrigin(out.base);
    if (
      out.saveFixture ||
      out.journeys.length !== 1 ||
      out.journeys[0].steps[0] !== "studio"
    )
      throw new Error("Select a single Studio journey for catalog recovery");
  }
  if (
    out.scroll &&
    (out.saveFixture || !out.journeys.some((j) => j.steps.at(-1) === "studio"))
  )
    throw new Error("Scrolling requires a Studio journey");
  if (
    out.flowsRoutes &&
    (out.saveFixture || !out.journeys.some((j) => j.steps.at(-1) === "flows"))
  )
    throw new Error("Flows route checks require a Flows journey");
  if (out.rowFeedback && !out.scroll)
    throw new Error("Row feedback requires --scroll");
  if (
    out.controlFeedback &&
    (out.saveFixture ||
      !out.journeys.some(
        (j) => j.name === WORKSPACE_LOOP || hasControlProbe(j.steps[0]),
      ))
  )
    throw new Error("Control feedback requires a Pages or Request round trip");
  return out;
}

export function summarizeRequests(requests) {
  const byEndpoint = {};
  const httpErrors = {};
  let apiMs = 0;
  for (const r of requests) {
    const key = `${r.method} ${new URL(r.url).pathname}`;
    byEndpoint[key] = (byEndpoint[key] ?? 0) + 1;
    if (r.status >= 400) {
      const error = r.status + " " + key;
      httpErrors[error] = (httpErrors[error] ?? 0) + 1;
    }
    if (r.url.includes("/api/") || r.url.includes("/v1/"))
      apiMs += r.durationMs ?? 0;
  }
  return { byEndpoint, httpErrors, apiMs: Math.round(apiMs) };
}

export function summarizePerfEntries(entries) {
  let jsBytes = 0;
  let jsMs = 0;
  for (const e of entries) {
    const name = e.name ?? "";
    const isScript =
      e.initiatorType === "script" ||
      /\.(js|mjs|cjs|ts|tsx|jsx)(\?|#|$)/.test(name);
    if (e.entryType === "resource" && isScript) {
      jsBytes += e.transferSize ?? e.decodedBodySize ?? 0;
      jsMs += e.duration ?? 0;
    }
  }
  return { jsBytes: Math.round(jsBytes), jsMs: Math.round(jsMs) };
}

// Measure browser scheduling as well as transfer, without reporting URLs.
export function workspaceCatalogTiming(entries) {
  return firstFetchTiming(entries, "/v1/tenant-workspaces");
}

export function coldSessionTimings(entries) {
  const pagesIndex = entries.find((entry) => {
    if (entry.initiatorType !== "fetch") return false;
    const url = new URL(entry.name);
    return url.pathname === "/v1/pages" && !url.searchParams.get("q");
  });
  return {
    sessionRefresh: firstFetchTiming(entries, "/api/auth/admin/refresh"),
    identity: firstFetchTiming(entries, "/v1/identity/me"),
    sessionProfile: firstFetchTiming(entries, "/api/auth/get-session"),
    workspaceCatalog: workspaceCatalogTiming(entries),
    pagesIndex: pagesIndex && requestTiming(pagesIndex, 0),
    workspaceOptions: firstFetchTiming(entries, "/v1/workspace-options"),
    officeAvailability: firstFetchTiming(entries, "/v1/office-settings"),
  };
}

function firstFetchTiming(entries, path) {
  const catalog = entries.find(
    (entry) =>
      entry.initiatorType === "fetch" && new URL(entry.name).pathname === path,
  );
  if (!catalog) return undefined;
  return fetchTiming(catalog, 0);
}

// Match exact paths and emit only fixed labels. The return journey shares
// a performance clock with earlier routes, including outstanding reads.
export function studioReadTimings(entries, route, start) {
  const { pathname, searchParams } = new URL(route, "http://localhost");
  const tenant = searchParams.get("tenantId");
  const object = searchParams.get("object");
  if (
    !["/studio", "/crm"].includes(pathname) ||
    !/^\d+$/.test(tenant) ||
    !Number.isFinite(start)
  )
    return [];
  const prefix = "/v1/studio/" + tenant + "/api/";
  const paths = new Map([
    [prefix + "objects", "objects"],
    [prefix + "bootstrap", "bootstrap"],
    [prefix + "local-sync/manifest", "manifest"],
    [prefix + "extensions", "extensions"],
  ]);
  if (object) {
    const collection = encodeURIComponent(object);
    paths.set(prefix + "views/" + collection, "views");
    paths.set(prefix + "records/" + collection, "records");
    paths.set(prefix + "local-sync/pull/" + collection, "pull");
  }
  return entries
    .flatMap((entry) => {
      if (entry.initiatorType !== "fetch" || entry.startTime < start) return [];
      const read = paths.get(new URL(entry.name).pathname);
      if (!read) return [];
      return [{ read, ...requestTiming(entry, start) }];
    })
    .sort((a, b) => a.startMs - b.startMs);
}

// Report timing only, without subscription topics, URLs or ticket values.
// Resource Timing may omit aborted or still pending requests. Keep the
// independent Playwright request counts for measuring connection churn.
export function realtimeTicketTimings(entries, start) {
  if (!Number.isFinite(start)) return [];
  return entries
    .filter(
      (entry) =>
        entry.initiatorType === "fetch" &&
        entry.startTime >= start &&
        new URL(entry.name).pathname === "/v1/realtime/ticket",
    )
    .map((entry) => requestTiming(entry, start))
    .sort((a, b) => a.startMs - b.startMs);
}

function requestTiming(entry, start) {
  const { requestStart, startTime, responseStart } = entry;
  const sent = requestStart > 0 && requestStart >= startTime;
  return {
    ...fetchTiming(entry, start),
    beforeRequestMs: sent ? Math.round(requestStart - startTime) : null,
    requestToFirstByteMs:
      sent && responseStart >= requestStart
        ? Math.round(responseStart - requestStart)
        : null,
  };
}

function fetchTiming({ startTime, duration, responseStart }, start) {
  return {
    startMs: Math.round(startTime - start),
    durationMs: Math.round(duration),
    // Cross-origin resources can hide responseStart.
    firstByteMs:
      responseStart > 0 && responseStart >= startTime
        ? Math.round(responseStart - startTime)
        : null,
  };
}

export function usefulDurationMs({
  fromNavStart,
  usefulTimeMs,
  navStartTimeMs,
}) {
  if (typeof usefulTimeMs !== "number") return null;
  const start = fromNavStart ? 0 : navStartTimeMs;
  if (typeof start !== "number") return null;
  return Math.round(usefulTimeMs - start);
}

/** TOTP RFC 6238 (SHA-1, 30 s, 6 dígitos) con la clave como bytes UTF-8. */
export function totpNow(secret, at = Date.now()) {
  const counter = Math.floor(at / 1000 / 30);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", Buffer.from(secret, "utf8"))
    .update(msg)
    .digest();
  const o = h[h.length - 1] & 0xf;
  const v =
    ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(v % 10 ** 6).padStart(6, "0");
}

export async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    const fromPath = process.env.SAVIA_PLAYWRIGHT_PATH;
    if (fromPath) {
      return await import(pathToFileURL(fromPath + "/index.mjs").href);
    }
    throw new Error("no-playwright");
  }
}

/** Inicia sesión OAuth (email+password+TOTP opcional) fuera de la medición. */
async function login(page, base, email, password, totpSecret) {
  const onApp = (url) => url.startsWith(base + "/#") || url === base + "/";
  await page.goto(base + "/", {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  try {
    await page.waitForURL((url) => !onApp(url.href), { timeout: 10000 });
  } catch {
    return;
  }
  await page.waitForURL(/\/api\/auth\/login/, { timeout: 20000 });
  await page
    .locator("#email, input[name=email], input[type=email]")
    .first()
    .fill(email);
  await page.locator("#password").fill(password);
  await page
    .locator('[data-oauth-form="sign-in"] button[type="submit"]')
    .click();
  if (totpSecret) {
    const codeInput = page
      .locator("input[name=code], input[inputmode=numeric]")
      .first();
    try {
      await codeInput.waitFor({ timeout: 8000 });
      // El código rota cada 30 s: si el envío cruza el cambio de ventana el
      // servidor lo rechaza; reintenta una vez con un código fresco.
      for (let attempt = 0; attempt < 2; attempt++) {
        await codeInput.fill(totpNow(totpSecret));
        await page
          .locator('[data-oauth-form="verify-totp"] button[type="submit"]')
          .click();
        try {
          await page.waitForURL((url) => onApp(url.href), { timeout: 15000 });
          break;
        } catch {
          if (attempt === 1) throw new Error("MFA rejected twice");
        }
      }
    } catch (error) {
      if (String(error?.message ?? error).includes("MFA rejected")) throw error;
      // Sin paso de MFA visible: continúa.
    }
  }
  // Espera a volver a la app (127.0.0.1 también casa con el login).
  await page.waitForURL((url) => onApp(url.href), { timeout: 60000 });
  await page.waitForSelector("main h1", { timeout: 60000 });
}

// A ticket can start before one step ends and get its response during
// the next step or a control probe. Count it once across the whole page.
export function captureJourneyTickets(
  page,
  base,
  counts = { requests: 0, throttled: 0, noResponse: 0 },
) {
  const origin = new URL(base).origin;
  const pending = new WeakSet();
  const request = (req) => {
    if (req.method() !== "POST") return;
    const url = new URL(req.url());
    if (url.origin !== origin || url.pathname !== "/v1/realtime/ticket") return;
    pending.add(req);
    counts.requests++;
    counts.noResponse++;
  };
  const response = (res) => {
    if (!pending.delete(res.request())) return;
    counts.noResponse--;
    if (res.status() === 429) counts.throttled++;
  };
  page.on("request", request);
  page.on("response", response);
  return {
    counts,
    stop() {
      page.off("request", request);
      page.off("response", response);
    },
  };
}

export function beginStepCapture(page, requests) {
  const started = new WeakSet();
  const statuses = new WeakMap();
  const onResponse = (response) => {
    const request = response.request();
    if (started.has(request)) statuses.set(request, response.status());
  };
  const onRequest = (req) => started.add(req);
  const onFinished = (req) => {
    if (!started.has(req)) return;
    try {
      // timing.responseEnd ya es relativo al inicio de la petición.
      const timing = req.timing?.();
      const durationMs =
        timing &&
        typeof timing.responseEnd === "number" &&
        timing.responseEnd >= 0
          ? timing.responseEnd
          : 0;
      requests.push({
        method: req.method(),
        url: req.url(),
        durationMs,
        status: statuses.get(req),
      });
    } catch {
      requests.push({
        method: req.method(),
        url: req.url(),
        status: statuses.get(req),
      });
    }
  };
  const onFailed = (req) => {
    if (started.has(req))
      requests.push({ method: req.method(), url: req.url(), failed: true });
  };
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfinished", onFinished);
  page.on("requestfailed", onFailed);
  return () => {
    page.off("request", onRequest);
    page.off("response", onResponse);
    page.off("requestfinished", onFinished);
    page.off("requestfailed", onFailed);
  };
}

export function armInPageMeasurement(target) {
  const clearResourceTimings = !!target;
  window.__saviaPerfObserver?.disconnect();
  cancelAnimationFrame(window.__saviaFrame);
  window.__saviaPerf = {
    longTasks: 0,
    longTaskMs: 0,
    usefulTimeMs: null,
    blankFrames: 0,
    sampledFrames: 0,
    spa: clearResourceTimings,
  };
  // Only count frames inside an established SPA workspace. A cold document
  // has no previous screen to preserve while the browser parses its HTML.
  if (clearResourceTimings) {
    const sample = () => {
      const main = document.querySelector("main.group\\/workspace");
      const content = main?.querySelector(":scope > div.flex-1");
      window.__saviaPerf.sampledFrames++;
      if (
        !content ||
        (!content.innerText.trim() &&
          !content.querySelector(
            'iframe,canvas,svg,[role="status"],[role="progressbar"],[data-slot="skeleton"]',
          ))
      )
        window.__saviaPerf.blankFrames++;
      window.__saviaFrame = requestAnimationFrame(sample);
    };
    window.__saviaFrame = requestAnimationFrame(sample);
  }
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__saviaPerf.longTasks += 1;
        window.__saviaPerf.longTaskMs += entry.duration;
        // Include only the portion after the destination became usable.
        // Entries may be delivered later than the frame they describe.
        const cutoff = window.__saviaPerf.usefulTimeMs;
        if (
          cutoff !== null &&
          window.__saviaPerf.afterUsefulLongTaskMs !== undefined
        ) {
          window.__saviaPerf.afterUsefulLongTaskMs += Math.max(
            0,
            entry.startTime +
              entry.duration -
              Math.max(cutoff, entry.startTime),
          );
        }
      }
    });
    observer.observe({ entryTypes: ["longtask"] });
    if (
      clearResourceTimings &&
      (PerformanceObserver.supportedEntryTypes?.includes("longtask") ?? true)
    )
      window.__saviaPerf.afterUsefulLongTaskMs = 0;
    window.__saviaPerfObserver = observer;
  } catch {
    // Long-task timing is optional in browsers that do not support it.
  }
  if (clearResourceTimings) performance.clearResourceTimings();
  performance.clearMarks("savia-nav-start");
  performance.mark("savia-nav-start");
  if (target) location.hash = target;
}

// Count only the part of each long animation frame before useful content.
// Script intervals may include forced layout. The render tail starts at
// styleAndLayoutStart and can include paint. These are not additive totals.
export function longFrameTiming(frames, start, end) {
  if (
    !frames ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end < start
  )
    return undefined;
  let count = 0,
    total = 0,
    script = 0,
    render = 0;
  for (const frame of frames) {
    const from = Math.max(start, frame.startTime);
    const to = Math.min(end, frame.startTime + frame.duration);
    if (to <= from) continue;
    count++;
    total += to - from;
    if (frame.styleAndLayoutStart > 0)
      render += Math.max(0, to - Math.max(from, frame.styleAndLayoutStart));
    for (const task of frame.scripts)
      script += Math.max(
        0,
        Math.min(to, task.startTime + task.duration) -
          Math.max(from, task.startTime),
      );
  }
  return {
    count,
    overlapMs: Math.round(total),
    scriptMs: Math.round(script),
    renderTailMs: Math.round(render),
  };
}

async function readInPageMeasurement(page, fromNavStart, cachedMs) {
  const measured = await page.evaluate(() => {
    cancelAnimationFrame(window.__saviaFrame);
    const usefulTimeMs = window.__saviaPerf?.usefulTimeMs;
    const navStartTimeMs = performance
      .getEntriesByName("savia-nav-start")
      .at(-1)?.startTime;
    // The parent resource timeline omits the same-origin Flows application.
    // Compare absolute clocks to avoid counting old scripts on iframe reuse.
    const flows = document.querySelector('iframe[src="/flows-ui/"]');
    const frameTiming = flows?.getClientRects().length
      ? flows.contentWindow?.performance
      : undefined;
    const start =
      performance.timeOrigin + (window.__saviaPerf?.spa ? navStartTimeMs : 0);
    const frameScripts = frameTiming
      ?.getEntriesByType("resource")
      .filter(
        (r) =>
          frameTiming.timeOrigin + r.startTime >= start &&
          /[.]m?js(?:[?#]|$)/.test(r.name),
      );
    const frameJsBytes = frameScripts?.reduce(
      (bytes, r) => bytes + r.transferSize,
      0,
    );
    // A reused frame has an older document clock. Only report initial
    // navigation and script milestones for a fresh visible dashboard.
    let flowsFrame;
    if (
      frameTiming &&
      !window.__saviaPerf?.spa &&
      frameTiming.timeOrigin >= start
    ) {
      const offset = frameTiming.timeOrigin - start;
      const navigation = frameTiming.getEntriesByType("navigation")[0];
      flowsFrame = {
        startMs: Math.round(offset),
        documentEndMs:
          navigation?.responseEnd > 0
            ? Math.round(offset + navigation.responseEnd)
            : undefined,
        scriptsEndMs: frameScripts?.length
          ? Math.round(
              offset + Math.max(...frameScripts.map((r) => r.responseEnd)),
            )
          : undefined,
      };
    }
    const resources = performance.getEntriesByType("resource").map((r) => ({
      entryType: "resource",
      initiatorType: r.initiatorType,
      name: r.name,
      duration: r.duration,
      startTime: r.startTime,
      requestStart: r.requestStart,
      responseStart: r.responseStart,
      transferSize: r.transferSize,
      decodedBodySize: r.decodedBodySize,
    }));
    try {
      window.__saviaPerfObserver?.disconnect();
    } catch {
      // ignore
    }
    return {
      usefulTimeMs,
      navStartTimeMs,
      frameJsBytes,
      flowsFrame,
      resources,
      // Keep script URLs, source positions and event targets out of reports.
      frames: window.PerformanceObserver?.supportedEntryTypes?.includes(
        "long-animation-frame",
      )
        ? performance.getEntriesByType("long-animation-frame").map((f) => ({
            startTime: f.startTime,
            duration: f.duration,
            styleAndLayoutStart: f.styleAndLayoutStart,
            scripts: f.scripts.map(({ startTime, duration }) => ({
              startTime,
              duration,
            })),
          }))
        : undefined,
      longTasks: window.__saviaPerf ?? { longTasks: 0, longTaskMs: 0 },
    };
  });
  measured.timeToUsefulMs = usefulDurationMs({
    fromNavStart,
    usefulTimeMs: measured.usefulTimeMs,
    navStartTimeMs: measured.navStartTimeMs,
  });
  measured.longFramesBeforeUseful = longFrameTiming(
    measured.frames,
    fromNavStart ? 0 : measured.navStartTimeMs,
    measured.usefulTimeMs,
  );
  delete measured.frames;
  delete measured.usefulTimeMs;
  measured.resourceStartMs = fromNavStart ? 0 : measured.navStartTimeMs;
  delete measured.navStartTimeMs;
  measured.timeToCachedMs = cachedMs;
  return measured;
}

export function assetTimings(entries, base) {
  const origin = new URL(base).origin;
  return entries
    .flatMap((entry) => {
      const url = new URL(entry.name);
      if (
        url.origin !== origin ||
        (!/^\/assets\/[\w.-]+\.(?:m?js|css)$/.test(url.pathname) &&
          !/^\/flows-ui\/assets\/index-[\w-]{8}\.js$/.test(url.pathname))
      )
        return [];
      return [
        {
          file: url.pathname.startsWith("/flows-ui/")
            ? url.pathname.slice(1)
            : url.pathname.slice(8),
          startMs: Math.round(entry.startTime),
          endMs: Math.round(entry.startTime + entry.duration),
          bytes: entry.transferSize,
        },
      ];
    })
    .sort((a, b) => a.startMs - b.startMs);
}

function finishStep(label, route, navigationKind, requests, measured, hash) {
  const { byEndpoint, apiMs, httpErrors } = summarizeRequests(requests);
  const { jsBytes, jsMs } = summarizePerfEntries(measured.resources);
  const studioReads = studioReadTimings(
    measured.resources,
    route,
    measured.resourceStartMs,
  );
  return {
    label,
    route,
    hash,
    navigationKind,
    timeToCachedMs: measured.timeToCachedMs,
    timeToUsefulMs: measured.timeToUsefulMs,
    ...(studioReads.length ? { studioReads } : {}),
    realtimeTicketTimings: realtimeTicketTimings(
      measured.settledTickets ?? measured.resources,
      measured.resourceStartMs,
    ),
    requestCount: requests.length,
    requestsByEndpoint: byEndpoint,
    httpErrors,
    apiDurationMs: apiMs,
    ...(navigationKind === "full-load"
      ? coldSessionTimings(measured.resources)
      : {}),
    moduleJsBytes: jsBytes,
    frameJsBytes: measured.frameJsBytes,
    flowsFrame: measured.flowsFrame,
    settledFrameJsBytes: measured.settledFrameJsBytes,
    moduleJsMs: Math.round(jsMs),
    blankFrames: measured.longTasks.blankFrames,
    sampledFrames: measured.longTasks.sampledFrames,
    longFramesBeforeUseful: measured.longFramesBeforeUseful,
    longTasks: measured.longTasks.longTasks,
    longTaskMs: Math.round(measured.longTasks.longTaskMs ?? 0),
    ...(Number.isFinite(measured.longTasks.afterUsefulLongTaskMs)
      ? {
          afterUsefulLongTaskMs: Math.round(
            measured.longTasks.afterUsefulLongTaskMs,
          ),
        }
      : {}),
  };
}

// Require destination-specific controls. A stale heading or a permission
// screen must not satisfy the readiness check just because the hash changed.
export function routeReady({ route, useful, scroll }) {
  const path = route.split("?")[0];
  if (location.hash.slice(1).split("?")[0] !== path) return false;
  const visible = (selector) =>
    Array.from(document.querySelectorAll(selector)).find(
      (el) => el.getClientRects().length,
    );
  let ready = false;
  if (path === "/office-suite")
    ready = !!visible("#new-office-document + form button[aria-pressed]");
  else if (path === "/pages")
    ready = !!visible(
      useful
        ? ".pages-home .pages-list, .pages-home .pages-empty"
        : ".pages-home h1",
    );
  else if (path === "/savia-flows") {
    const frame = visible('iframe[src="/flows-ui/"]');
    ready =
      !!frame &&
      (!useful ||
        (frame.parentElement.getAttribute("aria-busy") !== "true" &&
          !!frame.contentDocument
            ?.querySelector(
              '[data-tour="workflows-card"] a[href$="/workflows"]',
            )
            ?.getClientRects().length));
  } else if (path === "/savia-request")
    ready = !!visible("#workspace-flow-selector");
  else if (path === "/my-day")
    ready = /^(Mi día|My day|Meu dia)$/i.test(
      visible("main main h1")?.textContent?.trim() ?? "",
    );
  else if (path === "/studio" || path === "/crm") {
    if (useful && scroll) {
      const table = visible(
        '.savia-crm .records-table [data-slot="table-container"]',
      );
      // Empty states and loading placeholders also render table cells.
      // A scrolling journey needs actual records in a scrollable viewport.
      ready =
        !!table &&
        table.clientHeight > 0 &&
        table.scrollHeight > table.clientHeight &&
        !!table.querySelector("tbody tr[aria-rowindex] td")?.getClientRects()
          .length;
    } else
      ready = !!visible(
        useful
          ? ".savia-crm .records-table tbody tr td, .savia-crm .screens-page button"
          : ".savia-crm .page-heading h1",
      );
  }
  if (ready) {
    const now = performance.now();
    window.__saviaPerf.cachedTimeMs ??= now;
    if (useful) window.__saviaPerf.usefulTimeMs ??= now;
  }
  return ready;
}

async function waitCached(page, route) {
  await page.waitForFunction(routeReady, { route, useful: false });
  return page.evaluate(() =>
    Math.round(
      window.__saviaPerf.cachedTimeMs -
        (window.__saviaPerf.spa
          ? performance.getEntriesByName("savia-nav-start").at(-1).startTime
          : 0),
    ),
  );
}

function waitUseful(page, route, scroll) {
  return page.waitForFunction(routeReady, { route, useful: true, scroll });
}

export async function coldFailureSnapshot(page, base, route) {
  let timer;
  try {
    return await Promise.race([
      new Promise((resolve) => {
        timer = setTimeout(resolve, 2000);
      }),
      readColdSnapshot(page, base, route),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readColdSnapshot(page, base, route) {
  const snapshot = await page.evaluate(
    (expected) => ({
      routeMatched: location.hash.slice(1).split("?")[0] === expected,
      cachedMs: window.__saviaPerf?.cachedTimeMs,
      usefulMs: window.__saviaPerf?.usefulTimeMs,
      elapsedMs: Math.round(performance.now()),
      resources: performance.getEntriesByType("resource").map((r) => ({
        name: r.name,
        initiatorType: r.initiatorType,
        responseStart: r.responseStart,
        responseStatus: r.responseStatus,
        startTime: r.startTime,
        duration: r.duration,
        transferSize: r.transferSize,
      })),
    }),
    route.split("?")[0],
  );
  const { resources, ...state } = snapshot;
  const api = resources.flatMap((resource) => {
    if (resource.initiatorType !== "fetch") return [];
    const path = new URL(resource.name).pathname;
    // Report only known route categories, never tenant, record or collection IDs.
    const group =
      /^\/v1\/studio\/[^/]+\/api\/(objects|views|records|extensions|local-sync)(?:\/|$)/.exec(
        path,
      )?.[1] ??
      /^\/(?:api|v1)\/(auth\/admin\/refresh|identity\/me|tenant-workspaces|workspace-options)$/.exec(
        path,
      )?.[1];
    if (!group) return [];
    return [
      {
        group,
        status: resource.responseStatus,
        startMs: Math.round(resource.startTime),
        durationMs: Math.round(resource.duration),
      },
    ];
  });
  return { ...state, assets: assetTimings(resources, base), api };
}

async function measureFullLoad(page, base, route, label, cpuLimit, scroll) {
  const requests = [];
  const stop = beginStepCapture(page, requests);
  await page.addInitScript(armInPageMeasurement, false);
  const inspector = await page.context().newCDPSession(page);
  try {
    // Explicitly discard HTTP cache before measuring the cold document.
    await inspector.send("Network.clearBrowserCache");
  } finally {
    await inspector.detach();
  }
  // El query `cold` fuerza una recarga completa del documento: solo con el
  // hash el navegador no recargaría y la "primera visita" sería ficticia.
  const stopCpu = startCpuCapture(cpuLimit);
  await page.goto(`${base}/?cold=${encodeURIComponent(label)}#${route}`, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });
  // The init script installs the observer and start mark before app code runs.
  const [cachedMs] = await Promise.all([
    waitCached(page, route),
    waitUseful(page, route, scroll),
  ]);
  const cpu = stopCpu?.();
  const measured = await readInPageMeasurement(page, true, cachedMs);
  // Margen para normalización de URL (p. ej. Studio añade ?domain=...):
  // el regreso debe volver a la URL exacta ya normalizada.
  await page.waitForTimeout(1500);
  if (measured.frameJsBytes !== undefined) {
    measured.settledFrameJsBytes = await page.evaluate(() =>
      document
        .querySelector('iframe[src="/flows-ui/"]')
        ?.contentWindow?.performance.getEntriesByType("resource")
        .filter((r) => /[.]m?js(?:[?#]|$)/.test(r.name))
        .reduce((bytes, r) => bytes + r.transferSize, 0),
    );
  }
  // The shell can dispatch a ticket after useful content. Collect only
  // those timings at the same cutoff as request counts. Keep the asset
  // snapshot at first useful content for comparable startup measurements.
  const { hash, tickets } = await page.evaluate(() => ({
    hash: location.hash,
    tickets: performance
      .getEntriesByType("resource")
      .filter(
        (entry) =>
          entry.initiatorType === "fetch" &&
          new URL(entry.name).pathname === "/v1/realtime/ticket",
      )
      .map(
        ({
          startTime,
          requestStart,
          responseStart,
          duration,
          initiatorType,
          name,
        }) => ({
          startTime,
          requestStart,
          responseStart,
          duration,
          initiatorType,
          name: new URL(name).origin + "/v1/realtime/ticket",
        }),
      ),
  }));
  measured.settledTickets = tickets;
  stop();
  return {
    ...finishStep(label, route, "full-load", requests, measured, hash),
    assets: assetTimings(measured.resources, base),
    cpu,
  };
}

async function measureSpaNav(page, target, label, cpuLimit, scroll) {
  const requests = [];
  const stop = beginStepCapture(page, requests);
  // Mismo documento: se limpia el buffer para atribuir descargas al paso.
  const stopCpu = startCpuCapture(cpuLimit);
  await page.evaluate(armInPageMeasurement, target);
  const route = target.startsWith("#") ? target.slice(1) : target;
  const [cachedMs] = await Promise.all([
    waitCached(page, route),
    waitUseful(page, route, scroll),
  ]);
  const cpu = stopCpu?.();
  // Deja un margen para capturar revalidaciones y normalización de URL. El
  // tiempo útil ya quedó fijado dentro del predicado del navegador.
  await page.waitForTimeout(1500);
  const measured = await readInPageMeasurement(page, false, cachedMs);
  const hash = await page.evaluate(() => location.hash);
  stop();
  return { ...finishStep(label, route, "spa", requests, measured, hash), cpu };
}

// Local format selection does not create or save a document.
async function measureFormatFeedback(page) {
  const button = page
    .locator('#new-office-document + form button[aria-pressed="false"]')
    .first();
  await button.evaluate((el) => {
    el.addEventListener(
      "click",
      (event) => {
        const sample = () => {
          if (el.getAttribute("aria-pressed") === "true")
            window.__saviaPerf.feedback = performance.now() - event.timeStamp;
          else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      },
      { once: true },
    );
  });
  await button.click({ timeout: 5000 });
  await page.waitForFunction(
    () => Number.isFinite(window.__saviaPerf.feedback),
    null,
    { timeout: 5000 },
  );
  return page.evaluate(() => window.__saviaPerf.feedback);
}

export function hasControlProbe(module) {
  return module === "pages" || module === "saviaRequest";
}

// Serialized into the browser. Separate event delivery and DOM changes
// from the first frame with an on-screen target, including portalled menus.
export function armControlFeedback(button, menu) {
  const probe = { feedbackMs: null, deliveryMs: null, controlActiveMs: null };
  button.addEventListener(
    menu ? "pointerdown" : "click",
    (event) => {
      probe.deliveryMs = performance.now() - event.timeStamp;
      const attribute = menu ? "aria-expanded" : "aria-selected";
      const observer = new MutationObserver(() => {
        if (button.getAttribute(attribute) === "true") {
          probe.controlActiveMs = performance.now() - event.timeStamp;
          observer.disconnect();
        }
      });
      observer.observe(button, { attributeFilter: [attribute] });
      const sample = () => {
        const target = menu
          ? document.getElementById(button.getAttribute("aria-controls"))
          : button;
        const active = button.getAttribute(attribute) === "true";
        const elapsed = performance.now() - event.timeStamp;
        if (active && target?.isConnected) {
          const box = target.getBoundingClientRect();
          const style = getComputedStyle(target);
          if (
            box.width > 0 &&
            box.height > 0 &&
            box.right > 0 &&
            box.bottom > 0 &&
            box.left < innerWidth &&
            box.top < innerHeight &&
            style.visibility === "visible" &&
            Number(style.opacity) > 0
          ) {
            probe.feedbackMs = elapsed;
            observer.disconnect();
            return;
          }
        }
        if (elapsed < 5000) requestAnimationFrame(sample);
        else observer.disconnect();
      };
      requestAnimationFrame(sample);
    },
    { capture: true, once: true },
  );
  return probe;
}

async function measureControlFeedback(page, module) {
  const menu = module === "pages";
  const action = menu
    ? page.locator(
        '.pages-home-heading button[aria-haspopup="menu"][aria-expanded="false"]',
      )
    : page
        .locator('[role="tablist"][aria-label="Editor de flow"]')
        .getByRole("tab", { name: "Variables", exact: true });
  await action.waitFor({ state: "visible", timeout: 5000 });
  if (!menu && (await action.getAttribute("aria-selected")) !== "false")
    throw new Error("Expected an inactive Variables tab");
  const probe = await action.evaluateHandle(armControlFeedback, menu);
  try {
    await action.click({ timeout: 5000 });
    const measurement = await page.waitForFunction(
      (state) => (Number.isFinite(state.feedbackMs) ? state : false),
      probe,
      { timeout: 5000 },
    );
    const timings = await measurement.jsonValue();
    await measurement.dispose();
    if (menu) {
      await page.keyboard.press("Escape");
      await page
        .locator(
          '.pages-home-heading button[aria-haspopup="menu"][aria-expanded="false"]',
        )
        .waitFor({ timeout: 5000 });
    } else {
      const steps = page
        .locator('[role="tablist"][aria-label="Editor de flow"]')
        .getByRole("tab", { name: /^Pasos\b/ });
      await steps.click({ timeout: 5000 });
      if ((await steps.getAttribute("aria-selected")) !== "true")
        throw new Error("Steps tab did not reopen");
    }
    return timings;
  } finally {
    await probe.dispose();
  }
}

// Runs inside the Flows iframe. Keep the click and frame on the same clock.
export function armRouteFrame(link, selector) {
  const probe = { frameMs: null };
  link.addEventListener(
    "click",
    (event) => {
      const sample = () => {
        const target = document.querySelector(selector);
        const elapsed = performance.now() - event.timeStamp;
        if (
          target?.getClientRects().length &&
          getComputedStyle(target).visibility === "visible"
        ) {
          probe.frameMs = Math.round(elapsed);
        } else if (elapsed < 60000) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    },
    { capture: true, once: true },
  );
  return probe;
}

export function flowsClickObstacle(link) {
  const rect = link.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const hit = document.elementFromPoint(x, y);
  if (!hit) return "outside-frame";
  if (!link.contains(hit)) return "frame-overlay";
  const frame = window.frameElement;
  if (!frame) return "unavailable";
  const box = frame.getBoundingClientRect();
  const host = window.parent.document.elementFromPoint(
    box.left + frame.clientLeft + x,
    box.top + frame.clientTop + y,
  );
  if (!host) return "outside-host";
  if (host === frame) return "clear";
  return host.closest('[role="dialog"],dialog')
    ? "host-dialog"
    : "host-overlay";
}

// After the timed return, exercise deferred pages without creating a workflow.
async function checkFlowsRoutes(page) {
  const frame = page.frameLocator('iframe[src="/flows-ui/"]');
  const screens = [
    [
      "workflows",
      '[data-tour="workflows-card"] a[href$="/workflows"]',
      'input[placeholder="Search workflows..."]:not([aria-busy="true"])',
      'input[placeholder="Search workflows..."]',
    ],
    [
      "templates",
      'a[href$="/templates"]',
      'input[placeholder="Search templates..."]:not([aria-busy="true"])',
      'input[placeholder="Search templates..."]',
    ],
  ];
  const timings = {};
  for (const [name, link, destination, search] of screens) {
    const action = frame.locator(link).filter({ visible: true }).first();
    await action.waitFor();
    // Sample search first so a ready response in the same frame cannot
    // precede its input when the two callbacks round to different times.
    const searchProbe = await action.evaluateHandle(armRouteFrame, search);
    let probe;
    try {
      probe = await action.evaluateHandle(armRouteFrame, destination);
      const start = performance.now();
      try {
        await action.click();
      } catch (error) {
        // A visible link can be covered in either the iframe or its host.
        // Report only a fixed category, never DOM text or Playwright logs.
        const obstacle = await action
          .evaluate(flowsClickObstacle, undefined, { timeout: 1500 })
          .catch(() => "unavailable");
        throw new Error("FlowsClick:" + name + ":" + obstacle, {
          cause: error,
        });
      }
      await frame.locator(destination).waitFor({ state: "visible" });
      timings[name + "Ms"] = Math.round(performance.now() - start);
      const frameMs = await probe.evaluate(async (value) => {
        await new Promise(requestAnimationFrame);
        return value.frameMs;
      });
      if (!Number.isFinite(frameMs))
        throw new Error("Missing Flows route frame");
      const searchMs = await searchProbe.evaluate((value) => value.frameMs);
      if (!Number.isFinite(searchMs))
        throw new Error("Missing Flows search frame");
      timings[name + "FrameMs"] = frameMs;
      timings[name + "SearchFrameMs"] = searchMs;
    } finally {
      await searchProbe.dispose();
      await probe?.dispose();
    }
  }
  return timings;
}

// Measure selection only. Never invoke a record action or the bulk toolbar.
async function measureRowFeedback(page, cpuLimit) {
  const row = page.locator(".records-table tbody tr[aria-rowindex]").first();
  const checkbox = row.locator('input[type="checkbox"]');
  await checkbox.waitFor({ timeout: 5000 }).catch(() => {
    throw new Error("RowCheckbox: unavailable");
  });
  if (await checkbox.isChecked())
    throw new Error("Expected an unselected record");
  await checkbox.evaluate((input) => {
    window.__saviaPerf.rowFeedback = undefined;
    input.addEventListener(
      "click",
      (event) => {
        const deliveryMs = performance.now() - event.timeStamp;
        const sample = () => {
          if (
            input.isConnected &&
            input.checked &&
            input.getClientRects().length
          )
            window.__saviaPerf.rowFeedback = {
              deliveryMs,
              feedbackMs: performance.now() - event.timeStamp,
            };
          else if (performance.now() - event.timeStamp < 5000)
            requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      },
      { once: true },
    );
  });
  const stopCpu = startCpuCapture(cpuLimit);
  await checkbox.click({ timeout: 5000 });
  await page.waitForFunction(
    () => Number.isFinite(window.__saviaPerf.rowFeedback?.feedbackMs),
    null,
    { timeout: 5000 },
  );
  const feedbackCpu = stopCpu?.();
  await checkbox.uncheck({ timeout: 5000 });
  return {
    ...(await page.evaluate(() => window.__saviaPerf.rowFeedback)),
    feedbackCpu,
  };
}

// Every observed click must meet the budget. Keep CPU counters paired
// with the slowest click and preserve the individual samples for diagnosis.
export function summarizeRowFeedback(samples) {
  if (
    !samples.length ||
    samples.some(
      ({ deliveryMs, feedbackMs }) =>
        !Number.isFinite(deliveryMs) ||
        !Number.isFinite(feedbackMs) ||
        deliveryMs < 0 ||
        feedbackMs < deliveryMs,
    )
  )
    throw new Error("Invalid row feedback sample");
  const slowest = samples.reduce((a, b) =>
    a.feedbackMs >= b.feedbackMs ? a : b,
  );
  return {
    feedbackMs: slowest.feedbackMs,
    feedbackCpu: slowest.feedbackCpu,
    rowFeedbackSamples: samples,
  };
}

async function checkRowHint(page) {
  const action = page
    .locator(".records-table tbody tr[aria-rowindex]")
    .first()
    .locator(".records-table-row-delete");
  await action.focus({ timeout: 5000 });
  // Enter with a real keyboard event after the preceding pointer selection.
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  if (!(await action.evaluate((button) => button === document.activeElement)))
    throw new Error("RowFocus: failed to tab to the action");
  const hint = page.getByRole("tooltip");
  await hint.waitFor({ timeout: 5000 }).catch(() => {
    throw new Error("RowHintOpen: tooltip did not appear");
  });
  await page.keyboard.press("Escape");
  await hint.waitFor({ state: "hidden", timeout: 5000 }).catch(() => {
    throw new Error("RowHintClose: Escape did not close the tooltip");
  });
  if (!(await action.evaluate((button) => button === document.activeElement)))
    throw new Error("RowHintFocus: action lost keyboard focus");
}

export function summarizeScroll({ intervals, blankFrames, distance }) {
  const sorted = [...intervals].sort((a, b) => a - b);
  return {
    distance,
    blankFrames,
    frames: intervals.length,
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null,
    over50Ms: intervals.filter((ms) => ms > 50).length,
  };
}

async function measureTableScroll() {
  const table = document.querySelector(
    '.savia-crm .records-table [data-slot="table-container"]',
  );
  if (!table || table.scrollHeight <= table.clientHeight)
    throw new Error("No scrollable table");
  const initial = table.scrollTop;
  const end = table.scrollHeight - table.clientHeight;
  const intervals = [];
  let blankFrames = 0;
  let distance = 0;
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  try {
    let previous = await frame();
    for (let i = 1; i <= 120; i++) {
      table.scrollTop = initial + ((end - initial) * Math.min(i, 120 - i)) / 60;
      const now = await frame();
      intervals.push(now - previous);
      previous = now;
      distance = Math.max(distance, Math.abs(table.scrollTop - initial));
      const bounds = table.getBoundingClientRect();
      const top =
        table.querySelector("thead")?.getBoundingClientRect().bottom ??
        bounds.top;
      if (
        ![...table.querySelectorAll("tbody tr[aria-rowindex]")].some((row) => {
          const rect = row.getBoundingClientRect();
          return (
            rect.bottom > Math.max(0, top) &&
            rect.top < Math.min(innerHeight, bounds.bottom) &&
            rect.height > 0
          );
        })
      )
        blankFrames++;
    }
    return { intervals, blankFrames, distance };
  } finally {
    table.scrollTop = initial;
  }
}

export function navigationFailures(
  journeys,
  expectedJourneys = JOURNEY_DEFS,
  requireScroll = false,
  requireRowFeedback = false,
  requireControlFeedback = false,
  requireFlowsRoutes = false,
) {
  const failures = [];
  for (const expected of expectedJourneys) {
    const run = journeys.find((journey) => journey.name === expected.name);
    if (run?.error || run?.steps?.length !== expected.steps.length) {
      failures.push(expected.name + " incomplete");
      continue;
    }
    if (
      run.journeyTickets?.throttled > 0 &&
      !run.steps.some(
        (step) => step.httpErrors?.["429 POST /v1/realtime/ticket"],
      )
    )
      failures.push(expected.name + " realtime throttled");
    if (expected.steps.at(-1) === "flows") {
      const routes = run.steps.at(-1).flowsRoutes;
      if (requireFlowsRoutes || routes?.templatesSearchFrameMs !== undefined) {
        for (const [name, duration] of [
          // Older reports only exposed the input once the list was ready.
          [
            "workflows",
            routes?.workflowsSearchFrameMs === undefined
              ? routes?.workflowsFrameMs
              : routes.workflowsSearchFrameMs,
          ],
          ["templates", routes?.templatesSearchFrameMs],
        ]) {
          if (!Number.isFinite(duration) || duration < 0 || duration >= 50)
            failures.push(expected.name + " " + name + " feedback");
        }
        if (
          routes?.workflowsSearchFrameMs !== undefined &&
          (!Number.isFinite(routes.workflowsFrameMs) ||
            routes.workflowsFrameMs < routes.workflowsSearchFrameMs)
        )
          failures.push(expected.name + " workflow results");
        if (
          !Number.isFinite(routes?.templatesFrameMs) ||
          routes.templatesFrameMs < 0 ||
          routes.templatesFrameMs < routes.templatesSearchFrameMs
        )
          failures.push(expected.name + " template results");
      }
    }
    if (requireScroll && expected.steps.at(-1) === "studio") {
      const sample = run.steps.at(-1).scroll;
      if (!(
        sample?.distance > 0 &&
        sample.frames === 120 &&
        sample.blankFrames === 0 &&
        Number.isFinite(sample.p95Ms) &&
        sample.p95Ms > 0
      ))
        failures.push(expected.name + " scroll");
    }
    for (const [index, step] of run.steps.entries()) {
      if (
        (expected.steps[index] === "office" ||
          (hasControlProbe(expected.steps[index]) &&
            (expected.name === WORKSPACE_LOOP ||
              expected.steps[index] === expected.steps[0]) &&
            (requireControlFeedback || step.feedbackMs !== undefined)) ||
          (expected.steps[index] === "studio" &&
            index === run.steps.length - 1 &&
            (requireRowFeedback || step.feedbackMs !== undefined))) &&
        !(
          Number.isFinite(step.feedbackMs) &&
          step.feedbackMs >= 0 &&
          step.feedbackMs < 50
        )
      )
        failures.push(step.label + " feedback");
      const duration = step.timeToUsefulMs;
      const budget =
        index === 0
          ? 2000
          : expected.steps.indexOf(expected.steps[index]) < index
            ? 100
            : Infinity;
      if (
        expected.name === WORKSPACE_LOOP &&
        (!step.httpErrors || !step.requestsByEndpoint)
      )
        failures.push(step.label + " missing request counts");
      if (step.httpErrors?.["429 POST /v1/realtime/ticket"])
        failures.push(step.label + " realtime throttled");
      if (!Number.isFinite(duration) || duration < 0 || duration >= budget)
        failures.push(step.label + " readiness");
      if (index > 0 && (!(step.sampledFrames > 0) || step.blankFrames !== 0))
        failures.push(step.label + " continuity");
    }
  }
  return failures;
}

// Leave a readable report if Chromium or the local stack exits mid-run.
// Keep partial timings outside journeys so summaries and gates never treat
// them as finished samples. All writes happen outside timed interactions.
export function writeNavigationReport(results, opts, inProgress) {
  const failures = navigationFailures(
    results.journeys,
    opts.journeys,
    opts.scroll,
    opts.rowFeedback,
    opts.controlFeedback,
    opts.flowsRoutes,
  );
  writeReport(opts.out, {
    ...results,
    topology: opts.topology,
    inProgress,
    scroll: Boolean(opts.scroll),
    rowFeedback: Boolean(opts.rowFeedback),
    rowFeedbackSamples: opts.rowFeedbackSamples,
    failures,
  });
  return failures;
}

export function writeSaveReport(opts, startedAt, stage, save) {
  writeReport(opts.out, {
    profile: opts.profile,
    topology: opts.topology,
    startedAt,
    ...(opts.requestSave ? { module: "request" } : {}),
    afterReturn: !!opts.afterReturn,
    lostAck: !!opts.lostAck,
    ...(opts.serverRejection ? { serverRejection: true } : {}),
    ...(save ? { save } : { incomplete: true, stage }),
  });
}

function writeReport(out, report) {
  const temporary = out + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temporary, JSON.stringify(report, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    renameSync(temporary, out);
  } finally {
    rmSync(temporary, { force: true });
  }
}

// Hold first attempts across concurrent sidebar and Studio reads. The client
// reuses the Headers object on retry. Compare object identity only, without
// inspecting or serializing headers or payloads.
export function stallStudioCatalog() {
  if (window !== window.top) return;
  const original = window.fetch.bind(window);
  let target;
  const held = new WeakMap();
  const probe = (window.__saviaCatalogProbe = { held: 0, attempts: 0 });
  window.fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? input, location.href);
    if (
      url.origin !== location.origin ||
      !/^\/v1\/studio\/\d+\/api\/objects$/.test(url.pathname) ||
      url.search ||
      (init?.method ?? request?.method ?? "GET") !== "GET" ||
      (target && target !== url.pathname)
    )
      return original(input, init);
    const key = init?.headers;
    if (!key || typeof key !== "object") return original(input, init);
    const prior = held.get(key);
    if (!prior) {
      if (probe.retryMs !== undefined) return original(input, init);
      target = url.pathname;
      const read = { started: performance.now() };
      held.set(key, read);
      probe.held++;
      const signal = init?.signal ?? request?.signal;
      return new Promise((_, reject) => {
        const abort = () => {
          read.timeout =
            signal.reason?.name === "RequestTimeoutError" &&
            signal.reason.timeoutMs === 5000;
          read.abortMs = Math.round(performance.now() - read.started);
          reject(signal.reason);
        };
        if (signal?.aborted) abort();
        else signal?.addEventListener("abort", abort, { once: true });
      });
    }
    if (prior.retried) {
      probe.attempts++;
      return original(input, init);
    }
    prior.retried = true;
    if (probe.retryMs !== undefined) return original(input, init);
    probe.attempts = 2;
    probe.timeout = prior.timeout;
    probe.abortMs = prior.abortMs;
    probe.retryMs = Math.round(performance.now() - prior.started);
    const response = await original(input, init);
    probe.status = response.status;
    return response;
  };
}

export function recoveredCatalog(probe) {
  return (
    probe?.attempts === 2 &&
    // The timeout is armed just before fetch enters the probe. Chromium
    // can report 4,999 ms here, even with a five-second request deadline.
    probe.timeout === true &&
    probe.abortMs >= 4999 &&
    probe.retryMs >= probe.abortMs &&
    probe.retryMs < 15000 &&
    probe.status === 200
  );
}

export function browserOptions(profile) {
  return {
    serviceWorkers: "block",
    ...(profile === "desktop"
      ? {}
      : {
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
          deviceScaleFactor: 2,
        }),
  };
}

export async function applyProfile(page, opts) {
  if (opts.profile === "slow-mobile") {
    const network = await page.context().newCDPSession(page);
    await network.send("Network.enable");
    await network.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: 200000,
      uploadThroughput: 93750,
    });
  }
  page.setDefaultTimeout(opts.timeout);
}

async function main() {
  const opts = parseArgs(process.argv);
  const startedAt = new Date().toISOString();
  if (opts.saveFixture) writeSaveReport(opts, startedAt, "startup");
  const cpuLimit = opts.cpu ? cpuSnapshot().limit : undefined;
  const email = process.env.SAVIA_PERF_EMAIL;
  const password = process.env.SAVIA_PERF_PASSWORD;
  const totpSecret = process.env.SAVIA_PERF_TOTP_SECRET;
  let playwright;
  try {
    playwright = await loadPlaywright();
  } catch {
    playwright = null;
  }
  if (!playwright || !email || !password) {
    console.error(
      "Navigation checks require Playwright and SAVIA_PERF_EMAIL / SAVIA_PERF_PASSWORD. See docs/guides/spa-build-performance.md.",
    );
    process.exit(2);
  }
  const routes = {
    office: "/office-suite",
    pages: "/pages",
    flows: opts.routeFlows,
    studio: opts.routeStudio,
    myDay: opts.routeMyDay,
    saviaRequest: opts.routeSaviaRequest,
  };
  const browser = await playwright.chromium.launch({ headless: !opts.headed });
  const results = {
    cpuLimit,
    ...(opts.cpu ? memoryLimits() : {}),
    stallCatalog: Boolean(opts.stallCatalog),
    controlFeedback: Boolean(opts.controlFeedback),
    flowsRoutes: Boolean(opts.flowsRoutes),
    profile: opts.profile,
    timeoutMs: opts.timeout,
    base: opts.base,
    routes,
    startedAt: new Date().toISOString(),
    loginTickets: { requests: 0, throttled: 0, noResponse: 0 },
    journeys: [],
  };
  let authState;
  try {
    if (opts.saveFixture) {
      // A hard browser stop can bypass catch and finally. Checkpoint before
      // each stage, outside the browser's click-to-frame measurements.
      let stage = "startup";
      const mark = (next) => {
        writeSaveReport(opts, startedAt, next);
        stage = next;
      };
      try {
        const page = await browser.newPage(browserOptions(opts.profile));
        mark("login");
        await login(page, opts.base, email, password, totpSecret);
        await applyProfile(page, opts);
        const save = opts.requestSave
          ? await verifyRequestSave(page, opts.base, mark)
          : await verifySaveRecovery(
              page,
              opts.base,
              opts.afterReturn,
              { lostAck: opts.lostAck, serverRejection: opts.serverRejection },
              mark,
            );
        writeSaveReport(opts, startedAt, stage, save);
        if (
          opts.check &&
          opts.requestSave &&
          (!save.savingLabel || save.executionLabel)
        )
          process.exitCode = 1;
        if (
          opts.check &&
          [
            save.rejectedFeedbackMs,
            save.retryFeedbackMs,
            ...(opts.serverRejection ? [save.serverRetryFeedbackMs] : []),
          ].some((ms) => !Number.isFinite(ms) || ms < 0 || ms >= 50)
        )
          process.exitCode = 1;
      } catch (error) {
        console.error("Save recovery failed", stage, error.name);
        process.exitCode = 1;
      }
      return;
    }
    for (const journey of opts.journeys) {
      writeNavigationReport(results, opts);
      // Retry only the login. A failed journey must remain visible in the report.
      let done = false;
      for (let attempt = 0; attempt < 2 && !done; attempt++) {
        let context, page, ticketCapture;
        const steps = [];
        const checkpoint = () =>
          writeNavigationReport(results, opts, { name: journey.name, steps });
        let inJourney = false;
        try {
          if (!authState) {
            const loginContext = await browser.newContext(
              browserOptions(opts.profile),
            );
            let loginCapture;
            try {
              // The signed-in landing page can subscribe before we copy
              // cookies. Count every attempt separately from measured routes.
              const loginPage = await loginContext.newPage();
              loginCapture = captureJourneyTickets(
                loginPage,
                opts.base,
                results.loginTickets,
              );
              await login(loginPage, opts.base, email, password, totpSecret);
              authState = {
                cookies: await loginContext.cookies(),
                origins: [],
              };
            } finally {
              try {
                await loginContext.close();
              } finally {
                loginCapture?.stop();
              }
            }
          }
          context = await browser.newContext({
            ...browserOptions(opts.profile),
            storageState: authState,
          });
          page = await context.newPage();
          await applyProfile(page, opts);
          if (opts.stallCatalog) await page.addInitScript(stallStudioCatalog);
          ticketCapture = captureJourneyTickets(page, opts.base);
          inJourney = true;
          const destinations = new Map();
          for (let i = 0; i < journey.steps.length; i++) {
            console.log(journey.name, i);
            const screen = journey.steps[i];
            const route = routes[screen];
            const returning = destinations.has(screen);
            const visit =
              i === 0 ? "primera-visita" : returning ? "regreso" : "intermedia";
            const label =
              journey.name === WORKSPACE_LOOP
                ? `${journey.name}:${i}:${screen}:${visit}`
                : `${journey.name}:${visit}`;
            // Revisit the first normalized URL for this screen, including tenant and object.
            const target = destinations.get(screen) || route;
            steps.push(
              i === 0
                ? await measureFullLoad(
                    page,
                    opts.base,
                    route,
                    label,
                    cpuLimit,
                    opts.scroll,
                  )
                : await measureSpaNav(
                    page,
                    target,
                    label,
                    cpuLimit,
                    opts.scroll,
                  ),
            );
            if (!returning) destinations.set(screen, steps.at(-1).hash);
            if (i === 0 && opts.stallCatalog) {
              const probe = await page.evaluate(
                () => window.__saviaCatalogProbe,
              );
              steps[0].catalogRecovery = probe;
              if (!recoveredCatalog(probe))
                throw new Error("Catalog recovery failed");
            }
            if (journey.steps[i] === "studio") {
              const reused = await page.evaluate(() => {
                const table = document.querySelector(
                  ".savia-crm .records-table table",
                );
                const previous = window.__saviaStudioTable;
                window.__saviaStudioTable = table;
                return Boolean(table && table === previous);
              });
              if (returning) steps.at(-1).reusedTable = reused;
            }
            if (journey.steps[i] === "flows") {
              const reused = await page.evaluate(() => {
                const frame = document.querySelector(
                  'iframe[src="/flows-ui/"]',
                );
                const previous = window.__saviaFlowsDocument;
                window.__saviaFlowsDocument = frame?.contentDocument;
                return Boolean(previous && previous === frame?.contentDocument);
              });
              if (returning) steps.at(-1).reusedDocument = reused;
            }
            if (
              opts.controlFeedback &&
              hasControlProbe(screen) &&
              (journey.name === WORKSPACE_LOOP || screen === journey.steps[0])
            )
              Object.assign(
                steps.at(-1),
                await measureControlFeedback(page, journey.steps[i]),
              );
            if (journey.steps[i] === "office")
              steps.at(-1).feedbackMs = await measureFormatFeedback(page);
            checkpoint();
          }
          if (opts.flowsRoutes && journey.steps.at(-1) === "flows")
            steps.at(-1).flowsRoutes = await checkFlowsRoutes(page);
          if (opts.scroll && journey.steps.at(-1) === "studio") {
            steps.at(-1).scroll = summarizeScroll(
              await page.evaluate(measureTableScroll),
            );
            if (opts.rowFeedback) {
              checkpoint();
              const samples = [];
              for (let n = 0; n < (opts.rowFeedbackSamples ?? 1); n++)
                samples.push(await measureRowFeedback(page, cpuLimit));
              Object.assign(steps.at(-1), summarizeRowFeedback(samples));
              checkpoint();
              await checkRowHint(page);
            }
          }
          // Refresh cookies rotate on each full load. Carry only the latest
          // cookies into a clean context without copying application storage.
          authState = { cookies: await context.cookies(), origins: [] };
          results.journeys.push({
            name: journey.name,
            steps,
            journeyTickets: ticketCapture.counts,
          });
          done = true;
        } catch (error) {
          authState = undefined;
          console.error(
            journey.name,
            steps.length,
            error.name,
            error.message?.split(":")[0]?.match(/^[a-zA-Z.]+$/)?.[0] ??
              "failed",
          );
          if (inJourney || attempt === 1) {
            done = true;
            const coldFailure =
              inJourney && steps.length === 0 && !page.isClosed()
                ? await coldFailureSnapshot(
                    page,
                    opts.base,
                    routes[journey.steps[0]],
                  ).catch(() => undefined)
                : undefined;
            results.journeys.push({
              name: journey.name,
              coldFailure,
              journeyTickets: ticketCapture?.counts,
              error: error instanceof Error ? error.name : "Unknown error",
              stage:
                error.message?.match(
                  /^FlowsClick:(workflows|templates):(outside-frame|frame-overlay|unavailable|outside-host|clear|host-dialog|host-overlay)$/,
                )?.[0] ??
                error.message?.match(
                  /^(RowCheckbox|RowFocus|RowHintOpen|RowHintClose|RowHintFocus):/,
                )?.[1],
              steps,
            });
          }
        } finally {
          try {
            await context?.close();
          } finally {
            ticketCapture?.stop();
            if (done) writeNavigationReport(results, opts);
          }
        }
      }
    }
  } finally {
    await browser.close();
  }
  results.finishedAt = new Date().toISOString();
  const failures = writeNavigationReport(results, opts);
  if (opts.check && failures.length) process.exitCode = 1;
  console.log(`[navigation-perf] Report written to ${opts.out}`);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
