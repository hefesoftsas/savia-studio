import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActionIcon } from "../action-icon";
import { ReplyBody } from "./markdown";
import { CopyButton, type Icon, type Translator } from "./ui";
import {
  duration,
  kindLabel,
  watching,
  type Catalog,
  type Kind,
  type Turn,
  type Step,
} from "./direct-state";
import type { DirectSession } from "./direct-session";
import type { DirectText } from "./direct-messages";
import { agentLabel, modelLabel } from "./direct-choices";

const icons: Record<Kind, Icon> = {
  command: "terminal",
  file: "file",
  tool: "tune",
  skill: "book",
  agent: "agent",
  search: "search",
  plan: "plan",
  other: "activity",
};
const names = new Set([
  "Command",
  "Run command",
  "Change files",
  "File operation",
  "Subagent activity",
  "Web search",
  "Plan",
  "Tool",
  "Skill",
  "Agent",
  "Search",
  "Approval blocked",
  "Permission request blocked",
]);
const Timestamp = memo(function Timestamp({
  at,
  format,
}: {
  at: number;
  format: Intl.DateTimeFormat;
}) {
  return <time dateTime={new Date(at).toISOString()}>{format.format(at)}</time>;
});
function Elapsed({ turn }: { turn: Turn }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (turn.finished) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [turn.finished]);
  return (
    <span className="direct-elapsed">
      {duration((turn.finished ?? now) - turn.started)}
    </span>
  );
}

const Item = memo(function Item({
  d,
  step,
  format,
}: {
  d: DirectText;
  step: Step;
  format: Intl.DateTimeFormat;
}) {
  const label = d(kindLabel(step.kind));
  const title =
    !step.title || names.has(step.title)
      ? label
      : step.title === "Subagent dispatch"
        ? d("dispatch")
        : step.title === "Subagent permission"
          ? d("childReview") + " · " + label
          : step.title === "Load skill"
            ? d("loadSkill")
            : step.title
                .replace(/^Read skill: /, "Skill · ")
                .replace(/^Tool: /, d("tool") + " · ");
  return (
    <li data-status={step.status} data-actor={step.actor}>
      <span className="direct-step-icon">
        <ActionIcon kind={icons[step.kind]} />
      </span>
      <div>
        <strong dir="auto">
          {step.actor ? d("subagent") + " " + step.actor + " · " : ""}
          {title}
        </strong>
        {step.detail && (
          <div className="direct-step-detail" dir="auto">
            {step.detail === "The operation could not be safely reviewed."
              ? d("unsafe")
              : step.kind === "agent" && step.detail === "Spawn"
                ? d("dispatch")
                : step.kind === "agent" && step.detail === "Wait"
                  ? d("waitChild")
                  : step.detail}
          </div>
        )}
        <small>{d(step.status)}</small>
      </div>
      <Timestamp at={step.at} format={format} />
    </li>
  );
});

type RowProps = {
  turn: Turn;
  catalog: Catalog;
  d: DirectText;
  t: Translator;
  format: Intl.DateTimeFormat;
  activityRequest: number;
  listening: boolean;
};
const TurnView = memo(function TurnView({
  turn,
  catalog,
  d,
  t,
  format,
  activityRequest,
  listening,
}: RowProps) {
  const [expanded, setExpanded] = useState<boolean>();
  const open = expanded ?? (!turn.result || listening);
  const trace = useRef<HTMLDivElement>(null);
  const requested = useRef(activityRequest);
  useLayoutEffect(() => {
    if (activityRequest === requested.current || turn.result) return;
    if (!open) {
      setExpanded(true);
      return;
    }
    requested.current = activityRequest;
    const list = trace.current?.querySelectorAll<HTMLElement>(
      "li[data-status=running]",
    );
    const target = list?.length
      ? list[list.length - 1]
      : trace.current?.querySelector("li:last-child");
    target?.scrollIntoView?.({ block: "nearest" });
  }, [activityRequest, open, turn.result]);
  const agent = agentLabel(catalog, turn.agent);
  const model = modelLabel(catalog, turn.model);
  const title = turn.result ? d(turn.result) : d("working");
  return (
    <article className="direct-turn">
      <div className="direct-question" dir="auto">
        {turn.prompt}
      </div>
      <header>
        <strong>
          {turn.agent.startsWith("role:")
            ? d("requested") + " · " + agent
            : agent}
        </strong>
        <span title={turn.model}>{model}</span>
        <Timestamp at={turn.started} format={format} />
      </header>
      {turn.skills.length > 0 && (
        <div className="direct-skill-line">
          <ActionIcon kind="book" />
          {turn.skills
            .map(
              (id) =>
                catalog.skills.find((item) => item.id === id)?.label ?? id,
            )
            .join(" · ")}
        </div>
      )}
      <div
        ref={trace}
        className={"direct-activity " + (turn.result ?? "active")}
      >
        <button
          type="button"
          className="direct-trace"
          disabled={!turn.steps.length}
          aria-expanded={open && !!turn.steps.length}
          aria-label={
            d(turn.result ? "actions" : "activity") +
            " · " +
            title +
            " · " +
            turn.steps.length
          }
          onClick={() => setExpanded(!open)}
        >
          <ActionIcon
            kind={
              turn.result === "ended"
                ? "check"
                : turn.result === "failed"
                  ? "warning"
                  : turn.result === "stopped"
                    ? "stop"
                    : "activity"
            }
          />
          <span>
            {title}
            {turn.steps.length ? " · " + turn.steps.length : ""}
          </span>
          <Elapsed turn={turn} />
          {!!turn.steps.length && <ActionIcon kind="caret" />}
        </button>
        {open && turn.steps.length > 0 && (
          <ol aria-label={d(turn.result ? "actions" : "activity")}>
            {turn.steps.map((item) => (
              <Item key={item.id} step={item} d={d} format={format} />
            ))}
          </ol>
        )}
      </div>
      {!!turn.text &&
        (turn.result ? (
          <ReplyBody t={t} text={turn.text} />
        ) : (
          <div dir="auto" className="direct-stream">
            {turn.text}
          </div>
        ))}
      {turn.issue && (
        <p role="alert" className="chat-error">
          {d(turn.issue)}
        </p>
      )}
      {turn.result && turn.text && (
        <CopyButton text={turn.text} title={d("copy")} t={t} />
      )}
    </article>
  );
});

export function Transcript({
  view,
  d,
  t,
  format,
  hidden,
  insert,
  activityRequest,
}: {
  view: DirectSession;
  d: DirectText;
  t: Translator;
  format: Intl.DateTimeFormat;
  hidden: boolean;
  insert: (s: string) => void;
  activityRequest: number;
}) {
  const { turns, catalog, phase } = view.session;
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [jump, setJump] = useState(false);
  const end = () => {
    const node = scroll.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
    follow.current = true;
    setJump(false);
  };
  useLayoutEffect(() => {
    if (!hidden && follow.current) end();
  }, [turns, hidden, view.waiting]);
  useLayoutEffect(() => {
    if (!hidden && turns.length) end();
  }, [turns.length]);
  const suggested = view.folder?.temporary ? "sampleEmpty" : "sample";
  return (
    <div className="direct-feed">
      <div
        className="direct-transcript"
        ref={scroll}
        tabIndex={0}
        aria-label={d("activity")}
        role="region"
        onScroll={(event) => {
          const el = event.currentTarget;
          follow.current =
            el.scrollHeight - el.clientHeight - el.scrollTop < 45;
          setJump(!follow.current);
        }}
      >
        {!turns.length && phase === "ready" && (
          <div className="direct-empty">
            <ActionIcon kind="terminal" />
            <h2>{d("start")}</h2>
            <p>{d("startNote")}</p>
            {!view.draft && (
              <button
                type="button"
                className="chat-quiet"
                onClick={() => insert(d(suggested))}
              >
                {d(suggested === "sampleEmpty" ? "exampleEmpty" : "example")}{" "}
                <ActionIcon kind="chevron" />
              </button>
            )}
          </div>
        )}
        {catalog &&
          turns.map((turn, i) => (
            <TurnView
              key={i}
              turn={turn}
              catalog={catalog}
              d={d}
              t={t}
              format={format}
              activityRequest={turn.result ? 0 : activityRequest}
              listening={watching(view.session) && i === turns.length - 1}
            />
          ))}
        {phase === "ended" && (
          <div className="direct-ended">
            {view.session.error ? (
              <p className="chat-error" role="alert">
                {d(view.session.error)}
              </p>
            ) : (
              <strong role="status">
                {d(turns.at(-1)?.result === "stopped" ? "stopped" : "closed")}
              </strong>
            )}
            {turns.length > 0 && (
              <p className="direct-note">{d("resetHint")}</p>
            )}
            <button type="button" className="chat-primary" onClick={view.reset}>
              <ActionIcon kind="plus" />
              {d("reset")}
            </button>
          </div>
        )}
      </div>
      {jump && (
        <button
          type="button"
          className="direct-jump"
          title={d("latest")}
          aria-label={d("latest")}
          onClick={end}
        >
          <ActionIcon kind="down" />
        </button>
      )}
    </div>
  );
}
