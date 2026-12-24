import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { render } from "../studio-engine/test/locale-test-render";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import type { AppServices } from "@/app-services";
import { ApiClientError } from "@/api/api-client";
import { MyDayPage } from "./my-day-page";

beforeEach(() => vi.setSystemTime(new Date("2026-01-03T12:00:00Z")));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function createServices(
  connected: Array<"google_calendar" | "outlook"> = ["outlook"],
) {
  const events = {
    google_calendar: [
      {
        id: "google-event-1",
        title: "Revisar renovación en Google",
        startsAt: "2026-01-03T14:00:00.000Z",
        endsAt: "2026-01-03T14:30:00.000Z",
        webLink:
          "https://calendar.google.com/calendar/event?eid=google-event-1",
      },
    ],
    outlook: [
      {
        id: "outlook-event-1",
        title: "Revisar renovación",
        startsAt: "2026-01-03T14:00:00.000Z",
        endsAt: "2026-01-03T14:30:00.000Z",
        webLink: "https://outlook.office.com/calendar/item/outlook-event-1",
      },
    ],
  } as const;

  return {
    personalIntegrations: {
      listConnections: vi.fn().mockResolvedValue(
        connected.map((provider) => ({
          id: `${provider}-connection`,
          provider,
          status: "connected",
          externalAccountLabel: null,
          scopes: [],
          lastValidatedAt: "2026-01-03T00:00:00.000Z",
          createdAt: "2026-01-03T00:00:00.000Z",
          updatedAt: "2026-01-03T00:00:00.000Z",
        })),
      ),
      listEvents: vi
        .fn()
        .mockImplementation(({ provider }) =>
          Promise.resolve(events[provider as keyof typeof events]),
        ),
      createCalendarEvent: vi.fn().mockImplementation(({ provider }) =>
        Promise.resolve({
          id: `${provider}-event-2`,
          title: "Preparar propuesta",
          startsAt: "2026-01-03T15:00:00.000Z",
          endsAt: "2026-01-03T15:30:00.000Z",
          webLink:
            provider === "google_calendar"
              ? "https://calendar.google.com/calendar/event?eid=google-event-2"
              : "https://outlook.office.com/calendar/item/outlook-event-2",
        }),
      ),
    },
  } as unknown as Pick<AppServices, "personalIntegrations">;
}

describe("MyDayPage", () => {
  const booking = {
    id: "00000000-0000-4000-8000-000000000001",
    tenantId: 23,
    tenantSlug: "centro-medico",
    tenantName: "Centro Médico",
    serviceName: "Consulta general",
    professionalName: "Dra. Luna",
    customerName: "Ana Pérez",
    customerEmail: "ana@example.test",
    startsAt: "2026-01-03T14:00:00.000Z",
    endsAt: "2026-01-03T14:30:00.000Z",
    timeZone: "America/Bogota",
    status: "confirmed" as const,
    version: 2,
    externalEvent: null,
  };

  it("refreshes the calendar once from the single action on the dashboard", async () => {
    const services = createServices();
    render(<MyDayPage services={services} />);
    expect(await screen.findByText("Revisar renovación")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Agregar a mi día" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Sincronizar|Actualizar agenda/ }),
    ).toBeNull();
    const events = vi.mocked(services.personalIntegrations.listEvents);
    events.mockClear();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Actualizar" }));
    await waitFor(() => expect(events).toHaveBeenCalledOnce());
  });

  it("gives people without a calendar a direct next step before asking them to fill out a task", async () => {
    render(<MyDayPage services={createServices([])} />);
    expect(
      await screen.findByRole("link", { name: "Conectar un calendario" }),
    ).toHaveAttribute("href", "#/my-integrations?tab=connections");
    expect(screen.queryByLabelText("Tarea")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Crear tarea" }),
    ).not.toBeInTheDocument();
  });

  it("shows native bookings without OAuth and opens their customer details", async () => {
    const services = createServices([]);
    const client = services.personalIntegrations as unknown as {
      listBookingAgenda: Mock;
    };
    client.listBookingAgenda = vi.fn().mockResolvedValue([booking]);

    render(<MyDayPage services={services} />);

    const event = await screen.findByRole("button", {
      name: /Consulta general · Ana Pérez/,
    });
    expect(event).toHaveTextContent("Centro Médico");
    await userEvent.setup().click(event);
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "ana@example.test",
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("Dra. Luna");
    expect(
      within(screen.getByRole("dialog")).queryByRole("link", {
        name: "Abrir reservas en la organización",
      }),
    ).not.toBeInTheDocument();
  });

  it("keeps a native booking visible in day, week, and month calendar views", async () => {
    const user = userEvent.setup();
    const services = createServices([]);
    const client = services.personalIntegrations as unknown as {
      listBookingAgenda: Mock;
    };
    client.listBookingAgenda = vi.fn().mockResolvedValue([booking]);
    render(<MyDayPage services={services} />);

    expect(
      await screen.findByRole("button", {
        name: /Consulta general · Ana Pérez/,
      }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Semana" }));
    expect(
      await screen.findByRole("button", {
        name: /Consulta general · Ana Pérez/,
      }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Mes" }));
    expect(
      await screen.findByRole("button", {
        name: /Consulta general · Ana Pérez/,
      }),
    ).toBeVisible();
  });

  it("deduplicates only an exact provider event and keeps unrelated matching rows", async () => {
    const services = createServices(["google_calendar"]);
    const client = services.personalIntegrations as unknown as {
      listBookingAgenda: Mock;
      listEvents: Mock;
    };
    client.listBookingAgenda = vi.fn().mockResolvedValue([
      {
        ...booking,
        externalEvent: { provider: "google_calendar", id: "linked" },
      },
    ]);
    client.listEvents.mockResolvedValue([
      {
        id: "linked",
        title: "OAuth linked",
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        webLink: null,
      },
      {
        id: "independent",
        title: "Consulta general · Ana Pérez",
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        webLink: null,
      },
    ]);

    render(<MyDayPage services={services} />);

    expect(
      await screen.findAllByRole("button", {
        name: /Consulta general · Ana Pérez/,
      }),
    ).toHaveLength(2);
    expect(screen.queryByText("OAuth linked")).not.toBeInTheDocument();
  });

  it("updates open booking details after refresh and closes them after cancellation", async () => {
    const user = userEvent.setup();
    const services = createServices([]);
    const client = services.personalIntegrations as unknown as {
      listBookingAgenda: Mock;
    };
    client.listBookingAgenda = vi
      .fn()
      .mockResolvedValueOnce([booking])
      .mockResolvedValueOnce([
        {
          ...booking,
          customerEmail: "updated@example.test",
          startsAt: "2026-01-03T16:00:00.000Z",
          endsAt: "2026-01-03T16:45:00.000Z",
          version: 3,
        },
      ])
      .mockResolvedValueOnce([]);
    render(<MyDayPage services={services} />);
    await user.click(
      await screen.findByRole("button", {
        name: /Consulta general · Ana Pérez/,
      }),
    );
    expect(await screen.findByText(/ana@example.test/)).toBeVisible();

    act(() => window.dispatchEvent(new Event("focus")));
    expect(await screen.findByText(/updated@example.test/)).toBeVisible();
    const updatedStartsAt = new Date("2026-01-03T16:00:00.000Z");
    expect(screen.getByRole("dialog")).toHaveTextContent(
      updatedStartsAt.toLocaleString("es-CO"),
    );

    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("shows events from every connected calendar", async () => {
    const services = createServices(["google_calendar", "outlook"]);

    render(<MyDayPage services={services} />);

    expect(
      await screen.findByText("Revisar renovación en Google"),
    ).toBeVisible();
    expect(screen.getByText("Revisar renovación")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Ver en Google Calendar" }),
    ).toHaveAttribute(
      "href",
      "https://calendar.google.com/calendar/event?eid=google-event-1",
    );
    expect(
      screen.getByRole("link", { name: "Ver en Outlook" }),
    ).toHaveAttribute(
      "href",
      "https://outlook.office.com/calendar/item/outlook-event-1",
    );
  });

  it("merges a matching task from both calendars into one row with both logos", async () => {
    const user = userEvent.setup();
    const services = createServices(["google_calendar", "outlook"]);
    const listEvents = (
      services.personalIntegrations as unknown as { listEvents: Mock }
    ).listEvents;
    listEvents.mockImplementation(
      ({ provider }: { provider: "google_calendar" | "outlook" }) =>
        Promise.resolve(
          provider === "google_calendar"
            ? [
                {
                  id: "google-shared-event",
                  title: "Seguimiento Savia",
                  startsAt: "2026-01-03T16:00:00.000Z",
                  endsAt: "2026-01-03T16:30:00.000Z",
                  webLink:
                    "https://calendar.google.com/calendar/event?eid=google-shared-event",
                },
                {
                  id: "google-only-event",
                  title: "Solo Google",
                  startsAt: "2026-01-03T17:00:00.000Z",
                  endsAt: "2026-01-03T17:30:00.000Z",
                  webLink:
                    "https://calendar.google.com/calendar/event?eid=google-only-event",
                },
              ]
            : [
                {
                  id: "outlook-shared-event",
                  title: "Seguimiento Savia",
                  startsAt: "2026-01-03T16:00:00.0000000Z",
                  endsAt: "2026-01-03T16:30:00.0000000Z",
                  webLink:
                    "https://outlook.office.com/calendar/item/outlook-shared-event",
                },
                {
                  id: "outlook-only-event",
                  title: "Solo Outlook",
                  startsAt: "2026-01-03T17:00:00.000Z",
                  endsAt: "2026-01-03T17:30:00.000Z",
                  webLink:
                    "https://outlook.office.com/calendar/item/outlook-only-event",
                },
              ],
        ),
    );

    render(<MyDayPage services={services} />);

    const sharedTask = await screen.findByText("Seguimiento Savia");
    expect(screen.getAllByText("Seguimiento Savia")).toHaveLength(1);
    const sharedRow = sharedTask.closest("li");
    expect(sharedRow).not.toBeNull();
    expect(
      within(sharedRow as HTMLElement).getByRole("img", {
        name: "Logo de Google Calendar",
      }),
    ).toBeVisible();
    expect(
      within(sharedRow as HTMLElement).getByRole("img", {
        name: "Logo de Outlook",
      }),
    ).toBeVisible();
    const googleOnlyRow = screen.getByText("Solo Google").closest("li");
    expect(googleOnlyRow).not.toBeNull();
    expect(
      within(googleOnlyRow as HTMLElement).getByRole("img", {
        name: "Logo de Google Calendar",
      }),
    ).toBeVisible();
    expect(
      within(googleOnlyRow as HTMLElement).queryByRole("img", {
        name: "Logo de Outlook",
      }),
    ).not.toBeInTheDocument();
    expect(
      within(googleOnlyRow as HTMLElement).getByRole("link", {
        name: "Ver en Google Calendar",
      }),
    ).toHaveAttribute(
      "href",
      "https://calendar.google.com/calendar/event?eid=google-only-event",
    );

    const outlookOnlyRow = screen.getByText("Solo Outlook").closest("li");
    expect(outlookOnlyRow).not.toBeNull();
    expect(
      within(outlookOnlyRow as HTMLElement).getByRole("img", {
        name: "Logo de Outlook",
      }),
    ).toBeVisible();
    expect(
      within(outlookOnlyRow as HTMLElement).queryByRole("img", {
        name: "Logo de Google Calendar",
      }),
    ).not.toBeInTheDocument();

    const calendarChoice = within(sharedRow as HTMLElement).getByRole(
      "button",
      {
        name: "Ver en calendario",
      },
    );
    expect(calendarChoice).toHaveTextContent("Ver");
    await user.click(calendarChoice);
    expect(
      await screen.findByRole("menuitem", {
        name: "Abrir en Google Calendar",
      }),
    ).toHaveAttribute(
      "href",
      "https://calendar.google.com/calendar/event?eid=google-shared-event",
    );
    expect(
      screen.getByRole("menuitem", {
        name: "Abrir en Outlook",
      }),
    ).toHaveAttribute(
      "href",
      "https://outlook.office.com/calendar/item/outlook-shared-event",
    );
  });

  it("shows Outlook events for the day with an external calendar link", async () => {
    const services = createServices();

    render(<MyDayPage services={services} />);

    expect(
      await screen.findByRole("heading", { name: "Mi día" }),
    ).toBeVisible();
    expect(screen.getByText("Revisar renovación")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Ver en Outlook" }),
    ).toHaveAttribute(
      "href",
      "https://outlook.office.com/calendar/item/outlook-event-1",
    );
  });

  it("keeps available events when one connected calendar fails to sync", async () => {
    const services = createServices(["google_calendar", "outlook"]);
    const listEvents = (
      services.personalIntegrations as unknown as { listEvents: Mock }
    ).listEvents;
    listEvents.mockImplementation(
      ({ provider }: { provider: "google_calendar" | "outlook" }) =>
        provider === "google_calendar"
          ? Promise.resolve([
              {
                id: "google-event-1",
                title: "Revisar renovación en Google",
                startsAt: "2026-01-03T14:00:00.000Z",
                endsAt: "2026-01-03T14:30:00.000Z",
                webLink:
                  "https://calendar.google.com/calendar/event?eid=google-event-1",
              },
            ])
          : Promise.reject(
              new Error(
                "The personal integration request could not be completed",
              ),
            ),
    );

    render(<MyDayPage services={services} />);

    expect(
      await screen.findByText("Revisar renovación en Google"),
    ).toBeVisible();
    expect(screen.getByText("No se pudo sincronizar Outlook.")).toBeVisible();
  });

  it("requires an in-app confirmation before sending a task to calendars", async () => {
    const user = userEvent.setup();
    const services = createServices(["google_calendar", "outlook"]);
    const createCalendarEvent = (
      services.personalIntegrations as unknown as {
        createCalendarEvent: Mock;
      }
    ).createCalendarEvent;

    render(<MyDayPage services={services} />);
    await screen.findByText("Revisar renovación en Google");
    await user.type(screen.getByLabelText("Tarea"), "Preparar propuesta");
    await user.clear(screen.getByLabelText("Hora"));
    await user.type(screen.getByLabelText("Hora"), "10:00");
    await user.click(screen.getByRole("button", { name: "Crear tarea" }));

    const confirmation = await screen.findByRole("dialog", {
      name: "Confirmar tarea",
    });
    expect(confirmation).toHaveTextContent("Preparar propuesta");
    expect(createCalendarEvent).not.toHaveBeenCalled();

    await user.click(
      within(confirmation).getByRole("button", { name: "Confirmar creación" }),
    );
    await waitFor(() => expect(createCalendarEvent).toHaveBeenCalledTimes(2));
  });

  it("sends a confirmed task to every connected calendar", async () => {
    const user = userEvent.setup();
    const services = createServices(["google_calendar", "outlook"]);
    const createCalendarEvent = (
      services.personalIntegrations as unknown as {
        createCalendarEvent: Mock;
      }
    ).createCalendarEvent;
    render(<MyDayPage services={services} />);
    await screen.findByText("Revisar renovación en Google");
    await user.type(screen.getByLabelText("Tarea"), "Preparar propuesta");
    await user.clear(screen.getByLabelText("Hora"));
    await user.type(screen.getByLabelText("Hora"), "10:00");
    await user.click(screen.getByRole("button", { name: "Crear tarea" }));
    await user.click(
      await screen.findByRole("button", { name: "Confirmar creación" }),
    );

    await waitFor(() => expect(createCalendarEvent).toHaveBeenCalledTimes(2));
    expect(createCalendarEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        provider: "google_calendar",
        title: "Preparar propuesta",
      }),
    );
    expect(createCalendarEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        provider: "outlook",
        title: "Preparar propuesta",
      }),
    );
  });

  it("keeps the task created in one calendar when the other calendar fails", async () => {
    const user = userEvent.setup();
    const services = createServices(["google_calendar", "outlook"]);
    const createCalendarEvent = (
      services.personalIntegrations as unknown as {
        createCalendarEvent: Mock;
      }
    ).createCalendarEvent;
    createCalendarEvent.mockImplementation(
      ({ provider }: { provider: "google_calendar" | "outlook" }) =>
        provider === "google_calendar"
          ? Promise.resolve({
              id: "google-event-2",
              title: "Preparar propuesta",
              startsAt: "2026-01-03T15:00:00.000Z",
              endsAt: "2026-01-03T15:30:00.000Z",
              webLink:
                "https://calendar.google.com/calendar/event?eid=google-event-2",
            })
          : Promise.reject(new Error("calendar unavailable")),
    );
    render(<MyDayPage services={services} />);
    await screen.findByText("Revisar renovación en Google");
    await user.type(screen.getByLabelText("Tarea"), "Preparar propuesta");
    await user.clear(screen.getByLabelText("Hora"));
    await user.type(screen.getByLabelText("Hora"), "10:00");
    await user.click(screen.getByRole("button", { name: "Crear tarea" }));
    await user.click(
      await screen.findByRole("button", { name: "Confirmar creación" }),
    );

    const retryDialog = await screen.findByRole("dialog");
    expect(within(retryDialog).getByRole("alert")).toHaveTextContent(
      "La tarea quedó creada en Google Calendar. No se pudo crear en Outlook.",
    );
    expect(screen.getByText("Preparar propuesta")).toBeVisible();
  });

  it("retries only a failed calendar with the same task request id", async () => {
    const user = userEvent.setup();
    const services = createServices(["google_calendar", "outlook"]);
    const createCalendarEvent = (
      services.personalIntegrations as unknown as {
        createCalendarEvent: Mock;
      }
    ).createCalendarEvent;
    createCalendarEvent
      .mockResolvedValueOnce({
        id: "google-event-2",
        title: "Preparar propuesta",
        startsAt: "2026-01-03T15:00:00.000Z",
        endsAt: "2026-01-03T15:30:00.000Z",
        webLink:
          "https://calendar.google.com/calendar/event?eid=google-event-2",
      })
      .mockRejectedValueOnce(new Error("calendar unavailable"))
      .mockRejectedValueOnce(new Error("still unavailable"))
      .mockResolvedValueOnce({
        id: "outlook-event-2",
        title: "Preparar propuesta",
        startsAt: "2026-01-03T15:00:00.000Z",
        endsAt: "2026-01-03T15:30:00.000Z",
        webLink: "https://outlook.office.com/calendar/item/outlook-event-2",
      });

    render(<MyDayPage services={services} />);
    await screen.findByText("Revisar renovación en Google");
    await user.type(screen.getByLabelText("Tarea"), "Preparar propuesta");
    await user.clear(screen.getByLabelText("Hora"));
    await user.type(screen.getByLabelText("Hora"), "10:00");
    await user.click(screen.getByRole("button", { name: "Crear tarea" }));
    await user.click(
      await screen.findByRole("button", { name: "Confirmar creación" }),
    );

    const retryDialog = await screen.findByRole("dialog");
    expect(within(retryDialog).getByRole("alert")).toHaveTextContent(
      "La tarea quedó creada en Google Calendar. No se pudo crear en Outlook.",
    );
    expect(retryDialog).toBeVisible();
    expect(within(retryDialog).getByRole("alert")).toHaveTextContent(
      "No se pudo crear en Outlook",
    );
    expect(retryDialog).toHaveTextContent("Google Calendar");
    await user.click(
      screen.getByRole("button", { name: "Confirmar creación" }),
    );

    await waitFor(() => expect(createCalendarEvent).toHaveBeenCalledTimes(3));
    expect(within(retryDialog).getByRole("alert")).toHaveTextContent(
      "La tarea quedó creada en Google Calendar. No se pudo crear en Outlook.",
    );
    await user.click(
      screen.getByRole("button", { name: "Confirmar creación" }),
    );

    await waitFor(() => expect(createCalendarEvent).toHaveBeenCalledTimes(4));
    expect(
      createCalendarEvent.mock.calls.map(([input]) => input.provider),
    ).toEqual(["google_calendar", "outlook", "outlook", "outlook"]);
    const requestIds = createCalendarEvent.mock.calls.map(
      ([input]) => input.requestId,
    );
    expect(requestIds[0]).toMatch(/^[0-9a-f-]{36}$/i);
    expect(requestIds).toEqual([
      requestIds[0],
      requestIds[0],
      requestIds[0],
      requestIds[0],
    ]);
    expect(
      await screen.findByText(
        "La tarea quedó creada en Google Calendar y Outlook.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the request id when a calendar create response is lost", async () => {
    const user = userEvent.setup();
    const services = createServices();
    const createCalendarEvent = (
      services.personalIntegrations as unknown as {
        createCalendarEvent: Mock;
      }
    ).createCalendarEvent;
    createCalendarEvent
      .mockRejectedValueOnce(new Error("Connection lost after save"))
      .mockResolvedValueOnce({
        id: "outlook-event-2",
        title: "Preparar propuesta",
        startsAt: "2026-01-03T15:00:00.000Z",
        endsAt: "2026-01-03T15:30:00.000Z",
        webLink: "https://outlook.office.com/calendar/item/outlook-event-2",
      });

    render(<MyDayPage services={services} />);
    await screen.findByText("Revisar renovación");
    await user.type(screen.getByLabelText("Tarea"), "Preparar propuesta");
    await user.clear(screen.getByLabelText("Hora"));
    await user.type(screen.getByLabelText("Hora"), "10:00");
    await user.click(screen.getByRole("button", { name: "Crear tarea" }));
    await user.click(
      await screen.findByRole("button", { name: "Confirmar creación" }),
    );

    const retryDialog = await screen.findByRole("dialog");
    expect(retryDialog).toBeVisible();
    expect(within(retryDialog).getByRole("alert")).toHaveTextContent(
      "No pudimos crear la tarea",
    );
    await user.click(
      screen.getByRole("button", { name: "Confirmar creación" }),
    );

    await waitFor(() => expect(createCalendarEvent).toHaveBeenCalledTimes(2));
    expect(createCalendarEvent.mock.calls[0][0].requestId).toMatch(
      /^[0-9a-f-]{36}$/i,
    );
    expect(createCalendarEvent.mock.calls[1][0].requestId).toBe(
      createCalendarEvent.mock.calls[0][0].requestId,
    );
  });

  it("keeps an unaffected failed destination retryable after another connection changes", async () => {
    const user = userEvent.setup();
    const services = createServices(["google_calendar", "outlook"]);
    const client = services.personalIntegrations as unknown as {
      listConnections: Mock;
      createCalendarEvent: Mock;
    };
    const originalConnections = [
      {
        id: "google_calendar-connection",
        provider: "google_calendar",
        status: "connected",
        updatedAt: "2026-01-03T00:00:00.000Z",
      },
      {
        id: "outlook-connection",
        provider: "outlook",
        status: "connected",
        updatedAt: "2026-01-03T00:00:00.000Z",
      },
    ];
    let currentConnections = originalConnections;
    client.listConnections.mockImplementation(() =>
      Promise.resolve(currentConnections),
    );
    let outlookCalls = 0;
    client.createCalendarEvent.mockImplementation(
      ({ provider }: { provider: "google_calendar" | "outlook" }) => {
        if (provider === "google_calendar") {
          currentConnections = [
            {
              ...originalConnections[0],
              updatedAt: "2026-01-03T01:00:00.000Z",
            },
            originalConnections[1],
          ];
          throw new ApiClientError(
            409,
            "PERSONAL_INTEGRATION_CONNECTION_CHANGED",
            "The calendar connection changed",
          );
        }
        outlookCalls += 1;
        if (outlookCalls === 1) throw new Error("Connection lost after save");
        return Promise.resolve({
          id: "outlook-event-2",
          title: "Preparar propuesta",
          startsAt: "2026-01-03T15:00:00.000Z",
          endsAt: "2026-01-03T15:30:00.000Z",
          webLink: "https://outlook.office.com/calendar/item/outlook-event-2",
        });
      },
    );

    render(<MyDayPage services={services} />);
    await screen.findByText("Revisar renovación en Google");
    await user.type(screen.getByLabelText("Tarea"), "Preparar propuesta");
    await user.clear(screen.getByLabelText("Hora"));
    await user.type(screen.getByLabelText("Hora"), "10:00");
    await user.click(screen.getByRole("button", { name: "Crear tarea" }));
    await user.click(
      await screen.findByRole("button", { name: "Confirmar creación" }),
    );

    const retryDialog = await screen.findByRole("dialog");
    expect(within(retryDialog).getByRole("alert")).toHaveTextContent(
      "No se pudo crear la tarea en Outlook. Cambió una conexión del calendario. Revisa tu agenda antes de volver a intentar.",
    );
    expect(retryDialog).toHaveTextContent("Outlook");
    expect(retryDialog).not.toHaveTextContent(/Google Calendar y Outlook/);

    await user.click(
      screen.getByRole("button", { name: "Confirmar creación" }),
    );
    await waitFor(() =>
      expect(client.createCalendarEvent).toHaveBeenCalledTimes(3),
    );
    expect(
      client.createCalendarEvent.mock.calls.map(([input]) => input.provider),
    ).toEqual(["google_calendar", "outlook", "outlook"]);
    expect(client.createCalendarEvent.mock.calls[2][0].requestId).toBe(
      client.createCalendarEvent.mock.calls[0][0].requestId,
    );
    expect(
      await screen.findByText("La tarea quedó creada en Outlook."),
    ).toBeVisible();
  });

  it("adds a task after the user confirms it in Savia", async () => {
    const user = userEvent.setup();
    const services = createServices();

    render(<MyDayPage services={services} />);
    await screen.findByRole("heading", { name: "Mi día" });
    await user.type(screen.getByLabelText("Tarea"), "Preparar propuesta");
    await user.clear(screen.getByLabelText("Hora"));
    await user.type(screen.getByLabelText("Hora"), "10:00");
    await user.click(screen.getByRole("button", { name: "Crear tarea" }));
    await user.click(
      await screen.findByRole("button", { name: "Confirmar creación" }),
    );
    await waitFor(() =>
      expect(screen.getByText("Preparar propuesta")).toBeVisible(),
    );
    const createdTask = screen.getByText("Preparar propuesta").closest("li");
    expect(createdTask).not.toBeNull();
    expect(
      within(createdTask as HTMLElement).getByRole("link", {
        name: "Ver en Outlook",
      }),
    ).toHaveAttribute(
      "href",
      "https://outlook.office.com/calendar/item/outlook-event-2",
    );
  });
});
