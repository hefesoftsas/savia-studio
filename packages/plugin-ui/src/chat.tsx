import { useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import "./chat.css";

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
