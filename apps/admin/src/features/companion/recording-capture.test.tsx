import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StoreContextProvider, memoryStore } from "ra-core";
import { ApiClientError } from "@/api/api-client";
import { RecordingCapture } from "./recording-capture";
import type { CompanionRecordingsClient } from "./client";
import { encodeWavMono16 } from "./wav-encoder";

beforeEach(() => {
  URL.createObjectURL = vi.fn().mockReturnValue("blob:take-audio");
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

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
    value: vi.fn(),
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
