// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/components/auth-context", () => ({
  useAuth: () => ({ organization: { id: "org-a" } }),
}));
vi.mock("@/config/api", () => ({ getApiBaseUrl: () => "/api" }));

import { NativeFlowsCatalog } from "./native-flows-catalog";

describe("NativeFlowsCatalog pagination", () => {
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
            null,
            createElement(NativeFlowsCatalog, { searchTerm }),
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
});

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
