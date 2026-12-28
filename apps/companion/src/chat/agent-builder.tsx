import { useState } from "react";
import { isTauri } from "../client";
import { LocalSources, type SourceView } from "./local-sources";
import type { PortableProfile } from "./portable-profiles";
import {
  maxActiveSkills,
  maxCustomAgents,
  maxCustomSkills,
  maxProfileBytes,
  maxProfileDescription,
  maxProfileInstructions,
} from "./profile-limits";
import { ActionIcon } from "../action-icon";
import type { Locale } from "../i18n";
import { agentMessages } from "./agent-messages";
import {
  agentLibrarySchema,
  agentToolNames,
  availableAgents,
  newAgentId,
  newSkillId,
  skillMarkdown,
  type AgentLibrary,
  type AgentToolName,
  type ChatAgent,
  type ChatSkill,
} from "./agent-library";
import { modelLabel, modelId, type Directory } from "./catalog";
import { IconButton, Sheet, translator } from "./ui";
import "./agent-builder.css";

const toolCopy = {
  calculator: ["chatToolCalculator", "chatToolCalculatorHelp"],
  clock: ["chatToolClock", "chatToolClockHelp"],
  search_text: ["chatToolSearch", "chatToolSearchHelp"],
  plan: ["chatToolPlan", "chatToolPlanHelp"],
  read_skill: ["chatToolSkill", "chatToolSkillHelp"],
} as const satisfies Record<
  AgentToolName,
  readonly [keyof typeof agentMessages, keyof typeof agentMessages]
>;

type Editor = (
  { kind: "agent"; item: ChatAgent } | { kind: "skill"; item: ChatSkill }
) & {
  imported?: {
    hasExtensions: boolean;
    modelHint?: string;
    effortHint?: string;
    example: boolean;
    needsModel: boolean;
  };
};
type Removal = { kind: "agent" | "skill"; id: string; name: string };

export function AgentBuilder({
  library,
  locale,
  dir,
  activeAgent,
  activeSkills,
  remembered,
  tab,
  save,
  apply,
  close,
}: {
  library: AgentLibrary;
  locale: Locale;
  dir: Directory;
  activeAgent?: string;
  activeSkills: string[];
  remembered?: boolean;
  tab: "agents" | "skills";
  save: (next: AgentLibrary) => void;
  apply: (
    agent: string | undefined,
    skills: string[],
    mode?: "assigned",
  ) => void;
  close: () => void;
}) {
  const t = (key: keyof typeof agentMessages) => agentMessages[key][locale];
  const [currentTab, setCurrentTab] = useState(tab);
  const [agent, setAgent] = useState(activeAgent);
  const [assignModel, setAssignModel] = useState(false);
  const [skills, setSkills] = useState(activeSkills);
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [sourceView, setSourceView] = useState<SourceView>();
  const [loadingFile, setLoadingFile] = useState(false);
  const full = (kind: SourceView["kind"]) =>
    kind === "skill"
      ? library.skills.length >= maxCustomSkills
      : library.agents.length >= maxCustomAgents;
  const [removal, setRemoval] = useState<Removal>();
  const [error, setError] = useState<keyof typeof agentMessages>();
  const [copied, setCopied] = useState(false);
  const [manualCopy, setManualCopy] = useState<string>();
  const all = availableAgents(library, locale);
  const isBuiltin = (id: string) => id.startsWith("builtin-");
  const matches = (item: { name: string; description: string }) =>
    `${item.name} ${item.description}`
      .toLocaleLowerCase(locale)
      .includes(query.trim().toLocaleLowerCase(locale));
  const toggleSkill = (id: string) =>
    setSkills((old) =>
      old.includes(id) ? old.filter((s) => s !== id) : [...old, id],
    );
  const copySkill = async (skill: ChatSkill) => {
    const text = skillMarkdown(skill);
    setCopied(false);
    setManualCopy(undefined);
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setManualCopy(text);
    }
  };
  const newAgent = () => {
    if (full("agent")) {
      setError("chatAgentFull");
      return;
    }
    setError(undefined);
    setEditor({
      kind: "agent",
      item: {
        id: newAgentId(),
        name: "",
        description: "",
        instructions: "",
        skills: [],
        tools: [],
      },
    });
  };
  const newSkill = () => {
    if (full("skill")) {
      setError("chatAgentFull");
      return;
    }
    setError(undefined);
    setEditor({
      kind: "skill",
      item: { id: newSkillId(), name: "", description: "", instructions: "" },
    });
  };
  const duplicate = (kind: "agent" | "skill", id: string) => {
    setError(undefined);
    if (kind === "agent") {
      const original = all.agents.find((a) => a.id === id);
      if (!original || full("agent")) {
        setError("chatAgentFull");
        return;
      }
      const name =
        `${original.name.slice(0, 48)} (${t("chatAgentCopySuffix")})`.slice(
          0,
          64,
        );
      setEditor({ kind, item: { ...original, id: newAgentId(), name } });
    } else {
      const original = all.skills.find((s) => s.id === id);
      if (!original || full("skill")) {
        setError("chatAgentFull");
        return;
      }
      const names = new Set(all.skills.map((s) => s.name));
      let n = 1;
      let name = "";
      do {
        const suffix = n === 1 ? "-copy" : `-copy-${n}`;
        name =
          original.name.slice(0, 64 - suffix.length).replace(/-+$/, "") +
          suffix;
        n++;
      } while (names.has(name));
      setEditor({ kind, item: { ...original, id: newSkillId(), name } });
    }
  };
  const duplicateSkill =
    editor?.kind === "skill" &&
    all.skills.some(
      (s) => s.name === editor.item.name.trim() && s.id !== editor.item.id,
    );
  const submitEditor = () => {
    if (!editor || editor.imported?.needsModel || duplicateSkill) return;
    const item = {
      ...editor.item,
      name: editor.item.name.trim(),
      description: editor.item.description.trim(),
      instructions: editor.item.instructions.trim(),
    };
    const next =
      editor.kind === "agent"
        ? {
            ...library,
            agents: [
              ...library.agents.filter((a) => a.id !== item.id),
              item as ChatAgent,
            ],
          }
        : {
            ...library,
            skills: [
              ...library.skills.filter((s) => s.id !== item.id),
              item as ChatSkill,
            ],
          };
    const parsed = agentLibrarySchema.safeParse(next);
    if (!parsed.success) {
      setError("chatAgentInvalid");
      return;
    }
    save(parsed.data);
    if (editor.kind === "agent" && editor.item.id === agent) {
      const previous = all.agents.find((a) => a.id === agent);
      if (previous?.model !== editor.item.model) setAssignModel(true);
      if (previous?.skills.join() !== editor.item.skills.join())
        setSkills([...editor.item.skills]);
    }
    setEditor(undefined);
    setSourceView(undefined);
    setCurrentTab(editor.kind === "skill" ? "skills" : "agents");
    setError(undefined);
    setQuery(editor.imported ? item.name : "");
  };
  const remove = () => {
    if (!removal) return;
    const next: AgentLibrary =
      removal.kind === "agent"
        ? {
            ...library,
            agents: library.agents.filter((a) => a.id !== removal.id),
          }
        : {
            ...library,
            skills: library.skills.filter((s) => s.id !== removal.id),
            agents: library.agents.map((a) => ({
              ...a,
              skills: a.skills.filter((id) => id !== removal.id),
            })),
          };
    const parsed = agentLibrarySchema.safeParse(next);
    if (!parsed.success) {
      setError("chatAgentInvalid");
      return;
    }
    save(parsed.data);
    if (removal.kind === "agent" && agent === removal.id) setAgent(undefined);
    if (removal.kind === "skill")
      setSkills((old) => old.filter((id) => id !== removal.id));
    setRemoval(undefined);
    setError(undefined);
  };
  const preview = (
    kind: SourceView["kind"],
    profile: PortableProfile,
    example = false,
  ) => {
    const { name, description, instructions, hasExtensions, modelHint } =
      profile;
    const item = { name, description, instructions };
    const imported = {
      hasExtensions,
      modelHint,
      effortHint: profile.effortHint,
      example,
      needsModel: kind === "agent" && !!modelHint,
    };
    setError(undefined);
    setCopied(false);
    setManualCopy(undefined);
    setEditor(
      kind === "skill"
        ? { kind, item: { ...item, id: newSkillId() }, imported }
        : {
            kind,
            item: { ...item, id: newAgentId(), skills: [], tools: [] },
            imported,
          },
    );
  };

  const importKind =
    sourceView?.kind ?? (currentTab === "agents" ? "agent" : "skill");
  const importFile = async (file?: File) => {
    if (!file || loadingFile) return;
    const kind = importKind;
    const invalid =
      kind === "agent" ? "chatAgentImportError" : "chatSkillImportError";
    if (full(kind)) {
      setError("chatAgentFull");
      return;
    }
    if (
      file.size > maxProfileBytes ||
      !(kind === "skill" ? /\.md$/i : /\.(md|toml)$/i).test(file.name)
    ) {
      setError(invalid);
      return;
    }
    setLoadingFile(true);
    try {
      const [text, parser] = await Promise.all([
        file.text(),
        import("./portable-profiles"),
      ]);
      const profile = parser.parsePortableProfile(kind, file.name, text);
      if (!profile) {
        setError(invalid);
        return;
      }
      preview(kind, profile);
    } catch {
      setError(invalid);
    } finally {
      setLoadingFile(false);
    }
  };
  const title = removal
    ? t("chatAgentDelete")
    : editor
      ? editor.kind === "agent"
        ? t(
            editor.imported
              ? "chatAgentPreview"
              : library.agents.some((a) => a.id === editor.item.id)
                ? "chatAgentEdit"
                : "chatAgentNew",
          )
        : t(
            editor.imported
              ? "chatSkillPreview"
              : library.skills.some((s) => s.id === editor.item.id)
                ? "chatSkillEdit"
                : "chatSkillNew",
          )
      : t(sourceView ? "chatLocalSources" : "chatAgentLibrary");

  const choices = [...dir.choices.values()].filter((c) => c.provider.connected);
  const selectedModel =
    editor?.kind === "agent" ? editor.item.model : undefined;
  const offlineModel =
    selectedModel && !choices.some((c) => c.model === selectedModel);
  const setModel = (value: string) => {
    if (editor?.kind !== "agent") return;
    const { model: _model, ...item } = editor.item;
    const parsed = modelId.safeParse(value);
    setEditor({
      ...editor,
      imported: editor.imported && { ...editor.imported, needsModel: false },
      item: parsed.success ? { ...item, model: parsed.data } : item,
    });
  };
  const filePicker = (
    <label className="agent-import chat-quiet">
      <ActionIcon kind="file" />
      {t("chatLocalFile")}
      <input
        type="file"
        accept={
          importKind === "skill"
            ? ".md,text/markdown"
            : ".toml,.md,text/markdown"
        }
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          void importFile(file);
        }}
      />
    </label>
  );
  return (
    <Sheet
      title={title}
      close={close}
      t={translator(locale)}
      className="agent-library-sheet"
    >
      <div className="agent-library">
        {copied && (
          <p className="agent-muted" role="status">
            {t("chatSkillCopied")}
          </p>
        )}
        {manualCopy && (
          <div className="agent-manual-copy">
            <p role="status">{t("chatSkillCopyFailed")}</p>
            <textarea
              aria-label={t("chatSkillCopy")}
              value={manualCopy}
              readOnly
              rows={5}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              className="chat-quiet"
              onClick={() => setManualCopy(undefined)}
            >
              {t("chatAgentClose")}
            </button>
          </div>
        )}
        {error && (
          <p className="agent-error" role="alert">
            {t(error)}
          </p>
        )}
        {removal ? (
          <>
            <p>
              <strong>{removal.name}</strong>
            </p>
            <p className="agent-muted">
              {t(
                removal.kind === "agent"
                  ? "chatAgentDeleteHelp"
                  : "chatSkillDeleteHelp",
              )}
            </p>
            <div className="agent-actions">
              <button
                className="chat-quiet"
                onClick={() => {
                  setRemoval(undefined);
                  setError(undefined);
                }}
              >
                {t("chatAgentCancel")}
              </button>
              <button className="chat-primary danger" onClick={remove}>
                {t("chatAgentDelete")}
              </button>
            </div>
          </>
        ) : loadingFile ? (
          <p role="status" className="agent-muted">
            {t("chatLocalLoading")}
          </p>
        ) : editor ? (
          <form
            className="agent-editor"
            onSubmit={(e) => {
              e.preventDefault();
              submitEditor();
            }}
          >
            {editor.imported && (
              <div className="agent-import-notice">
                <ActionIcon kind="lock" />
                <div>
                  <p>
                    {t(
                      editor.imported.example
                        ? "chatRolePreview"
                        : "chatLocalPreview",
                    )}
                  </p>
                  {editor.imported.hasExtensions &&
                    !editor.imported.example && (
                      <p>{t("chatLocalExtensions")}</p>
                    )}
                </div>
              </div>
            )}
            <label>
              {t("chatAgentName")}
              <input
                value={editor.item.name}
                maxLength={64}
                required
                autoFocus
                onChange={(e) =>
                  setEditor({
                    ...editor,
                    item: { ...editor.item, name: e.target.value },
                  } as Editor)
                }
              />
            </label>
            {duplicateSkill ? (
              <p className="agent-error" role="alert">
                {t("chatLocalDuplicate")}
              </p>
            ) : (
              editor.kind === "skill" && <small>{t("chatSkillNameHelp")}</small>
            )}
            <label>
              {t("chatAgentDescription")}
              <textarea
                className="agent-description"
                rows={Math.min(
                  5,
                  Math.max(2, Math.ceil(editor.item.description.length / 48)),
                )}
                value={editor.item.description}
                maxLength={maxProfileDescription}
                required
                onChange={(e) =>
                  setEditor({
                    ...editor,
                    item: {
                      ...editor.item,
                      description: e.target.value.replace(/[\r\n]+/g, " "),
                    },
                  } as Editor)
                }
              />
            </label>
            <label>
              {t("chatAgentInstructions")}
              <textarea
                className="agent-instructions"
                value={editor.item.instructions}
                maxLength={maxProfileInstructions}
                rows={
                  editor.imported
                    ? Math.min(
                        12,
                        Math.max(
                          5,
                          Math.ceil(editor.item.instructions.length / 55),
                        ),
                      )
                    : 6
                }
                required
                onChange={(e) =>
                  setEditor({
                    ...editor,
                    item: { ...editor.item, instructions: e.target.value },
                  } as Editor)
                }
              />
            </label>
            {editor.kind === "agent" && (
              <>
                {editor.imported?.modelHint && (
                  <small className="agent-model-hint">
                    {t("chatLocalModel")} ·{" "}
                    <strong>{editor.imported.modelHint}</strong>
                  </small>
                )}
                {editor.imported?.effortHint && (
                  <small>
                    {t("chatLocalEffort")} ·{" "}
                    <strong>{editor.imported.effortHint}</strong>
                  </small>
                )}
                <label>
                  {t("chatAgentModel")}
                  <select
                    value={
                      editor.imported?.needsModel
                        ? "__review__"
                        : (selectedModel ?? "")
                    }
                    onChange={(e) => setModel(e.target.value)}
                  >
                    {editor.imported?.needsModel && (
                      <option value="__review__" disabled>
                        {t("chatLocalSelectModel")}
                      </option>
                    )}
                    <option value="">{t("chatAgentCurrentModel")}</option>
                    {offlineModel && (
                      <option value={selectedModel}>
                        {t("chatAgentOfflineModel")} ·{" "}
                        {modelLabel(selectedModel!, dir)}
                      </option>
                    )}
                    {choices.map((c) => (
                      <option key={c.model} value={c.model}>
                        {modelLabel(c.model, dir)}
                      </option>
                    ))}
                  </select>
                </label>
                <fieldset>
                  <legend>{t("chatSkillsTab")}</legend>
                  <small>{t("chatAgentSkillsHelp")}</small>
                  <div className="agent-checks">
                    {all.skills.map((s) => (
                      <label className="agent-check" key={s.id}>
                        <input
                          type="checkbox"
                          checked={editor.item.skills.includes(s.id)}
                          disabled={
                            editor.item.skills.length >= maxActiveSkills &&
                            !editor.item.skills.includes(s.id)
                          }
                          onChange={() => {
                            const list = editor.item.skills;
                            setEditor({
                              ...editor,
                              item: {
                                ...editor.item,
                                skills: list.includes(s.id)
                                  ? list.filter((id) => id !== s.id)
                                  : [...list, s.id],
                              },
                            });
                          }}
                        />
                        <span>{s.name}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend>{t("chatAgentTools")}</legend>
                  <small>{t("chatAgentToolsHelp")}</small>
                  <div className="agent-checks">
                    {agentToolNames.map((tool) => (
                      <label className="agent-check" key={tool}>
                        <input
                          type="checkbox"
                          checked={editor.item.tools.includes(tool)}
                          onChange={() => {
                            const list = editor.item.tools;
                            setEditor({
                              ...editor,
                              item: {
                                ...editor.item,
                                tools: list.includes(tool)
                                  ? list.filter((v) => v !== tool)
                                  : [...list, tool],
                              },
                            });
                          }}
                        />
                        <span>
                          <strong>{t(toolCopy[tool][0])}</strong>
                          <small>{t(toolCopy[tool][1])}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </>
            )}
            <div className="agent-actions">
              <button
                type="button"
                className="chat-quiet"
                onClick={() => {
                  setEditor(undefined);
                  setError(undefined);
                }}
              >
                {t("chatAgentCancel")}
              </button>
              <button
                type="submit"
                className="chat-primary"
                disabled={!!editor.imported?.needsModel || duplicateSkill}
              >
                {t("chatAgentSave")}
              </button>
            </div>
          </form>
        ) : sourceView ? (
          <LocalSources
            filePicker={filePicker}
            view={sourceView}
            setView={setSourceView}
            locale={locale}
            onPreview={preview}
            full={full(sourceView.kind)}
            back={() => {
              setCurrentTab(sourceView.kind === "skill" ? "skills" : "agents");
              setSourceView(undefined);
              setQuery("");
            }}
          />
        ) : (
          <>
            <div className="agent-browse">
              <p className="agent-muted">{t("chatAgentLibraryHelp")}</p>
              {remembered === false && (
                <p className="agent-muted">{t("chatAgentSessionHint")}</p>
              )}
              <div
                className="agent-tabs"
                role="group"
                aria-label={t("chatAgentLibrary")}
              >
                {(["agents", "skills"] as const).map((v) => (
                  <button
                    type="button"
                    key={v}
                    aria-pressed={currentTab === v}
                    onClick={() => {
                      setCurrentTab(v);
                      setQuery("");
                      setError(undefined);
                    }}
                  >
                    <ActionIcon kind={v === "agents" ? "agent" : "book"} />
                    {t(v === "agents" ? "chatAgentsTab" : "chatSkillsTab")}
                  </button>
                ))}
              </div>
              <label className="agent-search">
                <ActionIcon kind="search" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("chatAgentSearch")}
                  aria-label={t("chatAgentSearch")}
                />
              </label>
              <div className="agent-create">
                <button
                  type="button"
                  className="chat-quiet"
                  onClick={currentTab === "agents" ? newAgent : newSkill}
                >
                  <ActionIcon kind="plus" />
                  {t(currentTab === "agents" ? "chatAgentNew" : "chatSkillNew")}
                </button>
                {filePicker}
                {isTauri() && (
                  <button
                    type="button"
                    className="chat-quiet agent-open-local"
                    onClick={() => {
                      setError(undefined);
                      setManualCopy(undefined);
                      setCopied(false);
                      setSourceView({
                        kind: currentTab === "skills" ? "skill" : "agent",
                        query: "",
                        source: "all",
                      });
                    }}
                  >
                    <ActionIcon kind="download" />
                    {t("chatLocalSources")}
                  </button>
                )}
                <details className="agent-import-help">
                  <summary>
                    {t(
                      currentTab === "skills"
                        ? "chatSkillFormat"
                        : "chatLocalHelpDetails",
                    )}
                  </summary>
                  <small>
                    {t(
                      currentTab === "skills"
                        ? "chatSkillImportHelp"
                        : "chatLocalFormat",
                    )}
                  </small>
                </details>
              </div>
              <div className="agent-list">
                {currentTab === "agents" ? (
                  <>
                    {!query && (
                      <button
                        type="button"
                        className="agent-none"
                        aria-pressed={!agent}
                        onClick={() => setAgent(undefined)}
                      >
                        {t("chatAgentNoAgent")}
                        {!agent && <ActionIcon kind="check" />}
                      </button>
                    )}
                    {all.agents.filter(matches).map((a) => (
                      <div className="agent-card" key={a.id}>
                        <button
                          type="button"
                          className="agent-card-select"
                          aria-pressed={agent === a.id}
                          onClick={() => {
                            setAgent(a.id);
                            setAssignModel(true);
                            setSkills([...a.skills]);
                          }}
                        >
                          <span className="agent-card-icon">
                            <ActionIcon kind="agent" />
                          </span>
                          <span className="agent-card-text">
                            <strong>{a.name}</strong>
                            <small>{a.description}</small>
                            {a.model && (
                              <small>{modelLabel(a.model, dir)}</small>
                            )}
                            {!!a.tools.length && (
                              <small className="agent-tool-hint">
                                {a.tools
                                  .map((name) => t(toolCopy[name][0]))
                                  .join(" · ")}
                              </small>
                            )}
                            <em>
                              {t(
                                isBuiltin(a.id)
                                  ? "chatAgentBuiltin"
                                  : "chatAgentCustom",
                              )}
                            </em>
                          </span>
                          {agent === a.id && <ActionIcon kind="check" />}
                        </button>
                        <div className="agent-card-actions">
                          {!isBuiltin(a.id) && (
                            <IconButton
                              icon="edit"
                              label={`${t("chatAgentEdit")} · ${a.name}`}
                              onClick={() => {
                                setEditor({ kind: "agent", item: a });
                                setError(undefined);
                              }}
                            />
                          )}
                          <IconButton
                            icon="copy"
                            label={`${t("chatAgentDuplicate")} · ${a.name}`}
                            onClick={() => duplicate("agent", a.id)}
                          />
                          {!isBuiltin(a.id) && (
                            <IconButton
                              icon="delete"
                              label={`${t("chatAgentDelete")} · ${a.name}`}
                              onClick={() => {
                                setRemoval({
                                  kind: "agent",
                                  id: a.id,
                                  name: a.name,
                                });
                                setError(undefined);
                              }}
                            />
                          )}
                        </div>
                      </div>
                    ))}
                    {!all.agents.some(matches) && (
                      <p className="agent-muted">{t("chatAgentEmpty")}</p>
                    )}
                  </>
                ) : (
                  <>
                    {all.skills.filter(matches).map((s) => (
                      <div className="agent-card" key={s.id}>
                        <button
                          type="button"
                          className="agent-card-select"
                          aria-pressed={skills.includes(s.id)}
                          disabled={
                            !skills.includes(s.id) &&
                            skills.length >= maxActiveSkills
                          }
                          onClick={() => toggleSkill(s.id)}
                        >
                          <span className="agent-card-icon">
                            <ActionIcon kind="book" />
                          </span>
                          <span className="agent-card-text">
                            <strong>{s.name}</strong>
                            <small>{s.description}</small>
                            <em>
                              {t(
                                isBuiltin(s.id)
                                  ? "chatAgentBuiltin"
                                  : "chatAgentCustom",
                              )}
                            </em>
                          </span>
                          {skills.includes(s.id) && <ActionIcon kind="check" />}
                        </button>
                        <div className="agent-card-actions">
                          <button
                            type="button"
                            className="agent-copy-skill"
                            aria-label={`${t("chatSkillCopy")} · ${s.name}`}
                            onClick={() => void copySkill(s)}
                          >
                            <ActionIcon kind="file" />
                            {t("chatSkillCopy")}
                          </button>
                          {!isBuiltin(s.id) && (
                            <IconButton
                              icon="edit"
                              label={`${t("chatSkillEdit")} · ${s.name}`}
                              onClick={() => {
                                setEditor({ kind: "skill", item: s });
                                setError(undefined);
                              }}
                            />
                          )}
                          <IconButton
                            icon="copy"
                            label={`${t("chatAgentDuplicate")} · ${s.name}`}
                            onClick={() => duplicate("skill", s.id)}
                          />
                          {!isBuiltin(s.id) && (
                            <IconButton
                              icon="delete"
                              label={`${t("chatAgentDelete")} · ${s.name}`}
                              onClick={() => {
                                setRemoval({
                                  kind: "skill",
                                  id: s.id,
                                  name: s.name,
                                });
                                setError(undefined);
                              }}
                            />
                          )}
                        </div>
                      </div>
                    ))}
                    {!all.skills.some(matches) && (
                      <p className="agent-muted">{t("chatAgentEmpty")}</p>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="agent-actions agent-footer">
              <button
                type="button"
                className="chat-quiet"
                onClick={() => apply(undefined, [])}
              >
                {t("chatAgentStandard")}
              </button>
              <button
                type="button"
                className="chat-primary"
                onClick={() =>
                  apply(agent, skills, assignModel ? "assigned" : undefined)
                }
              >
                {t("chatAgentApply")}
              </button>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
