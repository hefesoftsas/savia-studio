import { StrictMode } from "react";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defaultTenantBranding } from "@savia/tenant-host/branding";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppServices } from "./app-services";
import { App } from "./app";
import { OfficeSuitePage, PagesPage, StudioRoot } from "./route-pages";
import { rotateSessionScope } from "./auth/session-scope";
import { beginLogout, resumeSessionReads } from "./auth/logout-progress";
import { createReactAdminAuthProvider } from "./auth/react-admin-auth-provider";
import { BetterAuthOAuthSession } from "./auth/better-auth-oauth-session";
import { OAuthCallbackError } from "./auth/auth-session";
import { clearSharedLink, updateSharedLink } from "./pwa/share-target";
import { ApiClientError } from "./api/api-client";
import { createAdminQueryClient } from "./queries/query-policy";
import { workspaceOptionAvailabilityKey } from "./features/workspace-options/workspace-option-availability";

type AgencyListResult = {
  data: Array<{ id: number; name: string }>;
  pageInfo?: { hasNextPage: boolean; hasPreviousPage: boolean };
  total?: number;
};

function createServices(
  agencyListResult: AgencyListResult = {
    data: [],
    pageInfo: { hasNextPage: false, hasPreviousPage: false },
  },
): AppServices {
  const assistantThreads = new Map<
    string,
    {
      id: string;
      userId: string;
      title: string;
      createdAt: string;
      updatedAt: string;
      messages: unknown[];
      context?: unknown;
      revision: number;
    }
  >();
  return {
    authSession: {
      checkSession: vi.fn().mockResolvedValue(undefined),
      handleCallback: vi.fn().mockResolvedValue(undefined),
      login: vi.fn().mockResolvedValue(undefined),
      logout: vi
        .fn()
        .mockResolvedValue("http://127.0.0.1:8787/api/auth/admin/authorize"),
      getAuthorizeUrl: vi
        .fn()
        .mockReturnValue("http://127.0.0.1:8787/api/auth/admin/authorize"),
      getAccessToken: vi.fn().mockResolvedValue(null),
      getIdentity: vi.fn(),
      getPermissions: vi.fn(),
    },
    authProvider: {
      checkAuth: vi.fn().mockResolvedValue(undefined),
      checkError: vi.fn(),
      getIdentity: vi.fn().mockResolvedValue({
        id: "principal-1",
        fullName: "Admin Savia",
      }),
      getPermissions: vi.fn(),
      login: vi.fn().mockResolvedValue(undefined),
      logout: vi
        .fn()
        .mockResolvedValue("http://127.0.0.1:8787/api/auth/admin/authorize"),
    },
    dataProvider: {
      getList: vi.fn().mockResolvedValue(agencyListResult),
      getOne: vi.fn(),
      getMany: vi.fn(),
      getManyReference: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    domains: { list: vi.fn() },
    commands: { execute: vi.fn() },
    crm: {
      listProviders: vi.fn().mockResolvedValue([]),
      listConnections: vi.fn().mockResolvedValue([]),
      createConnectSession: vi.fn(),
      complete: vi.fn(),
      disconnect: vi.fn(),
    },
    personalIntegrations: {
      listProviders: vi.fn().mockResolvedValue([]),
      listConnections: vi.fn().mockResolvedValue([]),
      listEvents: vi.fn().mockResolvedValue([]),
      createConnectSession: vi.fn(),
      createCalendarEvent: vi.fn(),
      complete: vi.fn(),
      disconnect: vi.fn(),
    },
    assistantConfiguration: {
      summary: vi.fn().mockResolvedValue({ global: null, tenants: [] }),
      models: vi.fn().mockResolvedValue([]),
      activeTenant: vi.fn().mockResolvedValue({ tenants: [] }),
      saveGlobal: vi.fn(),
      saveTenantOverride: vi.fn(),
      clearTenantOverride: vi.fn(),
      setActiveTenant: vi.fn(),
    },
    apiClient: {
      get: vi.fn((path: string) => {
        if (path.split("?", 1)[0] === "/api/assistant/threads") {
          return Promise.resolve({ threads: [...assistantThreads.values()] });
        }
        if (path.startsWith("/v1/workspace-options")) {
          return Promise.resolve({
            data: {
              moduleVersions: { "office-suite": "2.1.0" },
              bookingTenantIds: [42],
              pages: true,
              "companion-recordings": true,
            },
          });
        }
        return Promise.resolve({ data: [] });
      }),
      put: vi.fn(
        (
          path: string,
          body: {
            title: string;
            messages: unknown[];
            context?: unknown;
            expectedRevision?: number;
          },
        ) => {
          const id = decodeURIComponent(path.split("/").at(-1) ?? "");
          const previous = assistantThreads.get(id);
          const now = new Date().toISOString();
          const thread = {
            id,
            userId: "principal-1",
            title: body.title,
            createdAt: previous?.createdAt ?? now,
            updatedAt: now,
            messages: body.messages,
            ...(body.context ? { context: body.context } : {}),
            revision: (body.expectedRevision ?? 0) + 1,
          };
          assistantThreads.set(id, thread);
          return Promise.resolve(thread);
        },
      ),
      requestResponse: vi.fn(),
    },
  } as unknown as AppServices;
}

function mockAccountRequests(actionPath: string) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === "/api/public/tenant-branding")
      return new Response(JSON.stringify({ data: null }), {
        headers: { "content-type": "application/json" },
      });
    if (path === "/api/auth/get-session")
      return new Response(
        JSON.stringify({
          user: {
            id: "account-1",
            name: "Admin Savia",
            email: "admin@savia.test",
            twoFactorEnabled: true,
          },
          session: { id: "session-1" },
        }),
        { headers: { "content-type": "application/json" } },
      );
    if (path === actionPath) return new Response(null, { status: 200 });
    throw new Error(`Unexpected account request: ${path}`);
  });
}

describe("App", () => {
  it("opens the deferred password reset form without mounting the admin layout", async () => {
    const previous = window.location.href;
    const services = createServices();
    window.history.replaceState({}, "", "/auth/reset-password?token=fixture");
    try {
      render(<App services={services} />);
      expect(await screen.findByLabelText("Nueva contraseña")).toBeVisible();
      expect(services.authProvider.checkAuth).not.toHaveBeenCalled();
      expect(services.apiClient.get).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState({}, "", previous);
    }
  });

  it.each([
    "/",
    "/pages/example",
    "/save-link",
    "/studio?view=collection-sources",
    "/studio?tenantId=0&view=screens",
    "/crm?tenantId=0",
    "/plugin-studio",
    "/savia-request",
    "/savia-request?tenantId=0",
    "/savia-request?tenantId=abc",
    "/savia-request/docs",
    "/provider-credentials",
    "/my-day",
    "/my-integrations?tab=virtual-employees",
    "/office-suite",
    "/savia-flows",
    "/companion-recordings",
    "/notifications",
  ])(
    "returns the platform console route %s to tenant management",
    async (route) => {
      window.location.hash = `#${route}`;
      const services = createServices();
      vi.mocked(services.authProvider.getPermissions!).mockResolvedValue({
        canManageIdentity: true,
        memberships: [],
      });
      services.authProvider.canAccess = vi.fn().mockResolvedValue(true);

      render(<App services={services} />);

      await waitFor(() => expect(window.location.hash).toBe("#/tenants"));
      // The breadcrumb can briefly have the same accessible name as the
      // sidebar link while navigation settles. Check the actual destination.
      await waitFor(() =>
        expect(
          screen
            .queryAllByRole("link", { name: "Tenants" })
            .find((link) => link.getAttribute("href") === "#/tenants"),
        ).toBeVisible(),
      );
      expect(screen.getByRole("link", { name: "Usuarios" })).toBeVisible();
      for (const link of screen.getAllByRole("link")) {
        expect(link.getAttribute("href") ?? "").not.toMatch(
          /#\/(bookings|pages|studio|plugin-studio|my-day|my-integrations|office-suite|savia-flows|companion-recordings)(?:[/?]|$)/,
        );
      }
      expect(
        vi.mocked(services.apiClient.get).mock.calls.map(([path]) => path),
      ).not.toEqual(
        expect.arrayContaining([
          expect.stringMatching(
            /^\/v1\/(workspace-options|office-settings|tenant-workspaces)/,
          ),
        ]),
      );
    },
  );

  it("keeps hosted platform administrators out of the commercial Bookings picker", async () => {
    const originalUrl = window.location.href;
    jsdom.reconfigure({
      url: "https://savia-preview.hefesoft.com/#/bookings?tab=reservations&tenantId=42",
    });
    try {
      const services = createServices();
      vi.mocked(services.authProvider.getPermissions!).mockResolvedValue({
        canManageIdentity: true,
        memberships: [],
      });
      render(<App services={services} />);
      await waitFor(() => expect(window.location.hash).toBe("#/tenants"));
      expect(services.apiClient.get).not.toHaveBeenCalledWith(
        "/v1/tenants/42/booking",
        expect.anything(),
      );
      expect(screen.queryByRole("link", { name: /Clinic fixture/ })).toBeNull();
    } finally {
      cleanup();
      jsdom.reconfigure({ url: originalUrl });
    }
  });

  it("waits for authentication before reading the tenant for the page title", async () => {
    const originalUrl = window.location.href;
    jsdom.reconfigure({
      url: "https://clinic.savia-preview.hefesoft.com/#/account",
    });
    try {
      const services = createServices();
      let finish!: () => void;
      vi.mocked(services.authProvider.checkAuth).mockReturnValue(
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      );
      const get = vi.mocked(services.apiClient.get);
      const fallback = get.getMockImplementation()!;
      get.mockImplementation((path, options) =>
        path === "/v1/tenants/current"
          ? (Promise.resolve({
              data: { id: 42, kind: "commercial", name: "Clinic North" },
            }) as ReturnType<typeof get>)
          : fallback(path, options),
      );
      const tenantReads = () =>
        get.mock.calls.filter(([path]) => path === "/v1/tenants/current");
      render(<App services={services} />);
      await waitFor(() =>
        expect(services.authProvider.checkAuth).toHaveBeenCalled(),
      );
      expect(tenantReads()).toHaveLength(0);
      await act(async () => finish());
      await waitFor(() => expect(document.title).toBe("Clinic North | Savia"));
      expect(tenantReads()).toHaveLength(1);
    } finally {
      cleanup();
      jsdom.reconfigure({ url: originalUrl });
    }
  });

  it.each(["tenantId=43", "tenantId=42&tenantId=43"])(
    "replaces a conflicting tenant selector on a dedicated host (%s)",
    async (query) => {
      const originalUrl = window.location.href;
      jsdom.reconfigure({
        url: `https://clinic.savia-preview.hefesoft.com/#/bookings?${query}`,
      });
      try {
        const services = createServices();
        const get = vi.mocked(services.apiClient.get);
        const fallback = get.getMockImplementation()!;
        get.mockImplementation((path, options) =>
          path === "/v1/tenants/current"
            ? (Promise.resolve({
                data: { id: 42, kind: "commercial", name: "Clinic" },
              }) as ReturnType<typeof get>)
            : fallback(path, options),
        );
        render(<App services={services} />);
        await waitFor(() => expect(window.location.hash).toBe("#/my-day"));
        expect(
          get.mock.calls.some(([path]) =>
            /^\/v1\/tenants\/\d+\/booking/.test(path),
          ),
        ).toBe(false);
      } finally {
        cleanup();
        jsdom.reconfigure({ url: originalUrl });
      }
    },
  );

  it("keeps the Bookings destination when the workspace options check requires sign-in", async () => {
    const services = createServices();
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) =>
      path === "/v1/workspace-options"
        ? Promise.reject(
            new ApiClientError(401, "UNAUTHORIZED", "Expired session"),
          )
        : fallback(path, options),
    );
    const query = "tab=reservations&date=2026-11-25&tenantId=42";
    window.location.hash = `#/bookings?${query}`;

    render(<App services={services} />);

    const link = await screen.findByRole(
      "link",
      { name: "Volver a iniciar sesión" },
      { timeout: 5000 },
    );
    const authorize = new URL((link as HTMLAnchorElement).href);
    expect(authorize.pathname).toBe("/api/auth/admin/authorize");
    expect(authorize.searchParams.get("resume")).toBe("bookings");
    expect(authorize.searchParams.get("booking_query")).toBe(query);
    expect(get).not.toHaveBeenCalledWith(
      "/v1/tenants/42/booking",
      expect.anything(),
    );
  });

  it.each([
    ["/office-suite", "/v1/office-settings", OfficeSuitePage, PagesPage],
    ["/pages/example", "/v1/workspace-options", PagesPage, OfficeSuitePage],
  ] as const)(
    "warms only %s after authentication without reading gated data",
    async (path, check, page, other) => {
      window.location.hash = "#" + path;
      const services = createServices();
      let finishAuth!: () => void;
      vi.mocked(services.authProvider.checkAuth).mockReturnValue(
        new Promise<void>((resolve) => {
          finishAuth = resolve;
        }),
      );
      const get = vi.mocked(services.apiClient.get);
      const fallback = get.getMockImplementation()!;
      get.mockImplementation((url, options) =>
        url === check ? new Promise<never>(() => {}) : fallback(url, options),
      );
      const requested = vi
        .spyOn(page, "preload")
        .mockRejectedValue(new Error("offline"));
      const unrelated = vi.spyOn(other, "preload");
      render(<App services={services} />);
      await waitFor(() =>
        expect(services.authProvider.checkAuth).toHaveBeenCalled(),
      );
      expect(requested).not.toHaveBeenCalled();
      await act(async () => finishAuth());
      await waitFor(() => expect(requested).toHaveBeenCalled());
      expect(unrelated).not.toHaveBeenCalled();
      expect(get.mock.calls.some(([url]) => url === check)).toBe(true);
      expect(
        get.mock.calls.some(([url]) =>
          /^\/v1\/(pages|office-documents|connected-office-documents)/.test(
            url,
          ),
        ),
      ).toBe(false);
    },
  );

  it.each([true, false])(
    "shares a single Pages index read only for an enabled startup option (%s)",
    async (pages) => {
      window.location.hash = "#/pages";
      const services = createServices();
      services.takeInitialPagesAvailability = vi.fn(() => ({
        pages,
        bookingTenantIds: [],
        "companion-recordings": false,
      }));
      const get = vi.mocked(services.apiClient.get);
      const reads = () =>
        get.mock.calls.filter(([url]) => url === "/v1/pages?q=");
      render(<App services={services} />);
      if (pages) {
        await waitFor(() => expect(reads()).toHaveLength(1));
        const { PagesClient } = await import("./features/pages/client");
        expect(await new PagesClient(services.apiClient).list()).toEqual([]);
      } else {
        await waitFor(() => expect(window.location.hash).toBe("#/my-day"));
      }
      expect(services.takeInitialPagesAvailability).toHaveBeenCalledOnce();
      expect(reads()).toHaveLength(pages ? 1 : 0);
    },
  );

  it("shares a verified Pages startup index without a second list request", async () => {
    window.location.hash = "#/pages";
    const services = createServices();
    const summary = {
      id: "example",
      rootId: "example",
      ownerId: "member",
      parentId: null,
      title: "First verified page",
      version: 1,
      role: "owner" as const,
      kind: "page" as const,
      isShared: false,
      updatedAt: "2026-10-01T10:00:00Z",
    };
    services.takeInitialPagesAvailability = vi.fn(() => ({
      pages: true,
      bookingTenantIds: [],
      "companion-recordings": false,
      initialIndex: [summary],
    }));
    render(<App services={services} />);
    await waitFor(() =>
      expect(services.takeInitialPagesAvailability).toHaveBeenCalledOnce(),
    );
    const { PagesClient } = await import("./features/pages/client");
    expect(await new PagesClient(services.apiClient).list()).toEqual([summary]);
    expect(
      vi
        .mocked(services.apiClient.get)
        .mock.calls.filter(([url]) => url === "/v1/pages?q="),
    ).toHaveLength(0);
  });

  it("dispatches the workspace read before preloading the Studio engine", async () => {
    window.location.hash = "#/studio?tenantId=101&object=contacts";
    const services = createServices();
    vi.mocked(services.authProvider.getPermissions!).mockResolvedValue({
      canManageIdentity: false,
      memberships: [{ tenantId: 101, role: "admin" }],
    });
    services.authProvider.canAccess = vi.fn().mockResolvedValue(true);
    const order: string[] = [];
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) => {
      if (path !== "/v1/tenant-workspaces") return fallback(path, options);
      return Promise.resolve().then(() => {
        order.push("catalog");
        return new Promise<never>(() => {});
      });
    });
    vi.spyOn(StudioRoot, "preload").mockImplementation(() => {
      order.push("engine");
      return new Promise<never>(() => {});
    });

    render(<App services={services} />);
    await waitFor(() => expect(order).toContain("engine"), { timeout: 5000 });
    expect(order).toEqual(["catalog", "engine"]);
  });

  it("links from tenant management to the selected commercial tenant in Studio", async () => {
    window.location.hash = "#/tenants/42";
    const services = createServices();
    vi.mocked(services.authProvider.getPermissions!).mockResolvedValue({
      canManageIdentity: true,
      memberships: [],
    });
    services.authProvider.canAccess = vi.fn().mockResolvedValue(true);
    vi.mocked(services.dataProvider.getOne).mockResolvedValue({
      data: { id: 42, name: "Norte", kind: "commercial", isActive: true },
    });
    const user = userEvent.setup();

    render(<App services={services} />);

    // The first visit also transforms the lazy tenant administration module in Vitest.
    await user.click(
      await screen.findByRole(
        "tab",
        { name: "Configuración" },
        { timeout: 5000 },
      ),
    );
    const studio = screen.getByRole("link", { name: "Abrir tenant en Studio" });
    expect(studio).toHaveAttribute("href", "#/studio?tenantId=42&view=admin");
    expect(
      screen.getByRole("link", { name: "Abrir Savia Request" }),
    ).toHaveAttribute("href", "#/savia-request?tenantId=42");
    await user.click(studio);
    await waitFor(
      () =>
        expect(services.apiClient.get).toHaveBeenCalledWith(
          "/v1/tenant-workspaces",
        ),
      { timeout: 5000 },
    );
    expect(window.location.hash).toBe("#/studio?tenantId=42&view=admin");
  });

  it("waits for authentication before reading Office availability", async () => {
    const services = createServices();
    let finishAuth!: () => void;
    const pendingAuth = new Promise<void>((resolve) => {
      finishAuth = resolve;
    });
    vi.mocked(services.authProvider.checkAuth).mockReturnValue(pendingAuth);
    const officeReads = () =>
      vi
        .mocked(services.apiClient.get)
        .mock.calls.filter(([path]) => path === "/v1/office-settings").length;

    render(<App services={services} />);
    await waitFor(() =>
      expect(services.authProvider.checkAuth).toHaveBeenCalled(),
    );
    act(() => window.dispatchEvent(new Event("focus")));
    expect(officeReads()).toBe(0);

    await act(async () => finishAuth());
    await waitFor(() => expect(officeReads()).toBe(1), { timeout: 10000 });
  });

  it("completes logout without remounting background readers during cleanup", async () => {
    const services = createServices();
    let finishCleanup!: () => void;
    let startCleanup!: () => void;
    const cleanupStarted = new Promise<void>((resolve) => {
      startCleanup = resolve;
    });
    services.authSession.clearSession = async () => {
      rotateSessionScope("logout");
      window.dispatchEvent(new Event("savia:session-cleared"));
    };
    services.authSession.getAuthorizeUrl = () => "/login";
    services.authSession.logout = async () => {
      await services.authSession.clearSession();
      return "/login";
    };
    services.authSession.getIdentity = async () => ({ id: "principal-1" });
    services.authSession.getPermissions = async () => ({
      canReadDocuments: true,
      canExecuteCommands: false,
      canManageIdentity: false,
      memberships: [],
    });
    services.authProvider = createReactAdminAuthProvider(services.authSession, {
      onLogout: () => {
        startCleanup();
        return new Promise<void>((resolve) => {
          finishCleanup = resolve;
        });
      },
    });
    const user = userEvent.setup();
    render(<App services={services} />);
    await screen.findByRole(
      "heading",
      { name: "Integraciones" },
      { timeout: 10000 },
    );
    const officeReads = () =>
      vi
        .mocked(services.apiClient.get)
        .mock.calls.filter(([path]) => path === "/v1/office-settings").length;
    const readsBeforeLogout = officeReads();
    await user.click(
      screen.getByRole("button", { name: "Abrir menú de cuenta" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: /Cerrar sesión/i }),
    );
    await cleanupStarted;
    expect(
      screen.getByRole("status", { name: "Cerrando sesión…" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Abrir menú de cuenta" }),
    ).toBeDisabled();
    act(() => window.dispatchEvent(new Event("focus")));
    expect(officeReads()).toBe(readsBeforeLogout);
    await act(async () => finishCleanup());
    await waitFor(() => expect(window.location.hash).toBe("#/login"));
    expect(
      screen.queryByRole("status", { name: "Cerrando sesión…" }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(services.authSession.login).toHaveBeenCalledTimes(1),
    );
  });

  it("retains the workspace for profile updates and remounts it for principal replacement", async () => {
    const services = createServices();
    render(<App services={services} />);
    const heading = await screen.findByRole(
      "heading",
      { name: "Integraciones" },
      { timeout: 10000 },
    );
    act(() => window.dispatchEvent(new Event("savia:identity-changed")));
    expect(screen.getByRole("heading", { name: "Integraciones" })).toBe(
      heading,
    );
    act(() => rotateSessionScope("principal-change"));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Integraciones" })).not.toBe(
        heading,
      ),
    );
  });

  afterEach(() => {
    cleanup();
    resumeSessionReads();
    clearSharedLink();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const path = new URL(String(input), window.location.origin).pathname;
      if (path !== "/api/public/tenant-branding")
        throw new Error(`Unexpected app request: ${path}`);
      return new Response(JSON.stringify({ data: null }), {
        headers: { "content-type": "application/json" },
      });
    });
    window.history.replaceState({}, "", "/");
    window.location.hash = "#/my-integrations";
  });

  it("starts in the integrations workspace with the emerald theme", async () => {
    render(<App services={createServices()} />);

    expect(
      await screen.findByRole(
        "heading",
        { name: "Integraciones" },
        { timeout: 10000 },
      ),
    ).toBeVisible();
    expect(document.documentElement).toHaveAttribute(
      "data-color-theme",
      "emerald",
    );
    expect(
      screen.queryByText("Tu espacio de operación"),
    ).not.toBeInTheDocument();
  });

  it("filters sidebar navigation to matching tools", async () => {
    const user = userEvent.setup();

    render(<App services={createServices()} />);

    await screen.findByRole("heading", { name: "Integraciones" });
    await user.type(
      screen.getByRole("searchbox", { name: "Buscar en el menú" }),
      "conexiones",
    );

    expect(screen.getByRole("link", { name: "Conexiones" })).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Autos livianos" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the assistant available from the authenticated workspace without eagerly reading a token", async () => {
    const services = createServices();
    const user = userEvent.setup();

    render(<App services={services} />);

    await screen.findByRole("heading", { name: "Integraciones" });
    expect(services.authSession.getAccessToken).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));

    expect(
      await screen.findByRole("heading", { name: "Asistente Savia" }),
    ).toBeVisible();
    expect(services.authSession.getAccessToken).not.toHaveBeenCalled();
  });

  it("shows the persisted active-tenant selector when the user can operate across tenants", async () => {
    const services = createServices();
    services.assistantConfiguration.activeTenant = vi.fn().mockResolvedValue({
      activeTenantId: 101,
      tenants: [
        { id: 101, name: "Tenant Norte" },
        { id: 202, name: "Tenant Sur" },
      ],
    });
    const user = userEvent.setup();

    render(<App services={services} />);
    await screen.findByRole("heading", { name: "Integraciones" });
    await user.click(screen.getByRole("button", { name: "Abrir asistente" }));

    expect(
      await screen.findByLabelText(
        "Espacio de trabajo activo",
        {},
        { timeout: 5_000 },
      ),
    ).toHaveValue("101");
  });

  it("keeps the signed-in account menu in the sidebar", async () => {
    const user = userEvent.setup();

    render(<App services={createServices()} />);

    await screen.findByRole("heading", { name: "Integraciones" });
    const accountMenuTrigger = screen.getByRole("button", {
      name: "Abrir menú de cuenta",
    });

    const footer = accountMenuTrigger.closest('[data-slot="sidebar-footer"]');
    expect(footer).toBeTruthy();
    expect(screen.queryByText("Apariencia")).not.toBeInTheDocument();
    await user.click(accountMenuTrigger);
    expect(
      await screen.findByRole("menuitem", { name: "Apariencia" }),
    ).toBeVisible();

    expect(screen.getByRole("menuitem", { name: "Mi cuenta" })).toHaveAttribute(
      "href",
      "#/account",
    );
  });

  it("opens personal integrations for every authenticated user", async () => {
    window.location.hash = "#/my-integrations";
    const services = createServices();

    render(<App services={services} />);

    expect(
      await screen.findByRole("heading", { name: "Integraciones" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Conexiones" })).toHaveAttribute(
      "href",
      "#/my-integrations?tab=connections",
    );
  });

  it("redirects the legacy CRM URL to the unified integrations screen", async () => {
    window.location.hash = "#/crm-connections";

    render(<App services={createServices()} />);

    expect(
      await screen.findByRole("heading", { name: "Integraciones" }),
    ).toBeVisible();
    await waitFor(() => expect(window.location.hash).toBe("#/my-integrations"));
  });

  it("opens the Outlook-backed My Day workspace for every authenticated user", async () => {
    window.location.hash = "#/my-day";
    const services = createServices();

    render(<App services={services} />);

    expect(
      await screen.findByRole(
        "heading",
        { name: "Mi día" },
        { timeout: 10000 },
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Mi día" })).toHaveAttribute(
      "href",
      "#/my-day",
    );
  });

  it("redirects My Day to account when availability explicitly disables it", async () => {
    window.location.hash = "#/my-day";
    const services = createServices();
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) =>
      path === "/v1/workspace-options"
        ? (Promise.resolve({
            data: {
              bookingTenantIds: [42],
              pages: true,
              "companion-recordings": true,
              "my-day": false,
            },
          }) as ReturnType<typeof get>)
        : fallback(path, options),
    );

    render(<App services={services} />);

    await waitFor(() => expect(window.location.hash).toBe("#/account"));
  });

  it("keeps CRM connections inside the integrations screen", async () => {
    window.location.hash = "#/my-integrations";
    const administrator = createServices();
    administrator.crm.listProviders = vi.fn().mockResolvedValue([]);
    administrator.crm.listConnections = vi.fn().mockResolvedValue([]);

    render(<App services={administrator} />);

    expect(
      await screen.findByRole("link", { name: "Conexiones" }),
    ).toHaveAttribute("href", "#/my-integrations?tab=connections");
    expect(
      await screen.findByRole("heading", { name: "Integraciones" }),
    ).toBeVisible();
    expect(screen.getByRole("tab", { name: "CRM" })).toBeVisible();
  });

  it("shows the Request access explanation without mounting the editor for a non-platform administrator", async () => {
    window.location.hash = "#/savia-request?tenantId=42";
    const services = createServices();
    services.authProvider.canAccess = vi.fn(async () => false);
    render(<App services={services} />);
    expect(await screen.findByText("Acceso de administración")).toBeVisible();
    expect(
      await screen.findByText(/Tu cuenta no tiene acceso al editor/),
    ).toHaveTextContent("administrador de tu tenant");
    expect(screen.queryByTitle("Savia request")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Savia request" }),
    ).toBeInTheDocument();
  });

  it("opens Savia Request in the integrated admin workspace for a platform administrator", async () => {
    window.location.hash = "#/savia-request?tenantId=42";
    const services = createServices();
    vi.mocked(services.authProvider.getPermissions!).mockResolvedValue({
      canManageIdentity: true,
      memberships: [],
    });
    services.authProvider.canAccess = vi.fn(async () => true);
    services.apiClient = {
      get: vi.fn(async (path: string) => {
        const apiPath = path.split("?", 1)[0];
        if (apiPath.endsWith("/flows")) {
          return [
            {
              id: "autos",
              name: "Autos",
              folderPath: "Cotizaciones",
              steps: [{ id: "cotizar", name: "Cotizar", method: "POST" }],
            },
          ];
        }
        if (apiPath.endsWith("/folders")) return ["Cotizaciones"];
        if (apiPath.endsWith("/flows/autos")) {
          return {
            id: "autos",
            name: "Autos",
            folderPath: "Cotizaciones",
            description: "Cotiza autos livianos.",
            input: {},
            variables: [],
            versions: [],
            steps: [
              {
                id: "cotizar",
                name: "Cotizar",
                method: "POST",
                url: "https://provider.example.test/quote",
                headers: {},
                body: "{}",
                bodyType: "json",
                pre: "",
                post: "",
              },
            ],
          };
        }
        if (path.endsWith("/runs")) return [];
        throw new Error(`Ruta inesperada: ${path}`);
      }),
      put: vi.fn().mockResolvedValue({ ok: true }),
      post: vi.fn(),
      delete: vi.fn(),
      request: vi.fn(),
    } as unknown as AppServices["apiClient"];
    services.requestResults = {
      read: vi.fn().mockRejectedValue(new Error("sin resultado")),
    } as unknown as AppServices["requestResults"];

    const user = userEvent.setup();
    render(<App services={services} />);

    expect(
      await screen.findByRole("heading", { name: "Autos" }, { timeout: 5000 }),
    ).toBeVisible();
    expect(vi.mocked(services.apiClient.get)).toHaveBeenCalledWith(
      "/v1/savia-request/api/flows?include=first&tenant=tenant%3A42",
    );
    expect(vi.mocked(services.apiClient.get)).toHaveBeenCalledWith(
      "/v1/savia-request/api/folders?tenant=tenant%3A42",
    );
    expect(screen.queryByTitle("Savia request")).not.toBeInTheDocument();
    // The sidebar is a separate lazy import from the main Request page.
    const flowNavigation = await screen.findByRole(
      "navigation",
      { name: "Flows de Savia Request" },
      { timeout: 5000 },
    );
    const saviaRequest = screen.getByRole("button", { name: "Savia request" });
    expect(flowNavigation).toBeVisible();
    expect(saviaRequest).toBeVisible();
    expect(saviaRequest.closest("li")).toContainElement(flowNavigation);
    await user.click(
      within(flowNavigation).getByRole("button", { name: /Autos/ }),
    );
    await waitFor(() => expect(window.location.hash).toContain("tenantId=42"));
  });

  it("keeps platform credentials hidden on the tenant credentials route", async () => {
    window.location.hash = "#/service-credentials";
    const services = createServices();
    services.authProvider.getPermissions = vi.fn().mockResolvedValue({
      canReadDocuments: true,
      canExecuteCommands: false,
      canManageIdentity: false,
      memberships: [{ tenantId: 101, role: "admin" }],
    });
    services.assistantConfiguration.activeTenant = vi.fn().mockResolvedValue({
      tenants: [{ id: 101, name: "Tenant Norte" }],
    });

    render(<App services={services} />);

    expect(
      await screen.findByRole(
        "heading",
        { name: "Claves y servicios" },
        { timeout: 5000 },
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "OpenRouter" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Servicios" })).toBeVisible();
    expect(screen.getByRole("tab", { name: /Integraciones/i })).toBeVisible();
    expect(
      screen.queryByRole("tab", { name: /Por (organización|agencia)/i }),
    ).toBeNull();
    expect(
      await screen.findByRole("link", { name: "Claves y servicios" }),
    ).toHaveAttribute("href", "#/service-credentials");
  });

  it("changes the signed-in user's password with their current password", async () => {
    window.location.hash = "#/account";
    const fetcher = mockAccountRequests("/api/auth/change-password");
    const user = userEvent.setup();

    render(<App services={createServices()} />);

    expect(
      await screen.findByRole(
        "heading",
        { name: "Mi cuenta" },
        { timeout: 5000 },
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("tab", { name: /Seguridad/ }));
    await user.type(
      screen.getByLabelText("Contraseña actual"),
      "current-password",
    );
    await user.type(
      screen.getByLabelText("Nueva contraseña"),
      "new-password-123",
    );
    await user.type(
      screen.getByLabelText("Confirmar nueva contraseña"),
      "new-password-123",
    );
    await user.click(
      screen.getByRole("button", { name: "Actualizar contraseña" }),
    );

    await waitFor(() =>
      expect(fetcher).toHaveBeenCalledWith(
        new URL("/api/auth/change-password", window.location.origin).toString(),
        expect.objectContaining({
          method: "POST",
          credentials: "include",
          body: JSON.stringify({
            currentPassword: "current-password",
            newPassword: "new-password-123",
            revokeOtherSessions: true,
          }),
        }),
      ),
    );
    expect(
      await screen.findByText(
        "Tu contraseña se actualizó y las demás sesiones se cerraron.",
      ),
    ).toBeVisible();
  });

  it("lets the signed-in user disable their active MFA with their current password", async () => {
    window.location.hash = "#/account";
    const fetcher = mockAccountRequests("/api/auth/two-factor/disable");
    const user = userEvent.setup();

    render(<App services={createServices()} />);

    await user.click(
      await screen.findByRole(
        "tab",
        { name: /^Verificación/ },
        { timeout: 5000 },
      ),
    );
    expect(
      await screen.findByText("La verificación en dos pasos está activa"),
    ).toBeVisible();
    await user.type(
      screen.getByLabelText(
        "Contraseña actual para desactivar la verificación",
      ),
      "current-password",
    );
    await user.click(
      screen.getByRole("button", { name: "Desactivar verificación" }),
    );

    await waitFor(() =>
      expect(fetcher).toHaveBeenCalledWith(
        new URL(
          "/api/auth/two-factor/disable",
          window.location.origin,
        ).toString(),
        expect.objectContaining({
          method: "POST",
          credentials: "include",
          body: JSON.stringify({ password: "current-password" }),
        }),
      ),
    );
    expect(
      await screen.findByText("Desactivaste la verificación en dos pasos."),
    ).toBeVisible();
  });

  it("starts Better Auth immediately when the login route opens", async () => {
    window.location.hash = "#/login";
    const services = createServices();
    let resolveLogin: (() => void) | undefined;
    services.authProvider.login = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveLogin = resolve;
        }),
    );

    render(
      <StrictMode>
        <App services={services} />
      </StrictMode>,
    );

    await waitFor(() =>
      expect(services.authProvider.login).toHaveBeenCalledTimes(1),
    );
    await act(async () => resolveLogin?.());
    expect(window.location.hash).toBe("#/login");
    expect(
      screen.queryByRole("button", { name: "Iniciar sesión con Savia" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["bookings", "https://clinic.savia-preview.hefesoft.com", "bookings"],
    ["BOOKINGS/", "https://clinic.savia-preview.hefesoft.com", "bookings"],
    ["bookings", "https://savia-preview.hefesoft.com", "bookings"],
    ["bookings", "http://127.0.0.1:5173", "bookings"],
    ["studio", "https://clinic.savia-preview.hefesoft.com", "studio"],
    ["crm", "http://127.0.0.1:5173", "studio"],
  ])(
    "carries %s through React Admin's login route at %s",
    async (route, origin, resume) => {
      const services = createServices();
      const redirect = vi.fn();
      const session = new BetterAuthOAuthSession({
        apiUrl: "https://savia-preview.hefesoft.com",
        navigation: {
          currentUrl: () => `${origin}/${window.location.hash}`,
          redirect,
        },
      });
      services.authSession.login = session.login.bind(session);
      services.authProvider.login = createReactAdminAuthProvider(
        services.authSession,
      ).login;
      services.authProvider.checkAuth = vi
        .fn()
        .mockRejectedValue(new Error("Session expired"));
      services.authProvider.logout = vi.fn().mockResolvedValue("/login");
      const query =
        resume === "bookings"
          ? "tab=reservations&date=2026-11-25"
          : "tenantId=14&object=ventas&view=collection-sources";
      window.location.hash = `#/${route}?${query}`;

      render(<App services={services} />);

      await waitFor(() => expect(redirect).toHaveBeenCalledOnce());
      expect(window.location.hash).toBe("#/login");
      const authorize = new URL(redirect.mock.calls[0][0]);
      expect(authorize.searchParams.get("return_to")).toBe(
        origin.startsWith("https://clinic.") ? origin : null,
      );
      expect(authorize.searchParams.get("resume")).toBe(resume);
      expect(
        authorize.searchParams.get(
          resume === "bookings" ? "booking_query" : "studio_query",
        ),
      ).toBe(query);
    },
  );

  it("uses the Savia loading screen while the OAuth callback is pending", () => {
    const services = createServices();
    services.authSession.handleCallback = vi.fn(
      () => new Promise<void>(() => {}),
    );
    window.history.replaceState({}, "", "/auth/callback?code=code&state=state");

    render(<App services={services} />);

    expect(
      screen.getByRole("status", { name: "Cargando Savia…" }),
    ).toBeVisible();
    expect(screen.queryByText("Conectando con Savia")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Estamos validando tu sesión segura con Better Auth."),
    ).not.toBeInTheDocument();
  });

  it("keeps the Better Auth OAuth session in memory after its callback", async () => {
    const services = createServices();
    window.history.replaceState({}, "", "/auth/callback?code=code&state=state");

    render(<App services={services} />);

    await waitFor(() =>
      expect(services.authSession.handleCallback).toHaveBeenCalledTimes(1),
    );
    expect(window.location.pathname).toBe("/");
    expect(window.location.hash).toBe("#/my-day");
  });

  it.each([
    "/pages/example",
    "/save-link",
    "/companion-recordings",
    "/bookings?tenantId=42",
  ])(
    "does not open %s when the workspace option is disabled",
    async (route) => {
      const services = createServices();
      const get = vi.mocked(services.apiClient.get);
      const fallback = get.getMockImplementation()!;
      get.mockImplementation((path, options) =>
        path === "/v1/workspace-options"
          ? (Promise.resolve({
              data: {
                bookingTenantIds: [],
                pages: false,
                "companion-recordings": false,
              },
            }) as ReturnType<typeof get>)
          : fallback(path, options),
      );
      window.location.hash = "#" + route;

      render(<App services={services} />);

      await waitFor(() => expect(window.location.hash).toBe("#/my-day"), {
        timeout: 5000,
      });
    },
  );

  it("resumes the local organization, tab and date in Bookings after the OAuth callback", async () => {
    const services = createServices();
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) =>
      path === "/v1/tenants/42/booking"
        ? (Promise.resolve({
            data: {
              settings: {
                title: "Clinic appointments",
                timeZone: "UTC",
                horizonDays: 30,
                professionals: [],
                services: [],
              },
              canManage: false,
            },
          }) as ReturnType<typeof get>)
        : fallback(path, options),
    );
    services.authSession.handleCallback = vi.fn().mockResolvedValue({
      returnOrigin: window.location.origin,
      returnRoute: "bookings",
      returnBookingQuery: "tab=reservations&date=2026-11-25&tenantId=42",
    });
    window.history.replaceState({}, "", "/auth/callback?code=code&state=state");

    render(<App services={services} />);

    await waitFor(() =>
      expect(window.location.hash).toBe(
        "#/bookings?tab=reservations&date=2026-11-25&tenantId=42",
      ),
    );
    expect(window.location.pathname).toBe("/");
    expect(
      await screen.findByRole(
        "heading",
        { name: "Clinic appointments" },
        { timeout: 5000 },
      ),
    ).toBeVisible();
  });

  it("retries the organization after sign-in and opens the requested Bookings date", async () => {
    const user = userEvent.setup();
    const services = createServices();
    const bookingQuery = "tab=reservations&date=2026-11-25";
    services.authSession.handleCallback = vi.fn().mockResolvedValue({
      returnOrigin: window.location.origin,
      returnRoute: "bookings",
      returnBookingQuery: bookingQuery,
    });
    vi.mocked(fetch).mockImplementation(async (input) => {
      const pathname = new URL(String(input), window.location.origin).pathname;
      if (pathname === "/api/public/tenant-branding")
        return Response.json({
          data: defaultTenantBranding("Demo Organization"),
        });
      if (pathname === "/api/notifications/count")
        return Response.json({ data: { count: 0 } });
      throw new Error(`Unexpected app request: ${pathname}`);
    });
    const bookingPath = "/v1/tenants/42/booking";
    const readOrganization = vi
      .fn()
      .mockRejectedValue(
        new ApiClientError(403, "AUTHORIZATION_FORBIDDEN", "Access denied"),
      );
    vi.mocked(services.apiClient.get).mockImplementation(async (path) => {
      if (path === "/v1/tenants/current") return readOrganization();
      if (path.startsWith("/v1/workspace-options"))
        return {
          data: {
            bookingTenantIds: [42],
            pages: true,
            "companion-recordings": false,
          },
        };
      if (path.startsWith("/v1/savia-request/api/")) return [];
      if (path === bookingPath)
        return {
          data: {
            settings: {
              title: "Citas de la organización",
              timeZone: "UTC",
              professionals: [],
              services: [],
              enabled: true,
              published: false,
            },
            candidates: [],
            canManage: false,
          },
        };
      return { data: [] };
    });
    window.history.replaceState({}, "", "/auth/callback?code=code&state=state");

    render(<App services={services} />);

    await waitFor(() => expect(readOrganization).toHaveBeenCalled());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No se pudo identificar la organización.",
    );
    expect(services.apiClient.get).not.toHaveBeenCalledWith(
      bookingPath,
      expect.anything(),
    );
    readOrganization.mockResolvedValue({
      data: { id: 42, kind: "commercial", name: "Demo Organization" },
    });
    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(window.location.hash).toBe(`#/bookings?${bookingQuery}`);
    await waitFor(() =>
      expect(services.apiClient.get).toHaveBeenCalledWith(bookingPath, {
        signal: expect.any(AbortSignal),
      }),
    );
    expect(
      await screen.findByRole("heading", { name: "Citas de la organización" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Reservas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await waitFor(() =>
      expect(services.apiClient.get).toHaveBeenCalledWith(
        `${bookingPath}/reservations?from=2026-11-25T00%3A00%3A00.000Z&to=2026-11-26T00%3A00%3A00.000Z`,
        { signal: expect.any(AbortSignal) },
      ),
    );
    expect(window.location.hash).toBe(`#/bookings?${bookingQuery}`);
  });

  it("keeps a Bookings draft through a temporary options failure and clears it when access is denied", async () => {
    const services = createServices();
    const queryClient = createAdminQueryClient();
    queryClient.setQueryDefaults(workspaceOptionAvailabilityKey, {
      retry: false,
    });
    services.queryClient = queryClient;
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    let optionsError: ApiClientError | undefined;
    get.mockImplementation((path, options) => {
      if (path === "/v1/workspace-options" && optionsError)
        return Promise.reject(optionsError);
      if (path === "/v1/tenants/42/booking")
        return Promise.resolve({
          data: {
            settings: {
              version: 1,
              title: "Clinic appointments",
              description: "",
              timeZone: "UTC",
              leadMinutes: 60,
              horizonDays: 30,
              cancellationMinutes: 240,
              reminderMinutes: 60,
              enabled: true,
              published: false,
              professionals: [],
              services: [],
            },
            candidates: [],
            canManage: true,
            principalId: "principal-1",
            publicUrl: null,
            calendar: { provider: null, status: "not_connected" },
          },
        }) as ReturnType<typeof get>;
      return fallback(path, options);
    });
    window.location.hash = "#/bookings?tenantId=42";
    render(<App services={services} />);

    const title = await screen.findByLabelText("Título público", undefined, {
      timeout: 5000,
    });
    const user = userEvent.setup();
    await user.clear(title);
    await user.type(title, "Unsaved booking title");

    const refreshOptions = () =>
      act(async () => {
        await queryClient.invalidateQueries({
          queryKey: workspaceOptionAvailabilityKey,
        });
      });
    optionsError = new ApiClientError(503, "UNAVAILABLE", "Private diagnostic");
    await refreshOptions();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Tus cambios en Citas se conservan",
    );
    expect(title).toBeInTheDocument();
    expect(title).not.toBeVisible();
    expect(title.closest("[inert]")).toBeTruthy();
    expect(title).toHaveValue("Unsaved booking title");
    expect(screen.queryByText(/Private diagnostic/)).toBeNull();
    const retry = await screen.findByRole("button", { name: "Reintentar" });
    optionsError = undefined;
    await user.click(retry);
    await waitFor(() => expect(retry).not.toBeInTheDocument());
    expect(screen.getByLabelText("Título público")).toBe(title);
    expect(title).toBeVisible();
    expect(title).toHaveValue("Unsaved booking title");
    expect(
      get.mock.calls.filter(([path]) => path === "/v1/tenants/42/booking"),
    ).toHaveLength(1);

    optionsError = new ApiClientError(403, "FORBIDDEN", "Denied");
    await refreshOptions();
    await waitFor(() => expect(title).not.toBeInTheDocument());
    expect(
      queryClient.getQueriesData({ queryKey: workspaceOptionAvailabilityKey }),
    ).toEqual([[expect.any(Array), undefined]]);

    optionsError = new ApiClientError(503, "UNAVAILABLE", "Try again later");
    await refreshOptions();
    expect(title).not.toBeInTheDocument();
    expect(screen.queryByText(/Tus cambios en Citas se conservan/)).toBeNull();
  });

  it("resumes a Studio collection view after the OAuth callback", async () => {
    const services = createServices();
    const query = "tenantId=14&object=ventas&view=collection-sources";
    services.authSession.handleCallback = vi.fn().mockResolvedValue({
      returnOrigin: window.location.origin,
      returnRoute: "studio",
      returnStudioQuery: query,
    });
    window.history.replaceState({}, "", "/auth/callback?code=code&state=state");

    render(<App services={services} />);

    await waitFor(() => expect(window.location.hash).toBe(`#/studio?${query}`));
  });

  it("keeps the local organization selection in Bookings for platform admins and handles denied access", async () => {
    const services = createServices();
    vi.mocked(services.authProvider.getPermissions!).mockResolvedValue({
      canManageIdentity: true,
      memberships: [],
    });
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) => {
      if (path === "/v1/tenants")
        return Promise.resolve({
          data: [
            {
              id: 42,
              name: "Clinic fixture",
              idSlug: "clinic-fixture",
              kind: "commercial",
              isActive: true,
            },
          ],
        }) as ReturnType<typeof get>;
      if (path === "/v1/tenants/42/booking")
        return Promise.reject(new ApiClientError(403, "FORBIDDEN", "Denied"));
      return fallback(path, options);
    });
    window.location.hash = "#/bookings?tab=availability&date=2026-11-25";
    render(<App services={services} />);

    const organization = await screen.findByRole(
      "link",
      {
        name: "Clinic fixture",
      },
      { timeout: 10000 },
    );
    expect(screen.queryByRole("link", { name: "Citas" })).toBeNull();
    await userEvent.click(organization);
    await waitFor(
      () =>
        expect(get).toHaveBeenCalledWith("/v1/tenants/42/booking", {
          signal: expect.any(AbortSignal),
        }),
      { timeout: 10000 },
    );
    const picker = await screen.findByRole(
      "link",
      {
        name: /Choose another organization|Elegir otra organización/,
      },
      { timeout: 10000 },
    );
    expect(picker).toHaveAttribute(
      "href",
      "/#/bookings?tab=availability&date=2026-11-25",
    );
  });

  it("pauses the dedicated Bookings workspace lookup during logout", async () => {
    const originalUrl = window.location.href;
    jsdom.reconfigure({
      url: "https://clinic.savia-preview.hefesoft.com/#/bookings?tab=reservations&date=2026-11-25",
    });
    const services = createServices();
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    const lookups: AbortSignal[] = [];
    get.mockImplementation((path, options) => {
      if (path !== "/v1/tenants/current") return fallback(path, options);
      const signal = options?.signal;
      if (!signal) throw new Error("Expected a cancellable workspace lookup");
      lookups.push(signal);
      return new Promise<never>((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      );
    });
    let finishLogout: ReturnType<typeof beginLogout> | undefined;
    try {
      render(<App services={services} />);
      await waitFor(() => expect(lookups).toHaveLength(1));

      act(() => {
        finishLogout = beginLogout();
      });
      expect(lookups[0]?.aborted).toBe(true);
      expect(
        screen.queryByText(
          /workspace could not be identified|No se pudo identificar la organización/,
        ),
      ).not.toBeInTheDocument();
      await act(async () => rotateSessionScope("logout"));
      expect(lookups).toHaveLength(1);

      await act(async () => finishLogout?.(true));
      expect(lookups).toHaveLength(1);

      act(() => resumeSessionReads());
      await waitFor(() => expect(lookups).toHaveLength(2));
      expect(lookups[1]?.aborted).toBe(false);
    } finally {
      act(() => finishLogout?.());
      cleanup();
      jsdom.reconfigure({ url: originalUrl });
    }
  });

  it("hides the Bookings organization picker and stops its reads during logout", async () => {
    const services = createServices();
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    const catalogReads = vi.fn(async () => ({
      data: [
        {
          id: 42,
          name: "Clinic fixture",
          idSlug: "clinic-fixture",
          kind: "commercial",
          isActive: true,
        },
      ],
    }));
    get.mockImplementation((path, options) =>
      path === "/v1/tenants"
        ? (catalogReads() as ReturnType<typeof get>)
        : fallback(path, options),
    );
    window.location.hash = "#/bookings?tab=reservations";
    render(<App services={services} />);
    await screen.findByRole(
      "link",
      { name: "Clinic fixture" },
      { timeout: 10000 },
    );
    expect(catalogReads).toHaveBeenCalledOnce();

    let finishLogout!: () => void;
    act(() => {
      finishLogout = beginLogout();
    });
    try {
      expect(screen.queryByRole("link", { name: "Clinic fixture" })).toBeNull();
      await act(async () => rotateSessionScope("logout"));
      expect(catalogReads).toHaveBeenCalledOnce();
    } finally {
      act(() => finishLogout());
    }
  });

  it("cancels a pending Bookings settings read when logout starts", async () => {
    const services = createServices();
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    const reads: AbortSignal[] = [];
    get.mockImplementation((path, options) => {
      if (path !== "/v1/tenants/42/booking") return fallback(path, options);
      const signal = options?.signal;
      if (!signal) throw new Error("Expected a cancellable Bookings read");
      reads.push(signal);
      return new Promise<never>((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      );
    });
    window.location.hash = "#/bookings?tenantId=42&tab=reservations";
    render(<App services={services} />);
    await waitFor(() => expect(reads).toHaveLength(1));

    let finishLogout!: () => void;
    act(() => {
      finishLogout = beginLogout();
    });
    try {
      expect(reads[0]?.aborted).toBe(true);
      await act(async () => rotateSessionScope("logout"));
      expect(reads).toHaveLength(1);
    } finally {
      act(() => finishLogout());
    }
  });

  it("resumes the shared-link review after the OAuth callback", async () => {
    const services = createServices();
    services.authSession.getIdentity = vi
      .fn()
      .mockResolvedValue({ id: "principal-1", fullName: "Alex" });
    updateSharedLink({
      captureId: crypto.randomUUID(),
      title: "Read later",
      url: "https://example.com/article",
      note: "",
      receivedAt: Date.now(),
    });
    window.history.replaceState({}, "", "/auth/callback?code=code&state=state");
    render(<App services={services} />);
    await waitFor(() => expect(window.location.hash).toBe("#/save-link"));
    expect(window.location.search).toBe("");
    clearSharedLink();
  });

  it("uses the sign-in layout and localized recovery for a consumed callback", async () => {
    const services = createServices();
    const fetcher = vi.fn(async () =>
      Response.json(
        {
          error: {
            code: "INVALID_OAUTH_STATE",
            message: "The login transaction is invalid or expired",
          },
        },
        { status: 400 },
      ),
    );
    const session = new BetterAuthOAuthSession({
      apiUrl: window.location.origin,
      fetcher,
    });
    services.authSession.handleCallback = () => session.handleCallback();
    document.documentElement.removeAttribute("data-color-theme");
    window.history.replaceState({}, "", "/auth/callback?code=code&state=state");

    render(
      <StrictMode>
        <App services={services} />
      </StrictMode>,
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No pudimos iniciar sesión");
    expect(alert).toHaveTextContent(
      "Este intento de acceso venció o ya se usó.",
    );
    expect(document.body).not.toHaveTextContent("The login transaction");
    expect(screen.getByRole("main")).toHaveClass("oauth-workspace");
    expect(screen.getByRole("img", { name: "Savia" })).toHaveClass(
      "savia-brand-logo",
    );
    expect(document.documentElement).not.toHaveAttribute("data-color-theme");
    expect(window.location.search).toBe("");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("link", { name: "Volver a iniciar sesión" }),
    ).toHaveAttribute(
      "href",
      window.location.origin + "/api/auth/admin/authorize",
    );
  });

  it("keeps the public workspace brand and skips protected reads during a failed callback", async () => {
    const services = createServices();
    const logoUrl =
      "/api/public/tenant-branding/assets/42/da73501b-f1a7-4b21-929a-473a352d0f54";
    vi.mocked(globalThis.fetch).mockResolvedValue(
      Response.json({
        data: {
          ...defaultTenantBranding("Clinic"),
          logoUrl,
          primaryColor: "#ffffff",
        },
      }),
    );
    services.authSession.handleCallback = vi
      .fn()
      .mockRejectedValue(new Error("Unexpected provider details"));
    window.history.replaceState({}, "", "/auth/callback?code=code&state=state");
    render(<App services={services} />);
    const logo = await screen.findByRole("img", { name: "Clinic" });
    expect(logo).toHaveAttribute("src", logoUrl);
    expect(logo.closest(".oauth-screen")).toHaveStyle({
      "--primary": "#ffffff",
      "--primary-foreground": "#000000",
    });
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      "Unexpected provider details",
    );
    expect(
      screen.getByRole("link", { name: "Volver a iniciar sesión" }),
    ).toHaveAttribute("href", services.authSession.getAuthorizeUrl());
    expect(services.apiClient.get).not.toHaveBeenCalled();
    expect(services.authProvider.checkAuth).not.toHaveBeenCalled();
  });

  it("offers to restart sign-in when a Bookings callback fails with a retry destination", async () => {
    const services = createServices();
    const retryHref =
      "https://savia-preview.hefesoft.com/api/auth/admin/authorize?resume=bookings";
    services.authSession.handleCallback = vi
      .fn()
      .mockRejectedValue(
        new OAuthCallbackError("Authorization failed", retryHref),
      );
    window.history.replaceState({}, "", "/auth/callback?code=code&state=state");

    render(<App services={services} />);

    expect(
      await screen.findByRole("link", { name: "Volver a iniciar sesión" }),
    ).toHaveAttribute("href", retryHref);
  });

  it("logs out and redirects to the authorization endpoint when user closes session", async () => {
    const services = createServices();
    // jsdom supports same-document navigation. Use an absolute URL to
    // exercise React Admin's browser redirect and assert its destination.
    const authorizationUrl = new URL("#/login", window.location.href).href;
    vi.mocked(services.authProvider.logout).mockResolvedValue(authorizationUrl);
    const user = userEvent.setup();

    render(<App services={services} />);

    await screen.findByRole(
      "heading",
      { name: "Integraciones" },
      { timeout: 10000 },
    );
    const userMenuButton = screen.getByRole("button", {
      name: "Abrir menú de cuenta",
    });
    await user.click(userMenuButton);
    const logoutButton = await screen.findByRole("menuitem", {
      name: /Cerrar sesión/i,
    });
    await user.click(logoutButton);

    await waitFor(() => {
      expect(services.authProvider.logout).toHaveBeenCalledWith({
        logoutFromProvider: true,
      });
      expect(window.location.href).toBe(authorizationUrl);
    });
  });
});
