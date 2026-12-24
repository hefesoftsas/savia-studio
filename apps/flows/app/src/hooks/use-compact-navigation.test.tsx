// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  useCompactLists,
  useCompactNavigation,
  useCompactSidebar,
} from "./use-compact-navigation";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

function Layout() {
  return (
    <div>
      {[
        useCompactNavigation() ? "phone" : "wide",
        useCompactLists() ? "cards" : "table",
        useCompactSidebar() ? "menu" : "sidebar",
      ].join("/")}
    </div>
  );
}

it("keeps phone, list and navigation breakpoints independent", async () => {
  let width = 820;
  let touch = false;
  const queries = new Map<string, EventTarget>();
  vi.stubGlobal("matchMedia", (query: string) => {
    const target = queries.get(query) ?? new EventTarget();
    queries.set(query, target);
    const matches = query.split(",").some((condition) => {
      const limit = Number(condition.match(/max-width: (\d+)px/)?.[1] ?? 0);
      return (
        width <= limit && (touch || !condition.includes("pointer: coarse"))
      );
    });
    return Object.assign(target, { matches });
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Layout />));
    expect(host.textContent).toBe("wide/cards/menu");
    width = 1080;
    await act(async () =>
      queries.forEach((target) => target.dispatchEvent(new Event("change"))),
    );
    expect(host.textContent).toBe("wide/table/menu");
    width = 1280;
    await act(async () =>
      queries.forEach((target) => target.dispatchEvent(new Event("change"))),
    );
    expect(host.textContent).toBe("wide/table/sidebar");
    touch = true;
    await act(async () =>
      queries.forEach((target) => target.dispatchEvent(new Event("change"))),
    );
    expect(host.textContent).toBe("wide/table/menu");
    width = 1367;
    await act(async () =>
      queries.forEach((target) => target.dispatchEvent(new Event("change"))),
    );
    expect(host.textContent).toBe("wide/table/sidebar");
    width = 390;
    await act(async () =>
      queries.forEach((target) => target.dispatchEvent(new Event("change"))),
    );
    expect(host.textContent).toBe("phone/cards/menu");
  } finally {
    await act(async () => root.unmount());
  }
});
