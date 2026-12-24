import { createHash, webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClientError, type ApiClient } from "@/api/api-client";
import type { MeetingSegment } from "./meeting-capture";
import { MeetingSave } from "./meeting-save";
import {
  CompanionSessionsClient,
  type MeetingDraft,
  type SessionUpload,
} from "./sessions-client";

const draft: MeetingDraft = {
  id: "123e4567-e89b-42d3-a456-426614174000",
  name: "Planning",
  webSource: "system",
  consent: true,
};
const segment = (
  source: "microphone" | "system",
  sequence = 0,
  durationSeconds = 30,
): MeetingSegment => ({
  source,
  sequence,
  startSeconds: sequence * 30,
  durationSeconds,
  bytes: Uint8Array.of(source === "microphone" ? 1 : 2, sequence, 3),
});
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
  for (let i = 0; i < 24; i++) await Promise.resolve();
}
const chunk = (part: MeetingSegment) => ({
  source: part.source,
  sequence: part.sequence,
  startSeconds: part.startSeconds,
  durationSeconds: part.durationSeconds,
  bytes: part.bytes.length,
  sha256: createHash("sha256").update(part.bytes).digest("hex"),
  format: "ogg" as const,
});
function harness(webSource: MeetingDraft["webSource"] = "system") {
  const signal = new AbortController();
  const update = vi.fn();
  let inScope = true;
  const client = {
    createMeeting: vi.fn(async () => ({
      id: draft.id,
      webSource,
      state: "uploading",
      chunks: [],
    })),
    uploadSegment: vi.fn(async (_id: string, part: MeetingSegment) =>
      chunk(part),
    ),
    addMarker: vi.fn(async () => {}),
    finalizeMeeting: vi.fn(
      async (
        _id: string,
        input: { expectedChunks: number; durationSeconds: number },
      ) => ({
        id: draft.id,
        state: "ready",
        durationSeconds: input.durationSeconds,
        chunks: Array.from(
          new Map(
            client.uploadSegment.mock.calls.map(([, part]) => [
              `${part.source}:${part.sequence}`,
              chunk(part),
            ]),
          ).values(),
        ),
      }),
    ),
  };
  const save = new MeetingSave(
    client as unknown as CompanionSessionsClient,
    { ...draft, webSource },
    signal.signal,
    update,
    () => inScope,
  );
  return {
    save,
    client,
    signal,
    update,
    setScope: (value: boolean) => {
      inScope = value;
    },
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("waits for audio, serializes track acknowledgements, and finalizes only after both", async () => {
  const h = harness();
  const mic = segment("microphone");
  const system = segment("system");
  const first = deferred<ReturnType<typeof chunk>>();
  const second = deferred<ReturnType<typeof chunk>>();
  const final =
    deferred<Awaited<ReturnType<typeof h.client.finalizeMeeting>>>();
  h.client.uploadSegment
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  h.client.finalizeMeeting.mockReturnValueOnce(final.promise);
  h.save.addMarker({
    id: "marker",
    kind: "task",
    atSeconds: 3,
    text: "Review",
  });
  await settle();
  expect(h.client.createMeeting).not.toHaveBeenCalled();
  expect(h.client.addMarker).not.toHaveBeenCalled();
  h.save.addAudio(mic);
  h.save.addAudio(system);
  h.save.finish(30, false);
  await settle();
  expect(h.client.createMeeting).toHaveBeenCalledOnce();
  expect(h.client.uploadSegment).toHaveBeenCalledOnce();
  expect(h.client.finalizeMeeting).not.toHaveBeenCalled();
  first.resolve(chunk(mic));
  await settle();
  expect(h.client.uploadSegment).toHaveBeenCalledTimes(2);
  expect(
    h.client.uploadSegment.mock.calls.map(([, part]) => part.source),
  ).toEqual(["microphone", "system"]);
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ confirmedSeconds: 0 }),
  );
  expect(h.client.addMarker).not.toHaveBeenCalled();
  second.resolve(chunk(system));
  await settle();
  expect(h.client.addMarker).toHaveBeenCalledOnce();
  expect(h.client.finalizeMeeting).toHaveBeenCalledWith(
    draft.id,
    {
      expectedChunks: 2,
      durationSeconds: 30,
    },
    h.signal.signal,
  );
  expect(h.update).not.toHaveBeenCalledWith(
    expect.objectContaining({ status: "saved" }),
  );
  final.resolve({
    id: draft.id,
    state: "ready",
    durationSeconds: 30,
    chunks: [chunk(mic), chunk(system)],
  });
  await settle();
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({
      status: "saved",
      confirmedSeconds: 30,
      savedMarkers: 1,
      pending: 0,
    }),
  );
});

it("retries only the unconfirmed track on reconnect and preserves the original bytes", async () => {
  vi.useFakeTimers();
  const h = harness();
  const mic = segment("microphone");
  const system = segment("system");
  h.client.uploadSegment
    .mockResolvedValueOnce(chunk(mic))
    .mockRejectedValueOnce(new TypeError("offline"));
  h.save.addAudio(mic);
  h.save.addAudio(system);
  h.save.finish(30, false);
  await settle();
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "delayed", confirmedSeconds: 0 }),
  );
  expect(h.client.finalizeMeeting).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("online"));
  await settle();
  expect(h.client.uploadSegment.mock.calls.map(([, part]) => part)).toEqual([
    mic,
    system,
    system,
  ]);
  expect(h.client.createMeeting).toHaveBeenCalledOnce();
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "saved" }),
  );
  await vi.advanceTimersByTimeAsync(60_000);
  expect(h.client.uploadSegment).toHaveBeenCalledTimes(3);
});

it("backs off automatically and permits an explicit retry after a permanent failure", async () => {
  vi.useFakeTimers();
  const h = harness("microphone");
  const mic = segment("microphone", 0, 0.5);
  h.client.uploadSegment
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockRejectedValueOnce(new ApiClientError(403, "FORBIDDEN", "Denied"));
  h.save.addAudio(mic);
  h.save.finish(0.5, false);
  await settle();
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "delayed" }),
  );
  await vi.advanceTimersByTimeAsync(1999);
  expect(h.client.uploadSegment).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "blocked" }),
  );
  expect(h.client.finalizeMeeting).not.toHaveBeenCalled();
  h.save.retry();
  await settle();
  expect(h.client.uploadSegment).toHaveBeenCalledTimes(3);
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "saved", confirmedSeconds: 0.5 }),
  );
});

it("recovers only acknowledged audio after an interrupted two-track upload", async () => {
  const h = harness();
  const mic = segment("microphone", 0, 4.125);
  h.save.addAudio(mic);
  h.save.finish(10, true);
  await settle();
  expect(h.client.finalizeMeeting).toHaveBeenCalledWith(
    draft.id,
    {
      expectedChunks: 1,
      durationSeconds: 4.125,
      recover: true,
    },
    h.signal.signal,
  );
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "saved", confirmedSeconds: 4.125 }),
  );
});

it("does not report saved until finalization confirms the exact session and chunk count", async () => {
  vi.useFakeTimers();
  const h = harness("microphone");
  h.client.finalizeMeeting.mockResolvedValueOnce({
    id: draft.id,
    state: "ready",
    durationSeconds: 1,
    chunks: [],
  });
  h.save.addAudio(segment("microphone", 0, 1));
  h.save.finish(1, false);
  await settle();
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "delayed", confirmedSeconds: 1 }),
  );
  expect(h.update).not.toHaveBeenCalledWith(
    expect.objectContaining({ status: "saved" }),
  );
  await vi.advanceTimersByTimeAsync(2000);
  expect(h.client.finalizeMeeting).toHaveBeenCalledTimes(2);
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "saved" }),
  );
});

it("does not report saved when a ready response has the wrong duration", async () => {
  vi.useFakeTimers();
  const h = harness("microphone");
  const mic = segment("microphone", 0, 1);
  h.client.finalizeMeeting.mockResolvedValueOnce({
    id: draft.id,
    state: "ready",
    durationSeconds: 99,
    chunks: [chunk(mic)],
  });
  h.save.addAudio(mic);
  h.save.finish(1, false);
  await settle();
  expect(h.update).not.toHaveBeenCalledWith(
    expect.objectContaining({ status: "saved" }),
  );
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "delayed" }),
  );
  await vi.advanceTimersByTimeAsync(2000);
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "saved" }),
  );
});

it.each([
  "source",
  "sequence",
  "startSeconds",
  "durationSeconds",
  "sha256",
  "bytes",
] as const)(
  "does not confirm a final response with a mismatched chunk %s",
  async (field) => {
    vi.useFakeTimers();
    const h = harness("microphone");
    const mic = segment("microphone", 0, 1);
    const good = chunk(mic);
    const bad = {
      ...good,
      ...(field === "source" ? { source: "system" as const } : {}),
      ...(field === "sequence" ? { sequence: 1 } : {}),
      ...(field === "startSeconds" ? { startSeconds: 30 } : {}),
      ...(field === "durationSeconds" ? { durationSeconds: 2 } : {}),
      ...(field === "sha256" ? { sha256: "0".repeat(64) } : {}),
      ...(field === "bytes" ? { bytes: 99 } : {}),
    };
    h.client.finalizeMeeting.mockResolvedValueOnce({
      id: draft.id,
      state: "ready",
      durationSeconds: 1,
      chunks: [bad],
    });
    h.save.addAudio(mic);
    h.save.finish(1, false);
    await settle();
    expect(h.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: "saved" }),
    );
    expect(h.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "delayed" }),
    );
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "saved" }),
    );
  },
);

it.each(["abort", "scope"] as const)(
  "stops queued work on %s while a request is pending",
  async (reason) => {
    const h = harness();
    const pending = deferred<ReturnType<typeof chunk>>();
    const mic = segment("microphone");
    h.client.uploadSegment.mockReturnValueOnce(pending.promise);
    h.save.addAudio(mic);
    h.save.addAudio(segment("system"));
    h.save.finish(30, false);
    await settle();
    if (reason === "abort") h.signal.abort();
    else h.setScope(false);
    const updates = h.update.mock.calls.length;
    pending.resolve(chunk(mic));
    await settle();
    window.dispatchEvent(new Event("online"));
    h.save.retry();
    expect(h.client.uploadSegment).toHaveBeenCalledOnce();
    expect(h.client.finalizeMeeting).not.toHaveBeenCalled();
    expect(h.update).toHaveBeenCalledTimes(updates);
  },
);

it("sends the documented request shapes and verifies the returned SHA-256", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const part = segment("system", 2, 1.5);
  const hash = createHash("sha256").update(part.bytes).digest("hex");
  const post = vi
    .fn()
    .mockResolvedValueOnce({
      id: draft.id,
      state: "uploading",
      webSource: "tab",
      chunks: [],
    })
    .mockResolvedValueOnce({
      id: draft.id,
      chunks: [{ ...chunk(part), sha256: hash }],
    })
    .mockResolvedValueOnce({ id: "marker" })
    .mockResolvedValueOnce({ id: draft.id, state: "ready", chunks: [] });
  const client = new CompanionSessionsClient({ post } as unknown as ApiClient);
  const signal = new AbortController().signal;
  await client.createMeeting({ ...draft, webSource: "tab" }, signal);
  await expect(
    client.uploadSegment(draft.id, part, signal),
  ).resolves.toMatchObject({ sha256: hash });
  const marker = {
    id: "marker",
    kind: "task" as const,
    atSeconds: 4,
    text: "Review",
  };
  await client.addMarker(draft.id, marker, signal);
  await client.finalizeMeeting(
    draft.id,
    { expectedChunks: 1, durationSeconds: 61.5 },
    signal,
  );
  expect(post.mock.calls).toEqual([
    [
      "/v1/companion/sessions",
      { ...draft, webSource: "tab", sources: ["microphone", "system"] },
      { signal },
    ],
    [
      `/v1/companion/sessions/${draft.id}/chunks`,
      {
        source: "system",
        sequence: 2,
        startSeconds: 60,
        audio: {
          format: "ogg",
          data: btoa(String.fromCharCode(...part.bytes)),
        },
      },
      { signal },
    ],
    [`/v1/companion/sessions/${draft.id}/markers`, marker, { signal }],
    [
      `/v1/companion/sessions/${draft.id}/finalize`,
      { expectedChunks: 1, durationSeconds: 61.5 },
      { signal },
    ],
  ]);
});

it.each(["hash", "size", "time", "duration", "id"] as const)(
  "rejects a %s mismatch instead of acknowledging audio",
  async (mismatch) => {
    vi.stubGlobal("crypto", webcrypto);
    const part = segment("microphone", 0, 1);
    const hash = createHash("sha256").update(part.bytes).digest("hex");
    const response = {
      id: mismatch === "id" ? "other" : draft.id,
      chunks: [
        {
          ...chunk(part),
          sha256: mismatch === "hash" ? "bad" : hash,
          bytes: mismatch === "size" ? 99 : part.bytes.length,
          startSeconds: mismatch === "time" ? 1 : 0,
          durationSeconds: mismatch === "duration" ? 2 : 1,
        },
      ],
    };
    const post = vi.fn().mockResolvedValue(response);
    const client = new CompanionSessionsClient({
      post,
    } as unknown as ApiClient);
    await expect(client.uploadSegment(draft.id, part)).rejects.toThrow(
      "confirmation mismatch",
    );
  },
);

it("never posts audio after cancellation during hashing", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const controller = new AbortController();
  const post = vi.fn();
  const client = new CompanionSessionsClient({ post } as unknown as ApiClient);
  const pending = client.uploadSegment(
    draft.id,
    segment("microphone"),
    controller.signal,
  );
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(post).not.toHaveBeenCalled();
});

it("exports only unconfirmed bytes on demand and keeps them queued for retry", async () => {
  vi.useFakeTimers();
  const h = harness();
  const mic = segment("microphone"),
    shared = segment("system");
  h.client.uploadSegment
    .mockResolvedValueOnce(chunk(mic))
    .mockRejectedValueOnce(new Error("offline"));
  h.save.addAudio(mic);
  h.save.addAudio(shared);
  h.save.addMarker({
    id: "pending",
    kind: "task",
    atSeconds: 11,
    text: "Follow up",
  });
  await settle();
  expect(await h.save.pendingArchive()).toBeNull();
  h.save.finish(30, false);
  const backup = await h.save.pendingArchive();
  expect(backup?.type).toBe("application/zip");
  vi.useRealTimers();
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(backup!);
  });
  expect(text).toContain("pending.json");
  expect(text).toContain("Follow up");
  expect(text).toContain("system/000000.ogg");
  expect(text).not.toContain("microphone/000000.ogg");
  expect(h.client.uploadSegment).toHaveBeenCalledTimes(2);
  h.save.retry();
  await settle();
  expect(h.client.uploadSegment).toHaveBeenCalledTimes(3);
  expect(h.client.addMarker).toHaveBeenCalledOnce();
  expect(h.update).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "saved" }),
  );
  expect(await h.save.pendingArchive()).toBeNull();
});
