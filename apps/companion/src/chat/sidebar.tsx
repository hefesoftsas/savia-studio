import { useDeferredValue, useState } from "react";
import { ActionIcon } from "../action-icon";
import { translate, type Locale } from "../i18n";
import { isTauri, native } from "../client";
import {
  matchingThreads,
  markdownTranscript,
  type Thread,
} from "./conversation";
import type { Activity } from "./generations";
import type { ChatHistory } from "./history";
import { Confirm, IconButton, MenuAction, Sheet, type Translator } from "./ui";

export type LibraryDialog =
  | { view: "history" | "storage" | "shortcuts" }
  | { view: "options"; id: string };

type SideProps = {
  history: ChatHistory;
  current: Thread;
  t: Translator;
  locale: Locale;
  activities: Record<string, Activity>;
  open: (dialog: LibraryDialog) => void;
  pick: (thread: Thread, term: string) => void;
  create: (temporary: boolean) => void;
};

export function historyLabel(history: ChatHistory, t: Translator) {
  return t(
    history.issue
      ? "chatHistoryNotSaved"
      : history.saving
        ? "chatSaving"
        : history.remembered
          ? "chatSaved"
          : "chatSession",
  );
}

export function Sidebar({
  history,
  current,
  activities,
  t,
  locale,
  open,
  pick,
  create,
}: SideProps) {
  const [query, setQuery] = useState("");
  const term = useDeferredValue(query);
  const threads = matchingThreads(history.library.threads, term);
  const date = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
  });
  return (
    <div className="chat-history">
      <div className="chat-history-actions">
        <button
          className="chat-primary"
          type="button"
          onClick={() => create(false)}
        >
          <ActionIcon kind="plus" />
          {t("chatNew")}
        </button>
        <IconButton
          label={t("chatNewTemporary")}
          icon="clock"
          onClick={() => create(true)}
        />
      </div>
      <label className="chat-search">
        <ActionIcon kind="search" />
        <input
          type="search"
          value={query}
          aria-label={t("chatSearch")}
          placeholder={t("chatSearch")}
          onChange={(e) => setQuery(e.target.value)}
          data-focus
        />
      </label>
      <div className="chat-thread-list">
        {!threads.length && (
          <p className="chat-caption">
            {t(term ? "chatNoMatch" : "chatNoHistory")}
          </p>
        )}
        {threads.map((thread) => (
          <div
            className={thread.id === current.id ? "is-current" : ""}
            key={thread.id}
          >
            <button
              type="button"
              className="chat-thread-title"
              aria-current={thread.id === current.id ? "true" : undefined}
              onClick={() => pick(thread, term)}
              title={thread.title}
            >
              <span>
                {thread.pinned && <ActionIcon kind="pin" />}
                {thread.title}
              </span>
              <small>
                {activities[thread.id]
                  ? t("chatStreaming")
                  : !thread.messages.length
                    ? t("chatDraft")
                    : thread.temporary
                      ? t("chatTemporary")
                      : date.format(thread.updatedAt)}
              </small>
            </button>
            <IconButton
              label={t("chatMore") + " · " + thread.title}
              icon="more"
              onClick={() => open({ view: "options", id: thread.id })}
            />
          </div>
        ))}
      </div>
      <MenuAction
        icon={history.issue ? "warning" : history.remembered ? "lock" : "clock"}
        onClick={() => open({ view: "storage" })}
      >
        {historyLabel(history, t)}
      </MenuAction>
    </div>
  );
}

function Storage({
  history,
  t,
  close,
}: {
  history: ChatHistory;
  t: Translator;
  close: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const error =
    history.phase === "disabled"
      ? "chatHistoryLocked"
      : history.issue === "conflict"
        ? "chatHistoryConflict"
        : history.issue === "tooLarge"
          ? "chatHistoryFull"
          : "chatHistoryFailed";
  return (
    <>
      {history.issue && (
        <p className="chat-error" role="alert">
          {t(error)}
        </p>
      )}
      {history.phase === "disabled" ? (
        !history.issue && <p className="chat-caption">{t("chatDesktop")}</p>
      ) : confirm ? (
        <Confirm
          t={t}
          label={t("chatErase")}
          close={() => setConfirm(false)}
          danger
          busy={history.phase === "clearing"}
          onConfirm={() => {
            void history.clear().then(() => setConfirm(false));
          }}
        >
          {t("chatForgetHint")}
        </Confirm>
      ) : !history.remembered ? (
        <Confirm
          t={t}
          close={close}
          label={t("chatRemember")}
          onConfirm={() => {
            history.enable();
            close();
          }}
        >
          {t("chatRememberHint")}
        </Confirm>
      ) : (
        <>
          <p className="chat-caption">{t("chatRememberHint")}</p>
          <div className="chat-actions">
            <button
              type="button"
              className="chat-quiet danger"
              onClick={() => setConfirm(true)}
            >
              {t("chatForget")}
            </button>
            {history.issue && history.issue !== "conflict" && (
              <button
                type="button"
                className="chat-primary"
                onClick={history.retry}
                disabled={history.saving}
              >
                {t("chatRetry")}
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function LibrarySheet({
  dialog,
  close,
  update,
  remove,
  ...props
}: SideProps & {
  dialog: LibraryDialog;
  close: () => void;
  update: (thread: Thread) => void;
  remove: (id: string) => void;
}) {
  const { t, locale, history, current, create, open, activities } = props;
  const target =
    dialog.view === "options"
      ? (history.library.threads.find((v) => v.id === dialog.id) ?? current)
      : current;
  const [action, setAction] = useState<"rename" | "delete" | "export">();
  const [name, setName] = useState(target.title);
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<string>();
  const [failed, setFailed] = useState(false);
  const exportFile = async () => {
    setExporting(true);
    try {
      setResult(
        await native<string>("chat_export", {
          markdown: markdownTranscript(target, t("chatYou")),
        }),
      );
    } catch {
      setFailed(true);
    } finally {
      setExporting(false);
    }
  };
  const title =
    dialog.view === "history"
      ? "chatHistory"
      : dialog.view === "storage"
        ? "chatRemember"
        : dialog.view === "shortcuts"
          ? "chatShortcut"
          : action === "delete"
            ? "chatDelete"
            : action === "export"
              ? "chatExport"
              : action === "rename"
                ? "chatRename"
                : "chatMore";

  return (
    <Sheet
      t={t}
      close={close}
      title={t(title)}
      className={dialog.view === "history" ? "is-history" : ""}
      busy={exporting}
    >
      {dialog.view === "history" ? (
        <Sidebar {...props} />
      ) : dialog.view === "storage" ? (
        <Storage history={history} t={t} close={close} />
      ) : dialog.view === "shortcuts" ? (
        <dl className="chat-shortcuts">
          {(
            [
              ["Enter", "chatSend"],
              ["Shift + Enter", "chatNote"],
              ["⌘ / Ctrl + K", "chatSearch"],
              ["⌘ / Ctrl + Shift + O", "chatNew"],
              ["⌘ / Ctrl + Shift + M", "chatModels"],
              ["⌘ / Ctrl + /", "chatTemplates"],
              ["Esc", "chatStop"],
            ] as const
          ).map(([shortcut, label]) => (
            <div key={shortcut}>
              <dt>{t(label)}</dt>
              <dd>
                <kbd>{shortcut}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      ) : action === "rename" ? (
        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) {
              update({ ...target, title: name.trim() });
              close();
            }
          }}
        >
          <input
            aria-label={t("chatRename")}
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
          <div className="chat-actions">
            <button type="button" className="chat-quiet" onClick={close}>
              {t("chatCancel")}
            </button>
            <button
              type="submit"
              className="chat-primary"
              disabled={!name.trim()}
            >
              {t("chatSave")}
            </button>
          </div>
        </form>
      ) : action === "delete" ? (
        <Confirm
          t={t}
          close={close}
          label={t("chatDelete")}
          danger
          onConfirm={() => {
            remove(target.id);
            close();
          }}
        >
          <b>{target.title}</b>
          <p>{t("chatConfirmDelete")}</p>
        </Confirm>
      ) : action === "export" ? (
        result ? (
          <p role="status" className="chat-explanation">
            {translate(locale, "Saved in Downloads: {filename}", {
              filename: result,
            })}
          </p>
        ) : (
          <Confirm
            t={t}
            close={close}
            label={t("chatExport")}
            onConfirm={() => void exportFile()}
            busy={exporting}
          >
            {t("chatExportHelp")}
            {failed && (
              <p className="chat-error" role="alert">
                {t("chatExportFailed")}
              </p>
            )}
          </Confirm>
        )
      ) : (
        <>
          {(target.messages.length > 0 || target.title) && (
            <div className="chat-menu-group">
              <p>{target.title}</p>
              <MenuAction icon="edit" onClick={() => setAction("rename")}>
                {t("chatRename")}
              </MenuAction>
              <MenuAction
                icon="pin"
                onClick={() => {
                  update({ ...target, pinned: !target.pinned });
                  close();
                }}
              >
                {t(target.pinned ? "chatUnpin" : "chatPin")}
              </MenuAction>
              {isTauri() && target.messages.length > 0 && (
                <MenuAction
                  icon="download"
                  disabled={!!activities[target.id]}
                  onClick={() => setAction("export")}
                >
                  {t("chatExport")}
                </MenuAction>
              )}
              <MenuAction
                icon="delete"
                disabled={!!activities[target.id]}
                className="danger"
                onClick={() => setAction("delete")}
              >
                {t("chatDelete")}
              </MenuAction>
            </div>
          )}
          <MenuAction icon="clock" onClick={() => create(true)}>
            {t("chatNewTemporary")}
          </MenuAction>
          <MenuAction icon="lock" onClick={() => open({ view: "storage" })}>
            {t(history.remembered ? "chatSaved" : "chatRemember")}
          </MenuAction>
          <MenuAction icon="plan" onClick={() => open({ view: "shortcuts" })}>
            {t("chatShortcut")}
          </MenuAction>
          <p className="chat-caption">{t("chatProviderInfo")}</p>
        </>
      )}
    </Sheet>
  );
}
