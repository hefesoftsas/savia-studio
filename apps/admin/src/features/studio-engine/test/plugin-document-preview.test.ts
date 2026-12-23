import { afterEach, expect, it, vi } from "vitest";
import { openPluginDocument } from "../plugin-document-preview";

afterEach(() => vi.unstubAllGlobals());

function setup(gesture = true) {
  const pipe = { postMessage: vi.fn(), close: vi.fn(), onmessage: vi.fn() };
  const port = { postMessage: vi.fn(), close: vi.fn(), onmessage: vi.fn() };
  vi.stubGlobal("BroadcastChannel", class { constructor() { return pipe; } });
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("open", vi.fn(() => ({})));
  vi.stubGlobal("navigator", { userActivation: { isActive: gesture } });
  let active = true;
  const dispose = openPluginDocument(port as unknown as MessagePort, () => active);
  return { pipe, port, dispose, revoke: () => { active = false; } };
}

it("requires a gesture", () => {
  const { port } = setup(false);
  expect(port.postMessage).toHaveBeenCalledWith(false);
  expect(window.open).not.toHaveBeenCalled();
});

it("delivers one file after the viewer is ready", () => {
  const { pipe, port } = setup();
  const data = new File(["test"], "Informe.docx");
  port.onmessage({ data });
  expect(pipe.postMessage).not.toHaveBeenCalled();
  pipe.onmessage({ data: "ready" });
  expect(pipe.postMessage).toHaveBeenCalledWith(data);
  expect(port.close).toHaveBeenCalled();
});

it.each(["test.html", "test.pdf"])("rejects invalid or revoked files %s", (name) => {
  const { pipe, port, revoke } = setup();
  port.onmessage({ data: new File(["test"], name) });
  if (name.endsWith("pdf")) revoke();
  pipe.onmessage({ data: "ready" });
  expect(pipe.postMessage).toHaveBeenCalledWith(null);
});
