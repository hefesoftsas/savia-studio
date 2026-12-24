import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { render } from "../studio-engine/test/locale-test-render";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MyDayWidgetsSection } from "./section";
import { CALENDAR_CONNECT_NOTICE_KEY } from "./agenda-widget";

const subscribe = vi.hoisted(() =>
  vi.fn(
    (_options: {
      topics: string[];
      onEvent: (event: {
        topic: string;
        type: string;
        collection?: string;
      }) => void;
    }) => ({ status: "live" }),
  ),
);
vi.mock("@/realtime/use-realtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/realtime/use-realtime")>()),
  useRealtimeTopics: subscribe,
}));

afterEach(() => {
  cleanup();
  subscribe.mockClear();
  localStorage.clear();
  vi.restoreAllMocks();
});

const objectsPayload = {
  data: [
    {
      name: "contracts",
      label: "Contratos",
      count: 42,
      config: {
        fields: {
          name: { type: "Textbox", label: "Contrato" },
          estado: { type: "Dropdown", label: "Estado" },
          precio: { type: "Currency", label: "Precio" },
          fin: { type: "DateControl", label: "Vence" },
        },
        studio: {},
      },
    },
  ],
};

function isoDay(offset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return date.toISOString().slice(0, 10);
}

function createApiClient(objects = objectsPayload) {
  return {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/tenant-workspaces") {
        return {
          data: [
            {
              id: "tenant:0",
              tenantId: 0,
              label: "Platform",
              kind: "platform",
              apiBasePath: "/v1/studio/0",
            },
          ],
        };
      }
      if (path === "/v1/tenant-workspaces/0/my-day-widget-capabilities") {
        return {
          canReadWidgetCollections: true,
          canReadWidgetExtensions: true,
        };
      }
      if (path === "/v1/studio/0/api/objects") {
        return objects;
      }
      if (path === "/v1/studio/0/api/extensions") {
        return { data: [] };
      }
      if (path.includes("/api/records/contracts/summary")) {
        return {
          data: [
            { value: "Vigente", count: 40, amount: 1000 },
            { value: "Vencida", count: 2, amount: 50 },
          ],
        };
      }
      if (path.includes("/api/records/contracts")) {
        return {
          data: [
            {
              id: "rec-1",
              name: "POL-001",
              estado: "Vigente",
              fin: isoDay(-2),
            },
            {
              id: "rec-2",
              name: "POL-002",
              estado: "Vencida",
              fin: isoDay(3),
            },
          ],
          total: 42,
          page: 1,
          perPage: 5,
        };
      }
      throw new Error(`unexpected path ${path}`);
    }),
  };
}

function createPreferences(widgets: unknown[] = []) {
  return {
    getMyDayWidgets: vi.fn().mockResolvedValue({ version: 1, widgets }),
    saveMyDayWidgets: vi.fn(async (layout: unknown) => layout),
  };
}

describe("MyDayWidgetsSection", () => {
  it("renders nothing when clients are unavailable", () => {
    const { container } = render(<MyDayWidgetsSection />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows an empty state when there are no widgets", async () => {
    render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={createPreferences() as never}
      />,
    );
    expect(await screen.findByTestId("my-day-widgets-empty")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Agregar tu primer widget" }),
    ).toBeVisible();
  });

  it("offers a read retry instead of an editable empty dashboard after a load failure", async () => {
    const preferences = createPreferences();
    preferences.getMyDayWidgets.mockRejectedValueOnce(new Error("Unavailable"));
    render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={preferences as never}
      />,
    );
    const retry = await screen.findByRole("button", { name: "Reintentar" });
    const add = screen.getByRole("button", { name: "Agregar a mi día" });
    expect(add).toBeDisabled();
    expect(screen.queryByTestId("my-day-widgets-empty")).toBeNull();

    fireEvent.click(retry);
    expect(await screen.findByTestId("my-day-widgets-empty")).toBeVisible();
    expect(add).toBeEnabled();
    expect(preferences.saveMyDayWidgets).not.toHaveBeenCalled();
  });

  it("renders a summary widget with server totals and groups", async () => {
    render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={
          createPreferences([
            {
              id: "w_contracts1",
              apiBasePath: "/v1/studio/0",
              collection: "contracts",
              kind: "summary",
            },
          ]) as never
        }
      />,
    );

    const card = await screen.findByTestId("my-day-widget-w_contracts1");
    await waitFor(() => expect(card).toHaveTextContent("42"));
    expect(card).toHaveTextContent("Vigente");
    expect(card).toHaveTextContent("Vencida");
    expect(
      screen.getByRole("link", { name: "Ver Contratos completa" }),
    ).toHaveAttribute("href", "/studio?tenantId=0&object=contracts");
  });

  it("renders an items widget with recent records", async () => {
    render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={
          createPreferences([
            {
              id: "w_contracts2",
              apiBasePath: "/v1/studio/0",
              collection: "contracts",
              kind: "items",
            },
          ]) as never
        }
      />,
    );

    const card = await screen.findByTestId("my-day-widget-w_contracts2");
    await waitFor(() => expect(card).toHaveTextContent("POL-001"));
    expect(card).toHaveTextContent("POL-002");
  });

  it("renders a chart widget with bars per status", async () => {
    render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={
          createPreferences([
            {
              id: "w_contracts3",
              apiBasePath: "/v1/studio/0",
              collection: "contracts",
              kind: "chart",
            },
          ]) as never
        }
      />,
    );

    const card = await screen.findByTestId("my-day-widget-w_contracts3");
    await waitFor(() =>
      expect(
        card.querySelector('[aria-label="Vigente: 40"]'),
      ).toBeInTheDocument(),
    );
    expect(card).toHaveTextContent("Vencida");
  });

  it("renders an actions widget with overdue and coming items", async () => {
    render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={
          createPreferences([
            {
              id: "w_contracts4",
              apiBasePath: "/v1/studio/0",
              collection: "contracts",
              kind: "actions",
            },
          ]) as never
        }
      />,
    );

    const card = await screen.findByTestId("my-day-widget-w_contracts4");
    await waitFor(() => expect(card).toHaveTextContent("1 vencido"));
    expect(card).toHaveTextContent("POL-001");
    expect(card).toHaveTextContent("POL-002");
    expect(card).toHaveTextContent("Vencido");
    expect(card).toHaveTextContent("Esta semana");
  });

  it("prevents adding incompatible CRM widgets while allowing a summary", async () => {
    const [object] = objectsPayload.data;
    const apiClient = createApiClient({
      data: [
        {
          ...object,
          name: "salesforce_contacts",
          label: "Contactos",
          config: {
            ...object.config,
            studio: {
              collection: { kind: "crm", sourceId: "salesforce" },
            },
          },
        },
      ],
    });
    const preferences = createPreferences();
    render(
      <MyDayWidgetsSection
        apiClient={apiClient as never}
        userPreferences={preferences as never}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Agregar tu primer widget" }),
    );
    const collection = screen.getByRole("combobox", { name: "Colección" });
    await waitFor(() => expect(collection).toBeEnabled());
    fireEvent.keyDown(collection, { key: "Enter" });
    const contactOption = await screen.findByRole("option", {
      name: "Contactos",
    });
    fireEvent.keyDown(contactOption, { key: "Enter" });

    const kind = screen.getByRole("combobox", { name: "Mostrar como" });
    const add = screen.getByRole("button", { name: "Agregar a mi día" });
    for (const [name, reason] of [
      [
        "Gráfica: barras por estado",
        "Esta fuente no admite gráficos por estado.",
      ],
      [
        "Acciones: vencidos y por vencer",
        "Esta fuente no permite ordenar los registros por vencimiento.",
      ],
    ]) {
      fireEvent.keyDown(kind, { key: "Enter" });
      fireEvent.keyDown(await screen.findByRole("option", { name }), {
        key: "Enter",
      });
      expect(await screen.findByText(reason)).toBeVisible();
      expect(add).toBeDisabled();
    }

    fireEvent.keyDown(kind, { key: "Enter" });
    fireEvent.keyDown(
      await screen.findByRole("option", {
        name: "Resumen: total y conteo por estado",
      }),
      { key: "Enter" },
    );
    expect(add).toBeEnabled();
    expect(preferences.saveMyDayWidgets).not.toHaveBeenCalled();
  });

  it("keeps record reads stable when saving and syncing a new widget order", async () => {
    const user = userEvent.setup();
    const widgetA = {
      id: "w_a",
      title: "Widget A",
      apiBasePath: "/v1/studio/0",
      collection: "contracts",
      kind: "items",
    };
    const widgetB = {
      id: "w_b",
      title: "Widget B",
      apiBasePath: "/v1/studio/0",
      collection: "contracts",
      kind: "summary",
    };
    const preferences = createPreferences([widgetA, widgetB]);
    preferences.saveMyDayWidgets.mockImplementation(async (layout) => {
      preferences.getMyDayWidgets.mockResolvedValue(layout);
      return layout;
    });
    const apiClient = createApiClient();
    const recordReadCount = () =>
      apiClient.get.mock.calls.filter(([path]) =>
        path.includes("/api/records/"),
      ).length;
    const read = apiClient.get.getMockImplementation()!;
    let summarySignal: RequestInit["signal"];
    let finishSummary!: () => void;
    const pendingSummary = new Promise<void>((resolve) => {
      finishSummary = resolve;
    });
    apiClient.get.mockImplementation(async (path, init?: RequestInit) => {
      if (path.includes("/summary") && !summarySignal) {
        summarySignal = init?.signal;
        await pendingSummary;
      }
      return read(path);
    });
    render(
      <MyDayWidgetsSection
        apiClient={apiClient as never}
        userPreferences={preferences as never}
      />,
    );

    const first = await screen.findByTestId("my-day-widget-w_a");
    const second = await screen.findByTestId("my-day-widget-w_b");
    await waitFor(() => {
      expect(first).toHaveTextContent("POL-001");
      expect(summarySignal?.aborted).toBe(false);
    });
    expect(second).not.toHaveTextContent("Vigente");
    expect(
      apiClient.get.mock.calls.filter(([path]) =>
        path.endsWith("/api/objects"),
      ),
    ).toHaveLength(1);
    const readsBeforeMove = apiClient.get.mock.calls.length;
    expect(recordReadCount()).toBe(3);
    await user.click(
      screen.getByRole("button", { name: "Opciones del widget Widget A" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Mover después" }));

    await waitFor(() =>
      expect(preferences.saveMyDayWidgets).toHaveBeenCalledWith({
        version: 1,
        widgets: [
          expect.objectContaining({ id: "w_b" }),
          expect.objectContaining({ id: "w_a" }),
        ],
      }),
    );
    await waitFor(() =>
      expect(second.compareDocumentPosition(first)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    );
    expect(recordReadCount()).toBe(3);
    expect(apiClient.get).toHaveBeenCalledTimes(readsBeforeMove);
    expect(summarySignal?.aborted).toBe(false);

    const accountSubscription = subscribe.mock.calls
      .filter(([options]) => options.topics.includes("account"))
      .at(-1)?.[0];
    expect(accountSubscription).toBeDefined();
    act(() =>
      accountSubscription?.onEvent({
        topic: "account",
        type: "updated",
        collection: "preferences",
      }),
    );
    const refresh = screen.getByRole("button", { name: "Actualizar" });
    await waitFor(() => {
      expect(preferences.getMyDayWidgets).toHaveBeenCalledTimes(2);
      expect(refresh).toBeEnabled();
    });
    expect(apiClient.get).toHaveBeenCalledTimes(readsBeforeMove);
    expect(summarySignal?.aborted).toBe(false);
    await act(async () => finishSummary());
    expect(second).toHaveTextContent("Vigente");

    await user.click(refresh);
    await waitFor(() => expect(recordReadCount()).toBe(6));
    expect(apiClient.get).toHaveBeenCalledTimes(readsBeforeMove + 4);
    expect(preferences.getMyDayWidgets).toHaveBeenCalledTimes(3);
  });

  it("removes a widget and persists the empty layout", async () => {
    const user = userEvent.setup();
    const preferences = createPreferences([
      {
        id: "w_contracts1",
        apiBasePath: "/v1/studio/0",
        collection: "contracts",
        kind: "summary",
      },
    ]);
    render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={preferences as never}
      />,
    );

    await screen.findByTestId("my-day-widget-w_contracts1");
    const optionsButton = await screen.findByRole("button", {
      name: "Opciones del widget Contratos",
    });
    await user.click(optionsButton);
    await user.click(screen.getByRole("menuitem", { name: "Quitar widget" }));

    await waitFor(() =>
      expect(preferences.saveMyDayWidgets).toHaveBeenCalledWith({
        version: 1,
        widgets: [],
      }),
    );
    expect(await screen.findByTestId("my-day-widgets-empty")).toBeVisible();
  });

  it("renders the agenda system widget with a drag handle", async () => {
    const preferences = createPreferences([{ id: "agenda", kind: "agenda" }]);
    render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={preferences as never}
        personalIntegrations={
          {
            listConnections: async () => [],
            listEvents: async () => [],
            createCalendarEvent: async () => {
              throw new Error("not used");
            },
          } as never
        }
      />,
    );

    const card = await screen.findByTestId("my-day-widget-agenda");
    expect(card).toHaveTextContent("Agenda");
    expect(
      screen.getByRole("button", { name: "Arrastrar widget Agenda" }),
    ).toBeVisible();
  });

  it("removes the agenda widget and persists the layout", async () => {
    const user = userEvent.setup();
    const preferences = createPreferences([{ id: "agenda", kind: "agenda" }]);
    render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={preferences as never}
      />,
    );

    await screen.findByTestId("my-day-widget-agenda");
    await user.click(
      screen.getByRole("button", { name: "Opciones del widget Agenda" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Quitar widget" }));

    await waitFor(() =>
      expect(preferences.saveMyDayWidgets).toHaveBeenCalledWith({
        version: 1,
        widgets: [],
      }),
    );
  });

  it("shows the calendar connect notice once and keeps it dismissed", async () => {
    const user = userEvent.setup();
    const integrations = {
      listConnections: async () => [],
      listEvents: async () => [],
      createCalendarEvent: async () => {
        throw new Error("not used");
      },
    };
    const { unmount } = render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={createPreferences() as never}
        personalIntegrations={integrations as never}
      />,
    );

    const notice = await screen.findByRole("alert", {
      name: "Conecta Google Calendar u Outlook desde Mi cuenta → Mis conexiones.",
    });
    expect(notice).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Cerrar aviso" }));
    expect(
      screen.queryByRole("alert", {
        name: "Conecta Google Calendar u Outlook desde Mi cuenta → Mis conexiones.",
      }),
    ).not.toBeInTheDocument();
    expect(localStorage.getItem(CALENDAR_CONNECT_NOTICE_KEY)).toBe("1");

    // It does not reappear on refresh or on a new visit.
    await user.click(screen.getByRole("button", { name: "Actualizar" }));
    expect(
      screen.queryByRole("alert", {
        name: "Conecta Google Calendar u Outlook desde Mi cuenta → Mis conexiones.",
      }),
    ).not.toBeInTheDocument();
    unmount();

    render(
      <MyDayWidgetsSection
        apiClient={createApiClient() as never}
        userPreferences={createPreferences() as never}
        personalIntegrations={integrations as never}
      />,
    );
    await screen.findByTestId("my-day-widgets-empty");
    expect(
      screen.queryByRole("alert", {
        name: "Conecta Google Calendar u Outlook desde Mi cuenta → Mis conexiones.",
      }),
    ).not.toBeInTheDocument();
  });
});
