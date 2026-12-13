// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";
import { routes } from "./routes";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  authenticated: false,
  requested: vi.fn(),
  finish: () => {},
}));
vi.mock("./components/auth-context", () => ({
  useAuth: () => ({ isAuthenticated: state.authenticated, isLoading: false }),
}));
vi.mock("./components/org-layout", () => ({
  OrgLayout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("./components/layouts/app-layout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("./components/layouts/admin-layout", () => {
  throw new Error(
    "The embedded dashboard must not load the standalone admin layout",
  );
});
vi.mock("./pages/dashboard-page", () => ({
  DashboardPage: () => <p>Overview</p>,
}));
vi.mock("./pages/workflows-page", async () => {
  state.requested();
  await new Promise<void>((resolve) => {
    state.finish = resolve;
  });
  return { WorkflowsPage: () => <p>Workflow catalog</p> };
});

it("leaves deferred routes behind the auth guard and displays progress in the layout", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const path = "/org/tenant:18/workflows";
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  try {
    await act(async () => root.render(<RouterProvider router={router} />));
    expect(router.state.location.pathname).toBe("/login");
    expect(state.requested).not.toHaveBeenCalled();
    state.authenticated = true;
    await act(async () => {
      await router.navigate("/org/tenant:18/dashboard");
    });
    expect(host.textContent).toContain("Overview");
    expect(state.requested).not.toHaveBeenCalled();
    await act(async () => {
      await router.navigate(path);
    });
    expect(host.querySelector('main [role="status"]')?.textContent).toContain(
      "Loading",
    );
    await vi.waitFor(() => expect(state.requested).toHaveBeenCalledOnce());
    await act(async () => {
      state.finish();
      await vi.dynamicImportSettled();
    });
    expect(host.textContent).toContain("Workflow catalog");
    expect(host.querySelector('[role="status"]')).toBeNull();
    await act(async () => {
      await router.navigate("/org/tenant:18/dashboard");
    });
    await act(async () => {
      await router.navigate(path);
    });
    expect(host.textContent).toContain("Workflow catalog");
    expect(state.requested).toHaveBeenCalledOnce();
  } finally {
    state.finish();
    await act(async () => root.unmount());
    router.dispose();
  }
});

it("excludes standalone management routes while preserving org settings and public forms", () => {
  const paths = routes.map((route) => route.path);
  expect(
    paths.filter((path) => /^\/(?:admin|settings)(?:\/|$)/.test(path ?? "")),
  ).toEqual([]);
  for (const path of [
    "/org",
    "/members",
    "/billing",
    "/org/:organizationId/billing",
    "/org/:organizationId/members",
  ]) {
    expect(paths).not.toContain(path);
  }
  for (const path of [
    "/org/:organizationId/dashboard",
    "/org/:organizationId/api-keys",
    "/org/:organizationId/secrets",
    "/forms/:workflowId",
    "/feedback/:signedToken",
  ]) {
    expect(paths).toContain(path);
  }
});
