import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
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
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useMessages } from "@/i18n/core";
import { uiMessages } from "@/i18n/locales/ui";
import { cn } from "@/lib/utils";
import {
  getPluginAssistantProvider,
  subscribePluginAssistantProvider,
} from "@savia/studio-shared/plugin-assistant";
import { useAppServices } from "./assistant-context";
import { assistantExternalMessages } from "./assistant-external-messages";
import { assistantSyncMessages } from "./assistant-sync-messages";
import { AssistantSyncStatus } from "./assistant-sync-status";
import { AssistantThreadList } from "./assistant-thread-list";
import { useAssistantThreads } from "./use-assistant-threads";

const loadConversation = () => import("./assistant-conversation");
const AssistantConversation = lazy(async () => ({
  default: (await loadConversation()).AssistantConversation,
}));
const ExternalAssistantConversation = lazy(async () => ({
  default: (await loadConversation()).ExternalAssistantConversation,
}));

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

export function AssistantBar() {
  const { apiClient } = useAppServices();
  const [expanded, setExpanded] = useState(false);
  const t = useMessages(uiMessages);
  const txExternal = useMessages(assistantExternalMessages);
  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"chat" | "history">("chat");
  const externalProvider = useSyncExternalStore(
    subscribePluginAssistantProvider,
    getPluginAssistantProvider,
    () => null,
  );
  // Opening a record chat must not start the general assistant's model and
  // history requests. Keep an existing composer mounted to preserve its draft.
  const [generalStarted, setGeneralStarted] = useState(false);
  const showGeneral = open && !externalProvider;
  useEffect(() => {
    if (showGeneral) setGeneralStarted(true);
  }, [showGeneral]);
  const history = useAssistantThreads(showGeneral || (open && generalStarted));
  useEffect(() => {
    if (open) void loadConversation().catch(() => undefined);
  }, [open]);
  const { threads, activeThread } = history;
  const activeThreadId = activeThread?.id ?? null;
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
      setOpen(true);
    }
  }, [externalProvider]);
  const returnToGeneralAssistant = () => externalProvider?.close();

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          externalProvider?.close();
          setGeneralStarted(false);
        }
        setOpen(next);
      }}
    >
      <SheetTrigger asChild>
        <Button
          className={cn(
            "size-11 shrink-0 gap-2.5 rounded-full border border-primary/20 bg-primary p-0 font-medium text-primary-foreground transition-all hover:bg-primary/90",
            "sm:fixed sm:right-6 sm:bottom-6 sm:z-40 sm:h-12 sm:w-auto sm:px-4.5 sm:shadow-xl sm:hover:scale-[1.02] sm:active:scale-[0.98]",
            "sm:group-has-[[data-slot=workspace-notice]]/workspace:static sm:group-has-[[data-slot=workspace-notice]]/workspace:h-8 sm:group-has-[[data-slot=workspace-notice]]/workspace:px-3 sm:group-has-[[data-slot=workspace-notice]]/workspace:shadow-none",
          )}
          aria-label={t("Abrir asistente")}
        >
          <Sparkles className="size-4" />
          <span className="hidden sm:inline">{t("Asistente")}</span>
        </Button>
      </SheetTrigger>
      <SheetContent
        className={cn(
          "flex h-full w-full flex-col gap-0 p-0",
          // A quick reopen can remount the overlay after the still-exiting panel.
          externalProvider && "z-[51]",
          expanded
            ? "sm:w-[min(72rem,calc(100vw-2rem))] sm:max-w-none"
            : externalProvider
              ? "sm:max-w-2xl"
              : "sm:max-w-xl",
        )}
      >
        <SheetHeader className="border-b border-border/60 bg-card/60 px-4 py-3 backdrop-blur-xs">
          <div className="flex items-center justify-between gap-2 pr-8">
            {externalProvider ? (
              <div>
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
                  <p className="text-[11px] text-muted-foreground">
                    {t("Previous conversations")}
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary shadow-2xs">
                  <Sparkles className="size-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <SheetTitle className="text-sm font-semibold tracking-tight text-foreground">
                      {t("Savia assistant")}
                    </SheetTitle>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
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
                    className="relative h-8 gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/70"
                    aria-label={t("Show history")}
                    title={t("Conversation history")}
                  >
                    <History className="size-3.5" />
                    <span className="hidden sm:inline">{t("History")}</span>
                    {threads.length > 0 ? (
                      <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/15 px-1 text-[10px] font-semibold text-primary">
                        {threads.length}
                      </span>
                    ) : null}
                  </Button>

                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={handleNewThread}
                    disabled={isAssistantBusy || history.saving}
                    className="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70"
                    aria-label={t("New conversation")}
                    title={t("New conversation")}
                  >
                    <SquarePen className="size-4" />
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
          {(showGeneral || generalStarted) &&
          viewMode === "chat" &&
          activeThread ? (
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
                key={`${activeThreadId}:${history.epoch}`}
                threadId={activeThreadId ?? "fresh"}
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
    </Sheet>
  );
}
