import { readFileSync } from "node:fs";

// Chromium and this Node process must run in the same cgroup v2 container.
// The counters include every process in that container, not the API server.
function counter(text, pattern) {
  const value = Number(pattern.exec(text)?.[1]);
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error("Missing or invalid cgroup CPU counter");
  return value;
}

// Some cgroup v2 hosts expose CPU counters without memory PSI.
function optionalFile(read, path) {
  try {
    return read(path, "utf8");
  } catch (error) {
    if (["ENOENT", "EACCES", "EPERM"].includes(error.code)) return;
    throw error;
  }
}

export function memoryLimits(read = readFileSync) {
  const limit = (name) => {
    const value = optionalFile(read, "/sys/fs/cgroup/" + name)?.trim();
    if (value !== undefined && !/^(max|0|[1-9]\d*)$/.test(value))
      throw new Error("Invalid cgroup memory limit");
    return value;
  };
  return {
    memoryLimit: limit("memory.max"),
    swapLimit: limit("memory.swap.max"),
  };
}

export function cpuSnapshot(read = readFileSync) {
  const file = (name) => read("/sys/fs/cgroup/" + name, "utf8");
  const limit = file("cpu.max").trim();
  if (!/^(max|[1-9]\d*) [1-9]\d*$/.test(limit))
    throw new Error("Invalid cgroup CPU limit");
  const stat = file("cpu.stat");
  const group = optionalFile(read, "/sys/fs/cgroup/memory.pressure");
  const host = optionalFile(read, "/proc/pressure/memory");
  return {
    limit,
    time: performance.now(),
    ...(group !== undefined && {
      memoryPressure: counter(group, /^some .* total=(\d+)$/m),
    }),
    ...(host !== undefined && {
      hostFullMemoryPressure: counter(host, /^full .* total=(\d+)$/m),
    }),
    usage: counter(stat, /^usage_usec (\d+)$/m),
    periods: counter(stat, /^nr_periods (\d+)$/m),
    throttledPeriods: counter(stat, /^nr_throttled (\d+)$/m),
    throttled: counter(stat, /^throttled_usec (\d+)$/m),
    pressure: counter(file("cpu.pressure"), /^some .* total=(\d+)$/m),
  };
}

export function cpuDelta(start, end) {
  if (start.limit !== end.limit)
    throw new Error("CPU quota changed during capture");
  const delta = (key) => {
    const value = end[key] - start[key];
    if (!Number.isFinite(value) || value < 0)
      throw new Error("CPU counters reset during capture");
    return value;
  };
  return {
    wallMs: Math.round(delta("time")),
    usageMs: delta("usage") / 1000,
    periods: delta("periods"),
    throttledPeriods: delta("throttledPeriods"),
    throttledMs: delta("throttled") / 1000,
    pressureMs: delta("pressure") / 1000,
    ...(start.memoryPressure !== undefined &&
      end.memoryPressure !== undefined && {
        memoryPressureMs: delta("memoryPressure") / 1000,
      }),
    ...(start.hostFullMemoryPressure !== undefined &&
      end.hostFullMemoryPressure !== undefined && {
        hostFullMemoryPressureMs: delta("hostFullMemoryPressure") / 1000,
      }),
  };
}

export function startCpuCapture(limit) {
  if (!limit) return;
  const start = cpuSnapshot();
  if (start.limit !== limit) throw new Error("Unexpected CPU quota");
  return () => cpuDelta(start, cpuSnapshot());
}
