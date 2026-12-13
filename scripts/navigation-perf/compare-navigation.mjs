import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JOURNEY_DEFS } from "./measure-navigation.mjs";
import { summarizeRuns } from "./summarize-runs.mjs";

const profiles = ["desktop", "mobile", "slow-mobile"];

function delta(before, after) {
  return before == null || after == null ? null : after - before;
}

// Compare only reports collected under the same conditions. Retain missing
// journeys in the denominator, never as zero-duration visits.
export function compareNavigation(before, after) {
  const all = [...before, ...after];
  for (const report of all) {
    const names = report.journeys?.map((j) => j.name) ?? [];
    if (new Set(names).size !== names.length)
      throw new Error("Duplicate journey within a trial");
    if (!Number.isSafeInteger(report.timeoutMs) || report.timeoutMs <= 0)
      throw new Error("Missing navigation timeout");
  }
  const rows = [];
  for (const { name } of JOURNEY_DEFS) {
    // Also checks for duplicate trials across the two input sets.
    summarizeRuns(all, name);
    const groups = [before, after].map((reports) =>
      summarizeRuns(reports, name),
    );
    for (const profile of profiles) {
      const [a, b] = groups.map((group) =>
        group.find((row) => row.profile === profile),
      );
      if (!a || !b) throw new Error("Both builds require all three profiles");
      const metrics = (row) => ({
        trials: row.trials,
        ...(row.journeyTickets ? { journeyTickets: row.journeyTickets } : {}),
        ...(row.realtimeTickets
          ? { realtimeTickets: row.realtimeTickets }
          : {}),
        ...(row.httpErrors ? { httpErrors: row.httpErrors } : {}),
        incomplete: row.incomplete,
        failed: row.failed,
        cold: row.cold,
        ...(row.coldStartup ? { coldStartup: row.coldStartup } : {}),
        revisit: row.revisit,
        beforeUsefulLongTaskMs: row.beforeUsefulLongTaskMs,
        afterUsefulLongTaskMs: row.afterUsefulLongTaskMs,
        ...(row.officeFeedback ? { officeFeedback: row.officeFeedback } : {}),
        ...(row.controlFeedback
          ? { controlFeedback: row.controlFeedback }
          : {}),
        ...(row.scroll ? { scroll: row.scroll } : {}),
        ...(row.rowFeedback ? { rowFeedback: row.rowFeedback } : {}),
        ...(row.rowClicks
          ? {
              rowClicks: row.rowClicks,
              firstRowClick: row.firstRowClick,
              subsequentRowClicks: row.subsequentRowClicks,
              clickDeliveryMs: row.clickDeliveryMs,
            }
          : {}),
        ...(row.flowFrames ? { flowFrames: row.flowFrames } : {}),
        coldJsBytes: row.moduleJsBytes.cold,
        returnJsBytes: row.moduleJsBytes.revisit,
        blankFrames: row.blankFrames,
        sampledFrames: row.sampledFrames,
      });
      rows.push({
        journey: name,
        profile,
        before: metrics(a),
        after: metrics(b),
        medianChange: {
          coldMs: delta(a.cold.medianMs, b.cold.medianMs),
          revisitMs: delta(a.revisit.medianMs, b.revisit.medianMs),
          coldJsBytes: delta(
            a.moduleJsBytes.cold.median,
            b.moduleJsBytes.cold.median,
          ),
        },
      });
    }
  }
  const totals = (key) => {
    const observations = rows.map((row) => row[key]);
    const sum = (get) => observations.reduce((n, row) => n + get(row), 0);
    return {
      trials: sum((r) => r.trials),
      incomplete: sum((r) => r.incomplete),
      failed: sum((r) => r.failed),
      coldWithinBudget: sum((r) => r.cold.withinBudget),
      returnsWithinBudget: sum((r) => r.revisit.withinBudget),
      blankFrames: sum((r) => r.blankFrames),
      sampledFrames: sum((r) => r.sampledFrames),
      ...(observations.some((r) => r.scroll)
        ? {
            scrollBlankFrames: sum((r) => r.scroll?.blankFrames ?? 0),
            scrollFrames: sum((r) => r.scroll?.frames ?? 0),
            scrollOver50Ms: sum((r) => r.scroll?.over50Ms ?? 0),
          }
        : {}),
    };
  };
  return {
    topology: before[0]?.topology,
    before: totals("before"),
    after: totals("after"),
    rows,
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const files = process.argv.slice(2);
  const split = files.indexOf("--after");
  if (split < 1 || split === files.length - 1)
    throw new Error("Provide baseline reports, --after and updated reports");
  const read = (file) => JSON.parse(readFileSync(file, "utf8"));
  const result = compareNavigation(
    files.slice(0, split).map(read),
    files.slice(split + 1).map(read),
  );
  console.log(JSON.stringify(result, null, 2));
  if (result.before.incomplete || result.after.failed) process.exitCode = 1;
}
