// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { SidebarProvider } from "../ui/sidebar";
import { NavMain } from "./nav-main";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../ui/tooltip", () => {
  throw new Error("Sidebar hints must not load the editor tooltip library");
});

it("keeps collapsed links named and dismisses pointer and keyboard hints", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const hint = () => document.querySelector('[role="tooltip"]');
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <SidebarProvider>
            <NavMain
              title="Flows"
              groups={[{ items: [{ title: "Workflows", url: "/workflows" }] }]}
            />
          </SidebarProvider>
        </MemoryRouter>,
      ),
    );
    const link = host.querySelector("a")!;
    const toggle = host.querySelector("button")!;
    act(() => link.focus());
    expect(hint()).toBeNull();
    act(() => toggle.click());
    expect(link.getAttribute("aria-label")).toBe("Workflows");
    expect(toggle.getAttribute("aria-label")).toBe("Toggle sidebar");
    act(() => link.blur());
    act(() => link.focus());
    expect(hint()?.textContent).toBe("Workflows");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(hint()).toBeNull();
    expect(document.activeElement).toBe(link);
    act(() => {
      link
        .querySelector("span")!
        .dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    });
    expect(hint()?.textContent).toBe("Workflows");
    act(() => {
      host.dispatchEvent(new Event("scroll"));
    });
    expect(hint()).toBeNull();
    act(() => toggle.click());
    expect(link.hasAttribute("aria-label")).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
