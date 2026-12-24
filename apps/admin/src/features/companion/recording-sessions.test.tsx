import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { StoreContextProvider, memoryStore } from "ra-core";
import { ApiClient } from "@/api/api-client";
import { rotateSessionScope } from "@/auth/session-scope";
import { RecordingSessions } from "./recording-sessions";
import { SessionSourcePlayer } from "./session-player-source";
import type {
  CompanionSessionsClient,
  RecordingSession,
} from "./sessions-client";
vi.mock("../assistant/recording-assistant", () => ({
  RecordingAssistant: ({
    context,
  }: {
    context: { kind: string; id: string; title: string };
  }) => (
    <div
      data-testid="recording-assistant"
      data-kind={context.kind}
      data-id={context.id}
      data-title={context.title}
    />
  ),
}));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
});
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const session = (id: string): RecordingSession => ({
  id,
  name: `Interview ${id}`,
  createdAt: "2026-10-03T10:00:00Z",
  state: "ready",
  durationSeconds: 3600,
  chunks: [],
  job: {
    status: "needs_attention",
    language: "es",
    completedChunks: 1,
    totalChunks: 120,
    transcripts: {
      "microphone:0": {
        source: "microphone",
        text: "Budget is pending",
        model: "fixture",
        durationSeconds: 30,
      },
    },
    summary: null,
  },
});

function mountPlayback(
  recording: RecordingSession,
  fetchAudio: (url: URL, signal?: AbortSignal | null) => Promise<Response>,
) {
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/companion/sessions")
        return Response.json({ sessions: [recording], cursor: null });
      if (url.pathname.endsWith("/audio") || url.pathname.includes("/chunks/"))
        return fetchAudio(url, init?.signal);
      return Response.json(recording);
    },
  });
  return render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );
}

const audioChunk = (
  sequence: number,
  startSeconds: number,
  format: "ogg" | "m4a",
  source: "microphone" | "system" = "microphone",
) => ({
  source,
  sequence,
  startSeconds,
  durationSeconds: 10,
  bytes: 4,
  format,
});

it("plays a finalized single source Ogg recording and releases its URL on unmount", async () => {
  const recording = { ...session("one"), chunks: [audioChunk(0, 0, "ogg")] };
  const requests: string[] = [];
  URL.createObjectURL = vi.fn(() => "blob:ogg");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const view = mountPlayback(recording, async (url) => {
    requests.push(url.pathname + url.search);
    return new Response("ogg", { headers: { "content-type": "audio/ogg" } });
  });
  const user = userEvent.setup();
  const play = await screen.findByRole("button", { name: "Play full audio" });
  expect(requests).toEqual([]);
  await user.click(play);
  await waitFor(() =>
    expect(document.querySelector("audio[controls]")).toHaveAttribute(
      "src",
      "blob:ogg",
    ),
  );
  expect(requests).toEqual([
    "/v1/companion/sessions/one/audio?source=microphone",
  ]);
  const player = document.querySelector("audio")!;
  const pause = vi.spyOn(player, "pause").mockImplementation(() => {});
  Object.defineProperty(player, "paused", { configurable: true, value: false });
  view.unmount();
  expect(pause).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:ogg");
});

it("keeps controls when autoplay is blocked and releases undecodable audio before retrying", async () => {
  const recording = { ...session("one"), chunks: [audioChunk(0, 0, "ogg")] };
  const fetchAudio = vi.fn(async () => new Response("audio"));
  let url = 0;
  URL.createObjectURL = vi.fn(() => `blob:audio-${++url}`);
  URL.revokeObjectURL = vi.fn();
  const play = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockRejectedValueOnce(
      new DOMException("Gesture required", "NotAllowedError"),
    )
    .mockResolvedValue(undefined);
  mountPlayback(recording, fetchAudio);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Play full audio" }),
  );
  await waitFor(() => expect(play).toHaveBeenCalledOnce());
  expect(screen.queryByRole("button", { name: "Retry audio" })).toBeNull();
  const audio = document.querySelector("audio[controls]")!;
  expect(audio).toHaveAttribute("src", "blob:audio-1");
  fireEvent.error(audio);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:audio-1");
  expect(document.querySelector("audio")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Retry audio" }));
  await waitFor(() =>
    expect(document.querySelector("audio[controls]")).toHaveAttribute(
      "src",
      "blob:audio-2",
    ),
  );
  expect(fetchAudio).toHaveBeenCalledTimes(2);
});

it("loads M4A parts in timeline order on demand and retries a failed part", async () => {
  const recording = {
    ...session("one"),
    chunks: [audioChunk(0, 20, "m4a"), audioChunk(2, 0, "m4a")],
  };
  const requests: string[] = [];
  let fail = true;
  let urlNumber = 0;
  URL.createObjectURL = vi.fn(() => `blob:part-${++urlNumber}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  mountPlayback(recording, async (url) => {
    requests.push(url.pathname);
    if (url.pathname.endsWith("/0") && fail) {
      fail = false;
      return new Response(null, { status: 503 });
    }
    return new Response("m4a", { headers: { "content-type": "audio/mp4" } });
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Play audio segments" }),
  );
  await waitFor(() =>
    expect(document.querySelector("audio[controls]")).toHaveAttribute(
      "src",
      "blob:part-1",
    ),
  );
  expect(requests).toEqual(["/v1/companion/sessions/one/chunks/microphone/2"]);
  expect(screen.getByText("Part 1 of 2")).toBeVisible();
  fireEvent.ended(document.querySelector("audio")!);
  await screen.findByRole("button", { name: "Retry audio" });
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:part-1");
  expect(
    screen.getByText("There is a gap before this part of the recording."),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Retry audio" }));
  await waitFor(() =>
    expect(document.querySelector("audio[controls]")).toHaveAttribute(
      "src",
      "blob:part-2",
    ),
  );
  expect(requests).toEqual([
    "/v1/companion/sessions/one/chunks/microphone/2",
    "/v1/companion/sessions/one/chunks/microphone/0",
    "/v1/companion/sessions/one/chunks/microphone/0",
  ]);
  await user.click(screen.getByRole("button", { name: "Previous part" }));
  await waitFor(() => expect(screen.getByText("Part 1 of 2")).toBeVisible());
});

it("does not offer playback before upload is finalized", async () => {
  const recording = {
    ...session("one"),
    state: "uploading" as const,
    chunks: [audioChunk(0, 0, "ogg"), audioChunk(0, 0, "ogg", "system")],
  };
  const fetchAudio = vi.fn(async () => new Response("audio"));
  mountPlayback(recording, fetchAudio);
  expect(
    await screen.findByRole("heading", { name: "Interview one" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Play combined call" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Play full audio" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Play audio segments" }),
  ).toBeNull();
  expect(
    screen.getByRole("button", { name: "Download original audio (ZIP)" }),
  ).toBeDisabled();
  expect(fetchAudio).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /Play segment at/ })).toBeNull();
});

it("plays only the matching transcript segment and restores the search and keyboard focus", async () => {
  const recording = {
    ...session("one"),
    chunks: [audioChunk(0, 0, "ogg"), audioChunk(7, 15, "ogg", "system")],
  };
  recording.job.transcripts["system:7"] = {
    source: "system",
    text: "Meet at the café",
    model: "fixture",
    durationSeconds: 10,
  };
  const requests: string[] = [];
  URL.createObjectURL = vi.fn(() => "blob:clip");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  mountPlayback(recording, async (url) => {
    requests.push(url.pathname);
    return new Response("clip", { headers: { "content-type": "audio/ogg" } });
  });
  const user = userEvent.setup();
  await user.click(await screen.findByText("Transcript"));
  const search = screen.getByRole("searchbox");
  await user.type(search, "cafe");
  const trigger = screen.getByRole("button", {
    name: "Play segment at 00:00:15 · System audio",
  });
  expect(requests).toEqual([]);
  await user.click(trigger);
  const dialog = await screen.findByRole("dialog", {
    name: "Original audio segment",
  });
  await waitFor(() =>
    expect(dialog.querySelector("audio")).toHaveAttribute("src", "blob:clip"),
  );
  expect(dialog).toHaveTextContent("00:00:15 · System audio");
  expect(requests).toEqual(["/v1/companion/sessions/one/chunks/system/7"]);
  expect(screen.queryByRole("button", { name: "Next part" })).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(search).toHaveValue("cafe");
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:clip");
});

it("aborts pending playback when a transcript preview opens and closes", async () => {
  const recording = { ...session("one"), chunks: [audioChunk(0, 0, "ogg")] };
  const pending = deferred<void>();
  const signals: (AbortSignal | undefined | null)[] = [];
  URL.createObjectURL = vi.fn(() => "blob:unexpected");
  mountPlayback(recording, async (_url, signal) => {
    signals.push(signal);
    await pending.promise;
    return new Response("late");
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Play full audio" }),
  );
  await waitFor(() => expect(signals).toHaveLength(1));
  await user.click(screen.getByText("Transcript"));
  await user.click(screen.getByRole("button", { name: /Play segment at/ }));
  await waitFor(() => expect(signals).toHaveLength(2));
  expect(signals[0]?.aborted).toBe(true);
  expect(signals[1]?.aborted).toBe(false);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(signals[1]?.aborted).toBe(true));
  await act(async () => pending.resolve());
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it("aborts a pending source when switching and ignores its late result", async () => {
  const pending = deferred<Response>();
  let firstSignal: AbortSignal | null | undefined;
  const recording = {
    ...session("one"),
    chunks: [audioChunk(0, 0, "m4a"), audioChunk(0, 0, "m4a", "system")],
  };
  URL.createObjectURL = vi.fn(() => "blob:system");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  mountPlayback(recording, async (url, signal) => {
    if (url.pathname.includes("/microphone/")) {
      firstSignal = signal;
      return pending.promise;
    }
    return new Response("system", { headers: { "content-type": "audio/mp4" } });
  });
  const user = userEvent.setup();
  await user.click(
    (await screen.findAllByRole("button", { name: "Play audio segments" }))[0],
  );
  await waitFor(() => expect(firstSignal).toBeDefined());
  await user.click(screen.getByRole("button", { name: "Play audio segments" }));
  await waitFor(() =>
    expect(document.querySelector("audio[controls]")).toHaveAttribute(
      "src",
      "blob:system",
    ),
  );
  expect(firstSignal?.aborted).toBe(true);
  await act(async () => pending.resolve(new Response("late")));
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  expect(document.querySelector("audio[controls]")).toHaveAttribute(
    "src",
    "blob:system",
  );
});

it("keeps the current part when session details refresh with the same chunks", async () => {
  const recording = {
    ...session("one"),
    chunks: [audioChunk(0, 0, "m4a"), audioChunk(1, 10, "m4a")],
  };
  const audio = vi.fn(async () => new Blob(["audio"]));
  const client = { audio } as unknown as CompanionSessionsClient;
  let counter = 0;
  URL.createObjectURL = vi.fn(() => `blob:part-${++counter}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const store = memoryStore({ locale: "en" });
  const player = (value: RecordingSession) => (
    <StoreContextProvider value={store}>
      <SessionSourcePlayer
        client={client}
        sessionId={value.id}
        source="microphone"
        segments={value.chunks}
      />
    </StoreContextProvider>
  );
  const view = render(player(recording));
  await screen.findByText("Part 1 of 2");
  await waitFor(() =>
    expect(document.querySelector("audio")).toHaveAttribute(
      "src",
      "blob:part-1",
    ),
  );
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Next part" }));
  await waitFor(() =>
    expect(document.querySelector("audio")).toHaveAttribute(
      "src",
      "blob:part-2",
    ),
  );
  view.rerender(
    player({
      ...recording,
      name: "Renamed",
      chunks: recording.chunks.map((chunk) => ({ ...chunk })),
    }),
  );
  expect(screen.getByText("Part 2 of 2")).toBeVisible();
  expect(document.querySelector("audio")).toHaveAttribute("src", "blob:part-2");
  expect(audio).toHaveBeenCalledTimes(2);
});

it("plays mixed formats as original parts when a full Ogg file is unavailable", async () => {
  const recording = {
    ...session("one"),
    chunks: [audioChunk(0, 0, "ogg"), audioChunk(1, 10, "m4a")],
  };
  const requests: string[] = [];
  URL.createObjectURL = vi.fn(() => "blob:part");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  mountPlayback(recording, async (url) => {
    requests.push(url.pathname);
    return new Response("audio");
  });
  await userEvent
    .setup()
    .click(await screen.findByRole("button", { name: "Play audio segments" }));
  await waitFor(() =>
    expect(document.querySelector("audio")).toBeInTheDocument(),
  );
  fireEvent.ended(document.querySelector("audio")!);
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests).toEqual([
    "/v1/companion/sessions/one/chunks/microphone/0",
    "/v1/companion/sessions/one/chunks/microphone/1",
  ]);
});

it("cancels both combined audio requests on exit and ignores late responses", async () => {
  const recording = {
    ...session("one"),
    chunks: [audioChunk(0, 0, "ogg"), audioChunk(0, 0, "ogg", "system")],
  };
  const pending = deferred<void>();
  const signals: (AbortSignal | null | undefined)[] = [];
  URL.createObjectURL = vi.fn(() => "blob:late");
  const view = mountPlayback(recording, async (_url, signal) => {
    signals.push(signal);
    await pending.promise;
    return new Response("late");
  });
  await userEvent
    .setup()
    .click(await screen.findByRole("button", { name: "Play combined call" }));
  await waitFor(() => expect(signals).toHaveLength(2));
  view.unmount();
  expect(signals.every((signal) => signal?.aborted)).toBe(true);
  await act(async () => pending.resolve());
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it("waits for a later combined source and reports media errors", async () => {
  const recording = {
    ...session("one"),
    chunks: [
      { ...audioChunk(0, 0, "ogg"), durationSeconds: 30 },
      audioChunk(0, 10, "ogg", "system"),
    ],
  };
  URL.createObjectURL = vi.fn(() => "blob:combined");
  URL.revokeObjectURL = vi.fn();
  const play = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  mountPlayback(recording, async () => new Response("audio"));
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Play combined call" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Start combined playback" }),
  );
  const [master, slave] = document.querySelectorAll("audio");
  expect(play).toHaveBeenCalledTimes(1);
  Object.defineProperties(master, {
    currentTime: { configurable: true, writable: true, value: 11 },
    paused: { configurable: true, value: false },
  });
  fireEvent.timeUpdate(master);
  expect(play).toHaveBeenCalledTimes(2);
  fireEvent.error(slave);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "One or more audio tracks could not start",
  );
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("refreshes pending recording status on focus without polling", async () => {
  const queued = {
    ...session("one"),
    job: { ...session("one").job, status: "queued" as const },
  };
  let detailCalls = 0;
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v1/companion/sessions")
        return Response.json({ sessions: [queued], cursor: null });
      detailCalls++;
      return Response.json(queued);
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );
  expect(
    await screen.findByRole("heading", { name: "Interview one" }),
  ).toBeVisible();
  await waitFor(() => expect(detailCalls).toBeGreaterThan(0));
  const initialDetailCalls = detailCalls;
  vi.useFakeTimers();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(detailCalls).toBe(initialDetailCalls);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(detailCalls).toBe(initialDetailCalls + 1);
});

it.each(["session details", "session list", "failed session details"])(
  "keeps confirmed cancellation when a stale %s response arrives",
  async (staleSource) => {
    const queued: RecordingSession = {
      ...session("one"),
      job: { ...session("one").job, status: "queued" },
    };
    const cancelled: RecordingSession = {
      ...queued,
      job: { ...queued.job, status: "cancelled" },
    };
    const stale = deferred<Response>();
    const fresh = deferred<Response>();
    const staleList = staleSource === "session list";
    let staleStarted = false;
    let listed = false;
    let didCancel = false;
    const api = new ApiClient({
      baseUrl: "https://savia.test",
      tokenSource: { getAccessToken: async () => "test" },
      fetcher: async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith("/cancel") && init?.method === "POST") {
          didCancel = true;
          return Response.json(cancelled);
        }
        if (path === "/v1/companion/sessions") {
          if (staleList && listed) {
            staleStarted = true;
            return stale.promise;
          }
          listed = true;
          return Response.json({ sessions: [queued], cursor: null });
        }
        if (!staleList && !staleStarted) {
          staleStarted = true;
          return stale.promise;
        }
        return didCancel ? fresh.promise : Response.json(queued);
      },
    });
    render(
      <StoreContextProvider value={memoryStore({ locale: "en" })}>
        <RecordingSessions api={api} />
      </StoreContextProvider>,
    );
    const user = userEvent.setup();
    const cancel = await screen.findByRole("button", {
      name: "Cancel processing",
    });
    if (staleList)
      await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(staleStarted).toBe(true));
    await user.click(cancel);
    const acknowledgment = "I accept that retrying may incur another charge.";
    expect(await screen.findByLabelText(acknowledgment)).toBeVisible();

    await act(async () => {
      stale.resolve(
        staleList
          ? Response.json({ sessions: [queued], cursor: null })
          : staleSource === "failed session details"
            ? Response.json(
                { error: { code: "STORAGE_UNAVAILABLE" } },
                { status: 503 },
              )
            : Response.json(queued),
      );
    });
    try {
      expect(screen.getByLabelText(acknowledgment)).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Cancel processing" }),
      ).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      await act(async () =>
        fresh.resolve(Response.json({ ...cancelled, name: "Updated detail" })),
      );
    }
    if (staleList)
      expect(
        await screen.findByRole("heading", { name: "Updated detail" }),
      ).toBeVisible();
  },
);

it("hides sessions from the prior API scope while the new list is loading", async () => {
  let oldListCalls = 0;
  let resolveOldRefresh!: (response: Response) => void;
  const oldApi = new ApiClient({
    baseUrl: "https://old.savia.test",
    tokenSource: { getAccessToken: async () => "old" },
    fetcher: async (input) => {
      if (new URL(String(input)).pathname !== "/v1/companion/sessions")
        return Response.json(session("old"));
      oldListCalls += 1;
      if (oldListCalls === 1)
        return Response.json({ sessions: [session("old")], cursor: null });
      return new Promise((resolve) => (resolveOldRefresh = resolve));
    },
  });
  const newApi = new ApiClient({
    baseUrl: "https://new.savia.test",
    tokenSource: { getAccessToken: async () => "new" },
    fetcher: async (input) =>
      new URL(String(input)).pathname === "/v1/companion/sessions"
        ? Response.json({ sessions: [session("new")], cursor: null })
        : Response.json(session("new")),
  });
  const store = memoryStore({ locale: "en" });
  const view = render(
    <StoreContextProvider value={store}>
      <RecordingSessions api={oldApi} />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();

  await screen.findByRole("heading", { name: "Interview old" });
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(oldListCalls).toBe(2));
  view.rerender(
    <StoreContextProvider value={store}>
      <RecordingSessions api={newApi} />
    </StoreContextProvider>,
  );

  expect(screen.queryAllByText("Interview old")).toHaveLength(0);
  await screen.findByRole("heading", { name: "Interview new" });
  resolveOldRefresh(
    Response.json({ sessions: [session("late-old")], cursor: null }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("heading", { name: "Interview new" }),
    ).toBeInTheDocument(),
  );
  expect(
    screen.queryByRole("heading", { name: "Interview late-old" }),
  ).toBeNull();
});

it("clears protected sessions on 403 and allows a retry", async () => {
  let listCalls = 0;
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input) => {
      if (new URL(String(input)).pathname === "/v1/companion/sessions") {
        listCalls += 1;
        if (listCalls === 2)
          return Response.json(
            { error: { message: "Denied" } },
            { status: 403 },
          );
        if (listCalls === 4)
          return Response.json(
            { error: { message: "Temporary network failure" } },
            { status: 503 },
          );
        return Response.json({ sessions: [session("private")], cursor: null });
      }
      return Response.json(session("private"));
    },
  });
  const user = userEvent.setup();
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );

  expect(
    await screen.findByRole("heading", { name: "Interview private" }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Refresh" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Unable to load recordings.",
  );
  expect(
    screen.queryByRole("heading", { name: "Interview private" }),
  ).toBeNull();
  expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();

  await user.click(screen.getByRole("button", { name: "Refresh" }));
  expect(
    await screen.findByRole("heading", { name: "Interview private" }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Unable to load recordings.",
  );
  expect(
    screen.getByRole("heading", { name: "Interview private" }),
  ).toBeVisible();
});

it("hides selected session details after a 403 and allows a retry", async () => {
  let denyDetail = false;
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v1/companion/sessions")
        return Response.json({ sessions: [session("private")], cursor: null });
      if (path === "/v1/companion/sessions/private") {
        if (denyDetail)
          return Response.json(
            { error: { message: "Details denied" } },
            { status: 403 },
          );
        return Response.json(session("private"));
      }
      return Response.json(session("private"));
    },
  });
  const user = userEvent.setup();
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );

  expect(await screen.findByTestId("recording-assistant")).toBeVisible();
  denyDetail = true;
  await user.click(screen.getByRole("button", { name: "Refresh" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Unable to load recordings.",
  );
  expect(screen.queryByTestId("recording-assistant")).toBeNull();
  denyDetail = false;
  await user.click(screen.getByRole("button", { name: /Interview private/ }));
  expect(await screen.findByTestId("recording-assistant")).toBeVisible();
});

it.each([403, 503])(
  "shows an initial %s sessions failure without claiming the list is empty",
  async (status) => {
    let listCalls = 0;
    const api = new ApiClient({
      baseUrl: "https://savia.test",
      tokenSource: { getAccessToken: async () => "test" },
      fetcher: async (input) => {
        if (new URL(String(input)).pathname !== "/v1/companion/sessions")
          return Response.json(session("one"));
        listCalls += 1;
        if (listCalls === 1)
          return Response.json(
            { error: { message: "List unavailable" } },
            { status },
          );
        return Response.json({ sessions: [], cursor: null });
      },
    });
    const user = userEvent.setup();
    render(
      <StoreContextProvider value={memoryStore({ locale: "en" })}>
        <RecordingSessions api={api} />
      </StoreContextProvider>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to load recordings.",
    );
    expect(
      screen.queryByRole("heading", { name: "No recording sessions yet" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(
      await screen.findByRole("heading", { name: "No recording sessions yet" }),
    ).toBeVisible();
  },
);

it("does not reuse an old successful sessions marker after changing API scopes", async () => {
  let firstListCalls = 0;
  let secondListCalls = 0;
  const firstApi = new ApiClient({
    baseUrl: "https://first.savia.test",
    tokenSource: { getAccessToken: async () => "first" },
    fetcher: async () => {
      firstListCalls += 1;
      if (firstListCalls === 1)
        return Response.json({ sessions: [], cursor: null });
      return Response.json(
        { error: { message: "First scope unavailable" } },
        { status: 503 },
      );
    },
  });
  const secondApi = new ApiClient({
    baseUrl: "https://second.savia.test",
    tokenSource: { getAccessToken: async () => "second" },
    fetcher: async () => {
      secondListCalls += 1;
      return Response.json(
        { error: { message: "Second scope unavailable" } },
        { status: 503 },
      );
    },
  });
  const store = memoryStore({ locale: "en" });
  const renderPage = (api: ApiClient) => (
    <StoreContextProvider value={store}>
      <RecordingSessions api={api} />
    </StoreContextProvider>
  );
  const view = render(renderPage(firstApi));
  expect(
    await screen.findByRole("heading", { name: "No recording sessions yet" }),
  ).toBeVisible();

  view.rerender(renderPage(secondApi));
  await waitFor(() => expect(secondListCalls).toBe(1));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Unable to load recordings.",
  );
  view.rerender(renderPage(firstApi));
  await waitFor(() => expect(firstListCalls).toBe(2));
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Unable to load recordings.",
  );
  expect(
    screen.queryByRole("heading", { name: "No recording sessions yet" }),
  ).toBeNull();
});

it("keeps retry acknowledgement for ambiguous processing and passes session context to chat", async () => {
  const submissions: { path: string; body: unknown }[] = [];
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (request.method === "GET" && path !== "/v1/companion/sessions")
        return Response.json(session(path.endsWith("/two") ? "two" : "one"));
      if (request.method === "GET")
        return Response.json({
          sessions: [session("one"), session("two")],
          cursor: null,
        });
      submissions.push({ path, body: await request.json() });
      return Response.json({
        ...session("one"),
        job: { ...session("one").job, status: "queued" },
      });
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  const generate = await screen.findByRole("button", {
    name: "Generate transcript and summary",
  });
  expect(generate).toBeDisabled();
  expect(screen.queryByText(/I agree to send audio/)).not.toBeInTheDocument();
  const assistant = await screen.findByTestId("recording-assistant");
  expect(assistant).toHaveAttribute("data-kind", "session");
  expect(assistant).toHaveAttribute("data-id", "one");
  expect(assistant).toHaveAttribute("data-title", "Interview one");
  await user.click(
    screen.getByLabelText("I accept that retrying may incur another charge."),
  );
  await user.selectOptions(
    screen.getByLabelText("Summary provider"),
    "companion-runner",
  );
  await user.selectOptions(
    screen.getByLabelText("Transcription provider"),
    "companion-runner",
  );
  await user.click(generate);
  expect(
    await screen.findByText(
      "You can close this page. Processing continues in Savia.",
    ),
  ).toBeVisible();
  expect(submissions).toEqual([
    {
      path: "/v1/companion/sessions/one/notes",
      body: {
        consent: true,
        retryAmbiguous: true,
        language: "es",
        provider: "companion-runner",
        transcriptionProvider: "companion-runner",
        retranscribe: false,
      },
    },
  ]);
  await user.click(screen.getByRole("button", { name: /Interview two/ }));
  expect(await screen.findByTestId("recording-assistant")).toHaveAttribute(
    "data-id",
    "two",
  );
});

it("requires acknowledgement to switch transcript language", async () => {
  const submissions: { path: string; body: unknown }[] = [];
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (request.method === "GET")
        return Response.json(
          path === "/v1/companion/sessions"
            ? { sessions: [session("one")], cursor: null }
            : session("one"),
        );
      submissions.push({ path, body: await request.json() });
      return Response.json({
        ...session("one"),
        job: { ...session("one").job, status: "queued" },
      });
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  const generate = await screen.findByRole("button", {
    name: "Generate transcript and summary",
  });
  await user.click(
    screen.getByLabelText("I accept that retrying may incur another charge."),
  );
  const language = screen.getByLabelText("Transcript language");
  await user.selectOptions(language, "en");
  expect(
    screen.getByText(
      "Switching language replaces the saved transcript and summary. Provider usage may be billed again.",
    ),
  ).toBeVisible();
  expect(generate).toBeDisabled();
  await user.click(
    screen.getByLabelText("I understand saved results will be replaced."),
  );
  await user.click(generate);
  expect(await screen.findByText(/^Queued/)).toBeVisible();
  expect(submissions).toEqual([
    {
      path: "/v1/companion/sessions/one/notes",
      body: {
        consent: true,
        retryAmbiguous: true,
        language: "en",
        provider: "openrouter",
        retranscribe: true,
      },
    },
  ]);
});

it("downloads original chunks as a ZIP without loading inline audio", async () => {
  const withChunks: RecordingSession = {
    ...session("full"),
    chunks: [
      {
        source: "microphone",
        sequence: 0,
        startSeconds: 0,
        durationSeconds: 30,
        bytes: 4,
        format: "ogg",
      },
      {
        source: "microphone",
        sequence: 1,
        startSeconds: 30,
        durationSeconds: 30,
        bytes: 4,
        format: "ogg",
      },
    ],
    job: {
      ...session("full").job,
      status: "complete",
      completedChunks: 2,
      totalChunks: 2,
      summary: {
        summary: "All good.",
        decisions: [],
        actions: [],
        openQuestions: [],
      },
    },
  };
  const requested: string[] = [];
  URL.createObjectURL = vi.fn(
    () => "blob:full-audio",
  ) as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL;
  // The list and detail endpoints return the session with chunks.
  const fetchingApi = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input) => {
      const url = new URL(String(input));
      requested.push(`${url.pathname}${url.search}`);
      if (url.pathname === "/v1/companion/sessions")
        return Response.json({ sessions: [withChunks], cursor: null });
      if (url.pathname.endsWith("/audio"))
        return new Response("full-audio-bytes", {
          headers: { "content-type": "audio/ogg" },
        });
      if (url.pathname.includes("/chunks/"))
        return new Response("part-audio-bytes", {
          headers: { "content-type": "audio/ogg" },
        });
      return Response.json(withChunks);
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={fetchingApi} />
    </StoreContextProvider>,
  );
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", {
      name: "Download original audio (ZIP)",
    }),
  );
  await waitFor(() =>
    expect(downloads).toEqual(["savia-full-original-audio.zip"]),
  );
  expect(requested).toContain(
    "/v1/companion/sessions/full/chunks/microphone/0",
  );
  expect(requested).toContain(
    "/v1/companion/sessions/full/chunks/microphone/1",
  );
  expect(requested.some((path) => path.includes("/audio?"))).toBe(false);
  expect(screen.queryByText("Full audio")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Play meeting" })).toBeVisible();
  expect(
    screen.getByRole("slider", { name: "Playback position" }),
  ).toBeVisible();
  expect(document.querySelector("audio")).toBeNull();
});

it("shows download progress, prevents duplicate downloads and lets users retry failures", async () => {
  const recorded: RecordingSession = {
    ...session("retry"),
    chunks: [
      {
        source: "microphone",
        sequence: 0,
        startSeconds: 0,
        durationSeconds: 30,
        bytes: 4,
        format: "ogg",
      },
    ],
  };
  let resolveChunk!: (response: Response) => void;
  let attempts = 0;
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v1/companion/sessions")
        return Response.json({ sessions: [recorded], cursor: null });
      if (path.includes("/chunks/")) {
        attempts++;
        if (attempts === 1)
          return new Promise<Response>((resolve) => {
            resolveChunk = resolve;
          });
        return new Response("original");
      }
      return Response.json(recorded);
    },
  });
  URL.createObjectURL = vi.fn(() => "blob:zip");
  URL.revokeObjectURL = vi.fn();
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", {
      name: "Download original audio (ZIP)",
    }),
  );
  expect(
    screen.getByRole("button", { name: "Preparing audio ZIP…" }),
  ).toBeDisabled();
  expect(
    screen.getByText("Preparing audio ZIP…", { selector: "p" }),
  ).toHaveAttribute("role", "status");
  resolveChunk(new Response("unavailable", { status: 500 }));
  expect(
    await screen.findByText("Unable to download original audio. Try again."),
  ).toHaveAttribute("role", "alert");
  expect(click).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("button", { name: "Download original audio (ZIP)" }),
  );
  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(attempts).toBe(2);
  expect(
    screen.queryByText("Unable to download original audio. Try again."),
  ).not.toBeInTheDocument();
});

it("plays microphone and system audio together as one combined call", async () => {
  const twoSources: RecordingSession = {
    ...session("mixed"),
    chunks: [
      {
        source: "microphone",
        sequence: 0,
        startSeconds: 0,
        durationSeconds: 30,
        bytes: 4,
        format: "ogg",
      },
      {
        source: "system",
        sequence: 0,
        startSeconds: 0,
        durationSeconds: 30,
        bytes: 4,
        format: "ogg",
      },
    ],
    job: {
      ...session("mixed").job,
      status: "complete",
      completedChunks: 2,
      totalChunks: 2,
      summary: {
        summary: "All good.",
        decisions: [],
        actions: [],
        openQuestions: [],
      },
    },
  };
  const requested: string[] = [];
  URL.createObjectURL = vi.fn(
    () => "blob:mixed-audio",
  ) as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL;
  const fetchingApi = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input) => {
      const url = new URL(String(input));
      requested.push(`${url.pathname}${url.search}`);
      if (url.pathname === "/v1/companion/sessions")
        return Response.json({ sessions: [twoSources], cursor: null });
      if (url.pathname.endsWith("/audio"))
        return new Response("full-audio-bytes", {
          headers: { "content-type": "audio/ogg" },
        });
      return Response.json(twoSources);
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={fetchingApi} />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Play combined call" }),
  );
  expect(requested).toContain(
    "/v1/companion/sessions/mixed/audio?source=microphone",
  );
  expect(requested).toContain(
    "/v1/companion/sessions/mixed/audio?source=system",
  );
  await screen.findByText("Microphone and system audio, played together.");
  expect(document.querySelectorAll("audio")).toHaveLength(2);
  const play = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  await user.click(
    screen.getByRole("button", { name: "Start combined playback" }),
  );
  expect(play).toHaveBeenCalledTimes(2);

  play.mockRejectedValueOnce(new Error("Playback was blocked"));
  await user.click(
    screen.getByRole("button", { name: "Start combined playback" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "One or more audio tracks could not start",
  );
});

it("masters the combined call from the longest source timeline", async () => {
  const uneven: RecordingSession = {
    ...session("uneven"),
    chunks: [
      {
        source: "microphone",
        sequence: 0,
        startSeconds: 0,
        durationSeconds: 30,
        bytes: 9,
        format: "ogg",
      },
      {
        source: "system",
        sequence: 0,
        startSeconds: 0,
        durationSeconds: 60,
        bytes: 22,
        format: "ogg",
      },
    ],
    job: {
      ...session("uneven").job,
      status: "complete",
      completedChunks: 2,
      totalChunks: 2,
      summary: {
        summary: "All good.",
        decisions: [],
        actions: [],
        openQuestions: [],
      },
    },
  };
  URL.createObjectURL = ((blob: Blob) =>
    `blob:${blob.size}`) as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL;
  const fetchingApi = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/companion/sessions")
        return Response.json({ sessions: [uneven], cursor: null });
      if (url.pathname.endsWith("/audio")) {
        const body =
          url.searchParams.get("source") === "system"
            ? "system-audio-bytes-long"
            : "mic-bytes";
        return new Response(body, {
          headers: { "content-type": "audio/ogg" },
        });
      }
      return Response.json(uneven);
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={fetchingApi} />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Play combined call" }),
  );
  await screen.findByText("Microphone and system audio, played together.");
  expect(document.querySelector("audio[controls]")).toHaveAttribute(
    "src",
    "blob:23",
  );
  const play = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  await user.click(
    screen.getByRole("button", { name: "Start combined playback" }),
  );
  const [master, microphone] = document.querySelectorAll("audio");
  Object.defineProperties(master, {
    paused: { configurable: true, writable: true, value: false },
    currentTime: { configurable: true, writable: true, value: 40 },
  });
  Object.defineProperties(microphone, {
    paused: { configurable: true, writable: true, value: true },
    ended: { configurable: true, value: true },
    duration: { configurable: true, value: 30 },
    currentTime: { configurable: true, writable: true, value: 30 },
  });

  fireEvent.timeUpdate(master);

  expect(play).toHaveBeenCalledTimes(2);

  master.currentTime = 10;
  fireEvent.timeUpdate(master);
  expect(play).toHaveBeenCalledTimes(3);
});

it("offers original ZIP download for mobile M4A without loading a player", async () => {
  const mobile: RecordingSession = {
    ...session("mobile"),
    chunks: [
      {
        source: "microphone",
        sequence: 0,
        startSeconds: 0,
        durationSeconds: 30,
        bytes: 4,
        format: "m4a",
      },
    ],
    job: {
      ...session("mobile").job,
      status: "complete",
      completedChunks: 1,
      totalChunks: 1,
      summary: {
        summary: "All good.",
        decisions: [],
        actions: [],
        openQuestions: [],
      },
    },
  };
  const requested: string[] = [];
  URL.createObjectURL = vi.fn(
    () => "blob:segment-audio",
  ) as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL;
  const fetchingApi = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input) => {
      const url = new URL(String(input));
      requested.push(`${url.pathname}${url.search}`);
      if (url.pathname === "/v1/companion/sessions")
        return Response.json({ sessions: [mobile], cursor: null });
      if (url.pathname.includes("/chunks/"))
        return new Response("segment-bytes", {
          headers: { "content-type": "audio/mp4" },
        });
      return Response.json(mobile);
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={fetchingApi} />
    </StoreContextProvider>,
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await userEvent.setup().click(
    await screen.findByRole("button", {
      name: "Download original audio (ZIP)",
    }),
  );
  await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
  expect(screen.queryByLabelText("Listen from")).not.toBeInTheDocument();
  expect(requested).toContain(
    "/v1/companion/sessions/mobile/chunks/microphone/0",
  );
  expect(document.querySelectorAll("audio")).toHaveLength(0);
  expect(
    screen.getByRole("button", { name: "Play audio segments" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Play combined call" }),
  ).not.toBeInTheDocument();
});

it("deletes a session after confirmation and removes it from the list", async () => {
  const deleted: string[] = [];
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (request.method === "DELETE") {
        deleted.push(path);
        return new Response(null, { status: 204 });
      }
      return Response.json(
        path === "/v1/companion/sessions"
          ? { sessions: [session("one")], cursor: null }
          : session("one"),
      );
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Delete session" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Delete permanently" }),
  );
  expect(deleted).toEqual(["/v1/companion/sessions/one"]);
  expect(await screen.findByText("No recording sessions yet")).toBeVisible();
});

it("finishes a deletion retry when the first response was lost", async () => {
  let deleteAttempts = 0;
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (request.method === "DELETE") {
        if (++deleteAttempts === 1)
          throw new TypeError("Connection interrupted");
        return Response.json(
          {
            error: { code: "SESSION_NOT_FOUND", message: "Session not found." },
          },
          { status: 404 },
        );
      }
      return Response.json(
        path === "/v1/companion/sessions"
          ? { sessions: [session("one")], cursor: null }
          : session("one"),
      );
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Delete session" }),
  );
  await user.click(screen.getByRole("button", { name: "Delete permanently" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Unable to delete this session",
  );

  await user.click(screen.getByRole("button", { name: "Delete permanently" }));

  expect(await screen.findByText("No recording sessions yet")).toBeVisible();
  expect(deleteAttempts).toBe(2);
});

it.each(["deletion", "refresh"])(
  "keeps the refreshed list accurate when the %s finishes first",
  async (first) => {
    const refresh = deferred<Response>();
    const deletion = deferred<Response>();
    let listRequests = 0;
    let deletionStarted = false;
    const api = new ApiClient({
      baseUrl: "https://savia.test",
      tokenSource: { getAccessToken: async () => "test" },
      fetcher: async (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        if (request.method === "DELETE") {
          deletionStarted = true;
          expect(path).toBe("/v1/companion/sessions/one");
          return deletion.promise;
        }
        if (path === "/v1/companion/sessions") {
          if (++listRequests === 1)
            return Response.json({
              sessions: [session("one"), session("two")],
              cursor: null,
            });
          return refresh.promise;
        }
        return Response.json(session(path.split("/").at(-1)!));
      },
    });
    render(
      <StoreContextProvider value={memoryStore({ locale: "en" })}>
        <RecordingSessions api={api} />
      </StoreContextProvider>,
    );
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "Interview one" });
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(listRequests).toBe(2));
    await user.click(screen.getByRole("button", { name: "Delete session" }));
    await user.click(
      screen.getByRole("button", { name: "Delete permanently" }),
    );
    await waitFor(() => expect(deletionStarted).toBe(true));

    const finishRefresh = () =>
      act(async () =>
        refresh.resolve(
          Response.json({
            sessions: [session("one"), session("two"), session("three")],
            cursor: null,
          }),
        ),
      );
    const finishDeletion = () =>
      act(async () => deletion.resolve(new Response(null, { status: 204 })));

    if (first === "deletion") {
      await finishDeletion();
      await finishRefresh();
    } else {
      await finishRefresh();
      expect(screen.getByText("Interview three")).toBeInTheDocument();
      await finishDeletion();
    }

    expect(screen.queryByRole("button", { name: /Interview one/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: /Interview three/ }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Interview two" }),
    ).toBeVisible();
  },
);

it("can load a recording after an empty page of deleted sessions", async () => {
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input) => {
      const url = new URL(String(input));
      if (url.pathname !== "/v1/companion/sessions")
        return Response.json(session("one"));
      return Response.json(
        url.searchParams.has("cursor")
          ? { sessions: [session("one")], cursor: null }
          : { sessions: [], cursor: "next-page" },
      );
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );

  await userEvent
    .setup()
    .click(await screen.findByRole("button", { name: "Load more" }));

  expect(
    await screen.findByRole("heading", { name: "Interview one" }),
  ).toBeVisible();
});

it("opens the desktop review link directly on recording sessions", async () => {
  const { MemoryRouter } = await import("react-router-dom");
  const { CompanionRecordingsPage } = await import("./recordings-page");
  const paths: string[] = [];
  const apiClient = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input) => {
      paths.push(new URL(String(input)).pathname);
      return Response.json({ sessions: [], cursor: null });
    },
  });
  render(
    <MemoryRouter initialEntries={["/companion-recordings?tab=sessions"]}>
      <StoreContextProvider value={memoryStore({ locale: "en" })}>
        <CompanionRecordingsPage services={{ apiClient }} />
      </StoreContextProvider>
    </MemoryRouter>,
  );
  expect(await screen.findByText("No recording sessions yet")).toBeVisible();
  expect(paths).toEqual(["/v1/companion/sessions"]);
});

it("renames a session from its detail header", async () => {
  const patched: { path: string; method: string; body: unknown }[] = [];
  let name = "Interview one";
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (request.method === "GET")
        return Response.json(
          path === "/v1/companion/sessions"
            ? { sessions: [{ ...session("one"), name }], cursor: null }
            : { ...session("one"), name },
        );
      if (request.method === "PATCH") {
        const body = (await request.json()) as { name: string };
        name = body.name;
        patched.push({ path, method: "PATCH", body });
        return Response.json({ id: "one", name });
      }
      return Response.json({ ...session("one"), name });
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Rename session" }),
  );
  const field = screen.getByLabelText("Session name");
  await user.clear(field);
  await user.type(field, "Budget review");
  await user.click(screen.getByRole("button", { name: "Save name" }));
  expect(
    await screen.findByRole("heading", { name: "Budget review" }),
  ).toBeVisible();
  expect(patched).toEqual([
    {
      path: "/v1/companion/sessions/one",
      method: "PATCH",
      body: { name: "Budget review" },
    },
  ]);
});

it("publishes a completed rename after switching sessions and ignores stale list refreshes", async () => {
  const rename = deferred<Response>();
  const staleList = deferred<Response>();
  let firstList = true;
  let listRequests = 0;
  let oneName = "Interview one";
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (request.method === "PATCH") {
        const body = (await request.json()) as { name: string };
        return rename.promise.then((response) => {
          oneName = body.name;
          return response;
        });
      }
      if (request.method === "GET" && path === "/v1/companion/sessions") {
        listRequests++;
        if (firstList) {
          firstList = false;
          return Response.json({
            sessions: [session("one"), session("two")],
            cursor: null,
          });
        }
        return staleList.promise;
      }
      return Response.json({
        ...session(path.endsWith("/two") ? "two" : "one"),
        name: path.endsWith("/two") ? "Interview two" : oneName,
      });
    },
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingSessions api={api} />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Rename session" }),
  );
  const field = screen.getByLabelText("Session name");
  await user.clear(field);
  await user.type(field, "Budget review");
  await user.click(screen.getByRole("button", { name: "Save name" }));

  await user.click(
    await screen.findByRole("button", { name: /Interview two/ }),
  );
  expect(
    await screen.findByRole("heading", { name: "Interview two" }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(listRequests).toBe(2));

  await act(async () =>
    rename.resolve(Response.json({ ...session("one"), name: "Budget review" })),
  );
  expect(
    await screen.findByRole("button", { name: /Budget review/ }),
  ).toBeVisible();
  expect(screen.getByRole("heading", { name: "Interview two" })).toBeVisible();

  await act(async () =>
    staleList.resolve(
      Response.json({
        sessions: [session("one"), session("two"), session("three")],
        cursor: null,
      }),
    ),
  );
  expect(screen.getByRole("button", { name: /Budget review/ })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Interview two" })).toBeVisible();
  expect(screen.getByRole("button", { name: /Interview three/ })).toBeVisible();
});

it.each(["client", "principal"])(
  "does not publish a rename after changing %s scope",
  async (change) => {
    const rename = deferred<Response>();
    let renameStarted = false;
    let changedPrincipal = false;
    const newSession = { ...session("one"), name: "New account session" };
    const accountResponse = (path: string) =>
      Response.json(
        path === "/v1/companion/sessions"
          ? { sessions: [newSession], cursor: null }
          : newSession,
      );
    const oldApi = new ApiClient({
      baseUrl: "https://old.savia.test",
      tokenSource: { getAccessToken: async () => "old" },
      fetcher: async (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        if (changedPrincipal) return accountResponse(path);
        if (request.method === "PATCH") {
          renameStarted = true;
          return rename.promise;
        }
        if (path === "/v1/companion/sessions")
          return Response.json({ sessions: [session("one")], cursor: null });
        return Response.json(session("one"));
      },
    });
    const newApi = new ApiClient({
      baseUrl: "https://new.savia.test",
      tokenSource: { getAccessToken: async () => "new" },
      fetcher: async (input) =>
        accountResponse(new URL(String(input)).pathname),
    });
    const store = memoryStore({ locale: "en" });
    const view = render(
      <StoreContextProvider value={store}>
        <RecordingSessions api={oldApi} />
      </StoreContextProvider>,
    );
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Rename session" }),
    );
    const field = screen.getByLabelText("Session name");
    await user.clear(field);
    await user.type(field, "Old account rename");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(renameStarted).toBe(true));

    if (change === "principal") {
      changedPrincipal = true;
      act(() => rotateSessionScope("principal-change"));
    } else {
      view.rerender(
        <StoreContextProvider value={store}>
          <RecordingSessions api={newApi} />
        </StoreContextProvider>,
      );
    }
    expect(
      await screen.findByRole("button", { name: /New account session/ }),
    ).toBeVisible();
    await act(async () =>
      rename.resolve(
        Response.json({ ...session("one"), name: "Old account rename" }),
      ),
    );
    expect(
      screen.getByRole("button", { name: /New account session/ }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Old account rename/ }),
    ).toBeNull();
  },
);
