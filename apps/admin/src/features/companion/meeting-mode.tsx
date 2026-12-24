import "./meeting-mode.css";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  AudioLines,
  Bookmark,
  Check,
  CheckCheck,
  CircleCheck,
  CloudCheck,
  Flag,
  LockKeyhole,
  Pause,
  Play,
  Square,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import { companionMessages } from "@/i18n/locales/companion";
import { meetingMessages } from "@/i18n/locales/meeting";
import {
  AudioSourcePicker,
  captureErrors,
  CheckInstructions,
  LevelMeter,
  MicrophonePicker,
} from "./recording-capture";
import type { CaptureSource } from "./mic-capture";
import { meetingSupported } from "./meeting-capture";
import { MAX_MEETING_MARKERS, type MeetingRoom } from "./meeting-room";
import type { MeetingSlot } from "./meeting-host";
import { ApiClientError } from "@/api/api-client";
import { sessionTime } from "./transcript-review";
import { downloadRecordingFile } from "./recording-files";
import type { MeetingDraftPage } from "./sessions-client";

type State = ReturnType<MeetingRoom["snapshot"]>;
type Props = { room: MeetingRoom };
function useRoom(room: MeetingRoom) {
  return useSyncExternalStore(room.subscribe, room.snapshot, room.snapshot);
}
export function MeetingMode({
  room,
  slot,
  go,
}: {
  room: MeetingRoom;
  slot: MeetingSlot;
  go: (tab: string, id?: string) => void;
}) {
  const state = useRoom(room);
  const t = useMessages(meetingMessages);
  useEffect(() => room.leaveSetup, [room]);
  return (
    <div className="meeting-page mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
      {state.phase === "saved" ? (
        <section className="max-w-xl space-y-4">
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <CircleCheck className="text-primary" aria-hidden />
            {t("saved")}
          </h1>
          <p className="break-words font-medium">
            {state.name} · {sessionTime(state.saving.confirmedSeconds)}
          </p>
          {state.reason && <p role="status">{t(state.reason)}</p>}
          <p className="text-sm text-muted-foreground">{t("next")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => {
                go("sessions", state.id);
                room.reset();
              }}
            >
              {t("review")}
            </Button>
            <Button variant="outline" onClick={room.reset}>
              {t("newMeeting")}
            </Button>
          </div>
        </section>
      ) : state.phase === "recording" || state.phase === "saving" ? (
        <LiveMeeting room={room} state={state} />
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("title")}
          </h1>
          <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
            <LockKeyhole aria-hidden className="size-4 shrink-0" />
            {t("intro")}
          </p>
          {meetingSupported() ? (
            <Setup room={room} slot={slot} state={state} go={go} />
          ) : (
            <div className="mt-6 max-w-prose space-y-3">
              <p role="status">{t("unsupported")}</p>
              <Button variant="outline" onClick={() => go("files")}>
                {t("switchQuick")}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
function Setup({
  room,
  state,
  slot,
  go,
}: {
  room: MeetingRoom;
  state: State;
  slot: MeetingSlot;
  go: (tab: string, id?: string) => void;
}) {
  const t = useMessages(meetingMessages);
  const c = useMessages(companionMessages);
  const locale = useAppLocale();
  const [source, setSource] = useState<CaptureSource>(() =>
    typeof navigator.mediaDevices?.getDisplayMedia === "function"
      ? "tab"
      : "microphone",
  );
  const [mic, setMic] = useState("");
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [setup, setSetup] = useState<MeetingDraftPage>();
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<
    "loadFailed" | "workspace" | "disabled"
  >();
  useEffect(() => {
    const abort = new AbortController();
    setSetup(undefined);
    setFailure(undefined);
    void room.client
      .meetingDrafts(abort.signal)
      .then((response) => {
        if (abort.signal.aborted) return;
        if (
          !Number.isSafeInteger(response.tenantId) ||
          response.tenantId < 0 ||
          !Array.isArray(response.drafts)
        )
          throw new Error("Missing recording workspace");
        setSetup(response);
      })
      .catch((error) => {
        if (!abort.signal.aborted)
          setFailure(
            error instanceof ApiClientError &&
              error.code === "WORKSPACE_REQUIRED"
              ? "workspace"
              : error instanceof ApiClientError && error.status === 403
                ? "disabled"
                : "loadFailed",
          );
      });
    return () => abort.abort();
  }, [room, attempt]);
  const [createdAt] = useState(() => new Date());
  const title =
    t("meeting") +
    " · " +
    createdAt.toLocaleString(intlLocale(locale), {
      dateStyle: "medium",
      timeStyle: "short",
    });
  const checking = state.phase === "checking";
  const pending = state.phase === "requesting";
  const input = { source, microphoneId: mic || undefined };
  const start = (check: boolean) => {
    if (pending || (!check && (!consent || !setup))) return;
    slot.attach({ room, Dock: MeetingDock });
    if (check) void room.test(input);
    else
      void room.record({
        ...input,
        name: name.trim() || title,
        consent: true,
        expectedTenantId: setup?.tenantId,
      });
  };
  const change = () => {
    setConsent(false);
    room.reset();
  };
  return (
    <div className="meeting-grid mt-6">
      <div className="min-w-0 space-y-5">
        {state.error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {state.error === "timeout"
              ? c("The audio check ended. Test again or start recording.")
              : state.error === "unsupported"
                ? t("unsupported")
                : c(captureErrors[state.error])}
          </p>
        )}
        {checking ? (
          <>
            <CheckInstructions shared={source !== "microphone"} />
            <Meters state={state} />
          </>
        ) : (
          <>
            <label className="block text-sm font-medium">
              {t("name")}
              <Input
                className="mt-2"
                value={name}
                maxLength={255}
                placeholder={title}
                disabled={pending}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </label>
            <AudioSourcePicker
              source={source}
              disabled={pending}
              onChange={(next) => {
                setSource(next);
                change();
              }}
            />
            <MicrophonePicker
              value={mic}
              disabled={pending}
              onChange={(id) => {
                setMic(id);
                change();
              }}
            />
          </>
        )}
        <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed">
          <input
            type="checkbox"
            className="mt-1 size-4 shrink-0 accent-primary"
            disabled={pending}
            checked={consent}
            onChange={(e) => setConsent(e.currentTarget.checked)}
          />
          <span>{t("consent")}</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            className="max-sm:h-11 max-sm:w-full"
            disabled={!consent || pending || !setup}
            onClick={() => start(false)}
          >
            <AudioLines aria-hidden />
            {c("Start recording")}
          </Button>
          <Button
            className="max-sm:h-11 max-sm:w-full"
            variant="outline"
            disabled={pending}
            onClick={() => (checking ? change() : start(true))}
          >
            {checking ? t("change") : c("Test audio")}
          </Button>
        </div>
        {!setup &&
          (failure ? (
            <div role="alert" className="space-y-2 text-sm">
              <p className="text-destructive">{t(failure)}</p>
              <Button
                variant="outline"
                onClick={() => setAttempt((current) => current + 1)}
              >
                {t("retrySetup")}
              </Button>
            </div>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              {t("loadingSetup")}
            </p>
          ))}
        {pending && (
          <p role="status" className="text-sm">
            {t("preparing")}
          </p>
        )}
      </div>
      <aside className="meeting-tips min-w-0 space-y-4 text-sm leading-relaxed text-muted-foreground">
        {setup && <RecoveryList page={setup} go={go} />}
        <div className="space-y-2">
          <h2 className="font-semibold text-foreground">{t("ready")}</h2>
          <p>
            {t(
              source === "tab"
                ? "guideTab"
                : source === "system"
                  ? "guideSystem"
                  : "guideMic",
            )}
          </p>
          {!checking && <p>{t("testHint")}</p>}
        </div>
        <div className="space-y-2 border-t pt-4">
          {source !== "microphone" && <p>{t("tracks")}</p>}
          <p>{t("keep")}</p>
        </div>
      </aside>
    </div>
  );
}
function RecoveryList({
  page,
  go,
}: {
  page: MeetingDraftPage;
  go: (tab: string, id?: string) => void;
}) {
  const t = useMessages(meetingMessages);
  const recent = [...page.drafts]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 3);
  if (!recent.length && !page.cursor) return null;
  return (
    <section className="space-y-2 border-b pb-4">
      <h2 className="font-semibold text-foreground">{t("recoverTitle")}</h2>
      {recent.map((session) => (
        <button
          key={session.id}
          type="button"
          className="flex w-full items-baseline justify-between gap-2 py-1 text-left text-primary hover:underline"
          onClick={() => go("sessions", session.id)}
        >
          <span className="min-w-0 break-words">{session.name}</span>
          <span className="text-xs tabular-nums">
            {sessionTime(session.through)}
          </span>
        </button>
      ))}
      <Button
        variant="link"
        className="h-auto px-0"
        onClick={() => go("sessions")}
      >
        {t("otherSessions")}
      </Button>
    </section>
  );
}

function Meters({ state }: { state: State }) {
  const c = useMessages(companionMessages),
    t = useMessages(meetingMessages);
  const { source, levels } = state;
  const checking = state.phase === "checking";
  const warning = levels.warning;
  return (
    <div className="recording-input-levels">
      <LevelMeter
        label={c("Microphone")}
        value={levels.microphone}
        testing={checking}
      />
      {source !== "microphone" && (
        <LevelMeter
          label={source === "system" ? c("System audio") : t("tab")}
          value={levels.shared}
          testing={checking}
        />
      )}
      {warning && (
        <p role="alert" className="text-sm font-medium">
          {warning === "microphoneMuted"
            ? t("micMuted")
            : warning === "sharedMuted"
              ? t("sharedMuted")
              : c(
                  warning === "silent"
                    ? "No sound detected. Check your audio sources."
                    : warning === "microphoneSilent"
                      ? "No microphone signal yet. Check that your microphone is on and try speaking."
                      : source === "system"
                        ? "No system audio detected yet. Check the meeting app’s audio output and volume."
                        : "No sound from the shared tab yet. Check that you shared the meeting tab.",
                )}
        </p>
      )}
    </div>
  );
}

function LiveMeeting({ room, state }: Props & { state: State }) {
  const c = useMessages(companionMessages),
    t = useMessages(meetingMessages);
  const live = state.phase === "recording";
  const [discard, setDiscard] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const downloadPending = async () => {
    setExporting(true);
    setExportFailed(false);
    try {
      const blob = await room.pendingArchive();
      if (blob && room.snapshot().id === state.id)
        downloadRecordingFile(blob, `savia-${state.id}-pending.zip`);
    } catch {
      setExportFailed(true);
    } finally {
      setExporting(false);
    }
  };
  const failed =
    state.saving.status === "blocked" || state.saving.status === "delayed";
  return (
    <>
      <h1 className="break-words text-2xl font-semibold tracking-tight">
        {state.name}
      </h1>
      <div className="meeting-grid mt-5">
        <section className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-3xl font-medium tabular-nums" role="timer">
              {sessionTime(state.elapsed)}{" "}
              <span className="text-base text-muted-foreground">
                / 01:00:00
              </span>
            </p>
            <p
              className="flex items-center gap-2 text-sm font-semibold"
              role="status"
            >
              <StatusDot state={state} />
              {live ? c(state.paused ? "Paused" : "Recording") : t("finishing")}
            </p>
          </div>
          {live && (
            <>
              <Meters state={state} />
              <Controls room={room} state={state} />
              {state.paused && state.source !== "microphone" && (
                <p className="text-sm">
                  {c(
                    "Both inputs are paused. Sharing stays open until you stop recording.",
                  )}
                </p>
              )}
              {state.elapsed >= 3540 && (
                <p role="status" className="text-sm">
                  {t("last")}
                </p>
              )}
            </>
          )}
          {state.reason && (
            <p role="status" className="text-sm">
              {t(state.reason)}
            </p>
          )}
          <div className="space-y-3 border-t pt-4 text-sm">
            <p className="flex items-center gap-2 font-medium" role="status">
              <CloudCheck aria-hidden className="size-4 shrink-0" />
              {state.saving.confirmedSeconds
                ? t("savedThrough", {
                    time: sessionTime(state.saving.confirmedSeconds),
                  })
                : live
                  ? t("first")
                  : t("finishing")}
            </p>
            {failed && (
              <div className="space-y-3">
                <p role="alert" className="font-medium text-destructive">
                  {t(state.saving.status === "delayed" ? "delayed" : "blocked")}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={room.retry}>
                    {t("retry")}
                  </Button>
                  {!live && state.saving.pending > 0 && (
                    <Button
                      variant="outline"
                      disabled={exporting}
                      onClick={() => void downloadPending()}
                    >
                      {t("pendingZip")}
                    </Button>
                  )}
                  {!live && (
                    <Button variant="ghost" onClick={() => setDiscard(true)}>
                      {t("discard")}
                    </Button>
                  )}
                </div>
                {!live && state.saving.pending > 0 && (
                  <p className="text-muted-foreground">{t("pendingZipHelp")}</p>
                )}
                {exportFailed && (
                  <p role="alert">
                    {c("Unable to download original audio. Try again.")}
                  </p>
                )}
              </div>
            )}
            <p className="max-w-prose leading-relaxed text-muted-foreground">
              {t("keep")}
            </p>
          </div>
        </section>
        <Markers state={state} room={room} />
      </div>
      <Dialog open={discard} onOpenChange={setDiscard}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("discard")}</DialogTitle>
            <DialogDescription>{t("discardInfo")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiscard(false)}>
              {t("leave")}
            </Button>
            <Button variant="destructive" onClick={room.reset}>
              {t("discard")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
function StatusDot({ state }: { state: State }) {
  return (
    <span
      aria-hidden
      className={
        state.phase === "recording" && !state.paused
          ? "size-2.5 shrink-0 rounded-full bg-destructive"
          : "size-2.5 shrink-0 rounded-full bg-muted-foreground"
      }
    />
  );
}
function Controls({
  room,
  state,
  compact = false,
}: Props & { state: State; compact?: boolean }) {
  const c = useMessages(companionMessages),
    t = useMessages(meetingMessages);
  const pause = c(state.paused ? "Resume recording" : "Pause recording");
  const stop = c("Stop recording");
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        className={compact ? "size-10 p-0" : "max-sm:h-11 max-sm:w-full"}
        variant="outline"
        onClick={room.pause}
        aria-label={pause}
        title={pause}
      >
        {state.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
        {!compact && pause}
      </Button>
      {compact && (
        <Button
          className="size-10 p-0"
          variant="outline"
          aria-label={t("add")}
          title={t("add")}
          disabled={state.markers.length >= MAX_MEETING_MARKERS}
          onClick={() => room.mark()}
        >
          <Bookmark aria-hidden />
        </Button>
      )}
      <Button
        className={compact ? "size-10 p-0" : "max-sm:h-11 max-sm:w-full"}
        aria-label={stop}
        title={stop}
        onClick={() => void room.stop()}
      >
        <Square aria-hidden />
        {!compact && stop}
      </Button>
    </div>
  );
}
const categories = [
  ["note", Flag],
  ["decision", CheckCheck],
  ["task", CircleCheck],
] as const;
function Markers({ state, room }: Props & { state: State }) {
  const t = useMessages(meetingMessages);
  const [text, setText] = useState("");
  const start = useRef<number | undefined>(undefined);
  const live = state.phase === "recording";
  const limit = state.markers.length >= MAX_MEETING_MARKERS;
  return (
    <section className="meeting-tips min-w-0 space-y-3">
      <h2 className="flex items-center gap-2 font-semibold">
        <Bookmark aria-hidden className="size-4" />
        {t("markers")} · {state.markers.length}
      </h2>
      {live &&
        (limit ? (
          <p role="status" className="text-sm">
            {t("maxMarkers")}
          </p>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t("how")}
            </p>
            <Input
              maxLength={240}
              value={text}
              placeholder={t("placeholder")}
              aria-label={t("placeholder")}
              onChange={(event) => {
                const next = event.currentTarget.value;
                if (!text && next) start.current = state.elapsed;
                if (!next) start.current = undefined;
                setText(next);
              }}
            />
            <div className="flex flex-wrap gap-2">
              {categories.map(([key, Icon]) => (
                <Button
                  key={key}
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    room.mark(key, text, start.current);
                    setText("");
                    start.current = undefined;
                  }}
                >
                  <Icon aria-hidden />
                  {t(key)}
                </Button>
              ))}
            </div>
          </>
        ))}
      <ol
        className="max-h-80 divide-y overflow-auto text-sm"
        aria-live="polite"
      >
        {[...state.markers].reverse().map((marker) => (
          <li key={marker.id} className="flex items-baseline gap-3 py-2">
            <span className="text-xs tabular-nums text-muted-foreground">
              {sessionTime(marker.atSeconds)}
            </span>
            <span className="min-w-0 break-words">
              <span className="font-medium">{t(marker.kind)}</span>
              {marker.text && " · " + marker.text}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
export function MeetingDock({ room }: Props) {
  const state = useRoom(room);
  const t = useMessages(meetingMessages),
    c = useMessages(companionMessages);
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const here =
    pathname === "/companion-recordings" &&
    new URLSearchParams(search).get("tab") === "meeting";
  const saved = state.phase === "saved";
  const live = state.phase === "recording";
  const latest = state.markers.at(-1);
  if (here || (!saved && !live && state.phase !== "saving")) return null;
  const failed =
    state.saving.status === "blocked" || state.saving.status === "delayed";
  return (
    <aside className="meeting-dock" aria-label={t("meeting")}>
      <button
        className="flex min-h-10 min-w-0 items-center gap-2 text-left text-sm font-medium"
        type="button"
        onClick={() => {
          navigate(
            saved
              ? "/companion-recordings?tab=sessions&session=" +
                  encodeURIComponent(state.id)
              : "/companion-recordings?tab=meeting",
          );
          if (saved) room.reset();
        }}
        aria-label={saved ? t("review") : t("open")}
        title={saved ? t("review") : t("open")}
      >
        {saved ? (
          <Check className="size-4 shrink-0 text-primary" aria-hidden />
        ) : (
          <StatusDot state={state} />
        )}
        <span className="min-w-0">
          <span className="block truncate tabular-nums">
            {saved
              ? t("saved")
              : live
                ? sessionTime(state.elapsed)
                : t("finishing")}
          </span>
          <span
            className={
              failed
                ? "block truncate text-xs text-destructive"
                : "block truncate text-xs text-muted-foreground"
            }
          >
            {failed
              ? t("retry")
              : saved
                ? t("review")
                : state.paused
                  ? c("Paused")
                  : t("open")}
          </span>
        </span>
      </button>
      {live && <Controls room={room} state={state} compact />}
      {saved && (
        <Button
          variant="ghost"
          size="icon"
          onClick={room.reset}
          aria-label={c("Close")}
        >
          <X aria-hidden />
        </Button>
      )}
      <span role="status" className="sr-only">
        {latest && t("marked", { time: sessionTime(latest.atSeconds) })}
      </span>
    </aside>
  );
}
