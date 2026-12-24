import { act, render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StoreContextProvider, memoryStore, useLocaleState } from "ra-core";
import { ApiClientError } from "@/api/api-client";
import { beginLogout, resumeSessionReads } from "@/auth/logout-progress";
import { rotateSessionScope } from "@/auth/session-scope";
import { CompanionRecordingsPage } from "./recordings-page";
import type { CompanionRecordingsClient } from "./client";
import { startMicCapture } from "./mic-capture";
vi.mock("./mic-capture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mic-capture")>()),
  startMicCapture: vi.fn(),
}));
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
const recording = {
  id: "one",
  source: "system",
  durationSeconds: 10,
  bytes: 40000,
  createdAt: "2026-10-01T12:00:00Z",
  format: "ogg",
  sha256: "hash",
};
const result = {
  transcript: { text: "A real returned transcript" },
  summary: {
    summary: "Backend saved notes",
    decisions: ["Ship"],
    actions: [],
    openQuestions: [],
  },
};
const mockClient = () => ({
  list: vi.fn().mockResolvedValue({ recordings: [recording], cursor: null }),
  audio: vi.fn().mockResolvedValue(new Blob(["ogg"], { type: "audio/ogg" })),
  notes: vi.fn().mockResolvedValue({ transcript: null, summary: null }),
  generate: vi.fn().mockResolvedValue(result),
  remove: vi.fn().mockResolvedValue(undefined),
});
const googleDrive = {
  provider: "google_drive" as const,
  label: "Google Drive",
  connectionVersion: "drive-version-one",
};
beforeEach(() => {
  URL.createObjectURL = vi.fn().mockReturnValue("blob:private-audio");
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);
function LocaleButton({ locale, label }: { locale: string; label: string }) {
  const [, setLocale] = useLocaleState();
  return <button onClick={() => setLocale(locale)}>{label}</button>;
}
function show(client: ReturnType<typeof mockClient>) {
  const store = memoryStore({ locale: "en" });
  const page = (recordingsClient: ReturnType<typeof mockClient>) => (
    <StoreContextProvider value={store}>
      <>
        <LocaleButton locale="es" label="Español" />
        <CompanionRecordingsPage
          client={recordingsClient as unknown as CompanionRecordingsClient}
        />
      </>
    </StoreContextProvider>
  );
  const view = render(page(client));
  return {
    ...view,
    replaceClient: (replacement: ReturnType<typeof mockClient>) =>
      view.rerender(page(replacement)),
  };
}

async function startRecording(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("heading", { name: "System audio" });
  await user.click(screen.getByRole("button", { name: "Record audio" }));
  await user.click(
    screen.getByLabelText("I have permission to record this audio."),
  );
  await user.click(screen.getByRole("button", { name: "Start recording" }));
}

it("starts processing without a routine consent checkbox and restores saved notes", async () => {
  const client = mockClient(),
    user = userEvent.setup();
  const view = show(client);
  const generate = await screen.findByRole("button", {
    name: "Generate summary",
  });
  await waitFor(() =>
    expect(client.audio).toHaveBeenCalledWith("one", expect.any(AbortSignal)),
  );
  expect(generate).toBeEnabled();
  expect(client.generate).not.toHaveBeenCalled();
  await user.click(generate);
  expect(await screen.findByText("Backend saved notes")).toBeVisible();
  const assistant = await screen.findByTestId("recording-assistant");
  expect(assistant).toHaveAttribute("data-kind", "recording");
  expect(assistant).toHaveAttribute("data-id", "one");
  expect(assistant).toHaveAttribute("data-title", "System audio");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(client.generate).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:private-audio");
  client.notes.mockResolvedValue(result);
  show(client);
  expect(await screen.findByText("Backend saved notes")).toBeVisible();
  expect(client.generate).toHaveBeenCalledTimes(1);
});

it("shows when another request is processing the recording and allows retry", async () => {
  const client = mockClient();
  client.generate.mockRejectedValueOnce(
    new ApiClientError(409, "PROCESSING_CONFLICT", "Recording is busy."),
  );
  const user = userEvent.setup();
  show(client);
  const generate = await screen.findByRole("button", {
    name: "Generate summary",
  });
  await user.click(generate);
  expect(
    await screen.findByText(
      "Another request is using this recording. Try again shortly.",
    ),
  ).toBeVisible();
  expect(generate).toBeEnabled();
  await user.click(generate);
  expect(await screen.findByText("Backend saved notes")).toBeVisible();
});

it("submits an explicitly selected transcription provider without changing summary provider", async () => {
  const client = mockClient();
  const user = userEvent.setup();
  show(client);

  const transcriptionProvider = await screen.findByLabelText(
    "Transcription provider",
  );
  await waitFor(() => expect(transcriptionProvider).toBeEnabled());
  await user.selectOptions(transcriptionProvider, "companion-runner");
  expect(transcriptionProvider).toHaveValue("companion-runner");
  await user.click(screen.getByRole("button", { name: "Generate summary" }));

  await waitFor(() =>
    expect(client.generate).toHaveBeenCalledWith(
      "one",
      "auto",
      false,
      "openrouter",
      "companion-runner",
    ),
  );
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
});

it("shows safe provider diagnostics and recovers a transcript after summary processing fails", async () => {
  const client = mockClient();
  client.generate.mockRejectedValue(
    new ApiClientError(
      502,
      "PROVIDER_REQUEST_FAILED",
      "Provider request failed",
      {
        error: {
          code: "PROVIDER_REQUEST_FAILED",
          message: "Provider request failed",
          providerOperation: "summary",
          upstreamStatus: 429,
        },
      },
    ),
  );
  client.notes.mockResolvedValue({
    transcript: {
      text: "A transcript persisted before summary generation failed.",
      source: "system",
      model: "openai/whisper-large-v3",
      durationSeconds: 10,
    },
    summary: null,
  });
  const user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Generate summary" }),
  );

  expect(
    await screen.findByText(
      "Summary provider returned HTTP 429. Check provider usage before trying again.",
    ),
  ).toBeVisible();
  expect(
    await screen.findByText(
      "A transcript persisted before summary generation failed.",
    ),
  ).toBeInTheDocument();
  expect(client.notes).toHaveBeenCalledWith("one");
  expect(
    screen.queryByLabelText("I understand saved results will be replaced."),
  ).not.toBeInTheDocument();
  await user.selectOptions(
    screen.getByLabelText("Summary provider"),
    "companion-runner",
  );
  await user.click(screen.getByRole("button", { name: "Generate summary" }));
  expect(client.generate).toHaveBeenNthCalledWith(
    2,
    "one",
    "auto",
    false,
    "companion-runner",
  );
  await user.click(screen.getByRole("button", { name: "Español" }));
  expect(
    await screen.findByText(
      "El proveedor de resúmenes respondió HTTP 429. Revisa el consumo del proveedor antes de reintentar.",
    ),
  ).toBeVisible();
});

it("keeps the saved language selector available and asks consent only to change it", async () => {
  const client = mockClient();
  client.notes.mockResolvedValue({ ...result, language: "pt" });
  client.generate.mockResolvedValue({ ...result, language: "en" });
  const user = userEvent.setup();
  show(client);

  const language = await screen.findByLabelText("Transcript language");
  await waitFor(() => {
    expect(language).toBeEnabled();
    expect(language).toHaveValue("pt");
  });
  expect(
    screen.queryByLabelText("I understand saved results will be replaced."),
  ).not.toBeInTheDocument();

  await user.selectOptions(language, "en");
  const consent = await screen.findByLabelText(
    "I understand saved results will be replaced.",
  );
  const generate = screen.getByRole("button", { name: "Generate summary" });
  expect(generate).toBeDisabled();
  await user.click(consent);
  expect(generate).toBeEnabled();
  await user.click(generate);
  await waitFor(() =>
    expect(client.generate).toHaveBeenCalledWith(
      "one",
      "en",
      true,
      "openrouter",
    ),
  );
});

it("shows a saved language outside the preset list instead of displaying Automatic", async () => {
  const client = mockClient();
  client.notes.mockResolvedValue({ ...result, language: "zh" });
  show(client);

  const language = await screen.findByLabelText("Transcript language");
  await waitFor(() => {
    expect(language).toBeEnabled();
    expect(language).toHaveValue("zh");
  });
  expect(screen.getByRole("option", { name: /zh/ })).toBeInTheDocument();
});

it("keeps language changes disabled while saved notes are loading", async () => {
  const client = mockClient();
  let resolveNotes!: (notes: any) => void;
  client.notes.mockImplementation(
    () => new Promise((resolve) => (resolveNotes = resolve)),
  );
  show(client);

  const language = await screen.findByLabelText("Transcript language");
  expect(language).toBeDisabled();
  resolveNotes({ ...result, language: "zh" });
  await waitFor(() => {
    expect(language).toBeEnabled();
    expect(language).toHaveValue("zh");
  });
});

it("ignores unrecognized provider diagnostic values", async () => {
  const client = mockClient();
  client.generate.mockRejectedValue(
    new ApiClientError(
      502,
      "PROVIDER_REQUEST_FAILED",
      "Provider request failed",
      {
        error: {
          code: "PROVIDER_REQUEST_FAILED",
          message: "Provider request failed",
          providerOperation: "transcription\nprivate detail",
          upstreamStatus: "429 private detail",
        },
      },
    ),
  );
  client.notes.mockResolvedValue({ transcript: null, summary: null });
  const user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Generate summary" }),
  );

  expect(
    await screen.findByText(
      "Processing failed. Check provider usage before trying again.",
    ),
  ).toBeVisible();
  expect(screen.queryByText(/private detail/)).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Español" }));
  expect(
    await screen.findByText(
      "El procesamiento falló. Revisa el consumo del proveedor antes de reintentar.",
    ),
  ).toBeVisible();
  expect(client.generate).toHaveBeenCalledTimes(1);
});
it("exposes an empty state without fictional samples", async () => {
  const client = mockClient();
  client.list.mockResolvedValue({ recordings: [], cursor: null });
  show(client);
  expect(await screen.findByText("No recordings yet")).toBeVisible();
  expect(client.audio).not.toHaveBeenCalled();
});

it("hides the previous account list immediately and ignores its late refresh", async () => {
  let resolveOldRefresh!: (value: {
    recordings: (typeof recording)[];
    cursor: null;
  }) => void;
  const oldClient = mockClient();
  const oldRecording = { ...recording, name: "Old account recording" };
  oldClient.list
    .mockResolvedValueOnce({ recordings: [oldRecording], cursor: null })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOldRefresh = resolve;
        }),
    );
  const newClient = mockClient();
  newClient.list.mockResolvedValue({
    recordings: [{ ...recording, id: "new", name: "New account recording" }],
    cursor: null,
  });
  const store = memoryStore({ locale: "en" });
  const view = render(
    <StoreContextProvider value={store}>
      <CompanionRecordingsPage
        client={oldClient as unknown as CompanionRecordingsClient}
      />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();

  await screen.findByRole("button", { name: /Old account recording/ });
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(oldClient.list).toHaveBeenCalledTimes(2));

  view.rerender(
    <StoreContextProvider value={store}>
      <CompanionRecordingsPage
        client={newClient as unknown as CompanionRecordingsClient}
      />
    </StoreContextProvider>,
  );

  expect(screen.queryAllByText("Old account recording")).toHaveLength(0);
  await screen.findByRole("button", { name: /New account recording/ });
  const lateRecording = {
    ...recording,
    name: "Late old account recording",
  };
  resolveOldRefresh({
    recordings: [lateRecording],
    cursor: null,
  });
  await waitFor(() =>
    expect(
      screen.queryAllByText("New account recording").length,
    ).toBeGreaterThan(0),
  );
  expect(
    screen.queryByText("Late old account recording"),
  ).not.toBeInTheDocument();
});

it("ignores a late notes generation after switching recording clients", async () => {
  let finishGenerate!: (value: typeof result) => void;
  const oldClient = mockClient();
  oldClient.generate.mockImplementation(
    () => new Promise((resolve) => (finishGenerate = resolve)),
  );
  const newClient = mockClient();
  newClient.list.mockResolvedValue({
    recordings: [{ ...recording, id: "new", name: "New workspace recording" }],
    cursor: null,
  });
  newClient.notes.mockResolvedValue({
    transcript: null,
    summary: {
      summary: "New workspace notes",
      decisions: [],
      actions: [],
      openQuestions: [],
    },
  });
  const store = memoryStore({ locale: "en" });
  const view = render(
    <StoreContextProvider value={store}>
      <CompanionRecordingsPage
        client={oldClient as unknown as CompanionRecordingsClient}
      />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Generate summary" }),
  );
  await waitFor(() => expect(oldClient.generate).toHaveBeenCalledOnce());

  view.rerender(
    <StoreContextProvider value={store}>
      <CompanionRecordingsPage
        client={newClient as unknown as CompanionRecordingsClient}
      />
    </StoreContextProvider>,
  );
  expect(await screen.findByText("New workspace notes")).toBeVisible();

  await act(async () => finishGenerate(result));
  expect(screen.getByText("New workspace notes")).toBeVisible();
  expect(screen.queryByText("Backend saved notes")).not.toBeInTheDocument();
});

it("ignores a late deletion after switching recording clients", async () => {
  let finishDelete!: () => void;
  const oldClient = mockClient();
  oldClient.remove.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishDelete = resolve;
      }),
  );
  const newClient = mockClient();
  newClient.list.mockResolvedValue({
    recordings: [{ ...recording, id: "new", name: "New workspace recording" }],
    cursor: null,
  });
  const store = memoryStore({ locale: "en" });
  const view = render(
    <StoreContextProvider value={store}>
      <CompanionRecordingsPage
        client={oldClient as unknown as CompanionRecordingsClient}
      />
    </StoreContextProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Delete recording" }),
  );
  await user.click(screen.getByRole("button", { name: "Delete permanently" }));
  await waitFor(() => expect(oldClient.remove).toHaveBeenCalledOnce());

  view.rerender(
    <StoreContextProvider value={store}>
      <CompanionRecordingsPage
        client={newClient as unknown as CompanionRecordingsClient}
      />
    </StoreContextProvider>,
  );
  expect(
    await screen.findByRole("button", { name: /New workspace recording/ }),
  ).toBeVisible();

  await act(async () => finishDelete());
  expect(
    screen.getByRole("button", { name: /New workspace recording/ }),
  ).toBeVisible();
});

it("clears protected recordings on 403 and lets the user retry", async () => {
  const client = mockClient();
  client.list
    .mockResolvedValueOnce({ recordings: [recording], cursor: null })
    .mockRejectedValueOnce(new ApiClientError(403, "forbidden", "Denied"))
    .mockResolvedValueOnce({ recordings: [recording], cursor: null })
    .mockRejectedValueOnce(
      new ApiClientError(503, "unavailable", "Temporary network failure"),
    );
  const user = userEvent.setup();
  show(client);

  await screen.findByRole("button", { name: /System audio/ });
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Denied");
  expect(screen.queryByRole("button", { name: /System audio/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();

  await user.click(screen.getByRole("button", { name: "Refresh" }));
  expect(
    await screen.findByRole("button", { name: /System audio/ }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Temporary network failure",
  );
  expect(screen.getByRole("button", { name: /System audio/ })).toBeVisible();
});

it("hides selected detail data when its media or notes read is denied", async () => {
  const client = mockClient();
  const savedNotes = {
    transcript: {
      text: "Private saved transcript",
      source: "system" as const,
      model: "fixture",
      durationSeconds: 10,
    },
    summary: null,
  };
  client.notes.mockResolvedValue(savedNotes);
  const user = userEvent.setup();
  show(client);

  expect(await screen.findByTestId("recording-assistant")).toBeVisible();
  client.audio.mockRejectedValueOnce(
    new ApiClientError(403, "forbidden", "Audio denied"),
  );
  client.notes.mockResolvedValueOnce(savedNotes);
  await user.click(screen.getByRole("button", { name: "Refresh" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Audio denied");
  expect(screen.queryByTestId("recording-assistant")).toBeNull();
  expect(screen.getByRole("button", { name: /System audio/ })).toBeVisible();
});

it.each(["recordings client", "authenticated session"])(
  "stops microphone capture after the %s changes",
  async (boundary) => {
    const cancel = vi.fn();
    vi.mocked(startMicCapture).mockResolvedValueOnce({
      cancel,
      stop: vi.fn(),
      setPaused: vi.fn(),
      maximumSeconds: 600,
    });
    const client = mockClient();
    const view = show(client);
    await startRecording(userEvent.setup());
    expect(
      await screen.findByRole("button", { name: "Stop recording" }),
    ).toBeVisible();

    if (boundary === "recordings client") {
      view.replaceClient(mockClient());
    } else {
      act(() => rotateSessionScope("principal-change"));
    }

    expect(cancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Stop recording" })).toBeNull();
    expect(
      await screen.findByRole("heading", { name: "System audio" }),
    ).toBeVisible();
  },
);

it("stops capture immediately and suspends library reads during logout", async () => {
  const cancel = vi.fn();
  vi.mocked(startMicCapture).mockResolvedValueOnce({
    cancel,
    stop: vi.fn(),
    setPaused: vi.fn(),
    maximumSeconds: 600,
  });
  const client = mockClient();
  show(client);
  await startRecording(userEvent.setup());
  expect(
    await screen.findByRole("button", { name: "Stop recording" }),
  ).toBeVisible();

  let finish!: (completed?: boolean) => void;
  act(() => {
    finish = beginLogout();
  });
  try {
    expect(cancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Stop recording" })).toBeNull();
    act(() => {
      rotateSessionScope("logout");
      finish(true);
    });
    expect(client.list).toHaveBeenCalledOnce();
  } finally {
    act(() => {
      finish();
      resumeSessionReads();
    });
  }
  expect(
    await screen.findByRole("heading", { name: "System audio" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Stop recording" })).toBeNull();
});

it("keeps a late microphone upload out of the new workspace library", async () => {
  vi.mocked(startMicCapture).mockResolvedValueOnce({
    stop: vi.fn().mockResolvedValue({
      blob: new Blob([new Uint8Array(46)], { type: "audio/wav" }),
      durationSeconds: 1,
    }),
    cancel: vi.fn(),
    setPaused: vi.fn(),
    maximumSeconds: 600,
  });
  const saved = { ...recording, id: "old-take", name: "Previous capture" };
  let finishUpload!: (recording: typeof saved) => void;
  const previousClient = {
    ...mockClient(),
    upload: vi.fn(
      () =>
        new Promise<typeof saved>((resolve) => {
          finishUpload = resolve;
        }),
    ),
  };
  const currentClient = mockClient();
  currentClient.list.mockResolvedValue({
    recordings: [
      { ...recording, id: "current", name: "Current workspace recording" },
    ],
    cursor: null,
  });
  const view = show(previousClient);
  const user = userEvent.setup();
  await startRecording(user);
  await user.click(
    await screen.findByRole("button", { name: "Stop recording" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Save recording" }),
  );
  await waitFor(() => expect(previousClient.upload).toHaveBeenCalledOnce());

  view.replaceClient(currentClient);
  const current = await screen.findByRole("heading", {
    name: "Current workspace recording",
  });
  await act(async () => finishUpload(saved));

  expect(current).toBeVisible();
  expect(screen.queryByRole("button", { name: /Previous capture/ })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Upload recording" }),
  ).toBeEnabled();
});

it("uploads from disk and selects the saved recording without processing it", async () => {
  const client = {
    ...mockClient(),
    connectedDrives: vi.fn().mockResolvedValue([]),
    upload: vi.fn().mockResolvedValue({
      ...recording,
      id: "uploaded",
      source: "upload",
      name: "Meeting.mp3",
      durationSeconds: null,
    }),
  };
  const user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Upload recording" }),
  );
  await user.upload(
    screen.getByLabelText("Audio file"),
    new File(["audio"], "Meeting.mp3", { type: "audio/mpeg" }),
  );
  expect(
    await screen.findByRole("heading", { name: "Meeting.mp3" }),
  ).toBeVisible();
  expect(client.generate).not.toHaveBeenCalled();
  expect(client.upload).toHaveBeenCalledTimes(1);
});
it("retries a disk upload with the same file and recording identifier", async () => {
  const file = new File(["audio"], "Meeting.mp3", { type: "audio/mpeg" });
  const client = {
    ...mockClient(),
    connectedDrives: vi.fn().mockResolvedValue([]),
    upload: vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ ...recording, id: "saved", name: file.name }),
  };
  const user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Upload recording" }),
  );
  await user.upload(screen.getByLabelText("Audio file"), file);
  expect(await screen.findByRole("alert")).toHaveTextContent("Failed to fetch");
  await user.click(screen.getByRole("button", { name: "Retry upload" }));

  expect(await screen.findByRole("heading", { name: file.name })).toBeVisible();
  expect(client.upload.mock.calls).toEqual([
    [file, expect.any(String)],
    [file, client.upload.mock.calls[0][1]],
  ]);
  expect(client.generate).not.toHaveBeenCalled();
});

it("uses a new ID after the selected local upload was deleted", async () => {
  const file = new File(["audio"], "Meeting.mp3", { type: "audio/mpeg" });
  const client = {
    ...mockClient(),
    connectedDrives: vi.fn().mockResolvedValue([]),
    upload: vi
      .fn()
      .mockRejectedValueOnce(
        new ApiClientError(409, "RECORDING_DELETED", "Recording was deleted"),
      )
      .mockResolvedValue({ ...recording, id: "new", name: file.name }),
  };
  const user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Upload recording" }),
  );
  const input = screen.getByLabelText("Audio file");
  await user.upload(input, file);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This recording was deleted. Select the file again to create a new recording.",
  );
  expect(screen.queryByRole("button", { name: "Retry upload" })).toBeNull();
  await user.upload(input, file);

  expect(await screen.findByRole("heading", { name: file.name })).toBeVisible();
  expect(client.upload.mock.calls).toHaveLength(2);
  expect(client.upload.mock.calls[0][1]).not.toBe(
    client.upload.mock.calls[1][1],
  );
});

it("offers only connected drives and reuses the recording identifier for a failed import", async () => {
  const file = {
    id: "cloud-one",
    name: "Cloud meeting.mp3",
    mimeType: "audio/mpeg",
  };
  let resolveSearch!: (files: (typeof file)[]) => void;
  const client = {
    ...mockClient(),
    connectedDrives: vi.fn().mockResolvedValue([googleDrive]),
    searchFiles: vi.fn().mockReturnValue(
      new Promise((resolve) => {
        resolveSearch = resolve;
      }),
    ),
    importFile: vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({
        ...recording,
        id: "cloud-upload",
        source: "upload",
        name: "Cloud meeting.mp3",
      }),
  };
  const user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Upload recording" }),
  );
  await user.selectOptions(
    await screen.findByLabelText("Source"),
    "google_drive",
  );
  expect(
    screen.queryByRole("option", { name: "OneDrive Personal" }),
  ).not.toBeInTheDocument();
  await user.type(screen.getByLabelText("Search audio files"), "meeting");
  await user.click(screen.getByRole("button", { name: "Search" }));
  await act(async () => {
    window.dispatchEvent(new Event("savia:personal-integrations-changed"));
  });
  expect(screen.getByRole("button", { name: "Searching…" })).toBeDisabled();
  await act(async () => {
    resolveSearch([file]);
  });
  await user.click(
    await screen.findByRole("button", { name: "Import Cloud meeting.mp3" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Failed to fetch");
  await act(async () => {
    window.dispatchEvent(new Event("savia:personal-integrations-changed"));
  });
  await user.click(
    screen.getByRole("button", { name: "Import Cloud meeting.mp3" }),
  );
  expect(
    await screen.findByRole("heading", { name: "Cloud meeting.mp3" }),
  ).toBeVisible();
  expect(client.importFile.mock.calls).toEqual([
    ["google_drive", "cloud-one", expect.any(String)],
    ["google_drive", "cloud-one", client.importFile.mock.calls[0][2]],
  ]);
  expect(client.generate).not.toHaveBeenCalled();
});

it("uses a new ID when an imported recording was deleted before retry", async () => {
  const file = {
    id: "cloud-one",
    name: "Cloud meeting.mp3",
    mimeType: "audio/mpeg",
  };
  const client = {
    ...mockClient(),
    connectedDrives: vi.fn().mockResolvedValue([googleDrive]),
    searchFiles: vi.fn().mockResolvedValue([file]),
    importFile: vi
      .fn()
      .mockRejectedValueOnce(
        new ApiClientError(409, "RECORDING_DELETED", "Recording was deleted"),
      )
      .mockResolvedValue({ ...recording, id: "cloud-new", name: file.name }),
  };
  const user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Upload recording" }),
  );
  await user.selectOptions(
    await screen.findByLabelText("Source"),
    "google_drive",
  );
  await user.type(screen.getByLabelText("Search audio files"), "meeting");
  await user.click(screen.getByRole("button", { name: "Search" }));
  await user.click(
    await screen.findByRole("button", { name: "Import Cloud meeting.mp3" }),
  );

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This recording was deleted. Choose Import again to create a new recording.",
  );
  await user.click(
    screen.getByRole("button", { name: "Import Cloud meeting.mp3" }),
  );

  expect(
    await screen.findByRole("heading", { name: "Cloud meeting.mp3" }),
  ).toBeVisible();
  expect(client.importFile.mock.calls).toHaveLength(2);
  expect(client.importFile.mock.calls[0][2]).not.toBe(
    client.importFile.mock.calls[1][2],
  );
});

it("falls back to disk and ignores earlier cloud reads after a drive disconnects", async () => {
  const cloudFile = {
    id: "old",
    name: "Old meeting.mp3",
    mimeType: "audio/mpeg",
  };
  let resolveOldDrives!: (result: (typeof googleDrive)[]) => void;
  let resolveSearch!: (result: (typeof cloudFile)[]) => void;
  const client = {
    ...mockClient(),
    connectedDrives: vi
      .fn()
      .mockResolvedValueOnce([googleDrive])
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOldDrives = resolve;
        }),
      )
      .mockResolvedValue([]),
    searchFiles: vi.fn().mockReturnValue(
      new Promise((resolve) => {
        resolveSearch = resolve;
      }),
    ),
  };
  const user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Upload recording" }),
  );
  await screen.findByRole("option", { name: "Google Drive" });
  const source = screen.getByLabelText("Source");
  await user.selectOptions(source, "google_drive");
  await user.type(screen.getByLabelText("Search audio files"), "meeting");
  await user.click(screen.getByRole("button", { name: "Search" }));
  expect(client.searchFiles).toHaveBeenCalledOnce();

  await act(async () => {
    window.dispatchEvent(new Event("savia:personal-integrations-changed"));
    window.dispatchEvent(new Event("savia:personal-integrations-changed"));
  });
  expect(screen.getByLabelText("Audio file")).toBeEnabled();
  expect(source).toHaveValue("local");

  await act(async () => {
    resolveOldDrives([googleDrive]);
    resolveSearch([cloudFile]);
  });
  expect(screen.queryByRole("option", { name: "Google Drive" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Import Old meeting.mp3" }),
  ).toBeNull();
  expect(source).toHaveValue("local");
});

it("requires a new search and import identifier after a drive account changes", async () => {
  const oldFile = {
    id: "file-one",
    name: "Old meeting.mp3",
    mimeType: "audio/mpeg",
  };
  const newFile = { ...oldFile, name: "New meeting.mp3" };
  let resolveDriveChange!: (result: (typeof googleDrive)[]) => void;
  const client = {
    ...mockClient(),
    connectedDrives: vi
      .fn()
      .mockResolvedValueOnce([googleDrive])
      .mockReturnValue(
        new Promise((resolve) => {
          resolveDriveChange = resolve;
        }),
      ),
    searchFiles: vi
      .fn()
      .mockResolvedValueOnce([oldFile])
      .mockResolvedValue([newFile]),
    importFile: vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ ...recording, id: "new", name: newFile.name }),
  };
  const user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Upload recording" }),
  );
  await screen.findByRole("option", { name: "Google Drive" });
  await user.selectOptions(screen.getByLabelText("Source"), "google_drive");
  await user.type(screen.getByLabelText("Search audio files"), "meeting");
  await user.click(screen.getByRole("button", { name: "Search" }));
  await user.click(
    await screen.findByRole("button", { name: "Import Old meeting.mp3" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Failed to fetch");

  await act(async () => {
    window.dispatchEvent(new Event("savia:personal-integrations-changed"));
  });
  expect(
    screen.queryByRole("button", { name: "Import Old meeting.mp3" }),
  ).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  const search = screen.getByRole("button", { name: "Search" });
  expect(search).toBeDisabled();
  await act(async () => {
    resolveDriveChange([
      { ...googleDrive, connectionVersion: "drive-version-two" },
    ]);
  });
  expect(search).toBeEnabled();
  await user.click(search);
  await user.click(
    await screen.findByRole("button", { name: "Import New meeting.mp3" }),
  );

  expect(
    await screen.findByRole("heading", { name: "New meeting.mp3" }),
  ).toBeVisible();
  expect(client.importFile.mock.calls[1]).toEqual([
    "google_drive",
    "file-one",
    expect.any(String),
  ]);
  expect(client.importFile.mock.calls[1][2]).not.toBe(
    client.importFile.mock.calls[0][2],
  );
});
it("rejects local files larger than 50 MB before uploading", async () => {
  const client = {
    ...mockClient(),
    connectedDrives: vi.fn().mockResolvedValue([]),
    upload: vi.fn(),
  };
  const user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Upload recording" }),
  );
  const file = new File(["audio"], "large.wav", { type: "audio/wav" });
  Object.defineProperty(file, "size", { value: 50_000_001 });
  await user.upload(screen.getByLabelText("Audio file"), file);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Choose an audio file up to 50 MB.",
  );
  expect(client.upload).not.toHaveBeenCalled();
});
it("waits for the initial list before enabling uploads", async () => {
  let resolveList!: (value: {
    recordings: (typeof recording)[];
    cursor: null;
  }) => void;
  const client = {
    ...mockClient(),
    connectedDrives: vi.fn().mockResolvedValue([]),
  };
  client.list.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveList = resolve;
      }),
  );
  show(client);
  expect(
    screen.getByRole("button", { name: "Upload recording" }),
  ).toBeDisabled();
  resolveList({ recordings: [], cursor: null });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Upload recording" }),
    ).toBeEnabled(),
  );
});

it.each([403, 503])(
  "shows an initial %s list failure without claiming there are no recordings",
  async (status) => {
    const client = mockClient();
    client.list
      .mockRejectedValueOnce(
        new ApiClientError(status, "read-failed", "List unavailable"),
      )
      .mockResolvedValueOnce({ recordings: [], cursor: null });
    const user = userEvent.setup();
    show(client);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "List unavailable",
    );
    expect(screen.queryByText("No recordings yet")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Upload recording" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Record audio" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("No recordings yet")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Upload recording" }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Record audio" })).toBeEnabled();
  },
);

it("does not reuse an old successful list marker after changing API scopes", async () => {
  const firstClient = mockClient();
  firstClient.list
    .mockResolvedValueOnce({ recordings: [], cursor: null })
    .mockRejectedValueOnce(
      new ApiClientError(503, "unavailable", "First scope unavailable"),
    );
  const failedClient = mockClient();
  failedClient.list.mockRejectedValue(
    new ApiClientError(503, "unavailable", "Second scope unavailable"),
  );
  const store = memoryStore({ locale: "en" });
  const renderPage = (client: ReturnType<typeof mockClient>) => (
    <StoreContextProvider value={store}>
      <CompanionRecordingsPage
        client={client as unknown as CompanionRecordingsClient}
      />
    </StoreContextProvider>
  );
  const view = render(renderPage(firstClient));
  expect(await screen.findByText("No recordings yet")).toBeVisible();

  view.rerender(renderPage(failedClient));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Second scope unavailable",
  );
  view.rerender(renderPage(firstClient));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "First scope unavailable",
  );
  expect(screen.queryByText("No recordings yet")).not.toBeInTheDocument();
});

it("continues an empty filtered page to find visible recordings", async () => {
  const client = mockClient();
  client.list.mockResolvedValueOnce({
    recordings: [],
    cursor: "next-page",
  } as any);
  show(client);
  expect(
    await screen.findByRole("region", { name: "Meeting notes" }),
  ).toBeVisible();
  expect(client.list).toHaveBeenCalledWith("next-page");
});

it("returns keyboard focus to the mobile picker after selecting a recording", async () => {
  const client = mockClient();
  client.list.mockResolvedValue({
    recordings: [
      recording,
      { ...recording, id: "two", name: "Second meeting" },
    ],
    cursor: null,
  });
  const user = userEvent.setup();
  show(client);
  const picker = await screen.findByRole("button", {
    name: "Select a recording",
  });
  // jsdom has no layout; represent the mobile trigger's visible rectangle.
  vi.spyOn(picker, "getClientRects").mockReturnValue([
    { width: 390, height: 44 },
  ] as unknown as DOMRectList);
  await user.click(picker);
  const second = screen.getByRole("button", { name: /Second meeting/ });
  second.focus();
  await user.keyboard("{Enter}");
  expect(picker).toHaveAttribute("aria-expanded", "false");
  expect(picker).toHaveFocus();
  expect(
    await screen.findByRole("heading", { name: "Second meeting" }),
  ).toBeVisible();
});

it("keeps focus on the desktop list when the mobile picker trigger is hidden", async () => {
  const client = mockClient();
  client.list.mockResolvedValue({
    recordings: [
      recording,
      { ...recording, id: "two", name: "Second meeting" },
    ],
    cursor: null,
  });
  const user = userEvent.setup();
  show(client);
  const picker = await screen.findByRole("button", {
    name: "Select a recording",
  });
  vi.spyOn(picker, "getClientRects").mockReturnValue(
    [] as unknown as DOMRectList,
  );
  const second = screen.getByRole("button", { name: /Second meeting/ });
  second.focus();
  await user.keyboard("{Enter}");
  expect(second).toHaveFocus();
  expect(
    await screen.findByRole("heading", { name: "Second meeting" }),
  ).toBeVisible();
});

it("refreshes a selected recording on a previously loaded page", async () => {
  const client = mockClient();
  const older = { ...recording, id: "older", name: "Older meeting" };
  client.list.mockImplementation(async (cursor?: string) =>
    cursor === "older-page"
      ? { recordings: [older], cursor: null }
      : { recordings: [recording], cursor: "older-page" },
  );
  const user = userEvent.setup();
  show(client);
  await user.click(await screen.findByRole("button", { name: "Load more" }));
  await user.click(
    await screen.findByRole("button", { name: /Older meeting/ }),
  );
  await waitFor(() => expect(client.notes).toHaveBeenCalledWith("older"));
  client.notes.mockImplementation(async (id: string) =>
    id === "older"
      ? {
          ...result,
          summary: { ...result.summary, summary: "Updated meeting notes" },
        }
      : { transcript: null, summary: null },
  );

  await user.click(screen.getByRole("button", { name: "Refresh" }));

  expect(await screen.findByText("Updated meeting notes")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Older meeting" })).toBeVisible();
  expect(client.list.mock.calls).toEqual([
    [undefined],
    ["older-page"],
    [undefined],
    ["older-page"],
  ]);

  client.list.mockResolvedValue({ recordings: [recording], cursor: null });
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  expect(
    await screen.findByRole("heading", { name: "System audio" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: /Older meeting/ })).toBeNull();
});

it("confirms deletion, supports cancellation, and clears the last recording", async () => {
  const client = mockClient(),
    user = userEvent.setup();
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Delete recording" }),
  );
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(client.remove).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(client.remove).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Delete recording" }));
  await user.click(screen.getByRole("button", { name: "Delete permanently" }));
  expect(client.remove).toHaveBeenCalledWith("one");
  expect(await screen.findByText("No recordings yet")).toBeVisible();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:private-audio");
});

it("preserves the recording when deletion fails", async () => {
  const client = mockClient(),
    user = userEvent.setup();
  client.remove.mockRejectedValue(new Error("Network failed"));
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Delete recording" }),
  );
  await user.click(screen.getByRole("button", { name: "Delete permanently" }));
  expect(
    await screen.findByText("Unable to delete this recording. Try again."),
  ).toBeVisible();
  expect(screen.queryByText("No recordings yet")).not.toBeInTheDocument();
});

it("selects the next recording and blocks duplicate deletion while pending", async () => {
  const client = mockClient(),
    user = userEvent.setup();
  client.list.mockResolvedValue({
    recordings: [recording, { ...recording, id: "two", name: "Next audio" }],
    cursor: null,
  });
  let finish!: () => void;
  client.remove.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  show(client);
  await user.click(
    await screen.findByRole("button", { name: "Delete recording" }),
  );
  await user.click(screen.getByRole("button", { name: "Delete permanently" }));
  expect(screen.getByRole("button", { name: "Deleting…" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(client.remove).toHaveBeenCalledTimes(1);
  finish();
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() =>
    expect(client.audio).toHaveBeenCalledWith("two", expect.any(AbortSignal)),
  );
  expect(screen.getByRole("heading", { name: "Next audio" })).toBeVisible();
});

it("translates the deletion confirmation into Spanish", async () => {
  const client = mockClient(),
    user = userEvent.setup();
  show(client);
  await screen.findByRole("button", { name: "Delete recording" });
  await user.click(screen.getByRole("button", { name: "Español" }));
  await user.click(screen.getByRole("button", { name: "Eliminar grabación" }));
  expect(
    screen.getByRole("button", { name: "Eliminar definitivamente" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Cancelar" })).toBeVisible();
});
