import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { ArrowUpLeft, Bot, FileCode2, Play, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppLocale, useMessages } from "@/i18n/core";
import {
  applyDraftPatch,
  createDraftPatch,
  type DraftPatch,
} from "@savia/studio-shared/plugin-draft-diff";
import {
  applyVisualEdits,
  type VisualStyle,
  type VisualStructureEdit,
  type VisualTarget,
} from "./plugin-visual-source";
import {
  VisualStyleControls,
  VisualStructureControls,
} from "./plugin-visual-controls";
import { readVisualMove, readVisualSelection } from "./plugin-visual-preview";
import { visualMessages } from "./plugin-visual-messages";
import type { IdeFiles } from "./plugin-ide-project";

// The frame lists targets in document order. Count child targets when
// choosing the next selection after moving or duplicating an entire block.
function nextSelection(
  visible: VisualTarget[],
  operation: VisualStructureEdit,
) {
  const index = (id: string) =>
    Math.max(
      0,
      visible.findIndex((item) => item.id === id),
    );
  const size = (id: string) => {
    const included = new Set([id]);
    for (const node of visible)
      if (node.parentId && included.has(node.parentId)) included.add(node.id);
    return included.size;
  };
  const start = index(operation.id);
  if (operation.kind === "duplicate") return start + size(operation.id);
  if (operation.kind !== "move") return start;
  const to = index(operation.to);
  return (
    to +
    (operation.position === "after" ? size(operation.to) : 0) -
    (start < to ? size(operation.id) : 0)
  );
}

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
  layoutChanged,
  initialIndex,
  onReset,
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
  onStage(candidate: VisualCandidate | null, nextIndex?: number): void;
  layoutChanged: boolean;
  initialIndex?: number;
  onReset(): void;
  onTry(): void;
  onAsk(target?: VisualTarget): void;
  onSource(target?: VisualTarget): void;
}) {
  const t = useMessages(visualMessages);
  const locale = useAppLocale();
  const [visible, setVisible] = useState<VisualTarget[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [miss, setMiss] = useState(false);
  const [move, setMove] = useState<Extract<
    VisualStructureEdit,
    { kind: "move" }
  > | null>(null);
  const [operation, setOperation] = useState<VisualStructureEdit | null>(null);
  const [styles, setStyles] = useState<Record<string, VisualStyle>>({});
  const selected = miss
    ? undefined
    : (visible.find((item) => item.id === selectedId) ??
      (initialIndex !== undefined
        ? visible[Math.min(visible.length - 1, initialIndex)]
        : undefined) ??
      visible.find((item) => item.textEditable !== false) ??
      visible[0]);
  const [changes, setChanges] = useState<Record<string, string>>({});
  const error = preparing === "staging" ? null : preparing;
  const errorId = useId();
  const [bytes, setBytes] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const changed = targets.filter(({ id }) => Object.hasOwn(changes, id));
  const dirty =
    changed.length > 0 || !!Object.keys(styles).length || !!operation;
  const hasChanges = dirty || layoutChanged;
  const callbacks = useRef({ onStage, onPreparing });
  callbacks.current = { onStage, onPreparing };

  function highlight(
    target: VisualTarget,
    scroll = false,
    text?: string,
    style?: VisualStyle,
  ) {
    frame.current?.contentWindow?.postMessage(
      {
        type: "savia-visual-highlight",
        session,
        id: target.id,
        scroll,
        ...(text === undefined && !style
          ? {}
          : { editId: target.id, text, style }),
      },
      "*",
    );
  }
  function select(target: VisualTarget, scroll = false) {
    setMove(null);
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
          const known = new Map(targets.map((item) => [item.id, item]));
          setVisible((previous) => {
            const next = [...new Set<string>(ids)]
              .map((id) => known.get(id))
              .filter((item): item is VisualTarget => !!item);
            return previous.length === next.length &&
              next.every((item, index) => item === previous[index])
              ? previous
              : next;
          });
        }
        return;
      }
      const action = readVisualMove(
        event,
        frame.current?.contentWindow,
        session,
        visible,
      );
      if (action) {
        setMove(action);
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
      if (target.textEditable === false) return;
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
    if (!dirty) return;
    let active = true;
    if (Object.values(changes).some((value) => !value.trim())) return;
    const timer = window.setTimeout(
      async () => {
        try {
          const updated = applyVisualEdits(
            source,
            targets,
            changes,
            styles,
            operation ?? undefined,
          );
          const patch = await createDraftPatch(draft, updated);
          if (!active) return;
          const files = await applyDraftPatch(draft, patch);
          if (!active) return;
          setBytes(new TextEncoder().encode(JSON.stringify(patch)).length);
          const nextIndex = operation
            ? nextSelection(visible, operation)
            : undefined;
          callbacks.current.onPreparing(null);
          callbacks.current.onStage({ files, patch }, nextIndex);
        } catch {
          if (active) callbacks.current.onPreparing("invalid");
        }
      },
      operation ? 0 : 200,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [changes, styles, operation, draft, source, targets]);

  function edit(next: Record<string, string>, nextStyles = styles) {
    setBytes(null);
    setChanges(next);
    setStyles(nextStyles);
    const pending =
      Object.keys(next).length > 0 || !!Object.keys(nextStyles).length;
    onPreparing(
      !pending
        ? null
        : Object.values(next).some((value) => !value.trim())
          ? "blank"
          : "staging",
    );
    if (!pending) onStage(null);
  }
  function restructure(next: VisualStructureEdit) {
    if (locked || !!preparing || !ready || operation) return;
    setBytes(null);
    setMove(null);
    onPreparing("staging");
    setOperation(next);
  }
  function revert() {
    setMove(null);
    if (layoutChanged) return onReset();
    setOperation(null);
    for (const target of targets)
      if (styles[target.id]) highlight(target, false, undefined, {});
    for (const target of changed) highlight(target, false, target.text);
    if (selected) highlight(selected);
    edit({}, {});
  }
  const label = (target: VisualTarget) =>
    t(
      target.tag === "table"
        ? "table"
        : target.textEditable === false
          ? "component"
          : target.tag === "button"
            ? "button"
            : /^h[1-6]$/.test(target.tag)
              ? "heading"
              : target.tag === "p"
                ? "description"
                : "label",
    );
  const caption = (item: VisualTarget) => {
    if (item.textEditable === false) {
      if (item.tag === "table") return t("table");
      const child = visible.find(
        (node) => node.parentId === item.id && node.textEditable !== false,
      );
      const context = child
        ? (changes[child.id] ?? child.text).slice(0, 35)
        : String(item.line);
      return item.tag + " · " + context;
    }
    return label(item) + " · " + (changes[item.id] || item.text).slice(0, 60);
  };
  const parent = visible.find((item) => item.id === selected?.parentId);
  const from = visible.find((item) => item.id === move?.id);
  const destination = visible.find((item) => item.id === move?.to);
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
          <label className="plugin-visual-selection">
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
                  {caption(item)}
                </option>
              ))}
            </select>
          </label>
        )}
        {parent && (
          <button
            type="button"
            className="plugin-visual-source"
            disabled={locked || !ready}
            onClick={() => select(parent, true)}
          >
            <ArrowUpLeft aria-hidden="true" />
            {t("parentElement", { name: caption(parent) })}
          </button>
        )}
        {move && from && destination && (
          <div className="plugin-visual-actions" role="group">
            <Button
              type="button"
              size="sm"
              disabled={locked || !!preparing}
              onClick={() => restructure(move)}
            >
              {t("confirmMove", {
                item: caption(from).slice(0, 40),
                where: t(move.position),
                target: caption(destination).slice(0, 40),
              })}
            </Button>
            <button type="button" onClick={() => setMove(null)}>
              {t("cancelMove")}
            </button>
          </div>
        )}
        {selected && (
          <>
            {selected.textEditable !== false && (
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
                  disabled={locked || !ready || !!operation}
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
            )}
            {selected.style && (
              <VisualStyleControls
                key={selected.id}
                target={selected}
                changes={styles[selected.id] ?? {}}
                disabled={locked || !ready || !!operation}
                onChange={(value) => {
                  const next = { ...styles };
                  if (Object.keys(value).length) next[selected.id] = value;
                  else delete next[selected.id];
                  highlight(selected, false, undefined, value);
                  edit(changes, next);
                }}
              />
            )}
            <VisualStructureControls
              selected={selected}
              visible={visible}
              label={caption}
              onSelect={(item) => select(item, true)}
              disabled={locked || !ready || !!preparing || !!operation}
              onChange={restructure}
            />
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
              <button
                type="button"
                className="plugin-visual-source"
                title={selected.renderFile}
                disabled={locked || !!preparing}
                onClick={() =>
                  onSource({
                    ...selected,
                    file: selected.renderFile,
                    line: selected.renderLine,
                  })
                }
              >
                <FileCode2 aria-hidden="true" />
                {t("styleSource", {
                  file: location(selected.renderFile, selected.renderLine),
                })}
              </button>
            )}
          </>
        )}
        {hasChanges ? (
          <div className="plugin-visual-review">
            <div aria-live="polite">
              {error ? (
                <p id={errorId} className="plugin-ide-error" role="alert">
                  {t(error)}
                </p>
              ) : (
                <strong>
                  {bytes === null
                    ? t(dirty ? "staging" : "additions")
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
      <div className="plugin-visual-actions" data-dirty={hasChanges}>
        {hasChanges ? (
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
              title={t("discardEdits")}
              aria-label={t("discardEdits")}
              className="plugin-visual-discard"
            >
              <Undo2 />
            </Button>
          </>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant={hasChanges ? "ghost" : "outline"}
          disabled={locked || !ready || !!preparing}
          onClick={() => onAsk(selected)}
          title={t("request")}
          aria-label={t("request")}
        >
          <Bot />
          <span>{t("request")}</span>
        </Button>
        {!selected && !hasChanges && (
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
      </div>
    </aside>
  );
}
