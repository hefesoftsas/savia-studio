import assert from "node:assert/strict";
import { it } from "node:test";
import {
  memoryLimits,
  cpuDelta,
  cpuSnapshot,
  startCpuCapture,
} from "./cpu.mjs";
import { parseArgs } from "./measure-navigation.mjs";

const sample = {
  "cpu.max": "150000 100000\n",
  "cpu.stat":
    "usage_usec 4000\nnr_periods 10\nnr_throttled 2\nthrottled_usec 1500\n",
  "cpu.pressure":
    "some avg10=1.00 avg60=1.00 avg300=0.12 total=3075\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=42\n",
};
function snapshot(files = sample) {
  return cpuSnapshot((path) => files[path.split("/").at(-1)]);
}
it("measures cgroup changes instead of lifetime counts and distinguishes pressure from throttling", () => {
  const start = snapshot();
  assert.equal(start.pressure, 3075);
  assert.equal(start.limit, "150000 100000");
  assert.deepEqual(
    cpuDelta(start, {
      ...start,
      time: start.time + 54.2,
      usage: 102100,
      pressure: 4605,
      periods: 11,
      throttledPeriods: 3,
      throttled: 2100,
    }),
    {
      wallMs: 54,
      usageMs: 98.1,
      pressureMs: 1.53,
      periods: 1,
      throttledPeriods: 1,
      throttledMs: 0.6,
    },
  );
});
it("rejects missing counters, resets and quota changes", () => {
  const start = snapshot();
  assert.throws(
    () => snapshot({ ...sample, "cpu.stat": "usage_usec 0" }),
    /CPU counter/,
  );
  assert.throws(() => cpuDelta(start, { ...start, periods: 1 }), /reset/);
  assert.throws(
    () => cpuDelta(start, { ...start, limit: "max 100000" }),
    /quota/,
  );
});
it("only requires cgroup files on explicitly profiled navigation runs", () => {
  assert.equal(startCpuCapture(undefined), undefined);
  assert.equal(parseArgs(["node", "probe", "--cpu"]).cpu, true);
  assert.throws(
    () => parseArgs(["node", "probe", "--cpu", "--save-fixture"]),
    /navigation journey/,
  );
});

it("measures per-step browser and host memory stalls separately", () => {
  const counters = (group, host) =>
    cpuSnapshot((path) => {
      if (path === "/proc/pressure/memory")
        return (
          "some avg10=0.00 total=21000\nfull avg10=0.00 total=" + host + "\n"
        );
      if (path.endsWith("/memory.pressure"))
        return "some avg10=0.00 total=" + group + "\nfull avg10=0.00 total=3\n";
      return sample[path.split("/").at(-1)];
    });
  const a = counters(1000, 2000),
    b = counters(1500, 12000);
  assert.equal(cpuDelta(a, b).memoryPressureMs, 0.5);
  assert.equal(cpuDelta(a, b).hostFullMemoryPressureMs, 10);
  assert.throws(() => cpuDelta(a, counters(900, 2000)), /reset/);
  assert.equal(cpuDelta(a, snapshot()).memoryPressureMs, undefined);
});

it("allows missing PSI files but never invents zero stalls", () => {
  const read = (path) => {
    if (path.includes("memory"))
      throw Object.assign(new Error(), { code: "ENOENT" });
    return sample[path.split("/").at(-1)];
  };
  const measured = cpuDelta(cpuSnapshot(read), cpuSnapshot(read));
  assert.equal(measured.memoryPressureMs, undefined);
  assert.equal(measured.hostFullMemoryPressureMs, undefined);
});

it("distinguishes disabled swap and unlimited memory from missing limits", () => {
  assert.deepEqual(
    memoryLimits((path) => (path.includes("swap") ? "0\n" : "max\n")),
    { memoryLimit: "max", swapLimit: "0" },
  );
  assert.throws(() => memoryLimits(() => "-1"), /memory limit/);
});
