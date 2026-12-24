import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import userEvent from "@testing-library/user-event";
import { memoryStore, StoreContextProvider } from "ra-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MeetingPlayer } from "./meeting-player";
import { MeetingTimeline } from "./meeting-timeline";
import type {
  CompanionSessionsClient,
  RecordingSession,
  SessionChunk,
} from "./sessions-client";

const chunks: SessionChunk[] = (["microphone", "system"] as const).flatMap(
  (source) =>
    [0, 1, 2, 3].map((sequence) => ({
      source,
      sequence,
      startSeconds: sequence * 30,
      durationSeconds: 30,
      bytes: 100,
      format: sequence % 2 ? ("m4a" as const) : ("ogg" as const),
    })),
);
const session = {
  id: "meeting",
  name: "Meeting",
  state: "ready",
  durationSeconds: 120,
  chunks,
} as RecordingSession;
const blob = { arrayBuffer: async () => new ArrayBuffer(4) } as Blob;
const originalContext = Object.getOwnPropertyDescriptor(
  globalThis,
  "AudioContext",
);
let contexts: MockContext[];

class MockContext {
  state = "running";
  currentTime = 0;
  destination = {};
  nodes: {
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    buffer: unknown;
  }[] = [];
  constructor() {
    contexts.push(this);
  }
  createGain = () => ({
    gain: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  });
  createBufferSource = () => {
    const node = {
      start: vi.fn(),
      stop: vi.fn(),
      disconnect: vi.fn(),
      connect: vi.fn(),
      buffer: null,
    };
    this.nodes.push(node);
    return node;
  };
  decodeAudioData = vi.fn(async () => ({ duration: 30 }));
  resume = vi.fn(async () => {
    this.state = "running";
  });
  close = vi.fn(async () => {
    this.state = "closed";
  });
}

beforeEach(() => {
  contexts = [];
  Object.defineProperty(globalThis, "AudioContext", {
    value: MockContext,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  if (originalContext)
    Object.defineProperty(globalThis, "AudioContext", originalContext);
  else Reflect.deleteProperty(globalThis, "AudioContext");
  vi.useRealTimers();
});

function makeClient() {
  return {
    audio: vi.fn(async () => blob),
  } as unknown as CompanionSessionsClient & {
    audio: ReturnType<typeof vi.fn>;
  };
}

async function flush() {
  for (let i = 0; i < 15; i++) await Promise.resolve();
}

it("schedules both sources on one clock and seeks into the correct original segment", async () => {
  vi.useFakeTimers();
  const client = makeClient();
  const timeline = new MeetingTimeline(client, session);
  expect(client.audio).not.toHaveBeenCalled();
  await timeline.play();
  await flush();
  expect(client.audio).toHaveBeenCalledTimes(6);
  expect(contexts[0].nodes).toHaveLength(6);
  expect(contexts[0].nodes[0].start.mock.calls[0]).toEqual([0.025, 0, 30]);
  expect(contexts[0].nodes[3].start.mock.calls[0]).toEqual([0.025, 0, 30]);
  contexts[0].currentTime = 5.025;
  vi.advanceTimersByTime(100);
  expect(timeline.snapshot().position).toBeCloseTo(5);
  timeline.seek(44);
  await flush();
  expect(timeline.snapshot().position).toBeCloseTo(44);
  expect(contexts[0].nodes[0].stop).toHaveBeenCalledOnce();
  const starts = contexts[0].nodes
    .slice(6)
    .map((node) => node.start.mock.calls[0]);
  expect(
    starts.filter(
      (args) =>
        Math.abs(args[1] - 14) < 0.001 && Math.abs(args[2] - 16) < 0.001,
    ),
  ).toHaveLength(2);
  timeline.selectSource("system");
  await flush();
  expect(timeline.snapshot().source).toBe("system");
  expect(
    client.audio.mock.calls
      .slice(-3)
      .every((call) => call[1].source === "system"),
  ).toBe(true);
  timeline.dispose();
  expect(contexts[0].close).toHaveBeenCalledOnce();
});

it("ignores late responses after seeking and retries a failed segment", async () => {
  let resolveOld!: (value: Blob) => void;
  const old = new Promise<Blob>((resolve) => {
    resolveOld = resolve;
  });
  const signals: AbortSignal[] = [];
  let failed = true;
  const audio = vi.fn(
    (_id: string, chunk: SessionChunk, signal: AbortSignal) => {
      signals.push(signal);
      if (chunk.sequence === 0) return old;
      if (chunk.sequence === 1 && failed)
        return Promise.reject(new Error("offline"));
      return Promise.resolve(blob);
    },
  );
  const timeline = new MeetingTimeline({ audio }, session);
  await timeline.play();
  await flush();
  timeline.seek(44);
  await flush();
  expect(signals[0].aborted).toBe(true);
  expect(timeline.snapshot()).toMatchObject({
    position: 44,
    playing: false,
    error: true,
  });
  resolveOld(blob);
  await flush();
  expect(contexts[0].nodes).toHaveLength(0);
  failed = false;
  await timeline.play();
  await flush();
  expect(timeline.snapshot()).toMatchObject({
    playing: true,
    buffering: false,
    error: false,
  });
  timeline.dispose();
});

it("preserves gaps and ends at the actual session duration", async () => {
  vi.useFakeTimers();
  const timeline = new MeetingTimeline(makeClient(), {
    ...session,
    durationSeconds: 90,
    chunks: [
      { ...chunks[0], durationSeconds: 10 },
      { ...chunks[1], startSeconds: 60, durationSeconds: 30 },
    ],
  });
  await timeline.play();
  await flush();
  contexts[0].currentTime = 25.025;
  vi.advanceTimersByTime(100);
  expect(timeline.snapshot().position).toBeCloseTo(25);
  expect(contexts[0].nodes[1].start).toHaveBeenCalledWith(60.025, 0, 30);
  contexts[0].currentTime = 90.025;
  vi.advanceTimersByTime(100);
  expect(timeline.snapshot()).toMatchObject({ position: 90, playing: false });
  timeline.dispose();
});

it("loads only on play or external seek and exposes source and playback controls", async () => {
  const client = makeClient();
  const user = userEvent.setup();
  const view = (seek?: { seconds: number; request: number }) => (
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <MeetingPlayer client={client} session={session} seek={seek} />
    </StoreContextProvider>
  );
  const { rerender } = render(view());
  expect(client.audio).not.toHaveBeenCalled();
  expect(screen.getByRole("slider", { name: "Playback position" })).toHaveValue(
    "0",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Audio source" }),
    "microphone",
  );
  await user.click(screen.getByRole("button", { name: "Play meeting" }));
  await waitFor(() => expect(client.audio).toHaveBeenCalled());
  expect(
    client.audio.mock.calls.every((call) => call[1].source === "microphone"),
  ).toBe(true);
  await user.click(screen.getByRole("button", { name: "Pause meeting" }));
  await act(async () => {
    rerender(view({ seconds: 44, request: 1 }));
  });
  await waitFor(() => expect(screen.getByRole("slider")).toHaveValue("44"));
  expect(screen.getByRole("button", { name: "Pause meeting" })).toBeVisible();
  await act(async () => {
    rerender(view({ seconds: 44, request: 2 }));
  });
  expect(screen.getByRole("slider")).toHaveValue("44");
});

it("restores an external seek after StrictMode remount and pauses for transcript previews", async () => {
  const client = makeClient();
  const view = (previewing: boolean, request: number) => (
    <StrictMode>
      <StoreContextProvider value={memoryStore({ locale: "en" })}>
        <MeetingPlayer
          client={client}
          session={session}
          seek={{ seconds: 44, request }}
          previewing={previewing}
        />
      </StoreContextProvider>
    </StrictMode>
  );
  const { rerender } = render(view(false, 1));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Pause meeting" })).toBeEnabled(),
  );
  await act(async () => {
    rerender(view(true, 1));
  });
  expect(screen.getByRole("button", { name: "Play meeting" })).toBeDisabled();
  await act(async () => {
    rerender(view(true, 2));
  });
  expect(screen.getByRole("slider")).toHaveValue("44");
  await act(async () => {
    rerender(view(false, 2));
  });
  expect(screen.getByRole("button", { name: "Play meeting" })).toBeEnabled();
});
