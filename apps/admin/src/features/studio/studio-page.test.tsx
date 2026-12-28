import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { render } from "../studio-engine/test/locale-test-render";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppServicesProvider } from "@/features/assistant/assistant-context";
import { useRealtimeTopics } from "@/realtime/use-realtime";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import type { AppServices } from "@/app-services";
import { ApiClientError } from "@/api/api-client";
import { rotateSessionScope } from "@/auth/session-scope";
import { invalidateTenantWorkspaces } from "@/api/tenant-workspaces-client";
import {
  getStudioQueryOwner,
  getStudioQueryClient,
} from "@/features/studio-engine/studio-query-cache";
import { getStudioRuntime } from "@/features/studio-engine/runtime";
import { PluginStudioPage, StudioPage } from "./studio-page";
import { STUDIO_TENANTS_CHANGED } from "./studio-tenants";
let enginePending: Promise<void> | undefined;
const connected = vi.fn();
let mountBridge: (() => void) | undefined;
function DelayedBridge() {
  const [ready, setReady] = useState(false);
  mountBridge = () => setReady(true);
  return ready ? <EngineSubscription /> : null;
}
function EngineSubscription() {
  useRealtimeTopics({
    topics: ["records", "studio", "settings", "integrations", "workflows"],
    tenantId: getStudioRuntime().tenantId,
    onConnected: connected,
  });
  return null;
}
const workspaceRendered = vi.hoisted(() => vi.fn());

vi.mock("ra-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ra-core")>()),
  useCanAccess: () => ({ canAccess: true, isPending: false }),
}));
vi.mock("@/features/studio-engine/app", () => ({
  default: ({ search }: { search?: string }) => {
    if (enginePending) throw enginePending;
    workspaceRendered(search, getStudioRuntime().apiBasePath);
    return (
      <>
        <DelayedBridge />
        <p>Espacio CRM {search}</p>
      </>
    );
  },
}));
vi.mock("@/features/studio-engine/plugin-project-workspace", () => ({
  default: ({ tenantId }: { tenantId: number }) => (
    <main aria-label="Your plugin projects">
      Plugin projects for tenant {tenantId}
    </main>
  ),
}));
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PopoverTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  PopoverContent: ({ children }: { children: React.ReactNode }) => (
    <div role="dialog">{children}</div>
  ),
}));

afterEach(() => {
  cleanup();
  invalidateTenantWorkspaces();
  vi.restoreAllMocks();
  workspaceRendered.mockClear();
  enginePending = undefined;
  mountBridge = undefined;
  connected.mockClear();
  vi.unstubAllGlobals();
});

const platform = {
  id: "tenant:0",
  tenantId: 0,
  label: "Plataforma",
  kind: "platform",
  apiBasePath: "/v1/studio/0",
};
const tenant = {
  id: "tenant:101",
  tenantId: 101,
  label: "Norte",
  kind: "tenant",
  apiBasePath: "/v1/studio/101",
};
function servicesFor(tenants: unknown[]): AppServices {
  return {
    authSession: { getIdentity: async () => ({ id: "user-1" }) },
    apiClient: { get: vi.fn(async () => ({ data: tenants })) },
  } as unknown as AppServices;
}
function mount(services: AppServices, route = "/studio") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <div id="header-actions" />
      <StudioPage services={services} />
    </MemoryRouter>,
  );
}
function mountPluginStudio(services: AppServices, route = "/plugin-studio") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <div id="header-actions" />
      <PluginStudioPage services={services} />
    </MemoryRouter>,
  );
}
describe("Studio tenant integration", () => {
  it.each([
    ["/studio?tenantId=101&object=projects", 403],
    ["/studio?tenantId=101&object=projects", 503],
    ["/studio?tenantId=101&view=dashboards&object=projects", 0],
    ["/studio?tenantId=101&view=edit&object=projects", 0],
    ["/studio?tenantId=101&view=designer&object=projects", 0],
    [
      "/studio/plugins/acme.claims/claims/board?tenantId=101&object=projects",
      0,
    ],
    ["/studio?object=projects", 0],
    ["/studio?tenantId=101", 0],
  ] as const)(
    "never requests offline record access for %s after status %i",
    async (route, status) => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      vi.stubGlobal(
        "fetch",
        vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      );
      const offlineRecordsAccess = vi.fn();
      const services = servicesFor([]);
      Object.assign(services, { localData: { offlineRecordsAccess } });
      vi.mocked(services.apiClient.get).mockRejectedValue(
        status
          ? new ApiClientError(status, "HTTP_ERROR", "Failed to fetch")
          : new TypeError("Failed to fetch"),
      );
      mount(services, route);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        status ? "Failed to fetch" : "Conecta para verificar tu acceso",
      );
      expect(offlineRecordsAccess).not.toHaveBeenCalled();
      expect(workspaceRendered).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["opening", "records"],
    ["ready", "records"],
    ["ready", "edit&record=one"],
    ["ready", "create"],
  ])(
    "recovers when a disconnected workspace is %s during reconnection to %s",
    async (phase, view) => {
      const online = vi
        .spyOn(navigator, "onLine", "get")
        .mockReturnValue(false);
      vi.stubGlobal(
        "fetch",
        vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      );
      const services = servicesFor([tenant]);
      vi.mocked(services.apiClient.get).mockRejectedValueOnce(
        new TypeError("Failed to fetch"),
      );
      const access = {
        tenantId: 101,
        apiBasePath: tenant.apiBasePath,
        collection: "projects",
        scope: "exact",
        expiresAt: Date.now() + 60_000,
      };
      let discard!: (value: { close: () => void }) => void;
      const pending = new Promise((resolve) => {
        discard = resolve;
      });
      const open = vi.fn(async (_path: string, proof?: typeof access) =>
        proof && phase === "opening" ? pending : undefined,
      );
      Object.assign(services, {
        localData: {
          offlineRecordsAccess: vi.fn().mockResolvedValue(access),
          open,
        },
      });
      mount(services, `/studio?tenantId=101&view=${view}&object=projects`);
      await waitFor(() =>
        expect(open).toHaveBeenCalledWith(tenant.apiBasePath, access),
      );
      const previous =
        phase === "ready" ? await screen.findByText(/Espacio CRM/) : undefined;
      online.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event("online")));
      await waitFor(() =>
        expect(
          vi
            .mocked(services.apiClient.get)
            .mock.calls.filter(([path]) => path === "/v1/tenant-workspaces"),
        ).toHaveLength(2),
      );
      const active = await screen.findByText(/Espacio CRM/);
      if (previous) {
        expect(open).toHaveBeenCalledTimes(1);
        expect(active).toBe(previous);
      } else {
        expect(open).toHaveBeenLastCalledWith(tenant.apiBasePath);
        const close = vi.fn();
        await act(async () => discard({ close }));
        expect(close).toHaveBeenCalledOnce();
        expect(screen.getByText(/Espacio CRM/)).toBe(active);
      }
    },
  );
  it.each([
    ["reports", "dashboards"],
    ["workflows", "automations"],
    ["automations", "automations"],
    ["tasks", "day-tasks"],
  ])("moves legacy %s links without losing the tenant", async (tab, view) => {
    mount(
      servicesFor([tenant]),
      "/studio?tenantId=101&view=operations&tab=" + tab,
    );
    await waitFor(() => {
      const query = new URLSearchParams(
        workspaceRendered.mock.calls.at(-1)?.[0],
      );
      expect(query.get("tenantId")).toBe("101");
      expect(query.get("view")).toBe(view);
      expect(query.get("tab")).toBe(tab === "tasks" ? null : tab);
    });
    if (tab === "reports")
      expect(screen.getByRole("link", { name: "Reportes" })).toHaveAttribute(
        "aria-current",
        "page",
      );
  });
  it("maps a tenant-scoped plugin URL into the native Studio screen route", async () => {
    mount(
      servicesFor([tenant]),
      "/studio/plugins/acme.claims/claims/board?tenantId=101",
    );
    await screen.findByText(/Espacio CRM/);
    const query = new URLSearchParams(workspaceRendered.mock.calls.at(-1)?.[0]);
    expect(query.get("tenantId")).toBe("101");
    expect(query.get("view")).toBe("plugin-screen");
    expect(query.get("plugin")).toBe("acme.claims");
    expect(query.get("screenPath")).toBe("claims/board");
    expect(query.has("object")).toBe(false);
    expect(getStudioRuntime().apiBasePath).toBe(tenant.apiBasePath);
  });

  it("routes authorized connector calls separately from request pages", async () => {
    const services = servicesFor([tenant]);
    const requestResponse = vi.fn(async () => Response.json([]));
    Object.assign(services.apiClient, { requestResponse });
    mount(services, "/studio?tenantId=101");
    await screen.findByText(/Espacio CRM/);
    await getStudioRuntime().connectorPresetTransport?.(
      "/workspace/buttons%3Aclaims?tenant=tenant%3A101",
      { method: "PUT", body: "[]" },
    );
    expect(requestResponse).toHaveBeenCalledWith(
      "/v1/savia-request/api/workspace/buttons%3Aclaims?tenant=tenant%3A101",
      { method: "PUT", body: "[]" },
    );
    await getStudioRuntime().connectorTransport?.("?tenant=tenant%3A101", {
      method: "GET",
    });
    expect(requestResponse).toHaveBeenCalledWith(
      "/v1/savia-request/api/connectors?tenant=tenant%3A101",
      { method: "GET" },
    );
  });
  it.each([0, 999])(
    "never subscribes to an inaccessible tenant %s from the URL",
    async (id) => {
      const services = servicesFor([platform, tenant]);
      const post = vi.fn();
      services.apiClient.post = post;
      render(
        <AppServicesProvider services={services}>
          <MemoryRouter initialEntries={["/studio?tenantId=" + id]}>
            <StudioPage services={services} />
          </MemoryRouter>
        </AppServicesProvider>,
      );
      await screen.findByText(/Selecciona un tenant para administrar/);
      expect(post).not.toHaveBeenCalled();
    },
  );

  it("aborts the ticket on exit while the authorized replica is opening", async () => {
    const post = vi.fn(() => new Promise<never>(() => {}));
    const services = {
      ...servicesFor([tenant]),
      localData: { open: vi.fn(() => new Promise<never>(() => {})) },
    } as unknown as AppServices;
    services.apiClient.post = post;
    const view = render(
      <AppServicesProvider services={services}>
        <MemoryRouter initialEntries={["/studio?tenantId=101"]}>
          <StudioPage services={services} />
        </MemoryRouter>
      </AppServicesProvider>,
    );
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(services.localData.open).toHaveBeenCalledWith(tenant.apiBasePath);
    const signal = vi.mocked(services.apiClient.post).mock.calls[0][2]?.signal;
    expect(signal?.aborted).toBe(false);
    view.unmount();
    await waitFor(() => expect(signal?.aborted).toBe(true));
  });

  it("hands the authorized loading socket to the engine with initial catch-up", async () => {
    let finish!: () => void;
    enginePending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const close = vi.fn();
    let acknowledge!: () => void;
    vi.stubGlobal(
      "WebSocket",
      class {
        close = close;
        onmessage?: (event: { data: string }) => void;
        constructor() {
          acknowledge = () =>
            this.onmessage?.({ data: '{"type":"connected"}' });
        }
      },
    );
    const services = servicesFor([tenant]);
    const post = vi
      .fn()
      .mockResolvedValue({ data: { room: "tenant:101", ticket: "fixture" } });
    services.apiClient.post = post;
    const view = render(
      <AppServicesProvider services={services}>
        <MemoryRouter initialEntries={["/studio?tenantId=101"]}>
          <StudioPage services={services} />
        </MemoryRouter>
      </AppServicesProvider>,
    );
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post).toHaveBeenCalledWith(
      "/v1/realtime/ticket",
      {
        tenantId: 101,
        topics: ["integrations", "records", "settings", "studio", "workflows"],
      },
      { signal: expect.any(AbortSignal) },
    );
    expect(workspaceRendered).not.toHaveBeenCalled();
    await act(async () => acknowledge());
    expect(connected).not.toHaveBeenCalled();
    await act(async () => {
      enginePending = undefined;
      finish();
    });
    await screen.findByText(/Espacio CRM/);
    // The engine can commit its shell before mounting its query bridge.
    expect(close).not.toHaveBeenCalled();
    await act(async () => mountBridge!());
    expect(connected).toHaveBeenCalledExactlyOnceWith("initial");
    expect(post).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    view.unmount();
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
  });
  it("discards cached rows between entries when identity cannot be verified", async () => {
    const services = servicesFor([tenant]);
    vi.spyOn(services.authSession, "getIdentity").mockRejectedValue(
      new Error("unavailable"),
    );
    const first = mount(services);
    await screen.findByText(/Espacio CRM/);
    const owner = getStudioQueryOwner()!;
    const client = getStudioQueryClient(tenant.id, owner);
    client.setQueryData(["contacts"], ["private"]);
    first.unmount();
    mount(services);
    await screen.findByText(/Espacio CRM/);
    expect(getStudioQueryOwner()).not.toBe(owner);
    expect(client.getQueryData(["contacts"])).toBeUndefined();
  });
  it("verifies the owner once for a standalone workspace", async () => {
    const services = servicesFor([tenant]);
    const identity = vi.spyOn(services.authSession, "getIdentity");
    mount(services);
    await screen.findByText(/Espacio CRM/);
    expect(identity).toHaveBeenCalledTimes(1);
  });
  it.each([
    {
      name: "Studio",
      mountPage: mount,
      route: "/studio",
      workspace: /Espacio CRM/,
    },
    {
      name: "Plugin Studio",
      mountPage: mountPluginStudio,
      route: "/plugin-studio",
      workspace: /Plugin projects for tenant/,
    },
  ])(
    "unmounts $name until the new account's workspace is authorized",
    async ({ mountPage, route, workspace }) => {
      let authorize!: (result: { data: unknown[] }) => void;
      const pending = new Promise<{ data: unknown[] }>((resolve) => {
        authorize = resolve;
      });
      const get = vi.fn(async (path: string): Promise<{ data: unknown[] }> => {
        if (path !== "/v1/tenant-workspaces") return { data: [] };
        return { data: [platform, tenant] };
      });
      const services = {
        ...servicesFor([]),
        apiClient: { get },
      } as unknown as AppServices;
      mountPage(services, `${route}?tenantId=101`);
      const previous = await screen.findByText(workspace);
      expect(screen.queryByLabelText("Tenant")).not.toBeInTheDocument();
      get.mockImplementation((path: string) =>
        path === "/v1/tenant-workspaces"
          ? pending
          : Promise.resolve({ data: [] }),
      );

      act(() => rotateSessionScope("principal-change"));
      expect(previous).not.toBeInTheDocument();
      expect(screen.queryByLabelText("Tenant")).not.toBeInTheDocument();
      expect(getStudioRuntime().embedded).toBe(false);

      await act(async () => authorize({ data: [tenant] }));
      expect(await screen.findByText(workspace)).not.toBe(previous);
      expect(getStudioRuntime().apiBasePath).toBe(tenant.apiBasePath);
      expect(
        get.mock.calls.filter(([path]) => path === "/v1/tenant-workspaces"),
      ).toHaveLength(2);
    },
  );
  it("loads the dedicated plugin workspace under the selected authorized tenant", async () => {
    mountPluginStudio(
      servicesFor([platform, tenant]),
      "/plugin-studio?tenantId=101",
    );
    expect(await screen.findByLabelText("Your plugin projects")).toBeVisible();
    expect(getStudioRuntime().apiBasePath).toBe(tenant.apiBasePath);
    expect(getStudioRuntime().tenantId).toBe(101);
  });
  it.each([
    { name: "Studio", mountPage: mount, route: "/studio" },
    {
      name: "Plugin Studio",
      mountPage: mountPluginStudio,
      route: "/plugin-studio",
    },
  ])(
    "does not open platform tenant zero from a $name link",
    async ({ mountPage, route }) => {
      mountPage(
        servicesFor([platform, tenant]),
        `${route}?tenantId=0&view=designer&object=agencias`,
      );

      expect(
        await screen.findByText(/Selecciona un tenant para administrar/),
      ).toBeVisible();
      expect(screen.queryByText(/Espacio CRM/)).not.toBeInTheDocument();
      expect(
        screen.queryByText(/Plugin projects for tenant/),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("Plataforma")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Norte" }));
      if (route === "/plugin-studio") {
        expect(
          await screen.findByText(/Plugin projects for tenant 101/),
        ).toBeVisible();
      } else {
        expect(await screen.findByText(/Espacio CRM/)).toHaveTextContent(
          "tenantId=101",
        );
      }
      expect(getStudioRuntime().apiBasePath).toBe(tenant.apiBasePath);
      expect(getStudioRuntime().tenantId).toBe(101);
    },
  );

  it("selects the requested tenant and clears an old domain query parameter", async () => {
    mount(
      servicesFor([platform, tenant]),
      "/studio?tenantId=101&domain=old-domain&object=clientes",
    );
    expect(await screen.findByText(/Espacio CRM/)).toHaveTextContent(
      "tenantId=101",
    );
    expect(getStudioRuntime().apiBasePath).toBe(tenant.apiBasePath);
    expect(getStudioRuntime().tenantId).toBe(101);
    expect(
      screen.queryByRole("button", { name: /Crear dominio|Create domain/ }),
    ).toBeNull();
    expect(screen.queryByLabelText(/Dominio de datos|Data domain/)).toBeNull();
  });

  it("does not fall back to another tenant for an unauthorized tenant id", async () => {
    mount(servicesFor([tenant]), "/studio?tenantId=0");
    expect(
      (await screen.findAllByText(/Selecciona un tenant para administrar/))[0],
    ).toBeVisible();
    expect(screen.queryByText(/Espacio CRM/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Tenant")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Norte" }));
    expect(await screen.findByText(/Espacio CRM/)).toBeVisible();
    expect(getStudioRuntime().tenantId).toBe(101);
  });

  it("opens a single authorized tenant without requiring a query parameter", async () => {
    mount(servicesFor([tenant]));
    expect(await screen.findByText(/Espacio CRM/)).toBeVisible();
    expect(getStudioRuntime().tenantId).toBe(101);
    expect(screen.queryByLabelText("Tenant")).not.toBeInTheDocument();
  });

  it.each(["", "&tenantId=unknown", "&tenantId=0"])(
    "keeps a record link with no valid authorized tenant out of the only available workspace (%s)",
    async (tenantQuery) => {
      mount(
        servicesFor([tenant]),
        `/studio?object=orders&record=12${tenantQuery}`,
      );

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "El espacio de trabajo del enlace no está disponible.",
      );
      expect(workspaceRendered).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Norte" }));
      expect(await screen.findByText(/Espacio CRM/)).toHaveTextContent(
        "tenantId=101",
      );
      expect(screen.getByText(/Espacio CRM/)).not.toHaveTextContent("record=");
      expect(screen.getByText(/Espacio CRM/)).not.toHaveTextContent("object=");
    },
  );

  it("opens a record link in its explicitly selected workspace", async () => {
    mount(
      servicesFor([platform, tenant]),
      "/studio?tenantId=101&object=orders&record=12",
    );
    expect(await screen.findByText(/Espacio CRM/)).toHaveTextContent(
      "object=orders&record=12",
    );
    expect(getStudioRuntime().apiBasePath).toBe(tenant.apiBasePath);
  });

  it("clears the authorized workspace after a background tenant access denial", async () => {
    let denyReads = false;
    const apiClient = {
      get: vi.fn(async () => {
        if (denyReads) throw new ApiClientError(403, "forbidden", "Denied");
        return { data: [tenant] };
      }),
    };
    const services = {
      authSession: { getIdentity: async () => ({ id: "user-1" }) },
      apiClient,
    } as unknown as AppServices;
    mount(services, "/studio?tenantId=101");

    expect(await screen.findByText(/Espacio CRM/)).toBeVisible();
    denyReads = true;
    window.dispatchEvent(new Event(STUDIO_TENANTS_CHANGED));

    await waitFor(() => {
      expect(screen.queryByText(/Espacio CRM/)).not.toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Denied");
  });

  it.each(["initial", "background"])(
    "offers a retry after a failed %s workspace catalog read",
    async (timing) => {
      let reads = 0;
      const failureRead = timing === "initial" ? 1 : 2;
      const services = {
        ...servicesFor([]),
        apiClient: {
          get: vi.fn(async (path: string) => {
            if (path !== "/v1/tenant-workspaces") return { data: [] };
            if (++reads === failureRead)
              throw new ApiClientError(
                503,
                "unavailable",
                "Workspace catalog unavailable",
              );
            return { data: [tenant] };
          }),
        },
      } as unknown as AppServices;
      mount(services, "/studio?tenantId=101");

      const previous =
        timing === "background"
          ? await screen.findByText(/Espacio CRM/)
          : undefined;
      if (previous)
        act(() => window.dispatchEvent(new Event(STUDIO_TENANTS_CHANGED)));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Workspace catalog unavailable",
      );
      expect(
        screen.queryByText(/No tienes tenants disponibles/),
      ).not.toBeInTheDocument();
      if (previous) expect(screen.getByText(/Espacio CRM/)).toBe(previous);

      fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
      expect(await screen.findByText(/Espacio CRM/)).toBeVisible();
      await waitFor(() =>
        expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
      );
      if (previous) expect(screen.getByText(/Espacio CRM/)).toBe(previous);
      expect(reads).toBe(failureRead + 1);
    },
  );

  it("closes the local workspace when leaving Studio", async () => {
    const close = vi.fn();
    const fakeStore = {
      syncSnapshot: vi.fn(async () => ({
        status: { pending: 0, errors: 0, conflicts: 0 },
        ops: [],
        states: [],
        collections: [],
        conflicts: [],
      })),
      subscribeSyncStatus: vi.fn(() => () => undefined),
    };
    const services = {
      ...servicesFor([tenant]),
      localData: {
        open: vi.fn(async () => ({
          close,
          store: fakeStore,
          principalId: "replica-user",
        })),
        cachedMetadata: vi.fn(async (_name: string, load: () => unknown) =>
          load(),
        ),
      },
    } as unknown as AppServices;
    const identity = vi.spyOn(services.authSession, "getIdentity");
    const mounted = mount(services, "/studio?tenantId=101&view=records");
    await screen.findByText(/Espacio CRM/);
    expect(services.localData.open).toHaveBeenCalledWith(tenant.apiBasePath);
    expect(identity).not.toHaveBeenCalled();
    expect(getStudioQueryOwner()).toBe(
      window.location.origin + "|replica-user",
    );
    mounted.unmount();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("Studio Savia theme bridge", () => {
  it("does not keep a private olive brand palette in the imported Studio chrome", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const css = readFileSync(join(here, "../studio-engine/style.css"), "utf8");
    expect(css).not.toContain("#285841");
    expect(css).toContain("var(--primary)");
    expect(css).toContain("var(--foreground)");
  });
});
