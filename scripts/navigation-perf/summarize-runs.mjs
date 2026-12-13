import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  WORKSPACE_LOOP,
  hasControlProbe,
  isTestTopology,
  navigationFailures,
  selectJourneys,
  summarizeRowFeedback,
} from "./measure-navigation.mjs";

function distribution(samples) {
  if (!samples.length) return { samples: 0, median: null, max: null };
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return {
    samples: sorted.length,
    median:
      sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2,
    max: sorted.at(-1),
  };
}

function timing(values, budget) {
  const { samples, median, max } = distribution(values);
  return {
    samples,
    medianMs: median,
    maxMs: max,
    withinBudget: values.filter((ms) => ms < budget).length,
  };
}

function coldStartupTimings(complete, destination) {
  const valid = (value) => Number.isFinite(value) && value >= 0;
  const collect = (read) =>
    distribution(complete.map((run) => read(run.steps[0])).filter(valid));
  // The runner orders reads by start time. A late refresh must not
  // substitute for the first request that opened the list.
  const firstRecords = (step) =>
    step.studioReads?.find((entry) => entry.read === "records");
  const availability =
    destination === "office"
      ? "officeAvailability"
      : destination === "pages"
        ? "workspaceOptions"
        : undefined;
  const availabilityEnd = (step) => {
    const read = step[availability];
    if (valid(read?.startMs) && valid(read?.durationMs))
      return read.startMs + read.durationMs;
  };
  const lastAssetEnd = (step) => {
    const ends = step.assets?.map((asset) => asset.endMs);
    if (ends?.length && ends.every(valid)) return Math.max(...ends);
  };
  const timings = {
    ...(destination === "flows"
      ? {
          frameStartMs: collect((step) => step.flowsFrame?.startMs),
          frameDocumentEndMs: collect((step) => step.flowsFrame?.documentEndMs),
          frameScriptsEndMs: collect((step) => step.flowsFrame?.scriptsEndMs),
          afterFrameScriptsMs: collect((step) => {
            const end = step.flowsFrame?.scriptsEndMs;
            if (valid(end) && valid(step.timeToUsefulMs))
              return step.timeToUsefulMs - end;
          }),
        }
      : {}),
    ...(availability
      ? {
          availabilityStartMs: collect((step) => step[availability]?.startMs),
          availabilityEndMs: collect(availabilityEnd),
          availabilityWaitAfterAssetsMs: collect((step) => {
            const end = availabilityEnd(step);
            const assets = lastAssetEnd(step);
            if (valid(end) && valid(assets)) return Math.max(0, end - assets);
          }),
          // Use the later observation in each document. Aggregate medians
          // cannot tell us whether the two transfers overlapped.
          afterAvailabilityAndAssetsMs: collect((step) => {
            const end = availabilityEnd(step);
            const assets = lastAssetEnd(step);
            if (!valid(end) || !valid(assets) || !valid(step.timeToUsefulMs))
              return;
            return step.timeToUsefulMs - Math.max(end, assets);
          }),
        }
      : {}),
    refreshStartMs: collect((step) => step.sessionRefresh?.startMs),
    refreshDurationMs: collect((step) => step.sessionRefresh?.durationMs),
    identityStartMs: collect((step) => step.identity?.startMs),
    identityDurationMs: collect((step) => step.identity?.durationMs),
    catalogStartMs: collect((step) => step.workspaceCatalog?.startMs),
    catalogDurationMs: collect((step) => step.workspaceCatalog?.durationMs),
    recordsStartMs: collect((step) => firstRecords(step)?.startMs),
    recordsDurationMs: collect((step) => firstRecords(step)?.durationMs),
    ...(destination === "studio"
      ? {
          // Pair timestamps in a single document. A list read that overlaps
          // asset delivery has no scheduling gap after the last asset.
          assetsToRecordsStartMs: collect((step) => {
            const end = lastAssetEnd(step);
            const start = firstRecords(step)?.startMs;
            if (valid(end) && valid(start)) return Math.max(0, start - end);
          }),
          afterRecordsAndAssetsMs: collect((step) => {
            const end = lastAssetEnd(step);
            const read = firstRecords(step);
            if (
              ![
                end,
                read?.startMs,
                read?.durationMs,
                step.timeToUsefulMs,
              ].every(valid)
            )
              return;
            return (
              step.timeToUsefulMs -
              Math.max(end, read.startMs + read.durationMs)
            );
          }),
        }
      : {}),
    // Same-origin Admin scripts and styles only. A missing trace cannot
    // establish a zero-request startup or a cache hit.
    lastAssetEndMs: collect(lastAssetEnd),
    // Only pair consecutive requests in the same document. Overlapping
    // requests do not measure a wait after refresh.
    refreshEndToIdentityStartMs: collect(({ sessionRefresh, identity }) => {
      if (
        ![
          sessionRefresh?.startMs,
          sessionRefresh?.durationMs,
          identity?.startMs,
        ].every(valid)
      )
        return;
      return (
        identity.startMs - sessionRefresh.startMs - sessionRefresh.durationMs
      );
    }),
  };
  return Object.values(timings).some((value) => value.samples)
    ? timings
    : undefined;
}

// Keep private URLs, route parameters and API identifiers out of shared reports.
// A timeout is a failed trial, never a zero-duration navigation.
export function summarizeRuns(
  reports,
  name,
  scroll = false,
  rowFeedback = false,
) {
  if (!name || !reports.length)
    throw new Error("Specify a journey and its navigation reports");
  const expected = selectJourneys(name);
  const steps = expected[0].steps;
  const studioReturn = steps.at(-1) === "studio";
  // Historical reports rely on explicit CLI flags. New reports carry their
  // probe settings even if the browser exits before the first scroll.
  if (studioReturn) {
    scroll ||= Boolean(reports[0].scroll);
    rowFeedback ||= Boolean(reports[0].rowFeedback);
  }
  if (rowFeedback && !scroll) throw new Error("Row feedback requires --scroll");
  if (scroll && steps.at(-1) !== "studio")
    throw new Error("Scroll checks require Studio");
  const signature = (r) =>
    JSON.stringify([
      r.base,
      r.topology,
      r.timeoutMs,
      r.cpuLimit,
      r.memoryLimit,
      r.swapLimit,
      Boolean(r.stallCatalog),
      studioReturn && Boolean(r.scroll),
      studioReturn && Boolean(r.rowFeedback),
      studioReturn && (r.rowFeedbackSamples ?? 1),
      (name === WORKSPACE_LOOP || hasControlProbe(steps[0])) &&
        Boolean(r.controlFeedback),
      steps[0] === "flows" && Boolean(r.flowsRoutes),
      ...steps.map((key) => r.routes?.[key]),
    ]);
  const groups = new Map();
  const seen = new Set();
  for (const report of reports) {
    if (
      (report.topology !== undefined && !isTestTopology(report.topology)) ||
      !report.base ||
      !report.startedAt ||
      !["desktop", "mobile", "slow-mobile"].includes(report.profile) ||
      !steps.every((key) => report.routes?.[key]) ||
      signature(report) !== signature(reports[0])
    )
      throw new Error("Expected matching navigation conditions");
    const id = report.profile + report.startedAt;
    if (seen.has(id)) throw new Error("Duplicate trial");
    seen.add(id);
    const runs = groups.get(report.profile) ?? [];
    let run = report.journeys?.find((j) => j.name === name);
    if (studioReturn && run && !run.error && report.rowFeedbackSamples > 1) {
      const last = run.steps?.at(-1);
      const samples = last?.rowFeedbackSamples;
      try {
        if (
          !Array.isArray(samples) ||
          samples.length !== report.rowFeedbackSamples ||
          summarizeRowFeedback(samples).feedbackMs !== last.feedbackMs
        )
          run = { ...run, error: "Incomplete row selection timing" };
      } catch {
        run = { ...run, error: "Invalid row selection timing" };
      }
    }
    runs.push(run);
    groups.set(report.profile, runs);
  }
  return Array.from(groups, ([profile, runs]) => {
    const complete = runs.filter(
      (run) => run && !run.error && run.steps?.length === steps.length,
    );
    // Historical files without status observations must not imply zero errors.
    const byStatus = {};
    const counters = () => ({ observedSteps: 0, requests: 0, throttled: 0 });
    const realtimeTickets = { ...counters(), byStep: steps.map(() => null) };
    const ticketKey = "POST /v1/realtime/ticket";
    let observedSteps = 0;
    for (const run of complete) {
      for (const [
        index,
        { httpErrors, requestsByEndpoint },
      ] of run.steps.entries()) {
        if (
          !httpErrors ||
          typeof httpErrors !== "object" ||
          Array.isArray(httpErrors)
        )
          continue;
        const entries = Object.entries(httpErrors);
        if (
          !entries.every(
            ([key, n]) =>
              /^[45]\d{2} /.test(key) && Number.isSafeInteger(n) && n > 0,
          )
        )
          continue;
        observedSteps++;
        // Pair request and response counts from the same step. An absent
        // endpoint in a valid map is zero, an absent map is unknown.
        if (
          requestsByEndpoint &&
          typeof requestsByEndpoint === "object" &&
          !Array.isArray(requestsByEndpoint)
        ) {
          const requests = Object.hasOwn(requestsByEndpoint, ticketKey)
            ? requestsByEndpoint[ticketKey]
            : 0;
          const throttled = httpErrors["429 " + ticketKey] ?? 0;
          if (Number.isSafeInteger(requests) && requests >= throttled) {
            const step = (realtimeTickets.byStep[index] ??= counters());
            for (const counts of [realtimeTickets, step]) {
              counts.observedSteps++;
              counts.requests += requests;
              counts.throttled += throttled;
            }
          }
        }
        for (const [key, n] of entries) {
          const status = key.slice(0, 3);
          byStatus[status] = (byStatus[status] ?? 0) + n;
        }
      }
    }
    const measurements = (i, field) =>
      complete
        .map((run) => run.steps.at(i)[field])
        .filter((value) => Number.isFinite(value) && value >= 0);
    const objectReads = (index) =>
      distribution(
        complete.flatMap((run) => {
          const endpoints = run.steps.at(index).requestsByEndpoint;
          if (
            !endpoints ||
            typeof endpoints !== "object" ||
            Array.isArray(endpoints)
          )
            return [];
          const counts = Object.entries(endpoints)
            .filter(([key]) =>
              /^GET \/v1\/studio\/\d+\/api\/objects$/.test(key),
            )
            .map(([, counter]) => counter);
          if (counts.some((n) => !Number.isSafeInteger(n) || n < 0)) return [];
          return [counts.reduce((sum, n) => sum + n, 0)];
        }),
      );
    const flowFrames = (key, legacyKey) =>
      complete
        .map((run) => {
          const routes = run.steps.at(-1).flowsRoutes;
          if (legacyKey && routes?.[key] === undefined)
            return routes?.[legacyKey];
          return routes?.[key];
        })
        .filter((value) => Number.isFinite(value) && value >= 0);
    const scrollSamples = complete.map((run) => run.steps.at(-1).scroll);
    const scrollValues = (key) =>
      scrollSamples
        .map((sample) => sample?.[key])
        .filter((x) => Number.isFinite(x) && x >= 0);
    const scrollTotal = (key) =>
      scrollValues(key).reduce((sum, value) => sum + value, 0);
    const cpuSummary = (index, field = "cpu") => {
      const samples = complete.map((run) => run.steps.at(index)[field]);
      const metric = (key) =>
        distribution(
          samples
            .map((x) => x?.[key])
            .filter((x) => Number.isFinite(x) && x >= 0),
        );
      return {
        wallMs: metric("wallMs"),
        usageMs: metric("usageMs"),
        pressureMs: metric("pressureMs"),
        memoryPressureMs: metric("memoryPressureMs"),
        hostFullMemoryPressureMs: metric("hostFullMemoryPressureMs"),
        throttledMs: metric("throttledMs"),
        throttledTrials: samples.filter((x) => x?.throttledPeriods > 0).length,
      };
    };
    const journeyTickets = { observedRuns: 0, requests: 0, throttled: 0 };
    let noResponse = 0;
    for (const { journeyTickets: counts } of complete) {
      if (
        !counts ||
        !Number.isSafeInteger(counts.requests) ||
        !Number.isSafeInteger(counts.throttled) ||
        counts.throttled < 0 ||
        counts.requests < counts.throttled
      )
        continue;
      journeyTickets.observedRuns++;
      journeyTickets.requests += counts.requests;
      journeyTickets.throttled += counts.throttled;
      // Older reports cannot distinguish an aborted request from a success.
      if (
        Number.isSafeInteger(counts.noResponse) &&
        counts.noResponse >= 0 &&
        counts.noResponse <= counts.requests - counts.throttled
      )
        noResponse += counts.noResponse;
      else noResponse = NaN;
    }
    if (Number.isFinite(noResponse)) journeyTickets.noResponse = noResponse;
    const coldStartup = coldStartupTimings(complete, steps[0]);
    // Split within each trial before pooling. The slowest click can be
    // anywhere in the sequence, so retain the existing per-run gate.
    const repeatedRows =
      rowFeedback && reports[0].rowFeedbackSamples > 1
        ? complete.map((run) => run.steps.at(-1).rowFeedbackSamples)
        : undefined;
    return {
      profile,
      ...(coldStartup ? { coldStartup } : {}),
      journey: name,
      ...(reports[0].topology ? { topology: reports[0].topology } : {}),
      ...(realtimeTickets.observedSteps ? { realtimeTickets } : {}),
      ...(journeyTickets.observedRuns ? { journeyTickets } : {}),
      ...(observedSteps ? { httpErrors: { observedSteps, byStatus } } : {}),
      ...(reports[0].cpuLimit
        ? {
            cpuLimit: reports[0].cpuLimit,
            memoryLimit: reports[0].memoryLimit,
            swapLimit: reports[0].swapLimit,
            cpu: {
              cold: cpuSummary(0),
              revisit: cpuSummary(-1),
              ...(rowFeedback
                ? { rowFeedback: cpuSummary(-1, "feedbackCpu") }
                : {}),
            },
          }
        : {}),
      trials: runs.length,
      incomplete: runs.length - complete.length,
      failed: runs.filter(
        (run) =>
          !run ||
          navigationFailures(
            [run],
            expected,
            scroll,
            rowFeedback,
            reports[0].controlFeedback,
            reports[0].flowsRoutes,
          ).length > 0,
      ).length,
      cold: timing(measurements(0, "timeToUsefulMs"), 2000),
      revisit: timing(measurements(-1, "timeToUsefulMs"), 100),
      ...(name === WORKSPACE_LOOP
        ? {
            visits: steps.map((screen, index) => {
              const returning = steps.indexOf(screen) < index;
              const durations = measurements(index, "timeToUsefulMs");
              const feedback = measurements(index, "feedbackMs");
              return {
                screen,
                returning,
                readiness:
                  returning || index === 0
                    ? timing(durations, returning ? 100 : 2000)
                    : distribution(durations),
                ...(feedback.length ? { feedback: timing(feedback, 50) } : {}),
              };
            }),
          }
        : {}),
      // Pair both readings within a trial. Subtracting group medians can
      // mix unrelated visits, especially if observation was unsupported.
      beforeUsefulLongTaskMs: distribution(
        complete.flatMap((run) => {
          const { longTaskMs: total, afterUsefulLongTaskMs: after } =
            run.steps.at(-1);
          return Number.isFinite(total) &&
            Number.isFinite(after) &&
            after >= 0 &&
            total >= after
            ? [total - after]
            : [];
        }),
      ),
      afterUsefulLongTaskMs: distribution(
        measurements(-1, "afterUsefulLongTaskMs"),
      ),
      ...(steps[0] === "studio"
        ? {
            studioObjectReads: {
              cold: objectReads(0),
              ...(steps.at(-1) === "studio"
                ? { revisit: objectReads(-1) }
                : {}),
            },
          }
        : {}),
      ...(steps[0] === "flows" && reports[0].flowsRoutes
        ? {
            flowFrames: {
              workflows: timing(
                flowFrames("workflowsSearchFrameMs", "workflowsFrameMs"),
                50,
              ),
              workflowsResultsMs: distribution(flowFrames("workflowsFrameMs")),
              templatesSearch: timing(flowFrames("templatesSearchFrameMs"), 50),
              templatesResultsMs: distribution(flowFrames("templatesFrameMs")),
            },
          }
        : {}),
      moduleJsBytes: {
        cold: distribution(measurements(0, "moduleJsBytes")),
        revisit: distribution(measurements(-1, "moduleJsBytes")),
      },
      ...(steps[0] === "office" ||
      (hasControlProbe(steps[0]) && reports[0].controlFeedback)
        ? {
            [steps[0] === "office" ? "officeFeedback" : "controlFeedback"]: {
              cold: timing(measurements(0, "feedbackMs"), 50),
              revisit: timing(measurements(-1, "feedbackMs"), 50),
            },
          }
        : {}),
      ...(rowFeedback
        ? {
            rowFeedback: timing(measurements(-1, "feedbackMs"), 50),
            ...(repeatedRows
              ? {
                  rowClicks: timing(
                    repeatedRows.flatMap((samples) =>
                      samples.map((s) => s.feedbackMs),
                    ),
                    50,
                  ),
                  firstRowClick: timing(
                    repeatedRows.map(([first]) => first.feedbackMs),
                    50,
                  ),
                  subsequentRowClicks: timing(
                    repeatedRows.flatMap((samples) =>
                      samples.slice(1).map((s) => s.feedbackMs),
                    ),
                    50,
                  ),
                  clickDeliveryMs: distribution(
                    repeatedRows.flatMap((samples) =>
                      samples.map((s) => s.deliveryMs),
                    ),
                  ),
                }
              : {}),
          }
        : {}),
      ...(scroll
        ? {
            scroll: {
              p95Ms: distribution(scrollValues("p95Ms")),
              distance: distribution(scrollValues("distance")),
              frames: scrollTotal("frames"),
              blankFrames: scrollTotal("blankFrames"),
              over50Ms: scrollTotal("over50Ms"),
            },
          }
        : {}),
      blankFrames: complete.reduce(
        (sum, run) =>
          sum +
          run.steps.slice(1).reduce((acc, s) => acc + (s.blankFrames ?? 0), 0),
        0,
      ),
      sampledFrames: complete.reduce(
        (sum, run) =>
          sum +
          run.steps
            .slice(1)
            .reduce((acc, s) => acc + (s.sampledFrames ?? 0), 0),
        0,
      ),
    };
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [name, ...args] = process.argv.slice(2);
  const files = args.filter(
    (arg) => arg !== "--scroll" && arg !== "--row-feedback",
  );
  const result = summarizeRuns(
    files.map((file) => JSON.parse(readFileSync(file, "utf8"))),
    name,
    args.includes("--scroll"),
    args.includes("--row-feedback"),
  );
  console.log(JSON.stringify(result, null, 2));
  if (result.some((row) => row.failed)) process.exitCode = 1;
}
