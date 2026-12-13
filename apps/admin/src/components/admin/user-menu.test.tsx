import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

let refreshAccount: (() => Promise<unknown>) | undefined;
vi.mock("@/realtime/use-realtime-refresh", () => ({
  useRealtimeRefresh: (options: { refresh: () => Promise<unknown> }) => {
    refreshAccount = options.refresh;
  },
}));
const refetch = vi.fn();
const setTheme = vi.fn();
const setColorTheme = vi.fn();
let mockBranding: object | null = null;
vi.mock("@/components/admin/use-theme", () => ({
  useTheme: () => ({
    theme: "light",
    colorTheme: "emerald",
    setTheme,
    setColorTheme,
  }),
}));
vi.mock("@/features/tenant-branding/tenant-branding-provider", () => ({
  useTenantBranding: () => ({ branding: mockBranding }),
}));
let mockPermissions: {
  canManageIdentity: boolean;
  memberships: Array<{ role: string }>;
} = {
  canManageIdentity: false,
  memberships: [],
};

vi.mock("ra-core", () => ({
  Translate: ({ children }: { children: React.ReactNode }) => children,
  UserMenuContext: {
    Provider: ({ children }: { children: React.ReactNode }) => children,
  },
  useAuthProvider: () => ({}),
  usePermissions: () => ({ permissions: mockPermissions }),
  useGetIdentity: () => ({
    data: { avatar: "https://api.savia.test/v1/account/avatar?v=version" },
    refetch,
  }),
  useLogout: () => vi.fn(),
  useTranslate: () => (key: string, options?: any) => options?._ ?? key,
  useLocales: () => [],
  useLocaleState: () => ["es", vi.fn()],
}));

vi.mock("@/components/ui/sidebar", () => ({
  SidebarMenuButton: ({
    children,
    ...props
  }: React.ComponentProps<"button">) => <button {...props}>{children}</button>,
  useSidebar: () => ({ isMobile: false }),
}));

const mockPromptInstall = vi.fn();
let mockIsInstallable = false;
let mockIsInstalled = false;

vi.mock("@/pwa/use-pwa-install", () => ({
  usePwaInstall: () => ({
    isInstallable: mockIsInstallable,
    isInstalled: mockIsInstalled,
    hasNativePrompt: true,
    platform: "chromium",
    isIOS: false,
    promptInstall: mockPromptInstall,
  }),
}));
vi.mock("@/pwa/pwa-install-button", () => ({
  PwaInstallButton: ({ onAction }: { onAction?: () => void }) => {
    if (mockIsInstalled) return null;
    return (
      <button
        type="button"
        onClick={() => {
          onAction?.();
          mockPromptInstall();
        }}
      >
        Instalar aplicación
      </button>
    );
  },
}));

import { UserMenu } from "./user-menu";

function renderMenu(client = new QueryClient()) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <UserMenu />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("UserMenu", () => {
  it("refreshes account permissions without invalidating session checks or unrelated reads", async () => {
    const client = new QueryClient();
    client.setQueryData(["auth", "checkAuth"], true);
    client.setQueryData(["auth", "getPermissions", {}], {
      canManageIdentity: true,
    });
    client.setQueryData(["users", "getList", {}], {
      data: [{ id: "user-1" }],
      total: 1,
    });
    renderMenu(client);
    await refreshAccount?.();
    expect(client.getQueryState(["auth", "checkAuth"])?.isInvalidated).toBe(
      false,
    );
    expect(
      client.getQueryState(["auth", "getPermissions", {}])?.isInvalidated,
    ).toBe(true);
    expect(client.getQueryState(["users", "getList", {}])?.isInvalidated).toBe(
      false,
    );
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  beforeEach(() => {
    mockBranding = null;
    mockPermissions = { canManageIdentity: false, memberships: [] };
    mockIsInstallable = false;
    mockIsInstalled = false;
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  it("refreshes the identity when an account avatar changes", () => {
    renderMenu();

    fireEvent(window, new Event("savia:identity-changed"));

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("shows pending feedback and cancels an opening menu with Escape", async () => {
    const { getByRole, queryByRole } = renderMenu();
    const trigger = getByRole("button", { name: /Abrir menú de cuenta/i });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(trigger).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    await act(async () => {
      await import("./account-menu");
    });
    expect(trigger).toHaveAttribute("aria-busy", "false");
    expect(queryByRole("menu")).not.toBeInTheDocument();
  });

  it.each(["ArrowDown", "Enter", " "])(
    "opens on the first %j and restores focus after Escape",
    async (key) => {
      const { getByRole, findByRole, queryByRole } = renderMenu();
      const button = () =>
        getByRole("button", { name: /Abrir menú de cuenta/i });
      fireEvent.keyDown(button(), { key });
      const menu = await findByRole("menu");
      fireEvent.keyDown(menu, { key: "Escape" });
      await waitFor(() => expect(queryByRole("menu")).not.toBeInTheDocument());
      await waitFor(() => expect(button()).toHaveFocus());
      fireEvent.pointerDown(button(), { button: 0 });
      expect(await findByRole("menu")).toBeVisible();
    },
  );

  it("returns a platform administrator to the tenant list in the current environment", async () => {
    const originalUrl = window.location.href;
    jsdom.reconfigure({ url: "https://comunidad.savia-preview.hefesoft.com/" });
    mockPermissions = { canManageIdentity: true, memberships: [] };
    try {
      const { getByRole, findByRole } = renderMenu();
      fireEvent.pointerDown(
        getByRole("button", { name: /Abrir menú de cuenta/i }),
      );

      expect(
        await findByRole("menuitem", { name: "Consola Plataforma" }),
      ).toHaveAttribute("href", "https://savia-preview.hefesoft.com/#/tenants");
    } finally {
      cleanup();
      jsdom.reconfigure({ url: originalUrl });
    }
  });

  it("shows install option when installable and triggers promptInstall on click", async () => {
    mockIsInstallable = true;
    mockIsInstalled = false;

    const { getByRole, findByText } = renderMenu();

    // Open dropdown
    const menuButton = getByRole("button", { name: /Abrir menú de cuenta/i });
    fireEvent.pointerDown(menuButton);
    fireEvent.click(menuButton);

    const installOption = await findByText("Instalar aplicación");
    expect(installOption).toBeInTheDocument();

    fireEvent.click(installOption);
    expect(mockPromptInstall).toHaveBeenCalledTimes(1);
  });

  it.each([
    { canManageIdentity: true, memberships: [] },
    { canManageIdentity: false, memberships: [{ role: "tenant_admin" }] },
    { canManageIdentity: false, memberships: [{ role: "agency_admin" }] },
  ])(
    "keeps tenant branding out of the personal menu for administrators: %j",
    async (permissions) => {
      mockPermissions = permissions;
      const { getByRole, queryByRole, findByRole } = renderMenu();
      const trigger = getByRole("button", { name: /Abrir menú de cuenta/i });
      fireEvent.pointerDown(trigger);
      fireEvent.click(trigger);
      await findByRole("menu");
      expect(
        queryByRole("menuitem", { name: "Identidad del tenant" }),
      ).not.toBeInTheDocument();
    },
  );
  it("links personal connections to the connections tab", async () => {
    const { getByRole, findByRole } = renderMenu();
    const trigger = getByRole("button", { name: /Abrir menú de cuenta/i });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    expect(
      await findByRole("menuitem", { name: "Mis conexiones" }),
    ).toHaveAttribute("href", "/my-integrations?tab=connections");
  });

  it("changes personal appearance through the account submenu", async () => {
    const { getByRole, findByRole } = renderMenu();
    const trigger = getByRole("button", { name: /Abrir menú de cuenta/i });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    fireEvent.click(
      await findByRole("menuitem", { name: "savia.appearance.title" }),
    );
    fireEvent.click(
      await findByRole("menuitemradio", { name: "savia.appearance.darkMode" }),
    );
    expect(setTheme).toHaveBeenCalledWith("dark");
  });

  it("changes the personal palette through the account submenu", async () => {
    const { getByRole, findByRole } = renderMenu();
    const trigger = getByRole("button", { name: /Abrir menú de cuenta/i });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    fireEvent.click(
      await findByRole("menuitem", { name: "savia.appearance.title" }),
    );
    fireEvent.click(await findByRole("menuitemradio", { name: "Blue" }));
    expect(setColorTheme).toHaveBeenCalledWith("blue");
  });

  it("allows personal palette choices with tenant branding", async () => {
    mockBranding = { name: "Tenant" };
    const { getByRole, findByRole } = renderMenu();
    const trigger = getByRole("button", { name: /Abrir menú de cuenta/i });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    fireEvent.click(
      await findByRole("menuitem", { name: "savia.appearance.title" }),
    );
    expect(
      await findByRole("menuitemradio", { name: "savia.appearance.darkMode" }),
    ).toBeVisible();
    fireEvent.click(await findByRole("menuitemradio", { name: "Blue" }));
    expect(setColorTheme).toHaveBeenCalledWith("blue");
  });
});
/// <reference types="vitest/jsdom" />
