import { useState, type FormEvent } from "react";
import { ActionIcon } from "../action-icon";
import { isTauri } from "../client";
import { go, serviceName, type Provider, type ProviderKind } from "./catalog";
import type { Connections } from "./connections";
import type { Plan } from "./delivery";
import { ClaudeConnector, PlanProvider } from "./plan-provider";
import { Confirm, IconButton, Sheet, type Translator } from "./ui";

function display(p: Provider, t: Translator) {
  switch (p.kind) {
    case "openai":
      return "OpenAI API";
    case "chatgpt":
      return "ChatGPT";
    case "anthropic":
      return p.connected ? "Claude · Anthropic API" : "Claude";
    case "compatible":
      return p.connected ? serviceName(p) : t("chatCompatible");
    default:
      return serviceName(p);
  }
}
function status(p: Provider, t: Translator) {
  if (p.kind === "chatgpt") {
    if (p.locked) return t("chatPlanStorage");
    return p.accounts?.find((a) => a.id === p.id)?.label ?? t("chatPlanEntry");
  }
  if (p.locked) return t("chatKeyStorage");
  if (!p.connected)
    return t(p.kind === "anthropic" ? "chatClaudeEntry" : "chatDisconnected");
  const mode = t(
    p.kind === go
      ? "chatGoProfile"
      : p.remembered
        ? "chatSavedKey"
        : "chatSession",
  );
  return p.models.length
    ? mode +
        " · " +
        p.models.length +
        " " +
        (p.models.length === 1
          ? t("chatModel").toLowerCase()
          : t("chatModelsCount"))
    : mode;
}
const hint = {
  openai: "chatOpenAiHint",
  anthropic: "chatClaudeHint",
  openrouter: "chatRouterHint",
  compatible: "chatCustomHelp",
  "opencode-go": "chatGoHint",
} as const;

export function Providers({
  connections,
  initial,
  showModels,
  close,
  t,
}: {
  connections: Connections;
  initial?: ProviderKind;
  showModels: (id?: string) => void;
  close: () => void;
  t: Translator;
}) {
  const [detail, setDetail] = useState<ProviderKind | undefined>(initial);
  const [forget, setForget] = useState(false);
  const [saving, setSaving] = useState(false);
  const p = connections.dir.providers.find((s) => s.kind === detail);
  const back = () => {
    setDetail(undefined);
    setForget(false);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!p || saving || p.connected || p.kind === "chatgpt") return;
    const form = event.currentTarget;
    const key = form.elements.namedItem("apiKey") as HTMLInputElement;
    const base = form.elements.namedItem("baseUrl") as HTMLInputElement | null;
    const remember = form.elements.namedItem("remember") as HTMLInputElement;
    setSaving(true);
    const result = connections.connect(
      p.kind,
      key.value.trim(),
      base?.value.trim() ?? null,
      remember.checked,
    );
    key.value = "";
    const linked = await result;
    setSaving(false);
    if (linked?.connected) showModels(linked.id);
    else key.focus();
  };
  if (p?.kind === "chatgpt")
    return <PlanProvider {...{ p, connections, t, back, close, showModels }} />;
  const error = p && connections.errors[p.kind];
  const alert = error && (
    <p role="alert" className="chat-error">
      {t(error)}
    </p>
  );
  return (
    <Sheet
      key={detail ?? "providers"}
      className="chat-providers"
      t={t}
      title={p ? display(p, t) : t("chatProviders")}
      busy={saving}
      close={close}
    >
      {p ? (
        <div className="provider-detail">
          <button
            type="button"
            className="provider-back"
            disabled={saving}
            onClick={back}
          >
            <ActionIcon kind="back" />
            {t("chatProviders")}
          </button>
          {p.kind === "anthropic" && isTauri() && !forget && (
            <ClaudeConnector t={t} />
          )}
          {!isTauri() ? (
            <p className="chat-caption">{t("chatDesktop")}</p>
          ) : p.locked || connections.failed ? (
            <>
              <p role="alert" className="chat-error">
                {t(connections.waiting ? "chatKeyPending" : "chatKeyStorage")}
              </p>
              <button
                className="chat-quiet"
                disabled={connections.reloading}
                onClick={() => void connections.reload()}
              >
                {t("chatRetry")}
              </button>
            </>
          ) : forget ? (
            <Confirm
              t={t}
              label={t("chatDisconnect")}
              danger
              busy={saving}
              close={() => setForget(false)}
              onConfirm={async () => {
                setSaving(true);
                const removed = await connections.disconnect(p);
                setSaving(false);
                if (removed) back();
              }}
            >
              {t("chatDisconnectHelp")}
            </Confirm>
          ) : p.connected || p.kind === go ? (
            <>
              <p className="provider-detail-state">
                <i className={p.connected ? "is-ready" : ""} />
                {status(p, t)}
              </p>
              {p.endpoint && <p className="chat-caption">{p.endpoint}</p>}
              {p.kind === go && (
                <p className="chat-caption">{t("chatGoHint")}</p>
              )}
              {p.connected && (
                <>
                  <div className="provider-sync">
                    <span>
                      {t(
                        connections.pending[p.kind]
                          ? "chatRefreshing"
                          : p.live
                            ? error
                              ? "chatPreviousCatalog"
                              : "chatCurrentCatalog"
                            : p.kind === go
                              ? "chatBundled"
                              : "chatModelMissing",
                      )}
                    </span>
                    <IconButton
                      label={t("chatRefresh")}
                      icon="regenerate"
                      disabled={connections.pending[p.kind]}
                      onClick={() => void connections.refresh(p)}
                    />
                  </div>
                  <button
                    className="chat-primary"
                    disabled={!p.models.length}
                    onClick={() => showModels(p.id)}
                  >
                    {t("chatViewModels")}
                  </button>
                </>
              )}
              {p.kind === go ? (
                <button
                  className="chat-quiet"
                  disabled={
                    connections.pending[p.kind] || connections.reloading
                  }
                  onClick={() => void connections.reload()}
                >
                  {t("chatCheckProfile")}
                </button>
              ) : (
                <button
                  className="chat-quiet danger"
                  disabled={connections.pending[p.kind]}
                  onClick={() => setForget(true)}
                >
                  {t("chatDisconnect")}
                </button>
              )}
            </>
          ) : (
            <form autoComplete="off" className="chat-form" onSubmit={submit}>
              <p className="provider-intro">{t(hint[p.kind])}</p>
              {p.kind === "compatible" && (
                <label>
                  {t("chatBaseUrl")}
                  <input
                    type="url"
                    name="baseUrl"
                    required
                    data-focus
                    disabled={saving}
                    pattern="https://.+"
                    maxLength={350}
                    placeholder="https://api.example.org/v1"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
              )}
              <label>
                {t("chatApiKey")}
                <input
                  name="apiKey"
                  data-focus={p.kind !== "compatible" ? true : undefined}
                  type="password"
                  autoComplete="new-password"
                  autoCapitalize="none"
                  spellCheck={false}
                  minLength={4}
                  maxLength={2000}
                  required
                  disabled={saving}
                />
              </label>
              <label className="chat-check">
                <input type="checkbox" name="remember" disabled={saving} />
                {t("chatRememberKey")}
              </label>
              {alert || <p className="chat-caption">{t("chatKeyHint")}</p>}
              <button
                type="submit"
                disabled={saving || !isTauri()}
                className="chat-primary"
              >
                {t(saving ? "chatConnecting" : "chatConnect")}
              </button>
            </form>
          )}
          {(p.connected || p.kind === go) && alert}
        </div>
      ) : (
        <>
          <button
            type="button"
            className="provider-back"
            onClick={() => showModels()}
          >
            <ActionIcon kind="back" />
            {t("chatModels")}
          </button>
          {connections.failed && (
            <div className="chat-error" role="alert">
              {t(connections.waiting ? "chatKeyPending" : "chatKeyStorage")}{" "}
              <button
                type="button"
                className="chat-quiet"
                disabled={connections.reloading}
                onClick={() => void connections.reload()}
              >
                {t("chatRetry")}
              </button>
            </div>
          )}
          <div className="provider-list">
            {connections.dir.providers.map((item) => (
              <button
                key={item.kind}
                data-provider={item.kind}
                type="button"
                onClick={() => setDetail(item.kind)}
              >
                <i className={item.connected ? "is-ready" : ""} />
                <span>
                  <strong>{display(item, t)}</strong>
                  <small>
                    {item.connected && connections.errors[item.kind]
                      ? t(connections.errors[item.kind]!)
                      : status(item, t)}
                  </small>
                </span>
                <ActionIcon
                  kind={
                    item.connected || item.kind === go || item.locked
                      ? "chevron"
                      : "plus"
                  }
                />
              </button>
            ))}
          </div>
          <p className="chat-caption">
            {t(isTauri() ? "chatProviderInfo" : "chatDesktop")}
          </p>
        </>
      )}
    </Sheet>
  );
}

export function DeliveryReview({
  plan,
  approve,
  close,
  t,
}: {
  plan: Plan;
  approve: () => void;
  close: () => void;
  t: Translator;
}) {
  const { included, files, request } = plan.deliveries[0].input;
  return (
    <Sheet title={t("chatConfirmDelivery")} t={t} close={close}>
      {plan.sharing && (
        <p className="provider-intro">{t("chatShareContext")}</p>
      )}
      <p className="chat-caption delivery-scope">
        <span>
          {t("chatContext")} <b>{included}</b>
        </span>
        <span>
          {t("chatIncludedFiles")} <b>{files}</b>
        </span>
        {request.messages[0]?.role === "system" && (
          <span>{t("chatInstructions")}</span>
        )}
      </p>
      {plan.agent && (
        <p className="chat-caption delivery-agent">
          {[plan.agent.name, ...plan.agent.skills.map((s) => s.name)]
            .filter(Boolean)
            .join(" · ")}
          {plan.agent.tools.length > 0 && (
            <span> · {t("chatAgentDelivery")}</span>
          )}
        </p>
      )}
      <ul className="delivery-models">
        {plan.deliveries.map(({ model, choice }) => (
          <li key={model}>
            <strong>{choice.name}</strong>
            <span>
              {choice.provider.endpoint ?? serviceName(choice.provider)}
            </span>
            {choice.training && (
              <span className="provider-disclosure">
                <ActionIcon kind="warning" />
                {t("chatTraining")}
              </span>
            )}
          </li>
        ))}
      </ul>
      <Confirm
        t={t}
        close={close}
        label={t(plan.deliveries.length > 1 ? "chatCompareSubmit" : "chatSend")}
        onConfirm={approve}
      >
        {plan.training && <p>{t("chatTrainingRequired")}</p>}
        {plan.deliveries.length > 1 && <p>{t("chatSeparateRequests")}</p>}
      </Confirm>
    </Sheet>
  );
}
