import { LOADING_DELAY_MS } from "@/components/admin/use-loading-delay";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { AppServices } from "@/app-services";
import { setStudioRuntime } from "@/features/studio-engine/runtime";
import { SaviaFlowsPage } from "./savia-flows-page";
import { StudioFlowsEntry } from "./studio-entry";
vi.mock("@/i18n/core", () => ({ useMessages: () => (key: string) => key }));
const access = vi.hoisted(() => ({ canAccess: true, isPending: false }));
vi.mock("ra-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ra-core")>()),
  useCanAccess: () => access,
}));
afterEach(() => {
  cleanup();
  access.canAccess = true;
  access.isPending = false;
  vi.unstubAllEnvs();
  setStudioRuntime({ embedded: false });
});
describe("retired Studio workflow entry", () => {
  it("opens the replacement catalog in the currently selected tenant", () => {
    setStudioRuntime({ embedded: true, tenantId: 101 });
    render(<StudioFlowsEntry />);
    expect(
      screen.getByRole("link", { name: "Open Savia Flows" }),
    ).toHaveAttribute("href", "/savia-flows?tenantId=101");
    expect(screen.queryByText("Guardar borrador")).not.toBeInTheDocument();
  });
  it("does not assume a tenant in standalone contexts", () => {
    render(<StudioFlowsEntry />);
    expect(
      screen.getByRole("link", { name: "Open Savia Flows" }),
    ).toHaveAttribute("href", "/savia-flows");
  });
  it("explains that Flows is disabled and omits the Studio link", () => {
    vi.stubEnv("VITE_SAVIA_FLOWS_DISABLED", "true");
    render(<StudioFlowsEntry />);
    expect(
      screen.getByText("Savia Flows is disabled in this environment."),
    ).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Open Savia Flows" }),
    ).not.toBeInTheDocument();
  });

  it("shows the availability message before loading tenants in a branch Preview", () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_SAVIA_FLOWS_DISABLED", "true");
    const get = vi.fn().mockResolvedValue([]);
    const services = {
      apiClient: { get, requestResponse: vi.fn() },
    } as unknown as AppServices;
    render(
      <MemoryRouter>
        <SaviaFlowsPage services={services} />
      </MemoryRouter>,
    );
    expect(
      screen.getByText("Savia Flows is disabled in this environment."),
    ).toBeVisible();
    expect(screen.queryByTitle("Savia Flows editor")).not.toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
    expect(services.apiClient.requestResponse).not.toHaveBeenCalled();
  });

  it("keeps the tenant catalog and frame closed while access is pending or denied", async () => {
    const get = vi.fn();
    const services = {
      apiClient: { get, requestResponse: vi.fn() },
    } as unknown as AppServices;
    access.canAccess = false;
    access.isPending = true;
    const view = () => (
      <MemoryRouter initialEntries={["/savia-flows?tenantId=101"]}>
        <SaviaFlowsPage services={services} />
      </MemoryRouter>
    );
    const { rerender } = render(view());
    expect(
      await screen.findByText(
        "Loading Savia Flows…",
        {},
        { timeout: LOADING_DELAY_MS + 2000 },
      ),
    ).toBeVisible();
    expect(get).not.toHaveBeenCalled();
    expect(services.apiClient.requestResponse).not.toHaveBeenCalled();
    expect(screen.queryByTitle("Savia Flows editor")).not.toBeInTheDocument();
    access.isPending = false;
    rerender(view());
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Savia Flows is available to active tenant members.",
    );
    expect(get).not.toHaveBeenCalled();
    expect(services.apiClient.requestResponse).not.toHaveBeenCalled();
    expect(screen.queryByTitle("Savia Flows editor")).not.toBeInTheDocument();
  });

  it("shows immediate feedback until the selected tenant editor loads", async () => {
    const services = {
      apiClient: {
        requestResponse: vi.fn(async () =>
          Response.json({ user: { sub: "current" } }),
        ),
        get: vi.fn().mockResolvedValue({
          data: [
            {
              id: "tenant-101",
              tenantId: 101,
              label: "Tenant 101",
              kind: "tenant",
              apiBasePath: "/v1/studio/101",
            },
          ],
        }),
      },
    } as unknown as AppServices;
    render(
      <MemoryRouter initialEntries={["/savia-flows"]}>
        <SaviaFlowsPage services={services} />
      </MemoryRouter>,
    );

    const frame = await screen.findByTitle("Savia Flows editor");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading Savia Flows…",
    );

    expect(services.apiClient.requestResponse).toHaveBeenCalledWith(
      "/v1/savia-flows/auth/user?tenant=tenant%3A101",
      expect.objectContaining({ method: "GET" }),
    );
    fireEvent.load(frame);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
