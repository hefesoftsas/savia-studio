import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/api/api-client";
import type { PersonalCalendarEvent } from "@/api/personal-integrations-client";
import {
  groupCalendarEvents,
  useMyDayAgenda,
  type PersonalIntegrationsLike,
} from "./agenda-widget";

const handleRefresh = vi.hoisted(() => ({
  current: undefined as undefined | (() => Promise<void>),
}));
vi.mock("@/realtime/use-realtime-refresh", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/realtime/use-realtime-refresh")>()),
  useRealtimeRefresh: ({
    topics,
    enabled,
    refresh,
  }: {
    topics: string[];
    enabled?: boolean;
    refresh: () => Promise<void>;
  }) => {
    if (topics.includes("personal-integrations") && enabled)
      handleRefresh.current = refresh;
    return { changed: false, reload: refresh };
  },
}));

function event(id: string, title: string): PersonalCalendarEvent {
  return {
    id,
    title,
    startsAt: "2026-09-29T14:00:00.000Z",
    endsAt: "2026-09-29T14:30:00.000Z",
    webLink: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((finish, fail) => {
    resolve = finish;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function integrations(overrides: Partial<PersonalIntegrationsLike> = {}) {
  return {
    listConnections: vi.fn().mockResolvedValue([
      { status: "connected", provider: "google_calendar" },
      { status: "connected", provider: "outlook" },
    ]),
    listEvents: vi.fn(
      async ({ provider }: { provider: "google_calendar" | "outlook" }) =>
        provider === "google_calendar" ? [event("g-1", "Google event")] : [],
    ),
    createCalendarEvent: vi.fn(),
    ...overrides,
  } as unknown as PersonalIntegrationsLike;
}

afterEach(() => {
  cleanup();
  handleRefresh.current = undefined;
  window.dispatchEvent(new Event("savia:session-cleared"));
  vi.restoreAllMocks();
});

describe("calendar event groups", () => {
  it("orders groups by their starting instant and combines mirrors across offsets", () => {
    const earlier = {
      ...event("first", "Planning"),
      provider: "google_calendar" as const,
      startsAt: "2026-10-03T14:00:00+05:00",
      endsAt: "2026-10-03T14:30:00+05:00",
    };
    const mirror = {
      ...earlier,
      id: "mirror",
      provider: "outlook" as const,
      startsAt: "2026-10-03T09:00:00Z",
      endsAt: "2026-10-03T09:30:00Z",
    };
    const later = {
      ...mirror,
      id: "second",
      title: "Review",
      startsAt: "2026-10-03T10:00:00Z",
      endsAt: "2026-10-03T10:30:00Z",
    };

    expect(
      groupCalendarEvents([later, earlier, mirror]).map((group) =>
        group.events.map(({ id }) => id),
      ),
    ).toEqual([["first", "mirror"], ["second"]]);
    expect(
      groupCalendarEvents([later, earlier]).map(({ title }) => title),
    ).toEqual(["Planning", "Review"]);
  });
  it("keeps an all-day event and a timed midnight event in separate groups", () => {
    const allDay = {
      ...event("day", "Conference"),
      provider: "google_calendar" as const,
      startsAt: "2026-10-03",
      endsAt: "2026-10-04",
    };
    const timed = {
      ...allDay,
      id: "timed",
      provider: "outlook" as const,
      startsAt: "2026-10-03T00:00:00Z",
      endsAt: "2026-10-04T00:00:00Z",
      allDay: false,
    };

    expect(groupCalendarEvents([allDay, timed])).toHaveLength(2);
  });
});

describe("useMyDayAgenda", () => {
  it("starts a fresh inventory on a remote account hint before an older request can publish", async () => {
    const pending = deferred<Array<{ provider: string; status: string }>>();
    let stale = true;
    const client = integrations({
      listConnections: vi.fn(() =>
        stale ? pending.promise : Promise.resolve([]),
      ),
      clearCache: vi.fn(() => {
        stale = false;
      }),
    });
    const { result } = renderHook(() => useMyDayAgenda(client));
    expect(client.listConnections).toHaveBeenCalledOnce();
    await act(async () => {
      await handleRefresh.current!();
    });
    expect(client.clearCache).toHaveBeenCalledOnce();
    expect(client.listConnections).toHaveBeenCalledTimes(2);
    await act(async () =>
      pending.resolve([{ provider: "google_calendar", status: "connected" }]),
    );
    expect(result.current.calendarProviders).toEqual([]);
    expect(client.listEvents).not.toHaveBeenCalled();
  });

  it("refreshes mounted agendas on a local connection change and ignores an older inventory", async () => {
    const client = integrations();
    const { result } = renderHook(() => useMyDayAgenda(client));
    await waitFor(() => expect(result.current.events).toHaveLength(1));

    const oldConnections = deferred<{ status: string; provider: string }[]>();
    vi.mocked(client.listConnections).mockReturnValueOnce(
      oldConnections.promise,
    );
    vi.mocked(client.listConnections).mockResolvedValue([]);
    let oldRefresh!: Promise<void>;
    act(() => {
      oldRefresh = result.current.refresh();
      window.dispatchEvent(new Event("savia:personal-integrations-changed"));
    });
    await waitFor(() => expect(result.current.events).toEqual([]));
    await act(async () => {
      oldConnections.resolve([
        { status: "connected", provider: "google_calendar" },
      ]);
      await oldRefresh;
    });
    expect(result.current.calendarProviders).toEqual([]);
    expect(result.current.events).toEqual([]);
  });

  it("never publishes a late task from a cleared session", async () => {
    const client = integrations({ listEvents: vi.fn(async () => []) });
    const displayed: string[] = [];
    const { result } = renderHook(() => {
      const agenda = useMyDayAgenda(client);
      displayed.push(...agenda.events.map((event) => event.title ?? ""));
      return agenda;
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const lateUpdate = result.current.setEvents;
    vi.mocked(client.listConnections).mockImplementation(
      () => new Promise(() => {}),
    );
    act(() => {
      window.dispatchEvent(new Event("savia:principal-changed"));
      lateUpdate([
        {
          id: "private",
          title: "Previous identity",
          provider: "google_calendar",
          startsAt: new Date().toISOString(),
          endsAt: new Date(Date.now() + 60000).toISOString(),
          webLink: null,
        },
      ]);
    });
    expect(displayed).not.toContain("Previous identity");
  });
  it("keeps newly created tasks outside the selected range out of its cache", async () => {
    const client = integrations({ listEvents: vi.fn(async () => []) });
    const { result } = renderHook(() =>
      useMyDayAgenda(client, {
        from: "2026-10-01T00:00:00Z",
        to: "2026-10-02T00:00:00Z",
      }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() =>
      result.current.setEvents((current) => [
        ...current,
        { ...event("today", "New task"), provider: "google_calendar" },
      ]),
    );
    expect(result.current.events).toEqual([]);
  });
  it("does not refresh connected providers on a timer and still refreshes on focus", async () => {
    vi.useFakeTimers();
    try {
      const client = integrations();
      const { unmount } = renderHook(() => useMyDayAgenda(client));
      await act(async () => {
        await Promise.resolve();
      });
      const initialCalls = vi.mocked(client.listEvents).mock.calls.length;
      expect(initialCalls).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300000);
      });
      expect(client.listEvents).toHaveBeenCalledTimes(initialCalls);
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        await Promise.resolve();
      });
      expect(client.listEvents).toHaveBeenCalledTimes(initialCalls + 2);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });
  it("reads selected ranges and clears old-range rows before the next response", async () => {
    const client = integrations();
    const october = {
      from: "2026-10-01T00:00:00Z",
      to: "2026-11-01T00:00:00Z",
    };
    const { result, rerender } = renderHook(
      ({ range }) => useMyDayAgenda(client, range),
      { initialProps: { range: october } },
    );
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    expect(client.listEvents).toHaveBeenCalledWith({
      provider: "google_calendar",
      connectionVersion: expect.any(String),
      ...october,
    });
    vi.mocked(client.listEvents).mockImplementation(
      () => new Promise(() => {}),
    );
    rerender({
      range: { from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" },
    });
    expect(result.current.events).toEqual([]);
  });
  it("publishes one calendar as soon as it settles while another provider is pending", async () => {
    let resolveOutlook!: (events: PersonalCalendarEvent[]) => void;
    const client = integrations({
      listEvents: vi.fn(({ provider }: { provider: string }) =>
        provider === "google_calendar"
          ? Promise.resolve([event("g-1", "Google event")])
          : new Promise<PersonalCalendarEvent[]>((resolve) => {
              resolveOutlook = resolve;
            }),
      ),
    });

    const { result } = renderHook(() => useMyDayAgenda(client));

    await waitFor(() => {
      expect(result.current.events.map(({ title }) => title)).toEqual([
        "Google event",
      ]);
    });
    expect(result.current.loading).toBe(false);

    await act(async () => resolveOutlook([]));
    await waitFor(() =>
      expect(result.current.calendarProviders).toHaveLength(2),
    );
  });

  it("reuses the last agenda immediately on remount and refreshes from the server", async () => {
    const client = integrations();
    const first = renderHook(() => useMyDayAgenda(client));
    await waitFor(() => expect(first.result.current.events).toHaveLength(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    first.unmount();

    let resolveGoogle!: (events: PersonalCalendarEvent[]) => void;
    vi.mocked(client.listEvents).mockImplementation(({ provider }) =>
      provider === "google_calendar"
        ? new Promise<PersonalCalendarEvent[]>((resolve) => {
            resolveGoogle = resolve;
          })
        : Promise.resolve([]),
    );
    const second = renderHook(() => useMyDayAgenda(client));
    await waitFor(() => expect(client.listEvents).toHaveBeenCalledTimes(4));

    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.events.map(({ title }) => title)).toEqual([
      "Google event",
    ]);
    await act(async () => resolveGoogle([event("g-2", "Fresh event")]));
    await waitFor(() =>
      expect(second.result.current.events.map(({ title }) => title)).toEqual([
        "Fresh event",
      ]),
    );
  });

  it.each([401, 403, 503])(
    "handles cached events when the calendar refresh returns %s",
    async (status) => {
      const client = integrations({
        listEvents: vi.fn(async ({ provider }: { provider: string }) => [
          event(
            provider,
            provider === "google_calendar" ? "Google" : "Outlook",
          ),
        ]),
      });
      const { result } = renderHook(() => useMyDayAgenda(client));
      await waitFor(() => expect(result.current.events).toHaveLength(2));
      vi.mocked(client.listEvents).mockImplementation(async ({ provider }) => {
        if (provider === "google_calendar")
          throw new ApiClientError(status, "CALENDAR_ERROR", "Read failed");
        return [event("outlook", "Updated Outlook")];
      });

      await act(async () => result.current.refresh());

      expect(result.current.events.map(({ title }) => title).sort()).toEqual(
        status === 503 ? ["Google", "Updated Outlook"] : ["Updated Outlook"],
      );
      expect(result.current.checkingCalendars).toBe(false);
      expect(result.current.syncError).toBeTruthy();
    },
  );

  it.each([403, 503])(
    "handles cached connections when listing integrations returns %s",
    async (status) => {
      const client = integrations({
        listConnections: vi.fn().mockResolvedValue([
          { status: "connected", provider: "google_calendar" },
          { status: "connected", provider: "zoom" },
        ]),
      });
      const { result } = renderHook(() => useMyDayAgenda(client));
      await waitFor(() => expect(result.current.events).toHaveLength(1));
      expect(result.current.zoomConnected).toBe(true);
      vi.mocked(client.listConnections).mockRejectedValue(
        new ApiClientError(status, "CONNECTIONS_ERROR", "Read failed"),
      );

      await act(async () => result.current.refresh());

      expect(result.current.events).toHaveLength(status === 403 ? 0 : 1);
      expect(result.current.calendarProviders).toEqual(
        status === 403 ? [] : ["google_calendar"],
      );
      expect(result.current.zoomConnected).toBe(status === 503);
      expect(result.current.syncError).toBeTruthy();
    },
  );

  it.each(["events", "connections"])(
    "clears a denied provider across ranges while an earlier %s read is pending",
    async (pendingRead) => {
      const firstRange = {
        from: "2026-09-29T00:00:00.000Z",
        to: "2026-09-30T00:00:00.000Z",
      };
      const secondRange = {
        from: "2026-09-30T00:00:00.000Z",
        to: "2026-10-01T00:00:00.000Z",
      };
      const inRange = (id: string, from: string) => ({
        ...event(id, id),
        startsAt: from,
        endsAt: new Date(Date.parse(from) + 30 * 60_000).toISOString(),
      });
      const connections = [
        { status: "connected", provider: "google_calendar" },
        { status: "connected", provider: "outlook" },
      ];
      const client = integrations({
        listConnections: vi.fn().mockResolvedValue(connections),
        listEvents: vi.fn(
          async ({ provider, from }: { provider: string; from: string }) => [
            inRange(provider, from),
          ],
        ),
      });
      const first = renderHook(() => useMyDayAgenda(client, firstRange));
      const second = renderHook(() => useMyDayAgenda(client, secondRange));
      await waitFor(() => expect(first.result.current.events).toHaveLength(2));
      await waitFor(() => expect(second.result.current.events).toHaveLength(2));
      let finishEarlierRead!: (events: PersonalCalendarEvent[]) => void;
      const earlierRead = new Promise<PersonalCalendarEvent[]>((resolve) => {
        finishEarlierRead = resolve;
      });
      let finishEarlierConnections!: () => void;
      const earlierConnections = new Promise<typeof connections>((resolve) => {
        finishEarlierConnections = () => resolve(connections);
      });
      vi.mocked(client.listConnections).mockClear();
      if (pendingRead === "connections")
        vi.mocked(client.listConnections).mockImplementationOnce(
          () => earlierConnections,
        );
      vi.mocked(client.listEvents).mockClear();
      vi.mocked(client.listEvents).mockImplementation(
        async ({ provider, from }) => {
          if (provider === "outlook") return [inRange(provider, from)];
          if (from === secondRange.from) return earlierRead;
          throw new ApiClientError(403, "CALENDAR_ERROR", "Read denied");
        },
      );

      try {
        act(() => {
          void second.result.current.refresh();
        });
        if (pendingRead === "events")
          await waitFor(() =>
            expect(client.listEvents).toHaveBeenCalledWith({
              provider: "google_calendar",
              connectionVersion: expect.any(String),
              ...secondRange,
            }),
          );
        else
          await waitFor(() =>
            expect(client.listConnections).toHaveBeenCalledTimes(1),
          );
        await act(async () => first.result.current.refresh());
        expect(
          first.result.current.events.map(({ provider }) => provider),
        ).toEqual(["outlook"]);
        expect(
          second.result.current.events.map(({ provider }) => provider),
        ).toEqual(["outlook"]);
      } finally {
        await act(async () => {
          finishEarlierConnections();
          finishEarlierRead([inRange("Earlier response", secondRange.from)]);
        });
      }
      expect(
        second.result.current.events.map(({ provider }) => provider),
      ).toEqual(["outlook"]);
      expect(second.result.current.checkingCalendars).toBe(false);
      expect(second.result.current.syncError).toBeTruthy();
      if (pendingRead === "connections")
        expect(client.listEvents).not.toHaveBeenCalledWith({
          provider: "google_calendar",
          connectionVersion: expect.any(String),
          ...secondRange,
        });

      vi.mocked(client.listEvents).mockImplementation(
        async ({ provider, from }) => [inRange(provider, from)],
      );
      await act(async () => second.result.current.refresh());
      expect(
        second.result.current.events.map(({ provider }) => provider).sort(),
      ).toEqual(["google_calendar", "outlook"]);
      expect(second.result.current.syncError).toBeNull();
    },
  );

  it.each([
    "connections",
    "connections-denied",
    "events",
    "idle",
    "disconnected",
  ])(
    "clears replaced calendar events across cached ranges (%s)",
    async (scenario) => {
      const firstRange = {
        from: "2026-09-29T00:00:00.000Z",
        to: "2026-09-30T00:00:00.000Z",
      };
      const secondRange = {
        from: firstRange.from,
        to: "2026-10-02T00:00:00.000Z",
      };
      const google = {
        id: "google-connection",
        status: "connected",
        provider: "google_calendar",
        updatedAt: "2026-09-28T10:00:00.000Z",
      };
      const outlook = { status: "connected", provider: "outlook" };
      const previousConnections = [google, outlook];
      const client = integrations({
        listConnections: vi.fn().mockResolvedValue(previousConnections),
        listEvents: vi.fn(async ({ provider }) => [event(provider, provider)]),
      });
      const first = renderHook(() => useMyDayAgenda(client, firstRange));
      const second = renderHook(() => useMyDayAgenda(client, secondRange));
      await waitFor(() => {
        expect(first.result.current.events).toHaveLength(2);
        expect(second.result.current.events).toHaveLength(2);
      });

      const earlierEvents = deferred<PersonalCalendarEvent[]>();
      const earlierConnections = deferred<typeof previousConnections>();
      const replacementEvents = deferred<PersonalCalendarEvent[]>();
      const pendingConnections = scenario.startsWith("connections");
      const previousVersion = vi
        .mocked(client.listEvents)
        .mock.calls.find(
          ([input]) => input.provider === "google_calendar",
        )?.[0].connectionVersion;
      if (pendingConnections)
        vi.mocked(client.listConnections).mockReturnValueOnce(
          earlierConnections.promise,
        );
      vi.mocked(client.listEvents).mockClear();
      vi.mocked(client.listEvents).mockImplementation(
        async ({ provider, connectionVersion }) => {
          if (provider === "outlook") return [event(provider, provider)];
          return connectionVersion === previousVersion
            ? earlierEvents.promise
            : replacementEvents.promise;
        },
      );

      let earlierRefresh: Promise<void> | undefined;
      if (scenario !== "idle")
        act(() => {
          earlierRefresh = second.result.current.refresh();
        });
      if (!pendingConnections && earlierRefresh)
        await waitFor(() =>
          expect(client.listEvents).toHaveBeenCalledWith(
            expect.objectContaining({
              provider: "google_calendar",
              to: secondRange.to,
            }),
          ),
        );

      const disconnected = scenario === "disconnected";
      vi.mocked(client.listConnections).mockResolvedValue(
        disconnected
          ? [outlook]
          : [{ ...google, updatedAt: "2026-09-29T10:00:00.000Z" }, outlook],
      );
      let latestRefresh!: Promise<void>;
      act(() => {
        latestRefresh = first.result.current.refresh();
      });
      const providers = (agenda: typeof first) =>
        agenda.result.current.events.map(({ provider }) => provider);
      try {
        await waitFor(() => {
          expect(providers(first)).toEqual(["outlook"]);
          expect(providers(second)).toEqual(["outlook"]);
          if (!disconnected)
            expect(
              vi
                .mocked(client.listEvents)
                .mock.calls.some(
                  ([input]) =>
                    input.provider === "google_calendar" &&
                    input.to === secondRange.to &&
                    input.connectionVersion !== previousVersion,
                ),
            ).toBe(true);
        });
      } finally {
        await act(async () => {
          if (scenario === "connections-denied")
            earlierConnections.reject(
              new ApiClientError(403, "ACCESS_DENIED", "Read denied"),
            );
          else earlierConnections.resolve(previousConnections);
          earlierEvents.resolve([event("old", "Previous account")]);
          replacementEvents.resolve([event("new", "Replacement account")]);
          await Promise.all([earlierRefresh, latestRefresh]);
        });
      }
      await waitFor(() => {
        for (const range of [first, second]) {
          expect(
            range.result.current.events.map(({ id }) => id).sort(),
          ).toEqual(disconnected ? ["outlook"] : ["new", "outlook"]);
          expect(range.result.current.calendarProviders).toEqual(
            disconnected ? ["outlook"] : ["google_calendar", "outlook"],
          );
          expect(range.result.current.syncError).toBeNull();
        }
      });
    },
  );

  it("does not show a previous session agenda after principal replacement", async () => {
    const client = integrations({
      listConnections: vi
        .fn()
        .mockResolvedValueOnce([
          { status: "connected", provider: "google_calendar" },
        ])
        .mockResolvedValue([{ status: "connected", provider: "outlook" }]),
    });
    const first = renderHook(() => useMyDayAgenda(client));
    await waitFor(() => expect(first.result.current.events).toHaveLength(1));
    first.unmount();

    window.dispatchEvent(new Event("savia:principal-changed"));
    const second = renderHook(() => useMyDayAgenda(client));

    expect(second.result.current.events).toEqual([]);
    await waitFor(() =>
      expect(second.result.current.calendarProviders).toEqual(["outlook"]),
    );
  });

  it("ignores an old agenda response that arrives after an identity change", async () => {
    let resolveOldConnections!: (
      connections: Array<{ status: string; provider: string }>,
    ) => void;
    const client = integrations({
      listConnections: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveOldConnections = resolve;
            }),
        )
        .mockResolvedValue([{ status: "connected", provider: "outlook" }]),
      listEvents: vi.fn(async ({ provider }: { provider: string }) =>
        provider === "outlook" ? [event("o-1", "Outlook event")] : [],
      ),
    });
    const oldSession = renderHook(() => useMyDayAgenda(client));
    oldSession.unmount();

    window.dispatchEvent(new Event("savia:principal-changed"));
    const currentSession = renderHook(() => useMyDayAgenda(client));
    await waitFor(() =>
      expect(currentSession.result.current.events[0]?.title).toBe(
        "Outlook event",
      ),
    );

    await act(async () =>
      resolveOldConnections([
        { status: "connected", provider: "google_calendar" },
      ]),
    );
    expect(currentSession.result.current.calendarProviders).toEqual([
      "outlook",
    ]);
    expect(
      currentSession.result.current.events.map(({ title }) => title),
    ).toEqual(["Outlook event"]);
  });

  it("keeps a task created while its provider refresh is pending", async () => {
    let resolveGoogle!: (events: PersonalCalendarEvent[]) => void;
    const client = integrations({
      listConnections: vi
        .fn()
        .mockResolvedValue([
          { status: "connected", provider: "google_calendar" },
        ]),
      listEvents: vi.fn(
        () =>
          new Promise<PersonalCalendarEvent[]>((resolve) => {
            resolveGoogle = resolve;
          }),
      ),
    });
    const { result } = renderHook(() =>
      useMyDayAgenda(client, {
        from: "2026-09-29T00:00:00Z",
        to: "2026-09-30T00:00:00Z",
      }),
    );
    await waitFor(() => expect(resolveGoogle).toBeTypeOf("function"));

    act(() => {
      result.current.setEvents((current) => [
        ...current,
        { ...event("created", "New task"), provider: "google_calendar" },
      ]);
    });
    await act(async () => resolveGoogle([event("existing", "Existing event")]));

    expect(result.current.events.map(({ title }) => title)).toEqual([
      "Existing event",
      "New task",
    ]);
  });

  it("does not show events from the previous integrations client during a switch", async () => {
    const firstClient = integrations({
      listConnections: vi
        .fn()
        .mockResolvedValue([
          { status: "connected", provider: "google_calendar" },
        ]),
      listEvents: vi.fn().mockResolvedValue([event("g-1", "Private event")]),
    });
    const secondClient = integrations({
      listConnections: vi
        .fn()
        .mockResolvedValue([{ status: "connected", provider: "outlook" }]),
      listEvents: vi.fn().mockResolvedValue([]),
    });
    const { result, rerender } = renderHook(
      ({ client }) => useMyDayAgenda(client),
      { initialProps: { client: firstClient } },
    );
    await waitFor(() => expect(result.current.events).toHaveLength(1));

    rerender({ client: secondClient });

    expect(result.current.events).toEqual([]);
    expect(result.current.loading).toBe(true);
    await waitFor(() =>
      expect(result.current.calendarProviders).toEqual(["outlook"]),
    );
  });
});
