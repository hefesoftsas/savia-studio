import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Bot, FileCode2, Play, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppLocale, useMessages } from "@/i18n/core";
import {
  applyDraftPatch,
  createDraftPatch,
  type DraftPatch,
} from "@savia/studio-shared/plugin-draft-diff";
import { applyVisualEdits, type VisualTarget } from "./plugin-visual-source";
import { readVisualSelection } from "./plugin-visual-preview";
import { visualMessages } from "./plugin-visual-messages";
import type { IdeFiles } from "./plugin-ide-project";

export type VisualPreparation = "staging" | "blank" | "invalid" | null;
type VisualCandidate = { files: IdeFiles; patch: DraftPatch };

export function PluginVisualInspector({
  draft,
  source,
  targets,
  session,
  frame,
  ready,
  locked,
  preparing,
  onPreparing,
  onStage,
  onTry,
  onAsk,
  onSource,
}: {
  draft: IdeFiles;
  source: IdeFiles;
  targets: VisualTarget[];
  session: string;
  frame: RefObject<HTMLIFrameElement | null>;
  ready: boolean;
  locked: boolean;
  preparing: VisualPreparation;
  onPreparing(value: VisualPreparation): void;
  onStage(candidate: VisualCandidate | null): void;
  onTry(): void;
  onAsk(target?: VisualTarget): void;
  onSource(target?: VisualTarget): void;
}) {
  const t = useMessages(visualMessages);
  const locale = useAppLocale();
  const [visible, setVisible] = useState<VisualTarget[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [miss, setMiss] = useState(false);
  const selected = miss
    ? undefined
    : (visible.find((item) => item.id === selectedId) ?? visible[0]);
  const [changes, setChanges] = useState<Record<string, string>>({});
  const error = preparing === "staging" ? null : preparing;
  const errorId = useId();
  const [bytes, setBytes] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const changed = targets.filter(({ id }) => Object.hasOwn(changes, id));
  const dirty = changed.length > 0;
  const callbacks = useRef({ onStage, onPreparing });
  callbacks.current = { onStage, onPreparing };

  function highlight(target: VisualTarget, scroll = false, text?: string) {
    frame.current?.contentWindow?.postMessage(
      {
        type: "savia-visual-highlight",
        session,
        id: target.id,
        scroll,
        ...(text === undefined ? {} : { editId: target.id, text }),
      },
      "*",
    );
  }
  function select(target: VisualTarget, scroll = false) {
    setMiss(false);
    setSelectedId(target.id);
    highlight(target, scroll);
  }
  useEffect(() => {
    if (!ready || locked) return;
    const pick = (event: MessageEvent) => {
      if (
        event.source &&
        event.source === frame.current?.contentWindow &&
        event.origin === "null" &&
        event.data?.type === "savia-visual-targets" &&
        event.data.session === session
      ) {
        const ids = event.data.ids;
        if (
          Array.isArray(ids) &&
          ids.length <= 80 &&
          ids.every((id) => typeof id === "string" && id.length <= 64)
        ) {
          const known = new Set(ids);
          setVisible((previous) => {
            const next = targets.filter((item) => known.has(item.id));
            return previous.length === next.length &&
              next.every((item, index) => item === previous[index])
              ? previous
              : next;
          });
        }
        return;
      }
      const target = readVisualSelection(
        event,
        frame.current?.contentWindow,
        session,
        visible,
      );
      if (target === null) {
        setMiss(true);
        frame.current?.contentWindow?.postMessage(
          { type: "savia-visual-highlight", session, id: null },
          "*",
        );
      }
      if (!target) return;
      select(target);
      input.current?.focus({ preventScroll: true });
      input.current?.scrollIntoView?.({ block: "nearest" });
      input.current?.select();
    };
    window.addEventListener("message", pick);
    frame.current?.contentWindow?.postMessage(
      { type: "savia-visual-highlight", session, list: true },
      "*",
    );
    return () => window.removeEventListener("message", pick);
  }, [session, ready, locked, targets, frame, visible]);
  useEffect(() => {
    if (ready && selected) highlight(selected);
  }, [session, ready, selected]);

  // The draft may already have a Runner proposal. Always create one cumulative
  // patch against the saved draft, keeping the inspector's input immutable.
  useEffect(() => {
    if (!Object.keys(changes).length) return;
    let active = true;
    if (Object.values(changes).some((value) => !value.trim())) return;
    const timer = window.setTimeout(async () => {
      try {
        const updated = applyVisualEdits(source, targets, changes);
        const patch = await createDraftPatch(draft, updated);
        if (!active) return;
        const files = await applyDraftPatch(draft, patch);
        if (!active) return;
        setBytes(new TextEncoder().encode(JSON.stringify(patch)).length);
        callbacks.current.onStage({ files, patch });
        callbacks.current.onPreparing(null);
      } catch {
        if (active) callbacks.current.onPreparing("invalid");
      }
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [changes, draft, source, targets]);

  function edit(next: Record<string, string>) {
    setBytes(null);
    setChanges(next);
    const pending = Object.keys(next).length > 0;
    onPreparing(
      !pending
        ? null
        : Object.values(next).some((value) => !value.trim())
          ? "blank"
          : "staging",
    );
    if (!pending) onStage(null);
  }
  function revert() {
    for (const target of changed) highlight(target, false, target.text);
    if (selected) highlight(selected);
    edit({});
  }
  const label = (target: VisualTarget) =>
    t(
      target.tag === "button"
        ? "button"
        : /^h[1-6]$/.test(target.tag)
          ? "heading"
          : target.tag === "p"
            ? "description"
            : "label",
    );
  const location = (file: string, line: number) =>
    t("location", { file: file.split("/").at(-1) ?? file, line });

  return (
    <aside className="plugin-visual-inspector" aria-label={t("editText")}>
      <div className="plugin-visual-fields" data-selected={!!selected}>
        <h3>{t("editText")}</h3>
        <p
          role="status"
          className={
            selected && !miss ? "plugin-visual-instructions" : undefined
          }
        >
          {t(
            !ready
              ? "checking"
              : !visible.length
                ? "noTargets"
                : miss
                  ? "notEditable"
                  : "select",
          )}
        </p>
        {visible.length > 0 && (
          <label>
            <span>{t("element")}</span>
            <select
              aria-label={t("element")}
              value={selected?.id ?? ""}
              disabled={locked || !ready}
              onChange={(event) => {
                const next = visible.find(
                  (item) => item.id === event.target.value,
                );
                if (next) select(next, true);
              }}
            >
              {!selected && (
                <option disabled value="">
                  {t("choose")}
                </option>
              )}
              {visible.map((item) => (
                <option key={item.id} value={item.id}>
                  {label(item)} · {(changes[item.id] || item.text).slice(0, 60)}
                </option>
              ))}
            </select>
          </label>
        )}
        {selected && (
          <>
            <label>
              <span>{t("text")}</span>
              <textarea
                aria-label={t("text")}
                rows={2}
                maxLength={500}
                ref={input}
                aria-invalid={
                  error === "invalid" ||
                  (error === "blank" &&
                    !changes[selected.id]?.trim() &&
                    selected.id in changes)
                }
                aria-describedby={error ? errorId : undefined}
                disabled={locked || !ready}
                value={changes[selected.id] ?? selected.text}
                onChange={(event) => {
                  const value = event.target.value;
                  const next = { ...changes };
                  if (value === selected.text) delete next[selected.id];
                  else next[selected.id] = value;
                  highlight(selected, false, value);
                  edit(next);
                }}
              />
            </label>
            <button
              type="button"
              className="plugin-visual-source"
              title={selected.file}
              disabled={locked || !!preparing}
              onClick={() => onSource(selected)}
            >
              <FileCode2 aria-hidden="true" />
              <span>
                {location(selected.file, selected.line)}
                {selected.property && " · config." + selected.property}
              </span>
            </button>
            {selected.renderFile !== selected.file && (
              <p title={selected.renderFile}>
                {t("rendered", {
                  file:
                    selected.renderFile.split("/").at(-1) ??
                    selected.renderFile,
                  line: selected.renderLine,
                })}
              </p>
            )}
          </>
        )}
        {dirty ? (
          <div className="plugin-visual-review">
            <div aria-live="polite">
              {error ? (
                <p id={errorId} className="plugin-ide-error" role="alert">
                  {t(error)}
                </p>
              ) : (
                <strong>
                  {bytes === null
                    ? t("staging")
                    : t("diffSize", { bytes: bytes.toLocaleString(locale) })}
                </strong>
              )}
            </div>
            {changed.map((item) => (
              <div key={item.id} className="plugin-visual-lines">
                <del>− {item.text}</del>
                <ins>+ {changes[item.id]}</ins>
              </div>
            ))}
          </div>
        ) : (
          selected && <p>{t("direct")}</p>
        )}
      </div>
      <div className="plugin-visual-actions">
        {dirty ? (
          <>
            <Button
              type="button"
              size="sm"
              disabled={locked || !!preparing || !ready}
              onClick={onTry}
            >
              <Play />
              {t("testEdits")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={revert}
            >
              <Undo2 />
              {t("discardEdits")}
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={locked || !ready}
              onClick={() => onAsk(selected)}
            >
              <Bot />
              {t("request")}
            </Button>
            {!selected && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={locked}
                onClick={() => onSource()}
              >
                <FileCode2 />
                {t("source")}
              </Button>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
