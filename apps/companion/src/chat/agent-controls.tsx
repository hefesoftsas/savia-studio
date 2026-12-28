import { useId, useLayoutEffect, useRef, useState } from "react";
import { ActionIcon } from "../action-icon";
import type { Locale } from "../i18n";
import { directText } from "./direct-messages";
import { agentControlMessages } from "./agent-control-messages";
import type { AgentLibrary } from "./agent-library";
import type { AgentTrace } from "./agent-run";
import "./agent-controls.css";

type Command = {
  kind: "agent" | "skill";
  id: string;
  name: string;
  description: string;
  command: string;
};
type Token = { start: number; end: number; query: string; value: string };

function agentSlug(name: string, id: string) {
  return (
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || id
  );
}
function commands(library: AgentLibrary): Command[] {
  return [
    ...library.agents.map((a): Command => ({
      kind: "agent",
      id: a.id,
      name: a.name,
      description: a.description,
      command: `@${agentSlug(a.name, a.id)}`,
    })),
    ...library.skills.map((s): Command => ({
      kind: "skill",
      id: s.id,
      name: s.name,
      description: s.description,
      command: `/skill:${s.name}`,
    })),
  ];
}
function tokenAt(value: string, caret: number): Token | undefined {
  const start = value.slice(0, caret).search(/\S*$/);
  const query = value.slice(start, caret);
  if (
    !/^(?:@[\p{L}\p{N}_-]*|\/(?:s|sk|ski|skil|skill(?::[a-z0-9-]*)?)?)$/iu.test(
      query,
    )
  )
    return;
  const suffix = value.slice(caret).match(/^\S*/)?.[0] ?? "";
  return { start, end: caret + suffix.length, query, value };
}
function matchesCommand(item: Command, query: string) {
  const q = query.toLowerCase();
  if (q.startsWith("@"))
    return (
      item.kind === "agent" &&
      (item.command.toLowerCase().startsWith(q) ||
        item.name.toLowerCase().includes(q.slice(1)))
    );
  return (
    item.kind === "skill" &&
    item.command.toLowerCase().startsWith(q === "/" ? "/" : q)
  );
}
function firstRawCommand(value: string, items: Command[]): Token | undefined {
  for (const match of value.matchAll(
    /(^|\s)(\/skill:[^\s]*|@[\p{L}\p{N}_-]+(?=\s|$))/giu,
  )) {
    const exact = items.filter(
      (item) => item.command.toLowerCase() === match[2].toLowerCase(),
    );
    if (exact.length !== 1) continue;
    const start = match.index + match[1].length;
    return { start, end: start + match[2].length, query: match[2], value };
  }
}
function withoutToken(token: Token) {
  const before = token.value.slice(0, token.start);
  let after = token.value.slice(token.end);
  if ((!before || /\s$/.test(before)) && /^ /.test(after))
    after = after.slice(1);
  return { text: before + after, caret: before.length };
}

export function AgentControls({
  locale,
  library,
  activeAgent,
  activeSkills,
  draft,
  setDraft,
  apply,
  open,
  direct,
  disabled,
}: {
  locale: Locale;
  library: AgentLibrary;
  activeAgent?: string;
  activeSkills: string[];
  draft: string;
  setDraft: (next: string) => void;
  apply: (
    agentId: string | undefined,
    skillIds: string[],
    mode?: "picker" | "assigned",
  ) => void;
  open: (tab: "agents" | "skills") => void;
  direct?: () => void;
  disabled: boolean;
}) {
  const t = (key: keyof typeof agentControlMessages) =>
    agentControlMessages[key][locale];
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [position, setPosition] = useState<{
    value: string;
    caret: number;
    focused: boolean;
  }>({ value: draft, caret: 0, focused: false });
  const [dismissed, setDismissed] = useState<string>();
  const [index, setIndex] = useState(0);
  const [navigated, setNavigated] = useState(false);
  const [picker, setPicker] = useState<"agents" | "skills">();
  const [search, setSearch] = useState("");
  const all = commands(library);
  const toolSummary = (id: string) => {
    const tools = library.agents.find((a) => a.id === id)?.tools;
    return tools?.map((name) => t(name)).join(" · ");
  };
  const token =
    !disabled && position.focused
      ? tokenAt(position.value, position.caret)
      : undefined;
  const tokenKey = token && `${token.start}:${token.query}`;
  const results = token
    ? all.filter((item) => matchesCommand(item, token.query)).slice(0, 8)
    : [];
  const showCommands =
    !!token && tokenKey !== dismissed && !picker && results.length > 0;
  const chosenIndex = Math.min(index, Math.max(0, results.length - 1));
  useLayoutEffect(() => {
    const textarea = root.current
      ?.closest("form")
      ?.querySelector<HTMLTextAreaElement>("textarea");
    if (textarea && document.activeElement === textarea) {
      setPosition({
        value: textarea.value,
        caret: textarea.selectionStart,
        focused: true,
      });
    }
  }, [draft]);
  useLayoutEffect(() => {
    const textarea = root.current
      ?.closest("form")
      ?.querySelector<HTMLTextAreaElement>("textarea");
    if (!textarea || !showCommands) return;
    const attributes = [
      "aria-controls",
      "aria-activedescendant",
      "aria-autocomplete",
    ] as const;
    const previous = attributes.map((key) => textarea.getAttribute(key));
    textarea.setAttribute("aria-controls", listId);
    textarea.setAttribute("aria-autocomplete", "list");
    if (results.length)
      textarea.setAttribute(
        "aria-activedescendant",
        `${listId}-${chosenIndex}`,
      );
    if (navigated)
      document
        .getElementById(listId + "-" + chosenIndex)
        ?.scrollIntoView?.({ block: "nearest" });
    return () =>
      attributes.forEach((key, i) => {
        if (previous[i] === null) textarea.removeAttribute(key);
        else textarea.setAttribute(key, previous[i]!);
      });
  }, [showCommands, listId, chosenIndex, results.length, navigated]);
  useLayoutEffect(() => {
    if (!picker) return;
    root.current
      ?.querySelector<HTMLInputElement>(".agent-quick-picker input")
      ?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setPicker(undefined);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [picker]);
  const choose = (item: Command) => {
    if (item.kind === "agent") {
      const agent = library.agents.find((a) => a.id === item.id);
      if (agent) apply(agent.id, [...agent.skills]);
    } else if (!activeSkills.includes(item.id) && activeSkills.length < 32)
      apply(activeAgent, [...activeSkills, item.id]);
  };
  const chooseCommand = (
    item: Command,
    current: Token,
    textarea: HTMLTextAreaElement,
  ) => {
    if (
      item.kind === "skill" &&
      !activeSkills.includes(item.id) &&
      activeSkills.length >= 32
    ) {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(current.end, current.end);
      setPosition({ value: textarea.value, caret: current.end, focused: true });
      return;
    }
    choose(item);
    const next = withoutToken(current);
    setDraft(next.text);
    setDismissed(undefined);
    setIndex(0);
    setNavigated(false);
    setPosition({ value: next.text, caret: next.caret, focused: true });
    window.requestAnimationFrame(() => {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(next.caret, next.caret);
    });
  };
  useLayoutEffect(() => {
    const form = root.current?.closest<HTMLFormElement>("form.chat-composer");
    const textarea = form?.querySelector<HTMLTextAreaElement>("textarea");
    if (!form || !textarea) return;
    const sync = () => {
      setPosition({
        value: textarea.value,
        caret: textarea.selectionStart,
        focused: document.activeElement === textarea,
      });
    };
    const input = () => {
      setDismissed(undefined);
      setIndex(0);
      setNavigated(false);
      sync();
    };
    const focus = () => {
      setPicker(undefined);
      sync();
    };
    const blur = () => setPosition((old) => ({ ...old, focused: false }));
    const blockRaw = (event: Event) => {
      const raw = firstRawCommand(textarea.value, all);
      if (!raw) return false;
      event.preventDefault();
      event.stopImmediatePropagation();
      const exact = all.filter(
        (item) => item.command.toLowerCase() === raw.query.toLowerCase(),
      );
      if (exact.length === 1) chooseCommand(exact[0], raw, textarea);
      else {
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(raw.end, raw.end);
        setDismissed(undefined);
        setIndex(0);
        setNavigated(false);
        setPicker(undefined);
        setPosition({ value: textarea.value, caret: raw.end, focused: true });
      }
      return true;
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || disabled) return;
      if (event.key === "Escape" && picker) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setPicker(undefined);
        root.current
          ?.querySelector<HTMLButtonElement>(`[data-picker="${picker}"]`)
          ?.focus();
        return;
      }
      if (event.target !== textarea) return;
      const current = tokenAt(textarea.value, textarea.selectionStart);
      const options = current
        ? all.filter((item) => matchesCommand(item, current.query)).slice(0, 8)
        : [];
      const visible =
        current &&
        options.length > 0 &&
        `${current.start}:${current.query}` !== dismissed &&
        !picker;
      if (visible && event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setDismissed(`${current.start}:${current.query}`);
        return;
      }
      if (
        visible &&
        (event.key === "ArrowDown" || event.key === "ArrowUp") &&
        options.length
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setNavigated(true);
        setIndex(
          (old) =>
            (Math.min(old, options.length - 1) +
              (event.key === "ArrowDown" ? 1 : options.length - 1)) %
            options.length,
        );
        return;
      }
      if (
        visible &&
        !event.shiftKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key === "Enter" || event.key === "Tab") &&
        options.length &&
        (event.key === "Tab" ||
          navigated ||
          options.some(
            (item) =>
              item.command.toLowerCase() === current.query.toLowerCase(),
          ))
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        chooseCommand(
          options[Math.min(index, options.length - 1)],
          current,
          textarea,
        );
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.altKey)
        blockRaw(event);
    };
    const submit = (event: Event) => {
      blockRaw(event);
    };
    form.addEventListener("keydown", keydown, true);
    form.addEventListener("submit", submit, true);
    textarea.addEventListener("input", input);
    textarea.addEventListener("focus", focus);
    textarea.addEventListener("blur", blur);
    textarea.addEventListener("click", sync);
    textarea.addEventListener("keyup", sync);
    textarea.addEventListener("select", sync);
    return () => {
      form.removeEventListener("keydown", keydown, true);
      form.removeEventListener("submit", submit, true);
      textarea.removeEventListener("input", input);
      textarea.removeEventListener("focus", focus);
      textarea.removeEventListener("blur", blur);
      textarea.removeEventListener("click", sync);
      textarea.removeEventListener("keyup", sync);
      textarea.removeEventListener("select", sync);
    };
  });
  const selectedAgent = library.agents.find((a) => a.id === activeAgent);
  const selectedSkills = activeSkills.flatMap((id) => {
    const skill = library.skills.find((s) => s.id === id);
    return skill ? [skill] : [];
  });
  const togglePicker = (tab: "agents" | "skills") => {
    setPicker((old) => (old === tab ? undefined : tab));
    setSearch("");
  };
  const pickerItems = all.filter(
    (item) =>
      item.kind === (picker === "agents" ? "agent" : "skill") &&
      `${item.name} ${item.description}`
        .toLocaleLowerCase(locale)
        .includes(search.trim().toLocaleLowerCase(locale)),
  );
  return (
    <div className="agent-controls" ref={root}>
      {showCommands && (
        <div
          className="agent-popover agent-command-menu"
          id={listId}
          role="listbox"
          tabIndex={0}
          aria-label={t("commands")}
        >
          <div className="agent-popover-caption">{t("commandHelp")}</div>
          {activeSkills.length >= 32 && token?.query.startsWith("/") && (
            <p className="agent-popover-caption">{t("skillLimit")}</p>
          )}
          {results.map((item, i) => (
            <button
              type="button"
              role="option"
              id={`${listId}-${i}`}
              aria-selected={i === chosenIndex}
              disabled={
                item.kind === "skill" &&
                activeSkills.length >= 32 &&
                !activeSkills.includes(item.id)
              }
              key={`${item.kind}-${item.id}`}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const textarea = root.current
                  ?.closest("form")
                  ?.querySelector<HTMLTextAreaElement>("textarea");
                if (textarea && token) chooseCommand(item, token, textarea);
              }}
            >
              <ActionIcon kind={item.kind === "agent" ? "agent" : "book"} />
              <span>
                <strong>{item.name}</strong>
                <small>{item.command}</small>
              </span>
            </button>
          ))}
          {!results.length && (
            <p className="agent-popover-caption">{t("noResults")}</p>
          )}
        </div>
      )}
      {picker && !disabled && (
        <div
          className="agent-popover agent-quick-picker"
          aria-label={t(picker)}
        >
          <div className="agent-picker-head">
            <strong>{t(picker)}</strong>
            <button
              type="button"
              onClick={() => {
                setPicker(undefined);
                open(picker);
              }}
            >
              {t(picker === "agents" ? "manageAgents" : "manageSkills")}
            </button>
          </div>
          <input
            type="search"
            aria-label={t("search")}
            placeholder={t("search")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "ArrowDown") {
                e.preventDefault();
                const first = root.current?.querySelector<HTMLButtonElement>(
                  ".agent-quick-list button:not(:disabled)",
                );
                if (
                  e.key === "Enter" &&
                  pickerItems.length === 1 &&
                  search.trim()
                ) {
                  root.current
                    ?.querySelector<HTMLButtonElement>(
                      ".agent-quick-list button:last-of-type:not(:disabled)",
                    )
                    ?.click();
                } else first?.focus();
              }
            }}
          />
          {picker === "agents" && direct && !search && (
            <button
              type="button"
              className="direct-shortcut"
              onClick={() => {
                setPicker(undefined);
                direct();
              }}
            >
              <ActionIcon kind="terminal" />
              <strong>{directText(locale)("open")}</strong>
              <ActionIcon kind="chevron" />
            </button>
          )}
          <div className="agent-quick-list">
            {picker === "skills" && activeSkills.length >= 32 && (
              <p className="agent-popover-caption">{t("skillLimit")}</p>
            )}
            {picker === "agents" && (
              <button
                type="button"
                aria-pressed={!activeAgent}
                onClick={() => {
                  apply(undefined, activeSkills);
                  setPicker(undefined);
                }}
              >
                {t("noAgent")}
              </button>
            )}
            {pickerItems.map((item) => (
              <button
                type="button"
                key={item.id}
                disabled={
                  item.kind === "skill" &&
                  activeSkills.length >= 32 &&
                  !activeSkills.includes(item.id)
                }
                aria-pressed={
                  item.kind === "agent"
                    ? activeAgent === item.id
                    : activeSkills.includes(item.id)
                }
                onClick={() => {
                  if (item.kind === "agent") {
                    choose(item);
                    setPicker(undefined);
                  } else
                    apply(
                      activeAgent,
                      activeSkills.includes(item.id)
                        ? activeSkills.filter((id) => id !== item.id)
                        : [...activeSkills, item.id],
                      "picker",
                    );
                }}
              >
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.description}</small>
                  {item.kind === "agent" && toolSummary(item.id) && (
                    <small className="agent-tool-hint">
                      {toolSummary(item.id)}
                    </small>
                  )}
                </span>
                {(item.kind === "agent"
                  ? activeAgent === item.id
                  : activeSkills.includes(item.id)) && (
                  <ActionIcon kind="check" />
                )}
              </button>
            ))}
            {!pickerItems.length && (
              <p className="agent-popover-caption">{t("noResults")}</p>
            )}
          </div>
        </div>
      )}
      <div className="agent-control-row">
        <button
          type="button"
          className="agent-control-trigger"
          data-picker="agents"
          aria-expanded={picker === "agents"}
          disabled={disabled}
          onClick={() => togglePicker("agents")}
        >
          <ActionIcon kind="agent" />
          <span>{selectedAgent?.name ?? t("agents")}</span>
          <ActionIcon kind="caret" />
        </button>
        {selectedAgent && (
          <button
            type="button"
            className="agent-remove"
            aria-label={`${t("remove")} · ${selectedAgent.name}`}
            disabled={disabled}
            onClick={() => apply(undefined, activeSkills)}
          >
            <ActionIcon kind="close" />
          </button>
        )}
        <button
          type="button"
          className="agent-control-trigger"
          data-picker="skills"
          aria-expanded={picker === "skills"}
          disabled={disabled}
          onClick={() => togglePicker("skills")}
        >
          <ActionIcon kind="book" />
          {t("skills")}
          {selectedSkills.length ? ` · ${selectedSkills.length}` : ""}
          <ActionIcon kind="caret" />
        </button>
        {selectedSkills.slice(0, 2).map((skill) => (
          <span className="agent-skill-chip" key={skill.id}>
            <span>{skill.name}</span>
            <button
              type="button"
              aria-label={`${t("remove")} · ${skill.name}`}
              disabled={disabled}
              onClick={() =>
                apply(
                  activeAgent,
                  activeSkills.filter((id) => id !== skill.id),
                )
              }
            >
              <ActionIcon kind="close" />
            </button>
          </span>
        ))}
        {selectedSkills.length > 2 && (
          <button
            type="button"
            className="agent-more"
            aria-label={t("more")}
            disabled={disabled}
            onClick={() => togglePicker("skills")}
          >
            +{selectedSkills.length - 2}
          </button>
        )}
        {(activeAgent || activeSkills.length > 0) && (
          <button
            type="button"
            className="agent-clear"
            title={t("clear")}
            aria-label={t("clear")}
            disabled={disabled}
            onClick={() => apply(undefined, [])}
          >
            <ActionIcon kind="close" />
            <span>{t("clear")}</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function AgentActivity({
  locale,
  run,
  active,
  finish,
}: {
  locale: Locale;
  run: AgentTrace;
  active: boolean;
  finish?: "stop" | "failed" | "length" | "cancelled";
}) {
  const t = (key: keyof typeof agentControlMessages) =>
    agentControlMessages[key][locale];
  const current =
    [...run.tools].reverse().find((tool) => tool.state === "working") ??
    run.tools.at(-1);
  const failed = finish === "failed";
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const number = new Intl.NumberFormat(locale);
  const summary = (tool: AgentTrace["tools"][number]) => {
    if (tool.state === "done" && /^\d+$/.test(tool.summary)) {
      const count = Number(tool.summary);
      if (tool.name === "search_text")
        return `${number.format(count)} ${t(count === 1 ? "match" : "matches")}`;
      if (tool.name === "plan")
        return `${number.format(count)} ${t(count === 1 ? "step" : "steps")}`;
    }
    return tool.summary;
  };
  return (
    <details className="agent-activity">
      <summary>
        <span className={"agent-activity-icon" + (active ? " is-working" : "")}>
          <ActionIcon kind="agent" />
        </span>
        <span>
          <strong>{run.name ?? t("activity")}</strong>
          <small>
            {active
              ? t("working")
              : failed
                ? t("error")
                : finish === "cancelled"
                  ? t("stopped")
                  : finish === "length"
                    ? t("partial")
                    : t("done")}
            {current ? ` · ${t(current.name)}` : ""}
            {run.turns > 0 && (
              <>
                {" "}
                · {number.format(run.turns)}{" "}
                {t(run.turns === 1 ? "turn" : "turns")}
              </>
            )}
          </small>
        </span>
        <ActionIcon kind="caret" />
      </summary>
      <div className="agent-activity-body">
        {run.skills.length > 0 && (
          <p>
            {t("skills")} · {run.skills.join(", ")}
          </p>
        )}
        <ol>
          {run.tools.map((tool, i) => (
            <li key={`${tool.at}-${i}`}>
              <div>
                <strong>{t(tool.name)}</strong>
                <time dateTime={new Date(tool.at).toISOString()}>
                  {time.format(tool.at)}
                </time>
                <span className={`agent-tool-state is-${tool.state}`}>
                  {t(tool.state)}
                </span>
              </div>
              {tool.summary && <p>{summary(tool)}</p>}
              {!!tool.plan?.length && (
                <div className="agent-plan-block">
                  <strong>{t("plan")}</strong>
                  <ul className="agent-plan">
                    {tool.plan.map((step, j) => {
                      const checked = /^\[x\]\s*/i.test(step);
                      const label = step.replace(/^\[[ x]\]\s*/i, "");
                      return (
                        <li key={j}>
                          <label>
                            <input
                              type="checkbox"
                              checked={checked}
                              readOnly
                              disabled
                            />
                            {label}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}
