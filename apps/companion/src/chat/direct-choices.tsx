import { useState } from "react";
import { ActionIcon } from "../action-icon";
import type { DirectSession } from "./direct-session";
import {
  engineName,
  kindLabel,
  watching,
  type Option,
  type Catalog,
  type Review,
} from "./direct-state";
import type { DirectText } from "./direct-messages";
import { IconButton, Sheet, type Translator } from "./ui";

type Base = { d: DirectText; view: DirectSession };
type WithChat = Base & { t: Translator };
export type Picker = "agents" | "models" | "skills";

export function Setup({ view, d }: Base) {
  const { engine, available, folder, picking, trusted } = view;
  const missing = available && !available[engine];
  return (
    <div className="direct-setup">
      <h2>{d("intro")}</h2>
      <p className="direct-note">{d("introText")}</p>
      <div className="direct-engines" role="group" aria-label={d("engines")}>
        {(["codex", "opencode"] as const).map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={name === engine}
            data-engine={name}
            onClick={() => view.changeEngine(name)}
          >
            <ActionIcon kind={name === "codex" ? "terminal" : "agent"} />
            <span>
              <strong>{engineName(name)}</strong>
              <small>
                {available ? d(available[name] ? "available" : "absent") : "…"}
              </small>
            </span>
            {engine === name && <ActionIcon kind="check" />}
          </button>
        ))}
      </div>
      {missing || (!available && view.error) ? (
        <div className="direct-missing">
          <p role="alert">{d(missing ? "missing" : "unavailable")}</p>
          <button className="chat-quiet" type="button" onClick={view.refresh}>
            {d("refresh")}
          </button>
        </div>
      ) : (
        <>
          <div className="direct-location">
            <h3>{d("project")}</h3>
            {folder && (
              <div className="direct-path">
                <ActionIcon kind="folder" />
                <span dir="auto">
                  {folder.temporary ? d("temporary") : folder.path}
                </span>
              </div>
            )}
            {folder?.temporary && (
              <p className="direct-note">{d("scratchNote")}</p>
            )}
            <div className="direct-folder-actions">
              <button
                type="button"
                className="chat-quiet"
                disabled={picking}
                onClick={() => void view.pick(false)}
              >
                {!folder && <ActionIcon kind="folder" />}
                {d(folder ? "change" : "choose")}
              </button>
              {!folder?.temporary && (
                <button
                  className="direct-link"
                  disabled={picking}
                  type="button"
                  onClick={() => void view.pick(true)}
                >
                  {d("scratch")}
                </button>
              )}
            </div>
          </div>
          <p className="direct-safety">
            <ActionIcon kind="lock" />
            {d(engine === "codex" ? "codexNote" : "opencodeNote")}
          </p>
          <label className="direct-trust">
            <input
              type="checkbox"
              disabled={!folder || picking}
              checked={trusted}
              onChange={(e) => view.setTrusted(e.currentTarget.checked)}
            />
            <span>{d("trust")}</span>
          </label>
          {view.error && (
            <p role="alert" className="chat-error">
              {d(view.error)}
            </p>
          )}
          <button
            type="button"
            className="chat-primary direct-connect"
            onClick={view.connect}
            disabled={!folder || !trusted || picking || !available?.[engine]}
          >
            {d("connect")} {engineName(engine)} <ActionIcon kind="chevron" />
          </button>
        </>
      )}
    </div>
  );
}

export const modelLabel = (c: Catalog, id: string) =>
  c.models.find((item) => item.id === id)?.label ?? id;
export const agentLabel = (c: Catalog, id: string) =>
  c.agents.find((item) => item.id === id)?.label ?? id;
const heading = (d: DirectText, view: DirectSession, kind: Picker) => {
  if (kind === "skills")
    return d(view.engine === "opencode" ? "commands" : "skills");
  if (kind === "models") return d("model");
  return d(
    view.session.catalog?.agents.some((item) => item.id.startsWith("role:"))
      ? "agentCodex"
      : "agent",
  );
};

export function Choices({
  view,
  d,
  open,
}: { open: (kind: Picker) => void } & Base) {
  const { catalog: c, selected: s } = view.session;
  if (!c) return null;
  const disabled = view.session.phase !== "ready" || !!view.waiting;
  const skillCount = s.skills.length;
  return (
    <div className="direct-controls">
      {(["agents", "models", "skills"] as const).map((kind) => {
        const label = heading(d, view, kind);
        const value =
          kind === "agents"
            ? agentLabel(c, s.agent)
            : kind === "models"
              ? modelLabel(c, s.model)
              : d("skills") +
                " · " +
                (skillCount
                  ? skillCount + "/" + c.skills.length
                  : c.skills.length);
        const full = kind === "models" ? s.model : value;
        return (
          <button
            key={kind}
            type="button"
            data-pick={kind}
            aria-label={label + " · " + full}
            title={label + " · " + full}
            aria-haspopup="dialog"
            disabled={disabled || !c[kind].length}
            onClick={() => open(kind)}
          >
            <ActionIcon
              kind={
                kind === "agents"
                  ? "agent"
                  : kind === "models"
                    ? "tune"
                    : "book"
              }
            />
            <span>{value || d("select")}</span>
            <ActionIcon kind="caret" />
          </button>
        );
      })}
    </div>
  );
}

function ChoiceRow({
  item,
  kind,
  pressed,
  disabled,
  d,
  select,
}: {
  item: Option;
  kind: Picker;
  pressed: boolean;
  disabled: boolean;
  d: DirectText;
  select: () => void;
}) {
  const role = kind === "agents" && item.id.startsWith("role:");
  const description =
    kind === "models" && item.label !== item.id
      ? item.id
      : kind === "agents" && item.id === "codex"
        ? d("main")
        : role
          ? item.description.replace(/^Request delegation: /, "")
          : item.description;
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={select}
    >
      <span>
        <strong>
          {role ? d("delegate") + " · " : ""}
          {item.label}
        </strong>
        {description && <small dir="auto">{description}</small>}
      </span>
      {pressed && <ActionIcon kind="check" />}
    </button>
  );
}

export function PickerSheet({
  view,
  t,
  d,
  kind,
  close,
}: WithChat & { kind: Picker; close: () => void }) {
  const [query, search] = useState("");
  const c = view.session.catalog!;
  const s = view.session.selected;
  const skills = kind === "skills";
  const commands = skills && view.engine === "opencode";
  const normalized = query.trim().toLowerCase();
  const list = c[kind].filter(
    (item) =>
      !normalized ||
      [item.label, item.id, item.description].some((str) =>
        str.toLowerCase().includes(normalized),
      ),
  );
  const [selected, setSelected] = useState(s.skills);
  const [limit, more] = useState(80);
  const title = heading(d, view, kind);
  return (
    <Sheet title={title} t={t} close={close} className="direct-picker">
      {skills && (
        <p className="direct-note">
          {d(commands ? "nativeCommands" : "skillInfo")}
        </p>
      )}
      {kind === "agents" &&
        c.agents.some((item) => item.id.startsWith("role:")) && (
          <p className="direct-note">{d("delegation")}</p>
        )}
      <div className="chat-search">
        <ActionIcon kind="search" />
        <input
          type="search"
          value={query}
          data-focus
          aria-label={d("search")}
          placeholder={d("search")}
          onChange={(e) => {
            search(e.target.value);
            more(80);
          }}
        />
      </div>
      <div
        className="direct-choices"
        key={normalized}
        onScroll={(e) => {
          const node = e.currentTarget;
          if (
            node.scrollHeight - node.scrollTop - node.clientHeight < 80 &&
            limit < list.length
          )
            more((old) => old + 80);
        }}
      >
        {list.slice(0, limit).map((item) => {
          const pressed = skills
            ? selected.includes(item.id)
            : kind === "agents"
              ? s.agent === item.id
              : s.model === item.id;
          return (
            <ChoiceRow
              key={item.id}
              item={item}
              kind={kind}
              d={d}
              pressed={pressed}
              disabled={
                skills && !commands && !pressed && selected.length >= 16
              }
              select={() => {
                if (skills)
                  setSelected((old) =>
                    pressed
                      ? old.filter((id) => id !== item.id)
                      : commands
                        ? [item.id]
                        : [...old, item.id],
                  );
                else {
                  view.select(
                    kind === "agents" ? { agent: item.id } : { model: item.id },
                  );
                  close();
                }
              }}
            />
          );
        })}
        {!list.length && <p className="direct-note">{d("none")}</p>}
      </div>
      {skills && (
        <footer className="chat-actions">
          <button
            type="button"
            className="chat-quiet"
            disabled={!selected.length}
            onClick={() => setSelected([])}
          >
            {d("clear")}
          </button>
          <button
            type="button"
            className="chat-primary"
            onClick={() => {
              view.select({ skills: selected });
              close();
            }}
          >
            {d("apply")}
            {selected.length ? " · " + selected.length : ""}
          </button>
        </footer>
      )}
    </Sheet>
  );
}

export function RequestSheet({
  view,
  d,
  t,
  request,
  close,
}: WithChat & { request: Review; close: () => void }) {
  const action = async (allow: boolean) => {
    await view.decide(request.key, allow);
    close();
  };
  return (
    <Sheet
      title={d(request.delegated ? "childReview" : "permissionTitle")}
      t={t}
      close={close}
      busy={!!view.answering}
      className="direct-permission"
    >
      <p className="direct-review-title">
        <ActionIcon kind="lock" />
        {engineName(view.engine)} · {d(kindLabel(request.kind))}
      </p>
      <p className="direct-note">{d("permissionIntro")}</p>
      <pre dir="ltr" tabIndex={0} data-focus>
        {request.detail}
      </pre>
      <div className="chat-actions">
        <button
          type="button"
          className="chat-quiet"
          disabled={!!view.answering}
          onClick={() => void action(false)}
        >
          {d("deny")}
        </button>
        <button
          type="button"
          className="chat-primary"
          disabled={!!view.answering}
          onClick={() => void action(true)}
        >
          {d("once")}
        </button>
      </div>
    </Sheet>
  );
}

export function TitleBar({
  view,
  d,
  back,
  onActivity,
}: { back: () => void; onActivity: () => void } & Base) {
  const { phase } = view.session;
  const active = phase === "ready" || phase === "running";
  const steps = view.session.turns.at(-1)?.steps;
  const latest = steps?.at(-1);
  const step =
    latest?.status === "running"
      ? latest
      : steps?.find((item) => item.status === "running");
  const label = view.waiting
    ? d("waiting")
    : step
      ? d(kindLabel(step.kind)) + " · " + d("running")
      : d("activity");
  return (
    <header className="direct-bar">
      <IconButton icon="back" label={d("return")} onClick={back} />
      <div className="direct-bar-title">
        <strong>
          {phase === "setup" ? d("title") : engineName(view.engine)}
        </strong>
        {phase !== "setup" && view.folder && (
          <span title={view.folder.path}>
            {view.folder.temporary
              ? d("temporary")
              : view.folder.path.split("/").at(-1)}
          </span>
        )}
      </div>
      {(phase === "running" && latest) || view.waiting ? (
        <button
          type="button"
          title={label}
          aria-label={label}
          className={"direct-status" + (view.waiting ? " needs-review" : "")}
          onClick={onActivity}
        >
          <ActionIcon kind={view.waiting ? "lock" : "activity"} />
          <span>{label}</span>
        </button>
      ) : (
        active && (
          <span className="direct-status">
            <i />
            {d(
              watching(view.session)
                ? "watching"
                : view.busy
                  ? "working"
                  : "ready",
            )}
          </span>
        )
      )}
      {phase === "ready" && (
        <button type="button" className="direct-link" onClick={view.disconnect}>
          {d("close")}
        </button>
      )}
    </header>
  );
}
