import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyDay } from "./verify-runner-soak.mjs";

test("the soak verifier rejects partial, stalled, missing and duplicate records", () => {
  // Synthetic parser input only. This is never used as certification evidence.
  const rows = Array.from({ length: 1440 }, (_, i) => ({
    sample: new Date(i * 60000).toISOString(),
    elapsedMs: i * 60000 + 100,
    jobs: i + 1,
    executed: i + 1,
    receipts: i + 1,
    duplicates: 0,
    rssBytes: 100,
    cpuMicros: i,
    replays: Math.ceil((i + 1) / 1000),
    recoveries: Math.ceil((i + 1) / 1000),
  }));
  const end = {
    ...rows.at(-1),
    elapsedMs: 86400000,
    seconds: 86400,
    missingReceipts: 0,
    peakSampledRssMiB: 1,
    initialRssMiB: 1,
    finalRssMiB: 1,
    cpuPercent: 1,
  };
  const verify = (samples, final = end) =>
    verifyDay([...samples, final].map((row) => JSON.stringify(row)).join("\n"));
  assert.equal(verify(rows).samples, 1440);
  assert.throws(() => verify(rows, { ...end, elapsedMs: 86399999 }));
  assert.throws(() => verify(rows.toSpliced(100, 1)));
  assert.throws(() => verify(rows.with(100, rows[99])));
  assert.throws(() => verify(rows, { ...end, executed: end.jobs + 1 }));
});
