import { useMemo, useRef, useState } from "react";
import { ActionIcon } from "../action-icon";
import type { Locale } from "../i18n";
import {
  go,
  modelLabel,
  searchModels,
  serviceName,
  type ChatModel,
  type Choice,
} from "./catalog";
import type { Connections } from "./connections";
import { withModel, type Configuration, type Library } from "./conversation";
import { MenuAction, type Translator } from "./ui";

export function Models({
  current,
  library,
  t,
  apply,
  compare,
  configure,
  comparing,
  connections,
  manage,
  preselect,
  locale,
}: {
  current: Configuration;
  library: Library;
  t: Translator;
  apply: (next: Configuration) => void;
  compare: (model?: ChatModel) => void;
  configure: () => void;
  comparing?: ChatModel;
  connections: Connections;
  manage: () => void;
  preselect?: string;
  locale: Locale;
}) {
  const [selectComparison, setSelectComparison] = useState(false);
  const [provider, setProvider] = useState(preselect ?? "");
  const [query, setQuery] = useState("");
  const [vision, setVision] = useState(false);
  const [reasoning, setReasoning] = useState(false);
  const [tools, setTools] = useState(false);
  const [limit, setLimit] = useState(40);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const { dir } = connections;
  const visible = dir.providers.filter((p) => p.connected || p.kind === go);
  const choices = useMemo(
    () =>
      searchModels(
        dir,
        query,
        provider,
        vision,
        reasoning,
        selectComparison ? current.model : undefined,
        tools,
      ),
    [
      dir,
      query,
      provider,
      vision,
      reasoning,
      tools,
      selectComparison,
      current.model,
    ],
  );
  const active = selectComparison ? comparing : current.model;
  const sorted = useMemo(() => {
    return [...choices].sort(
      (a, b) =>
        Number(b.provider.connected) - Number(a.provider.connected) ||
        Number(b.model === active) - Number(a.model === active),
    );
  }, [choices, active]);
  const reset = () => {
    setLimit(40);
    if (list.current) list.current.scrollTop = 0;
  };
  const clear = () => {
    setQuery("");
    setProvider("");
    setVision(false);
    setReasoning(false);
    setTools(false);
    reset();
    search.current?.focus();
  };
  const pick = (item: Choice) => {
    if (!item.provider.connected) return;
    if (selectComparison) compare(item.model);
    else apply(withModel(current, item.model, item));
  };
  const format = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        notation: "compact",
        maximumFractionDigits: 1,
      }),
    [locale],
  );
  const offline = visible.find(
    (p) =>
      (!provider || provider === p.id) &&
      p.connected &&
      connections.errors[p.kind],
  );
  return (
    <>
      <div className="catalog-tools">
        <div className="catalog-search">
          <label className="chat-search">
            <ActionIcon kind="search" />
            <input
              type="search"
              autoComplete="off"
              ref={search}
              data-focus
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  list.current
                    ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
                    ?.focus();
                }
                if (
                  event.key === "Enter" &&
                  !event.nativeEvent.isComposing &&
                  sorted.length === 1
                ) {
                  event.preventDefault();
                  pick(sorted[0]);
                }
              }}
              value={query}
              placeholder={t("chatFindModel")}
              aria-label={t("chatSearchModels")}
              onChange={(e) => {
                setQuery(e.target.value);
                reset();
              }}
            />
          </label>
          <button type="button" className="catalog-manage" onClick={manage}>
            <ActionIcon kind="key" />
            {t("chatProviders")}
          </button>
        </div>
        <div
          className="catalog-filters"
          role="group"
          aria-label={t("chatModelFilters")}
        >
          <select
            value={provider}
            aria-label={t("chatProviders")}
            onChange={(e) => {
              setProvider(e.target.value);
              reset();
            }}
          >
            <option value="">{t("chatAllProviders")}</option>
            {visible.map((p) => (
              <option value={p.id} key={p.id}>
                {serviceName(p)}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-pressed={vision}
            onClick={() => {
              setVision((v) => !v);
              reset();
            }}
          >
            {t("chatVision")}
          </button>
          <button
            type="button"
            aria-pressed={reasoning}
            onClick={() => {
              setReasoning((v) => !v);
              reset();
            }}
          >
            {t("chatReasoning")}
          </button>
          <button
            type="button"
            aria-pressed={tools}
            title={t("chatToolsHint")}
            onClick={() => {
              setTools((v) => !v);
              reset();
            }}
          >
            {t("chatToolsFilter")}
          </button>
        </div>
      </div>
      {tools && <p className="chat-caption">{t("chatToolsHint")}</p>}
      {selectComparison && (
        <p className="chat-form-copy">{t("chatCompareHelp")}</p>
      )}
      {offline && (
        <div className="catalog-warning" role="status">
          <span>
            {serviceName(offline)} ·{" "}
            {t(
              offline.kind === go && !offline.live
                ? "chatBundled"
                : (connections.errors[offline.kind] ?? "chatCatalogOffline"),
            )}
          </span>
          <button
            type="button"
            className="chat-quiet"
            disabled={connections.pending[offline.kind]}
            onClick={() => void connections.refresh(offline)}
          >
            {t("chatRefresh")}
          </button>
        </div>
      )}
      {(!visible.some((p) => p.connected) || connections.failed) && (
        <div className="catalog-warning">
          <button className="chat-quiet" type="button" onClick={manage}>
            {t("chatConnections")}
          </button>
        </div>
      )}
      <div className="catalog-summary" aria-live="polite">
        <span>
          {sorted.length}{" "}
          {sorted.length === 1
            ? t("chatModel").toLowerCase()
            : t("chatModelsCount")}
        </span>
        {!selectComparison &&
          !query &&
          !vision &&
          !reasoning &&
          !tools &&
          !provider && <span>{t("chatModelsHint")}</span>}
        {(query || vision || reasoning || tools || provider) && (
          <button type="button" onClick={clear}>
            {t("chatResetFilters")}
          </button>
        )}
      </div>
      <div
        className="chat-model-list"
        ref={list}
        aria-label={t("chatModels")}
        role="group"
        onKeyDown={(e) => {
          if (!["ArrowDown", "ArrowUp", "End", "Home"].includes(e.key)) return;
          const entries = Array.from(
            list.current?.querySelectorAll<HTMLButtonElement>(
              "button:not(:disabled)",
            ) ?? [],
          );
          const at = entries.indexOf(e.target as HTMLButtonElement);
          e.preventDefault();
          if (e.key === "ArrowUp" && at === 0) search.current?.focus();
          else
            entries[
              e.key === "End"
                ? entries.length - 1
                : e.key === "Home"
                  ? 0
                  : at + (e.key === "ArrowUp" ? -1 : 1)
            ]?.focus();
        }}
      >
        {sorted.slice(0, limit).map((item, index) => (
          <button
            key={item.model}
            type="button"
            title={serviceName(item.provider) + " · " + item.id}
            data-model={item.model}
            aria-label={item.name}
            aria-describedby={
              "catalog-details-" +
              index +
              (item.training ? " catalog-training-" + index : "")
            }
            aria-pressed={active === item.model}
            disabled={!item.provider.connected}
            onClick={() => pick(item)}
          >
            <span className="catalog-model">
              <strong>{item.name}</strong>
              <small id={"catalog-details-" + index}>
                {serviceName(item.provider)}
                {item.images && " · " + t("chatVision")}
                {item.tools === true && " · " + t("chatToolsFilter")}
                {item.context && (
                  <span title={t("chatContextSize") + " · " + item.context}>
                    {" · " + format.format(item.context)}
                  </span>
                )}
              </small>
              {item.training && (
                <small
                  id={"catalog-training-" + index}
                  className="provider-disclosure"
                >
                  <ActionIcon kind="warning" />
                  {t("chatTraining")}
                </small>
              )}
            </span>
            {active === item.model && <ActionIcon kind="check" />}
          </button>
        ))}
        {!sorted.length && <p className="catalog-empty">{t("chatNoMatch")}</p>}
        {sorted.length > limit && (
          <button
            type="button"
            className="chat-quiet"
            onClick={() => setLimit((l) => l + 40)}
          >
            {t("chatMoreModels")}
          </button>
        )}
      </div>
      <div className="catalog-actions">
        {selectComparison ? (
          <MenuAction
            icon="back"
            onClick={() => {
              setSelectComparison(false);
              clear();
            }}
          >
            {t("chatModels")}
          </MenuAction>
        ) : (
          <>
            <MenuAction
              icon="compare"
              onClick={() => {
                setSelectComparison(true);
                clear();
              }}
            >
              {t("chatCompare")}
            </MenuAction>
            <MenuAction icon="tune" onClick={configure}>
              {t("chatSettings")}
            </MenuAction>
          </>
        )}
      </div>
      {!selectComparison && library.presets.length > 0 && (
        <details className="chat-advanced catalog-presets">
          <summary>{t("chatPresets")}</summary>
          <div className="chat-preset-list">
            {library.presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => apply(p.settings)}
              >
                <span>{p.name}</span>
                <small>{modelLabel(p.settings.model, dir)}</small>
              </button>
            ))}
          </div>
        </details>
      )}
    </>
  );
}
