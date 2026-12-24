import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rotateSessionScope } from "@/auth/session-scope";
import { ActiveTenantSelector } from "./active-tenant-selector";

const realtime = vi.hoisted(() => ({
  refresh: undefined as undefined | (() => void | Promise<unknown>),
}));
vi.mock("@/realtime/use-realtime-refresh", () => ({
  useRealtimeRefresh: (options: { refresh: () => void | Promise<unknown> }) => {
    realtime.refresh = options.refresh;
    return { changed: false, reload: vi.fn(), status: "live" };
  },
}));

afterEach(() => {
  cleanup();
  realtime.refresh = undefined;
});

describe("ActiveTenantSelector", () => {
  it("offers retry after an initial active-tenant lookup fails", async () => {
    const client = {
      activeTenant: vi
        .fn()
        .mockRejectedValueOnce(new Error("Network error"))
        .mockResolvedValueOnce({
          activeTenantId: 202,
          tenants: [
            { id: 101, name: "Organización Norte" },
            { id: 202, name: "Organización Sur" },
          ],
        }),
    };
    const user = userEvent.setup();

    render(<ActiveTenantSelector client={client} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load workspaces.",
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByLabelText("Active workspace")).toHaveValue("202");
    expect(client.activeTenant).toHaveBeenCalledTimes(2);
  });

  it("keeps the selector hidden after a successful lookup with one tenant", async () => {
    const client = {
      activeTenant: vi
        .fn()
        .mockResolvedValueOnce({
          activeTenantId: 202,
          tenants: [{ id: 202, name: "Organización Sur" }],
        })
        .mockRejectedValueOnce(new Error("Temporary refresh failure")),
    };

    render(<ActiveTenantSelector client={client} />);
    await waitFor(() => expect(client.activeTenant).toHaveBeenCalledTimes(1));
    await act(async () => Promise.resolve());
    act(() => {
      void realtime.refresh?.();
    });
    await waitFor(() => expect(client.activeTenant).toHaveBeenCalledTimes(2));

    expect(screen.queryByLabelText("Active workspace")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores a pending lookup from the previous principal", async () => {
    let resolveOld!: (value: {
      activeTenantId: number;
      tenants: { id: number; name: string }[];
    }) => void;
    const oldLookup = new Promise<{
      activeTenantId: number;
      tenants: { id: number; name: string }[];
    }>((resolve) => {
      resolveOld = resolve;
    });
    const client = {
      activeTenant: vi
        .fn()
        .mockReturnValueOnce(oldLookup)
        .mockResolvedValueOnce({
          activeTenantId: 404,
          tenants: [
            { id: 303, name: "Nueva Norte" },
            { id: 404, name: "Nueva Sur" },
          ],
        }),
    };

    render(<ActiveTenantSelector client={client} />);
    await waitFor(() => expect(client.activeTenant).toHaveBeenCalledTimes(1));

    act(() => rotateSessionScope("principal-change"));

    expect(await screen.findByLabelText("Active workspace")).toHaveValue("404");
    await act(async () => {
      resolveOld({
        activeTenantId: 101,
        tenants: [
          { id: 101, name: "Organización Norte" },
          { id: 202, name: "Organización Sur" },
        ],
      });
    });

    expect(screen.getByLabelText("Active workspace")).toHaveValue("404");
    expect(
      screen.queryByRole("option", { name: "Organización Norte" }),
    ).toBeNull();
    expect(client.activeTenant).toHaveBeenCalledTimes(2);
  });

  it("does not let an older refresh replace a confirmed tenant selection", async () => {
    let resolveRefresh!: (value: {
      activeTenantId: number;
      tenants: { id: number; name: string }[];
    }) => void;
    let resolveSave!: (value: {
      activeTenantId: number;
      tenants: { id: number; name: string }[];
    }) => void;
    const staleRefresh = new Promise<{
      activeTenantId: number;
      tenants: { id: number; name: string }[];
    }>((resolve) => {
      resolveRefresh = resolve;
    });
    const pendingSave = new Promise<{
      activeTenantId: number;
      tenants: { id: number; name: string }[];
    }>((resolve) => {
      resolveSave = resolve;
    });
    const tenantA = {
      activeTenantId: 101,
      tenants: [
        { id: 101, name: "Organización Norte" },
        { id: 202, name: "Organización Sur" },
      ],
    };
    const tenantB = { ...tenantA, activeTenantId: 202 };
    const client = {
      activeTenant: vi
        .fn()
        .mockResolvedValueOnce(tenantA)
        .mockReturnValueOnce(staleRefresh),
      setActiveTenant: vi.fn().mockReturnValue(pendingSave),
    };
    const user = userEvent.setup();

    render(<ActiveTenantSelector client={client} />);
    const selector = await screen.findByLabelText("Active workspace");
    act(() => {
      void realtime.refresh?.();
    });
    expect(client.activeTenant).toHaveBeenCalledTimes(2);

    await user.selectOptions(selector, "202");
    await act(async () => resolveSave(tenantB));
    expect(selector).toHaveValue("202");
    await act(async () => resolveRefresh(tenantA));

    expect(selector).toHaveValue("202");
  });

  it("persists an eligible active tenant through the API", async () => {
    const setActiveTenant = vi.fn().mockResolvedValue({
      activeTenantId: 202,
      tenants: [
        { id: 101, name: "Organización Norte" },
        { id: 202, name: "Organización Sur" },
      ],
    });
    const client = {
      activeTenant: vi.fn().mockResolvedValue({
        activeTenantId: 101,
        tenants: [
          { id: 101, name: "Organización Norte" },
          { id: 202, name: "Organización Sur" },
        ],
      }),
      setActiveTenant,
    };
    const user = userEvent.setup();

    render(<ActiveTenantSelector client={client} />);

    await user.selectOptions(
      await screen.findByLabelText("Active workspace"),
      "202",
    );

    await waitFor(() => expect(setActiveTenant).toHaveBeenCalledWith(202));
  });

  it("handles errors and retains confirmed tenant", async () => {
    const client = {
      activeTenant: vi.fn().mockResolvedValue({
        activeTenantId: 101,
        tenants: [
          { id: 101, name: "Organización Norte" },
          { id: 202, name: "Organización Sur" },
        ],
      }),
      setActiveTenant: vi.fn().mockRejectedValue(new Error("No disponible")),
    };
    const user = userEvent.setup();

    render(<ActiveTenantSelector client={client} />);
    const selector = await screen.findByLabelText("Active workspace");
    await user.selectOptions(selector, "202");

    expect(await screen.findByRole("alert")).toHaveTextContent("No disponible");
    expect(selector).toHaveValue("101");
  });
});
