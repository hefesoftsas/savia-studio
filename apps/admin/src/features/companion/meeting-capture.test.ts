import { afterEach, expect, it, vi } from "vitest";
import { captureErrorKey } from "./mic-capture";
import {
  MEETING_SECONDS,
  MEETING_SEGMENT_SECONDS,
  meetingSupported,
  startMeetingCapture,
  startMeetingCheck,
  type MeetingCaptureOptions,
  type MeetingSegment,
} from "./meeting-capture";
import { OPUS_SAMPLE_RATE } from "./meeting-opus";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function harness(surface = "monitor", contextRate = OPUS_SAMPLE_RATE) {
  const track = () =>
    Object.assign(new EventTarget(), {
      enabled: true,
      muted: false,
      readyState: "live",
      stop: vi.fn(),
    });
  const mic = track();
  const system = track();
  const video = {
    stop: vi.fn(),
    getSettings: () => ({ displaySurface: surface }),
  };
  const microphone = { getAudioTracks: () => [mic] };
  const shared = {
    getAudioTracks: () => [system],
    getVideoTracks: () => [video],
  };
  const getUserMedia = vi.fn().mockResolvedValue(microphone);
  const getDisplayMedia = vi.fn().mockResolvedValue(shared);
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const processor = {
    ...node(),
    onaudioprocess: null as ((event: AudioProcessingEvent) => void) | null,
  };
  const script = vi.fn(() => processor);
  const close = vi.fn().mockResolvedValue(undefined);
  const analysers: { getFloatTimeDomainData: ReturnType<typeof vi.fn> }[] = [];
  const analyser = vi.fn(() => {
    const result = {
      ...node(),
      fftSize: 2048,
      getFloatTimeDomainData: vi.fn((samples: Float32Array) =>
        samples.fill(0.1),
      ),
    };
    analysers.push(result);
    return result;
  });
  const contextOptions = vi.fn();
  class Context {
    constructor(options: AudioContextOptions) {
      contextOptions(options);
    }
    sampleRate = contextRate;
    destination = {};
    close = close;
    createMediaStreamSource = vi.fn(node);
    createChannelMerger = vi.fn(node);
    createScriptProcessor = script;
    createAnalyser = analyser;
  }
  const encoded: { length: number; first: number }[] = [];
  const encoders: {
    close: ReturnType<typeof vi.fn>;
    flush: ReturnType<typeof vi.fn>;
  }[] = [];
  class Data {
    length: number;
    constructor(init: { numberOfFrames: number; data: Float32Array }) {
      this.length = init.numberOfFrames;
      encoded.push({ length: this.length, first: init.data[0] });
    }
    close() {}
  }
  class Encoder {
    static isConfigSupported = vi.fn().mockResolvedValue({ supported: true });
    encodeQueueSize = 0;
    frames = 0;
    first = 0;
    close = vi.fn();
    flush = vi.fn(async () => {
      if (!this.frames) return;
      const head = new Uint8Array(19);
      head.set(new TextEncoder().encode("OpusHead"));
      head[8] = head[9] = 1;
      const view = new DataView(head.buffer);
      view.setUint16(10, 312, true);
      view.setUint32(12, OPUS_SAMPLE_RATE, true);
      const count = Math.ceil((this.frames + 312) / 960);
      for (let index = 0; index < count; index++)
        this.callbacks.output(
          {
            byteLength: 2,
            copyTo: (bytes: Uint8Array) =>
              bytes.set([248, this.first > 0 ? 1 : 0]),
          },
          index === 0 ? { decoderConfig: { description: head } } : undefined,
        );
      this.frames = 0;
    });
    constructor(
      private callbacks: {
        output: (chunk: unknown, metadata?: unknown) => void;
      },
    ) {
      encoders.push(this);
    }
    configure() {}
    encode(data: Data) {
      if (!this.frames) this.first = encoded.at(-1)?.first ?? 0;
      this.frames += data.length;
    }
  }
  vi.stubGlobal("AudioEncoder", Encoder);
  vi.stubGlobal("AudioData", Data);
  const signal = new AbortController();
  const onLevels = vi.fn();
  const onTick = vi.fn();
  const onSegment = vi.fn<(segment: MeetingSegment) => void>();
  const onAutoStop = vi.fn();
  const options: MeetingCaptureOptions = {
    source: "system",
    signal: signal.signal,
    mediaDevices: { getUserMedia, getDisplayMedia } as unknown as MediaDevices,
    AudioContextCtor: Context as unknown as typeof AudioContext,
    onLevels,
    onTick,
    onSegment,
    onAutoStop,
  };
  const send = (mic: Float32Array, system?: Float32Array) =>
    processor.onaudioprocess?.({
      inputBuffer: {
        getChannelData: (index: number) => (index === 0 ? mic : system),
      },
    } as AudioProcessingEvent);
  return {
    options,
    signal,
    mic,
    system,
    video,
    microphone,
    shared,
    getUserMedia,
    getDisplayMedia,
    processor,
    script,
    close,
    analysers,
    analyser,
    contextOptions,
    encoded,
    encoders,
    Encoder,
    onLevels,
    onTick,
    onSegment,
    onAutoStop,
    send,
  };
}

async function settle() {
  for (let index = 0; index < 12; index++) await Promise.resolve();
}

it("checks with analysers and promotes the same streams to separate timed tracks", async () => {
  vi.useFakeTimers();
  const h = harness();
  const onCheckEnd = vi.fn();
  const check = await startMeetingCheck({
    ...h.options,
    microphoneId: "selected-mic",
    onCheckEnd,
  });
  expect(h.contextOptions).toHaveBeenCalledWith({ sampleRate: 48000 });
  expect(h.getUserMedia).toHaveBeenCalledWith({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      deviceId: { exact: "selected-mic" },
    },
  });
  expect(h.analysers).toHaveLength(2);
  expect(h.script).not.toHaveBeenCalled();
  expect(h.encoders).toHaveLength(0);
  vi.advanceTimersByTime(5000);
  expect(h.onLevels).toHaveBeenLastCalledWith({
    microphone: 67,
    shared: 67,
    warning: null,
  });
  expect(h.onSegment).not.toHaveBeenCalled();
  expect(h.onTick).not.toHaveBeenCalled();
  const recording = await check.startRecording();
  check.cancel();
  expect(h.close).not.toHaveBeenCalled();
  expect(h.getUserMedia).toHaveBeenCalledOnce();
  expect(h.getDisplayMedia).toHaveBeenCalledOnce();
  expect(recording.elapsedSeconds()).toBe(0);
  const frames = OPUS_SAMPLE_RATE * MEETING_SEGMENT_SECONDS;
  h.send(
    new Float32Array(frames).fill(0.25),
    new Float32Array(frames).fill(0.75),
  );
  await settle();
  expect(h.onSegment).toHaveBeenCalledTimes(2);
  const [mic, system] = h.onSegment.mock.calls.map(([segment]) => segment);
  expect(mic).toMatchObject({
    source: "microphone",
    sequence: 0,
    startSeconds: 0,
    durationSeconds: 30,
  });
  expect(system).toMatchObject({
    source: "system",
    sequence: 0,
    startSeconds: 0,
    durationSeconds: 30,
  });
  expect(mic.bytes).not.toEqual(system.bytes);
  expect(h.onTick).toHaveBeenLastCalledWith(30);
  recording.setPaused(true);
  expect(h.mic.enabled).toBe(false);
  expect(h.system.enabled).toBe(false);
  h.send(new Float32Array(48000), new Float32Array(48000));
  expect(recording.elapsedSeconds()).toBe(30);
  recording.setPaused(false);
  h.send(new Float32Array(137).fill(0.25), new Float32Array(137).fill(0.75));
  expect(await recording.stop()).toBe(30 + 137 / OPUS_SAMPLE_RATE);
  expect(h.onSegment).toHaveBeenCalledTimes(4);
  expect(h.onSegment.mock.calls[2][0]).toMatchObject({
    source: "microphone",
    sequence: 1,
    startSeconds: 30,
    durationSeconds: 137 / OPUS_SAMPLE_RATE,
  });
  expect(h.onSegment.mock.calls[3][0]).toMatchObject({
    source: "system",
    sequence: 1,
    startSeconds: 30,
    durationSeconds: 137 / OPUS_SAMPLE_RATE,
  });
  expect(h.onAutoStop).not.toHaveBeenCalled();
  expect(onCheckEnd).not.toHaveBeenCalled();
  expect(h.close).toHaveBeenCalledOnce();
});

it("maps tab audio to the system track and records microphone only without a picker", async () => {
  const tab = harness("browser");
  const tabRecording = await startMeetingCapture({
    ...tab.options,
    source: "tab",
  });
  tab.send(new Float32Array(4800), new Float32Array(4800));
  await tabRecording.stop();
  expect(tab.onSegment.mock.calls.map(([segment]) => segment.source)).toEqual([
    "microphone",
    "system",
  ]);
  const mic = harness();
  const recording = await startMeetingCapture({
    ...mic.options,
    source: "microphone",
  });
  mic.send(new Float32Array(4800));
  await recording.stop();
  expect(mic.getDisplayMedia).not.toHaveBeenCalled();
  expect(mic.onSegment.mock.calls.map(([segment]) => segment.source)).toEqual([
    "microphone",
  ]);
});

it("auto-stops at 3600 active seconds after delivering every segment", async () => {
  const h = harness();
  const recording = await startMeetingCapture(h.options);
  const block = new Float32Array(OPUS_SAMPLE_RATE * MEETING_SEGMENT_SECONDS);
  for (
    let index = 0;
    index < MEETING_SECONDS / MEETING_SEGMENT_SECONDS;
    index++
  ) {
    h.send(block, block);
    await settle();
  }
  await settle();
  expect(recording.elapsedSeconds()).toBe(MEETING_SECONDS);
  expect(h.onSegment).toHaveBeenCalledTimes(240);
  expect(h.onSegment.mock.calls.at(-1)?.[0]).toMatchObject({
    source: "system",
    sequence: 119,
    startSeconds: 3570,
    durationSeconds: 30,
  });
  expect(h.onAutoStop).toHaveBeenCalledExactlyOnceWith(3600, "limit");
  expect(h.close).toHaveBeenCalledOnce();
});

it("delivers the partial tail before reporting interruption", async () => {
  const h = harness();
  const recording = await startMeetingCapture(h.options);
  h.send(new Float32Array(48000), new Float32Array(48000));
  h.system.dispatchEvent(new Event("ended"));
  h.mic.dispatchEvent(new Event("ended"));
  expect(await recording.stop()).toBe(1);
  expect(h.onSegment).toHaveBeenCalledTimes(2);
  expect(h.onAutoStop).toHaveBeenCalledExactlyOnceWith(1, "interrupted");
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.system.stop).toHaveBeenCalledOnce();
});

it("preserves the other source when one encoder fails and reports encoding failure", async () => {
  const h = harness();
  const recording = await startMeetingCapture(h.options);
  h.send(new Float32Array(48000), new Float32Array(48000));
  h.encoders[0].flush.mockRejectedValueOnce(new Error("codec failed"));
  await expect(recording.stop()).rejects.toThrow("codec failed");
  expect(h.onSegment).toHaveBeenCalledOnce();
  expect(h.onSegment.mock.calls[0][0].source).toBe("system");
  expect(h.onAutoStop).toHaveBeenCalledExactlyOnceWith(1, "encoding");
  expect(h.close).toHaveBeenCalledOnce();
});

it.each(["microphone", "system"] as const)(
  "keeps a contiguous %s prefix when its encoder fails after the next interval starts",
  async (failed) => {
    const h = harness();
    const recording = await startMeetingCapture(h.options);
    const block = new Float32Array(OPUS_SAMPLE_RATE * MEETING_SEGMENT_SECONDS);
    const second = new Float32Array(OPUS_SAMPLE_RATE);
    h.send(block, block);
    await settle();
    h.send(second, second);
    h.encoders[failed === "microphone" ? 2 : 3].flush.mockRejectedValueOnce(
      new Error("late flush failure"),
    );
    // Sequence 2 is already collecting samples when sequence 1 rejects.
    h.send(block, block);
    await vi.waitFor(() => expect(h.onAutoStop).toHaveBeenCalledOnce());
    await expect(recording.stop()).rejects.toThrow("late flush failure");
    const delivered = h.onSegment.mock.calls.map(([segment]) => segment);
    const timeline = (source: MeetingSegment["source"]) =>
      delivered
        .filter((item) => item.source === source)
        .map((item) => [
          item.sequence,
          item.startSeconds,
          item.durationSeconds,
        ]);
    expect(timeline(failed)).toEqual([[0, 0, 30]]);
    expect(timeline(failed === "microphone" ? "system" : "microphone")).toEqual(
      [
        [0, 0, 30],
        [1, 30, 30],
        [2, 60, 1],
      ],
    );
    expect(h.onAutoStop).toHaveBeenCalledExactlyOnceWith(61, "encoding");
    expect(
      h.encoders.every((encoder) => encoder.close.mock.calls.length === 1),
    ).toBe(true);
  },
);

it("warns on sustained OS mute without flagging later conversational pauses", async () => {
  vi.useFakeTimers();
  const h = harness();
  const recording = await startMeetingCapture(h.options);
  h.send(new Float32Array(48000).fill(0.1), new Float32Array(48000).fill(0.2));
  h.send(new Float32Array(48000 * 20), new Float32Array(48000 * 20));
  vi.advanceTimersByTime(150);
  expect(h.onLevels).toHaveBeenLastCalledWith(
    expect.objectContaining({ warning: null }),
  );
  h.mic.muted = true;
  h.send(new Float32Array(48000 * 2), new Float32Array(48000 * 2));
  vi.advanceTimersByTime(150);
  expect(h.onLevels).toHaveBeenLastCalledWith(
    expect.objectContaining({ warning: "microphoneMuted" }),
  );
  h.mic.muted = false;
  h.system.muted = true;
  h.send(new Float32Array(48000 * 2), new Float32Array(48000 * 2));
  vi.advanceTimersByTime(150);
  expect(h.onLevels).toHaveBeenLastCalledWith(
    expect.objectContaining({ warning: "sharedMuted" }),
  );
  await recording.stop();
});

it("rejects unsupported sample rates and codecs without leaving permissions open", async () => {
  const rate = harness("monitor", 44100);
  await expect(
    startMeetingCapture(rate.options).catch(captureErrorKey),
  ).resolves.toBe("unsupported");
  expect(rate.getUserMedia).not.toHaveBeenCalled();
  expect(rate.close).toHaveBeenCalledOnce();
  const codec = harness();
  codec.Encoder.isConfigSupported.mockResolvedValueOnce({ supported: false });
  await expect(
    startMeetingCheck({ ...codec.options, onCheckEnd: vi.fn() }).catch(
      captureErrorKey,
    ),
  ).resolves.toBe("unsupported");
  expect(codec.mic.stop).toHaveBeenCalledOnce();
  expect(codec.system.stop).toHaveBeenCalledOnce();
  expect(codec.close).toHaveBeenCalledOnce();
});

it("releases late grants on abort and ends checks on source loss", async () => {
  const h = harness();
  let grant!: (stream: typeof h.microphone) => void;
  h.getUserMedia.mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    }),
  );
  const pending = startMeetingCapture(h.options);
  await vi.waitFor(() => expect(h.getUserMedia).toHaveBeenCalledOnce());
  h.signal.abort();
  grant(h.microphone);
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(h.mic.stop).toHaveBeenCalledOnce();
  expect(h.system.stop).toHaveBeenCalledOnce();
  const checkHarness = harness();
  const onCheckEnd = vi.fn();
  const check = await startMeetingCheck({
    ...checkHarness.options,
    onCheckEnd,
  });
  checkHarness.system.dispatchEvent(new Event("ended"));
  expect(onCheckEnd).toHaveBeenCalledExactlyOnceWith("interrupted");
  await expect(check.startRecording()).rejects.toMatchObject({
    name: "InvalidStateError",
  });
});

it("cancels without emitting pending segments or callbacks", async () => {
  const h = harness();
  const recording = await startMeetingCapture(h.options);
  h.send(new Float32Array(48000), new Float32Array(48000));
  recording.cancel();
  await settle();
  expect(h.onSegment).not.toHaveBeenCalled();
  expect(h.onAutoStop).not.toHaveBeenCalled();
  expect(h.close).toHaveBeenCalledOnce();
  expect(
    h.encoders.every((encoder) => encoder.close.mock.calls.length === 1),
  ).toBe(true);
});

it("closes active encoders on abort without delivering further audio", async () => {
  const h = harness();
  const recording = await startMeetingCapture(h.options);
  h.send(new Float32Array(48000), new Float32Array(48000));
  h.signal.abort();
  recording.setPaused(false);
  h.send(new Float32Array(48000), new Float32Array(48000));
  await settle();
  expect(h.onSegment).not.toHaveBeenCalled();
  expect(h.onAutoStop).not.toHaveBeenCalled();
  expect(
    h.encoders.every((encoder) => encoder.close.mock.calls.length === 1),
  ).toBe(true);
  expect(h.close).toHaveBeenCalledOnce();
});

it("detects missing browser codec support", () => {
  harness();
  vi.stubGlobal("AudioContext", class {});
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn() } });
  expect(meetingSupported()).toBe(true);
  vi.stubGlobal("AudioEncoder", undefined);
  expect(meetingSupported()).toBe(false);
});
