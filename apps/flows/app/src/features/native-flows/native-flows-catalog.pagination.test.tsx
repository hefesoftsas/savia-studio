// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/components/auth-context", () => ({
  useAuth: () => ({ organization: { id: "org-a" } }),
}));
vi.mock("@/config/api", () => ({ getApiBaseUrl: () => "/api" }));

import { NativeFlowsCatalog } from "./native-flows-catalog";

describe("NativeFlowsCatalog", () => {
  let container: HTMLDivElement;
  let root: Root | undefined;

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    vi.unstubAllGlobals();
  });

  async function render(searchTerm = "") {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        createElement(
          SWRConfig,
          { value: { provider: () => new Map(), dedupingInterval: 0 } },
          createElement(
            MemoryRouter,
            { initialEntries: ["/org/org-a/workflows"] },
            createElement(
              Routes,
              null,
              createElement(Route, {
                path: "/org/:organizationId/*",
                element: createElement(CatalogRoute, { searchTerm }),
              }),
            ),
          ),
        ),
      );
    });
    await settle();
  }

  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }

  async function clickButton(label: string) {
    const button = [...container.querySelectorAll("button")].find(
      (candidate) => candidate.textContent?.trim() === label,
    );
    if (!button) throw new Error(`Missing button: ${label}`);
    await act(async () =>
      button.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    await settle();
  }

  async function enterWorkflowName(name: string) {
    await clickButton("New data workflow");
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Workflow name"]',
    );
    if (!input) throw new Error("Missing workflow name input");
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setValue.call(input, name);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return input;
  }

  function stubCreate() {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    fetchMock.mockImplementation((_url, options: RequestInit) => {
      if (options.method === "POST") return pending;
      return Promise.resolve(Response.json({ data: [], nextCursor: null }));
    });
    return () =>
      finish(Response.json({ data: workflow("new-flow", "Refunds") }));
  }

  function createRequests() {
    return fetchMock.mock.calls.filter(
      ([, options]) => options.method === "POST",
    );
  }

  it("submits one create request while Enter is pressed repeatedly", async () => {
    const finish = stubCreate();
    await render();
    const input = await enterWorkflowName("Refunds");

    await clickButton("Create workflow");
    expect(createRequests()).toHaveLength(1);
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });

    expect(createRequests()).toHaveLength(1);
    await act(async () => finish());
    expect(container.querySelector("output")?.textContent).toBe(
      "/org/org-a/native-flows/new-flow",
    );
  });

  it("keeps the new organization's catalog open when an older create finishes", async () => {
    const finish = stubCreate();
    await render();
    await enterWorkflowName("Refunds");
    await clickButton("Create workflow");
    expect(createRequests()).toHaveLength(1);

    await clickButton("Switch organization");
    await act(async () => finish());

    expect(container.querySelector("output")?.textContent).toBe(
      "/org/org-b/workflows",
    );
    expect(
      container.querySelector('input[aria-label="Workflow name"]'),
    ).toBeNull();
  });

  it("loads older pages and keeps the load control available for unmatched searches", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [workflow("flow-1", "First page")],
            nextCursor: "older +1",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [workflow("flow-2", "Older refunds")],
            nextCursor: null,
          }),
          {
            status: 200,
          },
        ),
      );

    await render("refunds");
    expect(container.textContent).toContain(
      "No loaded Savia data workflows match this search",
    );
    await clickButton("Load more workflows");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Older refunds");
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/org-a/savia/native/workflows?cursor=older+%2B1",
    );
  });

  it("offers retry after an older-page request fails", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [workflow("flow-1", "First page")],
            nextCursor: "older-1",
          }),
          {
            status: 200,
          },
        ),
      )
      .mockRejectedValueOnce(new Error("temporary network failure"))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [workflow("flow-2", "Older page")],
            nextCursor: null,
          }),
          {
            status: 200,
          },
        ),
      );

    await render();
    await clickButton("Load more workflows");
    expect(container.textContent).toContain("temporary network failure");
    await clickButton("Retry loading more workflows");

    expect(container.textContent).toContain("Older page");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("treats a missing nextCursor as the end of an older host response", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ data: [workflow("flow-1", "First page")] }),
        {
          status: 200,
        },
      ),
    );

    await render();

    expect(container.textContent).toContain("First page");
    expect(
      [...container.querySelectorAll("button")].some((button) =>
        button.textContent?.includes("Load more workflows"),
      ),
    ).toBe(false);
  });

  it("expands and collapses loaded workflows", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        data: Array.from({ length: 4 }, (_, index) =>
          workflow(String(index), `Workflow ${index}`),
        ),
        nextCursor: null,
      }),
    );
    await render();
    const list = container.querySelector(".native-catalog-list")!;
    expect(list.getAttribute("data-expanded")).toBe("false");
    await clickButton("Show all loaded workflows");
    expect(list.getAttribute("data-expanded")).toBe("true");
    await clickButton("Show fewer workflows");
    expect(list.getAttribute("data-expanded")).toBe("false");
  });
});

function CatalogRoute({ searchTerm }: { searchTerm: string }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return createElement(
    "div",
    null,
    createElement("output", null, pathname),
    createElement(
      "button",
      { onClick: () => navigate("/org/org-b/workflows") },
      "Switch organization",
    ),
    createElement(NativeFlowsCatalog, { searchTerm }),
  );
}

function workflow(id: string, name: string) {
  return {
    id,
    name,
    revision: 1,
    enabled: 0,
    definition: {
      trigger: { type: "manual" },
      nodes: [{ id: "step_1", type: "transform", values: {} }],
    },
  };
}
