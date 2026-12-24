import { captureInput } from "./capture-input";
import { MAX_RECORDING_BYTES } from "./client";
import { WAV_HEADER_BYTES, WavEncoder } from "./wav-encoder";

export const MAX_CAPTURE_SECONDS = 25 * 60;
const VOICE_SAMPLE_RATE = 16_000;

export type CapturedTake = {
  blob: Blob;
  durationSeconds: number;
};

export type CaptureSource = "microphone" | "tab" | "system";

export type InputLevels = {
  microphone: number;
  shared: number;
  warning: "silent" | "sharedSilent" | null;
};

export type MicCaptureHandle = {
  stop: () => Promise<CapturedTake>;
  cancel: () => void;
  setPaused: (paused: boolean) => void;
  maximumSeconds: number;
};

type CaptureOptions = {
  mediaDevices?: MediaDevices;
  AudioContextCtor?: typeof AudioContext;
  maxSeconds?: number;
  source?: CaptureSource;
  signal?: AbortSignal;
  onTick?: (elapsedSeconds: number, maximumSeconds: number) => void;
  onLevels?: (levels: InputLevels) => void;
  onAutoStop?: (take: CapturedTake, reason: "limit" | "interrupted") => void;
};

type CaptureFailure =
  | "denied"
  | "unavailable"
  | "unsupported"
  | "tab"
  | "tabAudio"
  | "system"
  | "systemAudio";

class CaptureError extends Error {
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

/** One local mono mix, with microphone-only capture as the default. */
export async function startMicCapture({
  maxSeconds = MAX_CAPTURE_SECONDS,
  source = "microphone",
  onTick,
  onLevels,
  onAutoStop,
  signal,
  mediaDevices = navigator.mediaDevices,
  AudioContextCtor = globalThis.AudioContext,
}: CaptureOptions = {}): Promise<MicCaptureHandle> {
  signal?.throwIfAborted();
  if (!mediaDevices?.getUserMedia || !AudioContextCtor)
    throw new CaptureError("unsupported");
  if (source !== "microphone" && !mediaDevices.getDisplayMedia)
    throw new CaptureError(source);

  const context = voiceContext(AudioContextCtor);
  const tracks: MediaStreamTrack[] = [];
  const nodes: AudioNode[] = [];
  let input: Awaited<ReturnType<typeof captureInput>> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  let paused = false;
  const release = () => {
    if (stopped) return;
    stopped = true;
    signal?.removeEventListener("abort", release);
    clearInterval(timer);
    for (const track of tracks) {
      track.removeEventListener("ended", interrupted);
      track.stop();
    }
    try {
      input?.dispose();
      for (const node of nodes) node.disconnect();
    } catch {
      // A partially disconnected graph must not prevent recovery of the take.
    }
    void context.close().catch(() => {});
  };
  // A permission prompt can resolve after the component or workspace is gone.
  const accept = (stream: MediaStream) => {
    if (stopped) {
      for (const track of stream.getAudioTracks()) track.stop();
      throw new DOMException("Capture cancelled", "AbortError");
    }
    tracks.push(...stream.getAudioTracks());
    return stream;
  };
  let encoder: WavEncoder;
  const finish = (): CapturedTake => {
    release();
    return {
      blob: new Blob(encoder.parts(), { type: "audio/wav" }),
      durationSeconds: encoder.frames / context.sampleRate,
    };
  };
  function interrupted() {
    if (stopped) return;
    const take = finish();
    onAutoStop?.(take, "interrupted");
  }

  signal?.addEventListener("abort", release, { once: true });
  try {
    const sharedStream =
      source === "microphone"
        ? null
        : accept(await sharedAudio(mediaDevices, source));
    const microphone = accept(
      await mediaDevices
        .getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        })
        .catch((error: unknown) => {
          throw new CaptureError(
            error instanceof DOMException && error.name === "NotAllowedError"
              ? "denied"
              : "unavailable",
          );
        }),
    );
    if (context.state === "suspended") await context.resume();
    signal?.throwIfAborted();
    const sampleRate = context.sampleRate;
    encoder = new WavEncoder(sampleRate);
    const maximumSeconds = Math.min(
      maxSeconds,
      Math.floor((MAX_RECORDING_BYTES - WAV_HEADER_BYTES) / (sampleRate * 2)),
    );
    const maxFrames = Math.floor(maximumSeconds * sampleRate);
    let lastFramesAt = performance.now();
    let lastSoundFrame = 0;
    let heardShared = false;
    let elapsed = 0;
    let micPeak = 0;
    let sharedPeak = 0;
    const receive = (mic: Float32Array, shared?: Float32Array) => {
      if (stopped || paused) return;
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
      if (sharedPeak > 0.001) heardShared = true;
      if (Math.max(micPeak, sharedPeak) > 0.001)
        lastSoundFrame = encoder.frames;
      const seconds = Math.floor(encoder.frames / sampleRate);
      if (seconds !== elapsed) {
        elapsed = seconds;
        onTick?.(elapsed, maximumSeconds);
      }
      if (encoder.frames >= maxFrames) {
        const take = finish();
        onAutoStop?.(take, "limit");
      }
    };
    input = await captureInput(
      context,
      sharedStream ? 2 : 1,
      receive,
      interrupted,
    );
    if (stopped) {
      input.dispose();
      throw new DOMException("Capture cancelled", "AbortError");
    }
    // Either source can disappear while the other prompt or worklet is open.
    if (sharedStream && !hasAudio(sharedStream))
      throw new CaptureError(source === "system" ? "systemAudio" : "tabAudio");
    if (!hasAudio(microphone)) throw new CaptureError("unavailable");
    for (const track of tracks) track.addEventListener("ended", interrupted);
    const micSource = context.createMediaStreamSource(microphone);
    nodes.push(micSource);
    if (sharedStream) {
      // Downmix each input to its own mono channel for independent metering.
      const merger = context.createChannelMerger(2);
      nodes.push(merger);
      const sharedSource = context.createMediaStreamSource(sharedStream);
      nodes.push(sharedSource);
      micSource.connect(merger, 0, 0);
      sharedSource.connect(merger, 0, 1);
      merger.connect(input.node);
    } else micSource.connect(input.node);
    input.node.connect(context.destination);
    lastFramesAt = performance.now();
    timer = setInterval(() => {
      if (stopped || paused) return;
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
            : sharedStream && !heardShared && encoder.frames >= 15 * sampleRate
              ? "sharedSilent"
              : null,
      });
      micPeak = sharedPeak = 0;
    }, 150);
    return {
      stop: async () =>
        stopped ? { blob: new Blob(), durationSeconds: 0 } : finish(),
      cancel: release,
      setPaused(value) {
        if (stopped || paused === value) return;
        paused = value;
        for (const track of tracks) track.enabled = !paused;
        lastFramesAt = performance.now();
        lastSoundFrame = encoder.frames;
        micPeak = sharedPeak = 0;
      },
      maximumSeconds,
    };
  } catch (error) {
    release();
    throw error;
  }
}
