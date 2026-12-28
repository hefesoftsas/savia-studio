import {
  useLayoutEffect,
  useRef,
  useState,
  useEffect,
  type ComponentProps,
  type ReactNode,
} from "react";
import { ActionIcon } from "../action-icon";
import { translate, type Locale, type MessageKey } from "../i18n";
import type { ChatIssue } from "./conversation";

export type Icon = ComponentProps<typeof ActionIcon>["kind"];
export const translator = (locale: Locale) => (key: MessageKey) =>
  translate(locale, key);
export type Translator = ReturnType<typeof translator>;

export const issueText = {
  unavailable: "chatUnavailable",
  notConfigured: "chatNoProvider",
  access: "chatAccess",
  rate: "chatRate",
  options: "chatRejected",
  tooLarge: "chatTooLarge",
  invalid: "chatRejected",
  context: "chatContextFull",
  model: "chatModelMissing",
  image: "chatImageIncompatible",
  training: "chatTrainingRequired",
  planLimit: "chatPlanLimit",
  planReauth: "chatPlanReauth",
  planIneligible: "chatPlanIneligible",
  planUnavailable: "chatPlanUnavailable",
  planIncomplete: "chatPlanIncomplete",
  planFormat: "chatPlanFormat",
  planEvent: "chatPlanEvent",
  agentLimit: "chatAgentLimit",
  agentInvalid: "chatAgentInvalid",
  agentTools: "chatAgentTools",
  planStorage: "chatPlanStorage",
} as const satisfies Record<ChatIssue, MessageKey>;

export function IconButton({
  label,
  icon,
  className = "",
  ...props
}: { label: string; icon: Icon } & ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={"chat-icon " + className}
      aria-label={label}
      title={label}
      {...props}
    >
      <ActionIcon kind={icon} />
    </button>
  );
}

export function CopyButton({
  text,
  title,
  t,
  visible = false,
}: {
  text: string;
  title: string;
  t: Translator;
  visible?: boolean;
}) {
  const [state, setState] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!state) return;
    const timeout = window.setTimeout(() => setState(undefined), 2000);
    return () => window.clearTimeout(timeout);
  }, [state]);
  const label = state
    ? t(state === "copied" ? "chatCopied" : "chatCopyFailed")
    : title;
  return (
    <button
      type="button"
      className={
        "chat-icon chat-copy" + (visible || state ? " is-labeled" : "")
      }
      aria-label={label}
      title={title}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("copied");
        } catch {
          setState("failed");
        }
      }}
    >
      <ActionIcon
        kind={
          state === "copied" ? "check" : state === "failed" ? "warning" : "copy"
        }
      />
      <span aria-live="polite" className={visible || state ? "" : "chat-sr"}>
        {label}
      </span>
    </button>
  );
}

export function Sheet({
  title,
  close,
  children,
  t,
  busy = false,
  className = "",
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  t: Translator;
  busy?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute("open", "");
    dialog.querySelector<HTMLElement>("[data-focus]")?.focus();
    return () => {
      dialog.close?.();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={"chat-sheet " + className}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <div className="chat-sheet-body">
        <header>
          <h2>{title}</h2>
          <IconButton
            label={t("chatClose")}
            icon="close"
            onClick={close}
            disabled={busy}
          />
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function MenuAction({
  icon,
  children,
  ...props
}: { icon: Icon; children: ReactNode } & ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={"chat-menu-action " + (props.className ?? "")}
    >
      <ActionIcon kind={icon} />
      <span>{children}</span>
    </button>
  );
}

export function Confirm({
  t,
  close,
  label,
  children,
  onConfirm,
  danger = false,
  busy,
}: {
  t: Translator;
  close: () => void;
  label: string;
  children: ReactNode;
  onConfirm: () => void;
  danger?: boolean;
  busy?: boolean;
}) {
  return (
    <>
      <div className="chat-explanation">{children}</div>
      <div className="chat-actions">
        <button
          type="button"
          className="chat-quiet"
          onClick={close}
          disabled={busy}
          data-focus
        >
          {t("chatCancel")}
        </button>
        <button
          type="button"
          className={danger ? "chat-primary danger" : "chat-primary"}
          disabled={busy}
          onClick={onConfirm}
        >
          {label}
        </button>
      </div>
    </>
  );
}
