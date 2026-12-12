import { describe, expect, it, vi } from "vitest";
import { shellBootstrapJs } from "../src/plugin-store";

function mount(query: string) {
  const js = shellBootstrapJs();
  const context = js.slice(
    js.indexOf("const routePath ="),
    js.indexOf("const pending = new Map()", js.indexOf("const routePath =")),
  );
  const resize = js.slice(
    js.indexOf("let lastHeight = 0;"),
    js.indexOf("const standby ="),
  );
  const root = {
    scrollHeight: 840,
    getBoundingClientRect: () => ({ height: 320 }),
  };
  const postMessage = vi.fn();
  let resized: (() => void) | undefined;
  class Observer {
    constructor(callback: () => void) {
      resized = callback;
    }
    observe(element: unknown) {
      expect(element).toBe(root);
    }
  }
  new Function(
    "params",
    "root",
    "document",
    "parent",
    "ResizeObserver",
    "addEventListener",
    "requestAnimationFrame",
    context + resize,
  )(
    new URLSearchParams(query),
    root,
    {},
    { postMessage },
    Observer,
    vi.fn(),
    (callback: () => void) => callback(),
  );
  return { root, postMessage, resized };
}

describe("Store screen height", () => {
  it.each(["route=policies&routeId=portfolio", "screen=accounts"])(
    "tracks natural content height for %s",
    (query) => {
      const { root, postMessage, resized } = mount(query);
      expect(postMessage).toHaveBeenCalledWith(
        { ns: "savia-plugin", type: "resize", height: 840 },
        "*",
      );
      resized?.();
      expect(postMessage).toHaveBeenCalledTimes(1);
      root.scrollHeight = 380;
      resized?.();
      expect(postMessage).toHaveBeenLastCalledWith(
        { ns: "savia-plugin", type: "resize", height: 380 },
        "*",
      );
    },
  );
  it.each([
    "",
    "route=unresolved",
    "screen=accounts&panel=1",
    "route=claims&routeId=claims&panel=1",
  ])("leaves host-managed heights unchanged for %s", (query) => {
    const { postMessage, resized } = mount(query);
    expect(resized).toBeUndefined();
    expect(postMessage).not.toHaveBeenCalled();
  });
});
