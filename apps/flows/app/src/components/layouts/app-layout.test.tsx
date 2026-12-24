// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { AppLayout } from "./app-layout";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it("keeps the desktop sidebar rail out of the drawer and closes it on navigation or resize", async () => {
  let compact = true;
  const changes = new EventTarget();
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    matches: compact && query.includes("max-width: 1199px"),
    addEventListener: changes.addEventListener.bind(changes),
    removeEventListener: changes.removeEventListener.bind(changes),
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const drawer = () =>
    document.querySelector<HTMLElement>(
      '[role="dialog"][data-sidebar="sidebar"]',
    );
  const resize = (small: boolean) => {
    compact = small;
    changes.dispatchEvent(new Event("change"));
  };
  try {
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={["/"]}>
          <AppLayout
            sidebar={{
              title: "Flows",
              groups: [{ items: [{ title: "Workflows", url: "/workflows" }] }],
            }}
          >
            <div>My workspace</div>
          </AppLayout>
        </MemoryRouter>,
      ),
    );
    const menu = host.querySelector<HTMLButtonElement>(
      ".flows-mobile-navigation button",
    )!;
    await act(async () => menu.click());
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    expect(drawer()).not.toBeNull();
    expect(drawer()!.querySelector('[data-sidebar="rail"]')).toBeNull();
    await act(async () => drawer()!.querySelector("a")!.click());
    expect(drawer()).toBeNull();
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    await act(async () => menu.click());
    expect(drawer()).not.toBeNull();
    await act(async () => resize(false));
    expect(drawer()).toBeNull();
    expect(host.querySelector('[data-sidebar="rail"]')).not.toBeNull();
    await act(async () => resize(true));
    expect(drawer()).toBeNull();
    expect(menu.getAttribute("aria-expanded")).toBe("false");
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
