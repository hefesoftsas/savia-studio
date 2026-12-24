import "./recording-sessions.css";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { AudioLines, Download, Pencil, RefreshCw, Trash2 } from "lucide-react";
import type { ApiClient } from "@/api/api-client";
import type {
  RecordingTextProvider,
  RecordingTranscriptionProvider,
} from "./client";
import { MeetingFollowUp } from "./meeting-follow-up";
import { MeetingPlayer } from "./meeting-player";
import { MeetingRecovery } from "./meeting-recovery";
import { audioEnd } from "./meeting-save";
import { meetingMessages } from "@/i18n/locales/meeting";
import { RecordingSummaryProvider } from "./recording-summary-provider";
import { sessionTime, TranscriptReview } from "./transcript-review";
import { downloadRecordingFile } from "./recording-files";
import { isReadAccessDenied, isReadMissing } from "@/queries/read-state";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAppLocale, intlLocale, useMessages } from "@/i18n/core";
import { companionMessages } from "@/i18n/locales/companion";
import { SessionSourcePlayer } from "./session-player-source";
import {
  CompanionSessionsClient,
  type RecordingSession,
  type SessionChunk,
} from "./sessions-client";
const RecordingAssistant = lazy(() =>
  import("../assistant/recording-assistant").then((module) => ({
    default: module.RecordingAssistant,
  })),
);
export { sessionTime };
const active = (session: RecordingSession) =>
  ["queued", "transcribing", "summarizing"].includes(session.job.status);
export const TRANSCRIPT_LANGUAGES = [
  { code: "es", name: "Español" },
  { code: "en", name: "English" },
  { code: "pt", name: "Português" },
  { code: "fr", name: "Français" },
  { code: "de", name: "Deutsch" },
  { code: "it", name: "Italiano" },
] as const;
const languageName = (code: string) =>
  TRANSCRIPT_LANGUAGES.find((item) => item.code === code)?.name ?? code;
export function RecordingSessions({
  api,
  requestId,
  activeId,
  onReturnToMeeting,
  onSessionChange,
}: {
  api: ApiClient;
  requestId?: string;
  activeId?: string;
  onReturnToMeeting?: () => void;
  onSessionChange?: (id?: string) => void;
}) {
  const m = useMessages(meetingMessages);
  const sessionGeneration = useSessionGeneration();
  const client = useMemo(
    () => new CompanionSessionsClient(api),
    [api, sessionGeneration],
  );
  const t = useMessages(companionMessages);
  const locale = useAppLocale();
  const formatDate = (value: string) => {
    try {
      return new Date(value).toLocaleString(intlLocale(locale), {
        dateStyle: "medium",
        timeStyle: "short",
      });
    } catch {
      return value;
    }
  };
  const [{ sessions, selected }, setList] = useState<{
    sessions: RecordingSession[];
    selected: string | null;
  }>({ sessions: [], selected: null });
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadedListClient, setLoadedListClient] =
    useState<CompanionSessionsClient | null>(null);
  const [successfulListClient, setSuccessfulListClient] =
    useState<CompanionSessionsClient | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const scope = useRef({
    client,
    sessionGeneration,
    mounted: true,
    revision: 0,
    changes: new Map<string, { name: string | null; revision: number }>(),
  });
  if (
    scope.current.client !== client ||
    scope.current.sessionGeneration !== sessionGeneration
  )
    scope.current = {
      client,
      sessionGeneration,
      mounted: scope.current.mounted,
      revision: 0,
      changes: new Map(),
    };
  useEffect(() => {
    scope.current.mounted = true;
    return () => {
      scope.current.mounted = false;
    };
  }, []);
  const hasCurrentScope = loadedListClient === client;
  const hasSuccessfulList = successfulListClient === client;
  const handleDetailDenied = useCallback(() => {
    setList((previous) => ({ ...previous, selected: null }));
    setError(true);
  }, []);
  const renderScope = scope.current;
  const publishChange = (id: string, name: string | null) => {
    if (
      !renderScope.mounted ||
      scope.current !== renderScope ||
      getSessionGeneration() !== sessionGeneration
    )
      return;
    if (name !== null && renderScope.changes.get(id)?.name === null) return;
    renderScope.changes.set(id, { name, revision: ++renderScope.revision });
    setList((previous) => {
      if (name !== null)
        return {
          ...previous,
          sessions: previous.sessions.map((item) =>
            item.id === id ? { ...item, name } : item,
          ),
        };
      const remaining = previous.sessions.filter((item) => item.id !== id);
      return {
        sessions: remaining,
        selected:
          previous.selected === id
            ? (remaining[0]?.id ?? null)
            : previous.selected,
      };
    });
  };
  async function load(next?: string) {
    const version = ++generation.current;
    const hadCurrentScope = loadedListClient === client;
    const requestScope = scope.current;
    const revisionAtStart = requestScope.revision;
    const isCurrent = () =>
      version === generation.current &&
      scope.current === requestScope &&
      getSessionGeneration() === sessionGeneration;
    setLoading(true);
    setError(false);
    try {
      const result = await client.list(next);
      if (!isCurrent()) return;
      if (
        !next &&
        requestId &&
        !result.sessions.some((row) => row.id === requestId)
      ) {
        try {
          const linked = await client.get(requestId);
          if (!isCurrent()) return;
          result.sessions.unshift(linked);
        } catch (error) {
          if (!isCurrent()) return;
          if (!isReadMissing(error)) throw error;
          setError(true);
        }
      }
      // Keep changes that completed after this request started.
      const currentRows = result.sessions.flatMap((item) => {
        const change = requestScope.changes.get(item.id);
        if (!change || change.revision <= revisionAtStart) return [item];
        return change.name === null ? [] : [{ ...item, name: change.name }];
      });
      setSuccessfulListClient(client);
      setList((previous) =>
        next
          ? {
              sessions: [
                ...previous.sessions,
                ...currentRows.filter(
                  (item) =>
                    !previous.sessions.some((old) => old.id === item.id),
                ),
              ],
              selected: previous.sessions.length
                ? previous.selected
                : (currentRows[0]?.id ?? null),
            }
          : {
              sessions: currentRows,
              selected:
                requestId && currentRows.some((row) => row.id === requestId)
                  ? requestId
                  : currentRows.some((item) => item.id === previous.selected)
                    ? previous.selected
                    : (currentRows[0]?.id ?? null),
            },
      );
      requestScope.changes.clear();
      setCursor(result.cursor);
    } catch (error) {
      if (isCurrent()) {
        setError(true);
        if (!hadCurrentScope || isReadAccessDenied(error)) {
          setList({ sessions: [], selected: null });
          setCursor(null);
          setSuccessfulListClient(null);
        }
      }
    } finally {
      if (isCurrent()) {
        setLoading(false);
        setLoadedListClient(client);
      }
    }
  }
  useEffect(() => {
    void load();
    return () => {
      generation.current++;
    };
  }, [client]);
  useEffect(() => {
    if (!requestId || !hasCurrentScope || requestId === selected) return;
    if (sessions.some((item) => item.id === requestId))
      setList((current) => ({ ...current, selected: requestId }));
    else void load();
  }, [requestId]);
  const chooseSession = (id: string) => {
    setError(false);
    setList((previous) => ({ ...previous, selected: id }));
    onSessionChange?.(id);
  };
  const session = sessions.find((item) => item.id === selected);
  return (
    <div className="recording-session-container mx-auto w-full max-w-6xl px-1 py-4 md:px-8 md:py-6">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("Recording sessions")}
          </h1>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            {t(
              "Up to one hour, with private audio and saved processing progress.",
            )}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={loading || !hasCurrentScope}
          onClick={() => void load()}
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          {t("Refresh")}
        </Button>
      </header>
      {error && (
        <p role="alert" className="mb-4 text-destructive">
          {t("Unable to load recordings.")}
        </p>
      )}
      {!hasCurrentScope || (loading && !sessions.length) ? (
        <p role="status">{t("Loading recordings…")}</p>
      ) : !hasSuccessfulList ? null : !sessions.length && !cursor ? (
        <div className="border-t py-12">
          <AudioLines
            className="mb-4 size-8 text-muted-foreground"
            aria-hidden="true"
          />
          <h2 className="text-lg font-medium">
            {t("No recording sessions yet")}
          </h2>
          <p className="mt-2 max-w-prose text-sm text-muted-foreground">
            {onReturnToMeeting ? (
              <Button variant="outline" onClick={onReturnToMeeting}>
                {m("title")}
              </Button>
            ) : (
              t(
                "Record in Companion desktop and choose Upload to Savia. Your session will appear here.",
              )
            )}
          </p>
        </div>
      ) : (
        <div className="recording-session-layout border-t pt-6">
          <nav className="min-w-0" aria-label={t("Recording sessions")}>
            {sessions.length > 0 && (
              <select
                className="recording-session-select w-full min-w-0 truncate rounded-md border bg-background p-2 text-sm"
                value={selected ?? ""}
                aria-label={m("chooseSession")}
                onChange={(event) => chooseSession(event.currentTarget.value)}
              >
                {!selected && (
                  <option value="" disabled>
                    {m("chooseSession")}
                  </option>
                )}
                {sessions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {formatDate(item.createdAt)} ·{" "}
                    {t(
                      item.state === "uploading"
                        ? "Upload incomplete"
                        : "Ready to review",
                    )}
                  </option>
                ))}
              </select>
            )}
            <ul className="recording-session-rows space-y-1">
              {sessions.map((item) => (
                <li key={item.id}>
                  <button
                    className={`w-full rounded-md px-3 py-3 text-left focus-visible:outline-2 focus-visible:outline-ring ${selected === item.id ? "bg-muted" : "hover:bg-muted/50"}`}
                    aria-current={selected === item.id ? "true" : undefined}
                    onClick={() => chooseSession(item.id)}
                  >
                    <span className="block break-words font-medium">
                      {item.name}
                    </span>
                    <time
                      className="mt-1 block text-sm text-muted-foreground"
                      dateTime={item.createdAt}
                    >
                      {formatDate(item.createdAt)}
                    </time>
                    <span className="mt-1 block text-sm text-muted-foreground">
                      {sessionTime(
                        item.durationSeconds ?? audioEnd(item.chunks),
                      )}{" "}
                      ·{" "}
                      {t(
                        item.state === "uploading"
                          ? "Upload incomplete"
                          : "Ready to review",
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {cursor && (
              <Button
                variant="ghost"
                disabled={loading || !hasCurrentScope}
                onClick={() => void load(cursor)}
              >
                {t("Load more")}
              </Button>
            )}
          </nav>
          {session && (
            <SessionDetail
              key={session.id}
              initial={session}
              client={client}
              onReturn={activeId === session.id ? onReturnToMeeting : undefined}
              onRecovered={(updated) =>
                setList((previous) => ({
                  ...previous,
                  sessions: previous.sessions.map((row) =>
                    row.id === updated.id ? updated : row,
                  ),
                }))
              }
              onReadDenied={handleDetailDenied}
              onRenamed={publishChange}
              onDeleted={(id) => {
                publishChange(id, null);
                if (requestId === id) onSessionChange?.();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
function SessionDetail({
  initial,
  client,
  onReadDenied,
  onRenamed,
  onDeleted,
  onReturn,
  onRecovered,
}: {
  onReturn?: () => void;
  onRecovered: (updated: RecordingSession) => void;
  initial: RecordingSession;
  client: CompanionSessionsClient;
  onReadDenied: () => void;
  onRenamed: (id: string, name: string) => void;
  onDeleted: (id: string) => void;
}) {
  const t = useMessages(companionMessages);
  const locale = useAppLocale();
  const [session, setSession] = useState(initial);
  const m = useMessages(meetingMessages);
  const [seek, setSeek] = useState<{ seconds: number; request: number }>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false),
    [retry, setRetry] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(initial.name);
  const [savingName, setSavingName] = useState(false);
  const [renameError, setRenameError] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [preview, setPreview] = useState<SessionChunk | null>(null);
  const previewTrigger = useRef<HTMLButtonElement>(null);
  const [language, setLanguage] = useState(initial.job.language ?? "auto");
  const [provider, setProvider] = useState<RecordingTextProvider>(
    initial.job.provider ?? "openrouter",
  );
  const [transcriptionProvider, setTranscriptionProvider] =
    useState<RecordingTranscriptionProvider>(
      initial.job.transcriptionProvider ?? "openrouter",
    );
  const [transcriptionProviderExplicit, setTranscriptionProviderExplicit] =
    useState(initial.job.transcriptionProvider === "companion-runner");
  const transcriptionProviderTouched = useRef(false);
  const [retranscribeAck, setRetranscribeAck] = useState(false);
  const inFlight = useRef(false),
    mounted = useRef(true);
  const detailRevision = useRef(0);
  const isProcessing = useEffectEvent(() => active(session));
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!editing) setDraftName(session.name);
  }, [session.name, editing]);
  useEffect(() => {
    if (transcriptionProviderTouched.current) return;
    const savedProvider = session.job.transcriptionProvider ?? "openrouter";
    setTranscriptionProvider(savedProvider);
    setTranscriptionProviderExplicit(savedProvider === "companion-runner");
  }, [session.job.transcriptionProvider]);
  const running = active(session);
  const [requestedRun, setRequestedRun] = useState<string | null>(null);
  const advancing =
    session.webSource && running && requestedRun === session.job.runId
      ? requestedRun
      : null;
  // Progress is opt-in, including after navigating back to an interrupted job.
  // Only request another step once the previous response has been confirmed.
  useEffect(() => {
    if (!advancing) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    const advance = async () => {
      try {
        const progress = await client.advanceMeeting(
          session.id,
          advancing,
          signal,
        );
        if (signal.aborted) return;
        if (progress.runId !== advancing)
          throw new Error("Unexpected meeting run");
        if (
          ["queued", "transcribing", "summarizing"].includes(progress.status)
        ) {
          detailRevision.current++;
          setSession((current) =>
            current.job.runId === advancing && active(current)
              ? {
                  ...current,
                  job: {
                    ...current.job,
                    status: progress.status,
                    completedChunks: progress.completedChunks,
                    totalChunks: progress.totalChunks,
                  },
                }
              : current,
          );
          timer = setTimeout(() => void advance(), progress.busy ? 5000 : 300);
          return;
        }
        // The progress response never carries transcript text. Read it once
        // through the private detail permission when processing finishes.
        const latest = await client.get(session.id, signal);
        if (signal.aborted) return;
        detailRevision.current++;
        setSession(latest);
        setRequestedRun(null);
      } catch (error) {
        if (signal.aborted) return;
        setRequestedRun(null);
        if (isReadAccessDenied(error)) onReadDenied();
        else setError(true);
      }
    };
    timer = setTimeout(() => void advance(), 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [advancing, client, session.id, onReadDenied]);
  const hasTranscript = Object.values(session.job.transcripts).some((item) =>
    item.text.trim(),
  );
  const savedTranscripts = Object.keys(session.job.transcripts).length;
  const currentJobLanguage = session.job.language ?? "auto";
  const switchLanguage =
    savedTranscripts > 0 && language !== currentJobLanguage;
  const needsTranscription =
    savedTranscripts <
      Math.max(session.chunks.length, session.job.totalChunks) ||
    (switchLanguage && retranscribeAck);
  useEffect(() => {
    const abort = new AbortController();
    let pendingRevision: number | undefined;
    const refresh = async () => {
      const revision = detailRevision.current;
      if (abort.signal.aborted || pendingRevision === revision) return;
      pendingRevision = revision;
      try {
        const next = await client.get(initial.id, abort.signal);
        if (!abort.signal.aborted && revision === detailRevision.current) {
          setSession(next);
          setError(false);
        }
      } catch (error) {
        if (abort.signal.aborted) return;
        if (isReadAccessDenied(error)) onReadDenied();
        else if (revision === detailRevision.current) setError(true);
      } finally {
        if (pendingRevision === revision) pendingRevision = undefined;
      }
    };
    const refreshVisible = () => {
      if (
        isProcessing() &&
        document.visibilityState !== "hidden" &&
        navigator.onLine
      )
        void refresh();
    };
    // An updated list row triggers a fresh detail read. Keep the displayed
    // detail until that read completes because the list may predate an action.
    setEditing(false);
    setRenameError(false);
    void refresh();
    window.addEventListener("focus", refreshVisible);
    window.addEventListener("online", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      abort.abort();
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [client, initial, onReadDenied]);
  async function run(cancel: boolean) {
    if (inFlight.current) return;
    inFlight.current = true;
    if (cancel) setRequestedRun(null);
    setBusy(true);
    setError(false);
    try {
      const processArgs = [
        session.id,
        retry,
        language,
        switchLanguage && retranscribeAck,
        provider,
      ] as const;
      const next = cancel
        ? await client.cancel(session.id)
        : await (transcriptionProviderExplicit
            ? client.process(...processArgs, transcriptionProvider)
            : client.process(...processArgs));
      if (mounted.current) {
        detailRevision.current++;
        setSession(next);
        if (!cancel && next.webSource && next.job.runId && active(next))
          setRequestedRun(next.job.runId);
      }
    } catch {
      if (mounted.current) setError(true);
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setBusy(false);
        setRetry(false);
        setRetranscribeAck(false);
      }
    }
  }
  const attention =
    session.job.status === "needs_attention" ||
    session.job.status === "cancelled";
  const statusLabel = (
    {
      idle: "Not processed",
      queued: "Queued",
      transcribing: "Transcribing",
      summarizing: "Preparing summary",
      complete: "Complete",
      needs_attention: "Needs attention",
      cancelled: "Cancelled",
      failed: "Needs attention",
    } as const
  )[session.job.status];
  async function saveName() {
    const trimmed = draftName.trim();
    if (!trimmed || trimmed.length > 255 || savingName) return;
    if (trimmed === session.name) {
      setEditing(false);
      return;
    }
    setSavingName(true);
    setRenameError(false);
    try {
      const next = await client.rename(session.id, trimmed);
      onRenamed(next.id, next.name);
      if (mounted.current) {
        detailRevision.current++;
        // Upload-scoped responses deliberately omit private review data.
        setSession((current) =>
          current?.id === next.id ? { ...current, name: next.name } : current,
        );
        setDraftName(next.name);
        setEditing(false);
      }
    } catch {
      if (mounted.current) setRenameError(true);
    } finally {
      if (mounted.current) setSavingName(false);
    }
  }
  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(false);
    try {
      await client.remove(session.id);
      if (mounted.current) setDeleteOpen(false);
      onDeleted(session.id);
    } catch {
      if (mounted.current) setDeleteError(true);
    } finally {
      if (mounted.current) setDeleting(false);
    }
  }
  return (
    <article className="min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {editing ? (
          <div className="min-w-0 flex-1">
            <label className="block text-sm font-medium">
              {t("Session name")}
              <input
                className="mt-2 block w-full rounded-md border bg-background p-2 font-normal"
                value={draftName}
                maxLength={255}
                autoFocus
                disabled={savingName}
                onChange={(event) => setDraftName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void saveName();
                  if (event.key === "Escape") {
                    setDraftName(session.name);
                    setEditing(false);
                    setRenameError(false);
                  }
                }}
              />
            </label>
            {renameError && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {t("Unable to rename this session. Try again.")}
              </p>
            )}
            <div className="mt-2 flex gap-2">
              <Button
                size="sm"
                disabled={
                  savingName ||
                  !draftName.trim() ||
                  draftName.trim().length > 255
                }
                onClick={() => void saveName()}
              >
                {t(savingName ? "Saving…" : "Save name")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={savingName}
                onClick={() => {
                  setDraftName(session.name);
                  setEditing(false);
                  setRenameError(false);
                }}
              >
                {t("Cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="min-w-0 grow basis-56">
              <h2 className="break-words text-xl font-semibold">
                {session.name}
              </h2>
              <time
                className="mt-1 block text-sm text-muted-foreground"
                dateTime={session.createdAt}
              >
                {(() => {
                  try {
                    return new Date(session.createdAt).toLocaleString(
                      intlLocale(locale),
                      { dateStyle: "medium", timeStyle: "short" },
                    );
                  } catch {
                    return session.createdAt;
                  }
                })()}
              </time>
            </div>
            <div className="flex max-w-full flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy || savingName}
                onClick={() => {
                  setDraftName(session.name);
                  setRenameError(false);
                  setEditing(true);
                }}
                aria-label={t("Rename session")}
                title={t("Rename session")}
              >
                <Pencil className="size-4" aria-hidden="true" />
                {t("Rename")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || savingName || deleting || Boolean(onReturn)}
                onClick={() => {
                  setDeleteError(false);
                  setDeleteOpen(true);
                }}
                aria-label={t("Delete session")}
                title={t("Delete session")}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                {t("Delete session")}
              </Button>
            </div>
          </>
        )}
      </div>
      <Dialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!deleting) setDeleteOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Delete session")}</DialogTitle>
            <DialogDescription>
              {session.name}.{" "}
              {t(
                "This permanently deletes the session audio, transcript and summary saved in Savia.",
              )}
            </DialogDescription>
          </DialogHeader>
          {deleteError && (
            <p role="alert" className="text-sm text-destructive">
              {t("Unable to delete this session. Try again.")}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={deleting}
              onClick={() => setDeleteOpen(false)}
              autoFocus
            >
              {t("Cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={deleting}
              onClick={() => void remove()}
            >
              {t(deleting ? "Deleting…" : "Delete permanently")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {session.webSource && session.state === "uploading" && (
        <MeetingRecovery
          session={session}
          client={client}
          onReturn={onReturn}
          onRecovered={(next) => {
            detailRevision.current++;
            setSession(next);
            onRecovered(next);
          }}
        />
      )}
      {session.recovered && (
        <p className="mt-4 text-sm text-muted-foreground">{m("partial")}</p>
      )}
      <SessionPlayer
        key={session.id}
        seek={seek}
        session={session}
        client={client}
        previewing={Boolean(preview)}
      />
      {session.webSource && session.state === "ready" && (
        <MeetingFollowUp
          session={session}
          client={client}
          onTasksChange={(tasks) => {
            detailRevision.current++;
            setSession((current) => ({ ...current, tasks }));
          }}
          onSeek={(seconds) =>
            setSeek((previous) => ({
              seconds,
              request: (previous?.request ?? 0) + 1,
            }))
          }
        />
      )}
      <Dialog
        open={Boolean(preview)}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            if (previewTrigger.current?.isConnected) {
              event.preventDefault();
              previewTrigger.current.focus();
            }
          }}
        >
          {preview && (
            <>
              <DialogHeader>
                <DialogTitle>{t("Original audio segment")}</DialogTitle>
                <DialogDescription>
                  {sessionTime(preview.startSeconds)} ·{" "}
                  {t(
                    preview.source === "microphone"
                      ? "Microphone"
                      : "System audio",
                  )}
                </DialogDescription>
              </DialogHeader>
              <SessionSourcePlayer
                client={client}
                sessionId={session.id}
                source={preview.source}
                segments={[preview]}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
      <section className="mt-8 border-t pt-6">
        <h3 className="text-lg font-medium">{t("Transcript and summary")}</h3>
        <p className="mt-2 text-sm" role="status">
          {t(statusLabel)}
          {session.job.totalChunks > 0 &&
            ` · ${session.job.completedChunks}/${session.job.totalChunks}`}
          {savedTranscripts > 0 &&
            ` · ${t("Transcript language")}: ${currentJobLanguage === "auto" ? t("Automatic") : languageName(currentJobLanguage)}`}
        </p>
        {running && (
          <>
            <progress
              className="mt-3 h-2 w-full accent-primary"
              aria-label={t("Transcribing")}
              max={session.job.totalChunks || 1}
              value={session.job.completedChunks}
            />
            <p className="mt-2 text-sm text-muted-foreground">
              {session.webSource
                ? m(advancing ? "processing" : "resumeHint")
                : t("You can close this page. Processing continues in Savia.")}
            </p>
            {session.webSource && !advancing && session.job.runId && (
              <Button
                className="me-2 mt-4"
                disabled={busy}
                onClick={() => {
                  setError(false);
                  setRequestedRun(session.job.runId ?? null);
                }}
              >
                {m("resume")}
              </Button>
            )}
            <Button
              className="mt-4"
              variant="outline"
              disabled={busy}
              onClick={() => void run(true)}
            >
              {t("Cancel processing")}
            </Button>
          </>
        )}
        {!running &&
          session.state === "ready" &&
          session.job.status !== "complete" && (
            <div className="mt-4 space-y-4">
              {attention && (
                <p className="text-sm text-muted-foreground">
                  {t(
                    "Processing stopped. Saved results are preserved. A previous provider request may have incurred charges.",
                  )}
                </p>
              )}
              {attention && (
                <label className="flex items-start gap-2 text-sm max-md:min-h-11">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0 accent-primary max-md:size-5"
                    checked={retry}
                    onChange={(event) => setRetry(event.target.checked)}
                    disabled={busy}
                  />
                  <span>
                    {t("I accept that retrying may incur another charge.")}
                  </span>
                </label>
              )}
              <label className="block max-w-xs text-sm font-medium">
                {t("Transcript language")}
                <select
                  className="mt-2 block w-full rounded-md border bg-background p-2 font-normal"
                  value={language}
                  onChange={(event) => setLanguage(event.target.value)}
                  disabled={busy}
                >
                  <option value="auto">{t("Automatic")}</option>
                  {TRANSCRIPT_LANGUAGES.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              {session.webSource && (
                <p className="max-w-prose text-sm text-muted-foreground">
                  {m("provider")}
                </p>
              )}
              {needsTranscription && !session.webSource && (
                <RecordingSummaryProvider
                  label="Transcription provider"
                  value={transcriptionProvider}
                  onChange={(value) => {
                    transcriptionProviderTouched.current = true;
                    setTranscriptionProvider(value);
                    setTranscriptionProviderExplicit(true);
                  }}
                  disabled={busy}
                />
              )}
              {!session.webSource && (
                <RecordingSummaryProvider
                  value={provider}
                  onChange={setProvider}
                  disabled={busy}
                />
              )}
              {switchLanguage && (
                <>
                  <p className="text-sm text-muted-foreground">
                    {t(
                      "Switching language replaces the saved transcript and summary. Provider usage may be billed again.",
                    )}
                  </p>
                  <label className="flex items-start gap-2 text-sm max-md:min-h-11">
                    <input
                      type="checkbox"
                      className="mt-1 size-4 shrink-0 accent-primary max-md:size-5"
                      checked={retranscribeAck}
                      onChange={(event) =>
                        setRetranscribeAck(event.target.checked)
                      }
                      disabled={busy}
                    />
                    <span>
                      {t("I understand saved results will be replaced.")}
                    </span>
                  </label>
                </>
              )}
              <Button
                disabled={
                  busy ||
                  (attention && !retry) ||
                  (switchLanguage && !retranscribeAck)
                }
                onClick={() => void run(false)}
              >
                {t(
                  busy
                    ? "Starting processing…"
                    : "Generate transcript and summary",
                )}
              </Button>
            </div>
          )}
        {session.state === "uploading" && !session.webSource && (
          <p className="mt-3 text-sm text-muted-foreground">
            {t(
              "Finish uploading this session from Companion before processing.",
            )}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {t("Unable to update this session. Refresh and try again.")}
          </p>
        )}
        <div className="recording-session-review">
          <div className="min-w-0">
            {session.job.summary && (
              <div className="mt-6 max-w-prose space-y-5">
                <p className="whitespace-pre-wrap leading-relaxed">
                  {session.job.summary.summary}
                </p>
                {[
                  [t("Decisions"), session.job.summary.decisions],
                  [t("Open questions"), session.job.summary.openQuestions],
                ].map(
                  ([label, items]) =>
                    (items as string[]).length > 0 && (
                      <div key={label as string}>
                        <h4 className="font-medium">{label as string}</h4>
                        <ul className="mt-2 list-disc space-y-2 pl-5">
                          {(items as string[]).map((item, index) => (
                            <li key={index}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ),
                )}
                {!session.webSource &&
                  session.job.summary.actions.length > 0 && (
                    <div>
                      <h4 className="font-medium">{t("Action items")}</h4>
                      <ul className="mt-2 list-disc space-y-2 pl-5">
                        {session.job.summary.actions.map((item, index) => (
                          <li key={index}>
                            {item.description}
                            {item.owner && ` — ${item.owner}`}
                            {item.dueDate && ` · ${item.dueDate}`}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
              </div>
            )}
            {savedTranscripts > 0 && (
              <TranscriptReview
                recordingName={session.name}
                entries={session.chunks.flatMap((chunk) => {
                  const { source, sequence, startSeconds } = chunk;
                  const transcript =
                    session.job.transcripts[`${source}:${sequence}`];
                  if (!transcript) return [];
                  return [
                    {
                      text: transcript.text,
                      startSeconds,
                      source,
                      onListen:
                        session.state === "ready"
                          ? (trigger: HTMLButtonElement) => {
                              previewTrigger.current = trigger;
                              setPreview(chunk);
                            }
                          : undefined,
                    },
                  ];
                })}
              />
            )}
          </div>
          {hasTranscript && (
            <aside className="min-w-0 recording-session-chat">
              <Suspense
                fallback={
                  <p role="status" className="text-sm text-muted-foreground">
                    {t("Loading assistant…")}
                  </p>
                }
              >
                <RecordingAssistant
                  context={{
                    kind: "session",
                    id: session.id,
                    title: session.name,
                  }}
                />
              </Suspense>
            </aside>
          )}
        </div>
      </section>
    </article>
  );
}
function SessionPlayer({
  session,
  client,
  previewing,
  seek,
}: {
  seek?: { seconds: number; request: number };
  session: RecordingSession;
  client: CompanionSessionsClient;
  previewing: boolean;
}) {
  const t = useMessages(companionMessages);
  const [source, setSource] = useState<SessionChunk["source"] | null>(null);
  const [combined, setCombined] = useState<string[] | null>(null);
  const [combinedLoading, setCombinedLoading] = useState(false);
  const [combinedFailed, setCombinedFailed] = useState(false);
  const [combinedPlaybackFailed, setCombinedPlaybackFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const downloadAbort = useRef<AbortController | null>(null);
  const combinedAbort = useRef<AbortController | null>(null);
  const combinedUrls = useRef<string[]>([]);
  const masterRef = useRef<HTMLAudioElement>(null);
  const slavesRef = useRef<Array<HTMLAudioElement | null>>([]);
  useEffect(() => {
    if (previewing) {
      // A pending download must not start playing behind the segment preview.
      setSource(null);
      combinedAbort.current?.abort();
      setCombinedLoading(false);
    }
    // Keep the actual elements so a preview or unmount pauses every track,
    // even after React has detached the refs.
    const players = [masterRef.current, ...slavesRef.current];
    return () => {
      for (const player of players) {
        if (player && !player.paused) player.pause();
      }
    };
  }, [combined, previewing]);
  useEffect(
    () => () => {
      downloadAbort.current?.abort();
      combinedAbort.current?.abort();
      combinedAbort.current = null;
      for (const url of combinedUrls.current) URL.revokeObjectURL(url);
      combinedUrls.current = [];
    },
    [client, session.id],
  );
  useEffect(() => {
    setCombined(null);
    setCombinedFailed(false);
    setDownloadFailed(false);
  }, [session.id]);
  if (!session.chunks.length) return null;
  const sources = [...new Set(session.chunks.map((item) => item.source))];
  const timelineStart = (source: SessionChunk["source"]) =>
    Math.min(
      ...session.chunks
        .filter((item) => item.source === source)
        .map((item) => item.startSeconds),
    );
  const timelineEnd = (source: SessionChunk["source"]) =>
    Math.max(
      ...session.chunks
        .filter((item) => item.source === source)
        .map((item) => item.startSeconds + item.durationSeconds),
    );
  // Longest timeline first so the visible master outlives every slave.
  const orderedSources = [...sources].sort(
    (a, b) => timelineEnd(b) - timelineEnd(a),
  );
  const fullEligible = (source: SessionChunk["source"]) => {
    const items = session.chunks.filter((item) => item.source === source);
    return (
      items.length > 0 &&
      items.every((item) => (item.format ?? "ogg") === "ogg")
    );
  };
  const downloadOriginal = async () => {
    const abort = new AbortController();
    downloadAbort.current = abort;
    setDownloading(true);
    setDownloadFailed(false);
    try {
      const blob = await client.originalAudioZip(session, abort.signal);
      if (abort.signal.aborted) return;
      downloadRecordingFile(blob, `savia-${session.id}-original-audio.zip`);
    } catch {
      if (!abort.signal.aborted) setDownloadFailed(true);
    } finally {
      if (!abort.signal.aborted) setDownloading(false);
    }
  };
  const loadCombined = async () => {
    combinedAbort.current?.abort();
    const abort = new AbortController();
    combinedAbort.current = abort;
    setCombinedLoading(true);
    setCombinedFailed(false);
    setCombinedPlaybackFailed(false);
    try {
      const blobs = await Promise.all(
        orderedSources.map((source) =>
          client.fullAudio(session.id, source, abort.signal),
        ),
      );
      if (abort.signal.aborted) return;
      const urls: string[] = [];
      try {
        for (const blob of blobs) urls.push(URL.createObjectURL(blob));
      } catch (error) {
        for (const url of urls) URL.revokeObjectURL(url);
        throw error;
      }
      for (const url of combinedUrls.current) URL.revokeObjectURL(url);
      combinedUrls.current = urls;
      slavesRef.current = [];
      setCombined(urls);
    } catch {
      if (!abort.signal.aborted) {
        setCombinedFailed(true);
        abort.abort();
      }
    } finally {
      if (combinedAbort.current === abort) setCombinedLoading(false);
    }
  };
  /**
   * Keep every slave source in lockstep with the visible master player.
   * Chained full-audio files start at each source's first chunk, so a slave
   * seeks to the same session time, not the same media time.
   */
  const failCombinedPlayback = () => {
    setCombinedPlaybackFailed(true);
    masterRef.current?.pause();
    for (const slave of slavesRef.current) slave?.pause();
  };
  const syncSlaves = (forcePlay = false) => {
    const master = masterRef.current;
    if (!master) return;
    const masterStart = timelineStart(orderedSources[0]);
    orderedSources.slice(1).forEach((source, index) => {
      const slave = slavesRef.current[index];
      if (!slave) return;
      const target = master.currentTime + (masterStart - timelineStart(source));
      // A source can begin after the master. Keep it paused until its start.
      if (target < 0) {
        if (!slave.paused) slave.pause();
        if (slave.currentTime !== 0) slave.currentTime = 0;
        return;
      }
      const clamped = Number.isFinite(slave.duration)
        ? Math.min(Math.max(target, 0), slave.duration)
        : Math.max(target, 0);
      const previousTime = slave.currentTime;
      const seeking = Math.abs(previousTime - clamped) > 0.15;
      if (seeking) slave.currentTime = clamped;
      slave.playbackRate = master.playbackRate;
      slave.volume = master.volume;
      slave.muted = master.muted;
      const reachedEnd =
        Number.isFinite(slave.duration) &&
        slave.duration > 0 &&
        clamped >= slave.duration;
      const endedAtTarget =
        slave.ended && (!seeking || clamped >= previousTime);
      if (reachedEnd || endedAtTarget) {
        if (!slave.paused) slave.pause();
        return;
      }
      if (master.paused && !forcePlay) {
        if (!slave.paused) slave.pause();
      } else if (forcePlay || slave.paused) {
        void slave.play().catch(failCombinedPlayback);
      }
    });
  };
  const startCombinedPlayback = () => {
    const master = masterRef.current;
    if (!master) return;
    setCombinedPlaybackFailed(false);
    // Start every source directly from this user gesture. Some browsers reject
    // playback started later from the master's asynchronous play event.
    syncSlaves(true);
    void master.play().catch(failCombinedPlayback);
  };
  const pauseSlaves = () => {
    for (const slave of slavesRef.current) slave?.pause();
  };
  // Native HTML audio cannot reliably seek across chained Ogg links.
  const useTimeline =
    session.state === "ready" &&
    session.chunks.every((chunk) => chunk.format === "ogg") &&
    (session.webSource || session.chunks.length > sources.length);
  const combinedReady =
    !useTimeline &&
    session.state === "ready" &&
    sources.length > 1 &&
    sources.every(fullEligible);
  const playableSources =
    session.state === "ready" && !combinedReady && !useTimeline
      ? sources.map((source) => ({ source, segmented: !fullEligible(source) }))
      : [];
  return (
    <div className="mt-5 space-y-3">
      {useTimeline && (
        <MeetingPlayer
          key={session.id}
          client={client}
          session={session}
          seek={seek}
          previewing={previewing}
        />
      )}
      {combinedReady && (
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("Combined call")}</p>
          <p className="text-sm text-muted-foreground">
            {t("Microphone and system audio, played together.")}
          </p>
          {combined ? (
            <>
              <audio
                ref={masterRef}
                aria-label={t("Combined call")}
                className="w-full"
                src={combined[0]}
                controls
                onPlay={() => syncSlaves()}
                onPause={pauseSlaves}
                onSeeked={() => syncSlaves()}
                onTimeUpdate={() => syncSlaves()}
                onRateChange={() => syncSlaves()}
                onVolumeChange={() => syncSlaves()}
                onEnded={pauseSlaves}
                onError={failCombinedPlayback}
              />
              {combined.slice(1).map((url, index) => (
                <audio
                  key={index}
                  ref={(element) => {
                    slavesRef.current[index] = element;
                  }}
                  src={url}
                  aria-hidden="true"
                  tabIndex={-1}
                  className="hidden"
                  preload="auto"
                  onError={failCombinedPlayback}
                />
              ))}
              <Button
                variant="outline"
                size="sm"
                onClick={startCombinedPlayback}
              >
                {t("Start combined playback")}
              </Button>
              {combinedPlaybackFailed && (
                <p className="text-sm" role="alert">
                  {t(
                    "One or more audio tracks could not start. Download the original audio to listen to it.",
                  )}
                </p>
              )}
            </>
          ) : (
            <Button
              variant="outline"
              disabled={combinedLoading}
              onClick={() => void loadCombined()}
            >
              {t(
                combinedLoading
                  ? "Loading combined audio…"
                  : "Play combined call",
              )}
            </Button>
          )}
          {combinedFailed && (
            <p className="text-sm" role="alert">
              {t("Audio unavailable")}{" "}
              <Button
                size="sm"
                variant="outline"
                onClick={() => void loadCombined()}
              >
                {t("Retry audio")}
              </Button>
            </p>
          )}
        </div>
      )}
      {playableSources.map((item) => (
        <div key={item.source} className="min-w-0 space-y-2">
          {sources.length > 1 && (
            <p className="text-sm font-medium">
              {t(item.source === "microphone" ? "Microphone" : "System audio")}
            </p>
          )}
          {source === item.source ? (
            <SessionSourcePlayer
              key={item.source}
              client={client}
              sessionId={session.id}
              source={item.source}
              segments={item.segmented ? session.chunks : undefined}
            />
          ) : (
            <Button
              className="h-auto min-h-9 max-w-full whitespace-normal max-sm:min-h-11"
              variant="outline"
              onClick={() => setSource(item.source)}
            >
              {t(item.segmented ? "Play audio segments" : "Play full audio")}
            </Button>
          )}
        </div>
      ))}
      <div className="space-y-2">
        <Button
          className="h-auto min-h-9 max-w-full whitespace-normal max-sm:min-h-11"
          variant="outline"
          disabled={downloading || session.state !== "ready"}
          onClick={() => void downloadOriginal()}
        >
          <Download className="size-4" aria-hidden="true" />
          {t(
            downloading
              ? "Preparing audio ZIP…"
              : "Download original audio (ZIP)",
          )}
        </Button>
        {downloading && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("Preparing audio ZIP…")}
          </p>
        )}
        {downloadFailed && (
          <p role="alert" className="text-sm text-destructive">
            {t("Unable to download original audio. Try again.")}
          </p>
        )}
      </div>
    </div>
  );
}
