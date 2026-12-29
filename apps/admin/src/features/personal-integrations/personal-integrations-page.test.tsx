import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { render as localeRender } from "../studio-engine/test/locale-test-render";
import {
  QueryClient,
  QueryClientProvider,
  type QueryKey,
} from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppServices } from "@/app-services";
import { ApiClientError } from "@/api/api-client";
import { getSessionGeneration, rotateSessionScope } from "@/auth/session-scope";
import { readKey } from "@/queries/query-keys";
import { beginLogout, resumeSessionReads } from "@/auth/logout-progress";
import type {
  PersonalIntegrationConnection,
  PersonalIntegrationProvider,
} from "@/api/personal-integrations-client";
import { createAdminQueryClient } from "@/queries/query-policy";
import {
  PersonalIntegrationsPage,
  type PersonalNangoConnectFactory,
} from "./personal-integrations-page";

const realtime = vi.hoisted(() => ({
  refreshes: {} as Record<string, () => unknown>,
}));

vi.mock("@/realtime/use-realtime-query", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/realtime/use-realtime-query")>();
  const { useQueryClient } = await import("@tanstack/react-query");
  return {
    ...actual,
    useRealtimeQuery: ({
      topics,
      queryKeys,
    }: {
      topics: string[];
      queryKeys: readonly QueryKey[];
    }) => {
      const client = useQueryClient();
      const refresh = () =>
        Promise.all(
          queryKeys.map((queryKey) =>
            client.invalidateQueries({ queryKey, exact: true }),
          ),
        );
      realtime.refreshes[topics.join(",")] = refresh;
      return { changed: false, reload: refresh, status: "connected" };
    },
  };
});

function render(
  ui: ReactElement,
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  }),
) {
  return localeRender(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  realtime.refreshes = {};
});

const providers: PersonalIntegrationProvider[] = [
  {
    id: "google_drive",
    displayName: "Google Drive",
    availability: "enabled",
    capabilities: ["files:read"],
  },
  {
    id: "gmail",
    displayName: "Gmail",
    availability: "enabled",
    capabilities: ["messages:read", "messages:send"],
  },
  {
    id: "google_calendar",
    displayName: "Google Calendar",
    availability: "enabled",
    capabilities: ["events:read", "events:create"],
  },
  {
    id: "outlook",
    displayName: "Outlook",
    availability: "enabled",
    capabilities: [
      "messages:read",
      "messages:send",
      "events:read",
      "events:create",
    ],
  },
  {
    id: "onedrive_personal",
    displayName: "OneDrive Personal",
    availability: "enabled",
    capabilities: ["files:read"],
  },
  {
    id: "onedrive_business",
    displayName: "OneDrive for Business",
    availability: "enabled",
    capabilities: ["files:read"],
  },
  {
    id: "jira",
    displayName: "Jira Cloud",
    availability: "enabled",
    capabilities: ["issues:read"],
  },
  {
    id: "linear",
    displayName: "Linear",
    availability: "enabled",
    capabilities: ["issues:read"],
  },
  {
    id: "github",
    displayName: "GitHub",
    availability: "enabled",
    capabilities: ["issues:read"],
  },
  {
    id: "slack",
    displayName: "Slack",
    availability: "enabled",
    capabilities: ["messages:send"],
  },
  {
    id: "microsoft_teams",
    displayName: "Microsoft Teams",
    availability: "enabled",
    capabilities: ["messages:send"],
  },
];

const connectedDrive: PersonalIntegrationConnection = {
  id: "connection-1",
  provider: "google_drive",
  status: "connected",
  externalAccountLabel: "member@example.com",
  scopes: [],
  lastValidatedAt: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

function createServices() {
  return {
    personalIntegrations: {
      listProviders: vi.fn().mockResolvedValue(providers),
      listConnections: vi.fn().mockResolvedValue([]),
      createConnectSession: vi.fn().mockResolvedValue({
        token: "opaque-connect-session",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        connectUrl: "https://connect.nango.example.test",
        apiUrl: "https://nango.example.test",
      }),
      previewIssue: vi.fn(),
      complete: vi.fn().mockResolvedValue({
        id: "connection-1",
        provider: "google_drive",
        status: "connected",
        externalAccountLabel: "member@example.com",
        scopes: [],
        lastValidatedAt: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
      disconnect: vi.fn().mockResolvedValue(undefined),
    },
    dataProvider: {
      getList: vi.fn().mockResolvedValue({
        data: [{ id: 101, name: "Acme Brokers" }],
      }),
    },
    authProvider: {
      canAccess: vi.fn().mockResolvedValue(true),
    },
    crm: {
      listProviders: vi.fn().mockResolvedValue([
        {
          id: "hubspot",
          displayName: "HubSpot",
          availability: "enabled",
          capabilities: ["contacts:read", "contacts:write"],
        },
      ]),
      listConnections: vi.fn().mockResolvedValue([]),
      complete: vi.fn(),
      disconnect: vi.fn(),
    },
    virtualEmployees: {
      list: vi.fn().mockResolvedValue([
        {
          id: "emp-1",
          name: "Sofía",
          handle: "ventas",
          position: "Especialista en Ventas",
          avatar: "briefcase",
          status: "active",
          systemPrompt: "Eres Sofía de ventas.",
          allowedCollections: ["customers", "quotes"],
          filesCount: 2,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      ]),
      get: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      uploadFile: vi.fn(),
      deleteFile: vi.fn(),
    },
    assistantConfiguration: {
      models: vi.fn().mockResolvedValue([]),
      summary: vi.fn().mockResolvedValue(null),
    },
  } as unknown as Pick<
    AppServices,
    | "personalIntegrations"
    | "dataProvider"
    | "authProvider"
    | "crm"
    | "virtualEmployees"
    | "assistantConfiguration"
  >;
}

describe("PersonalIntegrationsPage", () => {
  it("shows a single empty state without headings for unavailable groups", async () => {
    const services = createServices();
    vi.mocked(services.personalIntegrations.listProviders).mockResolvedValue(
      [],
    );
    render(
      <MemoryRouter initialEntries={["/integrations?tab=connections"]}>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    expect(
      await screen.findByText("No hay cuentas disponibles para conectar."),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: /^(Google|Microsoft|Zoom)$/ }),
    ).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Analítica y BI" }),
    ).toBeVisible();
  });

  it("distinguishes a new account from an unavailable service", async () => {
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={createServices()} />
      </MemoryRouter>,
    );
    expect(
      await screen.findByText(/Aún no hay cuentas conectadas/),
    ).toBeVisible();
    expect(
      screen.getAllByRole("button", { name: "Conectar" })[0],
    ).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps saved accounts and their status when the catalog omits or disables their services", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    vi.mocked(client.listProviders).mockResolvedValue([
      { ...providers[1]!, availability: "unavailable" },
      providers[2]!,
    ]);
    vi.mocked(client.listConnections).mockResolvedValue([
      connectedDrive,
      {
        ...connectedDrive,
        id: "mail",
        provider: "gmail",
        externalAccountLabel: "mail@example.test",
      },
    ]);
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/member@example.com/)).toBeVisible();
    expect(screen.getByText(/mail@example.test/)).toBeVisible();
    expect(screen.getAllByText("Conectada")).toHaveLength(2);
    expect(
      screen.getAllByRole("button", { name: "No disponible" }),
    ).toHaveLength(2);
    for (const button of screen.getAllByRole("button", {
      name: "No disponible",
    }))
      expect(button).toBeDisabled();
    expect(screen.getByRole("button", { name: "Conectar" })).toBeEnabled();
    expect(screen.queryByText(/Aún no hay cuentas conectadas/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("filters to connected services, refreshes both lists and restores all rows when the last account disappears", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    vi.mocked(client.listConnections).mockResolvedValueOnce([
      connectedDrive,
      {
        ...connectedDrive,
        id: "mail",
        provider: "gmail",
        status: "reconnect_required",
      },
    ]);
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    const filter = await screen.findByRole("button", {
      name: "Conectadas (1)",
    });
    await user.click(filter);
    expect(filter).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Google Drive")).toBeVisible();
    expect(screen.queryByText("Gmail")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Microsoft" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Todas" }));
    expect(screen.getByText("Gmail")).toBeVisible();
    await user.click(filter);
    await user.click(
      screen.getByRole("button", { name: "Actualizar conexiones" }),
    );
    expect(
      await screen.findByText(/Aún no hay cuentas conectadas/),
    ).toBeVisible();
    expect(screen.getByText("Gmail")).toBeVisible();
    expect(screen.queryByText(/member@example.com/)).toBeNull();
    expect(client.listConnections).toHaveBeenCalledTimes(2);
    expect(client.listProviders).toHaveBeenCalledTimes(2);
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it("does not read personal accounts until the connections tab opens", async () => {
    const services = createServices();
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/my-integrations?tab=crm"]}>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "CRM" });
    expect(services.personalIntegrations.listProviders).not.toHaveBeenCalled();
    expect(
      services.personalIntegrations.listConnections,
    ).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "Cuentas y Conexiones" }));
    expect(await screen.findByText("Google Drive")).toBeVisible();
    expect(services.personalIntegrations.listConnections).toHaveBeenCalledTimes(
      1,
    );
  });

  it("requires confirmation for the displayed account and closes it when the account changes", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    vi.mocked(client.listConnections)
      .mockResolvedValueOnce([connectedDrive])
      .mockResolvedValue([
        {
          ...connectedDrive,
          id: "new-account",
          externalAccountLabel: "other@example.test",
        },
      ]);
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    const button = await screen.findByRole("button", { name: "Desconectar" });
    await user.click(button);
    const modal = await screen.findByRole("dialog", {
      name: "¿Desconectar Google Drive?",
    });
    expect(modal).toHaveTextContent("member@example.com");
    expect(client.disconnect).not.toHaveBeenCalled();
    await user.click(within(modal).getByRole("button", { name: "Cancelar" }));
    expect(button).toHaveFocus();
    expect(client.disconnect).not.toHaveBeenCalled();
    await user.click(button);
    await act(async () => {
      await realtime.refreshes["personal-integrations"]?.();
    });
    expect(await screen.findByText(/other@example.test/)).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it("closes a confirmation when a reauthorization reuses the same connection ID", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    const cache = createAdminQueryClient();
    vi.mocked(client.listConnections).mockResolvedValue([connectedDrive]);
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
      cache,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Desconectar" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("member@example.com");
    act(() => {
      cache.setQueryData(
        readKey(
          {
            sessionGeneration: getSessionGeneration(),
            kind: "principal",
            id: "current",
          },
          "personal-integrations",
          { list: "connections" },
        ),
        [
          {
            ...connectedDrive,
            externalAccountLabel: "new@example.test",
            updatedAt: "2026-01-03T00:00:00Z",
          },
        ],
      );
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText(/new@example.test/)).toBeVisible();
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it.each([401, 403])(
    "rechecks read access after a %i action without replaying the write",
    async (status) => {
      const services = createServices();
      const client = services.personalIntegrations;
      const denied = new ApiClientError(status, "DENIED", "sensitive details");
      vi.mocked(client.listConnections).mockResolvedValue([connectedDrive]);
      vi.mocked(client.disconnect).mockRejectedValueOnce(denied);
      render(
        <MemoryRouter>
          <PersonalIntegrationsPage services={services} />
        </MemoryRouter>,
        createAdminQueryClient(),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "Desconectar" }),
      );
      if (status === 401)
        vi.mocked(client.listConnections).mockRejectedValue(denied);
      await userEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Desconectar",
        }),
      );
      await waitFor(() =>
        expect(client.listConnections).toHaveBeenCalledTimes(2),
      );
      expect(client.listProviders).toHaveBeenCalledTimes(2);
      if (status === 401) {
        expect(
          await screen.findByText(/Vuelve a iniciar sesión/),
        ).toBeVisible();
        expect(screen.queryByText(/member@example.com/)).toBeNull();
      } else {
        expect(
          await screen.findByText(/No tienes permiso para gestionar/),
        ).toBeVisible();
        expect(await screen.findByText(/member@example.com/)).toBeVisible();
      }
      expect(screen.queryByText(/sensitive details/)).toBeNull();
      expect(client.disconnect).toHaveBeenCalledTimes(1);
    },
  );

  it("retains a successful disconnect when the verification read fails", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    vi.mocked(client.listConnections)
      .mockResolvedValueOnce([connectedDrive])
      .mockRejectedValueOnce(new Error("temporarily offline"));
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Desconectar" }),
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Desconectar",
      }),
    );
    expect(
      await screen.findByText(/No pudimos cargar el estado/),
    ).toBeVisible();
    expect(screen.queryByText(/member@example.com/)).toBeNull();
    expect(screen.queryByText("Conectada")).toBeNull();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(
      await screen.findByText(/Aún no hay cuentas conectadas/),
    ).toBeVisible();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it("discards an open confirmation and the active-only filter on a session change", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    vi.mocked(client.listConnections)
      .mockResolvedValueOnce([connectedDrive])
      .mockResolvedValue([
        {
          ...connectedDrive,
          id: "new",
          provider: "gmail",
          externalAccountLabel: "next@example.test",
        },
      ]);
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Conectadas (1)" }),
    );
    await user.click(screen.getByRole("button", { name: "Desconectar" }));
    expect(screen.getByRole("dialog")).toBeVisible();
    act(() => rotateSessionScope("principal-change"));
    expect(await screen.findByText(/next@example.test/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Todas" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/member@example.com/)).toBeNull();
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it("keeps a just-connected account visible when the follow-up inventory fails", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    vi.mocked(client.listConnections)
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("network"));
    let notify: ((event: unknown) => void) | undefined;
    const nangoFactory: PersonalNangoConnectFactory = () => ({
      openConnectUI: ({ onEvent }) => {
        notify = onEvent;
      },
    });
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage
          services={services}
          nangoFactory={nangoFactory}
        />
      </MemoryRouter>,
    );
    await userEvent.click(
      (await screen.findAllByRole("button", { name: "Conectar" }))[0]!,
    );
    expect(
      screen
        .getAllByRole("button", { name: "Conectar" })
        .every((button) => (button as HTMLButtonElement).disabled),
    ).toBe(true);
    await act(async () =>
      notify?.({ type: "connect", connectionId: "opaque" }),
    );
    expect(
      await screen.findByText(/No pudimos cargar el estado/),
    ).toBeVisible();
    expect(screen.getByText(/member@example.com/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Desconectar" })).toBeDisabled();
    expect(client.complete).toHaveBeenCalledTimes(1);
  });

  it("ignores a slow inventory response that predates a confirmed connection", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    let resolveOld!: (connections: PersonalIntegrationConnection[]) => void;
    const oldInventory = new Promise<PersonalIntegrationConnection[]>(
      (resolve) => {
        resolveOld = resolve;
      },
    );
    vi.mocked(client.listConnections)
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(oldInventory)
      .mockResolvedValue([connectedDrive]);
    let notify!: (event: unknown) => void | Promise<void>;
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage
          services={services}
          nangoFactory={() => ({
            openConnectUI({ onEvent }) {
              notify = onEvent;
            },
          })}
        />
      </MemoryRouter>,
    );
    await userEvent.click(
      (await screen.findAllByRole("button", { name: "Conectar" }))[0]!,
    );
    let previous: unknown;
    act(() => {
      previous = realtime.refreshes["personal-integrations"]?.();
    });
    expect(client.listConnections).toHaveBeenCalledTimes(2);
    await act(async () => notify({ type: "connect", connectionId: "opaque" }));
    expect(await screen.findByText(/member@example.com/)).toBeVisible();
    await act(async () => {
      resolveOld([]);
      await previous;
    });
    expect(client.listConnections).toHaveBeenCalledTimes(3);
    expect(
      screen.getByRole("button", { name: "Conectadas (1)" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Desconectar" })).toBeEnabled();
    expect(client.complete).toHaveBeenCalledTimes(1);
  });

  it("does not expose cached accounts or restart reads during logout", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    vi.mocked(client.listConnections).mockResolvedValue([connectedDrive]);
    const view = render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    await screen.findByText(/member@example.com/);
    let finish!: ReturnType<typeof beginLogout>;
    try {
      act(() => {
        finish = beginLogout();
      });
      expect(screen.queryByText(/member@example.com/)).toBeNull();
      act(() => {
        rotateSessionScope("logout");
        finish(true);
      });
      expect(client.listConnections).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("button", { name: "Desconectar" })).toBeNull();
    } finally {
      view.unmount();
      finish?.();
      resumeSessionReads();
    }
  });

  it("shows authenticated Companion Runner status in personal connections", async () => {
    const apiClient = {
      get: vi.fn().mockResolvedValue({
        connected: true,
        lastSeenAt: null,
        capabilities: [],
      }),
    };
    const services = { ...createServices(), apiClient };

    render(
      <MemoryRouter initialEntries={["/integrations?tab=connections"]}>
        <PersonalIntegrationsPage services={services as never} />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("heading", { name: "Savia Companion" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Companion Runner" }),
    ).toBeVisible();
    expect(await screen.findByText("Conectado")).toBeVisible();
    expect(apiClient.get).toHaveBeenCalledWith(
      "/v1/companion/runner/status",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("uses the current ChatGPT Plugins setup in its connection guide", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/integrations?tab=ai-assistants"]}>
        <PersonalIntegrationsPage services={createServices()} />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("heading", { name: "Integraciones" }),
    ).toBeVisible();
    expect(
      screen.getByRole("tab", { name: "ChatGPT y Claude" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText(/Plugins.*Add custom MCP server/)).toBeVisible();
    expect(screen.getByText(/Advanced OAuth settings.*DCR/)).toBeVisible();
    expect(
      screen.getByText(/User-Defined OAuth Client.*Callback URL/),
    ).toBeVisible();
    expect(
      screen.getByText(/Try in chat.*liste las colecciones/),
    ).toBeVisible();
    expect(screen.queryByText(/Seguridad e inicio de sesión/)).toBeNull();
    expect(screen.queryByText(/modo Desarrollador/)).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Aplicaciones" }));
    expect(
      await screen.findByRole("heading", { name: "Savia Companion" }),
    ).toBeVisible();
  });

  it("opens the applications tab from its URL and keeps other integration tabs available", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/integrations?tab=apps"]}>
        <PersonalIntegrationsPage services={createServices()} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("tab", { name: "Aplicaciones" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      await screen.findByText(
        "Todavía no hay una versión de Companion publicada para descargar.",
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Cuentas y Conexiones" }));
    expect(
      screen.getByRole("link", { name: "Gestionar conexiones de BI" }),
    ).toHaveAttribute(
      "href",
      expect.stringMatching(/\/plugins\?.*category=bi/),
    );
    expect(
      await screen.findByRole("heading", { name: "Google" }),
    ).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Aplicaciones" }));
    expect(
      await screen.findByRole("heading", { name: "Savia Companion" }),
    ).toBeVisible();
  });

  it("combines personal accounts and private CRM connections in one integrations screen", async () => {
    const services = createServices();
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("heading", { name: "Integraciones" }),
    ).toBeVisible();
    expect(
      await screen.findByRole("heading", { name: "Google" }),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "Microsoft" })).toBeVisible();
    expect(screen.getByLabelText("Logo de Google Calendar")).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "CRM" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "CRM" }));
    expect(await screen.findByRole("heading", { name: "CRM" })).toBeVisible();
    expect(screen.getByLabelText("Logo de HubSpot")).toBeVisible();
  });

  it("loads user-owned CRM connections alongside personal integrations", async () => {
    const services = createServices();
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );

    await screen.findByRole("heading", { name: "Integraciones" });
    await user.click(screen.getByRole("tab", { name: "CRM" }));
    await waitFor(() =>
      expect(services.crm.listProviders).toHaveBeenCalledWith(undefined),
    );
    await waitFor(() =>
      expect(services.crm.listConnections).toHaveBeenCalledWith(undefined),
    );
  });

  it("does not reload CRM when the parent recreates its services wrapper", async () => {
    const services = createServices();
    const { rerender } = render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "CRM" }));
    await waitFor(() =>
      expect(services.crm.listProviders).toHaveBeenCalledTimes(1),
    );

    rerender(
      <MemoryRouter>
        <PersonalIntegrationsPage services={{ ...services }} />
      </MemoryRouter>,
    );

    expect(services.crm.listProviders).toHaveBeenCalledTimes(1);
    expect(services.crm.listConnections).toHaveBeenCalledTimes(1);
  });

  it("shows maintenance instead of unavailable accounts and retries the reads at the server deadline", async () => {
    vi.useFakeTimers();
    const services = createServices();
    const client = services.personalIntegrations;
    const maintenance = new ApiClientError(
      503,
      "MAINTENANCE",
      "Temporarily paused",
      undefined,
      Date.now() + 12_000,
    );
    vi.mocked(client.listProviders).mockRejectedValueOnce(maintenance);
    vi.mocked(client.listConnections)
      .mockRejectedValueOnce(maintenance)
      .mockResolvedValueOnce([connectedDrive]);
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
      createAdminQueryClient(),
    );

    await act(() => vi.advanceTimersByTimeAsync(11_999));
    expect(screen.getByRole("alert")).toHaveTextContent(/mantenimiento/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/automáticamente/i);
    expect(screen.queryByText("No disponible")).toBeNull();
    expect(screen.queryByText("Requiere configuración")).toBeNull();
    expect(
      screen.queryByText("No hay cuentas disponibles para conectar."),
    ).toBeNull();
    expect(client.listProviders).toHaveBeenCalledTimes(1);
    expect(client.listConnections).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(client.listProviders).toHaveBeenCalledTimes(2);
    expect(client.listConnections).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/member@example.com/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Desconectar" })).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(client.createConnectSession).not.toHaveBeenCalled();
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it("retains the last known account during maintenance and blocks stale actions", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    const outage = new ApiClientError(503, "MAINTENANCE", "Paused");
    vi.mocked(client.listConnections).mockResolvedValue([connectedDrive]);
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    const account = await screen.findByText(/member@example.com/);
    vi.mocked(client.listConnections).mockRejectedValueOnce(outage);
    vi.mocked(client.listProviders).mockRejectedValueOnce(outage);
    await act(async () => {
      await realtime.refreshes["personal-integrations"]?.();
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/mantenimiento/);
    expect(screen.getByText(/member@example.com/)).toBe(account);
    expect(screen.getByRole("button", { name: "Desconectar" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByText(/member@example.com/)).toBe(account);
    expect(screen.getByRole("button", { name: "Desconectar" })).toBeEnabled();
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it("never replays a disconnect rejected during maintenance", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    vi.mocked(client.listConnections).mockResolvedValue([connectedDrive]);
    vi.mocked(client.disconnect).mockRejectedValueOnce(
      new ApiClientError(503, "MAINTENANCE", "Paused"),
    );
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
      createAdminQueryClient(),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Desconectar" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Desconectar" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/mantenimiento/);
    expect(screen.getByText(/member@example.com/)).toBeVisible();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
    expect(client.listConnections).toHaveBeenCalledTimes(1);
  });

  it("keeps the account visible and retries only the missing provider catalog", async () => {
    const user = userEvent.setup();
    const services = createServices();
    const client = services.personalIntegrations;
    let resolveCatalog!: () => void;
    vi.mocked(client.listProviders)
      .mockRejectedValueOnce(new Error("Offline"))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveCatalog = () => resolve(providers);
          }),
      );
    vi.mocked(client.listConnections).mockResolvedValue([connectedDrive]);
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );

    const label = await screen.findByText(/member@example.com/);
    expect(screen.getByText("Conectada")).toBeVisible();
    expect(screen.queryByText("Requiere configuración")).toBeNull();
    expect(screen.queryByText("No disponible")).toBeNull();
    expect(screen.getByRole("button", { name: "Desconectar" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(screen.getByText(/member@example.com/)).toBe(label);
    await act(async () => resolveCatalog());
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByText(/member@example.com/)).toBe(label);
    expect(screen.getByRole("button", { name: "Desconectar" })).toBeEnabled();
    expect(client.listProviders).toHaveBeenCalledTimes(2);
    expect(client.listConnections).toHaveBeenCalledTimes(1);
  });

  it("never offers to connect an account whose status could not be read", async () => {
    const user = userEvent.setup();
    const services = createServices();
    const client = services.personalIntegrations;
    vi.mocked(client.listConnections)
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce([connectedDrive]);
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );

    await screen.findByRole("alert");
    const drive = within(screen.getByText("Google Drive").closest("li")!);
    expect(drive.getByRole("button", { name: "Sin verificar" })).toBeDisabled();
    expect(screen.queryByText("No disponible")).toBeNull();
    expect(screen.queryByRole("button", { name: "Conectar" })).toBeNull();
    expect(screen.queryByText(/Requiere tu autorización/)).toBeNull();
    expect(screen.queryByText(/Aún no hay cuentas conectadas/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText(/member@example.com/)).toBeVisible();
    expect(client.listConnections).toHaveBeenCalledTimes(2);
    expect(client.listProviders).toHaveBeenCalledTimes(1);
    expect(client.createConnectSession).not.toHaveBeenCalled();
  });

  it("stops after one maintenance retry and lets the user recover manually", async () => {
    vi.useFakeTimers();
    const services = createServices();
    const client = services.personalIntegrations;
    const outage = new ApiClientError(503, "MAINTENANCE", "Paused");
    vi.mocked(client.listConnections)
      .mockRejectedValueOnce(outage)
      .mockRejectedValueOnce(outage)
      .mockResolvedValueOnce([connectedDrive]);
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
      createAdminQueryClient(),
    );

    await act(() => vi.advanceTimersByTimeAsync(59_999));
    expect(client.listConnections).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent(/automáticamente/);
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(client.listConnections).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert")).toHaveTextContent(/en unos minutos/);
    expect(screen.queryByText(/Aún no hay cuentas conectadas/)).toBeNull();
    await act(async () => {
      screen.getByRole("button", { name: "Reintentar" }).click();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(screen.getByText(/member@example.com/)).toBeVisible();
    expect(client.listConnections).toHaveBeenCalledTimes(3);
    expect(client.listProviders).toHaveBeenCalledTimes(1);
  });

  it("discards both reads if the catalog denies access while the accounts are loading", async () => {
    const services = createServices();
    const client = services.personalIntegrations;
    const cache = createAdminQueryClient();
    vi.mocked(client.listConnections).mockResolvedValueOnce([connectedDrive]);
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
      cache,
    );
    await screen.findByText(/member@example.com/);
    let finishRead!: () => void;
    vi.mocked(client.listConnections).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRead = () => resolve([connectedDrive]);
        }),
    );
    vi.mocked(client.listProviders).mockRejectedValueOnce(
      new ApiClientError(403, "FORBIDDEN", "Forbidden"),
    );

    await act(async () => {
      await realtime.refreshes["personal-integrations"]?.();
      finishRead();
    });
    await screen.findByRole("alert");
    expect(screen.queryByText(/member@example.com/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
    expect(
      cache
        .getQueryCache()
        .getAll()
        .map((query) => query.state.data),
    ).toEqual([undefined, undefined]);
    expect(client.listProviders).toHaveBeenCalledTimes(2);
  });

  it("retains loaded connections and row identity during a failed background refresh", async () => {
    const services = createServices();
    vi.mocked(
      services.personalIntegrations.listConnections,
    ).mockResolvedValueOnce([connectedDrive]);
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    await screen.findByText(/member@example.com/);
    const connection = screen.getByText(/member@example.com/);
    vi.mocked(
      services.personalIntegrations.listConnections,
    ).mockRejectedValueOnce(new Error("Temporary read failure"));

    await act(async () => {
      await realtime.refreshes["personal-integrations"]?.();
    });
    await waitFor(() =>
      expect(
        services.personalIntegrations.listConnections,
      ).toHaveBeenCalledTimes(2),
    );
    expect(screen.getByText(/member@example.com/)).toBe(connection);
    expect(
      await screen.findByText(
        /No pudimos cargar el estado de las integraciones/,
      ),
    ).toBeVisible();
  });

  it("hides cached personal connections after an access-denied refresh", async () => {
    const services = createServices();
    vi.mocked(
      services.personalIntegrations.listConnections,
    ).mockResolvedValueOnce([connectedDrive]);
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );
    await screen.findByText(/member@example.com/);
    vi.mocked(
      services.personalIntegrations.listConnections,
    ).mockRejectedValueOnce(
      Object.assign(new Error("Access revoked"), { status: 403 }),
    );

    await act(async () => {
      await realtime.refreshes["personal-integrations"]?.();
    });
    await waitFor(() =>
      expect(
        services.personalIntegrations.listConnections,
      ).toHaveBeenCalledTimes(2),
    );

    expect(screen.queryByText(/member@example.com/)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No tienes permiso para ver estas conexiones.",
    );
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
  });

  it("shows the six personal Google and Microsoft integrations", async () => {
    const services = createServices();

    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("heading", { name: "Integraciones" }),
    ).toBeVisible();
    expect(
      await screen.findByRole("heading", { name: "Google" }),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "Microsoft" })).toBeVisible();
    for (const provider of providers) {
      expect(screen.getByText(provider.displayName)).toBeVisible();
      expect(
        screen.getByRole("img", { name: `Logo de ${provider.displayName}` }),
      ).toBeVisible();
    }
  });

  it("shows Slack and Teams with their channel-sharing capability", async () => {
    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={createServices()} />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("heading", { name: "Colaboración" }),
    ).toBeVisible();
    for (const name of ["Slack", "Microsoft Teams"]) {
      expect(screen.getByText(name)).toBeVisible();
      expect(
        screen.getByRole("img", { name: `Logo de ${name}` }),
      ).toBeVisible();
    }
    expect(
      screen.getByText("Comparte resúmenes de registros en canales de Slack."),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Comparte resúmenes de registros en canales de Microsoft Teams.",
      ),
    ).toBeVisible();
  });

  it("shows unavailable issue providers without deployment instructions", async () => {
    const services = createServices();
    vi.mocked(services.personalIntegrations.listProviders).mockResolvedValue(
      providers.map((provider) => ({
        ...provider,
        capabilities: [...provider.capabilities],
        availability:
          provider.id === "jira" ||
          provider.id === "linear" ||
          provider.id === "github"
            ? "unavailable"
            : "enabled",
      })),
    );

    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(
        "Un administrador debe habilitar Jira en Nango. Después podrás conectar tu cuenta aquí.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Un administrador debe habilitar Linear en Nango. Después podrás conectar tu cuenta aquí.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Un administrador debe habilitar GitHub en Nango. Después podrás conectar tu cuenta aquí.",
      ),
    ).toBeVisible();
    expect(screen.getAllByText("Requiere configuración")).toHaveLength(3);
    expect(
      screen.getAllByRole("button", { name: "No disponible" }),
    ).toHaveLength(3);
    expect(screen.queryByText("Ver configuración")).not.toBeInTheDocument();
  });

  it("shows connected and reconnect-required states for issue trackers", async () => {
    const services = createServices();
    vi.mocked(services.personalIntegrations.listConnections).mockResolvedValue([
      {
        id: "jira-connection",
        provider: "jira",
        status: "reconnect_required",
        externalAccountLabel: null,
        scopes: [],
        lastValidatedAt: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "linear-connection",
        provider: "linear",
        status: "connected",
        externalAccountLabel: "acme",
        scopes: [],
        lastValidatedAt: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ]);

    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(
        "La sesión expiró. Vuelve a conectar para continuar usándola.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Conectado como acme.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Reconectar" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Desconectar" })).toBeVisible();
  });

  it("keeps all twelve integrations visible and offers retry when their status cannot load", async () => {
    const user = userEvent.setup();
    const services = createServices();
    const missingRoute = new ApiClientError(404, "NOT_FOUND", "Not found");
    vi.mocked(services.personalIntegrations.listProviders).mockRejectedValue(
      missingRoute,
    );
    vi.mocked(services.personalIntegrations.listConnections).mockRejectedValue(
      missingRoute,
    );

    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("alert", {
        name: "La API que está en ejecución aún no incluye las integraciones personales. Reinicia Savia desde la versión actual.",
      }),
    ).toBeVisible();
    for (const provider of providers) {
      expect(screen.getByText(provider.displayName)).toBeVisible();
    }
    expect(screen.getAllByText("Zoom")).toHaveLength(2);
    expect(
      screen.getAllByRole("button", { name: "No disponible" }),
    ).toHaveLength(12);
    expect(
      screen.queryByText("No hay cuentas disponibles para conectar."),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() =>
      expect(services.personalIntegrations.listProviders).toHaveBeenCalledTimes(
        2,
      ),
    );
  });

  it("completes a connection using only Nango's opaque connection id", async () => {
    const user = userEvent.setup();
    const services = createServices();
    let onEvent: ((event: unknown) => void | Promise<void>) | undefined;
    const nango: PersonalNangoConnectFactory = vi.fn(() => ({
      openConnectUI: ({
        onEvent: callback,
      }: {
        sessionToken: string;
        baseURL: string;
        apiURL: string;
        onEvent(event: unknown): void | Promise<void>;
      }) => {
        onEvent = callback;
      },
    }));

    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} nangoFactory={nango} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Integraciones" });
    await user.click(
      (await screen.findAllByRole("button", { name: "Conectar" }))[0]!,
    );

    expect(
      services.personalIntegrations.createConnectSession,
    ).toHaveBeenCalledWith("google_drive", false);
    await onEvent?.({
      type: "connect",
      payload: { connectionId: "nango-connection-1" },
    });
    await waitFor(() =>
      expect(services.personalIntegrations.complete).toHaveBeenCalledWith(
        "google_drive",
        "nango-connection-1",
      ),
    );
  });

  it("renders virtual employees tab and displays registered employees", async () => {
    const user = userEvent.setup();
    const services = createServices();

    render(
      <MemoryRouter>
        <PersonalIntegrationsPage services={services} />
      </MemoryRouter>,
    );

    await screen.findByRole("heading", { name: "Integraciones" });
    const tab = screen.getByRole("tab", { name: /empleados virtuales/i });
    expect(tab).toBeVisible();

    await user.click(tab);

    expect(await screen.findByText("Sofía")).toBeVisible();
    expect(screen.getByText("@ventas")).toBeVisible();
    expect(screen.getByText("Especialista en Ventas")).toBeVisible();
  });
});

function NavigationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output aria-label="Current URL">{location.search}</output>
      <button onClick={() => navigate(-1)}>Back</button>
    </>
  );
}

it("opens employee deep links and preserves query context and history when switching tabs", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter
      initialEntries={["/my-integrations?domain=demo&tab=virtual-employees"]}
    >
      <NavigationProbe />
      <PersonalIntegrationsPage services={createServices()} />
    </MemoryRouter>,
  );
  expect(await screen.findByText("Sofía")).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "Cuentas y Conexiones" }));
  expect(screen.getByLabelText("Current URL")).toHaveTextContent(
    "?domain=demo&tab=connections",
  );
  await user.click(screen.getByRole("tab", { name: "CRM" }));
  expect(screen.getByLabelText("Current URL")).toHaveTextContent(
    "?domain=demo&tab=crm",
  );
  await user.click(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByLabelText("Current URL")).toHaveTextContent(
    "?domain=demo&tab=connections",
  );
  await user.click(screen.getByRole("button", { name: "Back" }));
  expect(await screen.findByText("Sofía")).toBeVisible();
});
