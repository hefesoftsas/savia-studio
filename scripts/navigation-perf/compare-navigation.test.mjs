import assert from "node:assert/strict";
import { it } from "node:test";
import { JOURNEY_DEFS } from "./measure-navigation.mjs";
import { compareNavigation } from "./compare-navigation.mjs";

function runs(startedAt) {
  return ["desktop", "mobile", "slow-mobile"].map((profile) => ({
    profile,
    base: "private-origin",
    startedAt,
    timeoutMs: 60000,
    routes: Object.fromEntries(
      JOURNEY_DEFS.flatMap((j) =>
        j.steps.map((key) => [key, "private-" + key]),
      ),
    ),
    journeys: JOURNEY_DEFS.map(({ name, steps }) => ({
      name,
      steps: steps.map((_, i) => ({
        timeToUsefulMs: i === 0 ? 1900 : 90,
        feedbackMs: 12,
        sampledFrames: 20,
        blankFrames: 0,
        moduleJsBytes: i === 0 ? 800 : 0,
      })),
    })),
  }));
}

it("compares six journeys per profile without exposing routes or treating missing reports as fast", () => {
  const a = runs("a"),
    b = runs("b");
  b[0].journeys[0].steps[0].timeToUsefulMs = 2000;
  b[0].journeys[0].steps[0].moduleJsBytes = 610;
  b[1].journeys[1].steps[2].timeToUsefulMs = 100;
  b[1].journeys[2].steps[2].blankFrames = 1;
  b[2].journeys.pop();
  const result = compareNavigation(a, b);
  assert.equal(result.before.failed, 0);
  assert.equal(result.rows.length, 18);
  assert.deepEqual(result.after, {
    trials: 18,
    incomplete: 1,
    failed: 4,
    coldWithinBudget: 16,
    returnsWithinBudget: 16,
    blankFrames: 1,
    sampledFrames: 680,
  });
  assert.deepEqual(result.rows[0].medianChange, {
    coldMs: 100,
    revisitMs: 0,
    coldJsBytes: -190,
  });
  assert.equal(result.rows.at(-1).medianChange.coldMs, null);
  assert.ok(!JSON.stringify(result).includes("private"));
});

it("rejects missing profiles, repeated trials, duplicate journeys and changed routes", () => {
  const a = runs("a"),
    b = runs("b");
  assert.throws(() => compareNavigation(a, b.slice(1)), /profiles/);
  assert.throws(() => compareNavigation(a, a), /Duplicate trial/);
  b[0].routes.studio = "other";
  assert.throws(() => compareNavigation(a, b), /matching/);
  b[0].journeys.push(b[0].journeys[0]);
  assert.throws(() => compareNavigation(a, b), /Duplicate journey/);
});

it("keeps Office click misses distinct from route readiness", () => {
  const b = runs("b");
  b[0].journeys[0].steps[0].feedbackMs = 50;
  const result = compareNavigation(runs("a"), b);
  assert.equal(result.after.failed, 1);
  assert.equal(result.after.coldWithinBudget, 18);
  assert.equal(result.rows[0].after.officeFeedback.cold.withinBudget, 0);
  assert.equal(result.rows[0].after.officeFeedback.revisit.withinBudget, 1);
  assert.equal(result.rows.at(-1).after.officeFeedback, undefined);
});

it("reports Pages and Request control feedback with explicit measurement coverage", () => {
  const before = runs("previous"),
    after = runs("candidate");
  for (const report of [...before, ...after]) report.controlFeedback = true;
  delete after[0].journeys.find((j) => j.name === "pages-myday-pages").steps[0]
    .feedbackMs;
  after[0].journeys.find(
    (j) => j.name === "request-myday-request",
  ).steps[2].feedbackMs = 50;
  const result = compareNavigation(before, after);
  assert.equal(result.after.failed, 2);
  assert.equal(
    result.rows.find((r) => r.journey === "pages-myday-pages").after
      .controlFeedback.cold.samples,
    0,
  );
  assert.equal(
    result.rows.find((r) => r.journey === "request-myday-request").after
      .controlFeedback.revisit.withinBudget,
    0,
  );
  before[0].controlFeedback = false;
  assert.throws(() => compareNavigation(before, after), /matching navigation/);
});

it("preserves Studio scroll failures and missing row feedback in comparisons", () => {
  const a = runs("a"),
    b = runs("b");
  const studioReturns = (report) =>
    report.journeys.filter((j) => j.name.endsWith("-studio"));
  for (const report of [...a, ...b]) {
    report.scroll = report.rowFeedback = true;
    for (const journey of studioReturns(report)) {
      journey.steps.at(-1).scroll = {
        distance: 900,
        frames: 120,
        blankFrames: 0,
        p95Ms: 17,
        over50Ms: 1,
      };
    }
  }
  studioReturns(b[0])[0].steps.at(-1).scroll.blankFrames = 1;
  delete studioReturns(b[1])[1].steps.at(-1).feedbackMs;
  delete studioReturns(b[2])[0].steps.at(-1).scroll;
  const result = compareNavigation(a, b);
  assert.equal(result.before.failed, 0);
  assert.equal(result.after.failed, 3);
  assert.equal(result.after.scrollFrames, 600);
  assert.equal(result.after.scrollBlankFrames, 1);
  assert.equal(result.after.scrollOver50Ms, 5);
  const rows = result.rows.filter((row) => row.journey.endsWith("-studio"));
  assert.equal(rows[0].after.scroll.blankFrames, 1);
  assert.equal(rows[4].after.rowFeedback.samples, 0);
  assert.equal(rows[2].after.scroll.p95Ms.samples, 0);
  a[1].rowFeedback = false;
  assert.throws(() => compareNavigation(a, b), /matching navigation/);
});

it("rejects different browser placements even with identical loopback URLs", () => {
  const a = runs("a"),
    b = runs("b");
  for (const r of a) r.topology = "local-browser-nas";
  assert.throws(() => compareNavigation(a, b), /matching/);
  for (const r of b) r.topology = "nas-loopback";
  assert.throws(() => compareNavigation(a, b), /matching/);
  for (const r of b) r.topology = "local-browser-nas";
  assert.equal(compareNavigation(a, b).topology, "local-browser-nas");
  for (const r of [...a, ...b]) r.topology = "private-host";
  assert.throws(() => compareNavigation(a, b), /matching/);
});

it("compares completed HTTP errors by status without disclosing endpoints", () => {
  const after = runs("b");
  const steps = after[0].journeys[0].steps;
  steps[0].httpErrors = { "429 POST /private": 2, "503 GET /private": 1 };
  steps[1].httpErrors = {};
  steps[2].httpErrors = { "429 GET /private": 1 };
  const comparison = compareNavigation(runs("a"), after);
  assert.equal(comparison.rows[0].before.httpErrors, undefined);
  assert.deepEqual(comparison.rows[0].after.httpErrors, {
    observedSteps: 3,
    byStatus: { 429: 3, 503: 1 },
  });
  assert.ok(!JSON.stringify(comparison).includes("private"));
});

it("pairs cold refresh and identity timings within each visit without leaking URLs", () => {
  const before = runs("baseline");
  const after = ["one", "two", "three", "four"].flatMap(runs);
  const cold = after
    .filter((r) => r.profile === "desktop")
    .map((r) => r.journeys[0].steps[0]);
  cold[0].sessionRefresh = { startMs: 50, durationMs: 100 };
  cold[0].identity = { startMs: 900, durationMs: 120, url: "secret" };
  cold[0].workspaceCatalog = { startMs: 1100 };
  cold[1].sessionRefresh = { startMs: 20, durationMs: 30 };
  cold[2].identity = { startMs: 30, durationMs: -1 };
  cold[3].sessionRefresh = { startMs: 100, durationMs: 200 };
  cold[3].identity = { startMs: 280, durationMs: 60 };
  const row = compareNavigation(before, after).rows[0];
  assert.equal(row.before.coldStartup, undefined);
  assert.deepEqual(row.after.coldStartup.identityStartMs, {
    samples: 3,
    median: 280,
    max: 900,
  });
  assert.deepEqual(row.after.coldStartup.identityDurationMs, {
    samples: 2,
    median: 90,
    max: 120,
  });
  assert.deepEqual(row.after.coldStartup.refreshEndToIdentityStartMs, {
    samples: 1,
    median: 750,
    max: 750,
  });
  assert.deepEqual(row.after.coldStartup.catalogStartMs, {
    samples: 1,
    median: 1100,
    max: 1100,
  });
  assert.ok(!JSON.stringify(row).includes("secret"));
});

it("compares realtime ticket volume and throttling only for paired observations", () => {
  const before = runs("a"),
    after = runs("b");
  const key = "POST /v1/realtime/ticket";
  const steps = after[0].journeys[0].steps;
  steps[0].requestsByEndpoint = { [key]: 3, "POST /secret": 10 };
  steps[0].httpErrors = { ["429 " + key]: 1, "429 POST /secret": 8 };
  steps[1].requestsByEndpoint = {};
  steps[1].httpErrors = {};
  steps[2].requestsByEndpoint = { [key]: 1 };
  steps[2].httpErrors = { ["429 " + key]: 2 };
  const { rows } = compareNavigation(before, after);
  assert.equal(rows[0].before.realtimeTickets, undefined);
  assert.deepEqual(rows[0].after.realtimeTickets, {
    observedSteps: 2,
    requests: 3,
    throttled: 1,
    byStep: [
      { observedSteps: 1, requests: 3, throttled: 1 },
      { observedSteps: 1, requests: 0, throttled: 0 },
      null,
    ],
  });
  assert.ok(!JSON.stringify(rows).includes("secret"));
  for (const count of [-1, null, "2", 1.5]) {
    steps[0].requestsByEndpoint[key] = count;
    delete steps[1].httpErrors;
    assert.equal(
      compareNavigation(before, after).rows[0].after.realtimeTickets,
      undefined,
    );
  }
});

it("keeps return tickets separate from startup across repeated trials", () => {
  const after = [...runs("b"), ...runs("c")];
  const key = "POST /v1/realtime/ticket";
  for (const report of after) {
    const [cold, , back] = report.journeys[0].steps;
    cold.requestsByEndpoint = { [key]: 2 };
    cold.httpErrors = {};
    back.requestsByEndpoint = report.startedAt === "b" ? { [key]: 1 } : {};
    back.httpErrors = report.startedAt === "b" ? { ["429 " + key]: 1 } : {};
  }
  const { rows } = compareNavigation(runs("a"), after);
  assert.deepEqual(rows[0].after.realtimeTickets.byStep, [
    { observedSteps: 2, requests: 4, throttled: 0 },
    null,
    { observedSteps: 2, requests: 1, throttled: 1 },
  ]);
});

it("compares the first selection separately while gating every repeated click", () => {
  const before = runs("before"),
    after = runs("after");
  for (const report of [...before, ...after]) {
    report.scroll = report.rowFeedback = true;
    report.rowFeedbackSamples = 3;
    for (const journey of report.journeys.filter((j) =>
      j.name.endsWith("-studio"),
    )) {
      const feedback = before.includes(report) ? [50, 12, 14] : [15, 12, 51];
      Object.assign(journey.steps.at(-1), {
        scroll: {
          distance: 900,
          frames: 120,
          blankFrames: 0,
          p95Ms: 17,
          over50Ms: 0,
        },
        feedbackMs: Math.max(...feedback),
        rowFeedbackSamples: feedback.map((feedbackMs) => ({
          deliveryMs: 1,
          feedbackMs,
        })),
      });
    }
  }
  const row = compareNavigation(before, after).rows.find(
    (r) => r.journey === "studio-myday-studio",
  );
  assert.equal(row.before.firstRowClick.withinBudget, 0);
  assert.equal(row.after.firstRowClick.withinBudget, 1);
  assert.equal(row.before.subsequentRowClicks.withinBudget, 2);
  assert.equal(row.after.subsequentRowClicks.withinBudget, 1);
  assert.equal(row.after.rowClicks.samples, 3);
  assert.equal(row.after.failed, 1);
});

it("fails independent journeys on ticket throttling even between timed steps", () => {
  const before = runs("before");
  const after = runs("after");
  const [office, pages, flows, studio] = after[0].journeys;
  office.journeyTickets = { requests: 2, throttled: 1 };
  pages.steps[2].httpErrors = { "429 POST /v1/realtime/ticket": 1 };
  flows.journeyTickets = { requests: 2, throttled: 1 };
  flows.steps[0].httpErrors = { "429 POST /v1/realtime/ticket": 1 };
  studio.steps[0].httpErrors = { "429 POST /other": 1 };
  const result = compareNavigation(before, after);
  assert.equal(result.before.failed, 0);
  assert.equal(result.after.failed, 3);
  assert.equal(result.after.coldWithinBudget, 18);
  assert.equal(result.after.returnsWithinBudget, 18);
});
