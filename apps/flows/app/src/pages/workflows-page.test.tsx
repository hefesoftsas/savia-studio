// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { WorkflowsPage } from "./workflows-page";
import { PageProvider } from "@/components/page-context";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const calls = vi.hoisted(() => ({
  read: vi.fn(),
  create: vi.fn(),
  native: vi.fn(),
  format: vi.fn(() => "today"),
}));
vi.mock("@/utils/date", () => ({ formatRelativeDate: calls.format }));
vi.mock("@/services/workflow-catalog", () => ({ useWorkflows: calls.read }));
vi.mock("@/components/auth-context", () => ({
  useAuth: () => ({ organization: { id: "current", role: "admin" }, user: {} }),
}));
vi.mock("@/hooks/use-org-url", () => ({
  useOrgUrl: () => ({ getOrgUrl: (path: string) => "/org/current/" + path }),
}));
vi.mock("@/components/workflow/create-workflow-dialog", () => ({
  CreateWorkflowDialog: (props: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
  }) => {
    calls.create(props.open);
    return (
      <button hidden={!props.open} onClick={() => props.onOpenChange(false)}>
        Close draft
      </button>
    );
  },
}));
vi.mock("@/features/native-flows/native-flows-catalog", () => ({
  NativeFlowsCatalog: (props: { searchTerm: string }) => {
    calls.native(props.searchTerm);
    return null;
  },
}));

it("keeps search live during the request, filters the response and mounts creation on demand", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = async (loading: boolean) => {
    calls.read.mockReturnValue({
      workflows: loading
        ? []
        : Object.freeze(
            ["Bravo", "Alpha"].map((name) => ({
              name,
              id: name,
              trigger: "manual",
              updatedAt: new Date().toISOString(),
            })),
          ),
      isWorkflowsLoading: loading,
      workflowsError: null,
      mutateWorkflows: vi.fn(),
    });
    await act(async () =>
      root.render(
        <MemoryRouter>
          <PageProvider>
            <WorkflowsPage />
          </PageProvider>
        </MemoryRouter>,
      ),
    );
  };
  try {
    await render(true);
    const input = host.querySelector<HTMLInputElement>(
      'input[placeholder="Search workflows..."]',
    )!;
    expect(input?.getAttribute("aria-busy")).toBe("true");
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    expect(calls.read).toHaveBeenCalledOnce();
    expect(calls.native).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("Create Workflow");
    expect(host.textContent).not.toContain("No workflows found");
    input.focus();
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "brav");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await render(false);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("brav");
    expect(input.getAttribute("aria-busy")).toBe("false");
    expect(calls.native).toHaveBeenLastCalledWith("brav");
    // Wrapped actions need their full height above the search controls.
    const templates = host.querySelector('a[href="/org/current/templates"]');
    expect(templates?.closest(".shrink-0.flex-wrap")).toBeTruthy();
    expect(host.querySelector('[aria-label="Open Bravo"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Open Alpha"]')).toBeNull();
    expect(calls.create).not.toHaveBeenCalled();
    const click = (name: string) =>
      act(async () => {
        Array.from(host.querySelectorAll("button"))
          .find((b) => b.textContent?.trim() === name)!
          .click();
      });
    await click("Create Workflow");
    expect(calls.create).toHaveBeenLastCalledWith(true);
    await click("Close draft");
    expect(calls.create).toHaveBeenLastCalledWith(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("bounds mounted cards and searches every workflow across pages", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const workflows = Object.freeze(
    Array.from({ length: 100_000 }, (_, index) => ({
      name: "Job " + String(99_999 - index).padStart(6, "0"),
      id: String(index),
      trigger: index % 2 ? "manual" : "scheduled",
      updatedAt: "2026-01-01T00:00:00Z",
    })),
  );
  calls.read.mockReturnValue({
    workflows,
    isWorkflowsLoading: false,
    workflowsError: null,
    mutateWorkflows: vi.fn(),
  });
  const cards = () => host.querySelectorAll('[aria-label^="Open Job "]');
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <PageProvider>
            <WorkflowsPage />
          </PageProvider>
        </MemoryRouter>,
      ),
    );
    expect(cards()).toHaveLength(12);
    expect(cards()[0].getAttribute("aria-label")).toBe("Open Job 000000");
    const next = host.querySelector<HTMLButtonElement>(
      '[aria-label="Next workflow page"]',
    )!;
    await act(async () => next.click());
    expect(cards()[0].getAttribute("aria-label")).toBe("Open Job 000012");
    const input = host.querySelector<HTMLInputElement>(
      'input[placeholder="Search workflows..."]',
    )!;
    input.focus();
    for (const query of ["099999", ""]) {
      calls.format.mockClear();
      calls.native.mockClear();
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(input, query);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(document.activeElement).toBe(input);
      // Only render the final page. Typing must not rebuild the old
      // cards or filter the native catalog for the previous query.
      expect(calls.format).toHaveBeenCalledTimes(query ? 1 : 12);
      expect(calls.native.mock.calls).toEqual([[query]]);
      expect(cards()).toHaveLength(query ? 1 : 12);
      expect(cards()[0].getAttribute("aria-label")).toBe(
        "Open Job " + (query || "000000"),
      );
    }
    const clickFilter = async (label: string) => {
      const button = Array.from(host.querySelectorAll("button")).find((b) =>
        b.textContent?.startsWith(label),
      );
      expect(button).toBeDefined();
      await act(async () => button!.click());
    };
    const region = host.querySelector<HTMLElement>(
      '[aria-label="Workflow results"]',
    )!;
    region.scrollTop = 350;
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Next workflow page"]')!
        .click(),
    );
    expect(region.scrollTop).toBe(0);
    await clickFilter("scheduled");
    expect(cards()[0].getAttribute("aria-label")).toBe("Open Job 000001");
    expect(
      host.querySelector('[aria-label="Workflow pages"]')?.textContent,
    ).toContain("1–12 of 50000");
    await clickFilter("All");
    expect(cards()[0].getAttribute("aria-label")).toBe("Open Job 000000");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
