import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelContext, WebTool } from "@/features/webmcp/model-context";
import type { AppServices } from "@/app-services";
import { ApiClientError } from "@/api/api-client";
import { App } from "@/app";
import { mockTabletViewport } from "@/test/phone-viewport";
import type { SidebarNavigationLayout } from "@/api/user-preferences-client";
import { defaultSidebarNavigationLayout } from "./sidebar-navigation-layout";
import { STUDIO_NAVIGATION_MESSAGE } from "@/features/studio/studio-navigation";
import { getSessionGeneration } from "@/auth/session-scope";
import { pluginScreenKey } from "@savia/studio-shared/plugin-screens";

const sidebarPresetSections = vi.hoisted(
  () =>
    [] as Array<{
      id: string;
      label: string;
      submenus: Array<{ id: string; label: string; screens: string[] }>;
    }>,
);
vi.mock("@savia/release-catalog/sidebar-presets", () => ({
  sidebarPresetSections,
  sidebarPresetAnchorScreens: [],
}));

const defaultLayout: SidebarNavigationLayout = {
  ...defaultSidebarNavigationLayout(),
  blocks: defaultSidebarNavigationLayout().blocks.map((block) =>
    block.kind === "builtin" && block.id === "operation"
      ? { ...block, items: ["dashboard", "studio"] }
      : block,
  ),
};

function createServices(): AppServices {
  return {
    authSession: {
      checkSession: vi.fn().mockResolvedValue(undefined),
      handleCallback: vi.fn().mockResolvedValue(undefined),
      login: vi.fn(),
      logout: vi.fn(),
      getAccessToken: vi.fn(),
      getIdentity: vi.fn(),
      getPermissions: vi.fn().mockResolvedValue({
        canManageIdentity: false,
        memberships: [{ tenantId: 101, role: "tenant_admin" }],
      }),
    },
    authProvider: {
      checkAuth: vi.fn().mockResolvedValue(undefined),
      checkError: vi.fn(),
      getIdentity: vi.fn().mockResolvedValue({
        id: "principal-1",
        fullName: "Admin Savia",
      }),
      getPermissions: vi.fn().mockResolvedValue({
        canManageIdentity: false,
        memberships: [{ tenantId: 101, role: "tenant_admin" }],
      }),
      login: vi.fn(),
      logout: vi.fn(),
      canAccess: vi.fn().mockResolvedValue(true),
    },
    dataProvider: {
      getList: vi.fn().mockResolvedValue({
        data: [{ id: 101, name: "Norte" }],
        pageInfo: { hasNextPage: false, hasPreviousPage: false },
      }),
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
      listProviders: vi.fn(),
      listConnections: vi.fn(),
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
    userPreferences: {
      getSidebarNavigation: vi.fn().mockResolvedValue(defaultLayout),
      saveSidebarNavigation: vi.fn().mockResolvedValue(defaultLayout),
      getAppearance: vi.fn().mockResolvedValue({
        version: 1,
        theme: "light",
        colorTheme: "emerald",
      }),
      saveAppearance: vi.fn().mockResolvedValue({
        version: 1,
        theme: "light",
        colorTheme: "emerald",
      }),
      getMyDayWidgets: vi.fn().mockResolvedValue({ version: 1, widgets: [] }),
      saveMyDayWidgets: vi.fn().mockImplementation(async (layout) => layout),
    },
    apiClient: {
      get: vi.fn().mockImplementation(async (path: string) => {
        if (path.split("?", 1)[0] === "/v1/workspace-options")
          return {
            data: {
              bookingTenantIds: [101],
              pages: true,
              "companion-recordings": true,
            },
          };
        return path === "/v1/tenant-workspaces"
          ? {
              data: [
                {
                  id: "tenant:101",
                  tenantId: 101,
                  label: "Norte",
                  kind: "tenant",
                  apiBasePath: "/v1/studio/101",
                },
              ],
            }
          : {
              data: [
                { name: "account", label: "Empresas", count: 0, config: {} },
                {
                  name: "activity",
                  label: "Actividades",
                  count: 0,
                  config: {},
                },
                { name: "contact", label: "Contactos", count: 0, config: {} },
                {
                  name: "opportunity",
                  label: "Oportunidades",
                  count: 0,
                  config: {},
                },
                { name: "task", label: "Tareas", count: 0, config: {} },
              ],
            };
      }),
    },
  } as unknown as AppServices;
}

function sidebarGroup(label: string): HTMLElement {
  const group = screen.getByText(label).closest('[data-slot="sidebar-group"]');
  if (!group) throw new Error(`Sidebar group ${label} was not rendered`);
  return group as HTMLElement;
}

describe("AppSidebar navigation preferences", () => {
  beforeEach(() => {
    sidebarPresetSections.length = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const path = new URL(String(input), window.location.origin).pathname;
      if (path !== "/api/public/tenant-branding")
        throw new Error(`Unexpected sidebar request: ${path}`);
      return new Response(JSON.stringify({ data: null }), {
        headers: { "content-type": "application/json" },
      });
    });
    window.history.replaceState({}, "", "/");
    window.location.hash = "#/";
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("keeps tablet shortcuts in menu order and respects hidden and unavailable screens", async () => {
    mockTabletViewport();
    const services = createServices();
    vi.mocked(services.userPreferences.getSidebarNavigation).mockResolvedValue({
      ...defaultLayout,
      blocks: [
        {
          kind: "builtin",
          id: "operation",
          collapsed: false,
          items: [
            "companion-recordings",
            "office-suite",
            "pages",
            "bookings",
            "my-day",
          ],
        },
      ],
      hiddenItems: ["pages"],
    });
    const user = userEvent.setup();
    render(<App services={services} />);
    const nav = within(
      await screen.findByRole("navigation", { name: "Navegación principal" }),
    );
    await nav.findByRole("link", { name: "Grabaciones" });
    expect(nav.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Grabaciones",
      "Citas",
      "Mi día",
      "Mi cuenta",
    ]);
    const menu = nav.getByRole("button", { name: "Menú" });
    await user.click(menu);
    const drawer = await screen.findByRole("dialog", { name: "Menú lateral" });
    const search = within(drawer).getByRole("searchbox");
    await user.type(search, "Usuarios");
    await user.click(
      within(drawer).getByRole("button", { name: "Borrar búsqueda" }),
    );
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(
      within(drawer).getByRole("button", { name: "Organizar menú" }),
    ).toBeInTheDocument();
    await user.type(search, "Citas");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(menu).toHaveFocus());
    await user.click(menu);
    expect(await screen.findByRole("searchbox")).toHaveValue("");
    expect(
      services.userPreferences.saveSidebarNavigation,
    ).not.toHaveBeenCalled();
  });

  it("registers the actual menu with WebMCP and reviews each proposed change before dispatch", async () => {
    const services = createServices();
    let resolvePreferences!: (layout: SidebarNavigationLayout) => void;
    const preferences = new Promise<SidebarNavigationLayout>((resolve) => {
      resolvePreferences = resolve;
    });
    const readMenu = vi.mocked(services.userPreferences.getSidebarNavigation);
    readMenu.mockReturnValue(preferences);
    const registered = new Map<string, WebTool>();
    const context: ModelContext = {
      registerTool(tool, { signal }) {
        registered.set(tool.name, tool);
        signal.addEventListener("abort", () => registered.delete(tool.name));
      },
    };
    const previous = Object.getOwnPropertyDescriptor(document, "modelContext");
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: context,
    });
    const operation = {
      name: "savia_task_create_123456",
      description: "Create one task\u2066",
      plugin: "custom.tasks",
      collection: "tasks",
      group: "Tasks",
      write: true,
      inputSchema: { type: "object" },
    };
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) => {
      if (!path.startsWith("/v1/tenants/101/agent-tools?"))
        return fallback(path, options);
      return Promise.resolve({
        data: {
          tenantId: 101,
          total: 1,
          operations: [operation],
          nextOffset: null,
        },
      });
    });
    const validate = vi.fn().mockResolvedValue({
      data: { tenantId: 101, operation, valid: true, issues: [] },
    });
    const post = vi.fn().mockResolvedValue({ data: { id: "task-id" } });
    services.apiClient.post = vi
      .fn()
      .mockImplementation((path, ...args) =>
        path === "/v1/tenants/101/agent-tools/validate"
          ? validate(...args)
          : path === "/v1/tenants/101/agent-tools/write"
            ? post(path, ...args)
            : Promise.resolve({}),
      );
    const input = {
      tenantId: 101,
      name: operation.name,
      arguments: { body: { title: "Review sales\u202e" } },
    };
    try {
      const { unmount } = render(<App services={services} />);
      await waitFor(() => expect(readMenu).toHaveBeenCalled(), {
        timeout: 10000,
      });
      expect(registered.size).toBe(0);
      await act(async () => {
        resolvePreferences({
          ...defaultLayout,
          hiddenItems: ["page:101:activity"],
        });
        await preferences;
      });
      await screen.findByRole(
        "link",
        { name: /^Empresas/ },
        { timeout: 10000 },
      );
      await waitFor(
        () => expect(registered.has("savia_list_screens")).toBe(true),
        { timeout: 10000 },
      );
      // Studio is replaced by its dynamic children in the actual sidebar.
      // Its permission still controls access to the workspace selector.
      expect(
        await registered.get("savia_list_workspaces")!.execute({}),
      ).toMatchObject({
        workspaces: [{ tenantId: 101, label: "Norte", active: true }],
      });
      const menu = await registered
        .get("savia_list_screens")!
        .execute({ q: "Empresas" });
      expect(menu).toMatchObject({
        tenantId: 101,
        screens: [
          expect.objectContaining({
            id: "page:101:account",
            label: "Empresas",
          }),
        ],
      });
      expect(
        await registered
          .get("savia_list_screens")!
          .execute({ q: "Actividades" }),
      ).toMatchObject({ total: 0, screens: [] });
      expect(
        await registered
          .get("savia_open_screen")!
          .execute({ id: "page:101:activity" }),
      ).toMatchObject({ ok: false, error: { code: "SCREEN_UNAVAILABLE" } });
      const propose = async () => {
        let result!: Promise<unknown>;
        await act(async () => {
          result = registered.get("savia_write_operation")!.execute(input);
        });
        const dialog = await screen.findByRole("dialog", {
          name: "Revisar cambio del agente",
        });
        expect(dialog).toHaveTextContent("Espacio de trabajo 101");
        expect(dialog).toHaveTextContent("Norte");
        expect(dialog).toHaveTextContent("Plugin · custom.tasks");
        expect(dialog).toHaveTextContent("Colección · tasks");
        expect(dialog).toHaveTextContent("Create one task\\u2066");
        expect(dialog).toHaveTextContent("Review sales\\u202e");
        expect(dialog.textContent).not.toMatch(/[\u2066\u202e]/);
        return { dialog, result };
      };
      const first = await propose();
      expect(validate).toHaveBeenCalledWith(
        { name: operation.name, arguments: input.arguments },
        expect.anything(),
      );
      expect(post).not.toHaveBeenCalled();
      fireEvent.click(
        within(first.dialog).getByRole("button", { name: "Cancelar" }),
      );
      expect(await first.result).toMatchObject({ error: { code: "DECLINED" } });
      expect(post).not.toHaveBeenCalled();
      const second = await propose();
      fireEvent.click(
        within(second.dialog).getByRole("button", { name: "Aprobar una vez" }),
      );
      expect(await second.result).toMatchObject({
        ok: true,
        data: { id: "task-id" },
      });
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledWith(
        "/v1/tenants/101/agent-tools/write",
        { name: operation.name, arguments: input.arguments },
        expect.anything(),
      );
      const third = await propose();
      unmount();
      expect(await third.result).toMatchObject({
        error: { code: "STALE_CONTEXT" },
      });
      expect(registered.size).toBe(0);
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      if (previous) Object.defineProperty(document, "modelContext", previous);
      else Reflect.deleteProperty(document, "modelContext");
    }
  }, 30000);

  it("opens the default sidebar without remote preferences and recovers its links on reconnect", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const services = createServices();
    render(<App services={services} />);
    expect(
      await screen.findByRole("link", { name: "Mi día" }, { timeout: 10000 }),
    ).toBeVisible();
    expect(
      services.userPreferences.getSidebarNavigation,
    ).not.toHaveBeenCalled();
    expect(services.apiClient.get).not.toHaveBeenCalledWith(
      "/v1/tenant-workspaces",
    );
    expect(screen.queryByText(/No pudimos cargar/)).toBeNull();
    online.mockReturnValue(true);
    fireEvent(window, new Event("online"));
    expect(
      await screen.findByRole(
        "link",
        { name: /^Contactos/ },
        { timeout: 10000 },
      ),
    ).toBeVisible();
    expect(services.userPreferences.getSidebarNavigation).toHaveBeenCalled();
  });

  it("connects keyboard drag handles only while organizing the sidebar", async () => {
    const user = userEvent.setup();
    const services = createServices();
    render(<App services={services} />);
    await screen.findByRole("link", { name: /^Empresas/ }, { timeout: 10000 });
    expect(
      document.querySelector('[aria-roledescription="sortable"]'),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Organizar menú" }));
    const handle = await screen.findByRole("button", {
      name: "Reordenar Empresas",
    });
    expect(handle).toBeEnabled();
    expect(handle).toHaveAttribute("aria-roledescription", "sortable");
    handle.focus();
    await user.keyboard(" ");
    await waitFor(() => expect(handle).toHaveAttribute("aria-pressed", "true"));
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(handle).not.toHaveAttribute("aria-pressed", "true"),
    );
    await user.click(screen.getByRole("button", { name: "Listo" }));
    expect(
      document.querySelector('[aria-roledescription="sortable"]'),
    ).toBeNull();
    expect(
      services.userPreferences.saveSidebarNavigation,
    ).not.toHaveBeenCalled();
  });

  it("groups authorized plugin screens into collapsible submenus and searches inside them", async () => {
    sidebarPresetSections.push({
      id: "finance",
      label: "Finanzas",
      submenus: [
        { id: "accounts", label: "Cuentas", screens: ["account"] },
        { id: "private", label: "Reservado", screens: ["unauthorized"] },
      ],
    });
    const user = userEvent.setup();
    const services = createServices();
    vi.mocked(
      services.userPreferences.saveSidebarNavigation,
    ).mockImplementation(async (layout) => layout);
    render(<App services={services} />);
    const section = await screen.findByRole(
      "button",
      {
        name: "Expandir Finanzas",
      },
      { timeout: 10_000 },
    );
    expect(screen.queryByRole("link", { name: /Empresas/ })).toBeNull();
    await user.click(section);
    const submenu = await screen.findByRole("button", { name: "Cuentas" });
    expect(submenu).toHaveAttribute("aria-expanded", "false");
    await user.click(submenu);
    expect(submenu).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: /Empresas/ })).toHaveAttribute(
      "href",
      "#/studio?tenantId=101&object=account",
    );
    await user.click(submenu);
    await user.type(
      screen.getByRole("searchbox", { name: "Buscar en el menú" }),
      "Cuentas",
    );
    expect(screen.getByRole("link", { name: /Empresas/ })).toBeVisible();
    expect(screen.queryByText("Reservado")).toBeNull();
    expect(screen.queryByText(/No encontramos herramientas/)).toBeNull();
  });

  it("only moves an explicitly placed screen when the user applies the preset", async () => {
    sidebarPresetSections.push({
      id: "finance",
      label: "Finanzas",
      submenus: [{ id: "accounts", label: "Cuentas", screens: ["account"] }],
    });
    const services = createServices();
    vi.mocked(services.userPreferences.getSidebarNavigation).mockResolvedValue({
      ...defaultLayout,
      blocks: [
        ...defaultLayout.blocks,
        {
          kind: "custom",
          id: "custom:personal",
          label: "Personal",
          items: ["page:101:account", "page:101:task"],
          collapsed: false,
        },
      ],
    });
    vi.mocked(
      services.userPreferences.saveSidebarNavigation,
    ).mockImplementation(async (layout) => layout);
    const user = userEvent.setup();
    render(<App services={services} />);
    // Saved groups and their workspace links are loaded independently.
    await waitFor(
      () =>
        expect(
          within(sidebarGroup("Personal")).getByRole("link", {
            name: /Empresas/,
          }),
        ).toBeVisible(),
      { timeout: 10_000 },
    );
    expect(screen.queryByText("Finanzas")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Organizar menú" }));
    await user.click(
      screen.getByRole("button", { name: "Agrupar según la aplicación" }),
    );
    await waitFor(() =>
      expect(
        services.userPreferences.saveSidebarNavigation,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          blocks: expect.arrayContaining([
            expect.objectContaining({
              id: "custom:personal",
              items: ["page:101:task"],
            }),
            expect.objectContaining({
              id: "custom:preset-101-finance",
              items: ["page:101:account"],
            }),
          ]),
        }),
      ),
    );
  });

  it("groups Store plugin sections and auto-grouped multi-collection plugins into collapsible submenus", async () => {
    const user = userEvent.setup();
    const services = createServices();
    vi.mocked(
      services.userPreferences.saveSidebarNavigation,
    ).mockImplementation(async (layout) => layout);
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) => {
      if (path === "/v1/studio/101/api/objects") {
        return Promise.resolve({
          data: [
            { name: "account", label: "Empresas", count: 0, config: {} },
            { name: "activity", label: "Actividades", count: 0, config: {} },
            { name: "contact", label: "Contactos", count: 0, config: {} },
            { name: "task", label: "Tareas", count: 0, config: {} },
          ],
          pluginNavigation: {
            sections: [
              {
                id: "crm_suite",
                label: "Gestión comercial",
                submenus: [
                  {
                    id: "entities",
                    label: "Directorio",
                    screens: ["account", "contact"],
                  },
                ],
              },
            ],
            pluginGroups: [
              {
                id: "plugin-custom-work",
                label: "Suite operativa",
                screens: ["activity", "task"],
              },
            ],
          },
        }) as ReturnType<typeof get>;
      }
      return fallback(path, options);
    });

    render(<App services={services} />);

    // Explicit plugin section with submenu
    const pluginSection = await screen.findByRole(
      "button",
      {
        name: "Expandir Gestión comercial",
      },
      { timeout: 10_000 },
    );
    await user.click(pluginSection);
    const directorySubmenu = await screen.findByRole("button", {
      name: "Directorio",
    });
    expect(directorySubmenu).toHaveAttribute("aria-expanded", "false");
    await user.click(directorySubmenu);
    expect(screen.getByRole("link", { name: /Empresas/ })).toBeVisible();
    expect(screen.getByRole("link", { name: /Contactos/ })).toBeVisible();

    // Auto-grouped plugin submenu inside Operación
    const autoGroupButton = screen.getByRole("button", {
      name: "Suite operativa",
    });
    expect(autoGroupButton).toHaveAttribute("aria-expanded", "false");
    await user.click(autoGroupButton);
    expect(autoGroupButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: /Actividades/ })).toBeVisible();
    expect(
      screen
        .getAllByRole("link", { name: /Tareas/ })
        .find((link) => link.getAttribute("href")?.includes("object=task")),
    ).toBeVisible();

    // Searching by auto-group plugin name reveals its screens
    await user.click(autoGroupButton);
    await user.type(
      screen.getByRole("searchbox", { name: "Buscar en el menú" }),
      "Suite operativa",
    );
    expect(screen.getByRole("link", { name: /Actividades/ })).toBeVisible();
    expect(
      screen
        .getAllByRole("link", { name: /Tareas/ })
        .find((link) => link.getAttribute("href")?.includes("object=task")),
    ).toBeVisible();
  });

  it("keeps 50 saved named routes searchable in their authorized plugin groups", async () => {
    const services = createServices();
    const routes = Array.from({ length: 50 }, (_, index) => {
      const pluginNumber = Math.floor(index / 10) + 1;
      const screenNumber = index + 1;
      return {
        pluginId: `example.plugin${pluginNumber}`,
        id: `route_${screenNumber}`,
        path: `routes/route-${screenNumber}`,
        version: "1.0.0",
        label: `Plugin route ${screenNumber}`,
        hidden: false,
      };
    });
    const routeIds = routes.map(
      (route) =>
        `page:101:${pluginScreenKey(route.pluginId, route.id)}` as const,
    );
    vi.mocked(services.userPreferences.getSidebarNavigation).mockResolvedValue({
      ...defaultLayout,
      blocks: defaultLayout.blocks.map((block) =>
        block.kind === "builtin" && block.id === "operation"
          ? { ...block, items: [...block.items, ...routeIds] }
          : block,
      ),
    });
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) => {
      if (path !== "/v1/studio/101/api/objects") return fallback(path, options);
      return Promise.resolve({
        data: [],
        pluginNavigation: {
          sections: [],
          pluginGroups: Array.from({ length: 5 }, (_, index) => ({
            id: `plugin-example.plugin${index + 1}`,
            label: `Plugin route group ${index + 1}`,
            screens: routes
              .slice(index * 10, (index + 1) * 10)
              .map((route) => pluginScreenKey(route.pluginId, route.id)),
          })),
          routeScreens: routes,
        },
      }) as ReturnType<typeof get>;
    });

    render(<App services={services} />);
    const search = await screen.findByRole("searchbox", {
      name: "Buscar en el menú",
    });
    fireEvent.change(search, { target: { value: "Plugin route group 5" } });
    await waitFor(() => {
      expect(
        screen.getAllByRole("link", { name: /Plugin route/ }),
      ).toHaveLength(10);
    });
    expect(
      screen.getByRole("link", { name: "Plugin route 50" }),
    ).toHaveAttribute(
      "href",
      "#/studio/plugins/example.plugin5/routes/route-50?tenantId=101",
    );
    expect(services.userPreferences.getSidebarNavigation).toHaveBeenCalled();
  });

  it("does not render named routes omitted from the authorized navigation response", async () => {
    const services = createServices();
    const routes = Array.from({ length: 50 }, (_, index) => {
      const pluginNumber = Math.floor(index / 10) + 1;
      const screenNumber = index + 1;
      return {
        pluginId: `example.plugin${pluginNumber}`,
        id: `route_${screenNumber}`,
        path: `routes/route-${screenNumber}`,
        version: "1.0.0",
        label: `Plugin route ${screenNumber}`,
        hidden: false,
      };
    });
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) => {
      if (path !== "/v1/studio/101/api/objects") return fallback(path, options);
      return Promise.resolve({
        data: [],
        pluginNavigation: {
          sections: [],
          pluginGroups: [
            {
              id: "plugin-authorized",
              label: "Authorized plugin screens",
              screens: routes.map((route) =>
                pluginScreenKey(route.pluginId, route.id),
              ),
            },
          ],
          routeScreens: routes.slice(0, 22),
        },
      }) as ReturnType<typeof get>;
    });

    render(<App services={services} />);
    fireEvent.change(
      await screen.findByRole("searchbox", { name: "Buscar en el menú" }),
      { target: { value: "Authorized plugin screens" } },
    );
    expect(
      await screen.findByRole("link", { name: "Plugin route 22" }),
    ).toBeVisible();
    expect(screen.queryByRole("link", { name: "Plugin route 23" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Plugin route 50" })).toBeNull();
  });

  it("removes plugin sections, submenus, and empty saved preset blocks when plugin screens are removed", async () => {
    const user = userEvent.setup();
    const services = createServices();
    vi.mocked(services.userPreferences.getSidebarNavigation).mockResolvedValue({
      ...defaultLayout,
      blocks: [
        ...defaultLayout.blocks,
        {
          kind: "custom",
          id: "custom:preset-101-stale",
          label: "Obsoleta",
          items: [],
          collapsed: false,
        },
      ],
    });
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) => {
      if (path === "/v1/studio/101/api/objects") {
        return Promise.resolve({
          data: [
            { name: "account", label: "Empresas", count: 0, config: {} },
            { name: "task", label: "Tareas", count: 0, config: {} },
          ],
          pluginNavigation: {
            sections: [
              {
                id: "finance",
                label: "Finanzas",
                submenus: [
                  { id: "accounts", label: "Cuentas", screens: ["account"] },
                ],
              },
            ],
            pluginGroups: [],
          },
        }) as ReturnType<typeof get>;
      }
      return fallback(path, options);
    });

    render(<App services={services} />);

    const financeSection = await screen.findByRole(
      "button",
      { name: "Expandir Finanzas" },
      { timeout: 10_000 },
    );
    expect(financeSection).toBeVisible();
    expect(
      screen.queryByRole("button", {
        name: /Expandir Obsoleta|Colapsar Obsoleta/,
      }),
    ).toBeNull();

    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: {
          type: STUDIO_NAVIGATION_MESSAGE,
          tenantId: 101,
          sessionGeneration: getSessionGeneration(),
          objectsUpdatedAt: Date.now(),
          pluginNavigation: null,
          objects: [
            {
              name: "task",
              label: "Tareas",
              count: 2,
              config: {
                version: 2,
                fields: {},
                studio: { screen: { section: "operation" } },
              },
            },
          ],
        },
      }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("button", {
          name: /Expandir Finanzas|Colapsar Finanzas/,
        }),
      ).toBeNull();
    });
    expect(screen.queryByText("Cuentas")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Organizar menú" }));
    expect(screen.queryByDisplayValue("Finanzas")).toBeNull();
    expect(screen.queryByDisplayValue("Obsoleta")).toBeNull();
  });

  it("shows the remaining automatic plugin screen directly while keeping hidden screens searchable", async () => {
    const services = createServices();
    vi.mocked(services.userPreferences.getSidebarNavigation).mockResolvedValue({
      ...defaultLayout,
      hiddenItems: ["page:101:task"],
    });
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) => {
      if (path !== "/v1/studio/101/api/objects") return fallback(path, options);
      return Promise.resolve({
        data: [
          { name: "activity", label: "Actividades", count: 0, config: {} },
          { name: "task", label: "Tareas", count: 0, config: {} },
        ],
        pluginNavigation: {
          sections: [],
          pluginGroups: [
            {
              id: "plugin-custom.work",
              label: "Suite operativa",
              screens: ["activity", "task"],
            },
          ],
        },
      });
    });

    render(<App services={services} />);

    expect(
      await screen.findByRole("link", { name: /^Actividades/ }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Suite operativa" }),
    ).toBeNull();
    expect(screen.queryByRole("link", { name: /^Tareas/ })).toBeNull();

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Buscar en el menú" }),
      {
        target: { value: "Suite operativa" },
      },
    );
    expect(await screen.findByRole("link", { name: /^Tareas/ })).toBeVisible();
    expect(screen.getByText("Oculta de mi menú")).toBeVisible();
    expect(
      services.userPreferences.saveSidebarNavigation,
    ).not.toHaveBeenCalled();
  });

  it("hides disabled options while showing other workspace options", async () => {
    const services = createServices();
    const get = vi.mocked(services.apiClient.get);
    const fallback = get.getMockImplementation()!;
    get.mockImplementation((path, options) =>
      path === "/v1/workspace-options"
        ? (Promise.resolve({
            data: {
              bookingTenantIds: [],
              "my-day": false,
              pages: true,
              "companion-recordings": false,
            },
          }) as ReturnType<typeof get>)
        : fallback(path, options),
    );

    render(<App services={services} />);

    expect(await screen.findByRole("link", { name: "Páginas" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Mi día" })).toBeNull();
    expect(document.querySelector('[data-sidebar="header"] a')).toHaveAttribute(
      "href",
      "#/account",
    );
    expect(screen.queryByRole("link", { name: "Citas" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Grabaciones" })).toBeNull();
  });

  it("saves an item moved from Work to Build", async () => {
    const user = userEvent.setup();
    const services = createServices();

    render(<App services={services} />);

    await user.click(
      await screen.findByRole("button", { name: "Organizar menú" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Mover Mi día al grupo siguiente" }),
    );

    await waitFor(() =>
      expect(
        services.userPreferences.saveSidebarNavigation,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          blocks: expect.arrayContaining([
            expect.objectContaining({
              kind: "builtin",
              id: "productivity",
              items: expect.arrayContaining(["my-day"]),
            }),
          ]),
        }),
      ),
    );
  });

  it("collapses a section and saves its state in the navigation layout", async () => {
    const user = userEvent.setup();
    const services = createServices();

    render(<App services={services} />);

    await user.click(
      await screen.findByRole("button", { name: "Contraer Trabajo" }),
    );

    expect(
      within(sidebarGroup("Trabajo")).queryByRole("link", { name: "Inicio" }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        services.userPreferences.saveSidebarNavigation,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          blocks: expect.arrayContaining([
            expect.objectContaining({
              kind: "builtin",
              id: "operation",
              collapsed: true,
            }),
          ]),
        }),
      ),
    );
  });

  it.each(["collapse a section", "move an item"] as const)(
    "preserves entries from another workspace in their saved group when users %s",
    async (action) => {
      const user = userEvent.setup();
      const services = createServices();
      const otherWorkspacePage = "page:102:customer_notes";
      const currentWorkspacePage = "page:101:account";
      vi.mocked(
        services.userPreferences.getSidebarNavigation,
      ).mockResolvedValue({
        ...defaultLayout,
        blocks: [
          ...defaultLayout.blocks,
          {
            kind: "custom",
            id: "custom:shortcuts",
            label: "Mis atajos",
            items: [otherWorkspacePage, currentWorkspacePage],
            collapsed: false,
          },
        ],
      });
      const save = vi.mocked(services.userPreferences.saveSidebarNavigation);
      save.mockImplementation(async (layout) => layout);
      render(<App services={services} />);
      await waitFor(
        () =>
          expect(
            within(sidebarGroup("Mis atajos")).getByRole("link", {
              name: /^Empresas/,
            }),
          ).toBeVisible(),
        { timeout: 10_000 },
      );

      if (action === "collapse a section") {
        await user.click(
          screen.getByRole("button", { name: "Contraer Trabajo" }),
        );
      } else {
        await user.click(
          screen.getByRole("button", { name: "Organizar menú" }),
        );
        await user.click(
          screen.getByRole("button", {
            name: "Mover Mi día al grupo siguiente",
          }),
        );
      }

      expect(save).toHaveBeenCalledOnce();
      const savedBlocks = save.mock.calls[0]?.[0].blocks;
      expect(
        savedBlocks?.find((block) => block.id === "custom:shortcuts")?.items,
      ).toEqual([otherWorkspacePage, currentWorkspacePage]);
    },
  );

  it("toggles a section when clicking its title", async () => {
    const user = userEvent.setup();
    const services = createServices();
    vi.mocked(
      services.userPreferences.saveSidebarNavigation,
    ).mockImplementation(async (layout) => layout);

    render(<App services={services} />);

    await user.click(await screen.findByText("Trabajo", { exact: true }));

    expect(
      await screen.findByRole("button", { name: "Expandir Trabajo" }),
    ).toBeVisible();
  });

  it("restores a saved collapsed state for custom and built-in sections", async () => {
    const services = createServices();
    const savedLayout: SidebarNavigationLayout = {
      ...defaultLayout,
      blocks: [
        {
          kind: "builtin",
          id: "operation",
          items: ["dashboard", "studio"],
          collapsed: true,
        },
        {
          kind: "custom",
          id: "custom:reports",
          label: "Reportes",
          items: [],
          collapsed: true,
        },
        ...defaultLayout.blocks.filter(
          (block) => block.kind === "builtin" && block.id !== "operation",
        ),
      ],
    };
    vi.mocked(services.userPreferences.getSidebarNavigation).mockResolvedValue(
      savedLayout,
    );

    render(<App services={services} />);

    expect(
      await screen.findByRole("button", { name: "Expandir Trabajo" }),
    ).toBeVisible();
    expect(
      within(sidebarGroup("Trabajo")).queryByRole("link", { name: "Inicio" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Expandir Reportes" }),
    ).toBeVisible();
  });

  it("recovers Studio links by retrying the initial workspace list", async () => {
    const services = createServices();
    const get = vi.mocked(services.apiClient.get);
    const read = get.getMockImplementation()!;
    const workspacePath = "/v1/tenant-workspaces";
    let workspaceReads = 0;
    get.mockImplementation(async (...args) => {
      if (args[0] === workspacePath && ++workspaceReads === 1) {
        throw new ApiClientError(503, "UNAVAILABLE", "Temporarily offline");
      }
      return read(...args);
    });
    render(<App services={services} />);

    const retry = await screen.findByRole("button", { name: "Reintentar" });
    expect(
      screen.getByText(/No pudimos cargar los espacios de trabajo/),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Mi día" })).toBeVisible();
    expect(get).not.toHaveBeenCalledWith(
      "/v1/studio/101/api/objects",
      expect.anything(),
    );
    fireEvent.click(retry);

    const contacts = await screen.findByRole(
      "link",
      { name: /^Contactos/ },
      { timeout: 10_000 },
    );
    expect(contacts).toBeVisible();
    expect(contacts).toHaveAttribute(
      "href",
      "#/studio?tenantId=101&object=contact",
    );
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
    expect(workspaceReads).toBe(2);
  });

  it("retries an initial Studio collections read and restores workspace links", async () => {
    window.location.hash = "#/my-day";
    const services = createServices();
    let reads = 0;
    vi.mocked(services.apiClient.get).mockImplementation(
      async (path: string) => {
        if (path === "/v1/tenant-workspaces")
          return {
            data: [
              {
                id: "tenant:101",
                tenantId: 101,
                label: "Norte",
                kind: "tenant",
                apiBasePath: "/v1/studio/101",
              },
            ],
          } as never;
        if (path === "/v1/studio/101/api/objects") {
          reads += 1;
          if (reads === 1)
            throw new ApiClientError(503, "UNAVAILABLE", "Temporarily offline");
          return {
            data: [{ name: "retry-collection", label: "Retry collection" }],
          } as never;
        }
        return { data: [] } as never;
      },
    );
    render(<App services={services} />);

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Reintentar" },
        { timeout: 5000 },
      ),
    );

    expect(
      await screen.findByRole("link", { name: "Retry collection" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
    expect(reads).toBe(2);
  });

  it("restores the last confirmed menu when saving fails", async () => {
    const user = userEvent.setup();
    const services = createServices();
    vi.mocked(services.userPreferences.saveSidebarNavigation).mockRejectedValue(
      new ApiClientError(
        503,
        "PREFERENCES_UNAVAILABLE",
        "No fue posible guardar.",
      ),
    );

    render(<App services={services} />);

    await user.click(
      await screen.findByRole("button", { name: "Organizar menú" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Mover Mi día al grupo siguiente" }),
    );

    await waitFor(() =>
      expect(
        screen
          .getAllByRole("alert")
          .some((alert) =>
            alert.textContent?.includes(
              "No pudimos guardar el orden del menú. Inténtalo de nuevo.",
            ),
          ),
      ).toBe(true),
    );
    expect(
      within(sidebarGroup("Construir")).queryByRole("link", {
        name: "Mi día",
      }),
    ).not.toBeInTheDocument();
    expect(
      within(sidebarGroup("Trabajo")).getByRole("link", {
        name: "Mi día",
      }),
    ).toBeVisible();
  });

  it("keeps the fallback menu navigable without saving it after a preferences read fails", async () => {
    const services = createServices();
    const savedLayout: SidebarNavigationLayout = {
      ...defaultLayout,
      blocks: [
        {
          kind: "custom",
          id: "custom:shortcuts",
          label: "Atajos guardados",
          items: [],
          collapsed: false,
        },
        ...defaultLayout.blocks,
      ],
    };
    vi.mocked(services.userPreferences.getSidebarNavigation)
      .mockRejectedValueOnce(
        new ApiClientError(503, "UNAVAILABLE", "Unavailable"),
      )
      .mockResolvedValueOnce(savedLayout);
    render(<App services={services} />);

    const collapse = await screen.findByRole("button", {
      name: "Contraer Trabajo",
    });
    const organize = screen.getByRole("button", { name: "Organizar menú" });
    expect(organize).toBeDisabled();
    fireEvent.click(collapse);
    fireEvent.click(screen.getByRole("button", { name: "Expandir Trabajo" }));
    expect(
      within(sidebarGroup("Trabajo")).getByRole("link", { name: "Mi día" }),
    ).toBeVisible();
    expect(
      services.userPreferences.saveSidebarNavigation,
    ).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    const savedSection = await screen.findByRole("button", {
      name: "Contraer Atajos guardados",
    });
    expect(savedSection).toBeVisible();
    expect(organize).toBeEnabled();
    expect(
      services.userPreferences.saveSidebarNavigation,
    ).not.toHaveBeenCalled();
    fireEvent.click(savedSection);
    await waitFor(() =>
      expect(
        services.userPreferences.saveSidebarNavigation,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          blocks: expect.arrayContaining([
            expect.objectContaining({
              id: "custom:shortcuts",
              collapsed: true,
            }),
          ]),
        }),
      ),
    );
  });

  it("disables organization while the menu search is filtering", async () => {
    const user = userEvent.setup();

    render(<App services={createServices()} />);

    const organizeButton = await screen.findByRole("button", {
      name: "Organizar menú",
    });
    await user.type(
      screen.getByRole("searchbox", { name: "Buscar en el menú" }),
      "integraciones",
    );

    expect(organizeButton).toBeDisabled();
  });

  it("reorders individual pages and restores their saved section", async () => {
    window.location.hash = "#/my-day";
    const user = userEvent.setup();
    const services = createServices();
    let saved: SidebarNavigationLayout = defaultLayout;
    vi.mocked(services.userPreferences.getSidebarNavigation).mockImplementation(
      async () => saved,
    );
    vi.mocked(
      services.userPreferences.saveSidebarNavigation,
    ).mockImplementation(async (layout) => {
      saved = layout;
      return layout;
    });
    const mounted = render(<App services={services} />);
    await screen.findByRole("link", { name: /^Empresas/ }, { timeout: 10_000 });
    await user.click(screen.getByRole("button", { name: "Organizar menú" }));
    expect(
      screen.getByRole("button", { name: "Reordenar Empresas" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Reordenar Páginas" }),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Mover Empresas al grupo siguiente" }),
    );
    await waitFor(() => {
      const productivity = saved.blocks.find(
        (block) => block.kind === "builtin" && block.id === "productivity",
      );
      const operation = saved.blocks.find(
        (block) => block.kind === "builtin" && block.id === "operation",
      );
      expect(productivity?.items).toContain("page:101:account");
      expect(operation?.items).not.toContain("page:101:account");
    });
    await user.click(screen.getByRole("button", { name: "Listo" }));
    expect(
      within(sidebarGroup("Construir")).getByRole("link", {
        name: /^Empresas/,
      }),
    ).toBeVisible();
    mounted.unmount();
    render(<App services={services} />);
    await waitFor(
      () =>
        expect(
          within(sidebarGroup("Construir")).getByRole("link", {
            name: /^Empresas/,
          }),
        ).toBeVisible(),
      { timeout: 5000 },
    );
  });

  it("shows dynamic pages as direct menu links without synthetic agencies or Studio group", async () => {
    render(<App services={createServices()} />);
    const companies = await screen.findByRole(
      "link",
      { name: /^Empresas/ },
      { timeout: 10_000 },
    );
    expect(companies).toHaveAttribute(
      "href",
      "#/studio?tenantId=101&object=account",
    );
    expect(companies.closest("li")?.parentElement).toHaveAttribute(
      "data-slot",
      "sidebar-menu",
    );
    expect(
      screen.queryByRole("button", { name: "CRM" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Agencias" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Administrar" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Eliminar pantalla Empresas" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Contactos/ })).toBeVisible();
  });

  it("shows page administration under Construir with the current domain", async () => {
    render(<App services={createServices()} />);
    await screen.findByRole("link", { name: /^Empresas/ }, { timeout: 10_000 });
    // The scoped destinations gain the current object once the Studio object
    // catalog resolves; the link renders first without it.
    await waitFor(() =>
      expect(
        within(sidebarGroup("Construir")).getByRole("link", {
          name: "Pantallas",
        }),
      ).toHaveAttribute(
        "href",
        "#/studio?tenantId=101&object=account&view=admin",
      ),
    );
  });

  it("exposes scoped building destinations and keeps users beside roles", async () => {
    render(<App services={createServices()} />);
    // The scoped destinations gain the current object once the Studio object
    // catalog resolves; the link renders first without it.
    const operations = await screen.findByRole("link", {
      name: "Automatizaciones",
    });
    await waitFor(() =>
      expect(operations).toHaveAttribute(
        "href",
        "#/studio?tenantId=101&object=account&view=automations",
      ),
    );
    expect(screen.getByRole("link", { name: "Empleados IA" })).toHaveAttribute(
      "href",
      "#/my-integrations?tab=virtual-employees",
    );
    expect(
      within(sidebarGroup("Administración")).getByRole("link", {
        name: "Usuarios",
      }),
    ).toBeVisible();
    expect(
      within(sidebarGroup("Administración")).getByRole("link", {
        name: "Roles y permisos",
      }),
    ).toBeVisible();
    expect(
      within(sidebarGroup("Construir")).getByRole("link", {
        name: "Pantallas",
      }),
    ).toBeVisible();
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Buscar en el menú" }),
      { target: { value: "automatizaciones" } },
    );
    expect(
      screen.getByRole("link", { name: "Automatizaciones" }),
    ).toBeVisible();
  });

  it("does not reveal denied domain tools through search", async () => {
    const services = createServices();
    vi.mocked(services.authProvider.canAccess!).mockImplementation(
      async ({ resource }) => resource === "my-day",
    );
    render(<App services={services} />);
    await screen.findByRole("link", { name: "Mi día" });
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Buscar en el menú" }),
      { target: { value: "flujos" } },
    );
    expect(
      screen.queryByRole("link", { name: "Flujos de trabajo" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Empleados IA" }),
    ).not.toBeInTheDocument();
  });

  it("finds personally hidden screens without changing saved visibility", async () => {
    const services = createServices();
    vi.mocked(services.userPreferences.getSidebarNavigation).mockResolvedValue({
      ...defaultLayout,
      hiddenItems: ["page:101:account"],
    });
    render(<App services={services} />);
    // Wait for the asynchronous permission and domain catalog queries before exercising search.
    await screen.findByRole(
      "link",
      { name: /^Contactos/ },
      { timeout: 10_000 },
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("link", { name: /^Empresas/ }),
      ).not.toBeInTheDocument(),
    );
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Buscar en el menú" }),
      { target: { value: "empresas" } },
    );
    expect(
      await screen.findByRole(
        "link",
        { name: /^Empresas/ },
        { timeout: 10_000 },
      ),
    ).toHaveAttribute("href", "#/studio?tenantId=101&object=account");
    expect(screen.getByText("Oculta de mi menú")).toBeVisible();
    expect(
      services.userPreferences.saveSidebarNavigation,
    ).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Mostrar Empresas" }),
    ).toBeVisible();
  });

  it("finds a Studio object when searching the menu", async () => {
    const user = userEvent.setup();
    render(<App services={createServices()} />);

    await screen.findByRole("link", { name: /^Empresas/ }, { timeout: 10_000 });
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Buscar en el menú" }),
      {
        target: { value: "empresas" },
      },
    );

    expect(
      screen.queryByRole("button", { name: "CRM" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole(
        "link",
        { name: /^Empresas/ },
        { timeout: 10_000 },
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Integraciones" }),
    ).not.toBeInTheDocument();
  });

  it("toggles item visibility in organization mode and persists hidden items", async () => {
    const user = userEvent.setup();
    const services = createServices();
    let saved: SidebarNavigationLayout = defaultLayout;
    vi.mocked(services.userPreferences.getSidebarNavigation).mockImplementation(
      async () => saved,
    );
    vi.mocked(
      services.userPreferences.saveSidebarNavigation,
    ).mockImplementation(async (layout) => {
      saved = layout;
      return layout;
    });

    const mounted = render(<App services={services} />);
    await screen.findByRole("link", { name: /^Empresas/ }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Organizar menú" }));

    // The organizer loads its drag controls before it mounts the switches.
    const hideSwitch = await screen.findByRole("switch", {
      name: "Ocultar Empresas",
    });
    expect(hideSwitch).toBeChecked();

    await user.click(hideSwitch);
    await waitFor(() => {
      expect(saved.hiddenItems).toContain("page:101:account");
    });

    expect(
      screen.getByRole("switch", { name: "Mostrar Empresas" }),
    ).not.toBeChecked();

    await user.click(screen.getByRole("button", { name: "Listo" }));
    expect(
      screen.queryByRole("link", { name: /^Empresas/ }),
    ).not.toBeInTheDocument();

    // Reopen organization mode and reset
    await user.click(screen.getByRole("button", { name: "Organizar menú" }));
    expect(
      screen.getByRole("switch", { name: "Mostrar Empresas" }),
    ).not.toBeChecked();

    await user.click(
      screen.getByRole("button", { name: "Restablecer orden del menú" }),
    );
    await waitFor(() => {
      expect(saved.hiddenItems ?? []).not.toContain("page:101:account");
    });

    await user.click(screen.getByRole("button", { name: "Listo" }));
    expect(screen.getByRole("link", { name: /^Empresas/ })).toBeVisible();

    mounted.unmount();
  });

  it("keeps workspace tools available to a platform administrator on a commercial tenant host", async () => {
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      value: {
        ...originalLocation,
        hostname: "example-organization.savia.hefesoft.com",
        origin: "https://example-organization.savia.hefesoft.com",
        pathname: "/",
        search: "",
        hash: "#/",
      },
      writable: true,
      configurable: true,
    });

    try {
      const services = createServices();
      vi.mocked(services.authProvider.getPermissions!).mockResolvedValue({
        canManageIdentity: true,
        memberships: [],
      });
      const get = vi.mocked(services.apiClient.get);
      const fallback = get.getMockImplementation()!;
      get.mockImplementation((path, options) => {
        if (path === "/v1/tenants/current")
          return Promise.resolve({
            data: { id: 101, name: "Example Organization", kind: "commercial" },
          }) as ReturnType<typeof get>;
        return fallback(path, options);
      });
      const mounted = render(<App services={services} />);

      await waitFor(() => {
        expect(screen.getAllByText("Example Organization")[0]).toBeVisible();
      });
      expect(screen.getByText("E")).toBeVisible();
      expect(screen.getByText("Espacio de trabajo · Savia")).toBeVisible();
      expect(await screen.findByRole("link", { name: "Citas" })).toBeVisible();
      mounted.unmount();
    } finally {
      Object.defineProperty(window, "location", {
        value: originalLocation,
        writable: true,
        configurable: true,
      });
    }
  });
});

it("finishes loading menu preferences across a services wrapper rerender", async () => {
  const services = createServices();
  let finish!: (value: SidebarNavigationLayout) => void;
  vi.mocked(services.userPreferences.getSidebarNavigation).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<App services={services} />);
  await waitFor(() =>
    expect(services.userPreferences.getSidebarNavigation).toHaveBeenCalledTimes(
      1,
    ),
  );
  view.rerender(<App services={{ ...services }} />);
  finish({
    ...defaultLayout,
    blocks: [
      {
        kind: "custom",
        id: "custom:retained",
        label: "Retained menu",
        items: [],
        collapsed: true,
      },
      ...defaultLayout.blocks,
    ],
  });
  expect(
    await screen.findByRole("button", { name: "Expandir Retained menu" }),
  ).toBeVisible();
  expect(services.userPreferences.getSidebarNavigation).toHaveBeenCalledTimes(
    1,
  );
});
