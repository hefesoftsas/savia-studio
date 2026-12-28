import "./assistant-panel.css";
import { useSessionGeneration } from "@/auth/session-scope";
import type { PanelDraft } from "./assistant-conversation";
import { preloadablePage } from "@/preloadable-page";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  History,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Plus,
  Sparkles,
  SquarePen,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useMessages } from "@/i18n/core";
import { uiMessages } from "@/i18n/locales/ui";
import { cn } from "@/lib/utils";
import type { PluginAssistantProvider } from "@savia/studio-shared/plugin-assistant";
import { useAppServices } from "./assistant-context";
import { assistantExternalMessages } from "./assistant-external-messages";
import { assistantSyncMessages } from "./assistant-sync-messages";
import { AssistantSyncStatus } from "./assistant-sync-status";
import { AssistantThreadList } from "./assistant-thread-list";
import { useAssistantThreads } from "./use-assistant-threads";

const loadConversation = () => import("./assistant-conversation");
const AssistantConversation = preloadablePage(async () => ({
  default: (await loadConversation()).AssistantConversation,
})).withLoading(ConversationLoading);
const ExternalAssistantConversation = preloadablePage(async () => ({
  default: (await loadConversation()).ExternalAssistantConversation,
})).withLoading(ConversationLoading);

function ConversationLoading() {
  const t = useMessages(assistantSyncMessages);
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 p-4 text-sm text-muted-foreground"
    >
      <LoaderCircle
        className="size-4 motion-safe:animate-spin"
        aria-hidden="true"
      />
      {t("Loading conversations…")}
    </div>
  );
}

export default function AssistantPanel({
  open,
  externalProvider,
}: {
  open: boolean;
  externalProvider: PluginAssistantProvider | null;
}) {
  const { apiClient } = useAppServices();
  const [expanded, setExpanded] = useState(false);
  const t = useMessages(uiMessages);
  const txExternal = useMessages(assistantExternalMessages);
  const [viewMode, setViewMode] = useState<"chat" | "history">("chat");
  // Record chats must not start general assistant model and history reads.
  // Keep a started composer mounted across close/reopen to preserve its draft.
  const [generalStarted, setGeneralStarted] = useState(false);
  const showGeneral = open && !externalProvider;
  useEffect(() => {
    if (showGeneral) setGeneralStarted(true);
  }, [showGeneral]);
  const history = useAssistantThreads(showGeneral || (open && generalStarted));
  const { threads, activeThread } = history;
  const activeThreadId = activeThread?.id ?? null;
  const owner = useSessionGeneration();
  // One in-memory slot, discarded on thread replacement or sign-out.
  const panelDraft = useMemo<PanelDraft>(
    () => ({}),
    [owner, apiClient, activeThreadId, history.epoch],
  );
  const [isAssistantBusy, setIsAssistantBusy] = useState(false);
  const handleRunning = useCallback(
    (busy: boolean) => {
      setIsAssistantBusy(busy);
      history.setRunning(busy);
    },
    [history.setRunning],
  );
  const handleOpenHistory = () => {
    void history.refresh();
    setViewMode("history");
  };
  const handleSelectThread = (id: string) => {
    history.select(id);
    setViewMode("chat");
  };
  const handleNewThread = () => {
    void history.create();
    setViewMode("chat");
  };
  const handleDeleteThread = (id: string) => {
    void history.remove(id);
  };
  useEffect(() => {
    if (externalProvider) {
      setViewMode("chat");
    }
  }, [externalProvider]);
  const returnToGeneralAssistant = () => externalProvider?.close();

  return (
    <SheetContent
      onOpenAutoFocus={(event) => {
        // Focusing the expand control would open its tooltip and consume Escape.
        if (event.currentTarget instanceof HTMLElement) {
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
        }
      }}
      className={cn(
        "assistant-panel flex h-full w-full flex-col gap-0 p-0",
        expanded
          ? "sm:w-[min(72rem,calc(100vw-2rem))] sm:max-w-none"
          : externalProvider
            ? "sm:max-w-2xl"
            : "sm:max-w-xl",
      )}
    >
      <SheetHeader className="border-b border-border/60 bg-card/60 px-4 py-3 backdrop-blur-xs max-sm:py-2">
        <div className="flex items-center justify-between gap-2 pr-11 max-sm:grid max-sm:min-h-11 max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-1">
          {externalProvider ? (
            <div className="min-w-0 wrap-anywhere">
              <SheetTitle className="break-words text-base font-semibold leading-snug text-foreground">
                {externalProvider.title}
              </SheetTitle>
              <p className="text-[11px] text-muted-foreground">
                {txExternal("Plugin assistant")}
              </p>
            </div>
          ) : viewMode === "history" ? (
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="icon"
                className="size-8 rounded-lg text-muted-foreground hover:text-foreground"
                onClick={() => setViewMode("chat")}
                aria-label={t("Back to chat")}
              >
                <ArrowLeft className="size-4" />
              </Button>
              <div>
                <SheetTitle className="text-sm font-semibold tracking-tight text-foreground">
                  {t("History")}
                </SheetTitle>
                <p className="hidden text-[11px] text-muted-foreground sm:block">
                  {t("Previous conversations")}
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              <div className="hidden size-8 items-center justify-center rounded-lg bg-primary/10 text-primary shadow-2xs sm:flex">
                <Sparkles className="size-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <SheetTitle className="text-sm font-semibold tracking-tight text-foreground">
                    {t("Savia assistant")}
                  </SheetTitle>
                </div>
                <p className="hidden text-[11px] text-muted-foreground sm:block">
                  {t("Answers to help you decide and act")}
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="hidden sm:inline-flex"
                  data-assistant-resize=""
                  aria-label={txExternal(
                    expanded ? "Restore chat size" : "Expand chat",
                  )}
                  title={txExternal(
                    expanded ? "Restore chat size" : "Expand chat",
                  )}
                  aria-pressed={expanded}
                  onClick={() => setExpanded((value) => !value)}
                >
                  {expanded ? (
                    <Minimize2 className="size-4" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="size-4" aria-hidden="true" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {txExternal(expanded ? "Restore chat size" : "Expand chat")}
              </TooltipContent>
            </Tooltip>
            {!externalProvider && viewMode === "chat" ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleOpenHistory}
                  disabled={isAssistantBusy || history.saving}
                  className="relative h-8 gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/70 max-sm:flex-col max-sm:gap-0.5 max-sm:px-1!"
                  aria-label={t("Show history")}
                  title={t("Conversation history")}
                >
                  <History className="size-3.5" />
                  <span>{t("History")}</span>
                  {threads.length > 0 ? (
                    <span className="hidden h-4 min-w-4 items-center justify-center rounded-full bg-primary/15 px-1 text-[10px] font-semibold text-primary sm:flex">
                      {threads.length}
                    </span>
                  ) : null}
                </Button>

                <Button
                  variant="ghost"
                  size="icon"
                  onClick={handleNewThread}
                  disabled={isAssistantBusy || history.saving}
                  className="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70 max-sm:w-auto max-sm:flex-col max-sm:gap-0.5 max-sm:px-1 max-sm:text-xs"
                  aria-label={t("New conversation")}
                  title={t("New conversation")}
                >
                  <SquarePen className="size-4" />
                  <span className="sm:hidden">{t("New")}</span>
                </Button>
              </>
            ) : !externalProvider ? (
              <Button
                size="sm"
                variant="default"
                onClick={handleNewThread}
                disabled={isAssistantBusy || history.saving}
                className="h-8 gap-1.5 rounded-lg text-xs font-medium"
              >
                <Plus className="size-3.5" />
                <span>{t("New")}</span>
              </Button>
            ) : null}
          </div>
        </div>
      </SheetHeader>

      {!externalProvider && <AssistantSyncStatus history={history} />}
      <Suspense fallback={<ConversationLoading />}>
        {externalProvider ? (
          <ExternalAssistantConversation
            key={externalProvider.sessionId}
            provider={externalProvider}
            apiClient={apiClient}
            onReturn={returnToGeneralAssistant}
          />
        ) : null}
        {viewMode === "chat" && activeThread ? (
          <div
            className={cn(
              "min-h-0 flex-1 flex-col",
              externalProvider ? "hidden" : "flex",
            )}
            hidden={Boolean(externalProvider)}
            aria-hidden={externalProvider ? true : undefined}
            inert={Boolean(externalProvider)}
          >
            <AssistantConversation
              key={`${owner}:${activeThreadId}:${history.epoch}`}
              threadId={activeThreadId ?? "fresh"}
              panelDraft={panelDraft}
              initialMessages={activeThread?.messages ?? []}
              onSaveThread={history.save}
              onOpenHistory={handleOpenHistory}
              threadTitle={activeThread?.title}
              onRunningChange={handleRunning}
              recordingContext={activeThread.context}
              disabled={Boolean(history.error)}
            />
          </div>
        ) : history.loading ? null : viewMode === "history" ? (
          <AssistantThreadList
            threads={threads}
            activeThreadId={activeThreadId}
            onSelectThread={handleSelectThread}
            onNewThread={handleNewThread}
            onDeleteThread={handleDeleteThread}
          />
        ) : null}
      </Suspense>
    </SheetContent>
  );
}
