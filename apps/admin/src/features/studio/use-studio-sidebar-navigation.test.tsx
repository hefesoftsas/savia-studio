import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { useStudioSidebarNavigation } from "./use-studio-sidebar-navigation";
import { beginLogout } from "@/auth/logout-progress";
import { getSessionGeneration, rotateSessionScope } from "@/auth/session-scope";
import { ApiClientError } from "@/api/api-client";
import { STUDIO_TENANTS_CHANGED } from "./studio-tenants";

type RealtimeOptions = {
  topics: string[];
  tenantId?: number;
  enabled?: boolean;
  waitForRoute?: boolean;
  onConnected?: () => void;
  onEvent?: (event: {
    topic: string;
    type: "created" | "updated" | "deleted";
    collection?: string;
  }) => void;
};

const { transport, studioTenants, mockedServices } = vi.hoisted(() => ({
  transport: vi.fn((_options: RealtimeOptions) => ({
    status: "live" as const,
  })),
  studioTenants: vi.fn(),
  mockedServices: {
    apiClient: {
      get: vi.fn(async () => ({
        data: [{ name: "claims", label: "After" }],
      })),
    },
    localData: {
      cachedMetadata: vi.fn(
        async (): Promise<{
          data: Array<{ name: string; label: string; config?: unknown }>;
          pluginNavigation?: unknown;
        }> => ({
          data: [{ name: "claims", label: "Before" }],
        }),
      ),
    },
  },
}));

vi.mock("@/realtime/use-realtime", () => ({
  useRealtimeTopics: transport,
}));
vi.mock("@/features/assistant/assistant-context", () => ({
  useAppServices: () => mockedServices,
}));
vi.mock("@/i18n/core", () => ({ useAppLocale: () => "es" }));
vi.mock("./studio-tenants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./studio-tenants")>()),
  listStudioTenants: studioTenants,
}));

const tenant = {
  id: "tenant:42",
  tenantId: 42,
  label: "North",
  kind: "tenant",
  apiBasePath: "/v1/studio/42",
};
const platform = {
  id: "tenant:0",
  tenantId: 0,
  label: "Platform",
  kind: "platform",
  apiBasePath: "/v1/studio/0",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  studioTenants.mockReset();
  mockedServices.apiClient.get.mockReset();
  mockedServices.localData.cachedMetadata.mockReset();
});

it.each([
  ["/studio", true],
  ["/crm", true],
  ["/savia-request", true],
  ["/pages", false],
  ["/office", false],
  ["/savia-flows", false],
] as const)(
  "sets the tenant startup batching hint on %s to %s",
  async (path, waitForRoute) => {
    studioTenants.mockResolvedValue([tenant]);
    renderHook(() => useStudioSidebarNavigation(true), {
      wrapper: ({ children }) => (
        <MemoryRouter initialEntries={[`${path}?tenantId=42`]}>
          {children}
        </MemoryRouter>
      ),
    });
    await waitFor(() =>
      expect(transport).toHaveBeenCalledWith(
        expect.objectContaining({
          enabled: true,
          tenantId: 42,
          topics: ["studio", "records"],
          waitForRoute,
        }),
      ),
    );
    expect(mockedServices.localData.cachedMetadata).toHaveBeenCalledOnce();
  },
);

it("does not resolve platform tenant zero from the Studio sidebar catalog", async () => {
  studioTenants.mockResolvedValue([platform, tenant]);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter initialEntries={["/studio?tenantId=0"]}>
      {children}
    </MemoryRouter>
  );
  const { result } = renderHook(() => useStudioSidebarNavigation(true), {
    wrapper,
  });

  await waitFor(() => {
    expect(result.current.tenantId).toBeUndefined();
    expect(
      result.current.children.filter((child) => child.group === "objects"),
    ).toEqual([]);
  });
  expect(mockedServices.apiClient.get).not.toHaveBeenCalled();
  expect(mockedServices.localData.cachedMetadata).not.toHaveBeenCalled();
});

it("refreshes cached Studio sidebar metadata on the first tenant socket acknowledgement", async () => {
  studioTenants.mockResolvedValue([tenant]);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter initialEntries={["/studio?tenantId=42"]}>
      {children}
    </MemoryRouter>
  );
  const { result } = renderHook(() => useStudioSidebarNavigation(true), {
    wrapper,
  });

  await waitFor(() => {
    expect(
      result.current.children.find((child) => child.id === "object:claims")
        ?.label,
    ).toBe("Before");
  });
  expect(mockedServices.localData.cachedMetadata).toHaveBeenCalledOnce();

  const studioConnection = transport.mock.calls
    .map(([options]) => options)
    .reverse()
    .find(
      (options) =>
        options.enabled &&
        options.tenantId === 42 &&
        options.topics.includes("studio"),
    );
  expect(studioConnection).toBeDefined();

  act(() => studioConnection?.onConnected?.());

  await waitFor(() => {
    expect(
      result.current.children.find((child) => child.id === "object:claims")
        ?.label,
    ).toBe("After");
  });
  expect(mockedServices.apiClient.get).toHaveBeenCalledWith(
    "/v1/studio/42/api/objects",
    { signal: expect.any(AbortSignal) },
  );
});

it("keeps the selected HubSpot total across catalog refreshes", async () => {
  studioTenants.mockResolvedValue([tenant]);
  const contacts = {
    name: "hubspot_contacts",
    label: "Contactos",
    count: 0,
    config: { studio: { collection: { kind: "crm", sourceId: "hubspot" } } },
  };
  mockedServices.localData.cachedMetadata.mockResolvedValueOnce({
    data: [contacts],
  });
  mockedServices.apiClient.get.mockResolvedValueOnce({
    data: [{ ...contacts, label: "Contactos CRM" }],
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter
      initialEntries={["/studio?tenantId=42&object=hubspot_contacts"]}
    >
      {children}
    </MemoryRouter>
  );
  const { result } = renderHook(() => useStudioSidebarNavigation(true), {
    wrapper,
  });
  const contactItem = () =>
    result.current.children.find(
      (child) => child.id === "object:hubspot_contacts",
    );
  await waitFor(() => expect(contactItem()?.label).toBe("Contactos"));
  expect(contactItem()?.count).toBeUndefined();

  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: {
          type: "savia-studio-navigation",
          tenantId: 42,
          sessionGeneration: getSessionGeneration(),
          objects: [contacts],
          hubspotCount: { name: contacts.name, total: 6 },
        },
      }),
    );
  });
  expect(contactItem()?.count).toBe(6);

  const studioConnection = transport.mock.calls
    .map(([options]) => options)
    .find((options) => options.enabled && options.tenantId === 42);
  act(() => studioConnection?.onConnected?.());
  await waitFor(() =>
    expect(contactItem()).toMatchObject({ label: "Contactos CRM", count: 6 }),
  );
});

it("clears old sidebar metadata and ignores delayed messages when the same tenant is authorized for a new account", async () => {
  const previousGeneration = getSessionGeneration();
  const contacts = {
    name: "hubspot_contacts",
    label: "Old contacts",
    config: { studio: { collection: { kind: "crm", sourceId: "hubspot" } } },
  };
  const newContacts = { ...contacts, label: "Current contacts" };
  let authorize!: (result: (typeof tenant)[]) => void;
  const pending = new Promise<(typeof tenant)[]>((resolve) => {
    authorize = resolve;
  });
  studioTenants.mockResolvedValueOnce([tenant]).mockReturnValueOnce(pending);
  mockedServices.localData.cachedMetadata
    .mockResolvedValueOnce({ data: [contacts] })
    .mockResolvedValueOnce({ data: [newContacts] });
  const { result } = renderHook(() => useStudioSidebarNavigation(true), {
    wrapper: ({ children }) => (
      <MemoryRouter
        initialEntries={["/studio?tenantId=42&object=hubspot_contacts"]}
      >
        {children}
      </MemoryRouter>
    ),
  });
  const contactsItem = () =>
    result.current.children.find(
      (child) => child.id === "object:hubspot_contacts",
    );
  const announce = (
    sessionGeneration: number,
    object: typeof contacts,
    total: number,
  ) => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: {
          type: "savia-studio-navigation",
          tenantId: 42,
          sessionGeneration,
          objects: [object],
          hubspotCount: { name: object.name, total },
        },
      }),
    );
  };
  await waitFor(() => expect(contactsItem()?.label).toBe(contacts.label));
  act(() => announce(previousGeneration, contacts, 6));
  expect(contactsItem()?.count).toBe(6);

  act(() => rotateSessionScope("principal-change"));
  expect(result.current.tenantId).toBeUndefined();
  expect(contactsItem()).toBeUndefined();
  expect(
    result.current.children.find((child) => child.id === "studio:admin")?.route,
  ).not.toContain("object=");

  await act(async () => authorize([tenant]));
  await waitFor(() => expect(contactsItem()?.label).toBe(newContacts.label));
  expect(contactsItem()?.count).toBeUndefined();
  act(() => announce(previousGeneration, contacts, 99));
  expect(contactsItem()?.label).toBe(newContacts.label);
  expect(contactsItem()?.count).toBeUndefined();
  act(() => announce(getSessionGeneration(), newContacts, 10));
  expect(contactsItem()?.count).toBe(10);
});

it("discards a queued Studio sidebar refresh when logout starts", async () => {
  studioTenants.mockResolvedValue([tenant]);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter initialEntries={["/studio?tenantId=42"]}>
      {children}
    </MemoryRouter>
  );
  const { result } = renderHook(() => useStudioSidebarNavigation(true), {
    wrapper,
  });
  await waitFor(() =>
    expect(
      result.current.children.some((child) => child.group === "objects"),
    ).toBe(true),
  );
  const studioConnection = transport.mock.calls
    .map(([options]) => options)
    .find((options) => options.enabled && options.tenantId === 42);
  expect(studioConnection).toBeDefined();
  vi.useFakeTimers();
  let finishLogout!: () => void;
  try {
    act(() => studioConnection?.onConnected?.());
    act(() => {
      finishLogout = beginLogout();
    });
    expect(result.current.tenantId).toBeUndefined();
    expect(
      result.current.children.some((child) => child.group === "objects"),
    ).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(mockedServices.apiClient.get).not.toHaveBeenCalled();
  } finally {
    cleanup();
    finishLogout?.();
    vi.useRealTimers();
  }
});

it.each([503, 403])(
  "handles a %s while refreshing the sidebar workspace catalog",
  async (status) => {
    studioTenants
      .mockResolvedValueOnce([tenant])
      .mockRejectedValueOnce(
        new ApiClientError(
          status,
          "read_failed",
          "Unable to read the workspace catalog",
        ),
      );
    const { result } = renderHook(() => useStudioSidebarNavigation(true), {
      wrapper: ({ children }) => (
        <MemoryRouter initialEntries={["/studio?tenantId=42"]}>
          {children}
        </MemoryRouter>
      ),
    });
    const hasObjects = () =>
      result.current.children.some((child) => child.group === "objects");
    await waitFor(() => expect(hasObjects()).toBe(true));

    await act(async () =>
      window.dispatchEvent(new Event(STUDIO_TENANTS_CHANGED)),
    );
    expect(studioTenants).toHaveBeenCalledTimes(2);
    expect(result.current.tenantId).toBe(status === 503 ? 42 : undefined);
    expect(hasObjects()).toBe(status === 503);
    expect(result.current.loadFailure?.resource).toBe(
      status === 503 ? "workspaces" : undefined,
    );
  },
);

it("ignores an older pending metadata response when Studio reports a denial", async () => {
  studioTenants.mockResolvedValue([tenant]);
  let finishRead!: (response: {
    data: { name: string; label: string }[];
  }) => void;
  const pending = new Promise<{ data: { name: string; label: string }[] }>(
    (resolve) => {
      finishRead = resolve;
    },
  );
  mockedServices.apiClient.get.mockReturnValueOnce(pending);
  const { result } = renderHook(() => useStudioSidebarNavigation(true), {
    wrapper: ({ children }) => (
      <MemoryRouter initialEntries={["/studio?tenantId=42"]}>
        {children}
      </MemoryRouter>
    ),
  });
  const hasObjects = () =>
    result.current.children.some((child) => child.group === "objects");
  await waitFor(() => expect(hasObjects()).toBe(true));
  const connection = transport.mock.calls
    .map(([options]) => options)
    .find((options) => options.enabled && options.tenantId === 42);
  act(() => connection?.onConnected?.());
  await waitFor(() =>
    expect(mockedServices.apiClient.get).toHaveBeenCalledOnce(),
  );
  const signal = (
    mockedServices.apiClient.get.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
  )[1].signal;
  act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: {
          type: "savia-studio-navigation",
          tenantId: 42,
          sessionGeneration: getSessionGeneration(),
          accessDenied: true,
          objects: [],
        },
      }),
    ),
  );
  expect(hasObjects()).toBe(false);
  expect(signal?.aborted).toBe(true);

  await act(async () =>
    finishRead({ data: [{ name: "obsolete", label: "Obsolete data" }] }),
  );
  expect(hasObjects()).toBe(false);
});

it.each([503, 403])(
  "handles a %s from the sidebar collection read without restoring an unauthorized snapshot",
  async (status) => {
    const contacts = {
      name: "hubspot_contacts",
      label: "Confirmed contacts",
      config: { studio: { collection: { kind: "crm", sourceId: "hubspot" } } },
    };
    const recovered = { ...contacts, label: "Rechecked contacts" };
    studioTenants.mockResolvedValue([tenant]);
    mockedServices.localData.cachedMetadata.mockResolvedValueOnce({
      data: [contacts],
    });
    let rejectRead!: (error: ApiClientError) => void;
    const pendingRead = new Promise<never>((_, reject) => {
      rejectRead = reject;
    });
    mockedServices.apiClient.get
      .mockReturnValueOnce(pendingRead)
      .mockResolvedValueOnce({ data: [recovered] });
    const { result } = renderHook(() => useStudioSidebarNavigation(true), {
      wrapper: ({ children }) => (
        <MemoryRouter
          initialEntries={["/studio?tenantId=42&object=hubspot_contacts"]}
        >
          {children}
        </MemoryRouter>
      ),
    });
    const item = () =>
      result.current.children.find(
        (child) => child.id === "object:hubspot_contacts",
      );
    const send = (object: typeof contacts, total: number) => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          data: {
            type: "savia-studio-navigation",
            tenantId: 42,
            sessionGeneration: getSessionGeneration(),
            objects: [object],
            hubspotCount: { name: object.name, total },
          },
        }),
      );
    };
    await waitFor(() => expect(item()?.label).toBe(contacts.label));
    act(() => send(contacts, 6));
    expect(item()?.count).toBe(6);
    const connection = transport.mock.calls
      .map(([options]) => options)
      .find((options) => options.enabled && options.tenantId === 42);

    act(() => connection?.onConnected?.());
    await waitFor(() =>
      expect(mockedServices.apiClient.get).toHaveBeenCalledOnce(),
    );
    await act(async () => {
      rejectRead(
        new ApiClientError(status, "read_failed", "Unable to read collections"),
      );
    });
    if (status === 503) {
      expect(item()).toMatchObject({ label: contacts.label, count: 6 });
    } else {
      expect(item()).toBeUndefined();
      act(() => send(contacts, 99));
      expect(item()).toBeUndefined();
      expect(
        result.current.children.find((child) => child.id === "studio:admin")
          ?.route,
      ).not.toContain("object=");
    }

    await act(async () =>
      window.dispatchEvent(new Event(STUDIO_TENANTS_CHANGED)),
    );
    await waitFor(() => expect(item()?.label).toBe(recovered.label));
    expect(item()?.count).toBe(status === 503 ? 6 : undefined);
    act(() => send(recovered, 10));
    expect(item()?.count).toBe(10);
  },
);

it("reads pluginNavigation from /api/objects and updates or clears it via navigation messages", async () => {
  studioTenants.mockResolvedValue([tenant]);
  const initialPluginNav = {
    sections: [
      {
        id: "ops",
        label: "Operaciones",
        submenus: [{ id: "cases", label: "Casos", screens: ["claims"] }],
      },
    ],
    pluginGroups: [],
  };
  mockedServices.localData.cachedMetadata.mockResolvedValueOnce({
    data: [{ name: "claims", label: "Siniestros" }],
    pluginNavigation: initialPluginNav,
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter initialEntries={["/studio?tenantId=42"]}>
      {children}
    </MemoryRouter>
  );
  const { result } = renderHook(() => useStudioSidebarNavigation(true), {
    wrapper,
  });

  await waitFor(() =>
    expect(result.current.pluginNavigation).toEqual(initialPluginNav),
  );

  const updatedPluginNav = {
    sections: [],
    pluginGroups: [
      { id: "plugin-suite", label: "Suite", screens: ["claims", "payments"] },
    ],
  };
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: {
          type: "savia-studio-navigation",
          tenantId: 42,
          sessionGeneration: getSessionGeneration(),
          objects: [
            { name: "claims", label: "Siniestros" },
            { name: "payments", label: "Pagos" },
          ],
          pluginNavigation: updatedPluginNav,
        },
      }),
    );
  });
  expect(result.current.pluginNavigation).toEqual(updatedPluginNav);

  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: {
          type: "savia-studio-navigation",
          tenantId: 42,
          sessionGeneration: getSessionGeneration(),
          objects: [{ name: "claims", label: "Siniestros" }],
          pluginNavigation: null,
        },
      }),
    );
  });
  expect(result.current.pluginNavigation).toBeUndefined();
});

it("keeps the newer Studio catalog when a cached message and an older request arrive late", async () => {
  studioTenants.mockResolvedValue([tenant]);
  const previous = { name: "claims", label: "Previous screen" };
  const published = { name: "payments", label: "Published screen" };
  const previousNavigation = {
    sections: [{ id: "old", label: "Old", screens: [previous.name] }],
    pluginGroups: [],
  };
  const publishedNavigation = {
    sections: [{ id: "new", label: "New", screens: [published.name] }],
    pluginGroups: [],
  };
  mockedServices.localData.cachedMetadata.mockResolvedValueOnce({
    data: [previous],
    pluginNavigation: previousNavigation,
  });
  let finishRead!: (response: {
    data: (typeof previous)[];
    pluginNavigation: typeof previousNavigation;
  }) => void;
  mockedServices.apiClient.get.mockReturnValueOnce(
    new Promise((resolve) => {
      finishRead = resolve;
    }),
  );
  const { result } = renderHook(() => useStudioSidebarNavigation(true), {
    wrapper: ({ children }) => (
      <MemoryRouter initialEntries={["/studio?tenantId=42"]}>
        {children}
      </MemoryRouter>
    ),
  });
  await waitFor(() =>
    expect(result.current.pluginNavigation).toEqual(previousNavigation),
  );
  const connection = transport.mock.calls
    .map(([options]) => options)
    .find((options) => options.enabled && options.tenantId === 42);
  act(() => connection?.onConnected?.());
  await waitFor(() =>
    expect(mockedServices.apiClient.get).toHaveBeenCalledOnce(),
  );

  const timestamp = Date.now() + 1;
  const send = (
    object: typeof previous,
    pluginNavigation: typeof previousNavigation,
    objectsUpdatedAt?: number,
  ) =>
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          data: {
            type: "savia-studio-navigation",
            tenantId: 42,
            sessionGeneration: getSessionGeneration(),
            objects: [object],
            pluginNavigation,
            objectsUpdatedAt,
          },
        }),
      ),
    );
  send(published, publishedNavigation, timestamp);
  send(previous, previousNavigation, timestamp - 1000);
  expect(result.current.pluginNavigation).toEqual(publishedNavigation);
  send(previous, previousNavigation);
  expect(result.current.pluginNavigation).toEqual(publishedNavigation);

  await act(async () =>
    finishRead({ data: [previous], pluginNavigation: previousNavigation }),
  );

  expect(result.current.pluginNavigation).toEqual(publishedNavigation);
  expect(
    result.current.children.find((child) => child.group === "objects")?.label,
  ).toBe(published.label);
});

it.each([false, true])(
  "uses current catalog evidence for refresh failures (fresh update before failure=%s)",
  async (freshBeforeFailure) => {
    const cached = { name: "claims", label: "Saved screen" };
    const fresh = { ...cached, label: "Updated screen" };
    studioTenants.mockResolvedValue([tenant]);
    mockedServices.localData.cachedMetadata.mockResolvedValueOnce({
      data: [cached],
    });
    let rejectRead!: (error: ApiClientError) => void;
    const pending = new Promise<never>((_, reject) => {
      rejectRead = reject;
    });
    mockedServices.apiClient.get.mockReturnValueOnce(pending);
    const { result } = renderHook(() => useStudioSidebarNavigation(true), {
      wrapper: ({ children }) => (
        <MemoryRouter initialEntries={["/studio?tenantId=42"]}>
          {children}
        </MemoryRouter>
      ),
    });
    const label = () =>
      result.current.children.find((item) => item.id === "object:claims")
        ?.label;
    const send = (object: typeof cached, objectsUpdatedAt: number) =>
      act(() =>
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: window.location.origin,
            data: {
              type: "savia-studio-navigation",
              tenantId: 42,
              sessionGeneration: getSessionGeneration(),
              objects: [object],
              objectsUpdatedAt,
            },
          }),
        ),
      );

    await waitFor(() => expect(label()).toBe(cached.label));
    const connection = transport.mock.calls
      .map(([options]) => options)
      .find((options) => options.enabled && options.tenantId === 42);
    act(() => connection?.onConnected?.());
    await waitFor(() =>
      expect(mockedServices.apiClient.get).toHaveBeenCalledOnce(),
    );
    const freshAt = Date.now() + 1;
    if (freshBeforeFailure) send(fresh, freshAt);
    await act(async () =>
      rejectRead(new ApiClientError(503, "read_failed", "Unavailable")),
    );

    if (!freshBeforeFailure) {
      expect(result.current.loadFailure?.resource).toBe("screens");
      send(cached, freshAt - 1_000);
      expect(result.current.loadFailure?.resource).toBe("screens");
      expect(label()).toBe(cached.label);
      send(fresh, freshAt);
    }
    expect(result.current.loadFailure).toBeUndefined();
    expect(label()).toBe(fresh.label);
  },
);

it("reuses authorized links when only the active collection changes", async () => {
  studioTenants.mockResolvedValue([tenant]);
  mockedServices.localData.cachedMetadata.mockResolvedValueOnce({
    data: [
      { name: "claims", label: "Claims" },
      { name: "clients", label: "Clients" },
    ],
  });
  const { result } = renderHook(
    () => ({
      nav: useNavigate(),
      sidebar: useStudioSidebarNavigation(true),
    }),
    {
      wrapper: ({ children }) => (
        <MemoryRouter initialEntries={["/studio?tenantId=42&object=claims"]}>
          {children}
        </MemoryRouter>
      ),
    },
  );
  await waitFor(() => expect(result.current.sidebar.children).toHaveLength(3));
  const before = result.current.sidebar.children;
  expect(before[2].route).toBe("/studio?tenantId=42&object=claims&view=admin");
  await act(async () => {
    await result.current.nav("/studio?tenantId=42&object=clients");
  });
  const after = result.current.sidebar.children;
  expect(after[0]).toBe(before[0]);
  expect(after[1]).toBe(before[1]);
  expect(after[2].route).toBe("/studio?tenantId=42&object=clients&view=admin");
});

it("only attaches allowlisted icons to visible authorized links", async () => {
  studioTenants.mockResolvedValue([tenant]);
  mockedServices.localData.cachedMetadata.mockResolvedValueOnce({
    data: ["settings-2", "not-a-lucide-name", "../settings", "lock"].map(
      (icon, index) => ({
        name: "screen" + index,
        label: "Screen " + index,
        config: { studio: { screen: { icon, hidden: index === 3 } } },
      }),
    ),
  });
  const { result } = renderHook(() => useStudioSidebarNavigation(true), {
    wrapper: ({ children }) => (
      <MemoryRouter initialEntries={["/studio?tenantId=42"]}>
        {children}
      </MemoryRouter>
    ),
  });
  await waitFor(() =>
    expect(
      result.current.children
        .filter((child) => child.group === "objects")
        .map((child) => [child.id, child.icon]),
    ).toEqual([
      ["object:screen0", "settings-2"],
      ["object:screen1", undefined],
      ["object:screen2", undefined],
    ]),
  );
});

it.each([true, false])(
  "keeps the menu usable when a custom icon is hidden (%s) or unavailable",
  async (hidden) => {
    const loadIcons = vi.fn(() => {
      throw new Error("Icon validation unavailable");
    });
    vi.doMock("@savia/studio-shared/screen-navigation-icons", loadIcons);
    try {
      studioTenants.mockResolvedValue([tenant]);
      mockedServices.localData.cachedMetadata.mockResolvedValueOnce({
        data: [
          { name: "plain", label: "Plain" },
          {
            name: "custom",
            label: "Custom",
            config: { studio: { screen: { icon: "lock", hidden } } },
          },
        ],
      });
      const { result } = renderHook(() => useStudioSidebarNavigation(true), {
        wrapper: ({ children }) => (
          <MemoryRouter initialEntries={["/studio?tenantId=42"]}>
            {children}
          </MemoryRouter>
        ),
      });
      const links = () =>
        result.current.children.filter((child) => child.group === "objects");
      await waitFor(() => expect(links().length).toBe(hidden ? 1 : 2));
      await vi.dynamicImportSettled();
      expect(loadIcons).toHaveBeenCalledTimes(hidden ? 0 : 1);
      expect(links().map((child) => child.id)).toEqual(
        hidden ? ["object:plain"] : ["object:plain", "object:custom"],
      );
      expect(links().every((child) => child.icon === undefined)).toBe(true);
    } finally {
      vi.doUnmock("@savia/studio-shared/screen-navigation-icons");
    }
  },
);
