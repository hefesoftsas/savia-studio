import { z } from "zod";
import type { DirectKey } from "./direct-messages";

export const availability = z.object({
  codex: z.boolean(),
  opencode: z.boolean(),
});
export type Engine = keyof z.infer<typeof availability>;
export const engineName = (engine: Engine) =>
  engine === "codex" ? "Codex" : "OpenCode";
export const folderSchema = z.object({
  key: z.string().min(12).max(80),
  path: z.string().min(1).max(4096),
  temporary: z.boolean(),
});
export type Folder = z.infer<typeof folderSchema>;
const id = z.string().min(1).max(1024);
const choice = z.object({
  id,
  label: z.string().max(500),
  description: z.string().max(1024),
});
export type Option = z.infer<typeof choice>;
const catalog = z.object({
  agents: z.array(choice).max(4096),
  models: z.array(choice).max(4096),
  skills: z.array(choice).max(4096),
  agent: z.string().max(1024),
  model: z.string().max(1024),
});
export type Catalog = z.infer<typeof catalog>;
const error = z.enum([
  "unavailable",
  "missing",
  "permission",
  "auth",
  "protocol",
  "selection",
  "limit",
  "turn",
  "closed",
  "stopped",
  "timeout",
  "idle",
  "busy",
  "folder",
]);
export function issue(value: unknown) {
  const result = error.safeParse(
    value instanceof Error ? value.message : value,
  );
  return result.success ? result.data : ("unavailable" as const);
}
const kind = z.enum([
  "file",
  "command",
  "tool",
  "skill",
  "agent",
  "search",
  "plan",
  "other",
]);
export type Kind = z.infer<typeof kind>;
export const kindLabel = (kind: Kind): DirectKey =>
  kind === "agent" ? "subagent" : kind === "search" ? "searchTool" : kind;
const activity = z.object({
  type: z.literal("activity"),
  id,
  actor: z.number().int().min(1).max(256).optional(),
  kind,
  title: z.string().max(512),
  detail: z.string().max(2048),
  status: z.enum([
    "running",
    "done",
    "failed",
    "blocked",
    "pending",
    "allowed",
    "denied",
  ]),
});
const review = z.object({
  type: z.literal("permission"),
  key: id,
  kind,
  delegated: z.boolean().optional(),
  detail: z
    .string()
    .min(1)
    .max(16 * 1024),
});
export type Review = z.infer<typeof review>;
export const notification = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), catalog }),
  z.object({ type: z.literal("catalog"), catalog }),
  z.object({ type: z.literal("text"), text: z.string().max(2 * 1024 * 1024) }),
  activity,
  review,
  z.object({ type: z.literal("dismiss"), key: id }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("watching") }),
  z.object({ type: z.literal("failed"), reason: error }),
  z.object({ type: z.literal("closed"), reason: error }),
]);
export type Notice = z.infer<typeof notification>;
export type Step = Omit<z.infer<typeof activity>, "status"> & {
  status: z.infer<typeof activity>["status"] | "stoppedStep" | "unconfirmed";
  at: number;
};
export type Selection = { agent: string; model: string; skills: string[] };
export type Turn = {
  prompt: string;
  model: string;
  agent: string;
  skills: string[];
  text: string;
  steps: Step[];
  started: number;
  finished?: number;
  result?: "ended" | "observed" | "failed" | "stopped";
  issue?: DirectKey;
};
export type Session = {
  phase: "setup" | "connecting" | "ready" | "running" | "stopping" | "ended";
  connection?: string;
  catalog?: Catalog;
  selected: Selection;
  turns: Turn[];
  requests: Review[];
  error?: DirectKey;
};
export const fresh = (): Session => ({
  phase: "setup",
  selected: { agent: "", model: "", skills: [] },
  turns: [],
  requests: [],
});
export function selectionValid(c: Catalog | undefined, s: Selection) {
  return (
    !!c &&
    c.models.some((m) => m.id === s.model) &&
    c.agents.some((a) => a.id === s.agent) &&
    s.skills.every((id) => c.skills.some((skill) => skill.id === id))
  );
}
type Action =
  | { type: "reset" }
  | { type: "select"; change: Partial<Selection> }
  | { type: "connect"; connection: string }
  | { type: "send"; text: string; now: number }
  | { type: "stopping" }
  | { type: "event"; connection: string; notice: Notice; now: number };
export function watching(s: Session) {
  return s.phase === "ready" && s.turns.at(-1)?.result === "observed";
}
function updateTurn(s: Session, fn: (t: Turn) => Turn): Session {
  const last = s.turns.at(-1);
  if (!last || (last.result && !watching(s))) return s;
  return { ...s, turns: [...s.turns.slice(0, -1), fn(last)] };
}
function appendStep(t: Turn, item: Step): Turn {
  const index = t.steps.findIndex((step) => step.id === item.id);
  if (index < 0) return { ...t, steps: [...t.steps.slice(-249), item] };
  const steps = [...t.steps];
  steps[index] = { ...item, at: steps[index].at };
  return { ...t, steps };
}
function finish(
  s: Session,
  now: number,
  result: Turn["result"],
  error?: DirectKey,
) {
  return updateTurn({ ...s, requests: [] }, (turn) => ({
    ...turn,
    finished: now,
    result,
    issue: error,
    steps: turn.steps.map((step): Step => {
      if (step.status !== "running" && step.status !== "pending") return step;
      return {
        ...step,
        status: result === "stopped" ? "stoppedStep" : "unconfirmed",
      };
    }),
  }));
}
export function reduce(s: Session, a: Action): Session {
  switch (a.type) {
    case "reset":
      return fresh();
    case "connect":
      return { ...fresh(), phase: "connecting", connection: a.connection };
    case "stopping":
      return { ...s, phase: "stopping", requests: [] };
    case "select":
      return s.phase === "ready" && !s.requests.length
        ? { ...s, selected: { ...s.selected, ...a.change } }
        : s;
    case "send": {
      if (
        s.phase !== "ready" ||
        s.requests.length > 0 ||
        !a.text.trim() ||
        !selectionValid(s.catalog, s.selected)
      )
        return s;
      const turn: Turn = {
        ...s.selected,
        prompt: a.text,
        text: "",
        started: a.now,
        steps: [],
      };
      return {
        ...s,
        phase: "running",
        error: undefined,
        turns: [...s.turns, turn],
      };
    }
    case "event":
      break;
  }
  const n = a.notice;
  if (
    a.connection !== s.connection ||
    s.phase === "ended" ||
    s.phase === "setup"
  )
    return s;
  if (n.type === "closed") {
    const stopped =
      s.phase === "stopping" || n.reason === "stopped" || n.reason === "closed";
    const error = stopped ? undefined : n.reason;
    const next = watching(s)
      ? s
      : finish(s, a.now, stopped ? "stopped" : "failed", error);
    return {
      ...next,
      connection: undefined,
      phase: "ended",
      requests: [],
      error: next.turns.length && !s.turns.at(-1)?.result ? undefined : error,
    };
  }
  if (s.phase === "stopping") return s;
  if (n.type === "ready" && s.phase === "connecting")
    return {
      ...s,
      phase: "ready",
      catalog: n.catalog,
      selected: { agent: n.catalog.agent, model: n.catalog.model, skills: [] },
    };
  if (n.type === "catalog" && s.catalog) return { ...s, catalog: n.catalog };
  if (s.phase !== "running" && !watching(s)) return s;
  if (
    watching(s) &&
    !(
      n.type === "text" ||
      n.type === "done" ||
      n.type === "failed" ||
      n.type === "activity" ||
      n.type === "dismiss" ||
      (n.type === "permission" && n.delegated)
    )
  )
    return s;
  switch (n.type) {
    case "permission":
      return s.requests.some((r) => r.key === n.key)
        ? s
        : { ...s, requests: [...s.requests, n] };
    case "dismiss":
      return { ...s, requests: s.requests.filter((r) => r.key !== n.key) };
    case "activity":
      return updateTurn(s, (turn) => appendStep(turn, { ...n, at: a.now }));
    case "text":
      return updateTurn(s, (turn) => ({ ...turn, text: turn.text + n.text }));
    case "watching":
      return {
        ...updateTurn(s, (turn) => ({
          ...turn,
          finished: a.now,
          result: "observed",
        })),
        phase: "ready",
        requests: s.requests.filter((request) => request.delegated),
      };
    case "done":
      return { ...finish(s, a.now, "ended"), phase: "ready" };
    case "failed":
      return { ...finish(s, a.now, "failed", n.reason), phase: "ready" };
    default:
      return s;
  }
}

export function needsReview(turns: Turn[], selected: Selection) {
  // A rejected selection never confirms a change of agent or model. Keep
  // asking before a retry can expose earlier context to another target.
  let last = turns.at(-1);
  for (let index = turns.length - 1; index >= 0; index--) {
    if (turns[index].result === "ended" || turns[index].result === "observed") {
      last = turns[index];
      break;
    }
  }
  return (
    !!last && (last.model !== selected.model || last.agent !== selected.agent)
  );
}
export function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
