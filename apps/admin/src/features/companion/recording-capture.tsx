import "./recording-capture.css";
import { meetingMessages } from "@/i18n/locales/meeting";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AppWindow,
  AudioLines,
  Check,
  Download,
  LoaderCircle,
  Mic,
  MonitorSpeaker,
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
  AUDIO_CHECK_SECONDS,
  captureErrorKey,
  MAX_CAPTURE_SECONDS,
  startAudioCheck,
  startMicCapture,
  type AudioCheckHandle,
  type CaptureOptions,
  type CaptureSource,
  type CapturedTake,
  type InputLevels,
  type MicCaptureHandle,
} from "./mic-capture";
import { WAV_HEADER_BYTES } from "./wav-encoder";
import { recordingBaseName } from "./recording-files";

const formatElapsed = (seconds: number) =>
  `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;

const wavFileName = (name: string) =>
  `${recordingBaseName(name.trim().replace(/\.wav$/i, ""), 200)}.wav`;

export const audioSources = [
  { source: "microphone", label: "Microphone only", icon: Mic, hint: null },
  {
    source: "tab",
    label: "Microphone and meeting tab",
    icon: AppWindow,
    hint: "Choose the meeting tab and enable tab audio. Savia records only audio.",
  },
  {
    source: "system",
    label: "Microphone and system audio",
    icon: MonitorSpeaker,
    hint: "Choose Entire screen or a supported window and turn on system audio. Savia records only audio, which may include other apps and notifications.",
  },
] as const;

export const captureErrors = {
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
    "No system audio was shared. Choose Entire screen or a supported window and enable audio. If unavailable, try the meeting tab.",
  checkInterrupted:
    "An audio source disconnected. Test again or choose another source.",
  empty: "No audio was captured. Check your microphone and try again.",
  unsupported:
    "This browser cannot record audio. Use a recent Chrome, Edge, Firefox or Safari.",
  deleted:
    "This recording was deleted. Your audio is still here. Save again to create a new recording.",
  save: "Unable to save the recording. Try again.",
} as const;

const quiet: InputLevels = { microphone: 0, shared: 0, warning: null };

export function LevelMeter({
  label,
  value,
  testing,
}: {
  label: string;
  value: number;
  testing: boolean;
}) {
  const t = useMessages(companionMessages);
  const [detected, setDetected] = useState(false);
  useEffect(() => {
    if (testing && !detected && value > 0) setDetected(true);
  }, [testing, detected, value]);
  return (
    <div className="recording-input">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
        <span className="font-medium">{label}</span>
        {testing && (
          <span
            aria-live="polite"
            aria-atomic="true"
            className="flex items-center gap-1 text-muted-foreground"
          >
            <span className="sr-only">{label} </span>
            {detected && (
              <Check className="size-4 text-primary" aria-hidden="true" />
            )}
            {t(detected ? "Signal detected" : "Waiting for sound")}
          </span>
        )}
      </div>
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
    </div>
  );
}

export function CheckInstructions({ shared }: { shared: boolean }) {
  const t = useMessages(companionMessages);
  const heading = useRef<HTMLHeadingElement>(null);
  const [remaining, setRemaining] = useState(AUDIO_CHECK_SECONDS);
  useEffect(() => {
    heading.current?.focus();
    const end = performance.now() + AUDIO_CHECK_SECONDS * 1000;
    const timer = setInterval(() => {
      setRemaining(Math.max(0, Math.ceil((end - performance.now()) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          ref={heading}
          tabIndex={-1}
          className="text-lg font-medium outline-none"
        >
          {t("Audio check")}
        </h2>
        <span
          role="timer"
          className="text-sm text-muted-foreground tabular-nums"
        >
          {t("Test ends in %{seconds}s", { seconds: remaining })}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {t(
          shared
            ? "Speak and play sound from the meeting. Nothing is recorded during this test."
            : "Speak into your microphone. Nothing is recorded during this test.",
        )}
      </p>
    </div>
  );
}

export function RecordingCapture({
  client,
  onSaved,
  onClose,
  onBusy,
  startCapture = startMicCapture,
  startCheck = startAudioCheck,
}: {
  client: CompanionRecordingsClient;
  onSaved: (recording: Recording) => void;
  onClose: () => void;
  onBusy: (busy: boolean) => void;
  startCapture?: typeof startMicCapture;
  startCheck?: typeof startAudioCheck;
}) {
  const t = useMessages(companionMessages);
  const locale = useAppLocale();
  const defaultName = () =>
    new Date().toLocaleString(intlLocale(locale), {
      dateStyle: "medium",
      timeStyle: "short",
    });
  const [phase, setPhase] = useState<
    | "consent"
    | "starting"
    | "startingCheck"
    | "checking"
    | "promoting"
    | "recording"
    | "paused"
    | "stopping"
    | "review"
  >("consent");
  const starting = phase === "starting" || phase === "startingCheck";
  const testing = phase === "checking" || phase === "promoting";
  const paused = phase === "paused";
  const stopping = phase === "stopping";
  const [source, setSource] = useState<CaptureSource>("microphone");
  const [microphoneId, setMicrophoneId] = useState("");
  const [levels, setLevels] = useState(quiet);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [reason, setReason] = useState<"limit" | "interrupted">();
  const active = useRef<AbortController | null>(null);
  const check = useRef<AudioCheckHandle | null>(null);
  const [checkExpired, setCheckExpired] = useState(false);
  const testButton = useRef<HTMLButtonElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<"record" | "test" | null>(null);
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
  const handle = useRef<MicCaptureHandle | null>(null);
  const preview = useRef<string | null>(null);
  const mounted = useRef(true);
  const release = useCallback(() => {
    active.current?.abort();
    active.current = null;
    check.current?.cancel();
    check.current = null;
    handle.current?.cancel();
    handle.current = null;
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      release();
      if (preview.current) URL.revokeObjectURL(preview.current);
    };
  }, [release]);
  useEffect(() => {
    if (phase !== "consent" || !restoreFocus.current) return;
    const button = restoreFocus.current === "test" ? testButton : startButton;
    restoreFocus.current = null;
    button.current?.focus();
  }, [phase]);
  const enterReview = (next: CapturedTake, ended?: "limit" | "interrupted") => {
    active.current = null;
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
  const endCheck = (reason?: "timeout" | "interrupted") => {
    release();
    restoreFocus.current = "test";
    setCheckExpired(reason === "timeout");
    setError(reason === "interrupted" ? "checkInterrupted" : null);
    setPhase("consent");
  };
  const start = async (action: "test" | "record" | "fromTest") => {
    if (!consent) return;
    const reuse = action === "fromTest";
    const ready = check.current;
    const controller = reuse ? active.current : new AbortController();
    if (!controller) return;
    if (reuse) {
      if (!ready || phase !== "checking") return;
      check.current = null;
      setPhase("promoting");
    } else {
      if (active.current || phase !== "consent") return;
      active.current = controller;
      setPhase(action === "test" ? "startingCheck" : "starting");
    }
    setCheckExpired(false);
    setError(null);
    setLevels(quiet);
    const current = () =>
      active.current === controller && !controller.signal.aborted;
    const options: CaptureOptions = {
      maxSeconds: MAX_CAPTURE_SECONDS,
      source,
      ...(microphoneId ? { microphoneId } : {}),
      signal: controller.signal,
      onLevels: (next) => {
        if (current()) setLevels(next);
      },
      onTick: (seconds, maximum) => {
        if (!current()) return;
        setElapsed(seconds);
        setMaximumSeconds(maximum);
      },
      onAutoStop: (auto, reason) => {
        if (current()) enterReview(auto, reason);
      },
    };
    try {
      if (action === "test") {
        const result = await startCheck({
          ...options,
          onCheckEnd: (reason) => {
            if (current()) endCheck(reason);
          },
        });
        if (!current()) return result.cancel();
        check.current = result;
        setPhase("checking");
        return;
      }
      const capture = await (ready
        ? ready.startRecording()
        : startCapture(options));
      if (!current()) return capture.cancel();
      handle.current = capture;
      setElapsed(0);
      setMaximumSeconds(capture.maximumSeconds ?? MAX_CAPTURE_SECONDS);
      setPhase("recording");
    } catch (e) {
      if (!current()) return;
      release();
      restoreFocus.current = action === "record" ? "record" : "test";
      setError(captureErrorKey(e));
      setPhase("consent");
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
    release();
    onClose();
  };
  const filename = retry?.file.name ?? wavFileName(name);
  const unsaved =
    phase === "recording" || paused || stopping || phase === "review";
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
  const startingRecording = phase === "starting" || phase === "promoting";
  const recordButton = (
    <Button
      ref={startButton}
      className="max-sm:h-11 max-sm:w-full"
      disabled={!consent || starting || phase === "promoting"}
      onClick={() => void start(testing ? "fromTest" : "record")}
    >
      {startingRecording ? (
        <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
      ) : (
        <Mic aria-hidden="true" />
      )}
      {t(startingRecording ? "Starting recording…" : "Start recording")}
    </Button>
  );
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
          <AudioSourcePicker
            source={source}
            disabled={starting}
            onChange={(next) => {
              setSource(next);
              setConsent(false);
              setCheckExpired(false);
              setError(null);
            }}
          />
          <MicrophonePicker
            value={microphoneId}
            disabled={starting}
            onChange={(id) => {
              setMicrophoneId(id);
              setConsent(false);
              setCheckExpired(false);
              setError(null);
            }}
          />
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
          <div className="flex flex-wrap gap-2">
            {recordButton}
            <Button
              ref={testButton}
              className="max-sm:h-11 max-sm:w-full"
              variant="outline"
              disabled={!consent || starting}
              onClick={() => void start("test")}
            >
              {phase === "startingCheck" ? (
                <LoaderCircle
                  className="motion-safe:animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <AudioLines aria-hidden="true" />
              )}
              {t("Test audio")}
            </Button>
          </div>
          {(starting || checkExpired) && (
            <p role="status" className="text-sm text-muted-foreground">
              {t(
                checkExpired
                  ? "The audio check ended. Test again or start recording."
                  : source === "microphone"
                    ? "Allow microphone access in your browser."
                    : "Share audio first, then allow microphone access.",
              )}
            </p>
          )}
        </div>
      )}
      {(testing || phase === "recording" || paused || stopping) && (
        <div className="mt-6 space-y-5">
          {testing ? (
            <CheckInstructions shared={source !== "microphone"} />
          ) : (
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
                  stopping
                    ? "Preparing audio…"
                    : paused
                      ? "Paused"
                      : "Recording",
                )}
              </p>
            </div>
          )}
          <div className="recording-input-levels">
            <LevelMeter
              label={t("Microphone")}
              value={levels.microphone}
              testing={testing}
            />
            {source !== "microphone" && (
              <LevelMeter
                label={t(source === "system" ? "System audio" : "Shared tab")}
                value={levels.shared}
                testing={testing}
              />
            )}
          </div>
          {testing ? (
            <div className="flex flex-wrap gap-2">
              {recordButton}
              <Button
                className="max-sm:h-11 max-sm:w-full"
                variant="outline"
                disabled={phase === "promoting"}
                onClick={() => endCheck()}
              >
                {t("End test")}
              </Button>
            </div>
          ) : (
            <>
              <p aria-live="polite" className="text-sm text-muted-foreground">
                {t(
                  paused && source !== "microphone"
                    ? "Both inputs are paused. Sharing stays open until you stop recording."
                    : maximumSeconds - elapsed <= 60
                      ? "Last minute. When recording stops, save this part before starting another."
                      : "Recording stops automatically at the limit shown above.",
                )}
              </p>
              {levels.warning && (
                <p role="alert" className="text-sm font-medium">
                  {t(
                    levels.warning === "silent"
                      ? "No sound detected. Check your audio sources."
                      : levels.warning === "microphoneSilent"
                        ? "No microphone signal yet. Check that your microphone is on and try speaking."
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
            </>
          )}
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

export function AudioSourcePicker({
  source,
  onChange,
  disabled,
}: {
  source: CaptureSource;
  onChange: (value: CaptureSource) => void;
  disabled: boolean;
}) {
  const t = useMessages(companionMessages);
  const canShare =
    typeof navigator.mediaDevices?.getDisplayMedia === "function";
  const hintId = useId();
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-2 text-sm font-semibold">
        {t("Audio sources")}
      </legend>
      {audioSources.map((choice) => {
        if (choice.source !== "microphone" && !canShare) return null;
        const selected = source === choice.source;
        return (
          <div
            key={choice.source}
            className="recording-source"
            data-selected={selected}
          >
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
              <choice.icon
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span className="flex-1">{t(choice.label)}</span>
              <input
                type="radio"
                name="recording-source"
                value={choice.source}
                className="size-4 shrink-0 accent-primary"
                checked={selected}
                aria-describedby={selected && choice.hint ? hintId : undefined}
                onChange={() => {
                  onChange(choice.source);
                }}
              />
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
        <p className="mt-2 max-w-prose text-sm text-muted-foreground">
          {t(
            "This browser cannot share tab or system audio. You can still record your microphone.",
          )}
        </p>
      )}
    </fieldset>
  );
}
export function MicrophonePicker({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  const t = useMessages(meetingMessages);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let serial = 0;
    const refresh = async () => {
      const current = ++serial;
      try {
        const list = await media.enumerateDevices();
        if (current === serial)
          setDevices(
            list.filter(
              (device) =>
                device.kind === "audioinput" &&
                device.deviceId &&
                device.deviceId !== "default",
            ),
          );
      } catch {
        // Device names are optional. Users can still grant access on start.
      }
    };
    void refresh();
    media.addEventListener?.("devicechange", refresh);
    return () => {
      serial++;
      media.removeEventListener?.("devicechange", refresh);
    };
  }, []);
  const missing = value && !devices.some((device) => device.deviceId === value);
  return (
    <label className="block min-w-0 text-sm font-medium">
      {t("micInput")}
      <select
        className="mt-2 block min-h-10 w-full min-w-0 truncate rounded-md border bg-background px-3 text-sm font-normal"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        disabled={disabled}
      >
        <option value="">{t("defaultMic")}</option>
        {missing && (
          <option value={value} disabled>
            {t("missingMic")}
          </option>
        )}
        {devices.map((device, index) => (
          <option key={device.deviceId} value={device.deviceId}>
            {device.label || t("device", { number: index + 1 })}
          </option>
        ))}
      </select>
      {(!devices.length || missing) && (
        <span className="mt-1 block text-xs font-normal text-muted-foreground">
          {t(missing ? "changeMic" : "deviceHint")}
        </span>
      )}
    </label>
  );
}
