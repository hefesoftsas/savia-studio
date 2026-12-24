import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { beginLogout } from "@/auth/logout-progress";
import { rotateSessionScope } from "@/auth/session-scope";
import type {
  MeetingCaptureOptions,
  MeetingCaptureHandle,
  MeetingCheckHandle,
} from "./meeting-capture";
import { MeetingRoom } from "./meeting-room";
import type { CompanionSessionsClient, SessionChunk } from "./sessions-client";

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  check: vi.fn(),
}));
vi.mock("./meeting-capture", () => ({
  startMeetingCapture: mocks.capture,
  startMeetingCheck: mocks.check,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function harness() {
  let elapsed = 12;
  const handle = {
    cancel: vi.fn(),
    setPaused: vi.fn(),
    stop: vi.fn().mockResolvedValue(12),
    elapsedSeconds: vi.fn(() => elapsed),
  } satisfies MeetingCaptureHandle;
  const check = {
    cancel: vi.fn(),
    startRecording: vi.fn().mockResolvedValue(handle),
  } satisfies MeetingCheckHandle;
  mocks.capture.mockResolvedValue(handle);
  mocks.check.mockResolvedValue(check);
  const uploaded: SessionChunk[] = [];
  const client = {
    createMeeting: vi.fn(async (draft: { id: string; webSource: string }) => ({
      ...draft,
      state: "uploading",
      chunks: [],
    })),
    uploadSegment: vi.fn(
      async (
        _id: string,
        segment: {
          source: SessionChunk["source"];
          sequence: number;
          startSeconds: number;
          durationSeconds: number;
          bytes: Uint8Array;
        },
      ) => {
        const chunk = {
          source: segment.source,
          sequence: segment.sequence,
          startSeconds: segment.startSeconds,
          durationSeconds: segment.durationSeconds,
          bytes: segment.bytes.length,
          sha256: createHash("sha256").update(segment.bytes).digest("hex"),
          format: "ogg" as const,
        };
        uploaded.push(chunk);
        return chunk;
      },
    ),
    addMarker: vi.fn().mockResolvedValue(undefined),
    finalizeMeeting: vi.fn(
      async (
        id: string,
        input: { expectedChunks: number; durationSeconds: number },
      ) => ({
        id,
        state: "ready",
        durationSeconds: input.durationSeconds,
        chunks: [...uploaded],
      }),
    ),
  };
  const room = new MeetingRoom(client as unknown as CompanionSessionsClient);
  const options = () =>
    mocks.capture.mock.calls.at(-1)?.[0] as MeetingCaptureOptions;
  const checkOptions = () =>
    mocks.check.mock.calls.at(-1)?.[0] as MeetingCaptureOptions & {
      onCheckEnd: (reason: "timeout" | "interrupted") => void;
    };
  const segment = (source: "microphone" | "system", durationSeconds = 12) => ({
    source,
    sequence: 0,
    startSeconds: 0,
    durationSeconds,
    bytes: Uint8Array.of(source === "microphone" ? 1 : 2),
  });
  return {
    room,
    client,
    handle,
    check,
    options,
    checkOptions,
    segment,
    setElapsed: (value: number) => {
      elapsed = value;
    },
  };
}

afterEach(() => {
  vi.clearAllMocks();
  mocks.capture.mockReset();
  mocks.check.mockReset();
  vi.restoreAllMocks();
});

it("releases a late check grant after leaving setup and ignores stale callbacks", async () => {
  const h = harness();
  const pending = deferred<MeetingCheckHandle>();
  mocks.check.mockReturnValueOnce(pending.promise);
  const opening = h.room.test({ source: "system" });
  const options = h.checkOptions();
  expect(h.room.snapshot().phase).toBe("requesting");
  h.room.leaveSetup();
  expect(options.signal.aborted).toBe(true);
  pending.resolve(h.check);
  await opening;
  expect(h.check.cancel).toHaveBeenCalledOnce();
  options.onLevels({ microphone: 99, shared: 99, warning: null });
  options.onCheckEnd("timeout");
  expect(h.room.snapshot().phase).toBe("idle");
  expect(h.room.snapshot().error).toBeUndefined();
  expect(h.client.createMeeting).not.toHaveBeenCalled();
});

it("promotes the check without a second permission request and uploads only after audio", async () => {
  const h = harness();
  await h.room.test({ source: "system", microphoneId: "chosen" });
  const options = h.checkOptions();
  expect(h.room.snapshot().phase).toBe("checking");
  expect(h.client.createMeeting).not.toHaveBeenCalled();
  await h.room.record({
    source: "system",
    microphoneId: "chosen",
    name: "Planning",
    consent: true,
  });
  expect(h.check.startRecording).toHaveBeenCalledOnce();
  expect(mocks.capture).not.toHaveBeenCalled();
  expect(h.room.snapshot().phase).toBe("recording");
  h.setElapsed(7.25);
  h.room.pause();
  h.room.mark("task", "  Review budget  ", 99);
  expect(h.handle.setPaused).toHaveBeenCalledWith(true);
  expect(h.room.snapshot().markers[0]).toMatchObject({
    kind: "task",
    text: "Review budget",
    atSeconds: 7.25,
  });
  expect(h.client.createMeeting).not.toHaveBeenCalled();
  expect(h.client.addMarker).not.toHaveBeenCalled();
  h.room.pause();
  expect(h.handle.setPaused).toHaveBeenLastCalledWith(false);
  options.onSegment(h.segment("microphone"));
  options.onSegment(h.segment("system"));
  await settle();
  expect(h.client.createMeeting).toHaveBeenCalledOnce();
  expect(h.client.uploadSegment).toHaveBeenCalledTimes(2);
  expect(h.client.addMarker).toHaveBeenCalledOnce();
  await h.room.stop();
  await settle();
  expect(h.room.snapshot()).toMatchObject({
    phase: "saved",
    elapsed: 12,
    saving: { status: "saved" },
  });
  expect(h.client.finalizeMeeting).toHaveBeenCalledWith(
    expect.any(String),
    { expectedChunks: 2, durationSeconds: 12 },
    options.signal,
  );
  h.room.reset();
});

it("cancels a late recording grant after the principal changes", async () => {
  const h = harness();
  const pending = deferred<MeetingCaptureHandle>();
  mocks.capture.mockReturnValueOnce(pending.promise);
  const opening = h.room.record({
    source: "microphone",
    name: "Review",
    consent: true,
  });
  const options = h.options();
  rotateSessionScope("principal-change");
  expect(options.signal.aborted).toBe(true);
  pending.resolve(h.handle);
  await opening;
  expect(h.handle.cancel).toHaveBeenCalledOnce();
  options.onSegment(h.segment("microphone"));
  options.onAutoStop(12, "interrupted");
  await settle();
  expect(h.room.snapshot().phase).toBe("idle");
  expect(h.client.createMeeting).not.toHaveBeenCalled();
});

it("does not start or publish while logout has paused session reads", async () => {
  const h = harness();
  const endLogout = beginLogout();
  try {
    await h.room.record({
      source: "microphone",
      name: "Review",
      consent: true,
    });
    expect(mocks.capture).not.toHaveBeenCalled();
  } finally {
    endLogout();
  }
  await h.room.record({ source: "microphone", name: "Review", consent: true });
  const options = h.options();
  const finishLogout = beginLogout();
  try {
    options.onSegment(h.segment("microphone"));
    options.onTick(20);
    await settle();
    expect(h.client.createMeeting).not.toHaveBeenCalled();
    expect(h.room.snapshot().elapsed).toBe(0);
  } finally {
    finishLogout();
    h.room.reset();
  }
});

it("recovers only confirmed audio after an encoding stop", async () => {
  const h = harness();
  await h.room.record({ source: "system", name: "Review", consent: true });
  const options = h.options();
  options.onSegment(h.segment("microphone", 7));
  options.onAutoStop(12, "encoding");
  await settle();
  expect(h.client.finalizeMeeting).toHaveBeenCalledWith(
    expect.any(String),
    { expectedChunks: 1, durationSeconds: 7, recover: true },
    options.signal,
  );
  expect(h.room.snapshot()).toMatchObject({
    phase: "saved",
    reason: "encoding",
  });
  h.room.reset();
});

it("treats a rejected stop as an encoding recovery and never saves an empty take", async () => {
  const h = harness();
  await h.room.record({ source: "microphone", name: "Review", consent: true });
  const options = h.options();
  options.onSegment(h.segment("microphone", 4));
  h.handle.stop.mockRejectedValueOnce(new Error("encoder failed"));
  await h.room.stop();
  await settle();
  expect(h.client.finalizeMeeting).toHaveBeenCalledWith(
    expect.any(String),
    { expectedChunks: 1, durationSeconds: 4, recover: true },
    options.signal,
  );
  h.room.reset();
  const empty = harness();
  await empty.room.record({
    source: "microphone",
    name: "Empty",
    consent: true,
  });
  await empty.room.stop();
  expect(empty.room.snapshot()).toMatchObject({
    phase: "idle",
    error: "empty",
  });
  expect(empty.client.createMeeting).not.toHaveBeenCalled();
});

it("ignores a late stop after logout and does not create a session", async () => {
  const h = harness();
  await h.room.record({ source: "microphone", name: "Review", consent: true });
  const pending = deferred<number>();
  h.handle.stop.mockReturnValueOnce(pending.promise);
  const stopping = h.room.stop();
  rotateSessionScope("logout");
  pending.resolve(12);
  await stopping;
  expect(h.room.snapshot().phase).toBe("idle");
  expect(h.client.finalizeMeeting).not.toHaveBeenCalled();
  expect(h.client.createMeeting).not.toHaveBeenCalled();
});

it.each(["check", "record"] as const)(
  "returns to idle when a %s permission grant arrives during a cancelled logout",
  async (mode) => {
    const h = harness();
    const pending = deferred<MeetingCheckHandle | MeetingCaptureHandle>();
    if (mode === "check") mocks.check.mockReturnValueOnce(pending.promise);
    else mocks.capture.mockReturnValueOnce(pending.promise);
    const opening =
      mode === "check"
        ? h.room.test({ source: "microphone" })
        : h.room.record({
            source: "microphone",
            name: "Review",
            consent: true,
          });
    const endLogout = beginLogout();
    try {
      pending.resolve(mode === "check" ? h.check : h.handle);
      await opening;
      expect(
        mode === "check" ? h.check.cancel : h.handle.cancel,
      ).toHaveBeenCalledOnce();
    } finally {
      endLogout();
    }
    expect(h.room.snapshot().phase).toBe("idle");
    expect(h.client.createMeeting).not.toHaveBeenCalled();
    h.room.reset();
  },
);

it("handles a double stop and preserves an interruption while the first stop is pending", async () => {
  const h = harness();
  await h.room.record({ source: "microphone", name: "Review", consent: true });
  const options = h.options();
  const pending = deferred<number>();
  const final =
    deferred<Awaited<ReturnType<typeof h.client.finalizeMeeting>>>();
  h.handle.stop.mockReturnValueOnce(pending.promise);
  h.client.finalizeMeeting.mockReturnValueOnce(final.promise);
  options.onSegment(h.segment("microphone"));
  await settle();
  const stopping = h.room.stop();
  await h.room.stop();
  expect(h.handle.stop).toHaveBeenCalledOnce();
  options.onAutoStop(12, "interrupted");
  pending.resolve(12);
  await stopping;
  await settle();
  expect(h.room.snapshot().reason).toBe("interrupted");
  expect(h.client.finalizeMeeting).toHaveBeenCalledOnce();
  final.resolve({
    id: h.room.snapshot().id,
    state: "ready",
    durationSeconds: 12,
    chunks: [await h.client.uploadSegment.mock.results[0].value],
  });
  await settle();
  h.room.reset();
});

it("ends a timed-out check and requires a new permission check", async () => {
  const h = harness();
  await h.room.test({ source: "tab" });
  const options = h.checkOptions();
  options.onCheckEnd("timeout");
  expect(h.room.snapshot()).toMatchObject({ phase: "idle", error: "timeout" });
  expect(h.check.cancel).toHaveBeenCalledOnce();
  expect(options.signal.aborted).toBe(true);
  await h.room.record({ source: "system", name: "Review", consent: true });
  expect(mocks.capture).toHaveBeenCalledOnce();
  h.room.reset();
});

it("does not promote a check for a different source or an empty title", async () => {
  const h = harness();
  await h.room.test({ source: "tab" });
  await h.room.record({ source: "system", name: "Review", consent: true });
  await h.room.record({ source: "tab", name: "  ", consent: true });
  expect(h.check.startRecording).not.toHaveBeenCalled();
  expect(h.room.snapshot().phase).toBe("checking");
  h.room.reset();
});
