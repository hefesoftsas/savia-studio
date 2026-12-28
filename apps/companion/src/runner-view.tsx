import { useEffect, useState } from "react";
import { ActionIcon } from "./action-icon";
import { HelpTooltip } from "./help-tooltip";
import { translate, type Locale, type MessageKey } from "./i18n";
import {
  agentModels,
  modelNames,
  readRunnerModels,
  transcriptionModels,
  type RunnerModels,
} from "./runner-models";
import {
  elapsedTime,
  type Activity,
  type ActivityRow,
} from "./runner-activity";

export function ModelPicker({
  locale,
  models,
  disabled,
  saving,
  saved,
  working,
  onChange,
}: {
  locale: Locale;
  models: RunnerModels;
  disabled: boolean;
  saving: boolean;
  saved: boolean;
  working: boolean;
  onChange: (value: RunnerModels) => void;
}) {
  const t = (key: MessageKey) => translate(locale, key);
  return (
    <fieldset
      className="runner-models"
      disabled={disabled}
      aria-label={t("Runner models")}
    >
      <div className="runner-section-title">
        <h3>{t("Runner models")}</h3>
        <HelpTooltip label={t("More information")}>
          {[
            t("Runner models help"),
            t(saved ? "Runner models saved" : "Runner models session"),
          ].join(" ")}
        </HelpTooltip>
        <span className="runner-provider">
          {t("Runner provider disclosure")}
        </span>
      </div>
      <div className="model-options">
        {(["agent", "transcription"] as const).map((name) => (
          <div key={name}>
            <div className="model-option-label">
              <label htmlFor={"model-" + name}>
                {t(
                  name === "agent"
                    ? "Runner agent model"
                    : "Runner audio model",
                )}
              </label>
              {name === "transcription" && (
                <HelpTooltip label={t("Runner audio help")}>
                  {t("Runner audio capability")}
                </HelpTooltip>
              )}
            </div>
            <select
              id={"model-" + name}
              value={models[name]}
              onChange={(event) =>
                onChange(
                  readRunnerModels({
                    ...models,
                    [name]: event.currentTarget.value,
                  }),
                )
              }
            >
              {(name === "agent" ? agentModels : transcriptionModels).map(
                (id) => (
                  <option key={id} value={id}>
                    {modelNames[id]}
                  </option>
                ),
              )}
            </select>
          </div>
        ))}
      </div>
      {(saving || working) && (
        <p className="runner-hint" role="status">
          {t(saving ? "Runner saving models" : "Runner models next")}
        </p>
      )}
    </fieldset>
  );
}

// The sprout borrows the two upper leaves from the Savia mark. Only the eyes
// move, and only while the device has a task in progress.
export function AgentPortrait({ working }: { working: boolean }) {
  return (
    <svg
      className={working ? "agent-portrait is-working" : "agent-portrait"}
      viewBox="0 0 58 58"
      aria-hidden="true"
    >
      <path d="M28 16V11C28 5 22 3 16 3v4c0 6 5 9 12 9Z" fill="#36ab7c" />
      <path d="M30 15v-4C30 4 36 1 43 1v4c0 7-5 10-13 10Z" fill="#118269" />
      <path
        d="M29 13v9"
        stroke="#12684e"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <rect x="2" y="28" width="54" height="14" rx="6" fill="#41ab80" />
      <rect x="6" y="17" width="46" height="36" rx="15" fill="#176647" />
      <rect x="10" y="21" width="38" height="28" rx="11" fill="#fff" />
      <g className="agent-eyes" fill="#163440">
        <rect x="19" y="29" width="4.6" height="7.5" rx="2.3" />
        <rect x="34.4" y="29" width="4.6" height="7.5" rx="2.3" />
      </g>
      <path
        d="M25 40q4 4 8 0"
        stroke="#176647"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

function Elapsed({ from }: { from: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="agent-duration" role="timer">
      {elapsedTime(now - from)}
    </span>
  );
}

function stepText(trace: Activity, index: number, locale: Locale) {
  const step = trace.steps[index];
  if (step.phase === "inference" && trace.model)
    return translate(locale, step.label) + " " + modelNames[trace.model];
  if (step.phase === "tools" && step.count === 1)
    return translate(
      locale,
      step.label === "Runner tool requests"
        ? "Runner tool request"
        : step.label,
    );
  return [translate(locale, step.label), step.count]
    .filter(Boolean)
    .join(" · ");
}

function currentAction(task: Activity): MessageKey {
  if (task.steps.at(-1)?.phase !== "inference") return task.label;
  switch (task.label) {
    case "Runner chat job":
      return "Runner composing";
    case "Runner vision job":
      return "Runner analyzing image";
    case "Runner transcription job":
      return "Runner transcribing";
    case "Runner Office job":
    case "Runner document job":
    case "Runner WhatsApp PDF job":
      return "Runner analyzing document";
    default:
      return task.label;
  }
}

export function AgentStatus({
  locale,
  current,
  connected,
  running,
  offline,
  stopping,
  lastChecked,
}: {
  locale: Locale;
  current?: Activity;
  connected: boolean;
  running: boolean;
  offline: boolean;
  stopping: boolean;
  lastChecked?: number;
}) {
  const t = (key: MessageKey) => translate(locale, key);
  const title = !connected
    ? t("Runner welcome")
    : current
      ? t(currentAction(current))
      : stopping
        ? t("Runner stopping")
        : offline
          ? t("Runner reconnecting")
          : running
            ? t("Runner waiting")
            : t("Runner ready");
  const detail = !connected
    ? t("Runner key guidance")
    : current
      ? stepText(current, current.steps.length - 1, locale)
      : stopping
        ? t("Runner no new work")
        : offline
          ? t("Runner retry notice")
          : !running
            ? t("Runner paused hint")
            : lastChecked
              ? t("Runner last check") +
                " · " +
                new Date(lastChecked).toLocaleTimeString(locale)
              : t("Runner listening");
  return (
    <header className={connected ? "agent-status" : "agent-status is-welcome"}>
      <AgentPortrait working={Boolean(current)} />
      <div className="agent-copy">
        <h2 aria-live="polite">{title}</h2>
        <p aria-live={current ? "polite" : "off"}>{detail}</p>
        {stopping && current && <p>{t("Runner finishing")}</p>}
      </div>
      {current && <Elapsed from={current.startedAt} />}
    </header>
  );
}

function RowSummary({ row, locale }: { row: ActivityRow; locale: Locale }) {
  const t = (key: MessageKey) => translate(locale, key);
  const { state, trace } = row;
  const icon =
    state === "succeeded"
      ? "check"
      : state === "running"
        ? "activity"
        : state === "queued"
          ? "clock"
          : "warning";
  const date = new Date(row.at);
  const isToday = date.toDateString() === new Date().toDateString();
  return (
    <>
      <span className="job-icon">
        <ActionIcon kind={icon} />
      </span>
      <span className="runner-job-name">
        <strong>{t(row.label)}</strong>
        <span className="job-meta">
          <time
            dateTime={date.toISOString()}
            title={date.toLocaleString(locale)}
          >
            {date.toLocaleString(
              locale,
              isToday
                ? { timeStyle: "short" }
                : {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  },
            )}
          </time>
          {trace?.model && <> · {modelNames[trace.model]}</>}
          {trace?.endedAt !== undefined && (
            <>
              {" "}
              ·{" "}
              {trace.endedAt - trace.startedAt < 1000
                ? "<1 s"
                : elapsedTime(trace.endedAt - trace.startedAt)}
            </>
          )}
        </span>
      </span>
      <span className="runner-job-state">
        {t(
          state === "unconfirmed"
            ? "Runner unconfirmed"
            : `Runner job ${state}`,
        )}
      </span>
      {trace && <ActionIcon kind="chevron" />}
    </>
  );
}

export function ActivityList({
  rows,
  locale,
  offline,
  canResume,
  onResume,
}: {
  rows: ActivityRow[];
  locale: Locale;
  offline: boolean;
  canResume: boolean;
  onResume: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const t = (key: MessageKey) => translate(locale, key);
  return (
    <section className="runner-jobs" aria-label={t("Runner activity")}>
      <div className="runner-section-title">
        <h3>{t("Runner activity")}</h3>
        <HelpTooltip label={t("More information")}>
          {t("Runner activity privacy")}
        </HelpTooltip>
      </div>
      {rows.length === 0 ? (
        <p className="runner-empty">
          {t(offline ? "Runner offline history" : "Runner activity empty")}
        </p>
      ) : (
        <ul className="job-list">
          {rows.slice(0, expanded ? 10 : 3).map((row, rowIndex) => {
            const { trace } = row;
            const summary = <RowSummary row={row} locale={locale} />;
            return (
              <li key={row.id} className={`job-item is-${row.state}`}>
                {trace ? (
                  <details open={rowIndex === 0}>
                    <summary className="job-summary">{summary}</summary>
                    <ol className="job-steps">
                      {trace.steps.map((step, index) => (
                        <li key={index}>
                          <time dateTime={new Date(step.at).toISOString()}>
                            {new Date(step.at).toLocaleTimeString(locale)}
                          </time>
                          <span>{stepText(trace, index, locale)}</span>
                        </li>
                      ))}
                    </ol>
                    {row.state === "succeeded" &&
                      trace.steps.at(-1)?.phase === "unconfirmed" && (
                        <p className="runner-hint">
                          {t("Runner confirmed later")}
                        </p>
                      )}
                    {row.state === "unconfirmed" && (
                      <p className="runner-hint">
                        {t("Runner unconfirmed hint")}
                      </p>
                    )}
                    {row.state === "failed" &&
                      trace.model === "muse-ember-1.1" &&
                      trace.label === "Runner transcription job" && (
                        <p className="runner-hint">
                          {t("Runner model audio notice")}
                        </p>
                      )}
                  </details>
                ) : (
                  <div className="job-summary">{summary}</div>
                )}
                {row.diagnostic && <small>{row.diagnostic}</small>}
                {row.resume && (
                  <button
                    className="runner-change"
                    type="button"
                    disabled={!canResume}
                    onClick={() => onResume(row.id)}
                  >
                    {t("Resume diagnostic")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > 3 && (
        <button
          type="button"
          className="text-button job-more"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? "Runner show less" : "Runner show more")}
        </button>
      )}
    </section>
  );
}
