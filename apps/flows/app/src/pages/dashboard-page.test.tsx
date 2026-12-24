// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, MemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import * as loader from "./workflows-loader";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardPage } from "./dashboard-page";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const onTemplatesImport = vi.hoisted(() => vi.fn());
vi.mock("./templates-page", () => {
  onTemplatesImport();
  return {};
});
const onListImport = vi.hoisted(() => vi.fn());
vi.mock("./workflows-page", () => {
  onListImport();
  return {};
});

const state = vi.hoisted(() => ({
  role: "admin",
  billingUnavailable: true,
  orgId: "tenant:101",
}));
vi.mock("@/components/auth-context", () => ({
  useAuth: () => ({
    organization: { id: state.orgId, name: "Local tenant", role: state.role },
    user: { platformAdmin: false },
  }),
}));
vi.mock("@/services/billing-service", () => ({
  useBilling: () => ({
    billing: null,
    billingError: state.billingUnavailable
      ? new Error("Resource not found")
      : null,
    isBillingLoading: false,
  }),
}));
vi.mock("@/services/dashboard-service", () => ({
  useDashboard: () => ({
    dashboardStats: { workflows: 12, executions: { total: 7 } },
    dashboardStatsError: null,
    isDashboardStatsLoading: false,
  }),
}));
vi.mock("@/services/workflow-catalog", () => ({
  createWorkflow: vi.fn(),
  useWorkflows: () => ({ mutateWorkflows: vi.fn() }),
}));
vi.mock("@/services/type-service", () => ({
  useNodeTypes: () => ({ nodeTypes: [] }),
}));
vi.mock("@/hooks/use-org-url", () => ({
  useOrgUrl: () => ({ getOrgUrl: (path: string) => `/org/tenant:101/${path}` }),
}));
vi.mock("@/hooks/use-page", () => ({
  usePageBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }),
}));
vi.mock("@/components/tour", () => ({ useTour: () => ({ start: vi.fn() }) }));
vi.mock("@/components/layouts/inset-layout", () => ({
  InsetLayout: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/components/inset-error", () => ({
  InsetError: ({ errorMessage }: { errorMessage: string }) => (
    <p>{errorMessage}</p>
  ),
}));
vi.mock("@/components/workflow/create-workflow-dialog", () => {
  return {
    CreateWorkflowDialog({
      open,
      onOpenChange,
    }: {
      open: boolean;
      onOpenChange: (open: boolean) => void;
    }) {
      const [draft, setDraft] = useState("");
      return open ? (
        <button
          data-draft
          onClick={() => {
            setDraft("Saved draft");
            onOpenChange(false);
          }}
        >
          {draft || "New draft"}
        </button>
      ) : null;
    },
  };
});

beforeEach(() => {
  // Only the prefetch test controls the connection and timer. Other tests
  // must not import the lazy modules while rendering the dashboard.
  Object.defineProperty(navigator, "connection", {
    value: { saveData: true, effectiveType: "4g" },
    configurable: true,
  });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "connection");
  state.role = "admin";
  state.orgId = "tenant:101";
  state.billingUnavailable = true;
});

function render() {
  return renderToStaticMarkup(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

describe("local Savia Flows dashboard", () => {
  it("shows local statistics and workflow actions without a cloud billing service", () => {
    const html = render();
    expect(html).toContain("View Workflows");
    expect(html).toContain("View Executions");
    expect(html).toContain("Create Workflow");
    expect(html).not.toContain("Resource not found");
    expect(html).not.toContain("Manage Billing");
    expect(html).not.toContain("Describe what you want");
  });

  it("does not offer workflow creation to a read-only member", () => {
    state.role = "member";
    state.billingUnavailable = false;
    const html = render();
    expect(html).toContain("View Workflows");
    expect(html).not.toContain("Create Workflow");
  });
});

it("retains a draft only within the same authorized organization", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const mount = () =>
    act(async () => {
      root.render(
        <MemoryRouter>
          <DashboardPage />
        </MemoryRouter>,
      );
    });
  const create = () =>
    Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Create Workflow",
    );
  const open = async () => {
    await act(async () => {
      create()!.click();
    });
  };
  try {
    state.role = "member";
    await mount();
    expect(create()).toBeUndefined();
    state.role = "owner";
    await mount();
    expect(host.querySelector("[data-draft]")).toBeNull();
    await open();
    expect(host.textContent).toContain("New draft");
    await act(async () =>
      host.querySelector<HTMLButtonElement>("[data-draft]")!.click(),
    );
    await open();
    expect(host.textContent).toContain("Saved draft");
    state.orgId = "tenant:202";
    await mount();
    expect(host.textContent).not.toContain("Saved draft");
    expect(host.textContent).toContain("New draft");
    state.role = "member";
    await mount();
    expect(host.querySelector("[data-draft]")).toBeNull();
    expect(create()).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
  }
});

it("warms list code only after the dashboard settles on an unrestricted connection", async () => {
  vi.useFakeTimers();
  const connection = { saveData: true, effectiveType: "4g" };
  Object.defineProperty(navigator, "connection", {
    value: connection,
    configurable: true,
  });
  const root = createRoot(document.createElement("div"));
  async function mount(key: number) {
    await act(async () =>
      root.render(
        <MemoryRouter key={key}>
          <DashboardPage />
        </MemoryRouter>,
      ),
    );
  }
  try {
    await mount(1);
    await vi.advanceTimersByTimeAsync(300);
    connection.saveData = false;
    connection.effectiveType = "slow-2g";
    await mount(2);
    await vi.advanceTimersByTimeAsync(300);
    connection.effectiveType = "4g";
    await mount(3);
    await vi.advanceTimersByTimeAsync(200);
    await mount(4);
    await vi.advanceTimersByTimeAsync(100);
    await vi.dynamicImportSettled();
    expect(onListImport).not.toHaveBeenCalled();
    expect(onTemplatesImport).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    await vi.dynamicImportSettled();
    expect(onListImport).toHaveBeenCalledOnce();
    expect(onTemplatesImport).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(navigator, "connection");
    vi.useRealTimers();
  }
});

it.each([true, false])(
  "commits the Workflows link immediately only for a warm page (warm=%s)",
  async (warm) => {
    const ready = vi
      .spyOn(loader, "getLoadedWorkflowsPage")
      .mockReturnValue(warm ? () => <main /> : undefined);
    const host = document.createElement("div");
    const root = createRoot(host);
    const path = "/org/tenant:101/workflows";
    const router = createMemoryRouter([
      { path: "/", element: <DashboardPage /> },
      { path, element: <input placeholder="Search workflows..." /> },
    ]);
    const updates: boolean[] = [];
    const unsubscribe = router.subscribe((state, options) => {
      if (state.location.pathname === path) updates.push(options.flushSync);
    });
    try {
      await act(async () => root.render(<RouterProvider router={router} />));
      const link = host.querySelector<HTMLAnchorElement>(
        '[data-tour="workflows-card"] a',
      )!;
      expect(link.getAttribute("href")).toBe(path);
      for (const modifier of ["metaKey", "ctrlKey", "shiftKey", "altKey"]) {
        const event = new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          [modifier]: true,
        });
        // Observe the event after React and suppress jsdom's native navigation.
        let handled: boolean | undefined;
        host.addEventListener(
          "click",
          (click) => {
            handled = click.defaultPrevented;
            click.preventDefault();
          },
          { once: true },
        );
        link.dispatchEvent(event);
        expect(handled).toBe(false);
      }
      expect(router.state.location.pathname).toBe("/");
      await act(async () => {
        link.click();
        if (warm)
          expect(
            host.querySelector("input[placeholder='Search workflows...']"),
          ).not.toBeNull();
      });
      expect(updates).toEqual([warm]);
      expect(router.state.location.pathname).toBe(path);
      await act(async () => {
        await router.navigate(-1);
      });
      expect(host.querySelector('[data-tour="workflows-card"]')).not.toBeNull();
    } finally {
      unsubscribe();
      await act(async () => root.unmount());
      router.dispose();
      ready.mockRestore();
    }
  },
);
