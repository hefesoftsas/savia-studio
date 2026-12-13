import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import {
  JOURNEY_DEFS,
  assetTimings,
  studioReadTimings,
  realtimeTicketTimings,
  beginStepCapture,
  captureJourneyTickets,
  coldFailureSnapshot,
  armRouteFrame,
  flowsClickObstacle,
  armControlFeedback,
  armInPageMeasurement,
  applyProfile,
  browserOptions,
  writeNavigationReport,
  writeSaveReport,
  parseArgs,
  recoveredCatalog,
  stallStudioCatalog,
  routeReady,
  selectJourneys,
  summarizeScroll,
  summarizeRowFeedback,
  navigationFailures,
  summarizePerfEntries,
  summarizeRequests,
  totpNow,
  usefulDurationMs,
  longFrameTiming,
  workspaceCatalogTiming,
  coldSessionTimings,
} from "./measure-navigation.mjs";

describe("navigation-perf aggregation", () => {
  it("attributes completions and failures only to the step that started them", () => {
    const page = new EventEmitter();
    const request = () => ({
      method: () => "GET",
      url: () => "https://example.test/api/items",
      timing: () => ({ responseEnd: 12 }),
    });
    const old = request();
    const current = request();
    const failed = request();
    const requests = [];
    const stop = beginStepCapture(page, requests);
    page.emit("requestfinished", old);
    page.emit("requestfailed", old);
    page.emit("request", current);
    page.emit("request", failed);
    page.emit("requestfinished", current);
    page.emit("requestfailed", failed);
    stop();
    assert.deepEqual(page.eventNames(), []);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].durationMs, 12);
    assert.equal(requests[1].failed, true);
  });

  it("reports only local build asset names and sorts them by start time", () => {
    const base = "https://example.test";
    const resource = (name, startTime = 10.6) => ({
      name,
      startTime,
      duration: 22.6,
      transferSize: 123,
    });
    assert.deepEqual(
      assetTimings(
        [
          resource(base + "/assets/index-xyz.js?private=1#token"),
          resource(base + "/assets/style.css", 1),
          resource(base + "/api/customer.js"),
          resource(base + "/flows-ui/assets/index-xY9_21-P.js?private=2", 4),
          resource(base + "/flows-ui/assets/private.js"),
          resource("https://other.test/flows-ui/assets/index-xY9_21-P.js"),
          resource("https://other.test/assets/client.js"),
          resource(base + "/assets/user/private.js"),
        ],
        base,
      ),
      [
        { file: "style.css", startMs: 1, endMs: 24, bytes: 123 },
        {
          file: "flows-ui/assets/index-xY9_21-P.js",
          startMs: 4,
          endMs: 27,
          bytes: 123,
        },
        { file: "index-xyz.js", startMs: 11, endMs: 33, bytes: 123 },
      ],
    );
  });

  it("keeps partial readiness on cold failures without exporting private routes", async () => {
    const page = {
      evaluate: (fn, expected) =>
        runInNewContext("(" + fn.toString() + ")(expected)", {
          expected,
          location: { hash: "#/studio?private=1" },
          window: { __saviaPerf: { cachedTimeMs: 122 } },
          performance: {
            now: () => 5000,
            getEntriesByType: () => [
              {
                name: "https://example.test/assets/test.js?private=1",
                startTime: 3,
                duration: 5,
                transferSize: 100,
              },
              {
                name: "https://example.test/v1/private",
                initiatorType: "fetch",
              },
              {
                name: "https://example.test/v1/studio/private/api/records/private?private=1",
                initiatorType: "fetch",
                startTime: 100,
                duration: 200,
                responseStatus: 503,
              },
            ],
          },
        }),
    };
    const snapshot = await coldFailureSnapshot(
      page,
      "https://example.test",
      "/studio?private=1",
    );
    assert.equal(snapshot.routeMatched, true);
    assert.equal(snapshot.cachedMs, 122);
    assert.equal(snapshot.usefulMs, undefined);
    assert.equal(snapshot.assets[0].file, "test.js");
    assert.equal(snapshot.api.length, 1);
    assert.equal(snapshot.api[0].group, "records");
    assert.equal(snapshot.api[0].status, 503);
    assert.equal(JSON.stringify(snapshot).includes("private"), false);
  });

  it("isolates the first workspace lookup and omits private URL details", () => {
    const catalog = {
      initiatorType: "fetch",
      name: "https://example.test/v1/tenant-workspaces?private=1",
      startTime: 132.3,
      responseStart: 555.6,
      duration: 504.7,
    };
    const other = { ...catalog, name: "https://example.test/v1/other" };
    assert.equal(workspaceCatalogTiming([other]), undefined);
    assert.deepEqual(
      workspaceCatalogTiming([other, catalog, { ...catalog, duration: 1 }]),
      { startMs: 132, durationMs: 505, firstByteMs: 423 },
    );
    assert.equal(
      workspaceCatalogTiming([{ ...catalog, responseStart: 0 }]).firstByteMs,
      null,
    );
  });

  it("separates cold proof and profile requests without exporting private details", () => {
    const entry = {
      initiatorType: "fetch",
      name: "https://example.test/v1/identity/me?private=1",
      startTime: 312,
      responseStart: 350,
      duration: 42,
    };
    const times = coldSessionTimings([
      { ...entry, initiatorType: "link", startTime: 20 },
      entry,
      {
        ...entry,
        name: "https://example.test/api/auth/get-session?private=2",
        startTime: 322,
      },
      { ...entry, startTime: 500 },
      { ...entry, name: "https://example.test/v1/pages/search/status" },
      { ...entry, name: "https://example.test/v1/pages?q=private" },
      { ...entry, name: "https://example.test/v1/pages?q=", requestStart: 330 },
    ]);
    assert.deepEqual(times, {
      identity: { startMs: 312, durationMs: 42, firstByteMs: 38 },
      sessionProfile: { startMs: 322, durationMs: 42, firstByteMs: 28 },
      sessionRefresh: undefined,
      workspaceCatalog: undefined,
      workspaceOptions: undefined,
      pagesIndex: {
        startMs: 312,
        durationMs: 42,
        firstByteMs: 38,
        beforeRequestMs: 18,
        requestToFirstByteMs: 20,
      },
      officeAvailability: undefined,
    });
  });

  it("separates ticket scheduling from transport without exposing room data", () => {
    const entry = {
      name: "https://example.test/v1/realtime/ticket?private=1",
      initiatorType: "fetch",
      startTime: 320,
      duration: 120,
      requestStart: 390,
      responseStart: 430,
    };
    const entries = [
      { ...entry, startTime: 470, requestStart: 0, responseStart: 0 },
      { ...entry, startTime: 299 },
      { ...entry, initiatorType: "link" },
      {
        ...entry,
        name: "https://example.test/v1/realtime/subscribe?ticket=private",
      },
      entry,
    ];
    assert.deepEqual(realtimeTicketTimings(entries, 300), [
      {
        startMs: 20,
        durationMs: 120,
        firstByteMs: 110,
        beforeRequestMs: 70,
        requestToFirstByteMs: 40,
      },
      {
        startMs: 170,
        durationMs: 120,
        firstByteMs: null,
        beforeRequestMs: null,
        requestToFirstByteMs: null,
      },
    ]);
    assert.deepEqual(realtimeTicketTimings(entries, undefined), []);
  });

  it("times only Studio reads for this tenant and collection relative to navigation", () => {
    const entry = (path, startTime = 132.4) => ({
      initiatorType: "fetch",
      name: "https://example.test/v1/studio/" + path + "?secret=1",
      startTime,
      duration: 40,
      responseStart: 150,
    });
    const timings = studioReadTimings(
      [
        entry("18/api/objects", 5),
        { ...entry("18/api/objects"), requestStart: 145 },
        { ...entry("18/api/bootstrap"), requestStart: 0 },
        entry("19/api/objects"),
        entry("18/api/local-sync/pull/unrelated"),
        entry("18/api/local-sync/pull/contacts"),
        entry("18/api/records/contacts/12"),
        entry("18/api/records/contacts", 180),
        entry("18/api/records/contacts", 140),
        { ...entry("18/api/views/contacts"), initiatorType: "link" },
      ],
      "/studio?object=contacts&tenantId=18",
      100,
    );
    assert.deepEqual(timings, [
      {
        read: "objects",
        startMs: 32,
        durationMs: 40,
        firstByteMs: 18,
        beforeRequestMs: 13,
        requestToFirstByteMs: 5,
      },
      {
        read: "bootstrap",
        startMs: 32,
        durationMs: 40,
        firstByteMs: 18,
        beforeRequestMs: null,
        requestToFirstByteMs: null,
      },
      {
        read: "pull",
        startMs: 32,
        durationMs: 40,
        firstByteMs: 18,
        beforeRequestMs: null,
        requestToFirstByteMs: null,
      },
      {
        read: "records",
        startMs: 40,
        durationMs: 40,
        firstByteMs: 10,
        beforeRequestMs: null,
        requestToFirstByteMs: null,
      },
      {
        read: "records",
        startMs: 80,
        durationMs: 40,
        firstByteMs: null,
        beforeRequestMs: null,
        requestToFirstByteMs: null,
      },
    ]);
    assert.deepEqual(
      studioReadTimings([entry("18/api/objects")], "/studio", 0),
      [],
    );
  });

  it("distinguishes a covered Flows link from a blocked iframe without reading page content", () => {
    const link = {
      getBoundingClientRect: () => ({
        left: 10,
        top: 20,
        width: 20,
        height: 30,
      }),
      contains: (node) => node === link,
    };
    const frame = {
      getBoundingClientRect: () => ({ left: 8, top: 10 }),
      clientLeft: 1,
      clientTop: 2,
    };
    const classify = (inner, outer) =>
      runInNewContext(`(${flowsClickObstacle})(link)`, {
        link,
        document: {
          elementFromPoint: (x, y) => {
            assert.deepEqual([x, y], [20, 35]);
            return inner;
          },
        },
        window: {
          frameElement: frame,
          parent: {
            document: {
              elementFromPoint: (x, y) => {
                assert.deepEqual([x, y], [29, 47]);
                return outer;
              },
            },
          },
        },
      });
    assert.equal(classify(null, frame), "outside-frame");
    assert.equal(classify({}, frame), "frame-overlay");
    assert.equal(classify(link, null), "outside-host");
    assert.equal(classify(link, frame), "clear");
    assert.equal(classify(link, { closest: () => null }), "host-overlay");
    assert.equal(classify(link, { closest: () => ({}) }), "host-dialog");
  });

  it("times the first visible route frame from the browser click", () => {
    let click;
    let sample;
    let now = 60;
    let visibility = "hidden";
    const probe = runInNewContext(`(${armRouteFrame})(link, "input")`, {
      link: {
        addEventListener(type, listener) {
          assert.equal(type, "click");
          click = listener;
        },
      },
      document: { querySelector: () => ({ getClientRects: () => [{}] }) },
      getComputedStyle: () => ({ visibility }),
      performance: { now: () => now },
      requestAnimationFrame: (callback) => {
        sample = callback;
      },
    });
    click({ timeStamp: 50 });
    sample();
    assert.equal(probe.frameMs, null);
    visibility = "visible";
    now = 85;
    sample();
    assert.equal(probe.frameMs, 35);
  });

  it("groups requests per endpoint and sums API time", () => {
    const { byEndpoint, apiMs } = summarizeRequests([
      { method: "GET", url: "http://x/api/bootstrap", durationMs: 40 },
      { method: "GET", url: "http://x/api/bootstrap", durationMs: 10 },
      { method: "GET", url: "http://x/assets/index-abc.js", durationMs: 5 },
    ]);
    assert.equal(byEndpoint["GET /api/bootstrap"], 2);
    assert.equal(byEndpoint["GET /assets/index-abc.js"], 1);
    assert.equal(apiMs, 50);
  });

  it("sums downloaded JS modules", () => {
    const { jsBytes } = summarizePerfEntries([
      { entryType: "resource", name: "a.js", transferSize: 100 },
      { entryType: "resource", name: "b.css", transferSize: 999 },
    ]);
    assert.equal(jsBytes, 100);
  });

  it("uses the captured useful timestamp, independent of later settling time", () => {
    assert.equal(
      usefulDurationMs({
        fromNavStart: false,
        usefulTimeMs: 825,
        navStartTimeMs: 300,
      }),
      525,
    );
    assert.equal(
      usefulDurationMs({ fromNavStart: true, usefulTimeMs: 825 }),
      825,
    );
    assert.equal(
      usefulDurationMs({ fromNavStart: false, usefulTimeMs: 825 }),
      null,
    );
  });

  it("computes stable TOTP codes per 30s window", () => {
    const at = 1_790_359_600_000;
    assert.equal(
      totpNow("test-secret", at),
      totpNow("test-secret", at + 10_000),
    );
    assert.match(totpNow("test-secret", at), /^\d{6}$/);
    assert.notEqual(totpNow("test-secret", at), totpNow("other-secret", at));
  });
});

it("requires all journeys, continuous SPA frames, and strict timing limits", () => {
  const runs = JOURNEY_DEFS.map(({ name, steps }) => ({
    name,
    steps: steps.map((label, index) => ({
      label,
      timeToUsefulMs: index === 0 ? 1999 : 99,
      blankFrames: 0,
      sampledFrames: 2,
      feedbackMs: 49,
    })),
  }));
  assert.deepEqual(navigationFailures(runs), []);
  const office = runs.find((r) => r.name === "office-myday-office");
  office.steps[0].feedbackMs = 50;
  office.steps[0].timeToUsefulMs = 2000;
  office.steps[1].sampledFrames = 0;
  office.steps[2].blankFrames = 1;
  office.steps[2].timeToUsefulMs = 100;
  runs.pop();
  assert.equal(navigationFailures(runs).length, 6);
});

it("limits a focused check to an explicitly selected journey", () => {
  const flows = selectJourneys("flows-myday-flows");
  assert.equal(flows.length, 1);
  assert.deepEqual(navigationFailures([], flows), [
    "flows-myday-flows incomplete",
  ]);
  assert.throws(() => selectJourneys("missing"));
  assert.throws(() => selectJourneys(""));
  assert.equal(selectJourneys().length, JOURNEY_DEFS.length);
});

it("rejects non-local destinations for the synthetic write probe", async () => {
  const { assertFixtureOrigin } = await import("./save-recovery.mjs");
  assert.doesNotThrow(() => assertFixtureOrigin("http://127.0.0.1:15186"));
  for (const base of [
    "https://example.test",
    "http://localhost:123@other.test",
    "http://localhost:123/path",
    "http://192.0.2.1:5173",
  ])
    assert.throws(() => assertFixtureOrigin(base));
});

it("requires a complete scroll sample with visible records when requested", () => {
  const expected = selectJourneys("studio-myday-studio");
  const steps = expected[0].steps.map(() => ({
    timeToUsefulMs: 10,
    sampledFrames: 1,
    blankFrames: 0,
  }));
  const check = () =>
    navigationFailures([{ name: expected[0].name, steps }], expected, true);
  assert.equal(check().length, 1);
  const scroll = summarizeScroll({
    intervals: [...Array(114).fill(17), ...Array(6).fill(66)],
    blankFrames: 0,
    distance: 750,
  });
  assert.equal(scroll.p95Ms, 17);
  assert.equal(scroll.over50Ms, 6);
  steps.at(-1).scroll = scroll;
  assert.deepEqual(check(), []);
  scroll.blankFrames++;
  assert.equal(check().length, 1);
});

it("allows return recovery only for a local save fixture", () => {
  const args = ["node", "measure-navigation.mjs", "--after-return"];
  assert.throws(() => parseArgs(args), /requires --save-fixture/);
  const fixture = [...args, "--save-fixture", "--base"];
  assert.throws(
    () => parseArgs([...fixture, "https://example.org"]),
    /loopback/,
  );
  const parsed = parseArgs([...fixture, "http://127.0.0.1:15186"]);
  assert.equal(parsed.afterReturn, true);
  assert.equal(parsed.saveFixture, true);
});

it("requires a measured Studio selection below 50 ms when requested", () => {
  const argv = [
    "node",
    "measure-navigation.mjs",
    "--journey",
    "studio-myday-studio",
    "--row-feedback",
  ];
  assert.throws(() => parseArgs(argv), /requires --scroll/);
  const { journeys, rowFeedback } = parseArgs([...argv, "--scroll"]);
  const steps = journeys[0].steps.map((label) => ({
    label,
    timeToUsefulMs: 20,
    blankFrames: 0,
    sampledFrames: 10,
  }));
  const runs = [{ name: journeys[0].name, steps }];
  assert.deepEqual(navigationFailures(runs, journeys, false, rowFeedback), [
    "studio feedback",
  ]);
  steps.at(-1).feedbackMs = 50;
  assert.deepEqual(navigationFailures(runs, journeys), ["studio feedback"]);
  steps.at(-1).feedbackMs = 49;
  assert.deepEqual(navigationFailures(runs, journeys, false, rowFeedback), []);
});

it("preserves completed journeys and flags missing ones if the runner stops", () => {
  const dir = mkdtempSync(join(tmpdir(), "savia-run-"));
  try {
    const out = join(dir, "navigation.json");
    const journeys = JOURNEY_DEFS.slice(1, 3);
    const opts = {
      journeys,
      out,
      scroll: true,
      rowFeedback: true,
      topology: "local-browser-nas",
    };
    const results = { journeys: [] };
    const read = () => JSON.parse(readFileSync(out, "utf8"));
    writeNavigationReport(results, opts);
    assert.equal(read().topology, "local-browser-nas");
    assert.equal(read().scroll, true);
    assert.equal(read().rowFeedback, true);
    assert.equal(read().failures.length, 2);
    // Even a complete set of timings cannot pass until feedback and scroll finish.
    const inProgress = {
      name: journeys[0].name,
      steps: journeys[0].steps.map(() => ({ timeToUsefulMs: 20 })),
    };
    writeNavigationReport(results, opts, inProgress);
    assert.deepEqual(read().inProgress, inProgress);
    assert.deepEqual(read().journeys, []);
    assert.equal(read().failures.length, 2);
    assert.equal(results.inProgress, undefined);
    for (const journey of journeys) {
      results.journeys.push({
        name: journey.name,
        steps: journey.steps.map(() => ({
          timeToUsefulMs: 55,
          blankFrames: 0,
          sampledFrames: 4,
        })),
      });
      if (results.journeys.length === 1) {
        writeNavigationReport(results, opts);
        assert.deepEqual(read().failures, [journeys[1].name + " incomplete"]);
        assert.deepEqual(read().journeys, results.journeys);
        assert.equal(read().inProgress, undefined);
        assert.equal(read().finishedAt, undefined);
      }
    }
    results.finishedAt = new Date().toISOString();
    assert.deepEqual(writeNavigationReport(results, opts), []);
    assert.equal(read().finishedAt, results.finishedAt);
    assert.deepEqual(readdirSync(dir), ["navigation.json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("uses the same post-login network and viewport settings for save and navigation checks", async () => {
  const calls = [];
  const page = {
    context: () => ({
      newCDPSession: async () => ({ send: (...args) => calls.push(args) }),
    }),
    setDefaultTimeout: (value) => calls.push(["timeout", value]),
  };
  assert.deepEqual(browserOptions("desktop"), { serviceWorkers: "block" });
  assert.deepEqual(browserOptions("mobile"), browserOptions("slow-mobile"));
  assert.deepEqual(browserOptions("mobile").viewport, {
    width: 390,
    height: 844,
  });
  await applyProfile(page, { profile: "mobile", timeout: 30000 });
  assert.deepEqual(calls, [["timeout", 30000]]);
  await applyProfile(page, { profile: "slow-mobile", timeout: 60000 });
  assert.deepEqual(calls.slice(1), [
    ["Network.enable"],
    [
      "Network.emulateNetworkConditions",
      {
        offline: false,
        latency: 150,
        downloadThroughput: 200000,
        uploadThroughput: 93750,
      },
    ],
    ["timeout", 60000],
  ]);
});

it("requires scrollable data rows before timing a large Studio collection", () => {
  let row;
  const table = {
    getClientRects: () => [{}],
    clientHeight: 500,
    scrollHeight: 500,
    querySelector: (selector) =>
      selector === "tbody tr[aria-rowindex] td" ? row : null,
  };
  const sandbox = {
    document: { querySelectorAll: () => [table] },
    location: { hash: "#/studio?tenantId=18" },
    performance: { now: () => 25 },
    window: { __saviaPerf: {} },
  };
  const ready = runInNewContext("(" + routeReady.toString() + ")", sandbox);
  const args = { route: "/studio", useful: true, scroll: true };
  assert.equal(ready(args), false);
  table.scrollHeight = 2000;
  assert.equal(ready(args), false);
  row = { getClientRects: () => [] };
  assert.equal(ready(args), false);
  assert.equal(sandbox.window.__saviaPerf.usefulTimeMs, undefined);
  row = { getClientRects: () => [{}] };
  assert.equal(ready(args), true);
  assert.equal(sandbox.window.__saviaPerf.usefulTimeMs, 25);
});

it("waits for a visible workflow link, not the iframe navigation or error button", () => {
  const frame = {
    parentElement: { getAttribute: () => "false" },
    getClientRects: () => [{}],
    contentDocument: {
      querySelector: (selector) =>
        selector === '[data-tour="workflows-card"] a[href$="/workflows"]'
          ? link
          : { getClientRects: () => [{}] },
    },
  };
  let link;
  const sandbox = {
    document: { querySelectorAll: () => [frame] },
    location: { hash: "#/savia-flows?tenantId=18" },
    performance: { now: () => 14 },
    window: { __saviaPerf: {} },
  };
  const ready = runInNewContext("(" + routeReady.toString() + ")", sandbox);
  const args = { route: "/savia-flows?tenantId=18", useful: true };
  assert.equal(ready(args), false);
  link = { getClientRects: () => [] };
  assert.equal(ready(args), false);
  link = { getClientRects: () => [{}] };
  assert.equal(ready(args), true);
  assert.equal(sandbox.window.__saviaPerf.usefulTimeMs, 14);
  frame.parentElement.getAttribute = () => "true";
  assert.equal(ready(args), false);
});

it("only runs the deferred page check after a Flows journey", () => {
  const argv = ["node", "measure", "--flows-routes", "--journey"];
  assert.equal(parseArgs([...argv, "flows-myday-flows"]).flowsRoutes, true);
  assert.throws(
    () => parseArgs([...argv, "studio-myday-studio"]),
    /Flows journey/,
  );
  assert.throws(
    () => parseArgs([...argv, "flows-myday-flows", "--save-fixture"]),
    /Flows journey/,
  );
});

it("requires a local fixture and the identical mutation and version on replay", async () => {
  const { checkReplay } = await import("./save-recovery.mjs");
  const argv = ["node", "measure-navigation.mjs", "--lost-ack"];
  assert.throws(() => parseArgs(argv), /requires --save-fixture/);
  assert.throws(
    () =>
      parseArgs([...argv, "--save-fixture", "--base", "https://example.org"]),
    /loopback/,
  );
  assert.equal(parseArgs([...argv, "--save-fixture"]).lostAck, true);
  const first = { body: "same", version: 12 };
  checkReplay(first, "same", { _version: 12 });
  assert.throws(() => checkReplay(undefined, "same", { _version: 12 }));
  assert.throws(() => checkReplay(first, "different", { _version: 12 }));
  assert.throws(() => checkReplay(first, "same", { _version: 13 }));
  assert.throws(() => checkReplay({ body: "same" }, "same", {}));
});

it("isolates a rejected save from lost-ack replay and accepts only a fresh ID for the same edit", async () => {
  const { checkRejectedRetry } = await import("./save-recovery.mjs");
  const args = ["node", "measure-navigation.mjs", "--server-rejection"];
  assert.throws(() => parseArgs(args), /requires --save-fixture/);
  args.push("--save-fixture");
  assert.throws(() => parseArgs([...args, "--lost-ack"]), /either/);
  assert.throws(
    () => parseArgs([...args, "--base", "https://example.org"]),
    /loopback/,
  );
  assert.equal(parseArgs(args).serverRejection, true);
  const first = {
    mutationId: "old",
    id: "record",
    action: "update",
    baseVersion: 7,
    data: { name: "probe" },
  };
  const retry = { ...first, mutationId: "new" };
  checkRejectedRetry(first, retry);
  for (const change of [
    { mutationId: undefined },
    { mutationId: "old" },
    { baseVersion: 8 },
    { id: "other" },
    { action: "delete" },
    { data: { name: "other" } },
  ])
    assert.throws(
      () => checkRejectedRetry(first, { ...retry, ...change }),
      /new mutation ID/,
    );
  assert.throws(() => checkRejectedRetry(undefined, retry));
});

it("replaces stale save evidence on startup and records interrupted stages without private input", () => {
  const dir = mkdtempSync(join(tmpdir(), "savia-save-"));
  try {
    const opts = {
      out: join(dir, "save.json"),
      topology: "nas-loopback",
      profile: "desktop",
      base: "private",
      lostAck: true,
    };
    const read = () => JSON.parse(readFileSync(opts.out, "utf8"));
    writeSaveReport(opts, "old", "reload", { acknowledged: true });
    assert.equal(read().save.acknowledged, true);
    writeSaveReport(opts, "new", "startup");
    assert.equal(read().save, undefined);
    writeSaveReport(opts, "new", "outbox");
    assert.deepEqual(read(), {
      profile: "desktop",
      topology: "nas-loopback",
      startedAt: "new",
      lostAck: true,
      afterReturn: false,
      incomplete: true,
      stage: "outbox",
    });
    assert.deepEqual(readdirSync(dir), ["save.json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("splits long tasks at the visible SPA frame even with delayed delivery", () => {
  let deliver;
  const window = {};
  const context = {
    window,
    location: {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    performance: { clearResourceTimings() {}, clearMarks() {}, mark() {} },
    PerformanceObserver: class {
      constructor(callback) {
        deliver = (entries) => callback({ getEntries: () => entries });
      }
      observe() {}
      disconnect() {}
    },
  };
  runInNewContext(`(${armInPageMeasurement})("#/studio")`, context);
  window.__saviaPerf.usefulTimeMs = 120;
  deliver([
    { startTime: 10, duration: 60 },
    { startTime: 90, duration: 55 },
    { startTime: 170, duration: 70 },
  ]);
  assert.equal(window.__saviaPerf.longTaskMs, 185);
  assert.equal(window.__saviaPerf.afterUsefulLongTaskMs, 95);
  runInNewContext(`(${armInPageMeasurement})(false)`, context);
  assert.equal(window.__saviaPerf.afterUsefulLongTaskMs, undefined);
  runInNewContext(`(${armInPageMeasurement})("#/studio")`, {
    ...context,
    PerformanceObserver: undefined,
  });
  assert.equal(window.__saviaPerf.afterUsefulLongTaskMs, undefined);
});

it("times the synthetic retry only on transaction completion", async () => {
  const { observeRetryCommit } = await import("./save-recovery.mjs");
  const transaction = new EventTarget();
  const request = new EventTarget();
  const add = () => request;
  const get = () => new EventTarget();
  const prototype = { add, get };
  const retry = { start: 12 };
  const context = {
    IDBObjectStore: { prototype },
    window: { __savePhases: [{ start: 0 }, retry] },
    performance: { now: () => 52 },
  };
  runInNewContext(`(${observeRetryCommit})()`, context);
  transaction.mode = "readwrite";
  const metadata = { name: "collections", transaction };
  const firstRead = prototype.get.call(metadata, "aa_perf_save");
  context.performance.now = () => 65;
  firstRead.dispatchEvent(new Event("success"));
  prototype.get.call(metadata, "aa_perf_save");
  const store = { name: "outbox", transaction };
  const row = { collection: "aa_perf_save", id: "perf-save-row" };
  assert.equal(prototype.add.call(store, { ...row, id: "other" }), request);
  assert.notEqual(prototype.add, add);
  assert.equal(prototype.add.call(store, row), request);
  assert.equal(prototype.add, add);
  assert.equal(prototype.get, get);
  assert.equal(retry.writeTransaction[0].startMs, 40);
  assert.equal(retry.writeTransaction[0].endMs, 53);
  assert.equal(retry.outboxMs, 53);
  context.performance.now = () => 72;
  request.dispatchEvent(new Event("success"));
  assert.equal(retry.localCommitMs, undefined);
  transaction.dispatchEvent(new Event("complete"));
  assert.equal(retry.localCommitMs, 60);
});

it("times visible Pages menus and Request tabs on their activation events", () => {
  for (const menu of [true, false]) {
    let listener, frame, changed;
    let now = 20;
    let active = false;
    let opacity = 0;
    let top = -200;
    const button = {
      addEventListener(type, handler) {
        assert.equal(type, menu ? "pointerdown" : "click");
        listener = handler;
      },
      getAttribute(name) {
        if (name === "aria-controls") return "options";
        assert.equal(name, menu ? "aria-expanded" : "aria-selected");
        return String(active);
      },
      isConnected: true,
      getBoundingClientRect: () => ({
        left: 2,
        top,
        right: 120,
        bottom: top + 30,
        width: 118,
        height: 30,
      }),
    };
    const probe = runInNewContext(`(${armControlFeedback})(button,menu)`, {
      button,
      menu,
      MutationObserver: class {
        constructor(callback) {
          changed = callback;
        }
        observe(target, { attributeFilter }) {
          assert.equal(target, button);
          assert.equal(
            attributeFilter[0],
            menu ? "aria-expanded" : "aria-selected",
          );
        }
        disconnect() {
          changed = null;
        }
      },
      document: {
        getElementById(id) {
          assert.equal(id, "options");
          return { ...button };
        },
      },
      innerWidth: 390,
      innerHeight: 800,
      getComputedStyle: () => ({
        visibility: "visible",
        opacity: String(opacity),
      }),
      performance: { now: () => now },
      requestAnimationFrame: (callback) => {
        frame = callback;
      },
    });
    listener({ timeStamp: 12 });
    assert.equal(probe.deliveryMs, 8);
    frame();
    changed();
    assert.equal(probe.controlActiveMs, null);
    active = true;
    now = 26;
    changed();
    assert.equal(probe.controlActiveMs, 14);
    assert.equal(changed, null);
    frame();
    opacity = 1;
    frame();
    assert.equal(probe.feedbackMs, null);
    top = 10;
    now = 44;
    frame();
    assert.equal(probe.feedbackMs, 32);
  }
});

it("requires both control feedback samples below 50 ms and skips unrelated intermediate steps", () => {
  for (const name of ["pages-myday-pages", "request-myday-request"]) {
    const { journeys, controlFeedback } = parseArgs([
      "node",
      "script",
      "--journey",
      name,
      "--control-feedback",
    ]);
    const steps = journeys[0].steps.map((label) => ({
      label,
      timeToUsefulMs: 10,
      sampledFrames: 2,
      blankFrames: 0,
    }));
    const failures = () =>
      navigationFailures(
        [{ name, steps }],
        journeys,
        false,
        false,
        controlFeedback,
      );
    assert.equal(failures().length, 2);
    steps[0].feedbackMs = 49.9;
    steps[2].feedbackMs = 50;
    assert.equal(failures().length, 1);
    steps[2].feedbackMs = 30;
    assert.deepEqual(failures(), []);
  }
  assert.throws(
    () =>
      parseArgs([
        "node",
        "script",
        "--journey",
        "studio-request-studio",
        "--control-feedback",
      ]),
    /round trip/,
  );
});

it("limits catalog fault injection to one local Studio journey", () => {
  const args = ["node", "probe", "--stall-studio-catalog"];
  assert.throws(() => parseArgs(args), /single Studio/);
  const studio = [...args, "--journey", "studio-request-studio"];
  assert.equal(parseArgs(studio).stallCatalog, true);
  assert.throws(
    () => parseArgs([...studio, "--base", "https://savia.test"]),
    /loopback/,
  );
  assert.throws(
    () => parseArgs([...studio, "--save-fixture"]),
    /single Studio/,
  );
  assert.throws(
    () => parseArgs([...args, "--journey", "pages-myday-pages"]),
    /single Studio/,
  );
});

it("stalls only a single same-origin catalog GET and verifies a bounded retry", async () => {
  let now = 0;
  const calls = [];
  const window = {
    fetch: async (path) => {
      calls.push(path);
      return Response.json({});
    },
  };
  window.top = window;
  runInNewContext(`(${stallStudioCatalog})()`, {
    window,
    location: new URL("http://localhost:5173"),
    URL,
    Request,
    performance: { now: () => now },
  });
  const path = "/v1/studio/18/api/objects";
  await window.fetch(path, { method: "POST" });
  await window.fetch("https://elsewhere.test" + path);
  const controller = new AbortController();
  const headers = {};
  const first = window.fetch(path, { headers, signal: controller.signal });
  const sidebar = new AbortController();
  const concurrent = window.fetch(path, {
    headers: {},
    signal: sidebar.signal,
  });
  sidebar.abort();
  await assert.rejects(concurrent, { name: "AbortError" });
  await window.fetch("/v1/studio/19/api/objects");
  assert.equal(calls.length, 3);
  now = 4999;
  controller.abort(
    Object.assign(new Error(), {
      name: "RequestTimeoutError",
      timeoutMs: 5000,
    }),
  );
  await assert.rejects(first, { name: "RequestTimeoutError" });
  now = 5000;
  await window.fetch(path, { headers });
  const probe = window.__saviaCatalogProbe;
  assert.equal(probe.held, 2);
  assert.equal(recoveredCatalog(probe), true);
  for (const invalid of [
    { retryMs: 4998 },
    { timeout: false },
    { abortMs: 4000 },
    { retryMs: 15000 },
    { status: 403 },
    { attempts: 3 },
  ])
    assert.equal(recoveredCatalog({ ...probe, ...invalid }), false);
});

it("clips long animation frames, script and render work to the navigation window", () => {
  const frames = [
    { startTime: 0, duration: 55, styleAndLayoutStart: 45, scripts: [] },
    {
      startTime: 70,
      duration: 60,
      styleAndLayoutStart: 120,
      scripts: [{ startTime: 75, duration: 40 }],
    },
    {
      startTime: 150,
      duration: 90,
      styleAndLayoutStart: 215,
      scripts: [{ startTime: 160, duration: 55 }],
    },
    { startTime: 250, duration: 75, styleAndLayoutStart: 0, scripts: [] },
  ];
  assert.deepEqual(longFrameTiming(frames, 100, 200), {
    count: 2,
    overlapMs: 80,
    scriptMs: 55,
    renderTailMs: 10,
  });
  assert.equal(longFrameTiming(undefined, 0, 200), undefined);
  assert.equal(longFrameTiming(frames, 0, null), undefined);
  assert.deepEqual(longFrameTiming([], 0, 100), {
    count: 0,
    overlapMs: 0,
    scriptMs: 0,
    renderTailMs: 0,
  });
});

it("requires the slowest measured row click to pass and retains its CPU counters", () => {
  const args = [
    "node",
    "measure-navigation.mjs",
    "--journey",
    "studio-myday-studio",
    "--scroll",
    "--row-feedback-samples",
  ];
  for (const count of ["0", "1.2", "31", "invalid"])
    assert.throws(() => parseArgs([...args, count]), /1 to 30/);
  const opts = parseArgs([...args, "3"]);
  assert.equal(opts.rowFeedback, true);
  assert.equal(opts.rowFeedbackSamples, 3);
  const samples = [
    { deliveryMs: 2, feedbackMs: 15 },
    { deliveryMs: 5, feedbackMs: 52, feedbackCpu: { usageMs: 33 } },
    { deliveryMs: 1, feedbackMs: 18 },
  ];
  const summary = summarizeRowFeedback(samples);
  assert.equal(summary.feedbackMs, 52);
  assert.deepEqual(summary.feedbackCpu, { usageMs: 33 });
  assert.deepEqual(summary.rowFeedbackSamples, samples);
  assert.throws(() => summarizeRowFeedback([]));
  assert.throws(() =>
    summarizeRowFeedback([{ deliveryMs: 20, feedbackMs: 10 }]),
  );
});

it("records known test topologies without accepting private host names", () => {
  const argv = ["node", "measure-navigation", "--topology"];
  for (const name of ["local-browser-nas", "local-loopback", "nas-loopback"])
    assert.equal(parseArgs([...argv, name]).topology, name);
  assert.throws(() => parseArgs(argv), /topology/);
  assert.throws(() => parseArgs([...argv, "private-host"]), /topology/);
});

it("attributes completed rate-limited responses to their step without query values", () => {
  const page = new EventEmitter();
  const requests = [];
  const stop = beginStepCapture(page, requests);
  const req = {
    method: () => "POST",
    url: () => "https://example.test/v1/realtime/ticket?private=1",
    timing: () => ({ responseEnd: 12 }),
  };
  page.emit("request", req);
  page.emit("response", { request: () => req, status: () => 429 });
  page.emit("requestfinished", req);
  stop();
  assert.deepEqual(page.eventNames(), []);
  assert.deepEqual(summarizeRequests(requests).httpErrors, {
    "429 POST /v1/realtime/ticket": 1,
  });
});

it("checks all five same-tab returns and ticket throttling without changing the cold test grid", () => {
  const name = "workspace-loop";
  const selected = parseArgs([
    "node",
    "measure",
    "--journey",
    name,
    "--control-feedback",
  ]).journeys;
  assert.equal(
    selectJourneys().some((journey) => journey.name === name),
    false,
  );
  const screens = selected[0].steps;
  assert.deepEqual(screens.slice(0, 5), [
    "studio",
    "saviaRequest",
    "office",
    "pages",
    "flows",
  ]);
  assert.deepEqual(screens.slice(5), [...screens.slice(0, 5), "studio"]);
  const steps = screens.map((label, index) => ({
    label: label + index,
    timeToUsefulMs: index < 5 ? 500 : 99,
    feedbackMs: 49,
    blankFrames: 0,
    sampledFrames: 2,
    requestsByEndpoint: {},
    httpErrors: {},
  }));
  const failures = () =>
    navigationFailures([{ name, steps }], selected, false, false, true);
  assert.deepEqual(failures(), []);
  assert.deepEqual(
    navigationFailures(
      [{ name, steps, journeyTickets: { requests: 1, throttled: 1 } }],
      selected,
    ),
    ["workspace-loop realtime throttled"],
  );
  steps[1].feedbackMs = 50;
  steps[3].httpErrors["429 POST /v1/realtime/ticket"] = 1;
  delete steps[4].httpErrors;
  steps[6].timeToUsefulMs = 100;
  steps[8].blankFrames = 1;
  steps[9].timeToUsefulMs = 101;
  assert.deepEqual(failures(), [
    "saviaRequest1 feedback",
    "pages3 realtime throttled",
    "flows4 missing request counts",
    "saviaRequest6 readiness",
    "pages8 continuity",
    "flows9 readiness",
  ]);
});

it("counts a ticket across step boundaries without storing query strings or unrelated responses", () => {
  const page = new EventEmitter();
  const capture = captureJourneyTickets(page, "https://example.test");
  const first = [],
    second = [];
  const request = {
    method: () => "POST",
    url: () => "https://example.test/v1/realtime/ticket?private=1",
  };
  const stop = beginStepCapture(page, first);
  page.emit("request", request);
  stop();
  const stopSecond = beginStepCapture(page, second);
  page.emit("response", { request: () => request, status: () => 429 });
  page.emit("requestfinished", request);
  stopSecond();
  for (const other of [
    { ...request, method: () => "GET" },
    { ...request, url: () => "https://other.test/v1/realtime/ticket" },
    { ...request, url: () => "https://example.test/v1/other" },
  ]) {
    page.emit("request", other);
    page.emit("response", { request: () => other, status: () => 429 });
  }
  capture.stop();
  assert.deepEqual(page.eventNames(), []);
  assert.deepEqual(first, []);
  assert.deepEqual(second, []);
  assert.deepEqual(capture.counts, {
    requests: 1,
    throttled: 1,
    noResponse: 0,
  });
});

it("keeps login retries and teardown traffic separate from measured tickets", () => {
  const base = "https://example.test";
  const loginTickets = { requests: 0, throttled: 0, noResponse: 0 };
  const page = new EventEmitter();
  const send = () => {
    const request = {
      method: () => "POST",
      url: () => base + "/v1/realtime/ticket",
    };
    page.emit("request", request);
    return (status) =>
      page.emit("response", { request: () => request, status: () => status });
  };
  const first = captureJourneyTickets(page, base, loginTickets);
  const late = send();
  first.stop();
  const retry = captureJourneyTickets(page, base, loginTickets);
  late(429);
  const rejected = send();
  rejected(429);
  rejected(429);
  retry.stop();
  const journey = captureJourneyTickets(page, base);
  send()(201);
  journey.stop();
  assert.deepEqual(loginTickets, { requests: 2, throttled: 1, noResponse: 1 });
  assert.deepEqual(journey.counts, {
    requests: 1,
    throttled: 0,
    noResponse: 0,
  });
  assert.deepEqual(page.eventNames(), []);
});

describe("Request save fixture", () => {
  it("runs only on loopback and separately from Studio writes", () => {
    const argv = ["node", "measure", "--request-save-fixture"];
    assert.equal(parseArgs(argv).requestSave, true);
    assert.throws(
      () => parseArgs([...argv, "--base", "https://example.org"]),
      /loopback/,
    );
    for (const flag of [
      "--save-fixture",
      "--server-rejection",
      "--lost-ack",
      "--after-return",
      "--control-feedback",
      "--scroll",
      "--cpu",
    ])
      assert.throws(() => parseArgs([...argv, flag]));
  });
  it("restricts the first write, retry and cleanup to a disposable flow in tenant 18", async () => {
    const { fixtureWrite } = await import("./request-save-recovery.mjs");
    const id = "request-aeb082f8-dddd-4795-bb04-82c5153af033";
    const url =
      "http://localhost:5173/v1/savia-request/api/flows/" +
      id +
      "?tenant=tenant%3A18";
    const body = { id, name: "Nuevo flow" };
    assert.ok(fixtureWrite(url, "PUT", body));
    assert.ok(fixtureWrite(url, "PUT", { ...body, name: "Changed" }, id));
    assert.ok(fixtureWrite(url, "DELETE", null, id));
    assert.equal(fixtureWrite(url, "DELETE", null), false);
    assert.equal(fixtureWrite(url, "PUT", body, "another"), false);
    assert.equal(
      fixtureWrite(url, "PUT", { ...body, name: "Existing" }),
      false,
    );
    assert.equal(fixtureWrite(url, "POST", body, id), false);
    for (const invalid of [
      url + "1",
      url + "&tenant=tenant%3A18",
      url.replace(id, "another"),
      url.split("?")[0],
    ]) {
      assert.equal(fixtureWrite(invalid, "PUT", body, id), false);
      assert.equal(fixtureWrite(invalid, "DELETE", null, id), false);
    }
  });
});
