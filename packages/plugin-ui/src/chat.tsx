import {
  useState,
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type Ref,
} from "react";
import "./chat.css";
import { usePhoneLayout } from "./phone-layout";
import { useWorkbenchMessages } from "./localization";

type Slot = { children?: ReactNode; className?: string };

export function Chat({
  children,
  className = "",
  label,
}: Slot & { label: string }) {
  return (
    <section className={"sv-chat " + className} aria-label={label}>
      {children}
    </section>
  );
}

export function ChatLog({
  children,
  className = "",
  label,
  conversationId,
  empty,
  status,
}: Slot & {
  label: string;
  conversationId: string;
  empty?: ReactNode;
  status?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    follow.current = true;
  }, [conversationId]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  });
  return (
    <div
      ref={ref}
      className={"sv-chat-log " + className}
      role="log"
      aria-label={label}
      onScroll={(e) => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 48;
      }}
    >
      {children ?? empty}
      {status && <div role="status">{status}</div>}
    </div>
  );
}

export function ChatMessage({
  role,
  label,
  children,
  className = "",
  actions,
}: Slot & {
  role: "user" | "assistant";
  label: string;
  actions?: ReactNode;
}) {
  const Tag = role === "user" ? "p" : "div";
  return (
    <>
      <Tag className={"sv-chat-message sv-chat-" + role + " " + className}>
        <strong>{label}</strong>
        {children}
      </Tag>
      {actions}
    </>
  );
}

export type ChatComposerProps = Slot & {
  value: string;
  onChange: (text: string) => void;
  onSend: (text: string) => void | Promise<void>;
  label: string;
  sendLabel: string;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  sendDisabled?: boolean;
  inputRef?: Ref<HTMLTextAreaElement>;
  sendClassName?: string;
};

export function ChatComposer({
  value,
  onChange,
  onSend,
  label,
  sendLabel,
  placeholder,
  maxLength,
  disabled,
  sendDisabled,
  inputRef,
  children,
  className = "",
  sendClassName = "",
}: ChatComposerProps) {
  const phone = usePhoneLayout();
  const locked = useRef(false);
  const blocked =
    disabled ||
    sendDisabled ||
    !value.trim() ||
    (maxLength !== undefined && value.length > maxLength);
  async function submit() {
    if (blocked || locked.current) return;
    locked.current = true;
    try {
      await onSend(value.trim());
    } finally {
      locked.current = false;
    }
  }
  return (
    <div className={"sv-chat-composer " + className}>
      <textarea
        ref={inputRef}
        aria-label={label}
        rows={1}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (
            phone ||
            e.key !== "Enter" ||
            e.shiftKey ||
            e.nativeEvent.isComposing ||
            e.nativeEvent.keyCode === 229
          )
            return;
          e.preventDefault();
          if (!e.repeat) void submit();
        }}
      />
      {children}
      <div className={"sv-chat-send " + sendClassName}>
        {maxLength !== undefined && value.length >= maxLength * 0.9 && (
          <small>
            {value.length} / {maxLength}
          </small>
        )}
        <button
          type="button"
          title={sendLabel}
          disabled={blocked}
          onClick={() => void submit()}
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 20V4m-7 7 7-7 7 7" />
          </svg>
          <span>{sendLabel}</span>
        </button>
      </div>
    </div>
  );
}

export function ChatAttachment({
  label,
  title,
  accept,
  multiple = true,
  disabled,
  onFiles,
  className = "",
}: {
  label: string;
  title?: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
  className?: string;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        hidden
        type="file"
        ref={picker}
        disabled={disabled}
        multiple={multiple}
        accept={accept}
        aria-label={title ?? label}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
      <button
        type="button"
        className={"sv-chat-attach " + className}
        disabled={disabled}
        title={title ?? label}
        onClick={() => picker.current?.click()}
      >
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <path d="M21 11 12 20a6 6 0 0 1-8.5-8.5L13 2a4 4 0 0 1 5.7 5.7L9.2 17.2a2 2 0 0 1-2.8-2.8L16 5" />
        </svg>
        {label}
      </button>
    </>
  );
}

/** Keeps the recording session scoped to the mounted composer. */
export function ChatVoiceButton({
  record,
  onVoice,
  onError,
  disabled,
  label,
  className,
}: {
  record: (signal: AbortSignal) => Promise<File | null>;
  onVoice: (file: File) => void | Promise<void>;
  onError: (error: Error) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  const t = useWorkbenchMessages();
  const session = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => session.current?.abort(), []);
  async function start() {
    if (disabled || session.current) return;
    const controller = new AbortController();
    session.current = controller;
    try {
      const note = await record(controller.signal);
      if (note && !controller.signal.aborted) await onVoice(note);
    } catch (error) {
      if (!controller.signal.aborted)
        onError(
          error instanceof Error ? error : new Error("No se pudo grabar."),
        );
    } finally {
      session.current = null;
    }
  }
  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      onClick={() => void start()}
    >
      {label ?? t("Grabar audio")}
    </button>
  );
}

// Treat assistant output as plain text, never as markup or field definitions.
export function chatQuestions(message: string): string[] {
  const result = new Set<string>();
  let fence = "";
  for (const raw of message.split(/\r?\n/)) {
    const marker = raw.trimStart().match(/^(```|~~~)/)?.[1];
    if (marker) {
      if (!fence || marker === fence) fence = fence ? "" : marker;
      continue;
    }
    if (fence || /^\s*>/.test(raw)) continue;
    const line = raw
      .trim()
      .replace(/\*\*|__|`/g, "")
      .replace(/^#{1,6}\s+/, "");
    const item = line.replace(/^(?:\d{1,3}[.)]|[-+*•])\s+/, "");
    if (item !== line && /¿[^?]+\?/.test(item)) {
      // Keep follow-up prompts and instructions in the same numbered item together.
      result.add(item);
    } else {
      for (const question of item.match(/¿[^¿?]+\?/g) ?? [])
        result.add(question);
    }
  }
  return [...result];
}

export type ChatQuestionFormProps = {
  message?: string;
  questions?: readonly string[];
  voice?: {
    record: (signal: AbortSignal) => Promise<File | null>;
    transcribe: (
      file: File,
      approved: boolean,
      signal: AbortSignal,
    ) => Promise<{ notice: string } | { text: string }>;
  };
  draft?: string;
  maxLength?: number;
  disabled?: boolean;
  draftLabel?: string;
  onDraft: (draft: string) => void;
};

export function ChatQuestionForm(props: ChatQuestionFormProps) {
  const prompts = props.questions ?? chatQuestions(props.message ?? "");
  if (!prompts.length) return null;
  return (
    <QuestionDialog
      key={JSON.stringify(prompts)}
      {...props}
      prompts={prompts}
    />
  );
}

function QuestionDialog({
  prompts,
  voice,
  draft = "",
  maxLength,
  disabled,
  draftLabel,
  onDraft,
}: ChatQuestionFormProps & { prompts: readonly string[] }) {
  const t = useWorkbenchMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    let frame = 0;
    // Scroll just the question list. Scrolling the frame can pan the host page
    // again as the keyboard changes the available viewport height.
    const reveal = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (!(field instanceof HTMLTextAreaElement) || !body.contains(field))
          return;
        const bounds = body.getBoundingClientRect();
        const input = field.getBoundingClientRect();
        const label = field.closest("label")?.getBoundingClientRect();
        const top =
          label && label.height + 16 <= bounds.height ? label.top : input.top;
        if (input.bottom > bounds.bottom - 8 || top < bounds.top + 8)
          body.scrollTop +=
            (top + input.bottom - bounds.top - bounds.bottom) / 2;
      });
    };
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(reveal) : null;
    observer?.observe(body);
    body.addEventListener("focusin", reveal);
    window.addEventListener("resize", reveal);
    return () => {
      observer?.disconnect();
      body.removeEventListener("focusin", reveal);
      window.removeEventListener("resize", reveal);
      cancelAnimationFrame(frame);
    };
  }, []);
  const title = useId();
  const [answers, setAnswers] = useState<string[]>([]);
  type Clip = { index: number; file?: File; notice?: string; error?: string };
  const [clip, setClip] = useState<Clip>();
  const session = useRef<AbortController | null>(null);
  function discard() {
    session.current?.abort();
    session.current = null;
    setClip(undefined);
  }
  useLayoutEffect(() => () => session.current?.abort(), []);
  async function dictate(index: number, previous?: File, approved = false) {
    if (!voice || disabled || session.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    session.current = controller;
    let file = previous;
    setClip({ index, file });
    try {
      if (!file) file = (await voice.record(signal)) ?? undefined;
      if (signal.aborted) return;
      if (!file) {
        setClip(undefined);
        return;
      }
      setClip({ index, file });
      const result = await voice.transcribe(file, approved, signal);
      if (signal.aborted) return;
      if ("notice" in result) {
        setClip({ index, file, notice: result.notice });
        return;
      }
      const text = result.text.trim();
      if (!text) throw Error("No se detectó voz.");
      setAnswers((old) => {
        const next = old.slice();
        next[index] = [next[index]?.trimEnd(), text].filter(Boolean).join(" ");
        return next;
      });
      setClip(undefined);
    } catch (error) {
      if (!signal.aborted)
        setClip({
          index,
          file,
          error:
            error instanceof Error
              ? error.message
              : "No se pudo procesar el audio.",
        });
    } finally {
      if (session.current === controller) session.current = null;
    }
  }
  const completed = prompts.flatMap((prompt, i) => {
    const answer = answers[i]?.trim();
    return answer ? [prompt + "\n" + answer] : [];
  });
  const result = [draft.trimEnd(), ...completed].filter(Boolean).join("\n\n");
  const excess = maxLength === undefined ? 0 : result.length - maxLength;
  return (
    <>
      <button
        type="button"
        className="sv-questions-open"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => dialog.current?.showModal()}
      >
        {prompts.length === 1
          ? t("Responder pregunta")
          : t("Responder preguntas")}{" "}
        · {prompts.length}
      </button>
      <dialog
        ref={dialog}
        onClose={discard}
        aria-labelledby={title}
        className="sv-questions"
      >
        <header>
          <strong id={title}>{t("Responder preguntas")}</strong>
          <span>
            {t("%{count} de %{total}", {
              count: completed.length,
              total: prompts.length,
            })}
          </span>
        </header>
        <div ref={bodyRef} className="sv-questions-body">
          <p>
            {t(
              "Responde las que quieras. Podrás revisar el mensaje antes de enviarlo.",
            )}
          </p>
          {prompts.map((prompt, i) => (
            <div key={i}>
              <div className="sv-answer-field">
                <label>
                  <span>
                    {i + 1}. {prompt}
                  </span>
                  <textarea
                    rows={2}
                    placeholder={t("Tu respuesta")}
                    value={answers[i] ?? ""}
                    onChange={(e) => {
                      const value = e.currentTarget.value;
                      setAnswers((old) => {
                        const next = old.slice();
                        next[i] = value;
                        return next;
                      });
                    }}
                  />
                </label>
                {voice && (
                  <button
                    type="button"
                    className="sv-answer-mic"
                    aria-label={t("Grabar respuesta %{number}", {
                      number: i + 1,
                    })}
                    title={t("Grabar respuesta")}
                    disabled={disabled || !!clip}
                    onClick={() => void dictate(i)}
                  >
                    <svg
                      aria-hidden="true"
                      width="19"
                      height="19"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    >
                      <rect x="9" y="2" width="6" height="13" rx="3" />
                      <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6" />
                    </svg>
                  </button>
                )}
              </div>
              {clip?.index === i && (
                <div className="sv-answer-status">
                  <span role={clip.error ? "alert" : "status"}>
                    {clip.error ||
                      clip.notice ||
                      (clip.file ? t("Transcribiendo…") : t("Grabando…"))}
                  </span>
                  {clip.file && (clip.notice || clip.error) && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => void dictate(i, clip.file, !!clip.notice)}
                    >
                      {clip.notice
                        ? t("Autorizar y transcribir")
                        : t("Reintentar")}
                    </button>
                  )}
                  <button type="button" onClick={discard}>
                    {clip.error || clip.notice ? t("Descartar") : t("Cancelar")}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
        <footer>
          {excess > 0 && (
            <small role="alert">
              {t(
                "El mensaje supera el límite por %{count} caracteres. Acorta las respuestas o el borrador.",
                { count: excess },
              )}
            </small>
          )}
          <button
            type="button"
            className="sv-questions-close"
            onClick={() => dialog.current?.close()}
          >
            {t("Cerrar")}
          </button>
          <button
            type="button"
            disabled={disabled || !!clip || !completed.length || excess > 0}
            onClick={() => {
              dialog.current?.close();
              onDraft(result);
              setAnswers([]);
            }}
          >
            {draftLabel ?? t("Añadir al mensaje")}
          </button>
        </footer>
      </dialog>
    </>
  );
}
