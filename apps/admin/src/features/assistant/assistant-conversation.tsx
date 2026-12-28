import type { ApiClient } from "@/api/api-client";
import { AssistantSourceAction } from "./assistant-source-action";
import { AssistantTaskAction } from "./assistant-task-action";
import {
  AssistantDocumentAction,
  isAssistantDocumentAction,
} from "./assistant-document-action";
import {
  AssistantQuoteResult,
  parseQuoteResult,
  quoteFieldLabels,
  formatQuoteField,
} from "./assistant-quote-result";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AssistantRuntimeProvider,
  AttachmentPrimitive,
  ComposerPrimitive,
  getExternalStoreMessages,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { AssistantChatTransport, useChatRuntime } from "@assistant-ui/ai-sdk";
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Check,
  Copy,
  Cpu,
  Database,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  MessageSquare,
  Mic,
  MicOff,
  Paperclip,
  SendHorizontal,
  ShieldCheck,
  Sparkles,
  Square,
  Table,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { toast } from "@/components/admin/toast";
import { cn } from "@/lib/utils";
import type { VirtualEmployee } from "@/api/virtual-employees-client";
import type {
  AssistantModel,
  AssistantConfigurationSummary,
} from "@/api/assistant-configuration-client";
import { ModelCapabilityBadges } from "@/features/assistant-configuration/model-capability-badges";
import { getEmployeeAvatarIcon } from "@/features/personal-integrations/employee-avatar-icon";
import { requestAssistantAction } from "./assistant-api";
import { useAppServices } from "./assistant-context";
import {
  useActiveScreenContext,
  type ActiveScreenContextValue,
} from "./active-screen-context";
import { ActiveTenantSelector } from "./active-tenant-selector";
import {
  AssistantMarkdown,
  AssistantPresentationCard,
  presentationFrom,
} from "./assistant-response-ui";
import type { StoredUIMessage } from "./assistant-thread-storage";
import type { RecordingContext } from "./assistant-threads-client";
import { assistantSyncMessages } from "./assistant-sync-messages";
import { useMessages } from "@/i18n/core";
import { uiMessages } from "@/i18n/locales/ui";
import { assistantExternalMessages } from "./assistant-external-messages";
import {
  formatExternalAssistantAnswer,
  formatExternalAssistantConversation,
} from "./assistant-external-copy";
import {
  type PluginAssistantProvider,
  type PluginAssistantResponse,
} from "@savia/studio-shared/plugin-assistant";

function ProviderSources({
  provider,
  messageId,
  citations,
}: {
  provider: PluginAssistantProvider;
  messageId: string;
  citations: NonNullable<
    PluginAssistantResponse["messages"][number]["citations"]
  >;
}) {
  const tx = useMessages(assistantExternalMessages);
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase();
  const shown = search
    ? citations.filter((citation) =>
        `${citation.id} ${citation.label}`.toLocaleLowerCase().includes(search),
      )
    : citations;
  return (
    <details className="mt-3 border-t border-current/15 pt-2 text-xs">
      <summary className="cursor-pointer py-1 font-medium savia-disclosure">
        {tx("Sources (%{count})", { count: citations.length })}
      </summary>
      {citations.length > 8 && (
        <label className="mt-3 block">
          <span className="mb-1 block font-medium">{tx("Search sources")}</span>
          <input
            type="search"
            aria-label={tx("Search sources")}
            placeholder={tx("Reference or document name")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="min-h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          />
        </label>
      )}
      {shown.length === 0 && (
        <p className="mt-3">{tx("No sources match this search.")}</p>
      )}
      <ul className="mt-3 space-y-4">
        {shown.map((citation) => (
          <li key={citation.id}>
            <strong>
              {citation.id} · {citation.label}
            </strong>
            <p className="mt-1 whitespace-pre-wrap opacity-80">
              {citation.excerpt}
            </p>
            {citation.canOpen && (
              <AssistantSourceAction
                provider={provider}
                messageId={messageId}
                citationId={citation.id}
              />
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ExternalAssistantConversation({
  provider,
  onReturn,
  apiClient,
}: {
  provider: PluginAssistantProvider;
  onReturn: () => void;
  apiClient?: Pick<ApiClient, "get" | "post" | "postForm">;
}) {
  const [conversation, setConversation] = useState<PluginAssistantResponse>({
    revision: 0,
    messages: [],
  });
  const [draft, setDraft] = useState(provider.initialMessage ?? "");
  const draftRef = useRef(provider.initialMessage ?? "");
  const composer = useRef<HTMLTextAreaElement>(null);
  const [failedQuestion, setFailedQuestion] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadedSuccessfully, setLoadedSuccessfully] = useState(false);
  const [loadedContextKey, setLoadedContextKey] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<
    "answer" | "conversation" | "error" | null
  >(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [copiedConversation, setCopiedConversation] = useState(false);
  const copyFeedbackGeneration = useRef(0);
  const pollRunning = useRef(false);
  const mounted = useRef(true);
  const refreshedAt = useRef(0);
  const scrollArea = useRef<HTMLDivElement>(null);
  const latestMessage = useRef<HTMLElement>(null);
  const recordAlert = useRef<HTMLDivElement>(null);
  const sendAttempt = useRef<{ message: string; key: string } | null>(null);
  const tx = useMessages(assistantExternalMessages);
  const recordChat = provider.context.conversationMode === "record";
  const messageLimit = recordChat ? 2_000 : 8_000;
  const currentProviderContextKey = JSON.stringify([
    provider.sessionId,
    provider.connectionId ?? "",
    provider.actionId,
    provider.context,
  ]);

  useLayoutEffect(() => {
    copyFeedbackGeneration.current += 1;
    setCopyFeedback(null);
    setCopiedMessageId(null);
    setCopiedConversation(false);
  }, [
    conversation.messages,
    provider.sessionId,
    provider.actionId,
    provider.connectionId,
    provider.context,
  ]);

  const copyText = async (
    text: string,
    target: "answer" | "conversation",
    messageId?: string,
  ) => {
    const generation = copyFeedbackGeneration.current;
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      if (generation !== copyFeedbackGeneration.current) return;
      setCopyFeedback(target);
      setCopiedMessageId(target === "answer" ? (messageId ?? null) : null);
      setCopiedConversation(target === "conversation");
    } catch {
      if (generation !== copyFeedbackGeneration.current) return;
      setCopyFeedback("error");
      setCopiedMessageId(null);
      setCopiedConversation(false);
    }
  };

  const load = useCallback(async () => {
    setLoadedContextKey(null);
    setFailedQuestion(null);
    setError(null);
    try {
      const result = await provider.invoke({ method: "load" });
      if (!mounted.current) return;
      setLoadedSuccessfully(true);
      setLoadedContextKey(currentProviderContextKey);
      setConversation(result);
      if (result.pendingJobId) refreshedAt.current = Date.now();
    } catch (caught) {
      if (mounted.current)
        setError(
          caught instanceof Error
            ? caught.message
            : tx("Could not load this conversation."),
        );
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [currentProviderContextKey, provider, tx]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const recoverFromPollFailure = useCallback(
    async (caught: unknown) => {
      const message =
        caught instanceof Error
          ? caught.message
          : tx("Could not update the response.");
      if (!mounted.current) return;
      setError(message);
      try {
        const result = await provider.invoke({ method: "load" });
        if (!mounted.current) return;
        setLoadedSuccessfully(true);
        setLoadedContextKey(currentProviderContextKey);
        setConversation(result);
        // Only a fresh provider load may retire a failed job. Keep the poll
        // error visible whether the provider reports it as terminal or still
        // pending, so the user can understand the recovery state.
        setError(message);
      } catch {
        if (mounted.current) setError(message);
      }
    },
    [currentProviderContextKey, provider, tx],
  );

  const pollPendingJob = useCallback(
    async (jobId: string, force = false) => {
      if (pollRunning.current) return;
      if (!force && Date.now() - refreshedAt.current > 180_000) {
        setError(
          tx(
            "The response is taking longer than expected. Check its status to continue.",
          ),
        );
      }
      if (force) {
        refreshedAt.current = Date.now();
        setError(null);
      }
      pollRunning.current = true;
      try {
        const result = await provider.invoke({ method: "poll", jobId });
        if (mounted.current) {
          setLoadedSuccessfully(true);
          setConversation(result);
          if (!result.pendingJobId) setError(null);
        }
      } catch (caught) {
        await recoverFromPollFailure(caught);
      } finally {
        pollRunning.current = false;
      }
    },
    [provider, recoverFromPollFailure, tx],
  );
  const pollPendingJobRef = useRef(pollPendingJob);
  pollPendingJobRef.current = pollPendingJob;

  useEffect(() => {
    const jobId = conversation.pendingJobId;
    if (!jobId) return;
    const refreshVisible = () => {
      if (
        document.visibilityState !== "hidden" &&
        (typeof navigator === "undefined" || navigator.onLine)
      )
        void pollPendingJobRef.current(jobId);
    };
    void pollPendingJobRef.current(jobId);
    window.addEventListener("focus", refreshVisible);
    window.addEventListener("online", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [conversation.pendingJobId]);

  useLayoutEffect(() => {
    const area = scrollArea.current;
    const latest = latestMessage.current;
    if (area && latest)
      area.scrollTop = Math.max(0, latest.offsetTop - area.offsetTop - 12);
  }, [conversation.messages.length]);

  useLayoutEffect(() => {
    if (recordChat && error)
      recordAlert.current?.scrollIntoView?.({ block: "nearest" });
  }, [recordChat, error]);

  const checkStatus = () => {
    if (!conversation.pendingJobId || pollRunning.current) return;
    void pollPendingJob(conversation.pendingJobId, true);
  };

  const send = async () => {
    const sentDraft = draft;
    const message = sentDraft.trim();
    if (!message || !loadedSuccessfully || sending || conversation.pendingJobId)
      return;
    setSending(true);
    setFailedQuestion(null);
    setError(null);
    const idempotencyKey =
      sendAttempt.current?.message === message
        ? sendAttempt.current.key
        : crypto.randomUUID();
    sendAttempt.current = { message, key: idempotencyKey };
    try {
      const result = await provider.invoke({
        method: "send",
        message,
        idempotencyKey,
        ...(conversation.conversationId
          ? { conversationId: conversation.conversationId }
          : {}),
        expectedRevision: conversation.revision,
      });
      if (!mounted.current) return;
      setConversation(result);
      if (draftRef.current === sentDraft) {
        draftRef.current = "";
        setDraft("");
      }
      sendAttempt.current = null;
      if (result.pendingJobId) refreshedAt.current = Date.now();
    } catch (caught) {
      if (mounted.current) {
        // Reloading a record chat starts an empty session. Retry a transient
        // failure with the original revision and idempotency key instead.
        const status =
          caught instanceof Error && "status" in caught
            ? caught.status
            : undefined;
        if (
          recordChat &&
          (status === undefined ||
            (typeof status === "number" && status >= 500))
        ) {
          setFailedQuestion(sentDraft);
        }
        setError(
          caught instanceof Error
            ? caught.message
            : tx("Could not send this message."),
        );
      }
    } finally {
      if (mounted.current) setSending(false);
    }
  };

  const taskMessage = [...conversation.messages]
    .reverse()
    .find(
      (message) =>
        message.role === "assistant" && message.taskSuggestions?.length,
    );
  const documentActions =
    loadedSuccessfully && loadedContextKey === currentProviderContextKey
      ? (conversation.documentActions ?? []).filter(isAssistantDocumentAction)
      : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start gap-2 border-b px-4 py-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onReturn}
              aria-label={tx("General assistant")}
              title={tx("General assistant")}
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{tx("General assistant")}</TooltipContent>
        </Tooltip>
        <div className="flex min-w-0 flex-1 flex-wrap items-start gap-2">
          {documentActions.length > 0 &&
            apiClient &&
            documentActions.map((action) => (
              <AssistantDocumentAction
                key={`${provider.sessionId}:${action.id}`}
                provider={provider}
                action={action}
                apiClient={apiClient}
                disabled={
                  loading || sending || Boolean(conversation.pendingJobId)
                }
              />
            ))}
          {taskMessage && (
            <AssistantTaskAction
              key={provider.sessionId}
              provider={provider}
              message={taskMessage}
            />
          )}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={tx("Copy conversation")}
              title={tx("Copy conversation")}
              disabled={loading || conversation.messages.length === 0}
              onClick={() =>
                void copyText(
                  formatExternalAssistantConversation(
                    provider.title,
                    conversation.messages,
                    {
                      user: tx("You"),
                      assistant: tx("Assistant"),
                      sources: tx("Sources"),
                      insufficientEvidence: tx(
                        "The available sources do not support a complete answer.",
                      ),
                      stale: tx("This answer uses an earlier source version."),
                    },
                  ),
                  "conversation",
                )
              }
            >
              {copiedConversation ? (
                <Check className="size-4" aria-hidden="true" />
              ) : (
                <Copy className="size-4" aria-hidden="true" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">{tx("Copy conversation")}</TooltipContent>
        </Tooltip>
      </div>
      {copyFeedback && (
        <p
          role={copyFeedback === "error" ? "alert" : "status"}
          className={cn(
            "px-4 py-1 text-xs",
            copyFeedback === "error"
              ? "text-destructive"
              : "text-muted-foreground",
          )}
        >
          {copyFeedback === "error"
            ? tx("Unable to copy. Clipboard access is unavailable.")
            : copyFeedback === "answer"
              ? tx("Answer copied.")
              : tx("Conversation copied.")}
        </p>
      )}
      {conversation.coverage && (
        <div className="border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
          {conversation.coverage.label}
          {conversation.coverage.complete ? "" : ` · ${tx("partial")}`}
        </div>
      )}
      <div
        ref={scrollArea}
        className="assistant-message-list flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5"
        aria-live="polite"
      >
        {loading && (
          <p className="text-sm text-muted-foreground">
            {tx("Loading conversation…")}
          </p>
        )}
        {!loading && conversation.messages.length === 0 && !error && (
          <p className="text-sm text-muted-foreground">
            {tx("Ask a question about this workspace item.")}
          </p>
        )}
        {conversation.messages.map((message, index) => (
          <article
            key={message.id}
            ref={
              index === conversation.messages.length - 1
                ? latestMessage
                : undefined
            }
            className={cn(
              "min-w-0 max-w-[92%] rounded-xl px-4 py-3 text-sm leading-6 [overflow-wrap:anywhere] [&_h2]:mt-6 [&_h2]:mb-3 [&_h2]:text-base [&_h2]:font-semibold [&_h2:first-child]:mt-0 [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:font-semibold [&_strong]:text-inherit",
              message.role === "user"
                ? "self-end bg-primary text-primary-foreground"
                : "self-start bg-muted/70",
            )}
          >
            <AssistantMarkdown text={message.text} />
            {message.insufficientEvidence && (
              <p className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1 text-xs text-amber-800 dark:text-amber-200">
                {tx("The available sources do not support a complete answer.")}
              </p>
            )}
            {message.stale && (
              <p className="mt-2 text-xs text-muted-foreground">
                {tx("This answer uses an earlier source version.")}
              </p>
            )}
            {message.citations?.length ? (
              <ProviderSources
                provider={provider}
                messageId={message.id}
                citations={message.citations}
              />
            ) : null}
            {message.role === "assistant" && (
              <div className="mt-2 flex justify-start border-t border-current/10 pt-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={
                        copiedMessageId === message.id
                          ? tx("Answer copied")
                          : tx("Copy answer")
                      }
                      title={
                        copiedMessageId === message.id
                          ? tx("Answer copied")
                          : tx("Copy answer")
                      }
                      onClick={() =>
                        void copyText(
                          formatExternalAssistantAnswer(message, {
                            sources: tx("Sources"),
                            insufficientEvidence: tx(
                              "The available sources do not support a complete answer.",
                            ),
                            stale: tx(
                              "This answer uses an earlier source version.",
                            ),
                          }),
                          "answer",
                          message.id,
                        )
                      }
                    >
                      {copiedMessageId === message.id ? (
                        <Check className="size-4" aria-hidden="true" />
                      ) : (
                        <Copy className="size-4" aria-hidden="true" />
                      )}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {copiedMessageId === message.id
                      ? tx("Answer copied")
                      : tx("Copy answer")}
                  </TooltipContent>
                </Tooltip>
              </div>
            )}
          </article>
        ))}
        {conversation.pendingJobId && (
          <div>
            <p className="text-sm text-muted-foreground">
              {tx("Preparing a response…")}
            </p>
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={checkStatus}
            >
              {tx("Check status")}
            </Button>
          </div>
        )}
        {error && (
          <div
            role="alert"
            ref={recordAlert}
            className={cn(
              "rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm",
              recordChat
                ? "flex flex-col items-start gap-3 text-foreground sm:flex-row sm:items-center sm:justify-between"
                : "text-destructive",
            )}
          >
            <span>{error}</span>
            {!conversation.pendingJobId &&
              (failedQuestion === null ||
                (draft === failedQuestion &&
                  loadedContextKey === currentProviderContextKey)) && (
                <Button
                  type="button"
                  variant={recordChat ? "outline" : "link"}
                  size="sm"
                  onClick={() => {
                    if (failedQuestion === null) return void load();
                    composer.current?.focus();
                    void send();
                  }}
                  className={
                    recordChat ? "h-11 w-full sm:w-auto" : "ml-2 h-auto p-0"
                  }
                >
                  {tx("Retry")}
                </Button>
              )}
          </div>
        )}
      </div>
      <div className="assistant-composer border-t p-4">
        <label className="sr-only" htmlFor="external-assistant-composer">
          {tx("Message")}
        </label>
        <textarea
          ref={composer}
          id="external-assistant-composer"
          value={draft}
          onChange={(event) => {
            draftRef.current = event.target.value;
            setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void send();
            }
          }}
          maxLength={messageLimit}
          placeholder={tx("Write your question…")}
          className="min-h-24 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {recordChat && (
              <span className="block tabular-nums">
                {draft.length} / {messageLimit}
              </span>
            )}
            <span className="assistant-keyboard-hint pointer-coarse:hidden">
              {tx("Shift+Enter for a new line")}
            </span>
          </span>
          <Button
            type="button"
            onClick={() => void send()}
            disabled={
              !draft.trim() ||
              loading ||
              !loadedSuccessfully ||
              sending ||
              Boolean(conversation.pendingJobId)
            }
          >
            {sending ? (
              <LoaderCircle className="mr-2 size-4 animate-spin" />
            ) : (
              <SendHorizontal className="mr-2 size-4" />
            )}
            {tx("Send")}
          </Button>
        </div>
      </div>
    </div>
  );
}

type PreparedAction = {
  actionId: string;
  domain: string;
  command: string;
  expiresAt: string;
  input: Record<string, unknown>;
  requiresConfirmation: true;
};

type ActionState =
  | "idle"
  | "confirming"
  | "cancelling"
  | "checking"
  | "confirmed"
  | "cancelled"
  | "error"
  | "unavailable";

type AssistantActionStatus = { state?: string; result?: unknown };

const assistantActionStatusIntervalMs = 3_000;

function assistantApiUrl(apiUrl: string): string {
  return new URL("/api/assistant/chat", apiUrl).toString();
}

function preparedActionFrom(result: unknown): PreparedAction | null {
  if (typeof result !== "object" || result === null) return null;
  const candidate = result as Partial<PreparedAction>;
  if (
    typeof candidate.actionId !== "string" ||
    typeof candidate.domain !== "string" ||
    typeof candidate.command !== "string" ||
    typeof candidate.expiresAt !== "string" ||
    typeof candidate.input !== "object" ||
    candidate.input === null ||
    Array.isArray(candidate.input) ||
    candidate.requiresConfirmation !== true
  ) {
    return null;
  }
  return candidate as PreparedAction;
}

function redactedInput(value: unknown, key?: string): unknown {
  if (key && /(?:api.?key|authorization|password|secret|token)/i.test(key)) {
    return "[oculto]";
  }
  if (Array.isArray(value)) return value.map((item) => redactedInput(item));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [
        name,
        redactedInput(item, name),
      ]),
    );
  }
  return value;
}

function inputValue(value: unknown, key: string): string {
  const redacted = redactedInput(value, key);
  const rendered =
    typeof redacted === "string"
      ? redacted
      : (JSON.stringify(redacted) ?? String(redacted));
  return rendered.length > 400 ? `${rendered.slice(0, 397)}…` : rendered;
}

export function AssistantActionCard({ action }: { action: PreparedAction }) {
  const { authSession } = useAppServices();
  const [state, setState] = useState<ActionState>("idle");
  const [quoteResult, setQuoteResult] =
    useState<ReturnType<typeof parseQuoteResult>>(null);
  const connectorAction =
    action.domain === "savia-request" && action.command === "run";
  const liveConnector = connectorAction && action.input.mode === "live";
  const isQuote =
    action.domain === "service" && action.command === "quote-auto";
  const [error, setError] = useState<string | null>(null);
  const [statusCheck, setStatusCheck] = useState(0);
  const statusRead = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const apiUrl = import.meta.env.VITE_SAVIA_API_URL ?? window.location.origin;
  const busy = state === "confirming" || state === "cancelling";
  const resolved =
    state === "confirmed" || state === "cancelled" || state === "unavailable";
  const checking = state === "checking";
  const canDecide = !resolved && !checking;

  const applyOutcome = useCallback(
    (status: AssistantActionStatus | null | undefined) => {
      switch (status?.state) {
        case "completed":
          if (isQuote) setQuoteResult(parseQuoteResult(status.result));
          setState("confirmed");
          setError(null);
          return true;
        case "cancelled":
          setState("cancelled");
          setError(null);
          return true;
        case "unavailable":
          setState("unavailable");
          setError("Esta propuesta ya no está disponible.");
          return true;
        case "expired":
          setState("unavailable");
          setError("La confirmación venció. Pide una nueva propuesta.");
          return true;
        case "failed":
          setState("unavailable");
          setError(
            isQuote
              ? "La cotización no pudo completarse. Revisa el historial del cotizador antes de solicitarla nuevamente."
              : "El cambio no pudo completarse. Revisa el registro antes de pedir otra propuesta.",
          );
          return true;
        default:
          return false;
      }
    },
    [isQuote],
  );

  useEffect(() => {
    if (busy || resolved) return;
    const controller = new AbortController();
    statusRead.current = controller;
    const { signal } = controller;
    let restoring = false;
    let retryTimer: number | undefined;
    const restore = async () => {
      if (restoring || signal.aborted || document.visibilityState === "hidden")
        return;
      window.clearTimeout(retryTimer);
      restoring = true;
      try {
        const token = await authSession.getAccessToken();
        if (signal.aborted) return;
        if (!token) {
          if (checking)
            setError(
              "Vuelve a iniciar sesión para consultar el estado de la acción.",
            );
          return;
        }
        const response = await fetch(
          new URL(
            `/api/assistant/actions/${encodeURIComponent(action.actionId)}`,
            apiUrl,
          ),
          {
            cache: "no-store",
            headers: { Authorization: `Bearer ${token}` },
            credentials: "include",
            signal,
          },
        );
        if (signal.aborted) return;
        if (response.status === 404) {
          applyOutcome({ state: "unavailable" });
          return;
        }
        if (!response.ok) throw new Error("Action status unavailable");
        const saved: AssistantActionStatus | null = await response.json();
        if (signal.aborted || applyOutcome(saved)) return;
        if (saved?.state === "executing") {
          setError(null);
          if (checking) {
            retryTimer = window.setTimeout(
              () => void restore(),
              assistantActionStatusIntervalMs,
            );
          } else setState("checking");
        } else if (saved?.state === "pending") {
          if (checking) {
            setState("idle");
            setError(
              "La propuesta sigue pendiente. Puedes volver a intentarlo.",
            );
          }
        } else {
          throw new Error("Invalid action status");
        }
      } catch {
        if (!signal.aborted && checking)
          setError("No pudimos consultar el estado de la acción.");
      } finally {
        restoring = false;
      }
    };
    const restoreVisible = () => {
      void restore();
    };
    void restore();
    if (checking || isQuote) {
      window.addEventListener("focus", restoreVisible);
      window.addEventListener("online", restoreVisible);
    }
    document.addEventListener("visibilitychange", restoreVisible);
    return () => {
      controller.abort();
      window.clearTimeout(retryTimer);
      window.removeEventListener("focus", restoreVisible);
      window.removeEventListener("online", restoreVisible);
      document.removeEventListener("visibilitychange", restoreVisible);
    };
  }, [
    action.actionId,
    apiUrl,
    applyOutcome,
    authSession,
    busy,
    checking,
    isQuote,
    resolved,
    statusCheck,
  ]);

  const resolveAction = async (operation: "confirm" | "cancel") => {
    if (submitting.current) return;
    submitting.current = true;
    statusRead.current?.abort();
    setState(operation === "confirm" ? "confirming" : "cancelling");
    setError(null);

    let submitted = false;
    try {
      const accessToken = await authSession.getAccessToken();
      if (!accessToken) {
        throw new Error(
          "Tu sesión ya no está disponible. Vuelve a iniciar sesión.",
        );
      }
      submitted = true;
      const response = await requestAssistantAction({
        apiUrl,
        actionId: action.actionId,
        operation,
        accessToken,
      });
      if (!applyOutcome(response as AssistantActionStatus | null | undefined)) {
        setState("checking");
      }
    } catch (exception) {
      if (submitted) setState("checking");
      else {
        setError(
          exception instanceof Error
            ? exception.message
            : "No fue posible completar esta acción.",
        );
        setState("error");
      }
    } finally {
      submitting.current = false;
    }
  };

  const isStudioAction =
    action.domain === "crm" ||
    action.command.includes("record") ||
    action.command.includes("create") ||
    action.command.includes("update") ||
    action.command.includes("delete");

  const studioCollection = String(
    action.input.collection ??
      action.input.object ??
      (action.domain !== "crm" ? action.domain : ""),
  ).trim();

  let actionTitle = isQuote
    ? "Consultar los proveedores habilitados"
    : `${action.domain}.${action.command}`;
  if (connectorAction)
    actionTitle = liveConnector
      ? "La ejecución real enviará datos al proveedor y puede modificar registros externos."
      : "Se usará una respuesta simulada.";
  if (isStudioAction && studioCollection) {
    const cmd = action.command.toLowerCase();
    if (cmd.includes("create")) {
      actionTitle = `Crear registro en "${studioCollection}"`;
    } else if (cmd.includes("update") || cmd.includes("edit")) {
      actionTitle = `Actualizar registro en "${studioCollection}"`;
    } else if (cmd.includes("delete") || cmd.includes("remove")) {
      actionTitle = `Eliminar registro en "${studioCollection}"`;
    }
  }

  const flattenedEntries = useMemo(() => {
    const entries: Array<{ key: string; value: unknown }> = [];
    for (const [name, value] of Object.entries(action.input)) {
      if (
        (name === "data" ||
          (connectorAction && name === "input") ||
          (isQuote && ["vehicle", "applicant"].includes(name))) &&
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value)
      ) {
        for (const [subKey, subVal] of Object.entries(value)) {
          entries.push({
            key: isQuote || connectorAction ? `${name}.${subKey}` : subKey,
            value: subVal,
          });
        }
      } else {
        entries.push({ key: name, value });
      }
    }
    return entries;
  }, [action.input, isQuote, connectorAction]);

  return (
    <section
      className="mt-3 rounded-xl border border-primary/30 bg-primary/5 p-3.5 text-sm shadow-2xs"
      data-testid="assistant-action-card"
    >
      <div className="flex items-start gap-2.5">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-foreground">
            {connectorAction
              ? "Acción de Savia Requests"
              : isQuote
                ? "Solicitud de cotización"
                : "Solicitud de cambio"}
          </p>
          <p className="mt-1 leading-5 text-muted-foreground">{actionTitle}</p>
          <dl className="mt-3 space-y-1 rounded-lg border bg-background/80 p-2.5 text-xs">
            {flattenedEntries.map(({ key: name, value }) => (
              <div
                className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-2"
                key={name}
              >
                <dt className="truncate font-medium text-muted-foreground">
                  {isQuote ? (quoteFieldLabels[name] ?? name) : name}
                </dt>
                <dd className="break-words text-foreground">
                  {isQuote
                    ? formatQuoteField(value, name)
                    : inputValue(value, name)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      {state === "confirmed" ? (
        <p className="mt-3 flex items-center gap-2 font-medium text-primary">
          <Check className="size-4" />{" "}
          {connectorAction
            ? "Acción ejecutada."
            : isQuote
              ? "Consulta a proveedores completada."
              : "Cambio ejecutado."}
        </p>
      ) : null}
      {quoteResult ? <AssistantQuoteResult result={quoteResult} /> : null}
      {state === "cancelled" ? (
        <p className="mt-3 flex items-center gap-2 text-muted-foreground">
          <X className="size-4" /> Cambio cancelado.
        </p>
      ) : null}
      {error ? (
        <p role="status" className="mt-3 text-destructive">
          {error}
        </p>
      ) : null}

      {checking ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!error ? (
            <p role="status" className="text-muted-foreground">
              Verificando el estado de la acción…
            </p>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setError(null);
              setStatusCheck((attempt) => attempt + 1);
            }}
          >
            Verificar estado
          </Button>
        </div>
      ) : null}
      {canDecide ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => void resolveAction("confirm")}
            disabled={busy}
          >
            {state === "confirming" ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <Check />
            )}
            {isQuote
              ? state === "confirming"
                ? "Consultando proveedores…"
                : "Confirmar y cotizar"
              : connectorAction
                ? liveConnector
                  ? "Confirmar ejecución real"
                  : "Confirmar simulación"
                : "Confirmar cambio"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void resolveAction("cancel")}
            disabled={busy}
          >
            {state === "cancelling" ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <X />
            )}
            {state === "cancelling" ? "Cancelando…" : "Cancelar"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

const toolDescriptorConfig: Record<
  string,
  { inProgress: string; done: string }
> = {
  savia_list_studio_collections: {
    inProgress: "Explorando colecciones de Studio…",
    done: "Colecciones de Studio consultadas",
  },
  savia_list_studio_records: {
    inProgress: "Consultando registros de Studio…",
    done: "Registros de Studio obtenidos",
  },
  savia_aggregate_studio_records: {
    inProgress: "Calculando estadísticas en la base de datos…",
    done: "Métricas calculadas",
  },
  savia_get_studio_record: {
    inProgress: "Consultando detalle de registro…",
    done: "Detalle obtenido",
  },
  savia_get_studio_record_links: {
    inProgress: "Consultando relaciones…",
    done: "Relaciones obtenidas",
  },
  savia_list_crm_collections: {
    inProgress: "Explorando colecciones de Studio…",
    done: "Colecciones de Studio consultadas",
  },
  savia_list_crm_records: {
    inProgress: "Consultando registros de Studio…",
    done: "Registros de Studio obtenidos",
  },
  savia_aggregate_crm_records: {
    inProgress: "Calculando estadísticas en la base de datos…",
    done: "Métricas calculadas",
  },
  savia_get_crm_record: {
    inProgress: "Consultando detalle de registro…",
    done: "Detalle obtenido",
  },
  savia_get_crm_record_links: {
    inProgress: "Consultando relaciones…",
    done: "Relaciones obtenidas",
  },
  savia_list_domains: {
    inProgress: "Consultando dominios autorizados…",
    done: "Dominios consultados",
  },
  savia_list_documents: {
    inProgress: "Buscando documentos…",
    done: "Documentos obtenidos",
  },
  savia_get_document: {
    inProgress: "Obteniendo documento…",
    done: "Documento obtenido",
  },
  savia_search_personal_files: {
    inProgress: "Buscando en archivos personales…",
    done: "Búsqueda en archivos completada",
  },
  savia_search_personal_messages: {
    inProgress: "Buscando en mensajes…",
    done: "Búsqueda en mensajes completada",
  },
  savia_list_personal_events: {
    inProgress: "Consultando agenda…",
    done: "Agenda consultada",
  },
};

function AssistantToolCall({
  toolName,
  args,
  result,
  isError,
}: ToolCallMessagePartProps) {
  const payload = result ?? args;
  const action = preparedActionFrom(payload);
  const presentation = presentationFrom(payload);
  if (
    action &&
    (toolName === "savia_prepare_command" ||
      toolName === "tool-savia_prepare_command")
  ) {
    return <AssistantActionCard key={action.actionId} action={action} />;
  }
  if (
    presentation &&
    (toolName === "savia_present_visualization" ||
      toolName === "tool-savia_present_visualization")
  ) {
    return <AssistantPresentationCard presentation={presentation} />;
  }

  return null;
}

function AssistantToolTrace({
  toolName,
  result,
  isError,
}: ToolCallMessagePartProps) {
  const name = toolName.replace(/^tool-/, "");
  const descriptor = toolDescriptorConfig[name];
  return (
    <p className="py-1 text-xs text-muted-foreground">
      {isError
        ? "Una consulta no se completó"
        : result === undefined
          ? "Consulta en curso"
          : (descriptor?.done ?? "Consulta completada")}
    </p>
  );
}

function AssistantActivity() {
  const t = useMessages(uiMessages);
  const toolCount = useAuiState(
    (s) => s.message.parts.filter((p) => p.type === "tool-call").length,
  );
  if (!toolCount) return null;
  return (
    <details className="mt-3 text-xs text-muted-foreground">
      <summary className="w-fit cursor-pointer rounded-sm py-1 focus-visible:outline-2 focus-visible:outline-ring savia-disclosure">
        {t("View queries (%{count})", { count: toolCount })}
      </summary>
      <div className="mt-1 space-y-1">
        <MessagePrimitive.Parts
          components={{
            Text: ({ text }) => (
              <p className="text-xs text-muted-foreground">{text}</p>
            ),
            Reasoning: () => null,
            tools: { Override: AssistantToolTrace },
          }}
        />
      </div>
    </details>
  );
}

function extractUserText(userMsg: unknown): string {
  if (!userMsg || typeof userMsg !== "object") return "";
  const msg = userMsg as Record<string, unknown>;
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .map((c) =>
        typeof c === "string"
          ? c
          : ((c as Record<string, unknown>)?.text ?? ""),
      )
      .join(" ");
  }
  if (Array.isArray(msg.parts)) {
    return (msg.parts as Record<string, unknown>[])
      .filter((p) => p && p.type === "text")
      .map((p) => (p.text as string) ?? "")
      .join(" ");
  }
  return "";
}

function findMentionedEmployee(
  text: string,
  employees: VirtualEmployee[],
): VirtualEmployee | null {
  if (!text || employees.length === 0) return null;
  const match = text.match(/@([a-zA-Z0-9_-]+)/);
  if (!match) return null;
  const handle = match[1].toLowerCase();
  return employees.find((e) => e.handle.toLowerCase() === handle) ?? null;
}

function ChatMessage({
  isUser,
  message,
  employees = [],
}: {
  isUser: boolean;
  message?: unknown;
  employees?: VirtualEmployee[];
}) {
  const t = useMessages(uiMessages);
  const threadMessages = useAuiState((s) => s.thread.messages);
  const messageParts = useAuiState((s) => s.message.parts);
  const answerText = (() => {
    const parts = messageParts;
    let lastTool = -1;
    parts.forEach((part, index) => {
      if (part.type === "tool-call") lastTool = index;
    });
    const afterTools = parts
      .slice(lastTool + 1)
      .filter((p) => p.type === "text")
      .map((p) => p.text);
    return afterTools.length
      ? afterTools
      : parts
          .filter((p) => p.type === "text")
          .slice(-1)
          .map((p) => p.text);
  })();

  if (isUser) {
    return (
      <MessagePrimitive.Root className="ml-auto max-w-[90%] rounded-xl bg-muted px-4 py-3 text-sm text-foreground">
        <div className="flex flex-wrap gap-1.5 mb-1.5 empty:hidden">
          <MessagePrimitive.Attachments
            components={{
              Attachment: MessageAttachment,
            }}
          />
        </div>
        <MessagePrimitive.Parts
          components={{
            Text: ({ text }) => (
              <p className="whitespace-pre-wrap break-words">{text}</p>
            ),
          }}
        />
      </MessagePrimitive.Root>
    );
  }

  let respondingEmployee: VirtualEmployee | null = null;
  if (employees.length > 0 && message && typeof message === "object") {
    const currentId = (message as { id?: unknown }).id;
    if (currentId) {
      const currentIndex = threadMessages.findIndex((m) => m.id === currentId);
      if (currentIndex > 0) {
        for (let i = currentIndex - 1; i >= 0; i--) {
          const item = threadMessages[i];
          if (item?.role === "user") {
            const text = extractUserText(item);
            const found = findMentionedEmployee(text, employees);
            if (found) {
              respondingEmployee = found;
              break;
            }
          }
        }
      }
    }
  }

  const EmployeeIcon = respondingEmployee
    ? getEmployeeAvatarIcon(respondingEmployee.avatar)
    : Sparkles;

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2 px-1">
        <div className="flex size-5 items-center justify-center rounded-md bg-primary/10 text-primary">
          <EmployeeIcon className="size-3" />
        </div>
        <span className="text-xs font-semibold tracking-tight text-foreground/80">
          {respondingEmployee ? respondingEmployee.name : t("Savia assistant")}
        </span>
      </div>
      <MessagePrimitive.Root className="min-w-0 text-sm leading-relaxed text-foreground">
        <MessagePrimitive.Parts
          components={{
            Text: ({ text }) =>
              answerText.includes(text) ? (
                <AssistantMarkdown text={text} />
              ) : null,
            Reasoning: () => null,
            tools: { Override: AssistantToolCall },
          }}
        />
        <AssistantActivity />
        <MessagePrimitive.Error>
          <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-2 text-xs text-destructive">
            <AlertCircle className="size-4 shrink-0" />
            <span>{t("The response was interrupted. Try again.")}</span>
          </div>
        </MessagePrimitive.Error>
      </MessagePrimitive.Root>
    </div>
  );
}

const quickPrompts = [
  {
    icon: Users,
    label: "Customers by city",
    prompt: "Ask about customers by city in a bar chart.",
  },
  {
    icon: Database,
    label: "CRM collections",
    prompt:
      "Ask what collections are available and how many records they contain.",
  },
  {
    icon: BarChart3,
    label: "Quotes by status",
    prompt:
      "Create a report with quotes grouped by status in a chart and table.",
  },
  {
    icon: FileSpreadsheet,
    label: "Active customers with email and city",
    prompt: "Show active customers with their email, phone, and city.",
  },
];

function RuntimeStatusSync({
  onStatusChange,
}: {
  onStatusChange?: (isRunning: boolean) => void;
}) {
  const isRunning = useAuiState((s) => s.thread.isRunning);
  useEffect(() => {
    onStatusChange?.(isRunning);
    return () => onStatusChange?.(false);
  }, [isRunning, onStatusChange]);
  return null;
}

function AssistantRunningIndicator({
  employees = [],
}: {
  employees?: VirtualEmployee[];
}) {
  const isRunning = useAuiState((s) => s.thread.isRunning);
  if (!isRunning) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="assistant-thinking-indicator"
      className="flex items-center gap-2 py-2 text-xs text-muted-foreground"
    >
      <LoaderCircle
        aria-hidden="true"
        className="size-3.5 animate-spin motion-reduce:animate-none"
      />
      <span>Consultando datos y preparando respuesta…</span>
    </div>
  );
}

function MessageAttachment() {
  return (
    <AttachmentPrimitive.Root className="inline-flex items-center gap-1 rounded bg-primary-foreground/20 px-2 py-0.5 text-xs text-primary-foreground">
      <Paperclip className="size-3 shrink-0" />
      <span className="max-w-[140px] truncate">
        <AttachmentPrimitive.Name />
      </span>
    </AttachmentPrimitive.Root>
  );
}

function ComposerAttachment() {
  return (
    <AttachmentPrimitive.Root className="relative inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-muted/60 px-2.5 py-1 text-xs text-foreground shadow-2xs">
      <Paperclip className="size-3 text-muted-foreground shrink-0" />
      <span className="max-w-[140px] truncate font-medium">
        <AttachmentPrimitive.Name />
      </span>
      <AttachmentPrimitive.Remove asChild>
        <button
          type="button"
          className="ml-1 rounded-full p-0.5 text-muted-foreground transition hover:bg-muted-foreground/20 hover:text-foreground"
          aria-label="Quitar archivo adjunto"
        >
          <X className="size-3" />
        </button>
      </AttachmentPrimitive.Remove>
    </AttachmentPrimitive.Root>
  );
}

function injectTextIntoInput(
  textarea: HTMLTextAreaElement,
  textToInsert: string,
) {
  const val = textarea.value;
  const nextVal = val
    ? val.endsWith(" ")
      ? val + textToInsert
      : val + " " + textToInsert
    : textToInsert;
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  if (setter) {
    setter.call(textarea, nextVal);
  } else {
    textarea.value = nextVal;
  }
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.focus();
  const nextPos = nextVal.length;
  textarea.setSelectionRange(nextPos, nextPos);
}

function VoiceDictationButton({
  inputRef,
  disabled = false,
}: {
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  disabled?: boolean;
}) {
  const t = useMessages(uiMessages);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<any>(null);

  const isSupported =
    typeof window !== "undefined" &&
    Boolean(
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition,
    );

  const toggleListening = useCallback(() => {
    if (!isSupported) {
      toast.error(t("Voice dictation is not supported in this browser"));
      return;
    }

    if (isListening) {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      setIsListening(false);
      return;
    }

    const SpeechRecClass =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    const recognition = new SpeechRecClass();
    recognitionRef.current = recognition;
    recognition.lang = "es-ES";
    recognition.continuous = true;
    recognition.interimResults = false;

    recognition.onstart = () => {
      setIsListening(true);
    };

    recognition.onresult = (event: any) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result && result[0]?.transcript) {
          const text = result[0].transcript.trim();
          if (text && inputRef.current) {
            injectTextIntoInput(inputRef.current, text);
          }
        }
      }
    };

    recognition.onerror = (event: any) => {
      if (event.error !== "aborted") {
        console.error("Speech recognition error:", event.error);
      }
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    try {
      recognition.start();
    } catch {
      setIsListening(false);
    }
  }, [isSupported, isListening, inputRef]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {}
      }
    };
  }, []);

  if (!isSupported) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon"
            type="button"
            variant="ghost"
            disabled
            data-testid="composer-voice-dictation"
            aria-label={t("Voice dictation is not supported in this browser")}
            className="size-9 shrink-0 rounded-lg text-muted-foreground/30 cursor-not-allowed"
          >
            <Mic className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top">
          <p className="text-xs">
            {t(
              "Your browser does not support voice dictation (use Chrome, Edge, or Safari)",
            )}
          </p>
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={toggleListening}
          data-testid="composer-voice-dictation"
          aria-label={t(
            isListening ? "Stop voice dictation" : "Voice dictation",
          )}
          title={t(isListening ? "Stop voice dictation" : "Voice dictation")}
          className={cn(
            "size-9 shrink-0 rounded-lg transition-colors active:scale-95",
            isListening
              ? "bg-red-500/15 text-red-600 hover:bg-red-500/25 dark:text-red-400 animate-pulse border border-red-500/30"
              : "text-muted-foreground hover:text-foreground hover:bg-muted",
          )}
        >
          {isListening ? (
            <MicOff className="size-4 text-red-600 dark:text-red-400" />
          ) : (
            <Mic className="size-4" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">
        <p className="font-semibold text-xs">
          {isListening ? t("Listening… Click to stop") : t("Voice dictation")}
        </p>
        <p className="text-[11px] text-muted-foreground">
          {isListening
            ? t("Transcribing in real time")
            : t("Speak to write your message")}
        </p>
      </TooltipContent>
    </Tooltip>
  );
}

const runnerVisionMaxBytes = 512 * 1024;
const runnerVisionTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

type RunnerVisionAttachment = {
  contentType?: string;
  file?: Pick<File, "type" | "size">;
};

export function hasRunnerVisionCapability(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const presence = value as { connected?: unknown; capabilities?: unknown };
  return (
    presence.connected === true &&
    Array.isArray(presence.capabilities) &&
    presence.capabilities.includes("savia-ai-vision")
  );
}

export function getRunnerVisionAttachmentError(
  attachments: readonly RunnerVisionAttachment[],
): "unsupported" | "too-large" | "total-too-large" | "inline-only" | null {
  let totalBytes = 0;
  for (const attachment of attachments) {
    const file = attachment.file;
    if (!file) return "inline-only";
    if (!runnerVisionTypes.has(file.type || attachment.contentType || ""))
      return "unsupported";
    if (!Number.isFinite(file.size) || file.size < 0) return "inline-only";
    if (file.size > runnerVisionMaxBytes) return "too-large";
    totalBytes += file.size;
  }
  return totalBytes > runnerVisionMaxBytes ? "total-too-large" : null;
}

function ComposerAttachmentButton({
  canUpload,
  activeModelName,
  runnerMode = false,
}: {
  canUpload: boolean;
  activeModelName?: string;
  runnerMode?: boolean;
}) {
  const t = useMessages(uiMessages);
  const aui = useAui();
  const attachments = useAuiState((s) => s.composer.attachments);
  const addRunnerImages = useCallback(
    (files: FileList | null) => {
      if (!files?.length) return;
      const selectedFiles = Array.from(files);
      const error = getRunnerVisionAttachmentError([
        ...attachments,
        ...selectedFiles.map((file) => ({ file, contentType: file.type })),
      ]);
      if (error) {
        toast.error(
          t(
            error === "too-large"
              ? "Each Runner image must be 512 KiB or smaller."
              : error === "total-too-large"
                ? "Runner images must total 512 KiB or less."
                : "Runner accepts inline PNG, JPEG, and WebP images only.",
          ),
        );
        return;
      }
      void Promise.all(
        selectedFiles.map((file) => aui.composer.addAttachment(file)),
      );
    },
    [attachments, aui, t],
  );

  if (!canUpload) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon"
            type="button"
            variant="ghost"
            disabled
            data-testid="composer-attachment-button"
            aria-label={t(
              runnerMode
                ? "Runner image support is unavailable"
                : "Attachments are not supported",
            )}
            className="size-9 shrink-0 rounded-lg text-muted-foreground/30 cursor-not-allowed opacity-50"
          >
            <Paperclip className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs text-xs">
          <p className="font-semibold text-amber-600 dark:text-amber-400">
            {t(
              runnerMode
                ? "Runner image support is unavailable"
                : "Attachments are not supported",
            )}
          </p>
          <p className="text-muted-foreground">
            {runnerMode
              ? t("The connected Runner has not announced image support.")
              : t(
                  "The current model (%{model}) does not support vision or files. Mention an employee or select a multimodal model with vision to attach files.",
                  { model: activeModelName || t("plain text") },
                )}
          </p>
        </TooltipContent>
      </Tooltip>
    );
  }

  if (runnerMode) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon"
            type="button"
            variant="ghost"
            data-testid="composer-attachment-button"
            aria-label={t("Attach Runner image")}
            title={t("Attach Runner image")}
            onClick={() => {
              const input = document.createElement("input");
              input.type = "file";
              input.multiple = true;
              input.accept = "image/png,image/jpeg,image/webp";
              input.hidden = true;
              document.body.appendChild(input);
              input.onchange = (event) => {
                addRunnerImages((event.target as HTMLInputElement).files);
                input.remove();
              };
              input.oncancel = () => input.remove();
              input.click();
            }}
            className="size-9 shrink-0 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted active:scale-95"
          >
            <Paperclip className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top">
          <p className="font-semibold text-xs">{t("Attach Runner image")}</p>
          <p className="text-[11px] text-muted-foreground">
            {t("PNG, JPEG, or WebP; up to 512 KiB total")}
          </p>
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ComposerPrimitive.AddAttachment asChild>
          <Button
            size="icon"
            type="button"
            variant="ghost"
            data-testid="composer-attachment-button"
            aria-label={t("Attach file or image")}
            title={t("Attach file or image")}
            className="size-9 shrink-0 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted active:scale-95"
          >
            <Paperclip className="size-4" />
          </Button>
        </ComposerPrimitive.AddAttachment>
      </TooltipTrigger>
      <TooltipContent side="top">
        <p className="font-semibold text-xs">{t("Attach file or image")}</p>
        <p className="text-[11px] text-muted-foreground">
          {t("Supports images, documents, and data files")}
        </p>
      </TooltipContent>
    </Tooltip>
  );
}

function ComposerActiveContext({
  activeEmployee,
  model,
  modelId,
  runnerMode,
}: {
  activeEmployee: VirtualEmployee | null;
  model: AssistantModel | null;
  modelId?: string;
  runnerMode: boolean;
}) {
  const Icon = getEmployeeAvatarIcon(activeEmployee?.avatar);
  const employeeModelLabel = runnerMode ? modelId : activeEmployee?.model;

  return (
    <div
      className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5 px-1 text-[11px] text-muted-foreground"
      data-testid="composer-active-context"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        {activeEmployee ? (
          <>
            <div className="flex size-4 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-primary">
              <Icon className="size-3" />
            </div>
            <span className="font-medium text-foreground truncate">
              {activeEmployee.name}
            </span>
            <span className="font-mono text-primary font-medium">
              @{activeEmployee.handle}
            </span>
            {employeeModelLabel ? (
              <span
                className="text-muted-foreground/60 text-[10px] truncate max-w-[110px]"
                title={employeeModelLabel}
              >
                ({employeeModelLabel})
              </span>
            ) : null}
          </>
        ) : (
          <>
            <Cpu className="size-3 text-muted-foreground shrink-0" />
            <span className="truncate font-medium text-foreground/80">
              {model?.name || modelId || "Modelo predeterminado"}
            </span>
          </>
        )}
      </div>

      <ModelCapabilityBadges model={model} size="xs" />
    </div>
  );
}

function ComposerTextInput({
  employees = [],
  inputRef: externalInputRef,
  placeholder,
}: {
  employees?: VirtualEmployee[];
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  placeholder?: string;
}) {
  const t = useMessages(uiMessages);
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const localInputRef = useRef<HTMLTextAreaElement | null>(null);
  const inputRef = externalInputRef ?? localInputRef;
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const filteredEmployees = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return employees.filter(
      (e) =>
        e.status === "active" &&
        (e.handle.toLowerCase().includes(q) ||
          e.name.toLowerCase().includes(q) ||
          (e.position && e.position.toLowerCase().includes(q))),
    );
  }, [mentionQuery, employees]);

  const showMenu = mentionQuery !== null && filteredEmployees.length > 0;

  const insertEmployeeMention = useCallback((employee: VirtualEmployee) => {
    const textarea = inputRef.current;
    if (!textarea) return;

    const val = textarea.value;
    const cursor = textarea.selectionStart ?? val.length;
    const beforeCursor = val.slice(0, cursor);
    const afterCursor = val.slice(cursor);

    const atIndex = beforeCursor.lastIndexOf("@");
    if (atIndex !== -1) {
      const newBefore = beforeCursor.slice(0, atIndex) + `@${employee.handle} `;
      const nextVal = newBefore + afterCursor;

      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      if (setter) {
        setter.call(textarea, nextVal);
      } else {
        textarea.value = nextVal;
      }
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      textarea.focus();
      const nextPos = newBefore.length;
      textarea.setSelectionRange(nextPos, nextPos);
    }
    setMentionQuery(null);
  }, []);

  const handleInputOrSelection = useCallback(() => {
    const textarea = inputRef.current;
    if (!textarea) return;
    const val = textarea.value;
    const cursor = textarea.selectionStart ?? val.length;
    const beforeCursor = val.slice(0, cursor);

    const match = beforeCursor.match(/(?:^|\s)@([a-zA-Z0-9_-]*)$/);
    if (match) {
      setMentionQuery(match[1]);
      setSelectedIndex(0);
    } else {
      setMentionQuery(null);
    }
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (!showMenu || filteredEmployees.length === 0) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % filteredEmployees.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex(
          (prev) =>
            (prev - 1 + filteredEmployees.length) % filteredEmployees.length,
        );
      } else if (e.key === "Enter" || e.key === "Tab") {
        if (!e.shiftKey) {
          e.preventDefault();
          const target = filteredEmployees[selectedIndex];
          if (target) {
            insertEmployeeMention(target);
          }
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        setMentionQuery(null);
      }
    },
    [showMenu, filteredEmployees, selectedIndex, insertEmployeeMention],
  );

  return (
    <div className="relative flex min-w-0 flex-1 items-center max-md:order-first max-md:basis-full">
      {showMenu ? (
        <div
          className="absolute bottom-full left-0 mb-2 max-h-56 w-72 max-w-full overflow-y-auto rounded-xl border border-border/80 bg-popover/95 p-1.5 shadow-xl backdrop-blur-md z-50 animate-in fade-in slide-in-from-bottom-2 duration-150"
          data-testid="assistant-mention-popover"
        >
          <div className="mb-1 flex items-center justify-between border-b border-border/40 px-2 py-1 text-[11px] font-semibold text-muted-foreground">
            <span>Empleados Virtuales</span>
            <span className="text-[10px] text-muted-foreground/60">
              ↑↓ • Enter
            </span>
          </div>
          {filteredEmployees.map((emp, idx) => {
            const Icon = getEmployeeAvatarIcon(emp.avatar);
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={emp.id}
                type="button"
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors max-md:min-h-11 max-md:text-sm",
                  isSelected
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-muted/80",
                )}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertEmployeeMention(emp);
                }}
              >
                <div
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-md",
                    isSelected
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-primary/10 text-primary",
                  )}
                >
                  <Icon className="size-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-semibold">{emp.name}</span>
                    <span
                      className={cn(
                        "font-mono text-[10px]",
                        isSelected
                          ? "text-primary-foreground/80"
                          : "font-medium text-primary",
                      )}
                    >
                      @{emp.handle}
                    </span>
                  </div>
                  {emp.position ? (
                    <p
                      className={cn(
                        "truncate text-[10px]",
                        isSelected
                          ? "text-primary-foreground/70"
                          : "text-muted-foreground",
                      )}
                    >
                      {emp.position}
                    </p>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      ) : null}

      <ComposerPrimitive.Input
        ref={inputRef}
        unstable_insertNewlineOnTouchEnter
        onInput={handleInputOrSelection}
        onClick={handleInputOrSelection}
        onKeyDown={handleKeyDown}
        className="min-h-10 max-h-32 flex-1 resize-none bg-transparent px-3 py-2 text-sm font-normal leading-normal outline-none placeholder:text-muted-foreground/70"
        placeholder={
          isRunning
            ? t("The assistant is responding…")
            : (placeholder ?? t("Write a request or mention @employee…"))
        }
        aria-label={t("Message for the assistant")}
        rows={1}
      />
    </div>
  );
}

function ComposerActionButton({ disabled }: { disabled: boolean }) {
  const t = useMessages(uiMessages);
  const isRunning = useAuiState((s) => s.thread.isRunning);

  if (isRunning) {
    return (
      <ComposerPrimitive.Cancel asChild>
        <Button
          size="icon"
          type="button"
          variant="outline"
          aria-label={t("Stop response")}
          title={t("Stop response")}
          className="size-9 shrink-0 rounded-lg border-destructive/30 text-destructive max-md:ml-auto hover:bg-destructive/10 hover:text-destructive active:scale-95"
        >
          <Square className="size-3.5 fill-current" />
        </Button>
      </ComposerPrimitive.Cancel>
    );
  }

  return (
    <ComposerPrimitive.Send asChild disabled={disabled}>
      <Button
        size="icon"
        type="submit"
        aria-label={t("Send message")}
        className="size-9 shrink-0 rounded-lg bg-primary text-primary-foreground max-md:ml-auto transition-transform hover:bg-primary/90 active:scale-95 disabled:opacity-40"
      >
        <SendHorizontal className="size-4" />
      </Button>
    </ComposerPrimitive.Send>
  );
}

function ComposerFooterInfo() {
  const t = useMessages(uiMessages);
  const isRunning = useAuiState((s) => s.thread.isRunning);
  return isRunning ? null : (
    <p className="assistant-keyboard-hint mt-2 hidden px-1 text-right text-xs text-muted-foreground md:pointer-fine:block">
      {t("Enter to send • Shift + Enter for a new line")}
    </p>
  );
}

type AssistantProvider = "default" | "openrouter" | "companion-runner";

function ComposerSection({
  employees = [],
  models = [],
  summary,
  runnerVisionAvailable,
  placeholder,
  provider,
  onProviderChange,
}: {
  employees: VirtualEmployee[];
  models: AssistantModel[];
  summary: AssistantConfigurationSummary | null;
  runnerVisionAvailable: boolean;
  placeholder?: string;
  provider: AssistantProvider;
  onProviderChange: (provider: AssistantProvider) => void;
}) {
  const t = useMessages(uiMessages);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const threadMessages = useAuiState((s) => s.thread.messages);

  let activeEmployee: VirtualEmployee | null = null;
  if (employees.length > 0 && Array.isArray(threadMessages)) {
    for (let i = threadMessages.length - 1; i >= 0; i--) {
      const item = threadMessages[i];
      if (item?.role === "user") {
        const text = extractUserText(item);
        const found = findMentionedEmployee(text, employees);
        if (found) {
          activeEmployee = found;
          break;
        }
      }
    }
  }

  const fallbackModelId =
    summary?.tenants?.[0]?.model ||
    summary?.global?.model ||
    summary?.deployment?.model ||
    "";
  const useRunner =
    (provider === "default" ? activeEmployee?.inferenceProvider : provider) ===
    "companion-runner";
  const activeModelId = useRunner
    ? "Savia Companion Runner"
    : activeEmployee?.model || fallbackModelId;
  const resolvedModel = useRunner
    ? null
    : models.find((m) => m.id === activeModelId) ?? null;

  const canUpload = useRunner
    ? runnerVisionAvailable
    : resolvedModel
      ? Boolean(
          resolvedModel.modalities?.image || resolvedModel.modalities?.file,
        )
      : true;
  const stagedAttachments = useAuiState((s) => s.composer.attachments);
  const runnerAttachmentError = useRunner
    ? stagedAttachments.length === 0
      ? null
      : runnerVisionAvailable
        ? getRunnerVisionAttachmentError(stagedAttachments)
        : "capability-unavailable"
    : null;

  return (
    <div className="assistant-composer border-t border-border/60 bg-background/95 p-3.5 backdrop-blur-xs sm:p-4">
      <details className="mb-2 text-xs text-muted-foreground max-md:mb-1 max-md:text-sm">
        <summary className="w-fit cursor-pointer rounded-sm py-1 focus-visible:outline-2 focus-visible:outline-ring savia-disclosure">
          {t("Assistant options")}
        </summary>
        <label className="my-2 flex flex-wrap items-center gap-2">
          <span>{t("AI provider")}</span>
          <select
            className="rounded-md border border-input bg-background px-2 py-1 text-foreground"
            value={provider}
            onChange={(event) =>
              onProviderChange(
                event.target.value === "companion-runner" ||
                  event.target.value === "openrouter"
                  ? event.target.value
                  : "default",
              )
            }
          >
            <option value="default">{t("Configured AI provider")}</option>
            <option value="openrouter">OpenRouter</option>
            <option value="companion-runner">Savia Companion Runner</option>
          </select>
        </label>
        <ComposerActiveContext
          activeEmployee={activeEmployee}
          model={resolvedModel}
          modelId={activeModelId}
          runnerMode={useRunner}
        />
      </details>
      <ComposerPrimitive.Root className="relative flex flex-col gap-1.5 rounded-xl border border-input bg-card p-1.5 shadow-2xs transition-all focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-ring/30">
        <div className="flex flex-wrap gap-1 px-1 empty:hidden">
          <ComposerPrimitive.Attachments
            components={{
              Attachment: ComposerAttachment,
            }}
          />
        </div>
        <div className="flex items-end gap-1.5 max-md:flex-wrap">
          <ComposerAttachmentButton
            canUpload={canUpload}
            activeModelName={resolvedModel?.name || activeModelId}
            runnerMode={useRunner}
          />
          <VoiceDictationButton inputRef={composerInputRef} />
          <ComposerTextInput
            employees={employees}
            inputRef={composerInputRef}
            placeholder={placeholder}
          />
          <ComposerActionButton disabled={Boolean(runnerAttachmentError)} />
        </div>
        {runnerAttachmentError && (
          <p role="status" className="px-2 pb-1 text-xs text-destructive">
            {runnerAttachmentError === "capability-unavailable"
              ? t(
                  "Runner image support is no longer available. Remove staged images or choose another provider.",
                )
              : t(
                  "These attachments cannot be sent to Runner. Remove them or choose another provider.",
                )}
          </p>
        )}
      </ComposerPrimitive.Root>
      <ComposerFooterInfo />
    </div>
  );
}

export type PanelDraft = {
  value?: { tenantId: number | null; text: string };
};

export function AssistantConversation({
  threadId,
  panelDraft,
  initialMessages,
  onSaveThread,
  onOpenHistory,
  threadTitle,
  onRunningChange,
  recordingContext,
  disabled = false,
}: {
  threadId: string;
  panelDraft?: PanelDraft;
  initialMessages: StoredUIMessage[];
  onSaveThread: (
    threadId: string,
    messages: StoredUIMessage[],
  ) => Promise<void>;
  onOpenHistory: () => void;
  threadTitle?: string;
  onRunningChange?: (isRunning: boolean) => void;
  recordingContext?: RecordingContext;
  disabled?: boolean;
}) {
  const t = useMessages(uiMessages);
  const syncText = useMessages(assistantSyncMessages);
  const saveRef = useRef(onSaveThread);
  saveRef.current = onSaveThread;
  const { apiClient, authSession, assistantConfiguration, virtualEmployees } =
    useAppServices();
  const [employees, setEmployees] = useState<VirtualEmployee[]>([]);
  const [models, setModels] = useState<AssistantModel[]>([]);
  const [provider, setProvider] = useState<AssistantProvider>("default");
  const [runnerVisionAvailable, setRunnerVisionAvailable] = useState(false);
  const [summary, setSummary] = useState<AssistantConfigurationSummary | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    if (assistantConfiguration) {
      if (typeof assistantConfiguration.models === "function") {
        assistantConfiguration
          .models()
          .then((m) => {
            if (active) setModels(m);
          })
          .catch(() => {});
      }
      if (typeof assistantConfiguration.summary === "function") {
        assistantConfiguration
          .summary()
          .then((s) => {
            if (active) setSummary(s);
          })
          .catch(() => {});
      }
    }
    return () => {
      active = false;
    };
  }, [assistantConfiguration]);

  useEffect(() => {
    let active = true;
    if (virtualEmployees && typeof virtualEmployees.list === "function") {
      virtualEmployees
        .list()
        .then((data) => {
          if (active) {
            setEmployees(data.filter((e) => e.status === "active"));
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [virtualEmployees]);

  useEffect(() => {
    let active = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const loadRunnerVision = async () => {
      try {
        const presence = await apiClient.get<unknown>(
          "/v1/companion/runner/status",
          { signal: controller.signal },
        );
        if (active)
          setRunnerVisionAvailable(hasRunnerVisionCapability(presence));
      } catch {
        if (active) setRunnerVisionAvailable(false);
      } finally {
        if (active) timeout = setTimeout(loadRunnerVision, 15_000);
      }
    };
    void loadRunnerVision();
    return () => {
      active = false;
      if (timeout) clearTimeout(timeout);
      controller.abort();
    };
  }, [apiClient]);

  const apiUrl = import.meta.env.VITE_SAVIA_API_URL ?? window.location.origin;
  const activeScreenContext = useActiveScreenContext();
  const transport = useMemo(
    () =>
      new AssistantChatTransport({
        api: assistantApiUrl(apiUrl),
        credentials: "include",
        body: {
          threadId,
          ...(provider !== "default" ? { provider } : {}),
          ...(activeScreenContext ? { activeScreenContext } : {}),
        },
        fetch: async (input, init) => {
          const body = JSON.parse(String(init?.body ?? "{}"));
          if (Array.isArray(body.messages)) {
            await saveRef.current(threadId, body.messages);
          }
          return fetch(input, init);
        },
        headers: async (): Promise<Headers> => {
          const accessToken = await authSession.getAccessToken();
          const headers = new Headers();
          if (accessToken) {
            headers.set("Authorization", `Bearer ${accessToken}`);
          }
          return headers;
        },
      }),
    [apiUrl, authSession, threadId, activeScreenContext, provider],
  );
  const runtime = useChatRuntime({
    transport,
    messages: initialMessages as any,
    onFinish: ({ messages }) => {
      void saveRef
        .current(threadId, messages as unknown as StoredUIMessage[])
        .catch(() => {});
    },
  });

  // The sheet unmounts its content after closing. Keep only unsent plain
  // text in the parent panel and wait for the existing tenant verification
  // before restoring it. Never replace input typed while that read was pending.
  const [draftTenant, setDraftTenant] = useState<number | null>();
  useLayoutEffect(() => {
    if (!panelDraft || draftTenant === undefined) return;
    const composer = runtime.thread.composer;
    const saved = panelDraft.value;
    panelDraft.value = undefined;
    const current = composer.getState();
    if (
      saved?.tenantId === draftTenant &&
      !current.text &&
      !current.attachments.length
    )
      composer.setText(saved.text);
    return () => {
      const { text, attachments } = composer.getState();
      panelDraft.value =
        text && !attachments.length
          ? { tenantId: draftTenant, text }
          : undefined;
    };
  }, [runtime, panelDraft, draftTenant]);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <RuntimeStatusSync onStatusChange={onRunningChange} />
      <ThreadPrimitive.Root className="flex min-h-0 flex-1 flex-col">
        {recordingContext ? (
          <div className="assistant-recording-context border-b px-4 py-3 text-sm">
            <p className="text-xs text-muted-foreground">
              {syncText("Recording context")}
            </p>
            <p className="mt-1 break-words font-medium">
              {recordingContext.title}
            </p>
          </div>
        ) : (
          <ActiveTenantSelector
            client={assistantConfiguration}
            onScope={panelDraft ? setDraftTenant : undefined}
          />
        )}
        {activeScreenContext?.summary && !recordingContext && (
          <div
            data-testid="assistant-active-screen-badge"
            className="flex items-center gap-2 border-b bg-muted/40 px-4 py-1.5 text-xs text-muted-foreground"
          >
            <Sparkles className="size-3.5 shrink-0 text-primary" />
            <span className="truncate">
              {activeScreenContext.entityType
                ? `${activeScreenContext.entityType}: `
                : ""}
              {activeScreenContext.summary}
            </span>
          </div>
        )}
        <ThreadPrimitive.Viewport
          className="assistant-message-list flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-5"
          autoScroll
        >
          <ThreadPrimitive.Empty>
            {recordingContext ? (
              <div className="my-auto py-8">
                <h3 className="text-base font-medium">
                  {syncText("Chat about these notes")}
                </h3>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  {syncText(
                    "Ask about decisions, tasks, or details in this recording.",
                  )}
                </p>
                <div className="mt-6 flex flex-col items-start gap-2">
                  {(
                    [
                      "Summarize the decisions",
                      "What tasks are still pending?",
                    ] as const
                  ).map((prompt) => (
                    <ThreadPrimitive.Suggestion
                      key={prompt}
                      prompt={syncText(prompt)}
                      send={false}
                      asChild
                    >
                      <Button
                        variant="outline"
                        className="h-auto min-h-11 whitespace-normal text-left"
                        disabled={disabled}
                      >
                        {syncText(prompt)}
                      </Button>
                    </ThreadPrimitive.Suggestion>
                  ))}
                </div>
              </div>
            ) : (
              <div className="my-auto flex flex-1 flex-col items-center justify-center p-4 text-center">
                <div className="relative mb-3 flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/20 via-primary/10 to-transparent p-0.5 shadow-inner">
                  <div className="flex size-full items-center justify-center rounded-[14px] border border-primary/20 bg-card">
                    <Sparkles className="size-5 text-primary" />
                  </div>
                </div>
                <h3 className="text-sm font-semibold tracking-tight text-foreground sm:text-base">
                  {t("How can I help today?")}
                </h3>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
                  {t(
                    "Browse collections, search for customers, analyze metrics, and create interactive charts from your Studio data.",
                  )}
                </p>

                {employees.length > 0 ? (
                  <div className="mt-4 w-full max-w-sm space-y-2">
                    <p className="px-1 text-left text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
                      {t("Virtual employees (@mention)")}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {employees.map((emp) => {
                        const Icon = getEmployeeAvatarIcon(emp.avatar);
                        return (
                          <ThreadPrimitive.Suggestion
                            key={emp.id}
                            prompt={`@${emp.handle} `}
                            send={false}
                            asChild
                          >
                            <button
                              type="button"
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/20 bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-all hover:border-primary/40 hover:bg-muted/60"
                              title={emp.position ?? emp.name}
                            >
                              <Icon className="size-3 text-primary shrink-0" />
                              <span>{emp.name}</span>
                              <span className="font-mono text-[10px] font-medium text-primary">
                                @{emp.handle}
                              </span>
                            </button>
                          </ThreadPrimitive.Suggestion>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                <div className="mt-5 w-full max-w-sm space-y-2">
                  <p className="px-1 text-left text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
                    {t("Suggested queries")}
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {quickPrompts.map((item) => (
                      <ThreadPrimitive.Suggestion
                        key={item.label}
                        prompt={t(item.prompt as keyof typeof uiMessages)}
                        send
                        asChild
                      >
                        <button
                          type="button"
                          className="group flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-border/60 bg-card/60 px-3.5 py-2.5 text-left text-xs font-medium text-foreground shadow-2xs transition-all hover:border-primary/40 hover:bg-muted/50"
                        >
                          <item.icon className="size-4 shrink-0 text-primary/70 transition-colors group-hover:text-primary" />
                          <span className="flex-1 truncate">
                            {t(item.label as keyof typeof uiMessages)}
                          </span>
                        </button>
                      </ThreadPrimitive.Suggestion>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </ThreadPrimitive.Empty>

          <ThreadPrimitive.Messages>
            {({ message }) => (
              <ChatMessage
                isUser={message.role === "user"}
                message={message}
                employees={employees}
              />
            )}
          </ThreadPrimitive.Messages>

          <AssistantRunningIndicator employees={employees} />
        </ThreadPrimitive.Viewport>
        <fieldset disabled={disabled} className="min-w-0" aria-busy={disabled}>
          <ComposerSection
            employees={employees}
            models={models}
            summary={summary}
            runnerVisionAvailable={runnerVisionAvailable}
            provider={provider}
            onProviderChange={setProvider}
            placeholder={
              recordingContext ? syncText("Ask about these notes…") : undefined
            }
          />
        </fieldset>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}
