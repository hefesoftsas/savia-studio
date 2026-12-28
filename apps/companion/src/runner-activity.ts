import type { MessageKey } from "./i18n";
import type {
  RunnerActivityEvent,
  RunnerActivityPhase,
  RunnerJob,
} from "./runner-api";
import type { RunnerModel } from "./runner-models";

const jobLabels = {
  diagnostic: "Diagnostic job",
  "savia.ai.chat": "Runner chat job",
  "savia.ai.vision": "Runner vision job",
  "savia.ai.document": "Runner document job",
  "savia.ai.whatsapp-pdf": "Runner WhatsApp PDF job",
  "savia.ai.office-document": "Runner Office job",
  "savia.ai.transcription": "Runner transcription job",
  "savia.ai.transcription-converted": "Runner transcription job",
} as const satisfies Record<string, MessageKey>;

export function jobLabel(kind: string): MessageKey {
  return Object.hasOwn(jobLabels, kind)
    ? jobLabels[kind as keyof typeof jobLabels]
    : "Runner other job";
}

export type ToolAction = Extract<MessageKey, `Runner requested ${string}`>;

export type ActivityEvent =
  | RunnerActivityEvent
  | { id: string; kind: string; phase: "inference"; model: RunnerModel }
  | {
      id: string;
      kind: string;
      phase: "tools";
      count: number;
      action?: ToolAction;
    }
  | { id: string; kind: string; phase: "modelError"; reason: MessageKey };

type Step = {
  at: number;
  phase: ActivityEvent["phase"];
  label: MessageKey;
  count?: number;
};

export type Activity = {
  id: string;
  label: MessageKey;
  model?: RunnerModel;
  startedAt: number;
  endedAt?: number;
  steps: Step[];
};

const stepLabels: Record<RunnerActivityPhase, MessageKey> = {
  processing: "Runner preparing",
  fetching: "Runner fetching",
  uploading: "Runner uploading",
  delivering: "delivering",
  retrying: "retrying",
  succeeded: "Runner delivered",
  failed: "Runner job failed",
  unconfirmed: "Runner unconfirmed",
};

// AI rows can disappear from the server before the next inventory refresh.
// Keep the last ten local runs in RAM. Only the opaque ID is needed for joining.
export function recordActivity(
  previous: readonly Activity[],
  event: ActivityEvent,
  at = Date.now(),
): Activity[] {
  const existing = previous.find((task) => task.id === event.id);
  const task: Activity =
    existing && existing.endedAt === undefined
      ? existing
      : { id: event.id, label: jobLabel(event.kind), startedAt: at, steps: [] };
  const phase = event.phase;
  const first = task.steps.length === 0;
  const label =
    phase === "inference"
      ? "Runner using model"
      : phase === "tools"
        ? (event.action ?? "Runner tool requests")
        : phase === "modelError"
          ? event.reason
          : first && phase === "processing"
            ? "Runner claimed"
            : stepLabels[phase];
  const count =
    phase === "tools"
      ? event.count
      : phase === "retrying"
        ? event.attempt
        : undefined;
  const step: Step = { at, phase, label, count };
  const done =
    phase === "succeeded" || phase === "failed" || phase === "unconfirmed";
  const next: Activity = {
    ...task,
    ...(phase === "inference" ? { model: event.model } : {}),
    ...(done ? { endedAt: at } : {}),
    steps: [...task.steps, step].slice(-32),
  };
  return [next, ...previous.filter((entry) => entry.id !== event.id)].slice(
    0,
    10,
  );
}

export type ActivityRow = {
  id: string;
  label: MessageKey;
  at: number;
  state: RunnerJob["state"] | "failed" | "unconfirmed";
  trace?: Activity;
  diagnostic?: string;
  resume?: boolean;
};

function diagnosticDetails(result: RunnerJob["result"]) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return;
  const { platform, arch, version } = result;
  if (
    typeof platform === "string" &&
    ["macos", "windows", "linux"].includes(platform) &&
    typeof arch === "string" &&
    /^[a-z0-9_]{1,20}$/.test(arch) &&
    typeof version === "string" &&
    /^[a-zA-Z0-9.+-]{1,40}$/.test(version)
  )
    return [platform, arch, version].join(" · ");
}

/** Discard raw inputs, results, progress and errors before saving React state. */
export function inventoryRows(jobs: readonly RunnerJob[]): ActivityRow[] {
  const rows: ActivityRow[] = [];
  for (const job of jobs) {
    if (
      !job ||
      typeof job.id !== "string" ||
      !Number.isFinite(Date.parse(job.createdAt)) ||
      !["queued", "running", "succeeded", "interrupted"].includes(job.state)
    )
      continue;
    rows.push({
      id: job.id,
      label: jobLabel(job.kind),
      at: Date.parse(job.createdAt),
      state: job.state,
      ...(job.kind === "diagnostic" && {
        diagnostic: diagnosticDetails(job.result),
        resume: job.state === "interrupted" && job.canResume === true,
      }),
    });
  }
  return rows;
}

/** A server row can enrich a local trace, but a stale poll cannot undo a receipt. */
export function activityRows(
  history: readonly Activity[],
  inventory: readonly ActivityRow[],
): ActivityRow[] {
  const rows = new Map(inventory.map((row) => [row.id, row]));
  for (const trace of history) {
    const remote = rows.get(trace.id);
    const phase = trace.steps.at(-1)?.phase;
    const state =
      phase === "succeeded" || phase === "failed"
        ? phase
        : phase === "unconfirmed"
          ? remote?.state === "succeeded" || remote?.state === "interrupted"
            ? remote.state
            : phase
          : "running";
    rows.set(trace.id, {
      id: trace.id,
      label: trace.label,
      at: trace.startedAt,
      state,
      trace,
      diagnostic: remote?.diagnostic,
      resume: state === "interrupted" && remote?.resume,
    });
  }
  const priority = (row: ActivityRow) =>
    row.state === "running"
      ? row.trace
        ? 3
        : 2
      : row.state === "queued"
        ? 1
        : 0;
  return [...rows.values()]
    .sort((a, b) => priority(b) - priority(a) || b.at - a.at)
    .slice(0, 10);
}

export function elapsedTime(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
