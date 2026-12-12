// Validate the complete stream emitted by SAVIA_SOAK_PROGRESS=1.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

export function verifyDay(text) {
  const records = text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const final = records.pop();
  assert(
    final?.elapsedMs >= 86400000 && final.seconds >= 86400,
    "24 hours have not elapsed",
  );
  assert(records.length >= 1400, "Missing minute samples");
  let previous = { elapsedMs: 0, jobs: 0, cpuMicros: 0, recoveries: 0 };
  let maxGapMs = 0;
  for (const point of [...records, final]) {
    const gap = point.elapsedMs - previous.elapsedMs;
    assert(gap > 0 && gap < 120000, "Invalid sampling gap");
    maxGapMs = Math.max(gap, maxGapMs);
    assert(
      Number.isInteger(point.jobs) && point.jobs >= previous.jobs,
      "Job counter regressed",
    );
    assert(
      point.jobs === point.executed &&
        point.jobs === point.receipts &&
        point.duplicates === 0,
      "Inconsistent execution or receipt counts",
    );
    assert.equal(point.recoveries, Math.ceil(point.jobs / 1000));
    assert.equal(point.replays, point.recoveries);
    if (point !== final) {
      assert(
        point.jobs > previous.jobs &&
          point.rssBytes > 0 &&
          point.cpuMicros >= previous.cpuMicros,
      );
      assert(Number.isFinite(Date.parse(point.sample)));
    }
    previous = point;
  }
  assert.equal(final.missingReceipts, 0);
  assert(
    final.peakSampledRssMiB >= Math.max(final.initialRssMiB, final.finalRssMiB),
  );
  assert(Number.isFinite(final.cpuPercent) && final.cpuPercent >= 0);
  return {
    samples: records.length,
    firstSample: records[0].sample,
    lastSample: records.at(-1).sample,
    maxGapMs,
    ...final,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  console.log(
    JSON.stringify(verifyDay(readFileSync(process.argv[2], "utf8")), null, 2),
  );
}
