import { afterEach, expect, it, vi } from "vitest";
import { MAX_RECORDING_BYTES } from "./client";
import {
  AUDIO_CHECK_SECONDS,
  captureErrorKey,
  MAX_CAPTURE_SECONDS,
  startAudioCheck,
  startMicCapture,
  type CapturedTake,
} from "./mic-capture";
import { WAV_HEADER_BYTES } from "./wav-encoder";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mediaTrack() {
  return Object.assign(new EventTarget(), {
    enabled: true,
    readyState: "live",
    stop: vi.fn(),
  });
}

function captureHarness(sampleRate = 16_000, surface = "browser") {
  const mic = mediaTrack();
  const sharedTrack = mediaTrack();
  const video = {
    stop: vi.fn(),
    getSettings: vi.fn(() => ({ displaySurface: surface })),
  };
  const microphone = { getAudioTracks: () => [mic] };
  const shared = {
    getAudioTracks: () => [sharedTrack],
    getVideoTracks: () => [video],
  };
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const processor = {
    ...node(),
    onaudioprocess: null as ((event: AudioProcessingEvent) => void) | null,
  };
  const merger = node();
  const source = vi.fn(node);
  const scriptProcessor = vi.fn(() => processor);
  const analysers: Array<ReturnType<typeof analyserNode>> = [];
  function analyserNode() {
    return {
      ...node(),
      fftSize: 2048,
      getFloatTimeDomainData: vi.fn((samples: Float32Array) => samples.fill(0)),
    };
  }
  const createAnalyser = vi.fn(() => {
    const analyser = analyserNode();
    analysers.push(analyser);
    return analyser;
  });
  const close = vi.fn().mockResolvedValue(undefined);
  const created = vi.fn();
  class FakeAudioContext {
    constructor(options?: AudioContextOptions) {
      created(options);
    }
    sampleRate = sampleRate;
    destination = {};
    close = close;
    createMediaStreamSource = source;
    createScriptProcessor = scriptProcessor;
    createAnalyser = createAnalyser;
    createChannelMerger = () => merger;
  }
  const getUserMedia = vi.fn().mockResolvedValue(microphone);
  const getDisplayMedia = vi.fn().mockResolvedValue(shared);
  const options = {
    mediaDevices: { getUserMedia, getDisplayMedia } as unknown as MediaDevices,
    AudioContextCtor: FakeAudioContext as unknown as typeof AudioContext,
  };
  const send = (...channels: Float32Array[]) =>
    processor.onaudioprocess?.({
      inputBuffer: { getChannelData: (index: number) => channels[index] },
    } as AudioProcessingEvent);
  return {
    options,
    mic,
    sharedTrack,
    video,
    microphone,
    shared,
    getUserMedia,
    getDisplayMedia,
    source,
    scriptProcessor,
    createAnalyser,
    analysers,
    created,
    close,
    send,
    merger,
    processor,
  };
}

function readWav(blob: Blob) {
  return new Promise<DataView>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new DataView(reader.result as ArrayBuffer));
    reader.onerror = reject;
    reader.readAsArrayBuffer(blob);
  });
}

it.each([undefined, "microphone"] as const)(
  "requests speech-rate PCM without sharing for source %s",
  async (source) => {
    const h = captureHarness();
    const capture = await startMicCapture({ ...h.options, source });
    expect(h.created).toHaveBeenCalledWith({ sampleRate: 16_000 });
    expect(h.getDisplayMedia).not.toHaveBeenCalled();
    expect(capture.maximumSeconds).toBe(25 * 60);
    expect(
      WAV_HEADER_BYTES + MAX_CAPTURE_SECONDS * 16_000 * 2,
    ).toBeLessThanOrEqual(MAX_RECORDING_BYTES);
    capture.cancel();
    capture.cancel();
    expect(h.close).toHaveBeenCalledOnce();
    expect(h.mic.stop).toHaveBeenCalledOnce();
  },
);

it("limits PCM capture to the WAV upload byte cap at the actual sample rate", async () => {
  const h = captureHarness(48_000);
  const capture = await startMicCapture(h.options);
  expect(capture.maximumSeconds).toBe(
    Math.floor((MAX_RECORDING_BYTES - WAV_HEADER_BYTES) / (48_000 * 2)),
  );
  capture.cancel();
});

it("uses the native rate if the browser cannot open a 16 kHz context", async () => {
  const h = captureHarness(44_100);
  h.created.mockImplementationOnce(() => {
    throw new DOMException("Unsupported rate", "NotSupportedError");
  });
  const capture = await startMicCapture(h.options);
  expect(h.created.mock.calls).toEqual([[{ sampleRate: 16_000 }], [undefined]]);
  expect(capture.maximumSeconds).toBe(566);
  h.send(new Float32Array(44_100));
  const take = await capture.stop();
  expect(take.durationSeconds).toBe(1);
  expect((await readWav(take.blob)).getUint32(24, true)).toBe(44_100);
});

it("releases microphone resources when stopped before the first audio frame", async () => {
  const h = captureHarness();
  const capture = await startMicCapture(h.options);
  const take = await capture.stop();
  expect(take.blob.size).toBe(WAV_HEADER_BYTES);
  expect(take.durationSeconds).toBe(0);
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.close).toHaveBeenCalledOnce();
});

it.each([
  { source: "tab", surface: "browser" },
  { source: "system", surface: "monitor" },
] as const)(
  "stops all tracks when $source graph setup throws",
  async ({ source, surface }) => {
    const h = captureHarness(16_000, surface);
    const failure = new Error("audio graph setup failed");
    h.source.mockImplementationOnce(() => {
      throw failure;
    });
    await expect(startMicCapture({ ...h.options, source })).rejects.toBe(
      failure,
    );
    expect(h.mic.stop).toHaveBeenCalledOnce();
    expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
    expect(h.video.stop).toHaveBeenCalledOnce();
    expect(h.close).toHaveBeenCalledOnce();
  },
);

it.each([
  { source: "tab", surface: "browser" },
  { source: "system", surface: "monitor" },
  { source: "system", surface: "window" },
] as const)(
  "mixes $source ($surface) with the microphone and excludes paused samples",
  async ({ source, surface }) => {
    const h = captureHarness(4, surface);
    const onTick = vi.fn();
    const onLevels = vi.fn();
    vi.useFakeTimers();
    const capture = await startMicCapture({
      ...h.options,
      source,
      onTick,
      onLevels,
    });
    expect(h.getDisplayMedia).toHaveBeenCalledBefore(h.getUserMedia);
    expect(h.video.stop).toHaveBeenCalledBefore(h.getUserMedia);
    expect(h.getDisplayMedia).toHaveBeenCalledWith(
      source === "tab"
        ? expect.objectContaining({
            audio: true,
            video: { displaySurface: "browser" },
            systemAudio: "exclude",
            windowAudio: "exclude",
            monitorTypeSurfaces: "exclude",
            selfBrowserSurface: "exclude",
            surfaceSwitching: "exclude",
          })
        : expect.objectContaining({
            video: { displaySurface: "monitor" },
            audio: { suppressLocalAudioPlayback: false },
            systemAudio: "include",
            windowAudio: "system",
            monitorTypeSurfaces: "include",
            selfBrowserSurface: "exclude",
            surfaceSwitching: "exclude",
          }),
    );
    expect(h.source.mock.results[0].value.connect).toHaveBeenCalledWith(
      h.merger,
      0,
      0,
    );
    expect(h.source.mock.results[1].value.connect).toHaveBeenCalledWith(
      h.merger,
      0,
      1,
    );
    h.send(Float32Array.of(1, 0), Float32Array.of(0, -0.1));
    vi.advanceTimersByTime(150);
    expect(onLevels).toHaveBeenLastCalledWith({
      microphone: 100,
      shared: 67,
      warning: null,
    });
    capture.setPaused(true);
    expect(h.mic.enabled).toBe(false);
    expect(h.sharedTrack.enabled).toBe(false);
    h.send(Float32Array.of(-1, -1), Float32Array.of(-1, -1));
    vi.advanceTimersByTime(30_000);
    expect(onTick).not.toHaveBeenCalled();
    expect(h.close).not.toHaveBeenCalled();
    capture.setPaused(false);
    expect(h.mic.enabled).toBe(true);
    expect(h.sharedTrack.enabled).toBe(true);
    h.send(Float32Array.of(0, 1, 1), Float32Array.of(-1, -1, 1));
    expect(onTick).toHaveBeenCalledWith(1, MAX_CAPTURE_SECONDS);
    const take = await capture.stop();
    expect(take.durationSeconds).toBe(1.25);
    expect(take.blob.size).toBe(WAV_HEADER_BYTES + 10);
    expect(h.mic.stop).toHaveBeenCalledOnce();
    expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
    expect(h.video.stop).toHaveBeenCalledOnce();
    vi.useRealTimers();
    const wav = await readWav(take.blob);
    expect(wav.getUint32(40, true)).toBe(10);
    expect(
      [44, 46, 48, 50, 52].map((offset) => wav.getInt16(offset, true)),
    ).toEqual([16383, -1638, -16384, 0, 32767]);
  },
);

it.each([
  { source: "tab", surface: "window", issue: "wrong surface", key: "tabAudio" },
  {
    source: "system",
    surface: "browser",
    issue: "wrong surface",
    key: "systemAudio",
  },
  {
    source: "system",
    surface: "monitor",
    issue: "missing audio",
    key: "systemAudio",
  },
  {
    source: "system",
    surface: "window",
    issue: "ended audio",
    key: "systemAudio",
  },
  { source: "tab", surface: "browser", issue: "cancelled", key: "tab" },
  { source: "system", surface: "monitor", issue: "cancelled", key: "system" },
] as const)(
  "rejects $source selection with $issue",
  async ({ source, surface, issue, key }) => {
    const h = captureHarness(16_000, surface);
    if (issue === "missing audio") h.shared.getAudioTracks = () => [];
    if (issue === "ended audio") h.sharedTrack.readyState = "ended";
    if (issue === "cancelled")
      h.getDisplayMedia.mockRejectedValueOnce(
        new DOMException("Cancelled", "NotAllowedError"),
      );
    const failure = await startMicCapture({
      ...h.options,
      source,
    }).catch(captureErrorKey);
    expect(failure).toBe(key);
    expect(h.getUserMedia).not.toHaveBeenCalled();
    if (issue !== "cancelled") expect(h.video.stop).toHaveBeenCalledOnce();
    if (issue === "wrong surface" || issue === "ended audio")
      expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
    expect(h.close).toHaveBeenCalledOnce();
  },
);

it.each([
  { source: "tab", key: "tab" },
  { source: "system", key: "system" },
] as const)(
  "reports an unavailable $source picker",
  async ({ source, key }) => {
    const h = captureHarness();
    const mediaDevices = {
      getUserMedia: h.getUserMedia,
    } as unknown as MediaDevices;
    const failure = await startMicCapture({
      ...h.options,
      mediaDevices,
      source,
    }).catch(captureErrorKey);
    expect(failure).toBe(key);
    expect(h.getUserMedia).not.toHaveBeenCalled();
  },
);

it.each([
  { source: "tab", surface: "browser" },
  { source: "system", surface: "monitor" },
] as const)(
  "releases $source immediately on cancellation and stops a late microphone grant",
  async ({ source, surface }) => {
    const h = captureHarness(16_000, surface);
    const signal = new AbortController();
    let grant!: (stream: typeof h.microphone) => void;
    h.getUserMedia.mockReturnValueOnce(
      new Promise((resolve) => {
        grant = resolve;
      }),
    );
    const pending = startMicCapture({
      ...h.options,
      source,
      signal: signal.signal,
    });
    await vi.waitFor(() => expect(h.getUserMedia).toHaveBeenCalledOnce());
    signal.abort();
    expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
    expect(h.close).toHaveBeenCalledOnce();
    grant(h.microphone);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(h.mic.stop).toHaveBeenCalledOnce();
    expect(h.source).not.toHaveBeenCalled();
  },
);

it.each([
  { source: "tab", surface: "browser" },
  { source: "system", surface: "monitor" },
] as const)(
  "stops a late $source picker grant after cancellation",
  async ({ source, surface }) => {
    const h = captureHarness(16_000, surface);
    const signal = new AbortController();
    let grant!: (stream: typeof h.shared) => void;
    h.getDisplayMedia.mockReturnValueOnce(
      new Promise((resolve) => {
        grant = resolve;
      }),
    );
    const pending = startMicCapture({
      ...h.options,
      source,
      signal: signal.signal,
    });
    expect(h.getDisplayMedia).toHaveBeenCalledOnce();
    signal.abort();
    expect(h.close).toHaveBeenCalledOnce();
    grant(h.shared);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(h.video.stop).toHaveBeenCalledOnce();
    expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
    expect(h.getUserMedia).not.toHaveBeenCalled();
  },
);

it.each([
  { source: "tab", surface: "browser" },
  { source: "system", surface: "window" },
] as const)(
  "keeps a partial take on $source loss and cannot finish it twice",
  async ({ source, surface }) => {
    const h = captureHarness(16_000, surface);
    const onAutoStop = vi.fn();
    const capture = await startMicCapture({
      ...h.options,
      source,
      onAutoStop,
    });
    h.send(new Float32Array(8000), new Float32Array(8000));
    capture.setPaused(true);
    h.sharedTrack.dispatchEvent(new Event("ended"));
    h.mic.dispatchEvent(new Event("ended"));
    capture.setPaused(false);
    expect(h.mic.enabled).toBe(false);
    expect(h.sharedTrack.enabled).toBe(false);
    capture.cancel();
    expect(onAutoStop).toHaveBeenCalledOnce();
    expect(onAutoStop).toHaveBeenCalledWith(
      expect.objectContaining({ durationSeconds: 0.5 }),
      "interrupted",
    );
    expect(h.mic.stop).toHaveBeenCalledOnce();
    expect(h.close).toHaveBeenCalledOnce();
    expect(h.processor.onaudioprocess).toBeNull();
  },
);

it.each([
  { source: "tab", surface: "browser" },
  { source: "system", surface: "monitor" },
] as const)(
  "releases $source when microphone access is refused",
  async ({ source, surface }) => {
    const h = captureHarness(16_000, surface);
    h.getUserMedia.mockRejectedValueOnce(
      new DOMException("Denied", "NotAllowedError"),
    );
    const failure = await startMicCapture({
      ...h.options,
      source,
    }).catch(captureErrorKey);
    expect(failure).toBe("denied");
    expect(h.video.stop).toHaveBeenCalledOnce();
    expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
    expect(h.source).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalledOnce();
  },
);

it.each([
  { source: "tab", surface: "browser", key: "tabAudio" },
  { source: "system", surface: "monitor", key: "systemAudio" },
] as const)(
  "identifies $source loss during microphone permission",
  async ({ source, surface, key }) => {
    const h = captureHarness(16_000, surface);
    h.getUserMedia.mockImplementationOnce(async () => {
      h.sharedTrack.readyState = "ended";
      return h.microphone;
    });
    const failure = await startMicCapture({
      ...h.options,
      source,
    }).catch(captureErrorKey);
    expect(failure).toBe(key);
    expect(h.mic.stop).toHaveBeenCalledOnce();
    expect(h.source).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalledOnce();
  },
);

it.each([
  { source: "tab", surface: "browser", key: "tabAudio" },
  { source: "system", surface: "window", key: "systemAudio" },
] as const)(
  "identifies $source loss while the audio input is being set up",
  async ({ source, surface, key }) => {
    const h = captureHarness(16_000, surface);
    h.scriptProcessor.mockImplementationOnce(() => {
      h.sharedTrack.readyState = "ended";
      return h.processor;
    });
    const failure = await startMicCapture({ ...h.options, source }).catch(
      captureErrorKey,
    );
    expect(failure).toBe(key);
    expect(h.mic.stop).toHaveBeenCalledOnce();
    expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
    expect(h.processor.onaudioprocess).toBeNull();
    expect(h.source).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalledOnce();
  },
);

it("preserves audio if a device disappears during teardown", async () => {
  const h = captureHarness();
  const capture = await startMicCapture(h.options);
  h.send(new Float32Array(8000));
  h.processor.disconnect.mockImplementationOnce(() => {
    throw new DOMException("Already disconnected", "InvalidAccessError");
  });
  const take = await capture.stop();
  expect(take.durationSeconds).toBe(0.5);
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.close).toHaveBeenCalledOnce();
});

it.each([
  { source: "tab", surface: "browser" },
  { source: "system", surface: "monitor" },
] as const)(
  "flags silent $source audio independently of the microphone",
  async ({ source, surface }) => {
    vi.useFakeTimers();
    const h = captureHarness(8, surface);
    const onLevels = vi.fn();
    const capture = await startMicCapture({
      ...h.options,
      source,
      onLevels,
    });
    h.send(new Float32Array(8 * 15).fill(0.1), new Float32Array(8 * 15));
    vi.advanceTimersByTime(150);
    expect(onLevels).toHaveBeenLastCalledWith({
      microphone: 67,
      shared: 0,
      warning: "sharedSilent",
    });
    h.send(Float32Array.of(0), Float32Array.of(0.2));
    vi.advanceTimersByTime(150);
    expect(onLevels).toHaveBeenLastCalledWith({
      microphone: 0,
      shared: 77,
      warning: null,
    });
    // A quiet participant is normal once both inputs have been heard.
    h.send(new Float32Array(160).fill(0.1), new Float32Array(160));
    vi.advanceTimersByTime(150);
    expect(onLevels).toHaveBeenLastCalledWith(
      expect.objectContaining({ warning: null }),
    );
    capture.cancel();
  },
);

it("reports sustained silence, clears the warning on sound, then rescues stalled input", async () => {
  vi.useFakeTimers();
  const h = captureHarness(8);
  const onLevels = vi.fn();
  const onAutoStop = vi.fn();
  await startMicCapture({ ...h.options, onLevels, onAutoStop });
  h.send(new Float32Array(64));
  vi.advanceTimersByTime(150);
  expect(onLevels).toHaveBeenLastCalledWith({
    microphone: 0,
    shared: 0,
    warning: "silent",
  });
  h.send(Float32Array.of(0.2));
  vi.advanceTimersByTime(150);
  expect(onLevels).toHaveBeenLastCalledWith(
    expect.objectContaining({ warning: null }),
  );
  vi.advanceTimersByTime(5_100);
  expect(onAutoStop).toHaveBeenCalledWith(
    expect.objectContaining({ durationSeconds: 65 / 8 }),
    "interrupted",
  );
  expect(h.close).toHaveBeenCalledOnce();
});

it("clips the last block exactly at the sample limit, regardless of timer throttling", async () => {
  const h = captureHarness(8);
  const onAutoStop = vi.fn<(take: CapturedTake, reason: string) => void>();
  await startMicCapture({ ...h.options, onAutoStop, maxSeconds: 2 });
  h.send(new Float32Array(12));
  h.send(new Float32Array(12));
  expect(onAutoStop).toHaveBeenCalledOnce();
  const [take, reason] = onAutoStop.mock.calls[0];
  expect(reason).toBe("limit");
  expect(take.blob.size).toBe(WAV_HEADER_BYTES + 32);
  expect(take.durationSeconds).toBe(2);
  expect(h.close).toHaveBeenCalledOnce();
});

it.each([
  { source: "tab", surface: "browser" },
  { source: "system", surface: "monitor" },
] as const)(
  "warns about a silent microphone in $source recordings until it has been heard",
  async ({ source, surface }) => {
    vi.useFakeTimers();
    const h = captureHarness(8, surface);
    const onLevels = vi.fn();
    const capture = await startMicCapture({ ...h.options, source, onLevels });
    h.send(new Float32Array(120), new Float32Array(120).fill(0.2));
    vi.advanceTimersByTime(150);
    expect(onLevels).toHaveBeenLastCalledWith({
      microphone: 0,
      shared: 77,
      warning: "microphoneSilent",
    });
    h.send(Float32Array.of(0.1), Float32Array.of(0.2));
    vi.advanceTimersByTime(150);
    h.send(new Float32Array(160), new Float32Array(160).fill(0.2));
    vi.advanceTimersByTime(150);
    expect(onLevels).toHaveBeenLastCalledWith({
      microphone: 0,
      shared: 77,
      warning: null,
    });
    h.send(new Float32Array(64), new Float32Array(64));
    vi.advanceTimersByTime(150);
    expect(onLevels).toHaveBeenLastCalledWith(
      expect.objectContaining({ warning: "silent" }),
    );
    capture.cancel();
  },
);

it.each([
  { source: "microphone", surface: "browser", inputs: 1 },
  { source: "tab", surface: "browser", inputs: 2 },
  { source: "system", surface: "monitor", inputs: 2 },
] as const)(
  "checks $source inputs without recording and promotes the same permissions",
  async ({ source, surface, inputs }) => {
    vi.useFakeTimers();
    const h = captureHarness(8, surface);
    const onLevels = vi.fn();
    const onTick = vi.fn();
    const onAutoStop = vi.fn();
    const onCheckEnd = vi.fn();
    const check = await startAudioCheck({
      ...h.options,
      source,
      maxSeconds: 2,
      onLevels,
      onTick,
      onAutoStop,
      onCheckEnd,
    });
    expect(h.createAnalyser).toHaveBeenCalledTimes(inputs);
    expect(h.scriptProcessor).not.toHaveBeenCalled();
    expect(
      h.analysers.every((analyser) => !analyser.connect.mock.calls.length),
    ).toBe(true);
    h.analysers[0].getFloatTimeDomainData.mockImplementation((samples) =>
      samples.fill(0.1),
    );
    if (inputs === 2)
      h.analysers[1].getFloatTimeDomainData.mockImplementation((samples) =>
        samples.fill(0.2),
      );
    vi.advanceTimersByTime(1000);
    expect(onLevels).toHaveBeenLastCalledWith({
      microphone: 67,
      shared: inputs === 2 ? 77 : 0,
      warning: null,
    });
    expect(onTick).not.toHaveBeenCalled();
    expect(onAutoStop).not.toHaveBeenCalled();
    const recording = check.startRecording();
    await expect(check.startRecording()).rejects.toMatchObject({
      name: "InvalidStateError",
    });
    const capture = await recording;
    check.cancel();
    expect(h.close).not.toHaveBeenCalled();
    expect(
      h.analysers.every(
        (analyser) => analyser.disconnect.mock.calls.length === 1,
      ),
    ).toBe(true);
    expect(h.scriptProcessor).toHaveBeenCalledOnce();
    expect(h.getUserMedia).toHaveBeenCalledOnce();
    expect(h.getDisplayMedia).toHaveBeenCalledTimes(inputs === 2 ? 1 : 0);
    expect(h.created).toHaveBeenCalledOnce();
    h.send(new Float32Array(8).fill(0.5), new Float32Array(8).fill(0.5));
    expect(onTick).toHaveBeenCalledWith(1, 2);
    const take = await capture.stop();
    expect(take.durationSeconds).toBe(1);
    expect(take.blob.size).toBe(WAV_HEADER_BYTES + 16);
    expect(h.mic.stop).toHaveBeenCalledOnce();
    expect(h.close).toHaveBeenCalledOnce();
    expect(onCheckEnd).not.toHaveBeenCalled();
    await expect(check.startRecording()).rejects.toMatchObject({
      name: "InvalidStateError",
    });
  },
);

it("ends the audio check at its timeout and makes the handle stale", async () => {
  vi.useFakeTimers();
  const h = captureHarness(16_000, "monitor");
  const onLevels = vi.fn();
  const onCheckEnd = vi.fn();
  const check = await startAudioCheck({
    ...h.options,
    source: "system",
    onLevels,
    onCheckEnd,
  });
  vi.advanceTimersByTime(AUDIO_CHECK_SECONDS * 1000 - 1);
  expect(onCheckEnd).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(onCheckEnd).toHaveBeenCalledExactlyOnceWith("timeout");
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
  expect(h.close).toHaveBeenCalledOnce();
  const calls = onLevels.mock.calls.length;
  vi.advanceTimersByTime(1000);
  check.cancel();
  expect(onLevels).toHaveBeenCalledTimes(calls);
  expect(h.scriptProcessor).not.toHaveBeenCalled();
  await expect(check.startRecording()).rejects.toMatchObject({
    name: "InvalidStateError",
  });
});

it("ends the check once on source loss and rejects a stale start", async () => {
  vi.useFakeTimers();
  const h = captureHarness(16_000, "monitor");
  const onCheckEnd = vi.fn();
  const onLevels = vi.fn();
  const check = await startAudioCheck({
    ...h.options,
    source: "system",
    onCheckEnd,
    onLevels,
  });
  h.sharedTrack.dispatchEvent(new Event("ended"));
  h.mic.dispatchEvent(new Event("ended"));
  vi.advanceTimersByTime(AUDIO_CHECK_SECONDS * 1000);
  expect(onCheckEnd).toHaveBeenCalledExactlyOnceWith("interrupted");
  expect(onLevels).not.toHaveBeenCalled();
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
  await expect(check.startRecording()).rejects.toMatchObject({
    name: "InvalidStateError",
  });
});

it("cancels a check without further callbacks", async () => {
  vi.useFakeTimers();
  const h = captureHarness(16_000, "monitor");
  const controller = new AbortController();
  const onCheckEnd = vi.fn();
  const onLevels = vi.fn();
  const check = await startAudioCheck({
    ...h.options,
    source: "system",
    signal: controller.signal,
    onCheckEnd,
    onLevels,
  });
  controller.abort();
  check.cancel();
  vi.advanceTimersByTime(AUDIO_CHECK_SECONDS * 1000);
  expect(onCheckEnd).not.toHaveBeenCalled();
  expect(onLevels).not.toHaveBeenCalled();
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
  expect(h.close).toHaveBeenCalledOnce();
  await expect(check.startRecording()).rejects.toMatchObject({
    name: "InvalidStateError",
  });
});

it("releases the check if starting the recording graph fails", async () => {
  const h = captureHarness(16_000, "monitor");
  const check = await startAudioCheck({
    ...h.options,
    source: "system",
    onCheckEnd: vi.fn(),
  });
  const failure = new Error("recording graph failed");
  h.scriptProcessor.mockImplementationOnce(() => {
    throw failure;
  });
  await expect(check.startRecording()).rejects.toBe(failure);
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
  expect(h.close).toHaveBeenCalledOnce();
  await expect(check.startRecording()).rejects.toMatchObject({
    name: "InvalidStateError",
  });
});

it("cancels a pending recording handoff and disposes its late processor", async () => {
  const h = captureHarness(16_000, "monitor");
  const check = await startAudioCheck({
    ...h.options,
    source: "system",
    onCheckEnd: vi.fn(),
  });
  const pending = check.startRecording();
  check.cancel();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(h.processor.onaudioprocess).toBeNull();
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
  expect(h.close).toHaveBeenCalledOnce();
});

it("releases a late microphone grant when the shared source ends during check setup", async () => {
  const h = captureHarness(16_000, "monitor");
  let grant!: (stream: typeof h.microphone) => void;
  h.getUserMedia.mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    }),
  );
  const pending = startAudioCheck({
    ...h.options,
    source: "system",
    onCheckEnd: vi.fn(),
  });
  await vi.waitFor(() => expect(h.getUserMedia).toHaveBeenCalledOnce());
  h.sharedTrack.dispatchEvent(new Event("ended"));
  expect(h.close).toHaveBeenCalledOnce();
  grant(h.microphone);
  const failure = await pending.catch(captureErrorKey);
  expect(failure).toBe("systemAudio");
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.createAnalyser).not.toHaveBeenCalled();
});

it("rejects a recording handoff if its shared input ends during setup", async () => {
  const h = captureHarness(16_000, "monitor");
  const onCheckEnd = vi.fn();
  const check = await startAudioCheck({
    ...h.options,
    source: "system",
    onCheckEnd,
  });
  const pending = check.startRecording();
  h.sharedTrack.dispatchEvent(new Event("ended"));
  const failure = await pending.catch(captureErrorKey);
  expect(failure).toBe("systemAudio");
  expect(onCheckEnd).not.toHaveBeenCalled();
  expect(h.processor.onaudioprocess).toBeNull();
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
  expect(h.close).toHaveBeenCalledOnce();
});

it("releases inputs if the check graph cannot be created", async () => {
  const h = captureHarness(16_000, "monitor");
  const failure = new Error("analyser unavailable");
  h.createAnalyser.mockImplementationOnce(() => {
    throw failure;
  });
  await expect(
    startAudioCheck({ ...h.options, source: "system", onCheckEnd: vi.fn() }),
  ).rejects.toBe(failure);
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.sharedTrack.stop).toHaveBeenCalledOnce();
  expect(h.source.mock.results[0].value.disconnect).toHaveBeenCalledOnce();
  expect(h.close).toHaveBeenCalledOnce();
});
