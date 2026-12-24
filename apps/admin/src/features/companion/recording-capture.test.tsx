import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StoreContextProvider, memoryStore } from "ra-core";
import { ApiClientError } from "@/api/api-client";
import { RecordingCapture } from "./recording-capture";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import type { startAudioCheck, startMicCapture } from "./mic-capture";
import type { CompanionRecordingsClient } from "./client";
import { encodeWavMono16 } from "./wav-encoder";

const originalDevices = Object.getOwnPropertyDescriptor(
  navigator,
  "mediaDevices",
);
const originalContext = Object.getOwnPropertyDescriptor(
  globalThis,
  "AudioContext",
);
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

beforeEach(() => {
  URL.createObjectURL = vi.fn().mockReturnValue("blob:take-audio");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  if (originalDevices)
    Object.defineProperty(navigator, "mediaDevices", originalDevices);
  else Reflect.deleteProperty(navigator, "mediaDevices");
  if (originalContext)
    Object.defineProperty(globalThis, "AudioContext", originalContext);
  else Reflect.deleteProperty(globalThis, "AudioContext");
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
});

function show(
  props: Partial<React.ComponentProps<typeof RecordingCapture>> = {},
) {
  const client = (props.client ?? {}) as unknown as CompanionRecordingsClient;
  const onSaved = props.onSaved ?? vi.fn();
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RecordingCapture
        onSaved={onSaved}
        onClose={vi.fn()}
        onBusy={vi.fn()}
        {...props}
        client={client}
      />
    </StoreContextProvider>,
  );
  return { client, onSaved };
}

it("requires consent and reports a denied microphone", async () => {
  const user = userEvent.setup();
  const denied = new DOMException("denied", "NotAllowedError");
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: vi.fn().mockRejectedValue(denied) },
    configurable: true,
  });
  Object.defineProperty(globalThis, "AudioContext", {
    value: class {
      close = vi.fn().mockResolvedValue(undefined);
    },
    configurable: true,
  });
  show();
  const start = screen.getByRole("button", { name: "Start recording" });
  expect(start).toBeDisabled();
  await user.click(screen.getByText("I have permission to record this audio."));
  await user.click(start);
  expect(await screen.findByText(/Microphone access was denied/)).toBeVisible();
});

it("records, previews, names and saves the take as wav", async () => {
  const user = userEvent.setup();
  const take = {
    blob: new Blob([encodeWavMono16([new Float32Array([0.25])], 16_000)], {
      type: "audio/wav",
    }),
    durationSeconds: 61,
  };
  const stop = vi.fn().mockResolvedValue(take);
  const startCapture = vi
    .fn()
    .mockResolvedValue({ stop, cancel: vi.fn(), maximumSeconds: 600 });
  const saved = { id: "fresh", name: "Charla.wav" };
  const { client, onSaved } = show({
    startCapture,
    client: {
      upload: vi.fn().mockResolvedValue(saved),
    } as unknown as CompanionRecordingsClient,
  });
  await user.click(screen.getByText("I have permission to record this audio."));
  await user.click(screen.getByRole("button", { name: "Start recording" }));
  expect(
    await screen.findByRole("button", { name: "Stop recording" }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Stop recording" }));
  const name = await screen.findByLabelText("Recording name");
  expect((name as HTMLInputElement).value).toMatch(/.+/);
  await user.clear(name);
  await user.type(name, "Charla");
  await user.click(screen.getByRole("button", { name: "Save recording" }));
  const upload = client.upload as ReturnType<typeof vi.fn>;
  await waitFor(() => expect(upload).toHaveBeenCalledOnce());
  const file = upload.mock.calls[0][0] as File;
  expect(file).toBeInstanceOf(File);
  expect(file.name).toBe("Charla.wav");
  expect(onSaved).toHaveBeenCalledWith(saved);
});

it("retries saving the same microphone take with its original name and identifier", async () => {
  const user = userEvent.setup();
  const take = {
    blob: new Blob([encodeWavMono16([new Float32Array([0.25])], 16_000)], {
      type: "audio/wav",
    }),
    durationSeconds: 1,
  };
  const startCapture = vi.fn().mockResolvedValue({
    stop: vi.fn().mockResolvedValue(take),
    cancel: vi.fn(),
  });
  const saved = { id: "saved", name: "Meeting.wav" };
  const upload = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValue(saved);
  const { onSaved } = show({
    startCapture,
    client: { upload } as unknown as CompanionRecordingsClient,
  });
  await user.click(screen.getByText("I have permission to record this audio."));
  await user.click(screen.getByRole("button", { name: "Start recording" }));
  await user.click(
    await screen.findByRole("button", { name: "Stop recording" }),
  );
  const name = await screen.findByLabelText("Recording name");
  await user.clear(name);
  await user.type(name, "Meeting");
  const save = screen.getByRole("button", { name: "Save recording" });
  await user.click(save);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Unable to save the recording. Try again.",
  );
  expect(name).toBeDisabled();
  await user.click(save);
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
  const [file, id] = upload.mock.calls[0];
  expect(file).toBeInstanceOf(File);
  expect(file.name).toBe("Meeting.wav");
  expect(id).toEqual(expect.any(String));
  expect(upload.mock.calls[1]).toEqual([file, id]);
});

it("keeps a microphone take and creates a new ID after it was deleted", async () => {
  const user = userEvent.setup();
  const take = {
    blob: new Blob([encodeWavMono16([new Float32Array([0.25])], 16_000)], {
      type: "audio/wav",
    }),
    durationSeconds: 1,
  };
  const startCapture = vi.fn().mockResolvedValue({
    stop: vi.fn().mockResolvedValue(take),
    cancel: vi.fn(),
  });
  const saved = { id: "new-recording", name: "Meeting.wav" };
  const upload = vi
    .fn()
    .mockRejectedValueOnce(
      new ApiClientError(409, "RECORDING_DELETED", "Recording was deleted"),
    )
    .mockResolvedValue(saved);
  const { onSaved } = show({
    startCapture,
    client: { upload } as unknown as CompanionRecordingsClient,
  });
  await user.click(screen.getByText("I have permission to record this audio."));
  await user.click(screen.getByRole("button", { name: "Start recording" }));
  await user.click(
    await screen.findByRole("button", { name: "Stop recording" }),
  );
  const name = await screen.findByLabelText("Recording name");
  await user.clear(name);
  await user.type(name, "Meeting");
  await user.click(
    await screen.findByRole("button", { name: "Save recording" }),
  );

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This recording was deleted. Your audio is still here. Save again to create a new recording.",
  );
  expect(name).toBeEnabled();
  expect(upload).toHaveBeenCalledOnce();

  await user.click(screen.getByRole("button", { name: "Save recording" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
  expect(upload).toHaveBeenCalledTimes(2);
  expect(upload.mock.calls[0][1]).not.toBe(upload.mock.calls[1][1]);
  expect((upload.mock.calls[0][0] as File).name).toBe("Meeting.wav");
  expect((upload.mock.calls[1][0] as File).name).toBe("Meeting.wav");
});

it("rejects an empty manual take and lets the user record again", async () => {
  const user = userEvent.setup();
  const emptyTake = {
    blob: new Blob([encodeWavMono16([], 16_000)], { type: "audio/wav" }),
    durationSeconds: 0.1,
  };
  const validTake = {
    blob: new Blob([encodeWavMono16([new Float32Array([0.25])], 16_000)], {
      type: "audio/wav",
    }),
    durationSeconds: 1,
  };
  const stop = vi
    .fn()
    .mockResolvedValueOnce(emptyTake)
    .mockResolvedValueOnce(validTake);
  const startCapture = vi.fn().mockImplementation(async () => ({
    stop,
    cancel: vi.fn(),
    maximumSeconds: 600,
  }));
  const upload = vi.fn().mockResolvedValue({ id: "fresh" });
  show({
    startCapture,
    client: { upload } as unknown as CompanionRecordingsClient,
  });
  await user.click(screen.getByText("I have permission to record this audio."));
  await user.click(screen.getByRole("button", { name: "Start recording" }));
  await user.click(
    await screen.findByRole("button", { name: "Stop recording" }),
  );

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No audio was captured. Check your microphone and try again.",
  );
  expect(screen.queryByLabelText("Recording name")).not.toBeInTheDocument();
  expect(upload).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Start recording" })).toBeEnabled();

  await user.click(screen.getByRole("button", { name: "Start recording" }));
  await user.click(
    await screen.findByRole("button", { name: "Stop recording" }),
  );
  expect(await screen.findByLabelText("Recording name")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Save recording" }));
  await waitFor(() => expect(upload).toHaveBeenCalledOnce());
  expect(startCapture).toHaveBeenCalledTimes(2);
});

it("rejects an empty automatically stopped take", async () => {
  const user = userEvent.setup();
  const emptyTake = {
    blob: new Blob([encodeWavMono16([], 16_000)], { type: "audio/wav" }),
    durationSeconds: 0.1,
  };
  let onAutoStop:
    ((take: { blob: Blob; durationSeconds: number }) => void) | undefined;
  const startCapture = vi.fn().mockImplementation(async (options) => {
    onAutoStop = options.onAutoStop;
    return {
      stop: vi.fn(),
      cancel: vi.fn(),
      maximumSeconds: 600,
    };
  });
  show({ startCapture });
  await user.click(screen.getByText("I have permission to record this audio."));
  await user.click(screen.getByRole("button", { name: "Start recording" }));
  await screen.findByRole("button", { name: "Stop recording" });

  await act(async () => onAutoStop?.(emptyTake));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No audio was captured. Check your microphone and try again.",
  );
  expect(screen.queryByLabelText("Recording name")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Start recording" })).toBeEnabled();
});

function recordingHarness() {
  const take = {
    blob: new Blob([encodeWavMono16([Float32Array.of(0.2)], 16_000)], {
      type: "audio/wav",
    }),
    durationSeconds: 30,
  };
  const handle = {
    cancel: vi.fn(),
    stop: vi.fn().mockResolvedValue(take),
    setPaused: vi.fn(),
    maximumSeconds: 1500,
  };
  const upload = vi.fn();
  const client = { upload } as unknown as CompanionRecordingsClient;
  const startCapture = vi
    .fn<typeof startMicCapture>()
    .mockResolvedValue(handle);
  const check = {
    cancel: vi.fn(),
    startRecording: vi.fn().mockResolvedValue(handle),
  };
  const startCheck = vi.fn<typeof startAudioCheck>().mockResolvedValue(check);
  const props = {
    client,
    startCapture,
    startCheck,
    onClose: vi.fn(),
    onSaved: vi.fn(),
    onBusy: vi.fn(),
  };
  const user = userEvent.setup();
  const start = async () => {
    await user.click(
      screen.getByLabelText("I have permission to record this audio."),
    );
    await user.click(screen.getByRole("button", { name: "Start recording" }));
    return startCapture.mock.calls[0][0]!;
  };
  return { user, props, start, check, handle, take, upload };
}

function enableSharing() {
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getDisplayMedia: vi.fn() },
    configurable: true,
  });
}

it("checks both inputs independently and starts a fresh take with the same permissions", async () => {
  enableSharing();
  const h = recordingHarness();
  show(h.props);
  await h.user.click(
    screen.getByRole("radio", { name: "Microphone and system audio" }),
  );
  const test = screen.getByRole("button", { name: "Test audio" });
  expect(test).toBeDisabled();
  await h.user.click(screen.getByRole("checkbox"));
  await h.user.click(test);
  expect(screen.getByRole("heading", { name: "Audio check" })).toHaveFocus();
  expect(screen.getByRole("timer")).toHaveTextContent("Test ends in 60s");
  expect(screen.getAllByText("Waiting for sound")).toHaveLength(2);
  const options = h.props.startCheck.mock.calls[0][0];
  expect(options.source).toBe("system");
  act(() => options.onLevels?.({ microphone: 0, shared: 53, warning: null }));
  expect(screen.getByText("Signal detected")).toHaveTextContent("System audio");
  expect(screen.getByText("Waiting for sound")).toHaveTextContent("Microphone");
  act(() => options.onLevels?.({ microphone: 25, shared: 0, warning: null }));
  expect(screen.getAllByText("Signal detected")).toHaveLength(2);
  expect(screen.getByRole("meter", { name: "System audio" })).toHaveAttribute(
    "aria-valuenow",
    "0",
  );
  expect(screen.queryByRole("button", { name: "Stop recording" })).toBeNull();
  expect(h.check.startRecording).not.toHaveBeenCalled();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(h.upload).not.toHaveBeenCalled();
  await h.user.click(screen.getByRole("button", { name: "Start recording" }));
  expect(h.props.startCheck).toHaveBeenCalledOnce();
  expect(h.props.startCapture).not.toHaveBeenCalled();
  expect(h.check.startRecording).toHaveBeenCalledOnce();
  expect(screen.queryByText("Signal detected")).toBeNull();
  expect(screen.getByRole("timer")).toHaveTextContent("00:00/ 25:00");
  expect(screen.getByRole("meter", { name: "Microphone" })).toHaveAttribute(
    "aria-valuenow",
    "0",
  );
  act(() => options.onTick?.(5, 1500));
  expect(screen.getByRole("timer")).toHaveTextContent("00:05");
  await h.user.click(screen.getByRole("button", { name: "Stop recording" }));
  expect(screen.getByLabelText("Recording name")).toBeVisible();
  expect(h.upload).not.toHaveBeenCalled();
});

it.each(["timeout", "interrupted", "cancel"] as const)(
  "returns to setup after an audio check ends (%s) and ignores stale events",
  async (reason) => {
    const h = recordingHarness();
    show(h.props);
    await h.user.click(screen.getByRole("checkbox"));
    await h.user.click(screen.getByRole("button", { name: "Test audio" }));
    const options = h.props.startCheck.mock.calls[0][0];
    expect(screen.getAllByRole("meter")).toHaveLength(1);
    expect(screen.getByText(/Speak into your microphone/)).toBeVisible();
    if (reason === "cancel")
      await h.user.click(screen.getByRole("button", { name: "End test" }));
    else act(() => options.onCheckEnd(reason));
    expect(options.signal?.aborted).toBe(true);
    expect(h.check.cancel).toHaveBeenCalledOnce();
    expect(h.check.startRecording).not.toHaveBeenCalled();
    if (reason === "timeout")
      expect(screen.getByRole("status")).toHaveTextContent(
        "The audio check ended.",
      );
    if (reason === "interrupted")
      expect(screen.getByRole("alert")).toHaveTextContent(
        "An audio source disconnected.",
      );
    expect(screen.queryByRole("dialog")).toBeNull();
    const retry = screen.getByRole("button", { name: "Test audio" });
    expect(retry).toHaveFocus();
    await h.user.click(retry);
    act(() => {
      options.onLevels?.({ microphone: 45, shared: 0, warning: null });
      options.onCheckEnd("timeout");
    });
    expect(screen.getByText("Waiting for sound")).toBeVisible();
    await h.user.click(screen.getByRole("button", { name: "Close" }));
    expect(h.check.cancel).toHaveBeenCalledTimes(2);
    expect(h.props.onClose).toHaveBeenCalledOnce();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
  },
);

it("cancels a pending check and releases a late grant when leaving the page", async () => {
  enableSharing();
  const h = recordingHarness();
  let grant!: (value: typeof h.check) => void;
  h.props.startCheck.mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    }),
  );
  show(h.props);
  await h.user.click(
    screen.getByRole("radio", { name: "Microphone and meeting tab" }),
  );
  await h.user.click(screen.getByRole("checkbox"));
  await h.user.click(screen.getByRole("button", { name: "Test audio" }));
  expect(screen.getByRole("status")).toHaveTextContent("Share audio first");
  expect(
    screen.getByRole("button", { name: "Start recording" }),
  ).toBeDisabled();
  cleanup();
  expect(h.props.startCheck.mock.calls[0][0].signal?.aborted).toBe(true);
  await act(async () => grant(h.check));
  expect(h.check.cancel).toHaveBeenCalledOnce();
  expect(h.upload).not.toHaveBeenCalled();
});

it("can close while a check is switching to recording without keeping a late take", async () => {
  const h = recordingHarness();
  let grant!: (value: typeof h.handle) => void;
  h.check.startRecording.mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    }),
  );
  show(h.props);
  await h.user.click(screen.getByRole("checkbox"));
  await h.user.click(screen.getByRole("button", { name: "Test audio" }));
  await h.user.click(screen.getByRole("button", { name: "Start recording" }));
  expect(
    screen.getByRole("button", { name: "Starting recording…" }),
  ).toBeDisabled();
  await h.user.click(screen.getByRole("button", { name: "Close" }));
  expect(h.props.startCheck.mock.calls[0][0].signal?.aborted).toBe(true);
  await act(async () => grant(h.handle));
  expect(h.handle.cancel).toHaveBeenCalledOnce();
  expect(h.props.onClose).toHaveBeenCalledOnce();
  expect(h.upload).not.toHaveBeenCalled();
});

it.each([
  {
    source: "tab",
    label: "Microphone and meeting tab",
    hint: /enable tab audio/,
    meter: "Shared tab",
    warning: "No sound from the shared tab yet.",
  },
  {
    source: "system",
    label: "Microphone and system audio",
    hint: /other apps and notifications/,
    meter: "System audio",
    warning: "No system audio detected yet.",
  },
])(
  "requires explicit $source selection and shows independent meters and warnings",
  async ({ source, label, hint, meter, warning }) => {
    enableSharing();
    const h = recordingHarness();
    show(h.props);
    expect(
      screen.getByRole("radio", { name: "Microphone only" }),
    ).toBeChecked();
    const choice = screen.getByRole("radio", { name: label });
    await h.user.click(choice);
    expect(choice).toHaveAccessibleDescription(hint);
    expect(
      screen.getByRole("button", { name: "Start recording" }),
    ).toBeDisabled();
    expect(h.props.startCapture).not.toHaveBeenCalled();
    const options = await h.start();
    expect(options.source).toBe(source);
    act(() => {
      options.onLevels?.({ microphone: 49, shared: 70, warning: null });
      options.onTick?.(67, 1500);
    });
    expect(screen.getByRole("timer")).toHaveTextContent("01:07/ 25:00");
    expect(screen.getAllByRole("meter")).toHaveLength(2);
    expect(screen.getByRole("meter", { name: "Microphone" })).toHaveAttribute(
      "aria-valuenow",
      "49",
    );
    expect(screen.getByRole("meter", { name: meter })).toHaveAttribute(
      "aria-valuenow",
      "70",
    );
    act(() =>
      options.onLevels?.({
        microphone: 46,
        shared: 0,
        warning: "sharedSilent",
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(warning);
    act(() =>
      options.onLevels?.({
        microphone: 0,
        shared: 38,
        warning: "microphoneSilent",
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No microphone signal yet.",
    );
    act(() =>
      options.onLevels?.({ microphone: 46, shared: 38, warning: null }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    act(() =>
      options.onLevels?.({ microphone: 0, shared: 0, warning: "silent" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("No sound detected.");
    await h.user.click(screen.getByRole("button", { name: "Pause recording" }));
    expect(screen.getByRole("status")).toHaveTextContent("Paused");
    expect(screen.getByText(/Sharing stays open/)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    await h.user.click(
      screen.getByRole("button", { name: "Resume recording" }),
    );
    expect(h.handle.setPaused.mock.calls).toEqual([[true], [false]]);
    expect(h.props.startCapture).toHaveBeenCalledOnce();
    expect(h.upload).not.toHaveBeenCalled();
  },
);

it("announces the last minute using the actual recording limit", async () => {
  const h = recordingHarness();
  show(h.props);
  const options = await h.start();
  act(() => options.onTick?.(539, 600));
  expect(screen.queryByText(/Last minute/)).toBeNull();
  act(() => options.onTick?.(540, 600));
  expect(screen.getByText(/Last minute/)).toHaveAttribute(
    "aria-live",
    "polite",
  );
  act(() => options.onAutoStop?.(h.take, "limit"));
  expect(screen.queryByText(/Last minute/)).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent(
    "reached its time limit",
  );
  expect(h.upload).not.toHaveBeenCalled();
});

it("returns focus to the right retry action when a check or recording fails", async () => {
  const h = recordingHarness();
  h.check.startRecording.mockRejectedValueOnce(new Error("Input lost"));
  h.props.startCapture.mockRejectedValueOnce(new Error("Input lost"));
  show(h.props);
  await h.user.click(screen.getByRole("checkbox"));
  await h.user.click(screen.getByRole("button", { name: "Test audio" }));
  await h.user.click(screen.getByRole("button", { name: "Start recording" }));
  expect(screen.getByRole("button", { name: "Test audio" })).toHaveFocus();
  expect(h.props.startCheck.mock.calls[0][0].signal?.aborted).toBe(true);
  const direct = screen.getByRole("button", { name: "Start recording" });
  await h.user.click(direct);
  expect(direct).toHaveFocus();
  expect(screen.getByRole("alert")).toBeVisible();
  expect(h.upload).not.toHaveBeenCalled();
});

it("keeps microphone capture available when display sharing is unavailable", async () => {
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: vi.fn() },
    configurable: true,
  });
  const h = recordingHarness();
  show(h.props);
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  expect(screen.getByText(/cannot share tab or system audio/)).toBeVisible();
  expect((await h.start()).source).toBe("microphone");
  expect(screen.getAllByRole("meter")).toHaveLength(1);
});

it("renews consent before switching to system audio and offers the interrupted mix for review", async () => {
  enableSharing();
  const h = recordingHarness();
  show(h.props);
  await h.user.click(
    screen.getByRole("radio", { name: "Microphone and meeting tab" }),
  );
  await h.user.click(screen.getByRole("checkbox"));
  await h.user.click(
    screen.getByRole("radio", { name: "Microphone and system audio" }),
  );
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(
    screen.getByRole("button", { name: "Start recording" }),
  ).toBeDisabled();
  expect(screen.queryByText(/enable tab audio/)).toBeNull();
  const options = await h.start();
  expect(options.source).toBe("system");
  act(() => options.onAutoStop?.(h.take, "interrupted"));
  expect(screen.getByRole("status")).toHaveTextContent(
    "An audio source stopped",
  );
  expect(
    screen.getByRole("link", { name: "Download a copy (.wav)" }),
  ).toHaveAttribute("href", "blob:take-audio");
  expect(h.upload).not.toHaveBeenCalled();
  h.upload.mockResolvedValue({ id: "call" });
  await h.user.click(screen.getByRole("button", { name: "Save recording" }));
  expect(h.upload).toHaveBeenCalledOnce();
  expect(h.upload.mock.calls[0][0]).toMatchObject({
    type: "audio/wav",
    size: h.take.blob.size,
  });
  expect(h.props.onSaved).toHaveBeenCalledWith({ id: "call" });
});

it("explains cancelled or incorrect system sharing without starting a microphone-only recording", async () => {
  const user = userEvent.setup();
  const getUserMedia = vi.fn();
  const getDisplayMedia = vi
    .fn()
    .mockRejectedValueOnce(new DOMException("Cancelled", "NotAllowedError"))
    .mockResolvedValueOnce({
      getVideoTracks: () => [
        { getSettings: () => ({ displaySurface: "browser" }), stop: vi.fn() },
      ],
      getAudioTracks: () => [],
    });
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia, getDisplayMedia },
    configurable: true,
  });
  Object.defineProperty(globalThis, "AudioContext", {
    value: class {
      close = vi.fn().mockResolvedValue(undefined);
    },
    configurable: true,
  });
  show();
  const system = screen.getByRole("radio", {
    name: "Microphone and system audio",
  });
  await user.click(system);
  await user.click(screen.getByRole("checkbox"));
  const start = screen.getByRole("button", { name: "Start recording" });
  await user.click(start);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "System audio sharing did not start.",
  );
  expect(system).toBeChecked();
  await user.click(start);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No system audio was shared.",
  );
  expect(getDisplayMedia).toHaveBeenCalledTimes(2);
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(screen.queryByRole("timer")).toBeNull();
  await user.click(screen.getByRole("radio", { name: "Microphone only" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(start).toBeDisabled();
});

it("keeps a downloadable WAV after an interruption and a failed save", async () => {
  const h = recordingHarness();
  h.upload.mockRejectedValue(new TypeError("Offline"));
  show(h.props);
  const options = await h.start();
  expect(options.source).toBe("microphone");
  act(() => options.onAutoStop?.(h.take, "interrupted"));
  expect(screen.getByRole("status")).toHaveTextContent(
    "An audio source stopped",
  );
  const name = screen.getByLabelText("Recording name");
  await h.user.clear(name);
  await h.user.type(name, "Finances/Q4.wav");
  const copy = screen.getByRole("link", { name: "Download a copy (.wav)" });
  expect(copy).toHaveAttribute("href", "blob:take-audio");
  expect(copy).toHaveAttribute("download", "Finances-Q4.wav");
  expect(h.upload).not.toHaveBeenCalled();
  await h.user.click(screen.getByRole("button", { name: "Save recording" }));
  await screen.findByRole("alert");
  expect(copy).toHaveAttribute("href", "blob:take-audio");
  expect(h.upload.mock.calls[0][0].name).toBe("Finances-Q4.wav");
});

it("protects recording and review from accidental dismissal and releases the guard on unmount", async () => {
  const h = recordingHarness();
  const wouldLeave = () =>
    window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  show(h.props);
  expect(wouldLeave()).toBe(true);
  await h.start();
  expect(wouldLeave()).toBe(false);
  await h.user.click(screen.getByRole("button", { name: "Close" }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("Recording is still in progress.");
  await h.user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(h.handle.cancel).not.toHaveBeenCalled();
  await h.user.click(screen.getByRole("button", { name: "Pause recording" }));
  await h.user.click(screen.getByRole("button", { name: "Stop recording" }));
  expect(wouldLeave()).toBe(false);
  await h.user.click(screen.getByRole("button", { name: "Discard recording" }));
  expect(h.props.onClose).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "This will discard the unsaved audio in this tab.",
  );
  await h.user.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Discard recording",
    }),
  );
  expect(h.props.onClose).toHaveBeenCalledOnce();
  expect(h.upload).not.toHaveBeenCalled();
  cleanup();
  expect(wouldLeave()).toBe(true);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:take-audio");
});

it("asks before leaving the plugin, retaining the draft when navigation is cancelled", async () => {
  const h = recordingHarness();
  const router = createMemoryRouter([
    { path: "/", element: <RecordingCapture {...h.props} /> },
    { path: "/elsewhere", element: <p>Elsewhere</p> },
  ]);
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <RouterProvider router={router} />
    </StoreContextProvider>,
  );
  await h.start();
  await screen.findByRole("button", { name: "Stop recording" });
  await act(async () => {
    await router.navigate("/elsewhere");
  });
  await h.user.click(
    within(await screen.findByRole("dialog")).getByRole("button", {
      name: "Cancel",
    }),
  );
  expect(h.handle.cancel).not.toHaveBeenCalled();
  expect(router.state.location.pathname).toBe("/");
  await act(async () => {
    await router.navigate("/elsewhere");
  });
  await h.user.click(
    within(await screen.findByRole("dialog")).getByRole("button", {
      name: "Discard recording",
    }),
  );
  expect(await screen.findByText("Elsewhere")).toBeVisible();
  expect(h.handle.cancel).toHaveBeenCalledOnce();
  router.dispose();
});

it("can close a pending permission prompt without retaining a late capture", async () => {
  const h = recordingHarness();
  let grant!: (handle: typeof h.handle) => void;
  h.props.startCapture.mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    }),
  );
  show(h.props);
  const options = await h.start();
  expect(screen.getByRole("checkbox")).toBeDisabled();
  await h.user.click(screen.getByRole("button", { name: "Close" }));
  expect(options.signal?.aborted).toBe(true);
  expect(h.props.onClose).toHaveBeenCalledOnce();
  await act(async () => grant(h.handle));
  expect(h.handle.cancel).toHaveBeenCalledOnce();
  expect(h.upload).not.toHaveBeenCalled();
});
