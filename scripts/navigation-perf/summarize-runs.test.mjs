import assert from "node:assert/strict";
import { it } from "node:test";
import { summarizeRuns } from "./summarize-runs.mjs";

const name = "studio-myday-studio";
function report(startedAt, duration, profile = "desktop") {
  return {
    profile,
    startedAt,
    base: "private-host",
    timeoutMs: 60000,
    routes: { studio: "private-route", myDay: "/my-day" },
    journeys: [
      {
        name,
        steps: [1100, 200, duration].map((timeToUsefulMs) => ({
          timeToUsefulMs,
          sampledFrames: 10,
          blankFrames: 0,
        })),
      },
    ],
  };
}
it("counts every trial including timeouts and preserves strict budgets across profiles", () => {
  const timeout = report("3", 0);
  timeout.journeys[0].error = "TimeoutError";
  const results = summarizeRuns(
    [report("1", 80), report("2", 100), timeout, report("1", 70, "mobile")],
    name,
  );
  assert.deepEqual(results[0].revisit, {
    samples: 2,
    medianMs: 90,
    maxMs: 100,
    withinBudget: 1,
  });
  assert.equal(results[0].failed, 2);
  assert.equal(results[0].incomplete, 1);
  assert.equal(results[0].sampledFrames, 40);
  assert.equal(results[1].failed, 0);
  assert.ok(!JSON.stringify(results).includes("private"));
});
it("rejects duplicate trials, mixed routes and missing required scroll evidence", () => {
  const a = report("a", 90),
    b = report("b", 90);
  assert.throws(() => summarizeRuns([a, a], name), /Duplicate/);
  b.routes.studio = "/other";
  assert.throws(() => summarizeRuns([a, b], name), /matching/);
  assert.equal(summarizeRuns([a], name, true)[0].failed, 1);
});

it("requires selection evidence and counts a 50 ms response as a miss", () => {
  const reports = [23, 50, undefined].map((feedbackMs, index) => {
    const run = report(String(index), 80);
    Object.assign(run.journeys[0].steps.at(-1), {
      feedbackMs,
      scroll: { frames: 120, distance: 1000, blankFrames: 0, p95Ms: 16.7 },
    });
    return run;
  });
  const [result] = summarizeRuns(reports, name, true, true);
  assert.equal(result.failed, 2);
  assert.deepEqual(result.rowFeedback, {
    samples: 2,
    medianMs: 36.5,
    maxMs: 50,
    withinBudget: 1,
  });
});

it("separates cold asset completion from the first Studio list read", () => {
  const runs = ["initial", "missing", "invalid", "failed"].map((id) =>
    report(id, 20),
  );
  const [initial, , invalid, failed] = runs.map((run) => run.journeys[0]);
  initial.steps[0].assets = [
    { file: "private.js", endMs: 700 },
    { file: "private.css", endMs: 320 },
  ];
  initial.steps[0].studioReads = [
    { read: "objects", startMs: 450, durationMs: 200 },
    { read: "records", startMs: 680, durationMs: 210 },
    { read: "records", startMs: 950, durationMs: 60 },
  ];
  initial.steps[2].assets = [{ endMs: 1200 }];
  invalid.steps[0].studioReads = [
    { read: "records", startMs: -1, durationMs: null },
    { read: "records", startMs: 12, durationMs: 22 },
  ];
  invalid.steps[0].assets = [{ endMs: 0 }, { endMs: -1 }];
  failed.steps[0].assets = [{ endMs: 123 }];
  failed.error = "TimeoutError";
  const [row] = summarizeRuns(runs, name);
  for (const [key, value] of Object.entries({
    lastAssetEndMs: 700,
    recordsStartMs: 680,
    recordsDurationMs: 210,
    assetsToRecordsStartMs: 0,
    afterRecordsAndAssetsMs: 210,
  }))
    assert.deepEqual(row.coldStartup[key], {
      samples: 1,
      median: value,
      max: value,
    });
  assert.ok(!JSON.stringify(row).includes("private"));
});

it("reports cold and return script sizes without counting missing data as cache hits", () => {
  const runs = [900, 800, undefined, -1, 1000].map((bytes, index) => {
    const run = report(String(index), 90);
    const steps = run.journeys[0].steps;
    steps[0].moduleJsBytes = bytes;
    steps[1].moduleJsBytes = 5000;
    if (index === 0) steps[2].moduleJsBytes = 0;
    if (index === 4) run.journeys[0].error = "TimeoutError";
    return run;
  });
  const [result] = summarizeRuns(runs, name);
  assert.deepEqual(result.moduleJsBytes, {
    cold: { samples: 2, median: 850, max: 900 },
    revisit: { samples: 1, median: 0, max: 0 },
  });
  assert.deepEqual(
    summarizeRuns([report("old", 90)], name)[0].moduleJsBytes.cold,
    { samples: 0, median: null, max: null },
  );
});

it("keeps CPU quota comparisons separate and reports only observed counters", () => {
  const a = report("a", 90),
    b = report("b", 110);
  a.cpuLimit = "150000 100000";
  assert.throws(() => summarizeRuns([a, b], name), /matching/);
  b.cpuLimit = "200000 100000";
  assert.throws(() => summarizeRuns([a, b], name), /matching/);
  b.cpuLimit = a.cpuLimit;
  a.journeys[0].steps[2].cpu = {
    pressureMs: 12,
    throttledPeriods: 1,
    throttledMs: 6,
  };
  b.journeys[0].steps[2].cpu = {
    pressureMs: 4,
    throttledPeriods: 0,
    throttledMs: 0,
  };
  const [summary] = summarizeRuns([a, b], name);
  assert.equal(summary.cpuLimit, a.cpuLimit);
  assert.equal(summary.cpu.cold.pressureMs.samples, 0);
  assert.equal(summary.cpu.revisit.throttledTrials, 1);
  assert.equal(summary.cpu.revisit.throttledMs.median, 3);
  assert.equal(summary.cpu.revisit.pressureMs.median, 8);
});

it("separates scroll frames from navigation and skips missing intervals", () => {
  const reports = [16, 34, undefined].map((p95Ms, index) => {
    const run = report(String(index), 80);
    if (p95Ms !== undefined)
      run.journeys[0].steps.at(-1).scroll = {
        p95Ms,
        frames: 120,
        distance: 1041,
        blankFrames: index,
        over50Ms: index + 1,
      };
    return run;
  });
  const [result] = summarizeRuns(reports, name, true);
  assert.deepEqual(result.scroll, {
    p95Ms: { samples: 2, median: 25, max: 34 },
    distance: { samples: 2, median: 1041, max: 1041 },
    frames: 240,
    blankFrames: 1,
    over50Ms: 3,
  });
  assert.equal(result.blankFrames, 0);
  assert.equal(result.failed, 2);
  assert.equal(summarizeRuns(reports, name)[0].scroll, undefined);
});

it("distinguishes unsupported long-task samples from a quiet return", () => {
  const reports = [undefined, 0, 120].map((ms, i) => {
    const run = report(String(i), 75);
    run.journeys[0].steps.at(-1).afterUsefulLongTaskMs = ms;
    return run;
  });
  assert.deepEqual(summarizeRuns(reports, name)[0].afterUsefulLongTaskMs, {
    samples: 2,
    median: 60,
    max: 120,
  });
});

it("counts recorded Studio catalog requests without exposing tenants or treating missing reports as hits", () => {
  const run = report("complete", 90);
  const steps = run.journeys[0].steps;
  steps[0].requestsByEndpoint = {
    "GET /v1/studio/12345/api/objects": 2,
    "GET /v1/studio/45678/api/objects": 1,
    "GET /v1/studio/12345/api/objects/private": 3,
    "POST /v1/studio/12345/api/objects": 4,
  };
  steps[2].requestsByEndpoint = {};
  const missing = report("missing", 90);
  const invalid = report("invalid", 90);
  invalid.journeys[0].steps[0].requestsByEndpoint = {
    "GET /v1/studio/12345/api/objects": -1,
  };
  const [result] = summarizeRuns([run, missing, invalid], name);
  assert.deepEqual(result.studioObjectReads, {
    cold: { samples: 1, median: 3, max: 3 },
    revisit: { samples: 1, median: 0, max: 0 },
  });
  assert.ok(!JSON.stringify(result).includes("12345"));
});

it("checks Flows feedback independently of complete template results", () => {
  const journey = "flows-myday-flows";
  const reports = [40, 50, undefined, 35].map((search, index) => {
    const run = report(String(index), 60);
    run.routes.flows = "/savia-flows";
    run.flowsRoutes = true;
    run.journeys[0].name = journey;
    run.journeys[0].steps.at(-1).flowsRoutes = {
      workflowsFrameMs: 24,
      templatesSearchFrameMs: search,
      templatesFrameMs: index === 3 ? undefined : 220,
    };
    return run;
  });
  const [summary] = summarizeRuns(reports, journey);
  assert.equal(summary.failed, 3);
  assert.equal(summary.flowFrames.templatesSearch.withinBudget, 2);
  assert.equal(summary.flowFrames.templatesResultsMs.samples, 3);
  assert.equal(summary.flowFrames.templatesResultsMs.median, 220);
  reports[0].flowsRoutes = false;
  assert.throws(() => summarizeRuns(reports, journey), /matching navigation/);
});

it("separates long tasks before return readiness per trial without assuming missing coverage", () => {
  const reports = [
    [1717, 0],
    [135, 120],
    [0, 0],
    [120, undefined],
    [20, 30],
    [undefined, 0],
  ].map(([total, after], i) => {
    const run = report(String(i), 1843);
    Object.assign(run.journeys[0].steps.at(-1), {
      longTaskMs: total,
      afterUsefulLongTaskMs: after,
    });
    return run;
  });
  assert.deepEqual(summarizeRuns(reports, name)[0].beforeUsefulLongTaskMs, {
    samples: 3,
    median: 15,
    max: 1717,
  });
});

it("separates workflow input feedback from loaded results and preserves legacy timings", () => {
  const name = "flows-myday-flows";
  const runs = [
    { workflowsSearchFrameMs: 16, workflowsFrameMs: 320 },
    { workflowsSearchFrameMs: 50, workflowsFrameMs: 80 },
    { workflowsSearchFrameMs: 20, workflowsFrameMs: 10 },
    { workflowsSearchFrameMs: 19 },
    { workflowsFrameMs: 45 },
    { workflowsSearchFrameMs: null, workflowsFrameMs: 45 },
  ].map((values, index) => {
    const run = report(String(index), 60);
    run.routes.flows = "/savia-flows";
    run.flowsRoutes = true;
    run.journeys[0].name = name;
    run.journeys[0].steps.at(-1).flowsRoutes = {
      ...values,
      templatesSearchFrameMs: 10,
      templatesFrameMs: 120,
    };
    return run;
  });
  const [summary] = summarizeRuns(runs, name);
  assert.equal(summary.failed, 4);
  assert.equal(summary.flowFrames.workflows.samples, 5);
  assert.equal(summary.flowFrames.workflows.withinBudget, 4);
  assert.equal(summary.flowFrames.workflowsResultsMs.samples, 5);
  assert.equal(summary.flowFrames.workflowsResultsMs.max, 320);
});

it("keeps repeated clicks separate and rejects missing or understated peaks", () => {
  const repeated = report("a", 80);
  Object.assign(repeated, {
    scroll: true,
    rowFeedback: true,
    rowFeedbackSamples: 2,
  });
  Object.assign(repeated.journeys[0].steps.at(-1), {
    feedbackMs: 52,
    rowFeedbackSamples: [
      { deliveryMs: 4, feedbackMs: 12 },
      { deliveryMs: 8, feedbackMs: 52 },
    ],
    scroll: { frames: 120, distance: 500, blankFrames: 0, p95Ms: 17 },
  });
  const [result] = summarizeRuns([repeated], name);
  assert.equal(result.failed, 1);
  assert.deepEqual(result.rowClicks, {
    samples: 2,
    medianMs: 32,
    maxMs: 52,
    withinBudget: 1,
  });
  assert.equal(result.clickDeliveryMs.median, 6);
  const second = structuredClone(repeated);
  second.startedAt = "second";
  second.journeys[0].steps.at(-1).rowFeedbackSamples.reverse();
  const [both] = summarizeRuns([repeated, second], name);
  assert.deepEqual(both.firstRowClick, {
    samples: 2,
    medianMs: 32,
    maxMs: 52,
    withinBudget: 1,
  });
  assert.deepEqual(both.subsequentRowClicks, both.firstRowClick);
  assert.equal(both.failed, 2);
  assert.throws(
    () =>
      summarizeRuns(
        [repeated, { ...repeated, startedAt: "b", rowFeedbackSamples: 1 }],
        name,
      ),
    /matching/,
  );
  repeated.journeys[0].steps.at(-1).feedbackMs = 12;
  assert.equal(summarizeRuns([repeated], name)[0].incomplete, 1);
  repeated.journeys[0].steps.at(-1).rowFeedbackSamples.pop();
  assert.equal(summarizeRuns([repeated], name)[0].rowClicks.samples, 0);
});

it("separates browser memory limits and excludes missing memory observations", () => {
  const a = report("memory-a", 85),
    b = report("memory-b", 103);
  a.cpuLimit = b.cpuLimit = "150000 100000";
  a.memoryLimit = "734003200";
  assert.throws(() => summarizeRuns([a, b], name), /matching/);
  b.memoryLimit = a.memoryLimit;
  a.swapLimit = "0";
  b.swapLimit = "max";
  assert.throws(() => summarizeRuns([a, b], name), /matching/);
  b.swapLimit = "0";
  a.journeys[0].steps[2].cpu = {
    memoryPressureMs: 7,
    hostFullMemoryPressureMs: 0,
  };
  const [summary] = summarizeRuns([a, b], name);
  assert.equal(summary.swapLimit, "0");
  assert.equal(summary.cpu.revisit.memoryPressureMs.median, 7);
  assert.equal(summary.cpu.revisit.hostFullMemoryPressureMs.samples, 1);
  assert.equal(summary.cpu.revisit.hostFullMemoryPressureMs.max, 0);
  assert.equal(summary.cpu.cold.memoryPressureMs.samples, 0);
});

it("pairs the destination availability read with the last asset in each cold visit", () => {
  for (const destination of ["office", "pages"]) {
    const journey = destination + "-myday-" + destination;
    const key =
      destination === "office" ? "officeAvailability" : "workspaceOptions";
    const runs = [800, 950, 1200, undefined].map((endMs, i) => {
      const run = report(String(i), 20);
      run.journeys[0].name = journey;
      run.routes[destination] = "/" + destination;
      Object.assign(run.journeys[0].steps[0], {
        officeAvailability: { startMs: 10, durationMs: 30 },
        workspaceOptions: { startMs: 30, durationMs: 50 },
        [key]: { startMs: 700, durationMs: i === 3 ? null : 200 },
        assets: [{ file: "private", endMs }],
      });
      return run;
    });
    const [row] = summarizeRuns(runs, journey);
    assert.deepEqual(row.coldStartup.availabilityEndMs, {
      samples: 3,
      median: 900,
      max: 900,
    });
    assert.deepEqual(row.coldStartup.availabilityWaitAfterAssetsMs, {
      samples: 3,
      median: 0,
      max: 100,
    });
    assert.deepEqual(row.coldStartup.afterAvailabilityAndAssetsMs, {
      samples: 2,
      median: 175,
      max: 200,
    });
    assert.ok(!JSON.stringify(row).includes("private"));
  }
});

it("keeps cold dashboard timing separate from a retained frame and incomplete runs", () => {
  const journey = "flows-myday-flows";
  const reports = ["measured", "legacy", "failed"].map((id) => {
    const run = report(id, 10);
    run.routes.flows = "/savia-flows";
    run.journeys[0].name = journey;
    if (id !== "legacy")
      run.journeys[0].steps[0].flowsFrame = {
        startMs: 500,
        documentEndMs: 620,
        scriptsEndMs: 990,
      };
    run.journeys[0].steps[2].flowsFrame = { startMs: 0, scriptsEndMs: 1 };
    if (id === "failed") run.journeys[0].error = "TimeoutError";
    return run;
  });
  const [row] = summarizeRuns(reports, journey);
  for (const [key, value] of Object.entries({
    frameStartMs: 500,
    frameDocumentEndMs: 620,
    frameScriptsEndMs: 990,
    afterFrameScriptsMs: 110,
  }))
    assert.deepEqual(row.coldStartup[key], {
      samples: 1,
      median: value,
      max: value,
    });
});

it("reports each same-tab return and rejects mixed control settings", () => {
  const journey = "workspace-loop";
  const sample = report("1", 0);
  sample.routes = {
    studio: "s",
    pages: "p",
    office: "o",
    saviaRequest: "r",
    flows: "f",
  };
  sample.journeys = [
    {
      name: journey,
      steps: Array.from({ length: 11 }, (_, index) => ({
        label: String(index),
        timeToUsefulMs: index < 5 ? 301 : index === 7 ? 101 : 25,
        feedbackMs: 30,
        sampledFrames: 10,
        blankFrames: 0,
        httpErrors: {},
        requestsByEndpoint: {},
      })),
    },
  ];
  const [summary] = summarizeRuns([sample], journey);
  assert.equal(summary.failed, 1);
  assert.equal(summary.visits[2].returning, false);
  assert.equal(summary.visits[7].screen, "office");
  assert.equal(summary.visits[7].returning, true);
  assert.equal(summary.visits[7].readiness.withinBudget, 0);
  assert.equal(summary.visits[7].feedback.withinBudget, 1);
  assert.equal(summary.visits[10].readiness.withinBudget, 1);
  assert.throws(() =>
    summarizeRuns(
      [sample, { ...sample, startedAt: "2", controlFeedback: true }],
      journey,
    ),
  );
});

it("keeps whole-journey and per-step tickets separate when combining new and historic reports", () => {
  const old = report("old", 20);
  const current = report("new", 20);
  current.journeys[0].journeyTickets = { requests: 3, throttled: 1 };
  for (const step of current.journeys[0].steps) {
    step.httpErrors = {};
    step.requestsByEndpoint = {};
  }
  const [result] = summarizeRuns([old, current], name);
  assert.deepEqual(result.journeyTickets, {
    observedRuns: 1,
    requests: 3,
    throttled: 1,
  });
  assert.equal(result.realtimeTickets.requests, 0);
  assert.equal(result.realtimeTickets.throttled, 0);
  assert.equal(summarizeRuns([old], name)[0].journeyTickets, undefined);
  const latest = structuredClone(current);
  latest.startedAt = "latest";
  latest.journeys[0].journeyTickets.noResponse = 2;
  assert.equal(summarizeRuns([latest], name)[0].journeyTickets.noResponse, 2);
  assert.equal(
    summarizeRuns([latest, current], name)[0].journeyTickets.noResponse,
    undefined,
  );
  latest.journeys[0].journeyTickets.noResponse = 3;
  assert.equal(
    summarizeRuns([latest], name)[0].journeyTickets.noResponse,
    undefined,
  );
});

it("pairs Studio asset and record timings per visit and excludes reads after readiness", () => {
  const runs = [
    [400, 510, 50],
    [750, 490, 160],
    [420, 460, 700],
  ].map(([asset, startMs, durationMs], i) => {
    const run = report(String(i), 40);
    Object.assign(run.journeys[0].steps[0], {
      assets: [{ endMs: asset }],
      studioReads: [{ read: "records", startMs, durationMs }],
    });
    return run;
  });
  const { coldStartup } = summarizeRuns(runs, name)[0];
  assert.deepEqual(coldStartup.assetsToRecordsStartMs, {
    samples: 3,
    median: 40,
    max: 110,
  });
  assert.deepEqual(coldStartup.afterRecordsAndAssetsMs, {
    samples: 2,
    median: 445,
    max: 540,
  });
});
