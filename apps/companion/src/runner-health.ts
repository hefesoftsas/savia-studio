export type RunnerHealthKind =
  | "connected"
  | "recovered"
  | "offline"
  | "credential_rejected"
  | "request_failed"
  | "processing"
  | "delivering"
  | "retrying";

export type RunnerHealthEvent = {
  kind: RunnerHealthKind;
  at: number;
};

const RUNNER_HEALTH_KINDS = new Set<RunnerHealthKind>([
  "connected",
  "recovered",
  "offline",
  "credential_rejected",
  "request_failed",
  "processing",
  "delivering",
  "retrying",
]);
const HISTORY_LIMIT = 8;

/** Keep a short, in-memory health history with no server or job data. */
export function appendRunnerHealthEvent(
  history: readonly RunnerHealthEvent[],
  kind: RunnerHealthKind,
  at = Date.now(),
): RunnerHealthEvent[] {
  if (history[0]?.kind === kind) return [...history];
  return [{ kind, at }, ...history].slice(0, HISTORY_LIMIT);
}

/** Export only allowlisted event kinds and numeric timestamps. */
export function serializeRunnerHealthHistory(
  events: readonly unknown[],
): string {
  const safeEvents = events.flatMap((event) => {
    if (!event || typeof event !== "object") return [];
    const candidate = event as { kind?: unknown; at?: unknown };
    if (
      typeof candidate.kind !== "string" ||
      !RUNNER_HEALTH_KINDS.has(candidate.kind as RunnerHealthKind) ||
      typeof candidate.at !== "number" ||
      !Number.isSafeInteger(candidate.at) ||
      candidate.at < 0
    )
      return [];
    return [{ kind: candidate.kind as RunnerHealthKind, at: candidate.at }];
  });
  return JSON.stringify(
    { format: "savia-runner-health-v1", events: safeEvents },
    null,
    2,
  );
}
