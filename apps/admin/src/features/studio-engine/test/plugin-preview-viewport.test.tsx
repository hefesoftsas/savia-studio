// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PreviewViewport, type PreviewWidth } from "../plugin-preview-viewport";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("coalesces host layout changes without resizing the live iframe during observer delivery", () => {
  let notify!: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  let nextId = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextId, callback);
    return nextId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const flush = () =>
    act(() => {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(0);
    });

  function preview(width: PreviewWidth) {
    return (
      <PreviewViewport width={width}>
        <iframe title="Live plugin" sandbox="allow-scripts" />
      </PreviewViewport>
    );
  }
  const view = render(preview(0));
  const iframe = view.getByTitle("Live plugin");
  const surface = iframe.parentElement!;
  const host = surface.parentElement!;
  function resize(width: number, height: number) {
    Object.defineProperties(host, {
      clientWidth: { value: width, configurable: true },
      clientHeight: { value: height, configurable: true },
    });
    act(() => notify());
  }

  resize(998, 400);
  flush();
  expect(surface.style.width).toBe("998px");
  resize(700, 300);
  resize(384, 180);
  expect(frames.size).toBe(1);
  expect(surface.style.width).toBe("998px");
  flush();
  expect(surface.style.width).toBe("384px");
  expect(surface.style.height).toBe("180px");
  view.rerender(preview(768));
  expect(surface.style.width).toBe("768px");
  expect(surface.style.height).toBe("360px");
  expect(surface.style.transform).toBe("scale(0.5)");
  resize(0, 0);
  flush();
  expect(surface.style.height).toBe("360px");
  resize(1280, 800);
  flush();
  expect(surface.style.width).toBe("768px");
  expect(surface.style.height).toBe("800px");
  expect(surface.style.transform).toBe("");
  expect(view.getByTitle("Live plugin")).toBe(iframe);
  expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");

  resize(640, 480);
  view.unmount();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
});
