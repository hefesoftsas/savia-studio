import { describe, expect, it, vi } from "vitest";
import { preloadRouteModules } from "./route-preload";

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("preloadRouteModules", () => {
  it.each(["idle callback", "permission result"])(
    "drops a speculative preload if connectivity changes before the %s",
    async (stage) => {
      const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
      try {
        const getPermissions = vi
          .fn()
          .mockResolvedValue({ canManageIdentity: true });
        const loaders = {
          loadStudioPage: vi.fn().mockResolvedValue({}),
          loadSaviaRequestPage: vi.fn().mockResolvedValue({}),
        };
        let idle!: () => void;
        preloadRouteModules(
          { authSession: { getPermissions } },
          loaders,
          (run) => {
            idle = run;
          },
        );
        if (stage === "idle callback") online.mockReturnValue(false);
        idle();
        online.mockReturnValue(false);
        await flush();
        expect(getPermissions).toHaveBeenCalledTimes(
          stage === "idle callback" ? 0 : 1,
        );
        expect(loaders.loadStudioPage).not.toHaveBeenCalled();
        expect(loaders.loadSaviaRequestPage).not.toHaveBeenCalled();
      } finally {
        online.mockRestore();
      }
    },
  );

  it("preloads Studio and Savia Request only with access", async () => {
    const loadStudioPage = vi.fn().mockResolvedValue({});
    const loadSaviaRequestPage = vi.fn().mockResolvedValue({});
    const services = {
      authSession: {
        getPermissions: () =>
          Promise.resolve({
            canManageIdentity: true,
            memberships: [{ role: "tenant_admin" }],
          }),
      },
    };
    preloadRouteModules(
      services,
      { loadStudioPage, loadSaviaRequestPage },
      (callback) => callback(),
    );
    await flush();
    expect(loadStudioPage).toHaveBeenCalledTimes(1);
    expect(loadSaviaRequestPage).toHaveBeenCalledTimes(1);
  });

  it("skips preload without access and tolerates failures", async () => {
    const loadStudioPage = vi.fn().mockResolvedValue({});
    const loadSaviaRequestPage = vi
      .fn()
      .mockRejectedValueOnce(new Error("red caída"));
    const services = {
      authSession: {
        getPermissions: () =>
          Promise.resolve({ canManageIdentity: false, memberships: [] }),
      },
    };
    expect(() =>
      preloadRouteModules(
        services,
        { loadStudioPage, loadSaviaRequestPage },
        (callback) => callback(),
      ),
    ).not.toThrow();
    await flush();
    expect(loadStudioPage).not.toHaveBeenCalled();
    expect(loadSaviaRequestPage).not.toHaveBeenCalled();

    const adminServices = {
      authSession: {
        getPermissions: () =>
          Promise.resolve({ canManageIdentity: true, memberships: [] }),
      },
    };
    // Un fallo de precarga no bloquea: la ruta reintenta la importación.
    expect(() =>
      preloadRouteModules(
        adminServices,
        { loadStudioPage, loadSaviaRequestPage },
        (callback) => callback(),
      ),
    ).not.toThrow();
    await flush();
    expect(loadStudioPage).toHaveBeenCalled();
  });
});
