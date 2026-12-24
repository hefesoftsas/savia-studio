import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { render } from "../studio-engine/test/locale-test-render";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AgendaWidgetBody,
  useMyDayAgenda,
  type PersonalIntegrationsLike,
} from "./agenda-widget";
import type {
  CalendarSourcesClient,
  PersonalCalendarEvent,
} from "@/api/personal-integrations-client";
import { ApiClientError } from "@/api/api-client";
import type {
  CalendarOccurrence,
  CalendarSource,
} from "@savia/studio-shared/calendar-contracts";
import { tenantBookingsLink } from "./calendar-view";
import type { WorkspaceCalendar } from "./calendar-view";

const source: CalendarSource = {
  id: "team",
  kind: "import",
  name: "Equipo",
  color: "violet",
  visible: true,
  timeZone: "UTC",
  hostname: null,
  lastSyncedAt: null,
  createdAt: "2026-10-01",
  updatedAt: "2026-10-01",
};
function service(count = 1) {
  const events: CalendarOccurrence[] = Array.from(
    { length: count },
    (_, i) => ({
      id: `event-${i}`,
      sourceId: "team",
      title: `Reunión ${i + 1}`,
      startsAt: "2026-10-03",
      endsAt: "2026-10-04",
      allDay: true,
      timeZone: "UTC",
      webLink: null,
    }),
  );
  return {
    listConnections: vi.fn(async () => []),
    listEvents: vi.fn(async () => []),
    createCalendarEvent: vi.fn(),
    deleteCalendarEvent: vi.fn(async () => {}),
    listCalendarSources: vi.fn(async () => [source]),
    listCalendarSourceEvents: vi.fn(async () => ({
      data: events,
      stale: false,
      error: null,
      lastSyncedAt: null,
    })),
    getCalendarPreferences: vi.fn(async () => ({
      google_calendar: true,
      outlook: true,
    })),
    saveCalendarPreferences: vi.fn(),
    createCalendarSource: vi.fn(async () => source),
    updateCalendarSource: vi.fn(async (_id, input) => ({
      ...source,
      ...input,
    })),
    deleteCalendarSource: vi.fn(async () => {}),
    refreshCalendarSource: vi.fn(async () => source),
  } as PersonalIntegrationsLike & CalendarSourcesClient;
}
function Harness({
  client,
  selectedDay = new Date(2026, 9, 3),
  workspace,
}: {
  client: PersonalIntegrationsLike & CalendarSourcesClient;
  selectedDay?: Date;
  workspace?: WorkspaceCalendar;
}) {
  const agenda = useMyDayAgenda(client);
  useEffect(() => agenda.setSelectedDay(selectedDay), []);
  return (
    <>
      <AgendaWidgetBody agenda={agenda} workspace={workspace} />
      <p data-testid="agenda-feedback">{agenda.feedback}</p>
    </>
  );
}
beforeEach(() => {
  // The fixture selects October 3; keep "today" independent of the CI clock.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 3, 12));
});
afterEach(async () => {
  cleanup();
  // Let Radix restore focus before the test runner tears down the DOM.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  window.dispatchEvent(new Event("savia:session-cleared"));
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe("My Day calendar views", () => {
  it("renders generic workspace events and opens their host editor", async () => {
    const client = service(0);
    const onEdit = vi.fn();
    const workspace: WorkspaceCalendar = {
      sourceId: "plugin-calendar:example.calendar:events",
      label: "Workspace calendar",
      events: [
        {
          id: "record-1",
          sourceId: "plugin-calendar:example.calendar:events",
          title: "Workspace event",
          startsAt: "2026-10-03",
          endsAt: "2026-10-04",
          allDay: true,
          timeZone: "UTC",
          webLink: null,
        },
      ],
      onEdit,
    };
    render(<Harness client={client} workspace={workspace} />);

    const view = await screen.findByRole("group", {
      name: "Vista del calendario",
    });
    expect(within(view).getByRole("button", { name: "Día" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: /Workspace event/ }),
    );
    expect(onEdit).toHaveBeenCalledWith("record-1");
  });

  it("orders provider events by their actual start across UTC offsets", async () => {
    const client = service(0);
    vi.mocked(client.listConnections).mockResolvedValue([
      { status: "connected", provider: "google_calendar" },
      { status: "connected", provider: "outlook" },
    ]);
    const first = new Date(2026, 9, 3, 9);
    const second = new Date(2026, 9, 3, 10);
    const withEastOffset = (instant: Date) =>
      new Date(instant.getTime() + 5 * 3_600_000)
        .toISOString()
        .replace(/Z$/, "+05:00");
    vi.mocked(client.listEvents).mockImplementation(async ({ provider }) =>
      provider === "google_calendar"
        ? [
            {
              id: "earlier",
              title: "Earlier meeting",
              startsAt: withEastOffset(first),
              endsAt: withEastOffset(new Date(first.getTime() + 30 * 60_000)),
              webLink: null,
            },
          ]
        : [
            {
              id: "later",
              title: "Later meeting",
              startsAt: second.toISOString(),
              endsAt: new Date(second.getTime() + 30 * 60_000).toISOString(),
              webLink: null,
            },
          ],
    );
    render(<Harness client={client} />);

    const earlier = await screen.findByRole("button", {
      name: /^Earlier meeting,/,
    });
    const later = await screen.findByRole("button", {
      name: /^Later meeting,/,
    });
    expect(
      earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
  it("renders a date-only provider event as all day in the legacy agenda", async () => {
    const client = service(0);
    delete client.deleteCalendarEvent;
    vi.mocked(client.listConnections).mockResolvedValue([
      { status: "connected", provider: "google_calendar" },
    ]);
    vi.mocked(client.listEvents).mockResolvedValue([
      {
        id: "date-only",
        title: "Calendar conference",
        startsAt: "2026-10-03",
        endsAt: "2026-10-04",
        webLink: "https://calendar.google.com/calendar/event?eid=conference",
      },
    ]);
    render(<Harness client={client} />);

    const event = (await screen.findByText("Calendar conference")).closest(
      "li",
    )!;
    expect(within(event).getByText("Todo el día")).toBeVisible();
    expect(within(event).queryByText(/^Hasta /)).not.toBeInTheDocument();
  });
  it.each(["0000", "0050"])(
    "keeps imported all-day detail dates in Gregorian year %s",
    async (year) => {
      const user = userEvent.setup();
      const client = service(0);
      const date = new Date(`${year}-02-28T00:00:00`);
      vi.mocked(client.listCalendarSourceEvents).mockResolvedValue({
        data: [
          {
            id: `early-${year}`,
            sourceId: "team",
            title: "Evento histórico",
            startsAt: `${year}-02-28`,
            endsAt: `${year}-03-02`,
            allDay: true,
            timeZone: "UTC",
            webLink: null,
          },
        ],
        stale: false,
        error: null,
        lastSyncedAt: null,
      });
      render(<Harness client={client} selectedDay={date} />);

      await user.click(
        await screen.findByRole("button", { name: /Evento histórico/ }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "Evento histórico",
      });
      const format = (date: Date) =>
        date.toLocaleDateString("es-CO", {
          day: "numeric",
          month: "long",
          year: "numeric",
          era: year === "0000" ? "short" : undefined,
        });
      expect(dialog).toHaveTextContent(
        `${format(date)} – ${format(new Date(`${year}-03-01T00:00:00`))}`,
      );
    },
  );

  it.each(["confirmation", "pending delete"])(
    "clears a %s when the account changes but the event ID stays the same",
    async (stage) => {
      const user = userEvent.setup();
      const client = service(0);
      const connection = {
        id: "same-connection-id",
        status: "connected",
        provider: "google_calendar",
        updatedAt: "2026-10-03T10:00:00.000Z",
      };
      const event = {
        id: "same-event-id",
        title: "Previous account event",
        startsAt: "2026-10-03T14:00:00.000Z",
        endsAt: "2026-10-03T14:30:00.000Z",
        webLink: null,
      };
      vi.mocked(client.listConnections).mockResolvedValue([connection]);
      vi.mocked(client.listEvents).mockResolvedValue([event]);
      let finishDelete!: () => void;
      const pending = new Promise<void>((resolve) => {
        finishDelete = resolve;
      });
      vi.mocked(client.deleteCalendarEvent!).mockReturnValueOnce(pending);
      render(<Harness client={client} />);

      await user.click(
        await screen.findByRole("button", { name: /^Previous account event,/ }),
      );
      await user.click(screen.getByRole("button", { name: "Eliminar evento" }));
      if (stage === "pending delete") {
        await user.click(
          screen.getByRole("button", { name: "Confirmar eliminación" }),
        );
        expect(client.deleteCalendarEvent).toHaveBeenCalledTimes(1);
        expect(client.deleteCalendarEvent).toHaveBeenCalledWith({
          provider: "google_calendar",
          eventId: event.id,
          connectionId: connection.id,
          connectionUpdatedAt: connection.updatedAt,
        });
      }

      vi.mocked(client.listConnections).mockResolvedValue([
        { ...connection, updatedAt: "2026-10-03T11:00:00.000Z" },
      ]);
      vi.mocked(client.listEvents).mockResolvedValue([
        { ...event, title: "Current account event" },
      ]);
      await act(async () => window.dispatchEvent(new Event("focus")));
      try {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        await user.click(
          await screen.findByRole("button", {
            name: /^Current account event,/,
          }),
        );
      } finally {
        await act(async () => finishDelete());
      }
      expect(
        screen.getByRole("dialog", { name: "Current account event" }),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Eliminar evento" }),
      ).toBeEnabled();
      expect(client.deleteCalendarEvent).toHaveBeenCalledTimes(
        stage === "pending delete" ? 1 : 0,
      );
      expect(client.listEvents).toHaveBeenCalledTimes(2);
    },
  );

  it("requires a second confirmation before deleting a personal provider event and refreshes the agenda", async () => {
    const user = userEvent.setup(),
      client = service();
    vi.mocked(client.listConnections).mockResolvedValue([
      {
        id: "calendar-connection-1",
        status: "connected",
        provider: "google_calendar",
      },
    ]);
    vi.mocked(client.listEvents)
      .mockResolvedValueOnce([
        {
          id: "google-event-1",
          title: "Planning",
          startsAt: "2026-10-03T14:00:00.000Z",
          endsAt: "2026-10-03T14:30:00.000Z",
          webLink: null,
        },
      ])
      .mockResolvedValue([]);
    render(<Harness client={client} />);

    const event = await screen.findByRole("button", { name: /^Planning,/ });
    expect(
      screen.queryByRole("button", { name: /Eliminar evento de/ }),
    ).not.toBeInTheDocument();
    await user.click(event);
    await user.click(screen.getByRole("button", { name: "Eliminar evento" }));
    expect(client.deleteCalendarEvent).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Confirmar eliminación" }),
    );

    await waitFor(() =>
      expect(client.deleteCalendarEvent).toHaveBeenCalledWith({
        provider: "google_calendar",
        eventId: "google-event-1",
        connectionId: "calendar-connection-1",
      }),
    );
    await waitFor(() => expect(client.listEvents).toHaveBeenCalledTimes(2));
  });

  it("keeps a deleted event out of cached views and their pending reads", async () => {
    const user = userEvent.setup();
    const client = service(0);
    const planning = {
      id: "planning",
      title: "Planning",
      startsAt: "2026-10-03T14:00:00.000Z",
      endsAt: "2026-10-03T14:30:00.000Z",
      webLink: null,
    };
    const anotherEvent = { ...planning, id: "review", title: "Review" };
    vi.mocked(client.listConnections).mockResolvedValue([
      {
        id: "calendar-connection-1",
        status: "connected",
        provider: "google_calendar",
      },
    ]);
    const listEvents = vi.mocked(client.listEvents);
    listEvents.mockResolvedValue([planning]);
    render(<Harness client={client} />);

    const eventButton = { name: /^Planning,/ };
    await screen.findByRole("button", eventButton);
    await user.click(screen.getByRole("button", { name: "Mes" }));
    await screen.findByRole("button", eventButton);
    await waitFor(() => expect(listEvents).toHaveBeenCalledTimes(2));

    let finishMonthRead!: (events: PersonalCalendarEvent[]) => void;
    listEvents.mockReturnValueOnce(
      new Promise((resolve) => {
        finishMonthRead = resolve;
      }),
    );
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(listEvents).toHaveBeenCalledTimes(3));

    await user.click(screen.getByRole("button", { name: "Día" }));
    await waitFor(() => expect(listEvents).toHaveBeenCalledTimes(4));
    listEvents.mockResolvedValue([anotherEvent]);
    await user.click(screen.getByRole("button", eventButton));
    await user.click(screen.getByRole("button", { name: "Eliminar evento" }));
    await user.click(
      screen.getByRole("button", { name: "Confirmar eliminación" }),
    );
    await screen.findByRole("button", { name: /^Review,/ });
    expect(client.deleteCalendarEvent).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Mes" }));
    const showedDeletedEventFromCache = Boolean(
      screen.queryByRole("button", eventButton),
    );
    await act(async () => finishMonthRead([planning, anotherEvent]));
    expect(
      await screen.findByRole("button", { name: /^Review,/ }),
    ).toBeVisible();
    expect(showedDeletedEventFromCache).toBe(false);
    expect(screen.queryByRole("button", eventButton)).not.toBeInTheDocument();
  });

  it("keeps a provider event visible and reports the error when deletion fails", async () => {
    const user = userEvent.setup(),
      client = service();
    vi.mocked(client.listConnections).mockResolvedValue([
      {
        id: "calendar-connection-1",
        status: "connected",
        provider: "google_calendar",
      },
    ]);
    vi.mocked(client.listEvents).mockResolvedValue([
      {
        id: "google-event-1",
        title: "Planning",
        startsAt: "2026-10-03T14:00:00.000Z",
        endsAt: "2026-10-03T14:30:00.000Z",
        webLink: null,
      },
    ]);
    vi.mocked(client.deleteCalendarEvent!).mockRejectedValueOnce(
      new Error("Provider rejected deletion"),
    );
    render(<Harness client={client} />);

    await user.click(await screen.findByRole("button", { name: /^Planning,/ }));
    await user.click(screen.getByRole("button", { name: "Eliminar evento" }));
    await user.click(
      screen.getByRole("button", { name: "Confirmar eliminación" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No se pudo eliminar el evento. Inténtalo de nuevo.",
    );
    expect(screen.getByRole("dialog", { name: "Planning" })).toBeVisible();
    expect(client.listEvents).toHaveBeenCalledTimes(1);
  });

  it("refreshes the calendar and closes stale details after a delete conflict", async () => {
    const user = userEvent.setup();
    const client = { ...service(0), clearCache: vi.fn() };
    const previous = {
      id: "calendar-connection-1",
      status: "connected",
      provider: "google_calendar",
      updatedAt: "2026-10-03T10:00:00.000Z",
    };
    const original = {
      id: "google-event-1",
      title: "Previous account event",
      startsAt: "2026-10-03T14:00:00.000Z",
      endsAt: "2026-10-03T14:30:00.000Z",
      webLink: null,
    };
    vi.mocked(client.listConnections).mockResolvedValue([previous]);
    vi.mocked(client.listEvents).mockResolvedValue([original]);
    vi.mocked(client.deleteCalendarEvent!).mockImplementationOnce(async () => {
      vi.mocked(client.listConnections).mockResolvedValue([
        { ...previous, updatedAt: "2026-10-03T11:00:00.000Z" },
      ]);
      vi.mocked(client.listEvents).mockResolvedValue([
        { ...original, title: "Current account event" },
      ]);
      throw new ApiClientError(
        409,
        "PERSONAL_INTEGRATION_CONNECTION_CHANGED",
        "The calendar connection changed",
      );
    });
    render(<Harness client={client} />);

    await user.click(
      await screen.findByRole("button", { name: /^Previous account event,/ }),
    );
    await user.click(screen.getByRole("button", { name: "Eliminar evento" }));
    await user.click(
      screen.getByRole("button", { name: "Confirmar eliminación" }),
    );

    expect(
      await screen.findByRole("button", { name: /^Current account event,/ }),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Previous account event"),
    ).not.toBeInTheDocument();
    expect(client.deleteCalendarEvent).toHaveBeenCalledTimes(1);
    expect(client.clearCache).toHaveBeenCalledTimes(1);
    expect(client.listConnections).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("agenda-feedback")).toHaveTextContent(
      "Cambió una conexión del calendario. Revisa tu agenda antes de volver a intentar.",
    );
  });

  it("does not offer deletion for imported calendar events", async () => {
    const user = userEvent.setup(),
      client = service();
    render(<Harness client={client} />);

    await user.click(await screen.findByRole("button", { name: /Reunión 1/ }));

    expect(
      screen.queryByRole("button", { name: "Eliminar evento" }),
    ).toBeNull();
  });

  it("links to a confirmed canonical tenant booking route and omits unknown hosts", () => {
    expect(
      tenantBookingsLink(
        "centro-medico",
        "2026-10-03T02:00:00.000Z",
        "savia.hefesoft.com",
        "America/Bogota",
      ),
    ).toBe(
      "https://centro-medico.savia.hefesoft.com/#/bookings?tab=reservations&date=2026-10-02",
    );
    expect(
      tenantBookingsLink(
        "centro-medico",
        "2026-10-03T14:00:00.000Z",
        "localhost",
        "America/Bogota",
      ),
    ).toBeNull();
  });

  it("adds a WebCal subscription with its name and source time zone", async () => {
    const user = userEvent.setup(),
      client = service();
    render(<Harness client={client} />);
    await user.click(
      await screen.findByRole("button", { name: "Gestionar calendarios" }),
    );
    await user.type(
      screen.getByLabelText("Nombre del calendario"),
      "Compartido",
    );
    await user.type(
      screen.getByLabelText("Enlace HTTPS o WebCal"),
      "webcal://calendar.example.org/private.ics",
    );
    await user.clear(screen.getByLabelText("Zona horaria de origen"));
    await user.type(
      screen.getByLabelText("Zona horaria de origen"),
      "America/Bogota",
    );
    await user.click(screen.getByRole("button", { name: "Añadir calendario" }));
    expect(await screen.findByText("Calendario añadido.")).toBeVisible();
    expect(client.createCalendarSource).toHaveBeenCalledWith({
      kind: "subscription",
      name: "Compartido",
      url: "webcal://calendar.example.org/private.ics",
      timeZone: "America/Bogota",
      color: "blue",
    });
  });
  it("saves connected provider visibility independently of feed visibility", async () => {
    const user = userEvent.setup(),
      client = service();
    vi.mocked(client.listConnections).mockResolvedValue([
      { status: "connected", provider: "google_calendar" },
    ]);
    vi.mocked(client.saveCalendarPreferences).mockResolvedValue({
      google_calendar: false,
      outlook: true,
    });
    render(<Harness client={client} />);
    await user.click(
      await screen.findByRole("button", { name: "Gestionar calendarios" }),
    );
    await user.click(
      await screen.findByRole("checkbox", { name: "Google Calendar" }),
    );
    await waitFor(() =>
      expect(client.saveCalendarPreferences).toHaveBeenCalledWith({
        google_calendar: false,
        outlook: true,
      }),
    );
    expect(
      screen.getByRole("checkbox", { name: "Mostrar Equipo" }),
    ).toBeChecked();
  });
  it("imports an ICS copy and keeps its draft when saving fails", async () => {
    const user = userEvent.setup(),
      client = service();
    vi.mocked(client.createCalendarSource).mockRejectedValueOnce(
      new Error("Invalid file"),
    );
    render(<Harness client={client} />);
    await user.click(
      await screen.findByRole("button", { name: "Gestionar calendarios" }),
    );
    await user.click(screen.getByRole("button", { name: "Archivo .ics" }));
    await user.type(
      screen.getByLabelText("Nombre del calendario"),
      "Vacaciones",
    );
    const content = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR";
    await user.upload(
      screen.getByLabelText("Archivo de calendario"),
      new File([content], "holidays.ics", { type: "text/calendar" }),
    );
    const upload = screen.getByLabelText(
      "Archivo de calendario",
    ) as HTMLInputElement;
    expect(upload.files).toHaveLength(1);
    // jsdom's native required check does not recognize userEvent's uploaded FileList.
    fireEvent.submit(upload.form!);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /No pudimos guardar/,
    );
    expect(screen.getByLabelText("Nombre del calendario")).toHaveValue(
      "Vacaciones",
    );
    expect(client.createCalendarSource).toHaveBeenCalledWith({
      kind: "import",
      name: "Vacaciones",
      content,
      timeZone: expect.any(String),
      color: "blue",
    });
    fireEvent.submit(upload.form!);
    expect(await screen.findByText("Calendario añadido.")).toBeVisible();
    expect(screen.getByLabelText("Nombre del calendario")).toHaveValue("");
  });
  it("edits source metadata and removes its displayed events after deletion", async () => {
    const user = userEvent.setup(),
      client = service();
    render(<Harness client={client} />);
    await user.click(
      await screen.findByRole("button", { name: "Gestionar calendarios" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Editar Equipo" }),
    );
    await user.clear(screen.getByLabelText("Nombre"));
    await user.type(screen.getByLabelText("Nombre"), "Equipo nuevo");
    await user.selectOptions(screen.getAllByLabelText("Color")[0], "amber");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(client.updateCalendarSource).toHaveBeenCalledWith("team", {
        name: "Equipo nuevo",
        color: "amber",
      }),
    );
    const remove = screen.getByRole("button", { name: "Quitar Equipo" });
    await user.click(remove);
    expect(screen.getByText(/quitar «Equipo» de Mi día/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(remove).toHaveFocus();
    expect(
      screen.queryByRole("button", { name: "Quitar calendario" }),
    ).not.toBeInTheDocument();
    expect(client.deleteCalendarSource).not.toHaveBeenCalled();
    await user.click(remove);
    await user.click(screen.getByRole("button", { name: "Quitar calendario" }));
    await waitFor(() =>
      expect(client.deleteCalendarSource).toHaveBeenCalledWith("team"),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Quitar Equipo" }),
      ).not.toBeInTheDocument(),
    );
  });
  it.each(["shared calendars", "connected providers"])(
    "waits for every source before showing an empty day with %s",
    async (kind) => {
      const client = service(0);
      let finishFirst!: () => void;
      let finishLast!: () => void;
      const first = new Promise<[]>((resolve) => {
        finishFirst = () => resolve([]);
      });
      const last = new Promise<[]>((resolve) => {
        finishLast = () => resolve([]);
      });
      if (kind === "shared calendars") {
        vi.mocked(client.listCalendarSources).mockResolvedValue([
          source,
          { ...source, id: "second", name: "Segundo calendario" },
        ]);
        vi.mocked(client.listCalendarSourceEvents).mockImplementation(
          async (id) => ({
            data: await (id === source.id ? first : last),
            stale: false,
            error: null,
            lastSyncedAt: null,
          }),
        );
      } else {
        vi.mocked(client.listCalendarSources).mockResolvedValue([]);
        vi.mocked(client.listConnections).mockResolvedValue([
          { status: "connected", provider: "google_calendar" },
          { status: "connected", provider: "outlook" },
        ]);
        vi.mocked(client.listEvents).mockImplementation(({ provider }) =>
          provider === "google_calendar" ? first : last,
        );
      }
      render(<Harness client={client} />);
      const listEvents =
        kind === "shared calendars"
          ? client.listCalendarSourceEvents
          : client.listEvents;
      const emptyDay = "Sin eventos para este día.";
      try {
        await waitFor(() => expect(listEvents).toHaveBeenCalledTimes(2));
        const emptyBeforeEitherResponse = screen.queryByText(emptyDay);
        await act(async () => finishFirst());
        expect(screen.getByText("Cargando calendario…")).toBeVisible();
        expect(screen.queryByText(emptyDay)).not.toBeInTheDocument();
        expect(emptyBeforeEitherResponse).toBeNull();
      } finally {
        await act(async () => {
          finishFirst();
          finishLast();
        });
      }
      expect(await screen.findByText(emptyDay)).toBeVisible();
    },
  );

  it("shows loaded events while another connected provider is still pending", async () => {
    const client = { ...service(0), deleteCalendarEvent: undefined };
    let finishOutlook!: () => void;
    const outlook = new Promise<[]>((resolve) => {
      finishOutlook = () => resolve([]);
    });
    vi.mocked(client.listCalendarSources).mockResolvedValue([]);
    vi.mocked(client.listConnections).mockResolvedValue([
      { status: "connected", provider: "google_calendar" },
      { status: "connected", provider: "outlook" },
    ]);
    vi.mocked(client.listEvents).mockImplementation(async ({ provider }) =>
      provider === "outlook"
        ? outlook
        : [
            {
              id: "google-event",
              title: "Google event",
              startsAt: "2026-10-03T09:00:00Z",
              endsAt: "2026-10-03T10:00:00Z",
              webLink: "https://calendar.google.com/calendar/event?eid=sample",
            },
          ],
    );
    render(<Harness client={client} />);
    try {
      expect(await screen.findByText("Google event")).toBeVisible();
      expect(screen.getByText("Cargando calendario…")).toBeVisible();
    } finally {
      await act(async () => finishOutlook());
    }
    expect(screen.getByText("Google event")).toBeVisible();
    expect(screen.queryByText("Cargando calendario…")).toBeNull();
  });

  it("does not claim the day is free when its calendars could not be read", async () => {
    const client = service();
    vi.mocked(client.listCalendarSourceEvents).mockRejectedValue(
      new Error("Unavailable"),
    );
    render(<Harness client={client} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Unavailable");
    expect(screen.queryByText(/Tu agenda está libre/)).not.toBeInTheDocument();
    expect(screen.getByText(/No pudimos comprobar todos/)).toBeVisible();
  });
  it("retries failed provider reads from the agenda notice", async () => {
    const user = userEvent.setup(),
      client = service(0);
    vi.mocked(client.listCalendarSources).mockResolvedValue([]);
    vi.mocked(client.listConnections).mockResolvedValue([
      { status: "connected", provider: "google_calendar" },
    ]);
    vi.mocked(client.listEvents).mockRejectedValue(new Error("Unavailable"));
    render(<Harness client={client} />);
    await screen.findByText(/No pudimos comprobar todos/);
    vi.mocked(client.listEvents).mockResolvedValue([]);
    await user.click(
      screen.getByRole("button", { name: "Sincronizar calendarios" }),
    );
    expect(await screen.findByText("Sin eventos para este día.")).toBeVisible();
    expect(
      screen.queryByText(/No pudimos comprobar todos/),
    ).not.toBeInTheDocument();
  });
  it("opens internal details for provider events without a native link", async () => {
    const client = service(0);
    vi.mocked(client.listConnections).mockResolvedValue([
      { status: "connected", provider: "google_calendar" },
    ]);
    vi.mocked(client.listEvents).mockResolvedValue([
      {
        id: "provider",
        title: "Private meeting",
        startsAt: "2026-10-03T09:00:00Z",
        endsAt: "2026-10-03T10:00:00Z",
        webLink: null,
      },
    ]);
    render(<Harness client={client} />);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: /Private meeting/ }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Private meeting" }),
    ).toBeVisible();
  });
  it("closes an open event when its calendar denies access", async () => {
    const client = service(0);
    vi.mocked(client.listConnections).mockResolvedValue([
      { status: "connected", provider: "google_calendar" },
    ]);
    vi.mocked(client.listEvents).mockResolvedValue([
      {
        id: "private-event",
        title: "Private calendar event",
        startsAt: "2026-10-03T09:00:00Z",
        endsAt: "2026-10-03T10:00:00Z",
        webLink: null,
      },
    ]);
    render(<Harness client={client} />);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: /Private calendar event/ }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Private calendar event" }),
    ).toBeVisible();
    vi.mocked(client.listEvents).mockRejectedValue(
      new ApiClientError(403, "CALENDAR_ERROR", "Read denied"),
    );
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Private calendar event" }),
      ).toBeNull(),
    );
    expect(screen.queryByText("Private calendar event")).toBeNull();
  });

  it("shows shared copies without an OAuth provider and opens event details", async () => {
    const user = userEvent.setup();
    render(<Harness client={service()} />);
    await user.click(await screen.findByRole("button", { name: /Reunión 1/ }));
    expect(
      await screen.findByRole("dialog", { name: "Reunión 1" }),
    ).toBeVisible();
    expect(screen.getAllByText("Todo el día").length).toBeGreaterThan(0);
  });
  it("shows the all-day label only once in compact imported events", async () => {
    const user = userEvent.setup();
    render(<Harness client={service()} />);
    await user.click(await screen.findByRole("button", { name: "Mes" }));

    const event = await screen.findByRole("button", { name: /Reunión 1/ });
    expect(within(event).getByText("Todo el día · Reunión 1")).toBeVisible();
    expect(within(event).queryByText("Todo el día · Equipo")).toBeNull();
    expect(within(event).getByText("Equipo")).toBeVisible();
  });
  it("switches to seven Monday-first days and keeps provider queries range-aware", async () => {
    const user = userEvent.setup(),
      client = service();
    render(<Harness client={client} />);
    await user.click(await screen.findByRole("button", { name: "Semana" }));
    await waitFor(() =>
      expect(screen.getAllByTestId("calendar-week-day")).toHaveLength(7),
    );
    expect(screen.getAllByTestId("calendar-week-day")[0]).toHaveTextContent(
      /lunes/i,
    );
    await user.click(screen.getByRole("button", { name: "Periodo siguiente" }));
    expect(screen.getByRole("button", { name: "Semana" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
  it("opens every event when a month cell overflows", async () => {
    const user = userEvent.setup();
    render(<Harness client={service(5)} />);
    await user.click(await screen.findByRole("button", { name: "Mes" }));
    await user.click(
      await screen.findByRole("button", { name: /Ver 2 eventos más/ }),
    );
    expect(
      await screen.findByRole("button", { name: /Reunión 5/ }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Día" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
  it("manages imported copies and hides a source only after a successful save", async () => {
    const user = userEvent.setup(),
      client = service();
    render(<Harness client={client} />);
    await user.click(
      await screen.findByRole("button", { name: "Gestionar calendarios" }),
    );
    expect(await screen.findByText("Copia importada")).toBeVisible();
    const checkbox = screen.getByRole("checkbox", { name: "Mostrar Equipo" });
    expect(checkbox).toBeChecked();
    await user.click(within(screen.getByRole("dialog")).getByText("Equipo"));
    await waitFor(() =>
      expect(client.updateCalendarSource).toHaveBeenCalledWith("team", {
        visible: false,
      }),
    );
    expect(
      screen.queryByRole("button", { name: "Actualizar Equipo" }),
    ).not.toBeInTheDocument();
  });
});
