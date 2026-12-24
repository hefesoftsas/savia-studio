// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VoiceRecorder } from "../voice-recorder";
import { render } from "./locale-test-render";
import type { AppLocale } from "@/i18n/app-locale";

let frame: HTMLIFrameElement;
const showModal = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  "showModal",
);
const close = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  "close",
);

beforeEach(() => {
  frame = document.createElement("iframe");
  document.body.append(frame);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = false;
    },
  });
});

afterEach(() => {
  cleanup();
  frame.remove();
  for (const [key, descriptor] of [
    ["showModal", showModal],
    ["close", close],
  ] as const) {
    if (descriptor)
      Object.defineProperty(HTMLDialogElement.prototype, key, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key);
  }
  vi.unstubAllGlobals();
});

function request(source: Window | null = frame.contentWindow) {
  const port = { postMessage: vi.fn(), close: vi.fn(), onmessage: null };
  const event = new Event("message");
  Object.defineProperties(event, {
    source: { value: source },
    origin: { value: "null" },
    data: { value: { ns: "savia-voice-v1" } },
    ports: { value: [port] },
  });
  act(() => window.dispatchEvent(event));
  return port;
}

function setup(locale: AppLocale, active = true) {
  const getUserMedia = vi.fn();
  vi.stubGlobal("navigator", {
    userActivation: { isActive: active },
    mediaDevices: { getUserMedia },
  });
  render(<VoiceRecorder frame={{ current: frame }} title="Demo" />, { locale });
  return { getUserMedia };
}

it.each([
  [
    "es",
    "Nota de voz",
    "¿Grabar una nota para Demo? Solo se compartirá al pulsar Listo.",
    "Iniciar grabación",
  ],
  [
    "en",
    "Voice note",
    "Record a note for Demo? It will only be shared when you select Done.",
    "Start recording",
  ],
  [
    "pt",
    "Nota de voz",
    "Gravar uma nota para Demo? Ela só será compartilhada ao selecionar Pronto.",
    "Iniciar gravação",
  ],
] as const)(
  "localizes the recording confirmation in %s",
  (locale, title, text, start) => {
    vi.stubGlobal("MediaRecorder", class {});
    const { getUserMedia } = setup(locale);
    const port = request();
    expect(port.postMessage).toHaveBeenCalledWith({ ready: true });
    expect(screen.getByRole("dialog", { name: title })).toBeVisible();
    expect(screen.getByText(text)).toBeVisible();
    expect(screen.getByRole("button", { name: start })).toBeVisible();
    expect(getUserMedia).not.toHaveBeenCalled();
  },
);

it("returns a localized error without opening the microphone when activation is missing", () => {
  const { getUserMedia } = setup("en", false);
  const port = request();
  expect(port.postMessage).toHaveBeenCalledWith({
    error: "Select Record audio to start recording.",
  });
  expect(port.close).toHaveBeenCalled();
  expect(getUserMedia).not.toHaveBeenCalled();
});

it("ignores messages from a different frame", () => {
  const { getUserMedia } = setup("en");
  const port = request(window);
  expect(port.postMessage).not.toHaveBeenCalled();
  expect(getUserMedia).not.toHaveBeenCalled();
});

it("records, pauses, resumes, and shares only after confirmation", async () => {
  let recorder: TestRecorder;
  class TestRecorder {
    state = "inactive";
    mimeType = "audio/webm";
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    constructor() {
      recorder = this;
    }
    start() {
      this.state = "recording";
    }
    pause() {
      this.state = "paused";
    }
    resume() {
      this.state = "recording";
    }
    stop() {
      this.state = "inactive";
      this.onstop?.();
    }
  }
  vi.stubGlobal("MediaRecorder", TestRecorder);
  const track = { stop: vi.fn(), addEventListener: vi.fn() };
  const { getUserMedia } = setup("en");
  getUserMedia.mockResolvedValue({
    getTracks: () => [track],
    getAudioTracks: () => [track],
  });
  const port = request();
  fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
  expect(await screen.findByText("Recording")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  expect(screen.getByText("Paused")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(screen.getByText("Recording")).toBeVisible();
  act(() =>
    recorder!.ondataavailable?.({
      data: new Blob(["audio"], { type: "audio/webm" }),
    }),
  );
  expect(port.postMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ file: expect.any(File) }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  const sent = port.postMessage.mock.calls.find(
    ([value]) => value.file,
  )?.[0] as { file: File };
  expect(sent.file.name).toBe("Voice note.webm");
  expect(track.stop).toHaveBeenCalled();
  expect(port.close).toHaveBeenCalled();
});
