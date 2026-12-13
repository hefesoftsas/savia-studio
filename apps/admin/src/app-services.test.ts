import { describe, expect, it, vi } from "vitest";
import { createAppServices } from "./app-services";
import { rotateSessionScope } from "./auth/session-scope";

describe("app services offline wipe", () => {
  it("keeps auth queries mounted until asynchronous workspace cleanup finishes", async () => {
    const services = createAppServices();
    services.queryClient.setQueryData(["auth", "checkAuth"], true);
    let finishCleanup!: () => void;
    let startCleanup!: () => void;
    const cleanupStarted = new Promise<void>((resolve) => {
      startCleanup = resolve;
    });
    vi.spyOn(services.localData, "clear").mockImplementation(() => {
      startCleanup();
      return new Promise<void>((resolve) => {
        finishCleanup = resolve;
      });
    });
    const logout = services.authProvider.logout({});
    await cleanupStarted;
    const authWhileCleaning = services.queryClient.getQueryData([
      "auth",
      "checkAuth",
    ]);
    finishCleanup();
    await logout;
    expect(authWhileCleaning).toBe(true);
    expect(
      services.queryClient.getQueryData(["auth", "checkAuth"]),
    ).toBeUndefined();
  });
  it("clears cached queries on logout so no client data survives the session", async () => {
    const services = createAppServices();
    services.queryClient.setQueryData(["users", "getList", {}], {
      data: [{ id: "p-1" }],
      total: 1,
    });
    services.queryClient.setQueryData(["pipeline", "cotizaciones", {}], {
      data: [],
    });

    await services.authProvider.logout({});

    expect(
      services.queryClient.getQueryData(["users", "getList", {}]),
    ).toBeUndefined();
    expect(
      services.queryClient.getQueryData(["pipeline", "cotizaciones", {}]),
    ).toBeUndefined();
  });
});

it("preserves cached reads for profile changes and clears them for principal replacement", () => {
  const services = createAppServices();
  services.queryClient.setQueryData(["users", "getList", {}], {
    data: [{ id: "old-owner-user" }],
    total: 1,
  });
  services.queryClient.setQueryData(["auth", "getPermissions", {}], {
    canManageIdentity: true,
  });
  window.dispatchEvent(new Event("savia:identity-changed"));
  expect(
    services.queryClient.getQueryData(["users", "getList", {}]),
  ).toBeDefined();
  rotateSessionScope("principal-change");
  expect(
    services.queryClient.getQueryData(["users", "getList", {}]),
  ).toBeUndefined();
  expect(
    services.queryClient.getQueryData(["auth", "getPermissions", {}]),
  ).toBeUndefined();
});

it("keeps a mounted Studio route on a network failure and clears it after a denial", async () => {
  const { authSession, authProvider, apiClient, queryClient } =
    createAppServices();
  vi.spyOn(authSession, "getPermissions").mockResolvedValue({
    canManageIdentity: false,
    canReadDocuments: false,
    canExecuteCommands: false,
    memberships: [],
  });
  const get = vi
    .spyOn(apiClient, "get")
    .mockResolvedValueOnce({ data: [{ tenantId: 1 }] })
    .mockResolvedValueOnce({ grants: [{ action: "read" }] })
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockRejectedValueOnce(
      Object.assign(new Error("Forbidden"), { status: 403 }),
    )
    .mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const params = { resource: "studio", action: "list" };
  const queryKey = ["auth", "canAccess", params];
  const check = () =>
    queryClient.fetchQuery({
      queryKey,
      queryFn: () => authProvider.canAccess!(params),
      retry: false,
      staleTime: 0,
    });
  expect(await check()).toBe(true);
  await expect(check()).rejects.toThrow("Failed to fetch");
  expect(queryClient.getQueryData(queryKey)).toBe(true);
  expect(await check()).toBe(false);
  await expect(check()).rejects.toThrow("Failed to fetch");
  expect(queryClient.getQueryData(queryKey)).toBe(false);
  expect(get).toHaveBeenCalledTimes(5);
});
