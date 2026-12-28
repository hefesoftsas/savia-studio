import { useEffect, useRef, useState } from "react";
import { ActionIcon } from "../action-icon";
import { native } from "../client";
import type { Connections } from "./connections";
import type { Provider } from "./catalog";
import { Confirm, IconButton, Sheet, type Translator } from "./ui";
// Approved sign-in assets from developers.openai.com/assets/siwc/sign-in-buttons/.
import blackMark from "./assets/chatgpt-logo-black.svg";
import whiteMark from "./assets/chatgpt-logo-white.svg";

export function UsageLink({
  t,
  primary = false,
}: {
  t: Translator;
  primary?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        className={primary ? "chat-primary plan-usage" : "plan-usage"}
        onClick={async () => {
          setFailed(false);
          try {
            await native("chat_plan_usage");
          } catch {
            setFailed(true);
          }
        }}
      >
        {t("chatPlanUsage")}
        <ActionIcon kind="external" />
      </button>
      {failed && (
        <span role="alert" className="chat-error">
          {t("chatPlanBrowser")}
        </span>
      )}
    </>
  );
}

export function PlanWelcome({
  t,
  close,
}: {
  t: Translator;
  close: () => void;
}) {
  return (
    <Sheet
      t={t}
      title={t("chatPlanWelcome")}
      close={close}
      className="plan-welcome"
    >
      <img width="38" height="38" alt="" src={blackMark} />
      <p className="provider-intro">{t("chatPlanWelcomeHelp")}</p>
      <UsageLink t={t} />
      <button type="button" className="chat-primary" data-focus onClick={close}>
        {t("chatPlanGotIt")}
      </button>
    </Sheet>
  );
}

export function PlanNotice({
  t,
  provider,
  connections,
}: {
  t: Translator;
  provider: Provider;
  connections: Connections;
}) {
  if (provider.issue === "CHAT_PLAN_LIMIT")
    return (
      <div className="plan-notice paused chat-access" role="status">
        <span>{t("chatPlanPaused")}</span>
        <div className="plan-limit-actions">
          <UsageLink t={t} primary />
          <button
            type="button"
            className="chat-quiet plan-resume"
            title={t("chatPlanResume")}
            disabled={connections.pending.chatgpt}
            onClick={() => void connections.refresh(provider)}
          >
            {t(
              connections.pending.chatgpt
                ? "chatRefreshing"
                : "chatPlanResumeShort",
            )}
          </button>
        </div>
      </div>
    );
  return (
    <div className="plan-notice">
      <span>
        <img src={blackMark} width="16" height="16" alt="" />
        {t("chatPlanUsing")}
      </span>
      <UsageLink t={t} />
    </div>
  );
}

export function PlanShortcut({
  t,
  open,
  manage,
}: {
  t: Translator;
  open: () => void;
  manage: () => void;
}) {
  return (
    <div
      className="chat-access plan-start"
      aria-label={t("chatPlanNoProvider")}
      role="group"
    >
      <button type="button" className="plan-start-chatgpt" onClick={open}>
        <img width="17" height="17" alt="" src={blackMark} />
        {t("chatPlanShortcut")}
      </button>
      <button type="button" className="chat-quiet" onClick={manage}>
        {t("chatProviders")}
      </button>
    </div>
  );
}

type Account = NonNullable<Provider["accounts"]>[number];
type Removal = { action: "logout" | "forget"; account: Account };

export function PlanProvider({
  p,
  connections,
  t,
  back,
  close,
  showModels,
}: {
  p: Provider;
  connections: Connections;
  t: Translator;
  back: () => void;
  close: () => void;
  showModels: (id?: string) => void;
}) {
  const [confirm, setConfirm] = useState<Removal>();
  const [attempt, setAttempt] = useState<string>();
  const [cancelFailed, setCancelFailed] = useState(false);
  const active = useRef<string | undefined>(undefined);
  const error = connections.errors.chatgpt;
  const busy = !!connections.pending.chatgpt;
  const accounts = p.accounts ?? [];
  const limited = p.issue === "CHAT_PLAN_LIMIT";
  const saved = accounts.length > 0;
  const logout = confirm?.action === "logout";
  useEffect(
    () => () => {
      if (active.current)
        void native("chat_plan_cancel", { attempt: active.current }).catch(
          () => {},
        );
    },
    [],
  );
  async function signIn(account?: string) {
    if (active.current || busy) return;
    const id = crypto.randomUUID();
    active.current = id;
    setCancelFailed(false);
    setAttempt(id);
    try {
      const linked = await connections.managePlan("login", account, id);
      if (linked?.connected && linked.id !== p.id && !linked.issue)
        void connections.refresh(linked);
    } finally {
      active.current = undefined;
      setAttempt(undefined);
    }
  }
  const loginButton = (
    <button
      type="button"
      data-oai-siwc-button=""
      className="plan-sign-in"
      disabled={busy}
      onClick={() => void signIn()}
    >
      <img src={whiteMark} alt="" width="21" height="21" />
      {t("chatPlanLogin")}
    </button>
  );
  return (
    <Sheet
      className="chat-providers"
      t={t}
      title={t("chatPlanTitle")}
      busy={!!attempt || !!(busy && confirm)}
      close={close}
    >
      <div className="provider-detail plan-detail">
        <button
          type="button"
          className="provider-back"
          disabled={busy}
          onClick={back}
        >
          <ActionIcon kind="back" />
          {t("chatProviders")}
        </button>
        {p.locked || connections.failed ? (
          <>
            <p role="alert" className="chat-error">
              {t("chatPlanStorage")}
            </p>
            <button
              className="chat-quiet"
              disabled={connections.reloading}
              onClick={() => void connections.reload()}
            >
              {t("chatRetry")}
            </button>
          </>
        ) : confirm ? (
          <Confirm
            t={t}
            busy={busy}
            danger
            label={t(logout ? "chatPlanSignOut" : "chatPlanForget")}
            close={() => setConfirm(undefined)}
            onConfirm={async () => {
              const updated = await connections.managePlan(
                confirm.action,
                confirm.account.id,
              );
              if (updated) setConfirm(undefined);
            }}
          >
            <b>{confirm.account.label}</b>
            <p>{t(logout ? "chatPlanSignOutHelp" : "chatPlanForgetHelp")}</p>
          </Confirm>
        ) : attempt ? (
          <div className="plan-pending">
            <img alt="" width="32" height="32" src={blackMark} />
            <p role="status">
              {t(p.connected && !p.live ? "chatRefreshing" : "chatPlanWaiting")}
            </p>
            <button
              type="button"
              className="chat-quiet"
              onClick={async () => {
                try {
                  await native("chat_plan_cancel", { attempt });
                } catch {
                  setCancelFailed(true);
                }
              }}
            >
              {t("chatCancel")}
            </button>
            {cancelFailed && (
              <p role="alert" className="chat-error">
                {t("chatStopFailed")}
              </p>
            )}
          </div>
        ) : (
          <>
            {p.revocationUnconfirmed && (
              <p role="alert" className="chat-error">
                {t("chatPlanRevokeWarning")}
              </p>
            )}
            {!saved && (
              <>
                <p className="provider-intro">{t("chatPlanDescription")}</p>
                <p className="chat-caption">{t("chatPlanPersonal")}</p>
                {loginButton}
                <p className="chat-caption plan-privacy">
                  <ActionIcon kind="lock" />
                  {t("chatPlanPrivacy")}
                </p>
              </>
            )}
            {p.connected && (
              <>
                <div className="provider-sync">
                  <span>
                    {busy
                      ? t("chatRefreshing")
                      : p.models.length
                        ? p.models.length +
                          " " +
                          (p.models.length === 1
                            ? t("chatModel").toLowerCase()
                            : t("chatModelsCount"))
                        : t("chatModelMissing")}
                  </span>
                  {!limited && (
                    <IconButton
                      label={t("chatRefresh")}
                      icon="regenerate"
                      disabled={busy}
                      onClick={() => void connections.refresh(p)}
                    />
                  )}
                </div>
                {!p.issue && p.models.length > 0 && (
                  <button
                    type="button"
                    className="chat-primary"
                    disabled={busy}
                    onClick={() => showModels(p.id)}
                  >
                    {t("chatViewModels")}
                  </button>
                )}
                <UsageLink t={t} primary={limited} />
                {limited && (
                  <button
                    type="button"
                    className="chat-quiet"
                    disabled={busy}
                    onClick={() => void connections.refresh(p)}
                  >
                    {t("chatPlanResume")}
                  </button>
                )}
              </>
            )}
            {saved && (
              <>
                <section
                  className="plan-accounts"
                  aria-label={t("chatPlanSaved")}
                >
                  <h3>{t("chatPlanSaved")}</h3>
                  {accounts.map((account) => (
                    <div className="plan-account" key={account.id}>
                      <div className="plan-identity">
                        <strong>{account.label}</strong>
                        {account.id === p.id && (
                          <small>
                            <ActionIcon kind="check" />
                            {t("chatPlanActive")}
                          </small>
                        )}
                      </div>
                      {account.needsConsent && (
                        <p role="status" className="chat-caption">
                          {t("chatPlanPendingConsent")}
                        </p>
                      )}
                      <div className="plan-account-actions">
                        {account.id !== p.id &&
                          (account.connected ? (
                            <button
                              type="button"
                              disabled={busy}
                              className="chat-quiet"
                              onClick={() =>
                                void connections.managePlan(
                                  "select",
                                  account.id,
                                )
                              }
                            >
                              {t("chatPlanSelect")}
                            </button>
                          ) : account.needsConsent ? (
                            <button
                              type="button"
                              className="chat-quiet plan-enable"
                              disabled={busy}
                              onClick={() => void signIn(account.id)}
                            >
                              {t("chatPlanEnable")}
                              <ActionIcon kind="external" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              data-oai-siwc-button=""
                              className="plan-return"
                              onClick={() => void signIn(account.id)}
                            >
                              <img
                                alt=""
                                width="17"
                                height="17"
                                src={blackMark}
                              />
                              {t("chatPlanLogin")}
                            </button>
                          ))}
                        <button
                          type="button"
                          className="chat-quiet danger"
                          disabled={busy}
                          onClick={() =>
                            setConfirm({
                              action:
                                account.connected || account.needsConsent
                                  ? "logout"
                                  : "forget",
                              account,
                            })
                          }
                        >
                          {t(
                            account.connected || account.needsConsent
                              ? "chatPlanSignOut"
                              : "chatPlanForget",
                          )}
                        </button>
                      </div>
                    </div>
                  ))}
                </section>
                <details className="plan-more">
                  <summary>{t("chatPlanAnother")}</summary>
                  <p className="chat-caption">
                    {t("chatPlanDescription")} {t("chatPlanPrivacy")}
                  </p>
                  {loginButton}
                </details>
              </>
            )}
          </>
        )}
        {error && !attempt && (
          <p
            className={
              error === "chatPlanCancelled" ? "chat-caption" : "chat-error"
            }
            role="alert"
          >
            {t(error)}
          </p>
        )}
      </div>
    </Sheet>
  );
}

export function ClaudeConnector({ t }: { t: Translator }) {
  const [failed, setFailed] = useState(false);
  return (
    <details className="plan-more claude-connector">
      <summary>{t("chatClaudeSubscription")}</summary>
      <p>{t("chatClaudeStart")}</p>
      <ol>
        <li>{t("chatClaudeCopy")}</li>
        <li>{t("chatClaudeAdd")}</li>
        <li>{t("chatClaudeReview")}</li>
      </ol>
      <button
        type="button"
        className="chat-quiet"
        onClick={async () => {
          setFailed(false);
          try {
            await native("chat_open_claude");
          } catch {
            setFailed(true);
          }
        }}
      >
        {t("chatClaudeOpen")} <ActionIcon kind="external" />
      </button>
      {failed && (
        <p role="alert" className="chat-error">
          {t("chatPlanBrowser")}
        </p>
      )}
    </details>
  );
}
