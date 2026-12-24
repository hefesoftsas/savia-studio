import { afterEach, expect, it, vi } from "vitest";
import { captureInput } from "./capture-input";

afterEach(() => vi.unstubAllGlobals());

function workletHarness() {
  const createObjectURL = vi.fn(() => "blob:local-processor");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    },
  );
  const port = {
    onmessage: null as ((message: { data: Float32Array[] }) => void) | null,
    close: vi.fn(),
  };
  const worklet = {
    port,
    onprocessorerror: null as (() => void) | null,
    disconnect: vi.fn(),
  };
  const construct = vi.fn();
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      constructor(...args: unknown[]) {
        construct(...args);
        return worklet;
      }
    },
  );
  const addModule = vi.fn().mockResolvedValue(undefined);
  const fallback = { disconnect: vi.fn(), onaudioprocess: null };
  const createScriptProcessor = vi.fn(() => fallback);
  const context = {
    audioWorklet: { addModule },
    createScriptProcessor,
    state: "running",
  } as unknown as AudioContext;
  return {
    context,
    worklet,
    construct,
    addModule,
    revokeObjectURL,
    createScriptProcessor,
    fallback,
  };
}

it("forwards worklet channels separately and closes the port on release", async () => {
  const h = workletHarness();
  const receive = vi.fn();
  const interrupted = vi.fn();
  const input = await captureInput(h.context, 2, receive, interrupted);
  expect(h.addModule).toHaveBeenCalledWith("blob:local-processor");
  expect(h.revokeObjectURL).toHaveBeenCalledWith("blob:local-processor");
  expect(h.construct).toHaveBeenCalledWith(h.context, "savia-capture-input", {
    channelCount: 2,
    channelCountMode: "explicit",
    outputChannelCount: [1],
  });
  expect(h.createScriptProcessor).not.toHaveBeenCalled();
  const channels = [Float32Array.of(0.2), Float32Array.of(0.5)];
  h.worklet.port.onmessage?.({ data: channels });
  expect(receive).toHaveBeenCalledWith(...channels);
  h.worklet.onprocessorerror?.();
  expect(interrupted).toHaveBeenCalledOnce();
  input.dispose();
  expect(h.worklet.port.onmessage).toBeNull();
  expect(h.worklet.onprocessorerror).toBeNull();
  expect(h.worklet.port.close).toHaveBeenCalledOnce();
  expect(h.worklet.disconnect).toHaveBeenCalledOnce();
});

it("releases the module URL and falls back when worklet loading is blocked", async () => {
  const h = workletHarness();
  h.addModule.mockRejectedValueOnce(
    new DOMException("Blocked", "SecurityError"),
  );
  const input = await captureInput(h.context, 1, vi.fn(), vi.fn());
  expect(h.revokeObjectURL).toHaveBeenCalledWith("blob:local-processor");
  expect(h.createScriptProcessor).toHaveBeenCalledWith(2048, 1, 1);
  expect(h.construct).not.toHaveBeenCalled();
  expect(input.node).toBe(h.fallback);
  input.dispose();
  expect(h.fallback.onaudioprocess).toBeNull();
  expect(h.fallback.disconnect).toHaveBeenCalledOnce();
});
