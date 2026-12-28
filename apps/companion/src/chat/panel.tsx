import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { ActionIcon } from "../action-icon";
import { isTauri } from "../client";
import { type Locale, type MessageKey } from "../i18n";
import type { RunnerModels } from "../runner-models";
import {
  brand,
  go,
  modelName,
  serviceName,
  unpack,
  type ChatModel,
} from "./catalog";
import { useConnections } from "./connections";
import { AgentBuilder } from "./agent-builder";
import { AgentControls } from "./agent-controls";
import {
  availableAgents,
  emptyAgentLibrary,
  type AgentLibrary,
} from "./agent-library";
import { prepareAgent, reconcileSelection } from "./agent-run";
import { planDelivery, type Plan } from "./delivery";
import { Models } from "./model-picker";
import { PlanNotice, PlanShortcut, PlanWelcome } from "./plan-provider";
import { DeliveryReview, Providers } from "./providers";
import { Composer, FileView, type Draft } from "./composer";
import {
  addPrompt,
  defaults,
  deleteBranch,
  forkThread,
  maxInput,
  maxThreads,
  messageIndex,
  newThread,
  withModel,
  type Attachment,
  type Configuration,
  type Message,
  type Thread,
} from "./conversation";
import { useGenerations } from "./generations";
import { useChatHistory, type ChatHistory } from "./history";
import { Messages } from "./messages-view";
import { MessageOptions } from "./message-options";
import { Settings } from "./settings";
import { Templates } from "./templates";
import {
  historyLabel,
  LibrarySheet,
  Sidebar,
  type LibraryDialog,
} from "./sidebar";
import { IconButton, Sheet, translator } from "./ui";

import { directText } from "./direct-messages";
import "./chat.css";
import "./providers.css";

const DirectAgents = lazy(() => import("./direct-panel"));
type Indicator = "idle" | "busy" | "waiting";
type DirectEntry = { openDirect: () => void; directIndicator: Indicator };
type ChatProps = {
  locale: Locale;
  models: RunnerModels;
  hidden: boolean;
  onWorking: (value: boolean) => void;
};
type Overlay =
  | LibraryDialog
  | { view: "templates" }
  | { view: "agents"; tab: "agents" | "skills" }
  | { view: "message"; message: Message }
  | { view: "settings" }
  | { view: "models"; filter?: string }
  | { view: "providers"; initial?: "chatgpt" }
  | { view: "delivery"; plan: Plan; approve: () => void }
  | { view: "file"; file: Attachment };

const blankDraft: Draft = { text: "", attachments: [] };

export default function ChatPanel(props: ChatProps) {
  const history = useChatHistory();
  const [direct, setDirect] = useState<"unopened" | "hidden" | "open">(
    "unopened",
  );
  const [indicator, setIndicator] = useState<Indicator>("idle");
  const [chatBusy, setChatBusy] = useState(false);
  const { onWorking } = props;
  useEffect(() => {
    onWorking(chatBusy || indicator !== "idle");
  }, [chatBusy, indicator, onWorking]);
  const t = translator(props.locale);
  if (history.phase === "loading")
    return (
      <div className="chat-loading" hidden={props.hidden} role="status">
        {t("chatHistoryLoading")}
      </div>
    );
  return (
    <>
      <Workspace
        {...props}
        history={history}
        hidden={props.hidden || direct === "open"}
        onWorking={setChatBusy}
        openDirect={() => setDirect("open")}
        directIndicator={indicator}
      />
      {direct !== "unopened" && (
        <Suspense
          fallback={
            !props.hidden && direct === "open" ? (
              <div role="status" className="chat-loading">
                {directText(props.locale)("connecting")}
              </div>
            ) : null
          }
        >
          <DirectAgents
            locale={props.locale}
            hidden={props.hidden || direct !== "open"}
            back={() => setDirect("hidden")}
            onIndicator={setIndicator}
          />
        </Suspense>
      )}
    </>
  );
}

function Workspace({
  locale,
  models,
  hidden,
  onWorking,
  history,
  openDirect,
  directIndicator,
}: ChatProps & DirectEntry & { history: ChatHistory }) {
  const live = directText(locale);
  const hasDirect = isTauri() && navigator.platform.startsWith("Mac");
  const { library, setLibrary } = history;
  const t = useMemo(() => translator(locale), [locale]);
  const custom = useMemo(
    () => library.agentLibrary ?? emptyAgentLibrary(),
    [library.agentLibrary],
  );
  const agents = useMemo(
    () => availableAgents(custom, locale),
    [custom, locale],
  );
  const preferred = library.presets.find(
    (p) => p.id === library.defaultPreset,
  )?.settings;
  const initialSettings = () => preferred ?? defaults(models);
  const [blank, setBlank] = useState(() => newThread(initialSettings()));
  const [followRunner, setFollowRunner] = useState(!preferred);
  const [selected, setSelected] = useState<string>();
  const thread = library.threads.find((item) => item.id === selected) ?? blank;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [previousDrafts, setPreviousDrafts] = useState<Record<string, Draft>>(
    {},
  );
  const draft = drafts[thread.id] ?? blankDraft;
  const [dialog, open] = useState<Overlay>();
  const [notice, setNotice] = useState<MessageKey>();
  const [comparisons, setComparisons] = useState<
    Record<string, string | undefined>
  >({});
  const compare = (id: string, prompt?: string) =>
    setComparisons((prev) => ({ ...prev, [id]: prompt }));
  const connections = useConnections(hidden);
  const { activities, generate, stop } = useGenerations(
    setLibrary,
    onWorking,
    compare,
    connections.report,
  );
  const active = activities[thread.id];
  const editor = useRef<HTMLTextAreaElement>(null);
  const { dir } = connections;
  const chosen = dir.choices.get(thread.settings.model);
  const target = unpack(thread.settings.model).provider;
  const service = dir.providers.find((item) => item.id === target);
  const checking =
    service?.connected &&
    !service.models.length &&
    !!connections.pending[service.kind];
  const plan = dir.providers.find((p) => p.kind === "chatgpt");
  const planSelected =
    service?.kind === "chatgpt" ||
    (draft.compare &&
      dir.choices.get(draft.compare)?.provider.kind === "chatgpt");
  const planIssue = planSelected && plan?.issue;
  const ready =
    !connections.loaded || checking
      ? undefined
      : !!chosen?.provider.connected && !planIssue;
  const manage = () => open({ view: "providers" });
  const managePlan = () => open({ view: "providers", initial: "chatgpt" });
  const firstConnection =
    !!plan &&
    !plan.locked &&
    !connections.failed &&
    !thread.messages.length &&
    target === go &&
    !dir.providers.some((p) => p.connected);
  const differentAccount = plan?.accounts?.some(
    (a) => a.id === target && a.id !== plan.id && a.connected,
  );
  const showModels = (filter?: string) => open({ view: "models", filter });
  useEffect(() => {
    if (hidden) open(undefined);
  }, [hidden]);

  useEffect(() => {
    if (followRunner)
      setBlank((value) => ({ ...value, settings: defaults(models) }));
  }, [models, followRunner]);

  const focus = () =>
    window.requestAnimationFrame(() =>
      editor.current?.focus({ preventScroll: true }),
    );
  useEffect(() => {
    if (!hidden) focus();
  }, [hidden, thread.id]);

  function change(next: Draft) {
    setNotice(undefined);
    setDrafts((all) => ({ ...all, [thread.id]: next }));
  }

  function update(next: Thread) {
    if (next.id === blank.id) {
      setBlank(next);
      setFollowRunner(false);
      return;
    }
    setLibrary((state) => ({
      ...state,
      threads: state.threads.map((item) => (item.id === next.id ? next : item)),
    }));
  }

  function close() {
    open(undefined);
  }
  function create(temporary: boolean) {
    close();
    setNotice(undefined);
    const pending = drafts[blank.id];
    if (
      selected &&
      blank.temporary === temporary &&
      (pending?.text || pending?.attachments.length)
    ) {
      setSelected(undefined);
      return;
    }
    if (library.threads.length >= maxThreads) {
      setNotice("chatTooMany");
      return;
    }
    if (pending && (pending.text || pending.attachments.length)) {
      // Preserve an unsent draft when the user asks for a separate new chat.
      const pendingThread = {
        ...blank,
        title: (
          pending.text.trim() ||
          pending.attachments[0]?.name ||
          t("chatNew")
        ).slice(0, 48),
      };
      setLibrary((state) => ({
        ...state,
        threads: [pendingThread, ...state.threads],
      }));
    }
    setSelected(undefined);
    setBlank(newThread(initialSettings(), temporary));
    setFollowRunner(!preferred);
  }

  function pick(next: Thread, query: string) {
    const search = query.trim().toLocaleLowerCase();
    if (search && !activities[next.id]) {
      const found = next.messages.find((m) =>
        m.text.toLocaleLowerCase().includes(search),
      );
      if (found)
        update({ ...next, head: messageIndex(next).latestLeaf(found.id) });
    }
    setSelected(next.id);
    setNotice(undefined);
    close();
  }

  function remove(id: string) {
    if (activities[id]) return;
    setLibrary((state) => ({
      ...state,
      threads: state.threads.filter((value) => value.id !== id),
    }));
    for (const set of [setDrafts, setPreviousDrafts])
      set((previous) => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
    compare(id);
    if (id === thread.id) {
      if (!drafts[blank.id]?.text && !drafts[blank.id]?.attachments.length) {
        setBlank(newThread(initialSettings()));
        setFollowRunner(!preferred);
      }
      setSelected(undefined);
    }
  }

  function apply(settings: Configuration, refocus = true) {
    update({ ...thread, settings });
    if (draft.compare === settings.model)
      change({ ...draft, compare: undefined });
    const prev = thread.settings;
    if (
      prev.model !== settings.model &&
      ((prev.effort && !settings.effort) ||
        (prev.temperature !== undefined &&
          settings.temperature === undefined) ||
        (prev.topP !== undefined && settings.topP === undefined) ||
        (prev.maxTokens !== undefined && settings.maxTokens === undefined) ||
        (prev.stop?.length && !settings.stop?.length))
    )
      setNotice("chatOptionsReset");
    else setNotice(undefined);
    close();
    if (refocus) focus();
  }

  function saveAgents(agentLibrary: AgentLibrary) {
    const next = availableAgents(agentLibrary, locale);
    const reconcile = <T extends { settings: Configuration }>(value: T): T => {
      const settings = reconcileSelection(value.settings, next);
      return settings === value.settings ? value : { ...value, settings };
    };
    setBlank(reconcile);
    setLibrary((prev) => ({
      ...prev,
      agentLibrary,
      threads: prev.threads.map(reconcile),
      presets: prev.presets.map(reconcile),
    }));
  }

  function applyAgent(
    agentId: string | undefined,
    skillIds: string[],
    mode?: "picker" | "assigned",
  ) {
    if (skillIds.length > 32) {
      setNotice("chatAgentInvalid");
      return;
    }
    const selected = agents.agents.find((a) => a.id === agentId);
    const model =
      mode === "assigned" || agentId !== thread.settings.agentId
        ? selected?.model
        : undefined;
    const settings = model
      ? withModel(thread.settings, model, dir.choices.get(model))
      : thread.settings;
    apply({ ...settings, agentId, skillIds }, mode !== "picker");
  }

  function dispatch(
    updated: Thread,
    prompt: string,
    comparison: ChatModel | undefined,
    done: () => void,
    editedPrompt?: string,
  ) {
    let agent;
    try {
      agent = prepareAgent(updated.settings, agents, locale);
    } catch {
      setNotice("chatAgentInvalid");
      return;
    }
    const plan = planDelivery(
      updated,
      prompt,
      comparison,
      dir,
      editedPrompt,
      agent,
    );
    if (typeof plan === "string") {
      setNotice(plan);
      return;
    }
    const request = () => {
      close();
      const error = generate(updated, prompt, plan);
      setNotice(error);
      if (!error) done();
    };
    if (plan.sharing || plan.training)
      open({ view: "delivery", plan, approve: request });
    else request();
  }

  function send(next: Draft, preserve = false) {
    if (!ready || active || !(next.text.trim() || next.attachments.length))
      return;
    const index = messageIndex(thread);
    const head = thread.head && index.byId.get(thread.head);
    const parent = next.editing
      ? next.editing.parent
      : head && head.role === "user"
        ? head.parent
        : thread.head;
    const updated = addPrompt(thread, next.text, next.attachments, parent);
    if (
      !thread.messages.length &&
      !selected &&
      library.threads.length >= maxThreads
    ) {
      setNotice("chatTooMany");
      return;
    }
    dispatch(
      updated,
      updated.head!,
      next.compare,
      () => {
        compare(thread.id);
        if (!selected) {
          setSelected(updated.id);
          setBlank(newThread(initialSettings()));
          setFollowRunner(!preferred);
          setLibrary((state) => ({
            ...state,
            threads: [updated, ...state.threads],
          }));
        } else update(updated);
        if (!preserve) {
          change(
            next.editing
              ? (previousDrafts[thread.id] ?? blankDraft)
              : blankDraft,
          );
          setPreviousDrafts((prev) => {
            const next = { ...prev };
            delete next[thread.id];
            return next;
          });
        }
        setNotice(undefined);
        focus();
      },
      next.editing?.id,
    );
  }

  const keyboard = useEffectEvent((e: KeyboardEvent) => {
    if (
      hidden ||
      e.isComposing ||
      e.repeat ||
      document.querySelector("dialog[open]")
    )
      return;
    const key = e.key.toLowerCase();
    if (e.metaKey || e.ctrlKey) {
      if (key === "k") open({ view: "history" });
      else if (key === "/") open({ view: "templates" });
      else if (key === "o" && e.shiftKey) create(false);
      else if (key === "m" && e.shiftKey) open({ view: "models" });
      else return;
      e.preventDefault();
    } else if (
      key === "escape" &&
      active &&
      !draft.editing &&
      !active.stopping
    ) {
      e.preventDefault();
      void stop(thread.id);
    }
  });
  useEffect(() => {
    const handle = (e: KeyboardEvent) => keyboard(e);
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);

  function insert(text: string) {
    const content = draft.text ? draft.text + "\n\n" + text : text;
    if (content.length > maxInput) {
      setNotice("chatTemplateTooLong");
      return;
    }
    change({ ...draft, text: content });
    close();
    focus();
  }
  const openFile = (file: Attachment) => open({ view: "file", file });
  const showModelSettings = () => open({ view: "settings" });
  const side = {
    history,
    current: thread,
    activities,
    locale,
    t,
    open,
    pick,
    create,
  };
  const options = { current: thread.settings, library, apply, t };
  const menuLabel =
    t("chatModels") + " · " + modelName(thread.settings.model, dir);

  return (
    <main className="chat-panel" hidden={hidden} aria-label={t("chatTab")}>
      <aside className="chat-sidebar" aria-label={t("chatHistory")}>
        <h2>{t("chatHistory")}</h2>
        <Sidebar {...side} />
      </aside>
      <div className="chat-main">
        <header className="chat-bar">
          <IconButton
            label={t("chatHistory")}
            icon="history"
            className="chat-history-toggle"
            onClick={() => open({ view: "history" })}
          />
          <button
            type="button"
            className="chat-model"
            aria-label={menuLabel}
            aria-haspopup="dialog"
            onClick={() => open({ view: "models" })}
          >
            <span>{modelName(thread.settings.model, dir)}</span>
            <ActionIcon kind="caret" />
          </button>
          <div className="chat-title">
            {thread.temporary ? t("chatTemporary") : thread.title}
          </div>
          {hasDirect && (
            <button
              className={"direct-launch " + directIndicator}
              type="button"
              aria-label={
                directIndicator === "waiting"
                  ? live("waiting") + " · " + live("open")
                  : live("open")
              }
              title={live("open")}
              onClick={openDirect}
            >
              <ActionIcon
                kind={directIndicator === "waiting" ? "lock" : "terminal"}
              />
              <span>
                {directIndicator === "waiting" ? live("waiting") : live("live")}
              </span>
              {directIndicator !== "idle" && <i aria-hidden="true" />}
            </button>
          )}
          <IconButton
            label={t("chatNew")}
            icon="plus"
            className="chat-new"
            onClick={() => create(false)}
          />
          <IconButton
            label={t("chatMore")}
            icon="more"
            onClick={() => open({ view: "options", id: thread.id })}
          />
        </header>
        <Messages
          key={"messages-" + thread.id}
          locale={locale}
          thread={thread}
          dir={dir}
          active={active}
          hidden={hidden}
          t={t}
          ready={!!ready}
          menu={(message) => open({ view: "message", message })}
          choose={(head) => {
            if (!active) update({ ...thread, head });
          }}
          regenerate={(prompt) => {
            if (!active && ready) {
              dispatch(thread, prompt, undefined, () => compare(thread.id));
            }
          }}
          edit={(prompt) => {
            if (!draft.editing)
              setPreviousDrafts((all) => ({ ...all, [thread.id]: draft }));
            change({
              text: prompt.text,
              attachments: prompt.attachments,
              editing: prompt,
            });
            focus();
          }}
          openFile={openFile}
          seed={insert}
          comparePrompt={comparisons[thread.id]}
          compare={(id) => compare(thread.id, id)}
          more={() =>
            send({ ...blankDraft, text: t("chatContinuePrompt") }, true)
          }
        />
        {ready === false && firstConnection && (
          <PlanShortcut t={t} open={managePlan} manage={manage} />
        )}
        {ready === false &&
          !firstConnection &&
          planIssue !== "CHAT_PLAN_LIMIT" && (
            <div className="chat-alert chat-access" role="status">
              <span>
                {t(
                  !isTauri()
                    ? "chatDesktop"
                    : connections.waiting
                      ? "chatKeyPending"
                      : differentAccount
                        ? "chatPlanOther"
                        : planIssue
                          ? (connections.errors.chatgpt ??
                            "chatPlanUnavailable")
                          : service?.connected
                            ? "chatModelMissing"
                            : "chatNoProvider",
                )}
              </span>
              {isTauri() && (
                <button
                  type="button"
                  className="chat-quiet"
                  onClick={
                    planIssue || (plan && target.startsWith("chatgpt-"))
                      ? managePlan
                      : manage
                  }
                >
                  {t("chatProviders")}
                </button>
              )}
            </div>
          )}
        {(notice || active?.cancelFailed) && (
          <div
            className={
              "chat-alert " +
              (notice === "chatOptionsReset"
                ? "chat-options-reset"
                : "chat-error")
            }
            role={notice === "chatOptionsReset" ? "status" : "alert"}
          >
            {t(notice ?? "chatStopFailed")}
            {notice && (
              <IconButton
                icon="close"
                label={t("chatClose")}
                onClick={() => setNotice(undefined)}
              />
            )}
          </div>
        )}
        {planSelected && plan && (
          <PlanNotice t={t} provider={plan} connections={connections} />
        )}
        <Composer
          key={"composer-" + thread.id}
          controls={
            <AgentControls
              locale={locale}
              library={agents}
              direct={hasDirect ? openDirect : undefined}
              activeAgent={thread.settings.agentId}
              activeSkills={thread.settings.skillIds ?? []}
              draft={draft.text}
              setDraft={(text) => change({ ...draft, text })}
              apply={applyAgent}
              open={(tab) => open({ view: "agents", tab })}
              disabled={!!active}
            />
          }
          {...{
            t,
            thread,
            draft,
            change,
            editor,
            openFile,
            showModelSettings,
            dir,
          }}
          showTemplates={() => open({ view: "templates" })}
          active={!!active}
          stopping={!!active?.stopping}
          stop={() => void stop(thread.id)}
          ready={!!ready}
          send={() => send(draft)}
          cancelEdit={() => {
            change(previousDrafts[thread.id] ?? blankDraft);
            focus();
          }}
        />
        <footer className="chat-foot">
          <button
            type="button"
            title={t("chatProviders")}
            className="chat-provider-toggle"
            aria-label={
              t("chatProviders") +
              " · " +
              (service ? serviceName(service) : brand(target))
            }
            onClick={manage}
          >
            <i aria-hidden="true" className={ready ? "is-ready" : ""} />
            <span>{service ? serviceName(service) : brand(target)}</span>
            <ActionIcon kind="caret" />
          </button>
          <button
            type="button"
            className="chat-keys"
            onClick={() => open({ view: "shortcuts" })}
          >
            Shift + Enter · {t("chatNote")}
          </button>
          <button
            type="button"
            className={"chat-save-state" + (history.issue ? " danger" : "")}
            onClick={() => open({ view: "storage" })}
          >
            <ActionIcon
              kind={
                history.issue
                  ? "warning"
                  : history.remembered && !thread.temporary
                    ? "lock"
                    : "clock"
              }
            />
            {thread.temporary && !history.issue
              ? t("chatTemporary")
              : historyLabel(history, t)}
          </button>
        </footer>
      </div>
      {!hidden && connections.welcome && (
        <PlanWelcome
          t={t}
          close={() => {
            connections.dismissWelcome();
            if (plan?.live && plan.models.length) showModels(plan.id);
            else open({ view: "providers", initial: "chatgpt" });
          }}
        />
      )}
      {dialog &&
        !connections.welcome &&
        !hidden &&
        (dialog.view === "templates" ? (
          <Templates
            t={t}
            templates={library.templates}
            close={close}
            insert={insert}
            remembered={history.remembered}
            draft={draft.text}
            save={(templates) => setLibrary((prev) => ({ ...prev, templates }))}
          />
        ) : dialog.view === "agents" ? (
          <AgentBuilder
            library={custom}
            locale={locale}
            dir={dir}
            activeAgent={thread.settings.agentId}
            activeSkills={thread.settings.skillIds ?? []}
            tab={dialog.tab}
            save={saveAgents}
            apply={applyAgent}
            close={close}
            remembered={history.remembered}
          />
        ) : dialog.view === "message" ? (
          <MessageOptions
            t={t}
            message={dialog.message}
            close={close}
            fork={() => {
              close();
              if (library.threads.length >= maxThreads) {
                setNotice("chatTooMany");
                return;
              }
              const copy = forkThread(
                thread,
                dialog.message.id,
                t("chatForkTitle"),
              );
              setLibrary((value) => ({
                ...value,
                threads: [copy, ...value.threads],
              }));
              setSelected(copy.id);
              setNotice(undefined);
            }}
            rate={(rating) => {
              update({
                ...thread,
                messages: thread.messages.map((m) =>
                  m.id === dialog.message.id && m.role === "assistant"
                    ? { ...m, rating }
                    : m,
                ),
              });
              close();
            }}
            remove={() => {
              const next = deleteBranch(thread, dialog.message);
              if (next) {
                update(next);
                compare(thread.id);
                if (
                  draft.editing &&
                  !next.messages.some((m) => m.id === draft.editing?.id)
                )
                  change(previousDrafts[thread.id] ?? blankDraft);
              } else remove(thread.id);
              close();
            }}
          />
        ) : dialog.view === "file" ? (
          <Sheet title={t("chatPreviewFile")} close={close} t={t}>
            <FileView file={dialog.file} />
          </Sheet>
        ) : dialog.view === "delivery" ? (
          <DeliveryReview
            plan={dialog.plan}
            approve={dialog.approve}
            close={close}
            t={t}
          />
        ) : dialog.view === "providers" ? (
          <Providers
            initial={dialog.initial}
            connections={connections}
            showModels={showModels}
            close={close}
            t={t}
          />
        ) : dialog.view === "models" ? (
          <Sheet
            key="picker"
            className="chat-picker"
            title={t("chatModels")}
            close={close}
            t={t}
          >
            <Models
              {...options}
              connections={connections}
              locale={locale}
              manage={manage}
              preselect={dialog.filter}
              comparing={draft.compare}
              compare={(model) => {
                change({ ...draft, compare: model });
                close();
                focus();
              }}
              configure={showModelSettings}
            />
          </Sheet>
        ) : dialog.view === "settings" ? (
          <Sheet title={t("chatSettings")} close={close} t={t}>
            <Settings
              {...options}
              models={models}
              dir={dir}
              savePresets={(presets, defaultPreset) =>
                setLibrary((previous) => ({
                  ...previous,
                  presets,
                  defaultPreset,
                }))
              }
            />
          </Sheet>
        ) : (
          <LibrarySheet
            {...side}
            key={dialog.view}
            dialog={dialog}
            close={close}
            update={update}
            remove={remove}
          />
        ))}
    </main>
  );
}
