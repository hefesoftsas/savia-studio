import { useEffect, useMemo, useRef, useState } from "react";
import { ActionIcon } from "../action-icon";
import type { Locale } from "../i18n";
import { translator, Sheet, IconButton } from "./ui";
import { Transcript } from "./direct-activity";
import {
  Choices,
  PickerSheet,
  RequestSheet,
  Setup,
  TitleBar,
  type Picker,
} from "./direct-choices";
import { directText } from "./direct-messages";
import { useDirectSession, type Indicator } from "./direct-session";
import {
  engineName,
  needsReview,
  selectionValid,
  watching,
} from "./direct-state";
import "./direct.css";

type Props = {
  locale: Locale;
  hidden: boolean;
  back: () => void;
  onIndicator: (status: Indicator) => void;
};
type Overlay = Picker | "switch" | { permission: string };

export default function DirectAgents({
  locale,
  hidden,
  back,
  onIndicator,
}: Props) {
  const d = useMemo(() => directText(locale), [locale]);
  const t = useMemo(() => translator(locale), [locale]);
  const view = useDirectSession(onIndicator);
  const { engine, waiting, session, folder, error, draft } = view;
  const { phase, selected, catalog, turns } = session;
  const [overlay, open] = useState<Overlay>();
  const [activityRequest, showActivity] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const container = useRef<HTMLElement>(null);
  const name = engineName(engine);
  const running = phase === "running";
  const canSend =
    phase === "ready" && !waiting && selectionValid(catalog, selected);
  const format = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
    [locale],
  );
  const close = () => open(undefined);
  const last = turns.at(-1);
  const insert = (text: string) => {
    view.write(text);
    input.current?.focus();
  };
  useEffect(() => {
    if (hidden) {
      close();
      return;
    }
    if (phase === "ready") input.current?.focus({ preventScroll: true });
    else if (phase === "setup")
      container.current
        ?.querySelector<HTMLElement>(".direct-engines [aria-pressed=true]")
        ?.focus({ preventScroll: true });
  }, [hidden, phase]);
  useEffect(() => {
    if (phase === "ended" || phase === "stopping") close();
  }, [phase]);
  useEffect(() => {
    if (waiting && typeof overlay === "string") close();
    if (typeof overlay === "object" && overlay.permission !== waiting?.key)
      close();
  }, [overlay, waiting?.key]);
  const send = () => {
    if (!canSend || !draft.trim() || overlay) return;
    if (needsReview(turns, selected)) open("switch");
    else view.submit();
  };
  return (
    <main
      ref={container}
      className="chat-panel direct-panel"
      aria-label={d("title")}
      hidden={hidden}
      onKeyDown={(e) => {
        if (
          e.key !== "Escape" ||
          e.nativeEvent.isComposing ||
          e.repeat ||
          overlay ||
          phase === "stopping"
        )
          return;
        e.preventDefault();
        if (view.busy) view.disconnect();
        else back();
      }}
    >
      <div className="direct-main">
        <TitleBar
          view={view}
          d={d}
          back={back}
          onActivity={() => {
            if (waiting) open({ permission: waiting.key });
            else showActivity((n) => n + 1);
          }}
        />
        {phase === "setup" ? (
          <div className="direct-setup-scroll">
            <Setup view={view} d={d} />
          </div>
        ) : phase === "connecting" || (phase === "stopping" && !catalog) ? (
          <div className="direct-connecting">
            <span className="agent-activity-icon is-working">
              <ActionIcon kind="terminal" />
            </span>
            <p role="status">
              {d(phase === "stopping" ? "stopping" : "connecting")}
            </p>
            {phase === "connecting" && (
              <button
                className="chat-quiet"
                type="button"
                onClick={view.disconnect}
              >
                <ActionIcon kind="stop" />
                {d("stop")}
              </button>
            )}
          </div>
        ) : (
          <>
            {phase !== "ended" && <Choices view={view} d={d} open={open} />}
            <Transcript
              view={view}
              d={d}
              t={t}
              format={format}
              hidden={hidden}
              insert={insert}
              activityRequest={activityRequest}
            />
            {phase !== "ended" && (
              <div className="direct-dock">
                {error && (
                  <p className="chat-error" role="alert">
                    {d(error)}
                  </p>
                )}
                {phase === "ready" && !waiting && !canSend && (
                  <p className="chat-error" role="alert">
                    {d("noCatalog")}
                  </p>
                )}
                {waiting && (
                  <div className="direct-wait" role="status">
                    <ActionIcon kind="lock" />
                    <strong>
                      {d(waiting.delegated ? "childReview" : "permissionTitle")}
                      {session.requests.length > 1
                        ? " · " + session.requests.length
                        : ""}
                    </strong>
                    <button
                      type="button"
                      className="chat-quiet"
                      onClick={() => open({ permission: waiting.key })}
                    >
                      {d("waiting")}
                    </button>
                  </div>
                )}
                {watching(session) && !waiting && (
                  <p className="direct-note direct-delegate" role="status">
                    {d("background")}
                  </p>
                )}
                {phase === "ready" &&
                  !waiting &&
                  !watching(session) &&
                  selected.agent.startsWith("role:") && (
                    <p className="direct-note direct-delegate">
                      {d("delegation")}
                    </p>
                  )}
                {phase === "ready" &&
                  !waiting &&
                  selected.skills.length > 0 && (
                    <div className="direct-selected">
                      {selected.skills.map((id) => {
                        const label =
                          catalog?.skills.find((item) => item.id === id)
                            ?.label ?? id;
                        return (
                          <button
                            key={id}
                            type="button"
                            aria-label={d("clear") + " · " + label}
                            onClick={() =>
                              view.select({
                                skills: selected.skills.filter(
                                  (item) => item !== id,
                                ),
                              })
                            }
                          >
                            <span>{label}</span>
                            <ActionIcon kind="close" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                {phase === "ready" && last?.result === "failed" && !draft && (
                  <button
                    type="button"
                    className="direct-link"
                    onClick={() => insert(last.prompt)}
                  >
                    {d("retry")}
                  </button>
                )}
                <form
                  className="direct-composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    send();
                  }}
                >
                  <textarea
                    aria-label={d("ask") + " " + name}
                    placeholder={d("ask") + " " + name + "…"}
                    ref={input}
                    value={draft}
                    rows={2}
                    maxLength={64 * 1024}
                    disabled={phase === "stopping"}
                    onChange={(e) => view.write(e.target.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.nativeEvent.isComposing &&
                        !e.shiftKey &&
                        !e.altKey
                      ) {
                        e.preventDefault();
                        if (!e.repeat) send();
                      }
                    }}
                  />
                  {running || phase === "stopping" ? (
                    <IconButton
                      className="direct-stop"
                      icon="stop"
                      label={d(phase === "stopping" ? "stopping" : "stop")}
                      disabled={phase === "stopping"}
                      onClick={view.disconnect}
                    />
                  ) : (
                    <IconButton
                      type="submit"
                      className="direct-send"
                      icon="send"
                      label={d("send")}
                      disabled={!canSend || !draft.trim()}
                    />
                  )}
                </form>
                <footer className="direct-foot">
                  <span title={folder?.path}>
                    <ActionIcon kind="folder" />
                    {folder?.temporary
                      ? d("temporary")
                      : folder?.path.split("/").at(-1)}
                  </span>
                  <span>
                    <ActionIcon kind="clock" />
                    {d(engine === "codex" ? "private" : "saved")}
                  </span>
                </footer>
              </div>
            )}
          </>
        )}
      </div>
      {!hidden &&
        overlay &&
        typeof overlay === "object" &&
        waiting?.key === overlay.permission && (
          <RequestSheet
            key={overlay.permission}
            view={view}
            d={d}
            t={t}
            request={waiting}
            close={close}
          />
        )}
      {!hidden &&
        phase === "ready" &&
        catalog &&
        typeof overlay === "string" &&
        (overlay === "switch" ? (
          <Sheet title={d("switchConfirm")} close={close} t={t}>
            <p className="direct-note">{d("switching")}</p>
            <p className="direct-switch">
              {name} · {selected.agent} · {selected.model}
            </p>
            <div className="chat-actions">
              <button type="button" className="chat-quiet" onClick={close}>
                {t("chatCancel")}
              </button>
              <button
                type="button"
                className="chat-primary"
                onClick={() => {
                  close();
                  view.submit();
                }}
              >
                {d("switchConfirm")}
              </button>
            </div>
          </Sheet>
        ) : (
          <PickerSheet view={view} d={d} t={t} kind={overlay} close={close} />
        ))}
    </main>
  );
}
