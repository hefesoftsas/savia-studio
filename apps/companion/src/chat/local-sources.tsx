import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ActionIcon } from "../action-icon";
import { native } from "../client";
import type { Locale } from "../i18n";
import { agentMessages } from "./agent-messages";
import { roleExamples } from "./role-examples";
import { maxProfileBytes } from "./profile-limits";
import type { PortableProfile } from "./portable-profiles";
import "./local-sources.css";

const origin = z.enum(["codex", "opencode", "shared"]);
const localEntry = z.strictObject({
  id: z.string().regex(/^local-[a-f0-9]{16}$/),
  name: z
    .string()
    .min(1)
    .max(410)
    .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/),
  source: origin,
  kind: z.enum(["skill", "agent"]),
  bytes: z.int().positive().max(maxProfileBytes),
  resources: z.boolean(),
});
const inventory = z.strictObject({
  entries: z.array(localEntry).max(512),
  skipped: z.int().nonnegative(),
});
type LocalEntry = z.infer<typeof localEntry>;
export type SourceView = {
  kind: LocalEntry["kind"];
  source: "all" | LocalEntry["source"];
  query: string;
};
type Message = keyof typeof agentMessages;

const examples = [
  ["default.toml", "Luna Default", "chatRoleDefault"],
  ["worker.toml", "Luna Worker", "chatRoleWorker"],
  ["explorer.toml", "Luna Explorer", "chatRoleExplorer"],
  ["build.md", "Build", "chatRoleBuild"],
  ["plan.md", "Plan", "chatRolePlan"],
  ["explore.md", "Explore", "chatRoleExplore"],
  ["general.md", "General", "chatRoleGeneral"],
] as const satisfies ReadonlyArray<
  readonly [keyof typeof roleExamples, string, Message]
>;

export function LocalSources({
  locale,
  view,
  setView,
  onPreview,
  back,
  full,
  filePicker,
}: {
  locale: Locale;
  view: SourceView;
  setView: (next: SourceView) => void;
  onPreview: (
    kind: SourceView["kind"],
    profile: PortableProfile,
    example?: boolean,
  ) => void;
  back: () => void;
  full: boolean;
  filePicker: React.ReactNode;
}) {
  const t = (key: Message) => agentMessages[key][locale];
  const [data, setData] = useState<z.infer<typeof inventory>>();
  const [error, setError] = useState<Message>();
  const [reading, setReading] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const alive = useRef(false);
  const { kind, query, source } = view;
  useEffect(() => {
    let cancelled = false;
    alive.current = true;
    setError(undefined);
    setData(undefined);
    native<unknown>("chat_local_sources")
      .then((response) => {
        if (!cancelled) setData(inventory.parse(response));
      })
      .catch(() => {
        if (!cancelled) setError("chatLocalUnavailable");
      });
    return () => {
      cancelled = true;
      alive.current = false;
    };
  }, [refresh]);

  const open = async (entry: LocalEntry) => {
    if (reading || full) return;
    setError(undefined);
    setReading(entry.id);
    try {
      const [content, parser] = await Promise.all([
        native<unknown>("chat_local_read", { id: entry.id }),
        import("./portable-profiles"),
      ]);
      if (!alive.current) return;
      const extension =
        kind === "agent" && entry.source === "codex" ? ".toml" : ".md";
      const filename =
        kind === "skill" && entry.source !== "opencode"
          ? "SKILL.md"
          : entry.name + extension;
      const profile =
        typeof content === "string"
          ? parser.parsePortableProfile(kind, filename, content)
          : undefined;
      if (!profile) {
        setError(
          kind === "skill" ? "chatSkillImportError" : "chatAgentImportError",
        );
        return;
      }
      onPreview(kind, {
        ...profile,
        hasExtensions: profile.hasExtensions || entry.resources,
      });
    } catch {
      if (alive.current) setError("chatLocalChanged");
    } finally {
      if (alive.current) setReading(undefined);
    }
  };

  const openExample = async (
    filename: keyof typeof roleExamples,
    description: string,
  ) => {
    if (reading || full) return;
    setReading(filename);
    setError(undefined);
    try {
      const { parsePortableProfile } = await import("./portable-profiles");
      if (!alive.current) return;
      const profile = parsePortableProfile(
        "agent",
        filename,
        roleExamples[filename],
      );
      if (!profile) setError("chatAgentImportError");
      else onPreview("agent", { ...profile, description }, true);
    } catch {
      if (alive.current) setError("chatAgentImportError");
    } finally {
      if (alive.current) setReading(undefined);
    }
  };

  const labels = {
    all: t("chatLocalAll"),
    codex: "Codex",
    opencode: "OpenCode",
    shared: t("chatLocalShared"),
  };
  const entries = data?.entries ?? [];
  const rows = entries.filter((entry) => entry.kind === kind);
  const shown = rows
    .filter(
      (entry) =>
        (source === "all" || source === entry.source) &&
        entry.name
          .toLocaleLowerCase(locale)
          .includes(query.trim().toLocaleLowerCase(locale)),
    )
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, locale) ||
        a.source.localeCompare(b.source),
    );

  return (
    <div className="agent-local">
      <div className="agent-local-nav">
        <button type="button" className="chat-quiet" onClick={back}>
          <ActionIcon kind="back" />
          {t("chatLocalBack")}
        </button>
        <button
          type="button"
          className="chat-quiet"
          disabled={!!reading || (!data && !error)}
          onClick={() => setRefresh((n) => n + 1)}
        >
          <ActionIcon kind="regenerate" />
          {t("chatLocalRefresh")}
        </button>
      </div>
      <div
        className="agent-tabs"
        role="group"
        aria-label={t("chatLocalSources")}
      >
        {(["skill", "agent"] as const).map((v) => (
          <button
            type="button"
            key={v}
            disabled={!!reading}
            aria-pressed={v === kind}
            onClick={() => {
              if (data) setError(undefined);
              setView({ kind: v, query: "", source: "all" });
            }}
          >
            <ActionIcon kind={v === "skill" ? "book" : "agent"} />
            {t(v === "skill" ? "chatSkillsTab" : "chatAgentsTab")}
            {entries.some((e) => e.kind === v) && (
              <span>{entries.filter((e) => e.kind === v).length}</span>
            )}
          </button>
        ))}
      </div>
      {!!rows.length && <p className="agent-muted">{t("chatLocalHelp")}</p>}
      {!!rows.length && (
        <div className="agent-local-controls">
          <label className="agent-search">
            <ActionIcon kind="search" />
            <input
              type="search"
              autoFocus
              placeholder={t("chatLocalSearch")}
              aria-label={t("chatLocalSearch")}
              value={query}
              onChange={(e) => {
                setView({ ...view, query: e.target.value });
                setError(undefined);
              }}
            />
          </label>
          <select
            value={source}
            aria-label={t("chatLocalOrigin")}
            onChange={(e) => {
              setView({
                ...view,
                source: e.target.value as SourceView["source"],
              });
              setError(undefined);
            }}
          >
            {(["all", ...origin.options] as const).map((value) => {
              const count =
                value === "all"
                  ? rows.length
                  : rows.filter((e) => e.source === value).length;
              return count || source === value ? (
                <option value={value} key={value}>
                  {labels[value]} ({count})
                </option>
              ) : null;
            })}
          </select>
        </div>
      )}
      {error && (
        <p className="agent-error" role="alert">
          {t(error)}
        </p>
      )}
      {full && (
        <p className="agent-error" role="alert">
          {t("chatAgentFull")}
        </p>
      )}
      {!data && !error && (
        <p role="status" className="agent-muted">
          {t("chatLocalLoading")}
        </p>
      )}
      {data && !shown.length && (
        <div
          className={
            "agent-local-empty" +
            (!rows.length && kind === "agent" ? " agent-local-no-files" : "")
          }
        >
          {(!!rows.length || kind === "skill") && (
            <ActionIcon kind={kind === "skill" ? "book" : "agent"} />
          )}
          <p role="status">
            {t(
              rows.length
                ? "chatAgentEmpty"
                : kind === "skill"
                  ? "chatLocalEmptySkills"
                  : "chatLocalEmptyAgents",
            )}
          </p>
          {!rows.length && filePicker}
        </div>
      )}
      {!!shown.length && (
        <div className="agent-local-list" aria-busy={!!reading}>
          {shown.map((entry) => (
            <button
              type="button"
              key={entry.id}
              className="agent-local-row"
              disabled={!!reading || full}
              aria-busy={reading === entry.id}
              onClick={() => void open(entry)}
            >
              <span className="agent-card-icon">
                <ActionIcon kind={kind === "skill" ? "book" : "agent"} />
              </span>
              <span>
                <strong>{entry.name}</strong>
                <small>
                  {labels[entry.source]} · {Math.ceil(entry.bytes / 1024)} KiB
                  {entry.resources && " · " + t("chatLocalResources")}
                </small>
              </span>
              <ActionIcon kind={reading === entry.id ? "clock" : "chevron"} />
            </button>
          ))}
        </div>
      )}
      {data && kind === "agent" && !query && source === "all" && (
        <details className="agent-role-examples" open={!rows.length}>
          <summary>
            {t("chatRoleExamples")} · {examples.length}
          </summary>
          <p className="agent-muted">{t("chatRoleHelp")}</p>
          <div className="agent-role-list">
            {examples.map(([file, name, key]) => (
              <button
                key={file}
                type="button"
                className="agent-role-pick"
                disabled={!!reading || full}
                onClick={() => void openExample(file, t(key))}
              >
                <span>
                  <strong>{name}</strong>
                  <small>
                    {file.endsWith("toml") ? "Codex · Savia" : "OpenCode"}
                  </small>
                </span>
                <small>{t(key)}</small>
              </button>
            ))}
          </div>
        </details>
      )}
      {!!data?.skipped && <small>{t("chatLocalSkip")}</small>}
      <details className="agent-import-help">
        <summary>{t("chatLocalHelpDetails")}</summary>
        <small>
          {t("chatLocalLocations")} {kind === "agent" && t("chatLocalFormat")}{" "}
          {t("chatLocalExtensions")}
        </small>
      </details>
    </div>
  );
}
