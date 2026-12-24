import { afterEach, expect, it, vi } from "vitest";
import { watchVisualViewport } from "./visual-viewport";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps fixed panels inside the visible area when the keyboard overlays the page", () => {
  vi.useFakeTimers();
  vi.stubGlobal("innerHeight", 800);
  const viewport = Object.assign(new EventTarget(), {
    height: 800,
    offsetTop: 0,
    scale: 1,
  });
  vi.stubGlobal("visualViewport", viewport);
  const stop = watchVisualViewport();
  const root = document.documentElement;
  const value = (name: string) =>
    root.style.getPropertyValue("--savia-visible-" + name);
  try {
    expect(root).not.toHaveAttribute("data-reduced-viewport");
    viewport.height = 440;
    viewport.dispatchEvent(new Event("resize"));
    viewport.offsetTop = 24;
    viewport.dispatchEvent(new Event("scroll"));
    vi.advanceTimersToNextFrame();
    expect(root).toHaveAttribute("data-reduced-viewport");
    expect(value("height")).toBe("440px");
    expect(value("top")).toBe("24px");
    expect(value("bottom")).toBe("336px");

    // A layout viewport that resizes with the keyboard needs no extra inset.
    vi.stubGlobal("innerHeight", 440);
    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersToNextFrame();
    expect(value("bottom")).toBe("");
    expect(root).not.toHaveAttribute("data-reduced-viewport");

    // Leave pinch zoom under browser control.
    viewport.height = 220;
    viewport.scale = 2;
    viewport.dispatchEvent(new Event("resize"));
    vi.advanceTimersToNextFrame();
    expect(value("height")).toBe("");
    viewport.scale = 1;
    viewport.dispatchEvent(new Event("resize"));
  } finally {
    stop?.();
  }
  vi.advanceTimersToNextFrame();
  expect(root).not.toHaveAttribute("data-reduced-viewport");
  expect(value("height")).toBe("");
});
