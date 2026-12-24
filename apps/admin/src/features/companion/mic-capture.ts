import { captureInput } from "./capture-input";
import { MAX_RECORDING_BYTES } from "./client";
import { WAV_HEADER_BYTES, WavEncoder } from "./wav-encoder";

export const MAX_CAPTURE_SECONDS = 25 * 60;
export const AUDIO_CHECK_SECONDS = 60;
const VOICE_SAMPLE_RATE = 16_000;

export type CapturedTake = {
  blob: Blob;
  durationSeconds: number;
};

export type CaptureSource = "microphone" | "tab" | "system";

export type InputLevels = {
  microphone: number;
  shared: number;
  warning:
    | "silent"
    | "sharedSilent"
    | "microphoneSilent"
    | "microphoneMuted"
    | "sharedMuted"
    | null;
};

export type MicCaptureHandle = {
  stop: () => Promise<CapturedTake>;
  cancel: () => void;
  setPaused: (paused: boolean) => void;
  maximumSeconds: number;
};

export type AudioCheckHandle = {
  cancel: () => void;
  startRecording: () => Promise<MicCaptureHandle>;
};

export type CaptureOptions = {
  mediaDevices?: MediaDevices;
  AudioContextCtor?: typeof AudioContext;
  maxSeconds?: number;
  microphoneId?: string;
  source?: CaptureSource;
  signal?: AbortSignal;
  onTick?: (elapsedSeconds: number, maximumSeconds: number) => void;
  onLevels?: (levels: InputLevels) => void;
  onAutoStop?: (take: CapturedTake, reason: "limit" | "interrupted") => void;
};

type AudioOpenOptions = Pick<
  CaptureOptions,
  "source" | "microphoneId" | "signal" | "mediaDevices" | "AudioContextCtor"
>;

type CaptureFailure =
  | "denied"
  | "unavailable"
  | "unsupported"
  | "tab"
  | "tabAudio"
  | "system"
  | "systemAudio";

export class CaptureError extends Error {
  constructor(readonly key: CaptureFailure) {
    super(key);
  }
}

export function captureErrorKey(error: unknown): CaptureFailure {
  return error instanceof CaptureError ? error.key : "unsupported";
}

async function sharedAudio(devices: MediaDevices, source: "tab" | "system") {
  const system = source === "system";
  // Keep the call audible to the user. Chrome supports this display constraint
  // even though it is not in our version of lib.dom.
  const playback: MediaTrackConstraints & {
    suppressLocalAudioPlayback: boolean;
  } = {
    suppressLocalAudioPlayback: false,
  };
  const options = {
    video: { displaySurface: system ? "monitor" : "browser" },
    audio: system ? playback : true,
    systemAudio: system ? "include" : "exclude",
    windowAudio: system ? "system" : "exclude",
    monitorTypeSurfaces: system ? "include" : "exclude",
    selfBrowserSurface: "exclude",
    surfaceSwitching: "exclude",
  };
  let stream: MediaStream;
  try {
    // The picker needs the user activation from the original click.
    stream = await devices.getDisplayMedia(options);
  } catch {
    throw new CaptureError(source);
  }
  const videos = stream.getVideoTracks();
  try {
    // A browser may ignore the hints or return video without shared audio.
    const surface = videos[0]?.getSettings().displaySurface;
    const matches = system
      ? surface === "monitor" || surface === "window"
      : surface === "browser";
    if (matches && hasAudio(stream)) return stream;
  } catch {
    // Treat an unreadable surface as an unverified selection.
  } finally {
    // Display capture requires a video track. Never connect or store its frames.
    for (const track of videos) track.stop();
  }
  for (const track of stream.getAudioTracks()) track.stop();
  throw new CaptureError(system ? "systemAudio" : "tabAudio");
}

function hasAudio(stream: MediaStream) {
  return stream.getAudioTracks().some((track) => track.readyState === "live");
}

function voiceContext(Ctor: typeof AudioContext) {
  try {
    return new Ctor({ sampleRate: VOICE_SAMPLE_RATE });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotSupportedError"))
      throw error;
    return new Ctor();
  }
}

// Scale peaks from -60 dB to full scale so speech is visible at low levels.
function meter(peak: number) {
  return Math.round(Math.min(1, Math.max(0, 1 + Math.log10(peak) / 3)) * 100);
}

function cancelled() {
  return new DOMException("Capture cancelled", "AbortError");
}

/** Owns the permissions and context across the check and recording graphs. */
export class AudioSession {
  microphone!: MediaStream;
  shared: MediaStream | null = null;
  onInterrupted?: () => void;
  closed = false;
  private failure: unknown;
  private tracks = new Map<MediaStreamTrack, () => void>();
  private nodes = new Set<AudioNode>();
  private cleanups = new Set<() => void>();
  private abort = () => this.release(cancelled());

  constructor(
    readonly context: AudioContext,
    private signal?: AbortSignal,
  ) {
    signal?.addEventListener("abort", this.abort, { once: true });
  }

  assertOpen() {
    if (this.closed) throw this.failure ?? cancelled();
  }

  // An ended track or cancellation may have closed the session while waiting
  // for permission or a worklet. Keep that original failure for the caller.
  fail(error: unknown): never {
    this.release(error);
    throw this.failure ?? cancelled();
  }

  assertLive(source: CaptureSource) {
    this.assertOpen();
    if (this.shared && !hasAudio(this.shared))
      throw new CaptureError(source === "system" ? "systemAudio" : "tabAudio");
    if (!hasAudio(this.microphone)) throw new CaptureError("unavailable");
  }

  accept(stream: MediaStream, failure: CaptureFailure) {
    if (this.closed) {
      for (const track of stream.getAudioTracks()) track.stop();
      this.assertOpen();
    }
    for (const track of stream.getAudioTracks()) {
      const ended = () => {
        if (this.closed) return;
        if (this.onInterrupted) this.onInterrupted();
        else this.release(new CaptureError(failure));
      };
      this.tracks.set(track, ended);
      track.addEventListener("ended", ended);
    }
    return stream;
  }

  ownNode<T extends AudioNode>(node: T): T {
    this.nodes.add(node);
    return node;
  }

  dropNodes(nodes: AudioNode[]) {
    for (const node of nodes) {
      if (!this.nodes.delete(node)) continue;
      try {
        node.disconnect();
      } catch {
        // A device or graph may already have disconnected.
      }
    }
  }

  addCleanup(cleanup: () => void) {
    this.cleanups.add(cleanup);
  }

  removeCleanup(cleanup: () => void) {
    this.cleanups.delete(cleanup);
  }

  release(failure: unknown = cancelled()) {
    if (this.closed) return;
    this.closed = true;
    this.failure = failure;
    this.onInterrupted = undefined;
    this.signal?.removeEventListener("abort", this.abort);
    for (const [track, ended] of this.tracks) {
      track.removeEventListener("ended", ended);
      track.stop();
    }
    this.tracks.clear();
    for (const cleanup of this.cleanups) {
      try {
        cleanup();
      } catch {
        // Continue releasing the other resources.
      }
    }
    this.cleanups.clear();
    this.dropNodes([...this.nodes]);
    void this.context.close().catch(() => {});
  }
}

export async function openAudio(
  {
    source = "microphone",
    microphoneId,
    signal,
    mediaDevices = navigator.mediaDevices,
    AudioContextCtor = globalThis.AudioContext,
  }: AudioOpenOptions,
  requiredSampleRate?: number,
) {
  signal?.throwIfAborted();
  if (!mediaDevices?.getUserMedia || !AudioContextCtor)
    throw new CaptureError("unsupported");
  if (source !== "microphone" && !mediaDevices.getDisplayMedia)
    throw new CaptureError(source);

  let context: AudioContext;
  if (requiredSampleRate) {
    try {
      context = new AudioContextCtor({ sampleRate: requiredSampleRate });
    } catch {
      throw new CaptureError("unsupported");
    }
    if (context.sampleRate !== requiredSampleRate) {
      void context.close().catch(() => {});
      throw new CaptureError("unsupported");
    }
  } else context = voiceContext(AudioContextCtor);
  const session = new AudioSession(context, signal);
  try {
    if (source !== "microphone") {
      session.shared = session.accept(
        await sharedAudio(mediaDevices, source),
        source === "system" ? "systemAudio" : "tabAudio",
      );
    }
    session.microphone = session.accept(
      await mediaDevices
        .getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            ...(microphoneId ? { deviceId: { exact: microphoneId } } : {}),
          },
        })
        .catch((error: unknown) => {
          throw new CaptureError(
            error instanceof DOMException && error.name === "NotAllowedError"
              ? "denied"
              : "unavailable",
          );
        }),
      "unavailable",
    );
    if (session.context.state === "suspended") await session.context.resume();
    session.assertLive(source);
    return session;
  } catch (error) {
    return session.fail(error);
  }
}

async function record(session: AudioSession, options: CaptureOptions) {
  const {
    source = "microphone",
    maxSeconds = MAX_CAPTURE_SECONDS,
    onTick,
    onLevels,
    onAutoStop,
  } = options;
  const { context, microphone, shared } = session;
  try {
    session.assertLive(source);
    const sampleRate = context.sampleRate;
    const encoder = new WavEncoder(sampleRate);
    const maximumSeconds = Math.min(
      maxSeconds,
      Math.floor((MAX_RECORDING_BYTES - WAV_HEADER_BYTES) / (sampleRate * 2)),
    );
    const maxFrames = Math.floor(maximumSeconds * sampleRate);
    let paused = false;
    let recording = false;
    let lastFramesAt = performance.now();
    let lastSoundFrame = 0;
    let heardShared = false;
    let heardMic = false;
    let elapsed = 0;
    let micPeak = 0;
    let sharedPeak = 0;
    const finish = (): CapturedTake => {
      session.release();
      return {
        blob: new Blob(encoder.parts(), { type: "audio/wav" }),
        durationSeconds: encoder.frames / sampleRate,
      };
    };
    const interrupted = () => {
      if (session.closed) return;
      if (!recording) {
        session.release(new CaptureError("unavailable"));
        return;
      }
      const take = finish();
      onAutoStop?.(take, "interrupted");
    };
    const receive = (mic: Float32Array, shared?: Float32Array) => {
      if (session.closed || paused || !recording) return;
      lastFramesAt = performance.now();
      const length = Math.min(mic.length, maxFrames - encoder.frames);
      const mix = shared ? new Float32Array(length) : mic.subarray(0, length);
      for (let i = 0; i < length; i++) {
        micPeak = Math.max(micPeak, Math.abs(mic[i]));
        if (shared) {
          sharedPeak = Math.max(sharedPeak, Math.abs(shared[i]));
          mix[i] = (mic[i] + shared[i]) / 2;
        }
      }
      encoder.append(mix);
      if (micPeak > 0.001) heardMic = true;
      if (sharedPeak > 0.001) heardShared = true;
      if (Math.max(micPeak, sharedPeak) > 0.001)
        lastSoundFrame = encoder.frames;
      const seconds = Math.floor(encoder.frames / sampleRate);
      if (seconds !== elapsed) {
        elapsed = seconds;
        onTick?.(elapsed, maximumSeconds);
      }
      if (!session.closed && encoder.frames >= maxFrames) {
        const take = finish();
        onAutoStop?.(take, "limit");
      }
    };
    const input = await captureInput(
      context,
      shared ? 2 : 1,
      receive,
      interrupted,
    );
    if (session.closed) {
      input.dispose();
      session.assertOpen();
    }
    session.addCleanup(() => input.dispose());
    session.assertLive(source);
    const micSource = session.ownNode(
      context.createMediaStreamSource(microphone),
    );
    if (shared) {
      // Each input occupies its own channel for independent metering.
      const merger = session.ownNode(context.createChannelMerger(2));
      const sharedSource = session.ownNode(
        context.createMediaStreamSource(shared),
      );
      micSource.connect(merger, 0, 0);
      sharedSource.connect(merger, 0, 1);
      merger.connect(input.node);
    } else micSource.connect(input.node);
    input.node.connect(context.destination);
    session.assertLive(source);
    session.onInterrupted = interrupted;
    lastFramesAt = performance.now();
    recording = true;
    const timer = setInterval(() => {
      if (session.closed || paused) return;
      if (performance.now() - lastFramesAt >= 5000) {
        interrupted();
        return;
      }
      onLevels?.({
        microphone: meter(micPeak),
        shared: meter(sharedPeak),
        warning:
          encoder.frames - lastSoundFrame >= 8 * sampleRate
            ? "silent"
            : shared && encoder.frames >= 15 * sampleRate && !heardShared
              ? "sharedSilent"
              : shared &&
                  encoder.frames >= 15 * sampleRate &&
                  heardShared &&
                  !heardMic
                ? "microphoneSilent"
                : null,
      });
      micPeak = sharedPeak = 0;
    }, 150);
    session.addCleanup(() => clearInterval(timer));
    return {
      stop: async () =>
        session.closed ? { blob: new Blob(), durationSeconds: 0 } : finish(),
      cancel: () => session.release(),
      setPaused(value: boolean) {
        if (session.closed || paused === value) return;
        paused = value;
        for (const stream of [microphone, shared])
          for (const track of stream?.getAudioTracks() ?? [])
            track.enabled = !paused;
        lastFramesAt = performance.now();
        lastSoundFrame = encoder.frames;
        micPeak = sharedPeak = 0;
      },
      maximumSeconds,
    } satisfies MicCaptureHandle;
  } catch (error) {
    return session.fail(error);
  }
}

/** Start recording immediately after permissions have been granted. */
export async function startMicCapture(
  options: CaptureOptions = {},
): Promise<MicCaptureHandle> {
  return record(await openAudio(options), options);
}

function analyserFor(
  session: AudioSession,
  stream: MediaStream,
  nodes: AudioNode[],
) {
  const source = session.ownNode(
    session.context.createMediaStreamSource(stream),
  );
  nodes.push(source);
  const analyser = session.ownNode(session.context.createAnalyser());
  nodes.push(analyser);
  // Keep enough recent samples to cover the polling interval at native rates.
  analyser.fftSize = session.context.sampleRate >= 48_000 ? 4096 : 2048;
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return () => {
    analyser.getFloatTimeDomainData(samples);
    let peak = 0;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    return meter(peak);
  };
}

/**
 * Check the authorized inputs without recording. Starting transfers the same
 * permissions and context to a new recording graph.
 */
export async function startAudioCheck(
  options: CaptureOptions & {
    onCheckEnd: (reason: "timeout" | "interrupted") => void;
  },
): Promise<AudioCheckHandle> {
  return startSessionCheck(await openAudio(options), options, (session) =>
    record(session, options),
  );
}

/** Run a check and transfer its session to the requested recorder. */
export async function startSessionCheck<T>(
  session: AudioSession,
  options: Pick<CaptureOptions, "source" | "onLevels"> & {
    onCheckEnd: (reason: "timeout" | "interrupted") => void;
  },
  promote: (session: AudioSession) => Promise<T>,
): Promise<{ cancel: () => void; startRecording: () => Promise<T> }> {
  let state: "checking" | "promoting" | "recording" | "closed" = "checking";
  const nodes: AudioNode[] = [];
  try {
    session.assertLive(options.source ?? "microphone");
    const micLevel = analyserFor(session, session.microphone, nodes);
    const sharedLevel = session.shared
      ? analyserFor(session, session.shared, nodes)
      : undefined;
    const end = (reason: "timeout" | "interrupted") => {
      if (state !== "checking" || session.closed) return;
      state = "closed";
      session.release();
      options.onCheckEnd(reason);
    };
    const poll = setInterval(() => {
      if (state !== "checking" || session.closed) return;
      options.onLevels?.({
        microphone: micLevel(),
        shared: sharedLevel?.() ?? 0,
        warning: null,
      });
    }, 50);
    const timeout = setTimeout(
      () => end("timeout"),
      AUDIO_CHECK_SECONDS * 1000,
    );
    const clearCheck = () => {
      clearInterval(poll);
      clearTimeout(timeout);
      session.dropNodes(nodes);
    };
    session.addCleanup(clearCheck);
    session.onInterrupted = () => end("interrupted");
    session.assertLive(options.source ?? "microphone");
    return {
      cancel() {
        if (state === "recording" || state === "closed") return;
        state = "closed";
        session.release();
      },
      async startRecording() {
        if (state !== "checking" || session.closed)
          throw new DOMException("Audio check has ended", "InvalidStateError");
        state = "promoting";
        session.onInterrupted = undefined;
        clearCheck();
        session.removeCleanup(clearCheck);
        try {
          const handle = await promote(session);
          session.assertOpen();
          state = "recording";
          return handle;
        } catch (error) {
          state = "closed";
          return session.fail(error);
        }
      },
    };
  } catch (error) {
    return session.fail(error);
  }
}
