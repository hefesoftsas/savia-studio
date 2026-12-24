// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { loadTemplatesPage } from "./workflows-loader";
import { setFlowsLocale } from "@/savia/locale";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const calls = vi.hoisted(() => ({ read: vi.fn(), icons: vi.fn() }));
vi.mock("@/services/template-service", () => ({ useTemplates: calls.read }));
vi.mock("@/hooks/use-org-url", () => ({
  useOrgUrl: () => ({ getOrgUrl: (path: string) => "/org/current/" + path }),
}));
vi.mock("@/hooks/use-page", () => ({
  usePageBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }),
}));
vi.mock("@/components/layouts/inset-layout", () => ({
  InsetLayout: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("lucide-react/dynamic.mjs", () => {
  calls.icons();
  throw new Error("Icon chunk unavailable");
});

it("warms only code and keeps template links usable when the icon chunk fails", async () => {
  const { TemplatesPage } = await loadTemplatesPage();
  expect(calls.read).not.toHaveBeenCalled();
  expect(calls.icons).not.toHaveBeenCalled();
  const templates = Object.freeze(
    ["Zulu", "Alpha"].map((name) => ({
      id: name,
      name,
      description: "",
      tags: [],
      icon: "wand",
    })),
  );
  calls.read.mockReturnValue({
    templates,
    isTemplatesLoading: false,
    templatesError: null,
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <TemplatesPage />
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(calls.icons).toHaveBeenCalledOnce();
    expect(
      host.querySelector('input[placeholder="Search templates..."]'),
    ).not.toBeNull();
    expect(
      Array.from(host.querySelectorAll("a"), (a) => a.getAttribute("href")),
    ).toEqual(["/org/current/templates/Alpha", "/org/current/templates/Zulu"]);
    expect(host.querySelectorAll("a > div > svg")).toHaveLength(2);
  } finally {
    await act(async () => root.unmount());
  }
});

it("accepts a query during the initial request and filters the arriving results without replacing the input", async () => {
  const { TemplatesPage } = await loadTemplatesPage();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = async (loading: boolean) => {
    calls.read.mockReturnValue({
      templates: loading
        ? []
        : ["Alpha", "Bravo"].map((name) => ({
            id: name,
            name,
            description: "",
            tags: [],
            icon: "wand",
          })),
      isTemplatesLoading: loading,
      templatesError: null,
    });
    await act(async () =>
      root.render(
        <MemoryRouter>
          <TemplatesPage />
        </MemoryRouter>,
      ),
    );
  };
  try {
    await render(true);
    const search = host.querySelector("input")!;
    expect(search.getAttribute("aria-busy")).toBe("true");
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    expect(host.textContent).not.toContain("No templates found");
    search.focus();
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(search, "brav");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await render(false);
    expect(host.querySelector("input")).toBe(search);
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe("brav");
    expect(search.getAttribute("aria-busy")).toBe("false");
    expect(host.querySelectorAll("a")).toHaveLength(1);
    expect(host.querySelector("a h3")?.textContent).toBe("Bravo");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("bounds the card grid, searches all pages and resets pagination on filters", async () => {
  const { TemplatesPage } = await loadTemplatesPage();
  const templates = Array.from({ length: 31 }, (_, index) => ({
    id: String(index),
    name: "Template " + String(index).padStart(2, "0"),
    description: "",
    tags: index === 30 ? ["rare"] : ["common"],
    icon: "wand",
  }));
  calls.read.mockReturnValue({
    templates,
    isTemplatesLoading: false,
    templatesError: null,
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  const click = async (name: string) => {
    const button = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(name),
    );
    expect(button).toBeTruthy();
    await act(async () => button!.click());
  };
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <TemplatesPage />
        </MemoryRouter>,
      ),
    );
    expect(host.querySelectorAll("a")).toHaveLength(12);
    await click("Next");
    expect(host.querySelector("a")?.textContent).toContain("Template 12");
    await click("Next");
    expect(host.querySelectorAll("a")).toHaveLength(7);
    await click("Previous");
    await click("rare");
    expect(host.querySelectorAll("a")).toHaveLength(1);
    expect(host.querySelector("a")?.textContent).toContain("Template 30");
    await click("All");
    expect(host.querySelector("a")?.textContent).toContain("Template 00");
    await click("Next");
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "Template 30");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelectorAll("a")).toHaveLength(1);
    expect(host.querySelector("a")?.getAttribute("href")).toBe(
      "/org/current/templates/30",
    );
  } finally {
    await act(async () => root.unmount());
  }
});

it("localizes template discovery while preserving template names", async () => {
  const { TemplatesPage } = await loadTemplatesPage();
  calls.read.mockReturnValue({
    templates: [
      {
        id: "one",
        name: "Mi plantilla",
        description: "",
        tags: ["Ventas"],
        icon: "wand",
      },
    ],
    isTemplatesLoading: false,
    templatesError: null,
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    setFlowsLocale("es");
    await act(async () =>
      root.render(
        <MemoryRouter>
          <TemplatesPage />
        </MemoryRouter>,
      ),
    );
    expect(host.querySelector("input")?.getAttribute("aria-label")).toBe(
      "Buscar plantillas…",
    );
    expect(host.textContent).toContain("Mi plantilla");
    await act(async () => setFlowsLocale("pt"));
    expect(host.querySelector("input")?.getAttribute("aria-label")).toBe(
      "Buscar modelos…",
    );
    expect(host.textContent).toContain("Mi plantilla");
  } finally {
    await act(async () => root.unmount());
    setFlowsLocale("en");
  }
});
