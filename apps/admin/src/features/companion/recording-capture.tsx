import "./recording-capture.css";
import { useEffect, useId, useRef, useState } from "react";
import {
  Download,
  LoaderCircle,
  Mic,
  Pause,
  Play,
  Square,
  X,
} from "lucide-react";
import { CaptureGuard, DiscardCaptureDialog } from "./capture-guard";
import { ApiClientError } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import { companionMessages } from "@/i18n/locales/companion";
import type { CompanionRecordingsClient, Recording } from "./client";
import {
  captureErrorKey,
  MAX_CAPTURE_SECONDS,
  startMicCapture,
  type CaptureSource,
  type CapturedTake,
  type InputLevels,
} from "./mic-capture";
import { WAV_HEADER_BYTES } from "./wav-encoder";
import { recordingBaseName } from "./recording-files";

const formatElapsed = (seconds: number) =>
  `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;

const wavFileName = (name: string) =>
  `${recordingBaseName(name.trim().replace(/\.wav$/i, ""), 200)}.wav`;

const audioSources = [
  { source: "microphone", label: "Microphone only", hint: null },
  {
    source: "tab",
    label: "Microphone and meeting tab",
    hint: "Choose the meeting tab and enable tab audio. Savia records only audio.",
  },
  {
    source: "system",
    label: "Microphone and system audio",
    hint: "Choose Entire screen or a supported window and turn on system audio. Savia records only audio, which may include other apps and notifications.",
  },
] as const;

const captureErrors = {
  denied:
    "Microphone access was denied. Allow it in your browser and try again.",
  unavailable:
    "The microphone is unavailable. Connect it or close other apps using it and try again.",
  tab: "Tab sharing did not start. Try again or choose microphone only.",
  tabAudio:
    "No meeting tab audio was shared. Choose a browser tab and enable audio sharing.",
  system:
    "System audio sharing did not start. Check screen and audio permissions or choose another source.",
  systemAudio:
    "No system audio was shared. Choose Entire screen and turn on system audio. If that option is missing, try sharing the meeting tab instead.",
  empty: "No audio was captured. Check your microphone and try again.",
  unsupported:
    "This browser cannot record audio. Use a recent Chrome, Edge, Firefox or Safari.",
  deleted:
    "This recording was deleted. Your audio is still here. Save again to create a new recording.",
  save: "Unable to save the recording. Try again.",
} as const;

const quiet: InputLevels = { microphone: 0, shared: 0, warning: null };

function LevelMeter({ label, value }: { label: string; value: number }) {
  return (
    <>
      <span className="text-sm">{label}</span>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="h-2 overflow-hidden rounded-sm bg-muted"
      >
        <div
          className="h-full bg-primary"
          style={{ transform: `scaleX(${value / 100})` }}
        />
      </div>
    </>
  );
}

export function RecordingCapture({
  client,
  onSaved,
  onClose,
  onBusy,
  startCapture = startMicCapture,
}: {
  client: CompanionRecordingsClient;
  onSaved: (recording: Recording) => void;
  onClose: () => void;
  onBusy: (busy: boolean) => void;
  startCapture?: typeof startMicCapture;
}) {
  const t = useMessages(companionMessages);
  const locale = useAppLocale();
  const defaultName = () =>
    new Date().toLocaleString(intlLocale(locale), {
      dateStyle: "medium",
      timeStyle: "short",
    });
  const [phase, setPhase] = useState<
    "consent" | "starting" | "recording" | "paused" | "stopping" | "review"
  >("consent");
  const starting = phase === "starting";
  const paused = phase === "paused";
  const stopping = phase === "stopping";
  const [source, setSource] = useState<CaptureSource>("microphone");
  const canShare =
    typeof navigator.mediaDevices?.getDisplayMedia === "function";
  const hintId = useId();
  const [levels, setLevels] = useState(quiet);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [reason, setReason] = useState<"limit" | "interrupted">();
  const pending = useRef<AbortController | null>(null);
  const [consent, setConsent] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [maximumSeconds, setMaximumSeconds] = useState(MAX_CAPTURE_SECONDS);
  const [take, setTake] = useState<CapturedTake | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [name, setName] = useState(defaultName);
  const [saving, setSaving] = useState(false);
  const [uploadAttempt, setUploadAttempt] = useState<{
    client: CompanionRecordingsClient;
    file: File;
    id: string;
  } | null>(null);
  const retry = uploadAttempt?.client === client ? uploadAttempt : null;
  const [error, setError] = useState<keyof typeof captureErrors | null>(null);
  const handle = useRef<Awaited<ReturnType<typeof startMicCapture>> | null>(
    null,
  );
  const preview = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
      handle.current?.cancel();
      if (preview.current) URL.revokeObjectURL(preview.current);
    };
  }, []);
  const enterReview = (next: CapturedTake, ended?: "limit" | "interrupted") => {
    handle.current = null;
    setReason(ended);
    if (next.blob.size <= WAV_HEADER_BYTES) {
      if (preview.current) URL.revokeObjectURL(preview.current);
      preview.current = null;
      setPreviewUrl(null);
      setTake(null);
      setElapsed(0);
      setError("empty");
      setPhase("consent");
      return;
    }
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = URL.createObjectURL(next.blob);
    setTake(next);
    setPreviewUrl(preview.current);
    setName(defaultName());
    setPhase("review");
  };
  const start = async () => {
    if (!consent || pending.current || phase !== "consent") return;
    const controller = new AbortController();
    pending.current = controller;
    setPhase("starting");
    setError(null);
    setLevels(quiet);
    try {
      const capture = await startCapture({
        maxSeconds: MAX_CAPTURE_SECONDS,
        source,
        signal: controller.signal,
        onLevels: setLevels,
        onTick: (seconds, maximum) => {
          if (mounted.current) {
            setElapsed(seconds);
            setMaximumSeconds(maximum);
          }
        },
        onAutoStop: (auto, reason) => {
          if (mounted.current && !controller.signal.aborted)
            enterReview(auto, reason);
        },
      });
      if (!mounted.current || controller.signal.aborted) {
        capture.cancel();
        return;
      }
      handle.current = capture;
      setElapsed(0);
      setMaximumSeconds(capture.maximumSeconds ?? MAX_CAPTURE_SECONDS);
      setPhase("recording");
    } catch (e) {
      if (mounted.current && !controller.signal.aborted) {
        setError(captureErrorKey(e));
        setPhase("consent");
      }
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  };
  const togglePause = () => {
    if (!handle.current) return;
    handle.current.setPaused(!paused);
    setLevels(quiet);
    setPhase(paused ? "recording" : "paused");
  };
  const stop = async () => {
    const capture = handle.current;
    if (!capture) return;
    handle.current = null;
    setPhase("stopping");
    const next = await capture.stop();
    if (mounted.current) enterReview(next);
  };
  const close = () => {
    pending.current?.abort();
    handle.current?.cancel();
    handle.current = null;
    onClose();
  };
  const filename = retry?.file.name ?? wavFileName(name);
  const unsaved = phase !== "consent" && !starting;
  const save = async () => {
    if (!take || saving) return;
    const attempt = retry ?? {
      client,
      file: new File([take.blob], filename, { type: "audio/wav" }),
      id: crypto.randomUUID(),
    };
    setUploadAttempt(attempt);
    setSaving(true);
    onBusy(true);
    setError(null);
    try {
      const recording = await client.upload(attempt.file, attempt.id);
      if (mounted.current) {
        setUploadAttempt(null);
        onSaved(recording);
      }
    } catch (error) {
      if (mounted.current) {
        if (
          error instanceof ApiClientError &&
          error.status === 409 &&
          error.code === "RECORDING_DELETED"
        ) {
          setUploadAttempt(null);
          setError("deleted");
        } else {
          setError("save");
        }
      }
    } finally {
      onBusy(false);
      if (mounted.current) setSaving(false);
    }
  };
  return (
    <section aria-label={t("Record audio")} className="mx-auto max-w-2xl">
      <CaptureGuard
        enabled={unsaved}
        saving={saving || stopping}
        recording={phase === "recording"}
      />
      {confirmDiscard && (
        <DiscardCaptureDialog
          recording={phase === "recording"}
          onCancel={() => setConfirmDiscard(false)}
          onDiscard={close}
        />
      )}
      <div className="flex items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          {t("Record audio")}
        </h1>
        <Button
          variant="ghost"
          size="icon"
          className="max-sm:size-11"
          aria-label={t("Close")}
          disabled={stopping || saving}
          onClick={() => (unsaved ? setConfirmDiscard(true) : close())}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {t(captureErrors[error])}
        </p>
      )}
      {(phase === "consent" || starting) && (
        <div className="space-y-6">
          <p className="mt-2 max-w-prose text-sm text-muted-foreground">
            {t(
              "Record up to %{minutes} minutes. Audio stays in this tab until you save it.",
              { minutes: MAX_CAPTURE_SECONDS / 60 },
            )}
          </p>
          <fieldset className="min-w-0 border-y py-4" disabled={starting}>
            <legend className="sr-only">{t("Audio sources")}</legend>
            {audioSources.map((choice) => {
              if (choice.source !== "microphone" && !canShare) return null;
              const selected = source === choice.source;
              return (
                <div key={choice.source}>
                  <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
                    <input
                      type="radio"
                      name="recording-source"
                      value={choice.source}
                      className="size-4 shrink-0 accent-primary"
                      checked={selected}
                      aria-describedby={
                        selected && choice.hint ? hintId : undefined
                      }
                      onChange={() => {
                        setSource(choice.source);
                        setConsent(false);
                        setError(null);
                      }}
                    />
                    {t(choice.label)}
                  </label>
                  {selected && choice.hint && (
                    <p
                      id={hintId}
                      className="recording-source-hint max-w-prose text-sm text-muted-foreground"
                    >
                      {t(choice.hint)}
                    </p>
                  )}
                </div>
              );
            })}
            {!canShare && (
              <p className="recording-source-hint max-w-prose text-sm text-muted-foreground">
                {t(
                  "This browser cannot share tab or system audio. You can still record your microphone.",
                )}
              </p>
            )}
          </fieldset>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={consent}
              disabled={starting}
              onChange={(event) => setConsent(event.target.checked)}
            />
            <span>{t("I have permission to record this audio.")}</span>
          </label>
          <Button
            className="max-sm:h-11 max-sm:w-full"
            disabled={!consent || starting}
            onClick={() => void start()}
          >
            {starting ? (
              <LoaderCircle
                className="motion-safe:animate-spin"
                aria-hidden="true"
              />
            ) : (
              <Mic aria-hidden="true" />
            )}
            {t(starting ? "Starting recording…" : "Start recording")}
          </Button>
        </div>
      )}
      {(phase === "recording" || paused || stopping) && (
        <div className="mt-6 space-y-5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <p
              role="timer"
              className="flex items-baseline gap-2 text-3xl font-medium tabular-nums"
            >
              {formatElapsed(elapsed)}
              <span className="text-base text-muted-foreground">
                / {formatElapsed(maximumSeconds)}
              </span>
            </p>
            <p
              role="status"
              className="flex items-center gap-2 text-sm font-medium"
            >
              {!stopping && (
                <span
                  className={
                    paused
                      ? "size-2.5 rounded-full bg-muted-foreground"
                      : "size-2.5 rounded-full bg-destructive"
                  }
                  aria-hidden="true"
                />
              )}
              {t(
                stopping ? "Preparing audio…" : paused ? "Paused" : "Recording",
              )}
            </p>
          </div>
          <div className="recording-input-levels">
            <LevelMeter label={t("Microphone")} value={levels.microphone} />
            {source !== "microphone" && (
              <LevelMeter
                label={t(source === "system" ? "System audio" : "Shared tab")}
                value={levels.shared}
              />
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {t("Recording stops automatically at the limit shown above.")}
          </p>
          {levels.warning && (
            <p role="alert" className="text-sm font-medium">
              {t(
                levels.warning === "silent"
                  ? "No sound detected. Check your audio sources."
                  : source === "system"
                    ? "No system audio detected yet. Check the meeting app’s audio output and volume."
                    : "No sound from the shared tab yet. Check that you shared the meeting tab.",
              )}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              className="max-sm:h-11 max-sm:w-full"
              variant="outline"
              disabled={stopping}
              onClick={togglePause}
            >
              {paused ? (
                <Play aria-hidden="true" />
              ) : (
                <Pause aria-hidden="true" />
              )}
              {t(paused ? "Resume recording" : "Pause recording")}
            </Button>
            <Button
              className="max-sm:h-11 max-sm:w-full"
              disabled={stopping}
              onClick={() => void stop()}
            >
              <Square aria-hidden="true" />
              {t("Stop recording")}
            </Button>
          </div>
        </div>
      )}
      {phase === "review" && take && previewUrl && (
        <div className="mt-4 space-y-5">
          {reason && (
            <p role="status" className="text-sm font-medium">
              {t(
                reason === "interrupted"
                  ? "An audio source stopped. You can save what was recorded."
                  : "The recording reached its time limit.",
              )}
            </p>
          )}
          <p className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground">
            {t("Listen to your recording before saving.")}
            <span className="tabular-nums">
              {formatElapsed(Math.round(take.durationSeconds))}
            </span>
          </p>
          <audio
            controls
            aria-label={t("Record audio")}
            preload="metadata"
            src={previewUrl}
            className="w-full"
          />
          <label className="block max-w-md text-sm font-medium">
            {t("Recording name")}
            <Input
              className="mt-2 font-normal max-sm:h-11"
              value={name}
              maxLength={200}
              disabled={saving || retry !== null}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              className="max-sm:h-11 max-sm:w-full"
              disabled={saving || !name.trim()}
              onClick={() => void save()}
            >
              {saving && (
                <LoaderCircle
                  className="motion-safe:animate-spin"
                  aria-hidden="true"
                />
              )}
              {t(saving ? "Saving recording…" : "Save recording")}
            </Button>
            <Button
              className="max-sm:h-11 max-sm:w-full"
              variant="outline"
              asChild
            >
              <a href={previewUrl} download={filename}>
                <Download aria-hidden="true" />
                {t("Download a copy (.wav)")}
              </a>
            </Button>
            <Button
              className="max-sm:h-11 max-sm:w-full"
              variant="ghost"
              disabled={saving}
              onClick={() => setConfirmDiscard(true)}
            >
              {t("Discard recording")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
