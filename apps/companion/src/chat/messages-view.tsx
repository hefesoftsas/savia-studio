import { AgentActivity } from "./agent-controls";
import type { Locale } from "../i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActionIcon } from "../action-icon";
import { AgentPortrait } from "../runner-view";
import { modelLabel, modelName, unpack, type Directory } from "./catalog";
import { UsageLink } from "./plan-provider";
import {
  messageIndex,
  type Answer,
  type Attachment,
  type Message,
  type Prompt,
  type Thread,
} from "./conversation";
import type { Activity } from "./generations";
import { ReplyBody } from "./markdown";
import { CopyButton, IconButton, issueText, type Translator } from "./ui";

import { starters } from "./templates";

function Welcome({
  t,
  seed,
  temporary,
}: {
  t: Translator;
  seed: (text: string) => void;
  temporary: boolean;
}) {
  return (
    <div className="chat-welcome">
      <AgentPortrait working={false} />
      <h2>{t("chatTitle")}</h2>
      {temporary && <p>{t("chatTempHelp")}</p>}
      <div className="chat-starters">
        {starters.map((item) => (
          <button
            key={item.seed}
            type="button"
            onClick={() => seed(t(item.seed))}
          >
            <ActionIcon kind={item.icon} />
            <span>{t(item.label)}</span>
            <ActionIcon kind="external" />
          </button>
        ))}
      </div>
    </div>
  );
}

function ReplyHeading({ name, live }: { name: string; live?: boolean }) {
  return (
    <div className="chat-reply-head">
      <AgentPortrait working={!!live} />
      <strong>{name}</strong>
    </div>
  );
}

function Reply({
  locale,
  answer,
  t,
  dir,
}: {
  answer: Answer;
  locale: Locale;
  t: Translator;
  dir: Directory;
}) {
  return (
    <>
      <ReplyHeading name={modelLabel(answer.model, dir)} />
      {answer.run && (
        <AgentActivity
          locale={locale}
          run={answer.run}
          finish={answer.finish}
          active={false}
        />
      )}
      {answer.text && <ReplyBody text={answer.text} t={t} />}
      {answer.finish === "failed" && (
        <p className="chat-error" role="alert">
          {t(issueText[answer.issue ?? "unavailable"])}
        </p>
      )}
      {answer.issue === "planLimit" &&
        dir.providers.some(
          (p) =>
            p.kind === "chatgpt" &&
            (p.id !== unpack(answer.model).provider ||
              p.issue !== "CHAT_PLAN_LIMIT"),
        ) && <UsageLink t={t} />}
      {answer.finish === "cancelled" && (
        <p className="chat-caption">{t("chatInterrupted")}</p>
      )}
      {answer.finish === "length" && (
        <p className="chat-caption">{t("chatTruncated")}</p>
      )}
    </>
  );
}

function Versions({
  t,
  message,
  siblings,
  choose,
  disabled,
}: {
  t: Translator;
  message: Message;
  siblings: Message[];
  choose: (id: string) => void;
  disabled: boolean;
}) {
  if (siblings.length <= 1) return null;
  const index = siblings.findIndex((m) => m.id === message.id);
  return (
    <div className="chat-versions">
      <IconButton
        icon="back"
        label={t("chatPrevious")}
        disabled={disabled || index === 0}
        onClick={() => choose(siblings[index - 1].id)}
      />
      <span>
        {index + 1}/{siblings.length}
      </span>
      <IconButton
        icon="chevron"
        label={t("chatNext")}
        disabled={disabled || index === siblings.length - 1}
        onClick={() => choose(siblings[index + 1].id)}
      />
    </div>
  );
}

export function Messages({
  locale,
  thread,
  dir,
  active,
  t,
  hidden,
  choose,
  regenerate,
  edit,
  openFile,
  seed,
  comparePrompt,
  compare,
  more,
  ready,
  menu,
}: {
  locale: Locale;
  thread: Thread;
  dir: Directory;
  active?: Activity;
  t: Translator;
  hidden: boolean;
  menu: (message: Message) => void;
  choose: (leaf: string) => void;
  regenerate: (prompt: string) => void;
  edit: (prompt: Prompt) => void;
  openFile: (file: Attachment) => void;
  seed: (text: string) => void;
  comparePrompt?: string;
  compare: (prompt?: string) => void;
  more: () => void;
  ready: boolean;
}) {
  const [away, setAway] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const comparison = useRef<HTMLDivElement>(null);
  const index = messageIndex(thread);
  const path = index.pathTo(active?.prompt);
  const latest = path.at(-1);
  const goBottom = () => {
    follow.current = true;
    setAway(false);
    if (viewport.current)
      viewport.current.scrollTop = viewport.current.querySelector(
        ".chat-welcome",
      )
        ? 0
        : viewport.current.scrollHeight;
  };
  useLayoutEffect(() => {
    if (!hidden && follow.current) goBottom();
  }, [active, thread.head, hidden, comparePrompt]);
  useLayoutEffect(() => {
    if (active?.prompt) goBottom();
  }, [active?.prompt]);
  useLayoutEffect(() => {
    const host = viewport.current;
    const group = comparison.current;
    if (hidden || !comparePrompt || !host || !group) return;
    if (group.offsetHeight > host.clientHeight) {
      host.scrollTop +=
        group.getBoundingClientRect().top -
        host.getBoundingClientRect().top -
        5;
      follow.current = false;
    }
  }, [comparePrompt, hidden]);
  const jumpToReply = (position: number) => {
    const group = comparison.current;
    const host = viewport.current;
    const reply = group?.querySelectorAll("article")[position];
    if (group && host && reply) {
      const nav = group.querySelector(".chat-compare-nav");
      host.scrollTop +=
        reply.getBoundingClientRect().top -
        host.getBoundingClientRect().top -
        (nav?.clientHeight ?? 0) -
        8;
      reply.focus({ preventScroll: true });
    }
  };
  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !viewport.current) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) goBottom();
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [thread.id]);

  const branch = (id: string) => {
    choose(index.latestLeaf(id));
    compare(undefined);
  };
  return (
    <div className="chat-scroll-wrap">
      <div
        ref={viewport}
        className="chat-scroll"
        role="region"
        aria-label={t("chatTab")}
        tabIndex={0}
        onScroll={(event) => {
          const target = event.currentTarget;
          follow.current =
            target.scrollHeight - target.scrollTop - target.clientHeight < 48;
          setAway(!follow.current);
        }}
      >
        {!path.length && (
          <Welcome t={t} temporary={thread.temporary} seed={seed} />
        )}
        {path.map((message) => {
          const siblings = index.children.get(message.parent) ?? [];
          const versions = (
            <Versions
              t={t}
              message={message}
              siblings={siblings}
              choose={branch}
              disabled={!!active}
            />
          );
          if (message.role === "user")
            return (
              <article
                key={message.id}
                className="chat-message chat-question"
                aria-label={t("chatYou")}
              >
                {message.attachments.length > 0 && (
                  <div className="chat-files">
                    {message.attachments.map((file, i) => (
                      <button
                        type="button"
                        key={i}
                        className="chat-file"
                        title={file.name}
                        onClick={() => openFile(file)}
                      >
                        {file.kind === "image" ? (
                          <img alt="" src={file.content} />
                        ) : (
                          <ActionIcon kind="file" />
                        )}
                        <span>{file.name}</span>
                      </button>
                    ))}
                  </div>
                )}
                {message.text && (
                  <div className="chat-plain" dir="auto">
                    {message.text}
                  </div>
                )}
                <div className="chat-message-actions">
                  {versions}
                  {message.text && (
                    <CopyButton
                      t={t}
                      title={t("chatCopy")}
                      text={message.text}
                    />
                  )}
                  <IconButton
                    label={t("chatEdit")}
                    icon="edit"
                    disabled={!!active}
                    onClick={() => edit(message)}
                  />
                  <IconButton
                    label={t("chatMessageOptions")}
                    icon="more"
                    disabled={!!active}
                    onClick={() => menu(message)}
                  />
                  {latest === message && !active && (
                    <button
                      type="button"
                      className="chat-quiet"
                      onClick={() => regenerate(message.id)}
                      disabled={!ready}
                    >
                      {t("chatRetry")}
                    </button>
                  )}
                </div>
              </article>
            );
          const alternatives = siblings.filter(
            (m): m is Answer => m.role === "assistant",
          );
          const expanded =
            comparePrompt === message.parent && alternatives.length > 1;
          return (
            <div
              ref={expanded ? comparison : undefined}
              className={"chat-reply-set" + (expanded ? " is-comparing" : "")}
              key={message.id}
            >
              {expanded && (
                <div
                  className="chat-compare-nav"
                  aria-label={t("chatCompare")}
                  role="group"
                >
                  {alternatives.map((choice, i) => (
                    <button
                      type="button"
                      key={choice.id}
                      aria-current={
                        choice.id === message.id ? "true" : undefined
                      }
                      onClick={() => jumpToReply(i)}
                    >
                      {i + 1} · {modelLabel(choice.model, dir)}
                    </button>
                  ))}
                </div>
              )}
              {(expanded ? alternatives : [message]).map((answer) => (
                <article
                  key={answer.id}
                  className={
                    "chat-message chat-reply" +
                    (expanded && answer.id === message.id ? " is-selected" : "")
                  }
                  tabIndex={expanded ? -1 : undefined}
                  aria-label={modelLabel(answer.model, dir)}
                >
                  <Reply locale={locale} dir={dir} answer={answer} t={t} />
                  <div className="chat-message-actions">
                    {!expanded && versions}
                    {answer.text && (
                      <CopyButton
                        t={t}
                        text={answer.text}
                        title={t("chatCopy")}
                      />
                    )}
                    {expanded ? (
                      <button
                        type="button"
                        className="chat-quiet"
                        disabled={!!active}
                        onClick={() => branch(answer.id)}
                      >
                        {t("chatUseAnswer")}
                      </button>
                    ) : (
                      <>
                        {answer.finish === "failed" ? (
                          <button
                            type="button"
                            className="chat-quiet"
                            disabled={!!active || !ready}
                            onClick={() => regenerate(answer.parent)}
                          >
                            {t("chatRetry")}
                          </button>
                        ) : (
                          <IconButton
                            icon="regenerate"
                            label={
                              t("chatRegenerate") +
                              " " +
                              modelName(thread.settings.model, dir)
                            }
                            disabled={!!active || !ready}
                            onClick={() => regenerate(answer.parent)}
                          />
                        )}
                        {alternatives.length > 1 && (
                          <IconButton
                            icon="compare"
                            label={t("chatShowBoth")}
                            disabled={!!active}
                            onClick={() => compare(message.parent)}
                          />
                        )}
                        {answer.finish === "length" && latest === answer && (
                          <button
                            type="button"
                            className="chat-quiet"
                            disabled={!!active || !ready}
                            onClick={more}
                          >
                            {t("chatContinue")}
                          </button>
                        )}
                      </>
                    )}
                    <IconButton
                      label={t("chatMessageOptions")}
                      icon={
                        answer.rating === "up"
                          ? "thumbsUp"
                          : answer.rating === "down"
                            ? "thumbsDown"
                            : "more"
                      }
                      disabled={!!active}
                      onClick={() => menu(answer)}
                    />
                    {answer.usage && (
                      <span
                        className="chat-usage"
                        title={t("chatUsage")}
                        aria-label={
                          t("chatUsage") +
                          " " +
                          answer.usage.promptTokens +
                          ", " +
                          answer.usage.completionTokens
                        }
                      >
                        ↑ {answer.usage.promptTokens} ↓{" "}
                        {answer.usage.completionTokens}
                      </span>
                    )}
                  </div>
                </article>
              ))}
              {expanded && (
                <button
                  type="button"
                  className="chat-quiet"
                  onClick={() => compare(undefined)}
                >
                  {t("chatOnlyOne")}
                </button>
              )}
            </div>
          );
        })}
        {active && (
          <>
            {active.omitted > 0 && (
              <p className="chat-caption">{t("chatContextNote")}</p>
            )}
            <div
              className={
                "chat-reply-set" +
                (active.replies.length > 1 ? " is-comparing" : "")
              }
            >
              {active.replies.map((r) => (
                <article key={r.id} className="chat-message chat-reply">
                  {r.result ? (
                    <Reply locale={locale} dir={dir} answer={r.result} t={t} />
                  ) : (
                    <>
                      <ReplyHeading live name={modelLabel(r.model, dir)} />
                      {r.run && (
                        <AgentActivity locale={locale} run={r.run} active />
                      )}
                      {r.text ? (
                        <div className="chat-live" dir="auto">
                          {r.text.length < 16000 ? (
                            <ReplyBody text={r.text} t={t} />
                          ) : (
                            <div className="chat-plain">{r.text}</div>
                          )}
                        </div>
                      ) : (
                        <p className="chat-caption">{t("chatSending")}</p>
                      )}
                    </>
                  )}
                </article>
              ))}
            </div>
          </>
        )}
      </div>
      {away && (
        <IconButton
          icon="down"
          label={t("chatLatest")}
          className="chat-jump"
          onClick={goBottom}
        />
      )}
      <span className="chat-sr" role="status">
        {active
          ? t(
              active.replies.some((r) => r.text)
                ? "chatStreaming"
                : "chatSending",
            )
          : latest?.role === "assistant" && latest.finish === "stop"
            ? t("chatCompleted")
            : ""}
      </span>
    </div>
  );
}
