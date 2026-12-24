import { captureInput } from "./capture-input";
import {
  AudioSession,
  CaptureError,
  openAudio,
  startSessionCheck,
  type CaptureSource,
  type InputLevels,
} from "./mic-capture";
import {
  OPUS_SAMPLE_RATE,
  OpusSegmentEncoder,
  opusPlatform,
  supportsMeetingOpus,
  type OpusPlatform,
} from "./meeting-opus";

export const MEETING_SECONDS = 3600;
export const MEETING_SEGMENT_SECONDS = 30;
const SEGMENT_FRAMES = MEETING_SEGMENT_SECONDS * OPUS_SAMPLE_RATE;
const MAX_FRAMES = MEETING_SECONDS * OPUS_SAMPLE_RATE;
const MAX_PENDING_SEGMENTS = 3;

export type MeetingSegment = {
  source: "microphone" | "system";
  sequence: number;
  startSeconds: number;
  durationSeconds: number;
  bytes: Uint8Array;
};
export type MeetingCaptureOptions = {
  source: CaptureSource;
  microphoneId?: string;
  signal: AbortSignal;
  onLevels: (levels: InputLevels) => void;
  onTick: (elapsedSeconds: number) => void;
  onSegment: (segment: MeetingSegment) => void;
  onAutoStop: (
    durationSeconds: number,
    reason: "limit" | "interrupted" | "encoding",
  ) => void;
  // Injectable browser APIs also allow deterministic capture tests.
  mediaDevices?: MediaDevices;
  AudioContextCtor?: typeof AudioContext;
};
export type MeetingCaptureHandle = {
  cancel: () => void;
  setPaused: (paused: boolean) => void;
  stop: () => Promise<number>;
  elapsedSeconds: () => number;
};
export type MeetingCheckHandle = {
  cancel: () => void;
  startRecording: () => Promise<MeetingCaptureHandle>;
};

/** A synchronous feature check. The actual encoder configuration is checked on start. */
export function meetingSupported() {
  return Boolean(
    globalThis.AudioContext &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    opusPlatform(),
  );
}

async function openMeeting(options: MeetingCaptureOptions) {
  const platform = opusPlatform();
  if (!platform) throw new CaptureError("unsupported");
  // Open the picker directly from the click, before any asynchronous codec check.
  const session = await openAudio(options, OPUS_SAMPLE_RATE);
  try {
    if (!(await supportsMeetingOpus(platform)))
      throw new CaptureError("unsupported");
    session.assertLive(options.source);
    return { session, platform };
  } catch (error) {
    return session.fail(error);
  }
}

type SourceEncoder = {
  source: MeetingSegment["source"];
  encoder: OpusSegmentEncoder;
};
type Segment = {
  sequence: number;
  start: number;
  encoders: SourceEncoder[];
};

async function recordMeeting(
  session: AudioSession,
  options: MeetingCaptureOptions,
  platform: OpusPlatform,
): Promise<MeetingCaptureHandle> {
  const { context, microphone, shared } = session;
  let frames = 0;
  let sequence = 0;
  let current: Segment | undefined;
  let paused = false;
  let started = false;
  let cancelled = false;
  let stopping = false;
  let lastFramesAt = performance.now();
  let lastTick = 0;
  let micPeak = 0;
  let sharedPeak = 0;
  let heardMic = false;
  let heardShared = false;
  let micMutedFrames = 0;
  let sharedMutedFrames = 0;
  let pending = 0;
  let encodingFailure: unknown;
  let delivery: Promise<void> = Promise.resolve();
  let stopPromise: Promise<number> | undefined;
  let notification: "limit" | "interrupted" | "encoding" | undefined;
  let notified = false;
  const encoders = new Set<OpusSegmentEncoder>();
  // A flush can reject after the next interval has started. Recovery accepts
  // a different end time per source, but never a gap within one source.
  const failedSources = new Set<MeetingSegment["source"]>();

  const closeEncoders = () => {
    for (const encoder of encoders) encoder.close();
    encoders.clear();
  };
  // An abort closes the shared session directly, so release any encoders too.
  session.addCleanup(() => {
    if (stopping) return;
    cancelled = true;
    closeEncoders();
    current = undefined;
  });
  const beginSegment = () => {
    if (pending >= MAX_PENDING_SEGMENTS)
      throw new Error("Opus encoding cannot keep up with capture");
    const items: SourceEncoder[] = [];
    current = { sequence: sequence++, start: frames, encoders: items };
    const add = (source: SourceEncoder["source"]) => {
      const encoder = new OpusSegmentEncoder(platform);
      encoders.add(encoder);
      items.push({ source, encoder });
    };
    add("microphone");
    if (shared) add("system");
  };
  const finishSegment = () => {
    const segment = current;
    current = undefined;
    if (!segment) return;
    pending++;
    // Start flush immediately. Each result is observed even if a prior flush fails.
    const encoded = Promise.all(
      segment.encoders.map(async ({ source, encoder }) => {
        try {
          const duration = encoder.sampleCount / OPUS_SAMPLE_RATE;
          if (!duration) {
            encoder.close();
            return { source };
          }
          const bytes = await encoder.finish();
          return {
            source,
            segment: {
              source,
              sequence: segment.sequence,
              startSeconds: segment.start / OPUS_SAMPLE_RATE,
              durationSeconds: duration,
              bytes,
            } satisfies MeetingSegment,
          };
        } catch (error) {
          return { source, error };
        } finally {
          encoders.delete(encoder);
        }
      }),
    );
    delivery = delivery
      .then(async () => {
        const results = await encoded;
        if (cancelled) return;
        let failure: Error | undefined;
        for (const result of results) {
          if (failedSources.has(result.source)) continue;
          try {
            if ("error" in result) throw result.error;
            if (result.segment) options.onSegment(result.segment);
          } catch (error) {
            failedSources.add(result.source);
            failure ??=
              error instanceof Error
                ? error
                : new Error("Meeting segment failed");
          }
        }
        if (failure) {
          encodingFailure ??= failure;
          queueMicrotask(() => autoStop("encoding"));
        }
      })
      .finally(() => {
        pending--;
      });
  };

  const notify = (reason: "limit" | "interrupted" | "encoding") => {
    if (cancelled || notified) return;
    notified = true;
    options.onAutoStop(frames / OPUS_SAMPLE_RATE, reason);
  };
  const stop = (reason?: "limit" | "interrupted" | "encoding") => {
    if (reason === "encoding" || !notification)
      notification = reason ?? notification;
    if (stopPromise) return stopPromise;
    stopping = true;
    session.release();
    finishSegment();
    stopPromise = delivery.then(() => {
      if (encodingFailure) {
        notify("encoding");
        throw encodingFailure;
      }
      if (notification) notify(notification);
      return frames / OPUS_SAMPLE_RATE;
    });
    return stopPromise;
  };
  function autoStop(reason: "limit" | "interrupted" | "encoding") {
    if (cancelled) return;
    // The callback reports encoding failures after all recoverable segments
    // have been delivered. Observe the rejection for automatic stops.
    void stop(reason).catch(() => {});
  }
  const receive = (mic: Float32Array, system?: Float32Array) => {
    if (!started || stopping || cancelled || paused || session.closed) return;
    lastFramesAt = performance.now();
    if (shared && (!system || system.length < mic.length)) {
      encodingFailure ??= new Error("Shared audio channel was lost");
      autoStop("encoding");
      return;
    }
    let offset = 0;
    const length = Math.min(mic.length, MAX_FRAMES - frames);
    try {
      while (offset < length) {
        if (!current) beginSegment();
        const segment = current!;
        const count = Math.min(
          length - offset,
          SEGMENT_FRAMES - (frames - segment.start),
        );
        const micPart = mic.subarray(offset, offset + count);
        const sharedPart = system?.subarray(offset, offset + count);
        segment.encoders[0].encoder.append(micPart);
        if (sharedPart) segment.encoders[1]?.encoder.append(sharedPart);
        for (let i = 0; i < count; i++) {
          micPeak = Math.max(micPeak, Math.abs(micPart[i]));
          if (sharedPart)
            sharedPeak = Math.max(sharedPeak, Math.abs(sharedPart[i]));
        }
        if (micPeak > 0.001) heardMic = true;
        if (sharedPeak > 0.001) heardShared = true;
        const muted = (stream: MediaStream) => {
          const tracks = stream.getAudioTracks();
          return tracks.length > 0 && tracks.every((track) => track.muted);
        };
        micMutedFrames = muted(microphone) ? micMutedFrames + count : 0;
        sharedMutedFrames =
          shared && muted(shared) ? sharedMutedFrames + count : 0;
        frames += count;
        offset += count;
        if (frames - segment.start === SEGMENT_FRAMES) finishSegment();
      }
      const seconds = Math.floor(frames / OPUS_SAMPLE_RATE);
      if (seconds !== lastTick) {
        lastTick = seconds;
        options.onTick(seconds);
      }
      if (frames >= MAX_FRAMES) autoStop("limit");
    } catch (error) {
      encodingFailure ??= error;
      autoStop("encoding");
    }
  };

  try {
    session.assertLive(options.source);
    const input = await captureInput(context, shared ? 2 : 1, receive, () => {
      if (started) autoStop("interrupted");
      else session.release(new CaptureError("unavailable"));
    });
    if (session.closed) {
      input.dispose();
      session.assertOpen();
    }
    session.addCleanup(() => input.dispose());
    session.assertLive(options.source);
    const micSource = session.ownNode(
      context.createMediaStreamSource(microphone),
    );
    if (shared) {
      const merger = session.ownNode(context.createChannelMerger(2));
      const sharedSource = session.ownNode(
        context.createMediaStreamSource(shared),
      );
      micSource.connect(merger, 0, 0);
      sharedSource.connect(merger, 0, 1);
      merger.connect(input.node);
    } else micSource.connect(input.node);
    // The capture processor outputs silence and never plays input audio.
    input.node.connect(context.destination);
    session.assertLive(options.source);
    session.onInterrupted = () => autoStop("interrupted");
    lastFramesAt = performance.now();
    started = true;
    const timer = setInterval(() => {
      if (stopping || cancelled || paused || session.closed) return;
      if (performance.now() - lastFramesAt >= 5000) {
        autoStop("interrupted");
        return;
      }
      const meter = (peak: number) =>
        Math.round(Math.min(1, Math.max(0, 1 + Math.log10(peak) / 3)) * 100);
      options.onLevels({
        microphone: meter(micPeak),
        shared: meter(sharedPeak),
        warning:
          micMutedFrames >= 2 * OPUS_SAMPLE_RATE
            ? "microphoneMuted"
            : sharedMutedFrames >= 2 * OPUS_SAMPLE_RATE
              ? "sharedMuted"
              : frames < 15 * OPUS_SAMPLE_RATE
                ? null
                : !heardMic && (!shared || !heardShared)
                  ? "silent"
                  : shared && !heardShared
                    ? "sharedSilent"
                    : shared && !heardMic
                      ? "microphoneSilent"
                      : null,
      });
      micPeak = sharedPeak = 0;
    }, 150);
    session.addCleanup(() => clearInterval(timer));
    return {
      cancel() {
        if (cancelled) return;
        cancelled = true;
        stopping = true;
        session.release();
        closeEncoders();
        current = undefined;
      },
      setPaused(value) {
        if (stopping || cancelled || session.closed || paused === value) return;
        paused = value;
        for (const stream of [microphone, shared])
          for (const track of stream?.getAudioTracks() ?? [])
            track.enabled = !paused;
        lastFramesAt = performance.now();
        micPeak = sharedPeak = 0;
        micMutedFrames = sharedMutedFrames = 0;
      },
      stop: () => stop(),
      elapsedSeconds: () => frames / OPUS_SAMPLE_RATE,
    };
  } catch (error) {
    closeEncoders();
    return session.fail(error);
  }
}

export async function startMeetingCapture(options: MeetingCaptureOptions) {
  const { session, platform } = await openMeeting(options);
  return recordMeeting(session, options, platform);
}

export async function startMeetingCheck(
  options: MeetingCaptureOptions & {
    onCheckEnd: (reason: "timeout" | "interrupted") => void;
  },
): Promise<MeetingCheckHandle> {
  const { session, platform } = await openMeeting(options);
  return startSessionCheck(session, options, (sameSession) =>
    recordMeeting(sameSession, options, platform),
  );
}
