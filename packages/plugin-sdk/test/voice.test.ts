import { afterEach, it, expect, vi } from "vitest";
import { recordVoiceNote } from "../src/voice-recorder";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function bridge() {
  const port = {
    postMessage: vi.fn(),
    close: vi.fn(),
    onmessage: (_e: { data: unknown }) => {},
  };
  vi.stubGlobal(
    "MessageChannel",
    class {
      port1 = port;
      port2 = {};
    },
  );
  vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
  return port;
}
it("waits for a confirmed file and releases the port", async () => {
  vi.useFakeTimers();
  const port = bridge();
  const file = new File(["audio"], "note.webm");
  const pending = recordVoiceNote();
  port.onmessage({ data: { ready: true } });
  vi.advanceTimersByTime(10000);
  port.onmessage({ data: { file } });
  expect(await pending).toBe(file);
  expect(port.close).toHaveBeenCalledOnce();
});
it("discards audio when the plugin closes", async () => {
  const port = bridge();
  const controller = new AbortController();
  const pending = recordVoiceNote(controller.signal);
  controller.abort();
  expect(await pending).toBeNull();
  expect(port.postMessage).toHaveBeenCalledWith({ cancel: true });
  expect(port.close).toHaveBeenCalledOnce();
});
it("fails cleanly when a host lacks the recorder", async () => {
  vi.useFakeTimers();
  const port = bridge();
  const pending = recordVoiceNote();
  vi.advanceTimersByTime(5000);
  await expect(pending).rejects.toThrow("Actualiza Savia");
  expect(port.close).toHaveBeenCalledOnce();
});
