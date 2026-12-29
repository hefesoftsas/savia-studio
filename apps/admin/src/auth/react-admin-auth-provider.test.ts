import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/api/api-client";
import {
  getLogoutPending,
  getSessionReadsPaused,
  resumeSessionReads,
} from "./logout-progress";
import { createReactAdminAuthProvider } from "./react-admin-auth-provider";

afterEach(resumeSessionReads);

describe("React Admin authentication provider", () => {
  it("waits for server sign-out before invalidating mounted auth queries", async () => {
    let finishSignOut!: (url: string) => void;
    const session = {
      checkSession: vi.fn(),
      clearSession: vi.fn(),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn(),
      handleCallback: vi.fn(),
      login: vi.fn(),
      getAuthorizeUrl: vi.fn(),
      logout: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            finishSignOut = resolve;
          }),
      ),
    };
    const onLogout = vi.fn();
    const provider = createReactAdminAuthProvider(session, { onLogout });
    const logout = provider.logout({ logoutFromProvider: true });
    expect(getLogoutPending()).toBe(true);
    expect(getSessionReadsPaused()).toBe(true);
    await expect(provider.logout({})).resolves.toBe(false);
    expect(session.clearSession).not.toHaveBeenCalled();
    let finishLateCheck!: () => void;
    session.checkSession.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finishLateCheck = resolve)),
    );
    const lateCheck = provider.checkAuth({});
    const cleanupBeforeSignOut = onLogout.mock.calls.length;
    finishSignOut("https://savia.example/api/auth/admin/authorize");
    await expect(logout).resolves.toBe(
      "https://savia.example/api/auth/admin/authorize",
    );
    expect(getLogoutPending()).toBe(false);
    expect(getSessionReadsPaused()).toBe(true);
    expect(cleanupBeforeSignOut).toBe(0);
    await expect(provider.logout({})).resolves.toBe(false);
    expect(onLogout).toHaveBeenCalledOnce();

    finishLateCheck();
    await lateCheck;
    expect(getSessionReadsPaused()).toBe(true);
    session.checkSession.mockRejectedValueOnce(new Error("No session"));
    await expect(provider.checkAuth({})).rejects.toThrow("No session");
    expect(getSessionReadsPaused()).toBe(true);
    await provider.checkAuth({});
    expect(getSessionReadsPaused()).toBe(false);
  });
  it("releases sign-out feedback after a server failure and cleanup", async () => {
    let finishCleanup!: () => void;
    const session = {
      checkSession: vi.fn(),
      clearSession: vi.fn(),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn(),
      handleCallback: vi.fn(),
      login: vi.fn(),
      getAuthorizeUrl: vi.fn(),
      logout: vi.fn().mockRejectedValue(new Error("Server unavailable")),
    };
    const provider = createReactAdminAuthProvider(session, {
      onLogout: () =>
        new Promise<void>((resolve) => {
          finishCleanup = resolve;
        }),
    });
    const logout = provider.logout({ logoutFromProvider: true });
    const rejected = expect(logout).rejects.toThrow("Server unavailable");
    await Promise.resolve();
    expect(getLogoutPending()).toBe(true);
    finishCleanup();
    await rejected;
    expect(getLogoutPending()).toBe(false);
    expect(getSessionReadsPaused()).toBe(false);
  });
  it("keeps automatic access failures local and reserves the provider logout for an explicit sign out", async () => {
    const session = {
      checkSession: vi.fn(),
      clearSession: vi.fn().mockResolvedValue(undefined),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn(),
      handleCallback: vi.fn(),
      login: vi.fn(),
      logout: vi
        .fn()
        .mockResolvedValue("http://127.0.0.1:8787/api/auth/admin/authorize"),
      getAuthorizeUrl: vi
        .fn()
        .mockReturnValue("http://127.0.0.1:8787/api/auth/admin/authorize"),
    };
    const provider = createReactAdminAuthProvider(session);

    await expect(
      provider.checkError(
        new ApiClientError(403, "TENANT_HOST_MISMATCH", "Open your workspace"),
      ),
    ).resolves.toBeUndefined();
    expect(session.clearSession).not.toHaveBeenCalled();

    const providerLogoutRedirect = await provider.logout({
      logoutFromProvider: true,
    });
    await provider.checkAuth({});
    const localLogout = provider.logout({});
    expect(getLogoutPending()).toBe(false);
    const localLogoutRedirect = await localLogout;
    expect(providerLogoutRedirect).toBe(
      "http://127.0.0.1:8787/api/auth/admin/authorize",
    );
    expect(localLogoutRedirect).toBe(
      "http://127.0.0.1:8787/api/auth/admin/authorize",
    );
    await expect(
      provider.checkError(
        new ApiClientError(
          401,
          "AUTHENTICATION_REQUIRED",
          "Authentication required",
        ),
      ),
    ).rejects.toBeInstanceOf(ApiClientError);

    expect(session.logout).toHaveBeenCalledOnce();
    expect(session.clearSession).toHaveBeenCalledTimes(2);
  });

  it("starts one automatic authorization until a new session is verified", async () => {
    const session = {
      checkSession: vi.fn().mockResolvedValue(undefined),
      clearSession: vi.fn().mockResolvedValue(undefined),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn(),
      handleCallback: vi.fn(),
      login: vi.fn(),
      logout: vi.fn(),
      getAuthorizeUrl: vi.fn().mockReturnValue("/api/auth/admin/authorize"),
    };
    const onLogout = vi.fn();
    const provider = createReactAdminAuthProvider(session, { onLogout });
    const first = provider.logout({});
    await expect(provider.logout({})).resolves.toBe(false);
    await expect(first).resolves.toBe("/api/auth/admin/authorize");
    await expect(provider.logout({})).resolves.toBe(false);
    expect(session.clearSession).toHaveBeenCalledOnce();
    expect(onLogout).toHaveBeenCalledOnce();
    await provider.checkAuth({});
    await expect(provider.logout({})).resolves.toBe(
      "/api/auth/admin/authorize",
    );
    expect(onLogout).toHaveBeenCalledTimes(2);
  });

  it("wipes offline data on logout without breaking the redirect", async () => {
    const session = {
      checkSession: vi.fn(),
      clearSession: vi.fn().mockResolvedValue(undefined),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn(),
      handleCallback: vi.fn(),
      login: vi.fn(),
      logout: vi
        .fn()
        .mockResolvedValue("http://127.0.0.1:8787/api/auth/admin/authorize"),
      getAuthorizeUrl: vi
        .fn()
        .mockReturnValue("http://127.0.0.1:8787/api/auth/admin/authorize"),
    };
    const onLogout = vi.fn();
    const provider = createReactAdminAuthProvider(session, { onLogout });

    await expect(provider.logout({})).resolves.toBe(
      "http://127.0.0.1:8787/api/auth/admin/authorize",
    );
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it("still redirects when the offline wipe itself fails", async () => {
    const session = {
      checkSession: vi.fn(),
      clearSession: vi.fn().mockResolvedValue(undefined),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn(),
      handleCallback: vi.fn(),
      login: vi.fn(),
      logout: vi.fn(),
      getAuthorizeUrl: vi
        .fn()
        .mockReturnValue("http://127.0.0.1:8787/api/auth/admin/authorize"),
    };
    const provider = createReactAdminAuthProvider(session, {
      onLogout: () => {
        throw new Error("storage locked");
      },
    });

    await expect(provider.logout({})).resolves.toBe(
      "http://127.0.0.1:8787/api/auth/admin/authorize",
    );
  });

  it.each([
    "tenant_admin",
    "agency_admin",
    "operator",
    "viewer",
    "custom_role",
  ])(
    "allows %s tenant members to use their private recordings",
    async (role) => {
      const session = {
        checkSession: vi.fn(),
        clearSession: vi.fn(),
        getAccessToken: vi.fn(),
        getIdentity: vi.fn(),
        getPermissions: vi.fn().mockResolvedValue({
          canReadDocuments: true,
          canExecuteCommands: false,
          canManageIdentity: false,
          memberships: [{ tenantId: 101, role }],
        }),
        handleCallback: vi.fn(),
        login: vi.fn(),
        logout: vi.fn(),
        getAuthorizeUrl: vi.fn(),
      };
      const provider = createReactAdminAuthProvider(session);
      for (const action of ["list", "create", "delete"])
        await expect(
          provider.canAccess?.({ resource: "companion-recordings", action }),
        ).resolves.toBe(true);
    },
  );

  it("shows user administration only to platform administrators", async () => {
    const session = {
      checkSession: vi.fn(),
      clearSession: vi.fn(),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn().mockResolvedValue({
        canReadDocuments: true,
        canExecuteCommands: true,
        canManageIdentity: false,
      }),
      handleCallback: vi.fn(),
      login: vi.fn(),
      logout: vi.fn(),
      getAuthorizeUrl: vi.fn(),
    };
    const provider = createReactAdminAuthProvider(session);

    await expect(
      provider.canAccess?.({ resource: "users", action: "list" }),
    ).resolves.toBe(false);
    await expect(
      provider.canAccess?.({ resource: "tenants", action: "list" }),
    ).resolves.toBe(false);
    await expect(
      provider.canAccess?.({
        resource: "companion-recordings",
        action: "list",
      }),
    ).resolves.toBe(false);
    session.getPermissions.mockResolvedValueOnce({
      canReadDocuments: true,
      canExecuteCommands: true,
      canManageIdentity: true,
    });
    await expect(
      provider.canAccess?.({
        resource: "companion-recordings",
        action: "list",
      }),
    ).resolves.toBe(true);
    await expect(
      provider.canAccess?.({
        resource: "provider-credentials",
        action: "list",
      }),
    ).resolves.toBe(true);

    session.getPermissions.mockResolvedValueOnce({
      canReadDocuments: true,
      canExecuteCommands: false,
      canManageIdentity: false,
      memberships: [{ tenantId: 101, role: "tenant_admin" }],
    });
    await expect(
      provider.canAccess?.({ resource: "users", action: "list" }),
    ).resolves.toBe(true);

    session.getPermissions.mockResolvedValueOnce({
      canReadDocuments: true,
      canExecuteCommands: false,
      canManageIdentity: false,
      memberships: [{ tenantId: 101, role: "viewer" }],
    });
    await expect(
      provider.canAccess?.({ resource: "users", action: "list" }),
    ).resolves.toBe(false);
  });

  it.each([
    ["a platform administrator without memberships", true, [], true],
    [
      "an organization member",
      false,
      [{ tenantId: 101, role: "viewer" }],
      true,
    ],
    ["an account without either role", false, [], false],
  ])(
    "shows Bookings for %s according to access",
    async (_, canManageIdentity, memberships, visible) => {
      const provider = createReactAdminAuthProvider({
        checkSession: vi.fn(),
        clearSession: vi.fn(),
        getAccessToken: vi.fn(),
        getIdentity: vi.fn(),
        getPermissions: vi.fn().mockResolvedValue({
          canReadDocuments: true,
          canExecuteCommands: canManageIdentity,
          canManageIdentity,
          memberships,
        }),
        handleCallback: vi.fn(),
        login: vi.fn(),
        logout: vi.fn(),
        getAuthorizeUrl: vi.fn(),
      });

      await expect(
        provider.canAccess?.({ resource: "bookings", action: "list" }),
      ).resolves.toBe(visible);
    },
  );

  it("exposes private CRM connections to tenant members", async () => {
    const session = {
      checkSession: vi.fn(),
      clearSession: vi.fn(),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn().mockResolvedValue({
        canReadDocuments: true,
        canExecuteCommands: false,
        canManageIdentity: false,
        memberships: [{ agencyId: 101, role: "agency_admin" }],
      }),
      handleCallback: vi.fn(),
      login: vi.fn(),
      logout: vi.fn(),
      getAuthorizeUrl: vi.fn(),
    };
    const administrator = createReactAdminAuthProvider(session);

    await expect(
      administrator.canAccess?.({
        resource: "crm-connections",
        action: "list",
      }),
    ).resolves.toBe(true);
  });

  it("exposes private provider credentials to authenticated users", async () => {
    const session = {
      checkSession: vi.fn(),
      clearSession: vi.fn(),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn().mockResolvedValue({
        canReadDocuments: true,
        canExecuteCommands: false,
        canManageIdentity: false,
        memberships: [{ agencyId: 101, role: "agency_admin" }],
      }),
      handleCallback: vi.fn(),
      login: vi.fn(),
      logout: vi.fn(),
      getAuthorizeUrl: vi.fn(),
    };
    const provider = createReactAdminAuthProvider(session);

    await expect(
      provider.canAccess?.({
        resource: "provider-credentials",
        action: "list",
      }),
    ).resolves.toBe(true);

    session.getPermissions.mockResolvedValueOnce({
      canReadDocuments: true,
      canExecuteCommands: false,
      canManageIdentity: true,
      memberships: [],
    });
    await expect(
      provider.canAccess?.({
        resource: "provider-credentials",
        action: "list",
      }),
    ).resolves.toBe(true);
  });

  it("exposes the Savia Request editor to platform and tenant administrators", async () => {
    const session = {
      checkSession: vi.fn(),
      clearSession: vi.fn(),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn().mockResolvedValue({
        canReadDocuments: true,
        canExecuteCommands: false,
        canManageIdentity: false,
        memberships: [{ agencyId: 101, role: "agency_admin" }],
      }),
      handleCallback: vi.fn(),
      login: vi.fn(),
      logout: vi.fn(),
      getAuthorizeUrl: vi.fn(),
    };
    const provider = createReactAdminAuthProvider(session);

    await expect(
      provider.canAccess?.({ resource: "savia-request", action: "list" }),
    ).resolves.toBe(true);

    session.getPermissions.mockResolvedValueOnce({
      canReadDocuments: true,
      canExecuteCommands: false,
      canManageIdentity: false,
      memberships: [{ agencyId: 101, role: "viewer" }],
    });
    await expect(
      provider.canAccess?.({ resource: "savia-request", action: "list" }),
    ).resolves.toBe(false);

    session.getPermissions.mockResolvedValueOnce({
      canReadDocuments: true,
      canExecuteCommands: false,
      canManageIdentity: true,
      memberships: [],
    });
    await expect(
      provider.canAccess?.({ resource: "savia-request", action: "list" }),
    ).resolves.toBe(true);
  });

  it.each([
    { development: true, disabled: false },
    { development: true, disabled: true },
    { development: false, disabled: true },
  ])(
    "uses Flows availability for active tenant members (development = $development, disabled = $disabled)",
    async ({ development, disabled }) => {
      const session = {
        checkSession: vi.fn(),
        clearSession: vi.fn(),
        getAccessToken: vi.fn(),
        getIdentity: vi.fn(),
        getPermissions: vi.fn().mockResolvedValue({
          canReadDocuments: true,
          canExecuteCommands: false,
          canManageIdentity: false,
          memberships: [{ tenantId: 101, role: "operator" }],
        }),
        handleCallback: vi.fn(),
        login: vi.fn(),
        logout: vi.fn(),
        getAuthorizeUrl: vi.fn(),
      };
      const provider = createReactAdminAuthProvider(session);
      vi.stubEnv("DEV", development);
      vi.stubEnv("VITE_SAVIA_FLOWS_DISABLED", disabled ? "true" : undefined);
      try {
        await expect(
          provider.canAccess?.({ resource: "savia-flows", action: "list" }),
        ).resolves.toBe(!disabled);
        if (disabled) expect(session.getPermissions).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );
});
