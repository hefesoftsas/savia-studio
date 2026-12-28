import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { ActionIcon } from "../action-icon";
import { type MessageKey } from "../i18n";
import {
  agentModels,
  modelNames,
  transcriptionModels,
  type RunnerModels,
} from "../runner-models";
import {
  go,
  isRunnerChoice,
  modelLabel,
  modelName,
  type Directory,
} from "./catalog";
import {
  fileTypes,
  prepareImport,
  readAttachment,
  type ImportFile,
} from "./attachments";
import {
  maxFiles,
  maxInput,
  type Attachment,
  type ChatModel,
  type Configuration,
  type Prompt,
  type Thread,
} from "./conversation";
import { chatIssue } from "./transport";
import { IconButton, Sheet, issueText, type Translator } from "./ui";

export type Draft = {
  text: string;
  attachments: Attachment[];
  compare?: ChatModel;
  editing?: Prompt;
};

export function FileView({ file }: { file: Attachment }) {
  return (
    <div className="chat-file-preview">
      <b>{file.name}</b>
      {file.kind === "image" ? (
        <img src={file.content} alt={file.name} />
      ) : (
        <>
          {file.source && <small>{modelNames[file.source]}</small>}
          <div dir="auto" className="chat-plain" tabIndex={0}>
            {file.content}
          </div>
        </>
      )}
    </div>
  );
}

function ImportReview({
  item,
  goReady,
  thread,
  t,
  close,
  attach,
}: {
  item: ImportFile;
  goReady: boolean;
  thread: Thread;
  t: Translator;
  close: () => void;
  attach: (file: Attachment) => void;
}) {
  const [pdf, setPdf] = useState<RunnerModels["agent"] | "">(
    isRunnerChoice(thread.settings.model) ? thread.settings.model : "",
  );
  const [audio, setAudio] = useState(thread.settings.transcription);
  const [review, setReview] = useState<Attachment>();
  const [error, setError] = useState<MessageKey>();
  const [busy, setBusy] = useState(false);
  const read = async () => {
    if (!goReady || (item.kind === "pdf" && !pdf)) return;
    setBusy(true);
    setError(undefined);
    try {
      setReview(
        await prepareImport(item, thread.id, {
          ...thread.settings,
          model: pdf || thread.settings.model,
          transcription: audio,
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error && err.message === "CHAT_FILE_EMPTY"
          ? "chatFileEmpty"
          : issueText[chatIssue(err)],
      );
    } finally {
      setBusy(false);
    }
  };
  const action = t(item.kind === "audio" ? "chatTranscribe" : "chatExtract");
  return (
    <Sheet title={action} t={t} close={close} busy={busy}>
      {review ? (
        <FileView file={review} />
      ) : (
        <div className="chat-form">
          <b>{item.name}</b>
          <p>{t(goReady ? "chatGoImport" : "chatGoImportOff")}</p>
          {item.kind === "audio" ? (
            <>
              <label>
                {t("Runner audio model")}
                <select
                  disabled={busy}
                  value={audio}
                  onChange={(e) =>
                    setAudio(e.target.value as Configuration["transcription"])
                  }
                >
                  {transcriptionModels.map((model) => (
                    <option key={model} value={model}>
                      {modelNames[model]}
                    </option>
                  ))}
                </select>
              </label>
              <p className="chat-caption">{t("Runner audio capability")}</p>
            </>
          ) : (
            <>
              <label>
                {t("chatChoosePdf")}
                <select
                  value={pdf}
                  disabled={busy || !goReady}
                  onChange={(e) =>
                    setPdf(e.target.value as RunnerModels["agent"] | "")
                  }
                >
                  <option disabled value="">
                    {t("chatChoose")}
                  </option>
                  {agentModels.map((m) => (
                    <option key={m} value={m}>
                      {modelNames[m]}
                    </option>
                  ))}
                </select>
              </label>
              <p className="chat-caption">{t("chatPdfHint")}</p>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="chat-error">
          {t(error)}
        </p>
      )}
      <div className="chat-actions">
        <button
          type="button"
          className="chat-quiet"
          onClick={close}
          disabled={busy}
        >
          {t("chatCancel")}
        </button>
        <button
          type="button"
          className="chat-primary"
          disabled={
            busy || (!review && (!goReady || (item.kind === "pdf" && !pdf)))
          }
          onClick={() => (review ? attach(review) : void read())}
        >
          {busy ? t("chatPreparing") : review ? t("chatAddText") : action}
        </button>
      </div>
    </Sheet>
  );
}

const fileIssues: Record<string, MessageKey> = {
  CHAT_FILE_TOO_LARGE: "chatFileSize",
  CHAT_FILE_UNSUPPORTED: "chatFileUnsupported",
  CHAT_FILE_INVALID: "chatFileInvalid",
};

export function Composer({
  controls,
  t,
  dir,
  thread,
  draft,
  change,
  active,
  stop,
  stopping,
  ready,
  send,
  cancelEdit,
  editor,
  openFile,
  showModelSettings,
  showTemplates,
}: {
  t: Translator;
  thread: Thread;
  dir: Directory;
  draft: Draft;
  change: (draft: Draft) => void;
  active: boolean;
  stop: () => void;
  stopping: boolean;
  ready: boolean;
  send: () => void;
  cancelEdit: () => void;
  editor: RefObject<HTMLTextAreaElement | null>;
  openFile: (file: Attachment) => void;
  showModelSettings: () => void;
  showTemplates: () => void;
  controls: ReactNode;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [imports, setImports] = useState<ImportFile[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<MessageKey>();
  const draftRef = useRef(draft);
  useLayoutEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const add = (newFiles: Attachment[]) => {
    const previous = draftRef.current;
    change({
      ...previous,
      attachments: [...previous.attachments, ...newFiles],
    });
  };
  const load = async (files: File[]) => {
    if (!files.length || reading || imports.length) return;
    if (draft.attachments.length + files.length > maxFiles) {
      setError("chatTooManyFiles");
      return;
    }
    setError(undefined);
    setReading(true);
    try {
      const pending: ImportFile[] = [];
      const direct: Attachment[] = [];
      for (const file of files) {
        const value = await readAttachment(file);
        if ("file" in value) pending.push(value);
        else direct.push(value);
      }
      if (direct.length) add(direct);
      setImports(pending);
    } catch (err) {
      setError(
        (err instanceof Error && fileIssues[err.message]) || "chatFileInvalid",
      );
    } finally {
      setReading(false);
    }
  };
  const resize = () => {
    if (!editor.current) return;
    editor.current.style.height = "auto";
    editor.current.style.height = editor.current.scrollHeight + "px";
  };
  useLayoutEffect(resize, [editor, draft.text, draft.editing, thread.id]);
  useEffect(() => {
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const valid =
    !!(draft.text.trim() || draft.attachments.length) &&
    draft.text.length <= maxInput &&
    ready &&
    !reading &&
    !imports.length;
  const name = modelName(thread.settings.model, dir);
  const placeholder = t("chatPlaceholder") + " " + name;
  const [dragging, setDragging] = useState(false);
  return (
    <div className="chat-compose-zone">
      {imports.length > 0 && (
        <ImportReview
          key={imports.length}
          item={imports[0]}
          goReady={!!dir.providers.find((p) => p.kind === go)?.connected}
          t={t}
          thread={thread}
          close={() => setImports((list) => list.slice(1))}
          attach={(value) => {
            add([value]);
            setImports((list) => list.slice(1));
          }}
        />
      )}
      {error && (
        <div role="alert" className="chat-error chat-alert">
          {t(error)}
          <IconButton
            label={t("chatClose")}
            icon="close"
            onClick={() => setError(undefined)}
          />
        </div>
      )}
      <form
        className={"chat-composer" + (dragging ? " is-dragging" : "")}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !active) {
            setError(undefined);
            send();
          }
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(e) => {
          if (!(
            e.relatedTarget instanceof Node &&
            e.currentTarget.contains(e.relatedTarget)
          ))
            setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void load(Array.from(e.dataTransfer.files));
        }}
      >
        {draft.editing && (
          <div className="chat-context-bar">
            <ActionIcon kind="edit" />
            <span>{t("chatEditing")}</span>
            <IconButton
              icon="close"
              label={t("Cancel editing")}
              onClick={cancelEdit}
            />
          </div>
        )}
        {draft.compare && (
          <div className="chat-context-bar" title={t("chatCompareHelp")}>
            <ActionIcon kind="compare" />
            <span>
              {modelLabel(draft.compare, dir)} · {t("chatCompareNotice")}
            </span>
            <IconButton
              icon="close"
              label={t("chatCompareRemove")}
              onClick={() => change({ ...draft, compare: undefined })}
            />
          </div>
        )}
        {draft.attachments.length > 0 && (
          <div className="chat-files">
            {draft.attachments.map((file, index) => (
              <div key={index} className="chat-chip">
                <button
                  type="button"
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
                <IconButton
                  label={t("chatRemoveFile") + " · " + file.name}
                  icon="close"
                  onClick={() =>
                    change({
                      ...draft,
                      attachments: draft.attachments.filter(
                        (_, i) => i !== index,
                      ),
                    })
                  }
                />
              </div>
            ))}
          </div>
        )}
        {controls}
        <textarea
          ref={editor}
          rows={1}
          maxLength={maxInput}
          dir="auto"
          aria-label={placeholder}
          placeholder={
            name.length > 42
              ? t("chatPlaceholder") +
                " " +
                Array.from(name).slice(0, 39).join("") +
                "…"
              : placeholder
          }
          value={draft.text}
          onChange={(e) => change({ ...draft, text: e.target.value })}
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault();
              void load(Array.from(e.clipboardData.files));
            }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape" && draft.editing) {
              e.preventDefault();
              cancelEdit();
            }
            if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.repeat) {
              e.preventDefault();
              if (valid && !active) {
                setError(undefined);
                send();
              }
            }
          }}
        />
        <div className="chat-compose-actions">
          <input
            hidden
            type="file"
            multiple
            accept={fileTypes}
            ref={fileInput}
            onChange={(e) => {
              void load(Array.from(e.target.files ?? []));
              e.currentTarget.value = "";
            }}
          />
          <IconButton
            label={t("chatAttach")}
            title={t("chatAttach") + " · " + t("chatFileHint")}
            icon="attach"
            disabled={reading || draft.attachments.length >= maxFiles}
            onClick={() => fileInput.current?.click()}
          />
          <IconButton
            label={t("chatSettings")}
            icon="tune"
            onClick={showModelSettings}
          />
          <IconButton
            label={t("chatTemplates")}
            icon="book"
            onClick={showTemplates}
          />
          {reading && (
            <span role="status" className="chat-caption">
              {t("chatPreparing")}
            </span>
          )}
          {active ? (
            <IconButton
              className="chat-send"
              icon="stop"
              label={t(stopping ? "chatStopping" : "chatStop")}
              disabled={stopping}
              onClick={stop}
            />
          ) : (
            <IconButton
              className="chat-send"
              icon="send"
              label={t(draft.compare ? "chatCompareSubmit" : "chatSend")}
              disabled={!valid}
              type="submit"
            />
          )}
        </div>
      </form>
    </div>
  );
}
