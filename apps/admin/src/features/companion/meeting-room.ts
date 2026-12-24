import { getSessionGeneration } from "@/auth/session-scope";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import {
  startMeetingCapture,
  startMeetingCheck,
  type MeetingCaptureHandle,
  type MeetingCheckHandle,
  type MeetingCaptureOptions,
} from "./meeting-capture";
import {
  captureErrorKey,
  type CaptureSource,
  type InputLevels,
} from "./mic-capture";
import { initialSaving, MeetingSave, type SavingState } from "./meeting-save";
import type { CompanionSessionsClient, MeetingMarker } from "./sessions-client";

const quiet: InputLevels = { microphone: 0, shared: 0, warning: null };
export const MAX_MEETING_MARKERS = 120;
type Input = { source: CaptureSource; microphoneId?: string };
type RecordingInput = Input & {
  name: string;
  consent: true;
  expectedTenantId?: number;
};
type Reason = "limit" | "interrupted" | "encoding";
type RoomState = {
  phase: "idle" | "requesting" | "checking" | "recording" | "saving" | "saved";
  paused: boolean;
  name: string;
  id: string;
  source: CaptureSource;
  elapsed: number;
  levels: InputLevels;
  markers: MeetingMarker[];
  saving: SavingState;
  reason?: Reason;
  error?:
    | ReturnType<typeof captureErrorKey>
    | "empty"
    | "timeout"
    | "checkInterrupted";
};
const initial: RoomState = {
  phase: "idle",
  paused: false,
  name: "",
  id: "",
  source: "microphone",
  elapsed: 0,
  levels: quiet,
  markers: [],
  saving: initialSaving,
};
export const lockName = (id: string) => "savia-web-meeting-" + id;

function holdMeeting(id: string, signal: AbortSignal) {
  // Only block a recovery in a second tab. The server also checks chunk count
  // to fence concurrent uploads from browsers without Web Locks.
  if (!navigator.locks?.request) return;
  void navigator.locks
    .request(
      lockName(id),
      { signal },
      () =>
        new Promise<void>((resolve) => {
          if (signal.aborted) resolve();
          else
            signal.addEventListener("abort", () => resolve(), { once: true });
        }),
    )
    .catch(() => {});
}

/** The page and the small dock control the same capture. No media lives in React. */
export class MeetingRoom {
  private state = initial;
  private listeners = new Set<() => void>();
  private controller?: AbortController;
  private check?: MeetingCheckHandle;
  private handle?: MeetingCaptureHandle;
  private writer?: MeetingSave;
  private segments = 0;

  constructor(readonly client: CompanionSessionsClient) {}
  snapshot = () => this.state;
  activeId = () =>
    this.state.phase === "recording" || this.state.phase === "saving"
      ? this.state.id
      : "";
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(update: Partial<RoomState>) {
    this.state = { ...this.state, ...update };
    this.listeners.forEach((fn) => fn());
  }
  private release() {
    this.controller?.abort();
    this.controller = undefined;
    this.check?.cancel();
    this.check = undefined;
    this.handle?.cancel();
    this.handle = undefined;
    this.segments = 0;
    this.writer = undefined;
  }
  reset = () => {
    this.release();
    this.state = initial;
    this.listeners.forEach((fn) => fn());
  };
  leaveSetup = () => {
    if (this.state.phase === "checking" || this.state.phase === "requesting")
      this.reset();
  };
  private fail(error: RoomState["error"]) {
    this.reset();
    this.set({ error });
  }
  test = (input: Input) => this.open(input);
  record = (input: RecordingInput) => this.open(input, input);
  private async open(input: Input, record?: RecordingInput) {
    const ready = this.check;
    if (
      (this.state.phase !== "idle" &&
        !(ready && record && this.state.phase === "checking")) ||
      getSessionReadsPaused() ||
      (record && (!record.consent || !record.name.trim()))
    )
      return;
    if (ready && input.source !== this.state.source) return;
    const controller = this.controller ?? new AbortController();
    this.controller = controller;
    const generation = getSessionGeneration();
    const { signal } = controller;
    const current = () => {
      if (signal.aborted || this.controller !== controller) return false;
      if (getSessionGeneration() === generation && !getSessionReadsPaused())
        return true;
      this.reset();
      return false;
    };
    if (!ready) {
      window.addEventListener("pagehide", this.reset, { signal });
      window.addEventListener("savia:principal-changed", this.reset, {
        signal,
      });
      window.addEventListener("savia:active-tenant-changed", this.reset, {
        signal,
      });
    }
    this.set({
      phase: "requesting",
      error: undefined,
      source: input.source,
      levels: quiet,
      elapsed: 0,
    });
    const options: MeetingCaptureOptions = {
      ...input,
      signal,
      onLevels: (levels) => {
        if (!current() || this.state.paused) return;
        const before = this.state.levels;
        if (
          before.microphone !== levels.microphone ||
          before.shared !== levels.shared ||
          before.warning !== levels.warning
        )
          this.set({ levels });
      },
      onTick: (elapsed) => {
        if (current()) this.set({ elapsed });
      },
      onSegment: (segment) => {
        if (!current() || !this.writer) return;
        this.segments++;
        this.writer.addAudio(segment);
      },
      onAutoStop: (seconds, reason) => {
        if (current()) this.finish(seconds, reason);
      },
    };
    try {
      if (!record) {
        const check = await startMeetingCheck({
          ...options,
          onCheckEnd: (reason) => {
            if (current())
              this.fail(reason === "timeout" ? "timeout" : "checkInterrupted");
          },
        });
        if (!current()) return check.cancel();
        this.check = check;
        this.set({ phase: "checking" });
        return;
      }
      this.check = undefined;
      const draft = {
        id: crypto.randomUUID(),
        name: record.name.trim(),
        consent: record.consent,
        webSource: record.source,
        ...(record.expectedTenantId !== undefined
          ? { expectedTenantId: record.expectedTenantId }
          : {}),
      };
      this.writer = new MeetingSave(
        this.client,
        draft,
        signal,
        (saving) => {
          if (!current()) return;
          if (saving.status === "saved") {
            this.release();
            this.set({ phase: "saved", saving });
          } else this.set({ saving });
        },
        current,
      );
      const handle = await (ready
        ? ready.startRecording()
        : startMeetingCapture(options));
      if (!current() || this.snapshot().phase === "saving")
        return handle.cancel();
      this.handle = handle;
      holdMeeting(draft.id, signal);
      window.addEventListener("beforeunload", guardClose, { signal });
      this.set({
        phase: "recording",
        id: draft.id,
        name: draft.name,
        elapsed: 0,
        levels: quiet,
      });
    } catch (error) {
      if (current()) this.fail(captureErrorKey(error));
    }
  }
  pause = () => {
    if (this.state.phase !== "recording" || !this.handle) return;
    const paused = !this.state.paused;
    this.handle.setPaused(paused);
    this.set({ paused, levels: quiet });
  };
  mark = (
    kind: MeetingMarker["kind"] = "note",
    text = "",
    atSeconds?: number,
  ) => {
    if (
      this.state.phase !== "recording" ||
      !this.handle ||
      !this.writer ||
      this.state.markers.length >= MAX_MEETING_MARKERS
    )
      return;
    const now = this.handle.elapsedSeconds();
    const marker = {
      id: crypto.randomUUID(),
      kind,
      text: text.trim().slice(0, 240),
      atSeconds: Math.min(now, Math.max(0, atSeconds ?? now)),
    };
    this.set({ markers: [...this.state.markers, marker] });
    this.writer.addMarker(marker);
  };
  stop = async () => {
    const handle = this.handle,
      controller = this.controller;
    if (this.state.phase !== "recording" || !handle || !controller) return;
    this.set({ phase: "saving", paused: false, levels: quiet });
    try {
      const duration = await handle.stop();
      if (!controller.signal.aborted && this.handle === handle)
        this.finish(duration);
    } catch {
      if (!controller.signal.aborted && this.handle === handle)
        this.finish(handle.elapsedSeconds(), "encoding");
    }
  };
  private finish(duration: number, reason?: Reason) {
    if (!this.writer || !this.segments || !duration) {
      this.fail("empty");
      return;
    }
    this.handle = undefined;
    this.set({
      phase: "saving",
      reason,
      elapsed: duration,
      paused: false,
      levels: quiet,
    });
    this.writer.finish(duration, reason === "encoding");
  }
  retry = () => this.writer?.retry();
  pendingArchive = () => this.writer?.pendingArchive();
}
function guardClose(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}
