import { StoreContextProvider, memoryStore } from "ra-core";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CalendarSourcesClient } from "@/api/personal-integrations-client";
import type {
  CalendarOccurrence,
  CalendarPreferences,
  CalendarSource,
  CalendarSourceEvents,
} from "@savia/studio-shared/calendar-contracts";
import { useCalendarSources } from "./use-calendar-sources";

const range = {
  from: "2026-10-01T00:00:00Z",
  to: "2026-10-08T00:00:00Z",
  timeZone: "UTC",
};
const source: CalendarSource = {
  id: "team",
  kind: "subscription",
  name: "Team",
  color: "blue",
  visible: true,
  timeZone: "UTC",
  hostname: "calendar.test",
  lastSyncedAt: null,
  createdAt: "2026-10-01",
  updatedAt: "2026-10-01",
};
const event: CalendarOccurrence = {
  id: "meeting",
  sourceId: "team",
  title: "Meeting",
  startsAt: "2026-10-03T09:00:00Z",
  endsAt: "2026-10-03T10:00:00Z",
  allDay: false,
  timeZone: "UTC",
  webLink: null,
};
function client(): CalendarSourcesClient {
  return {
    listCalendarSources: vi.fn(async () => [source]),
    listCalendarSourceEvents: vi.fn(async () => ({
      data: [event],
      stale: false,
      error: null,
      lastSyncedAt: null,
    })),
    getCalendarPreferences: vi.fn(async () => ({
      google_calendar: true,
      outlook: true,
    })),
    createCalendarSource: vi.fn(),
    updateCalendarSource: vi.fn(),
    deleteCalendarSource: vi.fn(async () => {}),
    refreshCalendarSource: vi.fn(),
    saveCalendarPreferences: vi.fn(),
  };
}
afterEach(() => {
  cleanup();
  window.dispatchEvent(new Event("savia:session-cleared"));
  vi.restoreAllMocks();
});
describe("shared calendar lifecycle", () => {
  it("forces a manual refresh even while an automatic read is pending", async () => {
    const service = client();
    vi.mocked(service.listCalendarSourceEvents).mockImplementation(
      async (_id, bounds) => {
        if (!bounds.refresh) return new Promise(() => {});
        return { data: [event], stale: false, error: null, lastSyncedAt: null };
      },
    );
    const { result } = renderHook(() => useCalendarSources(service, range));
    await waitFor(() =>
      expect(service.listCalendarSourceEvents).toHaveBeenCalledWith("team", {
        ...range,
        refresh: false,
      }),
    );
    act(() => {
      void result.current.refresh();
    });
    await waitFor(() =>
      expect(service.listCalendarSourceEvents).toHaveBeenCalledWith("team", {
        ...range,
        refresh: true,
      }),
    );
    expect(result.current.events).toEqual([event]);
  });
  it("refreshes the active range when a mutation finishes after navigation", async () => {
    const service = client();
    let complete!: (source: CalendarSource) => void;
    vi.mocked(service.updateCalendarSource).mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const { result, rerender } = renderHook(
      ({ bounds }) => useCalendarSources(service, bounds),
      { initialProps: { bounds: range } },
    );
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    let mutation!: Promise<unknown>;
    act(() => {
      mutation = result.current.updateSource("team", { name: "Updated" });
    });
    const next = {
      ...range,
      from: "2026-11-01T00:00:00Z",
      to: "2026-11-08T00:00:00Z",
    };
    rerender({ bounds: next });
    await waitFor(() =>
      expect(service.listCalendarSourceEvents).toHaveBeenCalledWith("team", {
        ...next,
        refresh: false,
      }),
    );
    vi.mocked(service.listCalendarSourceEvents).mockClear();
    await act(async () => {
      complete({ ...source, name: "Updated" });
      await mutation;
    });
    expect(service.listCalendarSourceEvents).toHaveBeenCalledWith("team", {
      ...next,
      refresh: false,
    });
  });
  it("keeps a confirmed source edit when the calendar list cannot refresh", async () => {
    const service = client();
    const other = { ...source, id: "personal" };
    const otherEvent = { ...event, id: "reminder", sourceId: other.id };
    const page = (item: CalendarOccurrence): CalendarSourceEvents => ({
      data: [item],
      stale: false,
      error: null,
      lastSyncedAt: null,
    });
    vi.mocked(service.listCalendarSources).mockResolvedValue([source, other]);
    vi.mocked(service.listCalendarSourceEvents).mockImplementation(async (id) =>
      page(id === source.id ? event : otherEvent),
    );
    const { result } = renderHook(() => useCalendarSources(service, range));
    await waitFor(() => expect(result.current.events).toHaveLength(2));

    let finishOldRead!: (value: CalendarSourceEvents) => void;
    vi.mocked(service.listCalendarSourceEvents).mockImplementation(
      async (id) =>
        id === source.id
          ? new Promise((resolve) => {
              finishOldRead = resolve;
            })
          : page(otherEvent),
    );
    let refresh!: Promise<void>;
    act(() => {
      refresh = result.current.refresh();
    });
    await waitFor(() => expect(finishOldRead).toBeTypeOf("function"));

    const saved = { ...source, name: "Hidden team", visible: false };
    vi.mocked(service.updateCalendarSource).mockResolvedValue(saved);
    vi.mocked(service.listCalendarSources).mockRejectedValue(
      new Error("List offline"),
    );
    await act(async () => {
      await result.current.updateSource(source.id, {
        name: saved.name,
        visible: false,
      });
      finishOldRead(page(event));
      await refresh;
    });

    expect(result.current.sources).toEqual([saved, other]);
    expect(result.current.events).toEqual([otherEvent]);
    expect(result.current.errors._sources).toBe("List offline");
  });
  it("shows a newly added source after the calendar list fails to refresh", async () => {
    const service = client();
    const added = { ...source, id: "community", name: "Community" };
    vi.mocked(service.createCalendarSource).mockResolvedValue(added);
    const { result } = renderHook(() => useCalendarSources(service, range));
    await waitFor(() => expect(result.current.events).toEqual([event]));

    vi.mocked(service.listCalendarSources).mockRejectedValue(
      new Error("List offline"),
    );
    await act(async () => {
      await result.current.addSource({
        kind: "subscription",
        name: added.name,
        url: "https://calendar.test/community.ics",
      });
    });

    expect(result.current.sources).toEqual([source, added]);
    expect(result.current.events).toEqual([event]);
    expect(result.current.errors._sources).toBe("List offline");
  });
  it.each(["old data", "error"])(
    "preserves a confirmed visibility change when a pending read returns %s",
    async (outcome) => {
      const service = client();
      vi.mocked(service.getCalendarPreferences).mockRejectedValueOnce(
        new Error("Initial preferences read failed"),
      );
      const { result } = renderHook(() => useCalendarSources(service, range));
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.errors._preferences).toBeTruthy();

      let finishRead!: () => void;
      vi.mocked(service.getCalendarPreferences).mockImplementationOnce(
        () =>
          new Promise<CalendarPreferences>((resolve, reject) => {
            finishRead = () =>
              outcome === "error"
                ? reject(new Error("Late preferences read failed"))
                : resolve({ google_calendar: true, outlook: true });
          }),
      );
      const updatedEvent = { ...event, title: "Updated meeting" };
      vi.mocked(service.listCalendarSourceEvents).mockResolvedValue({
        data: [updatedEvent],
        stale: false,
        error: null,
        lastSyncedAt: null,
      });
      let refresh!: Promise<void>;
      act(() => {
        refresh = result.current.refresh();
      });
      expect(finishRead).toBeTypeOf("function");

      const saved = { google_calendar: false, outlook: true };
      vi.mocked(service.saveCalendarPreferences).mockResolvedValue(saved);
      await act(() => result.current.savePreferences(saved));
      expect(result.current.preferences).toEqual(saved);
      const warningAfterSave = result.current.errors._preferences;

      await act(async () => {
        finishRead();
        await refresh;
      });
      expect(result.current.preferences).toEqual(saved);
      expect(result.current.errors._preferences).toBeUndefined();
      expect(warningAfterSave).toBeUndefined();
      expect(result.current.events).toEqual([updatedEvent]);

      const latest = { google_calendar: false, outlook: false };
      vi.mocked(service.getCalendarPreferences).mockResolvedValue(latest);
      await act(() => result.current.refresh());
      expect(result.current.preferences).toEqual(latest);
    },
  );
  it("clears private rows after denied source access", async () => {
    const service = client();
    const { result } = renderHook(() => useCalendarSources(service, range));
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    vi.mocked(service.listCalendarSources).mockRejectedValue(
      Object.assign(new Error("Access denied"), { status: 403 }),
    );
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.sources).toEqual([]);
    expect(result.current.events).toEqual([]);
  });
  it.each(["access denied", "removed", "hidden"])(
    "does not restore unavailable events when a source changes (%s)",
    async (reason) => {
      const service = client();
      const other = { ...source, id: "personal" };
      const otherEvent = { ...event, id: "reminder", sourceId: other.id };
      vi.mocked(service.listCalendarSources).mockResolvedValue([source, other]);
      vi.mocked(service.listCalendarSourceEvents).mockImplementation(
        async (id, bounds) => {
          if (
            reason === "access denied" &&
            id === source.id &&
            bounds.from !== range.from
          ) {
            throw Object.assign(new Error("Access denied"), { status: 403 });
          }
          return {
            data: [id === source.id ? event : otherEvent],
            stale: false,
            error: null,
            lastSyncedAt: null,
          };
        },
      );
      const { result, rerender } = renderHook(
        ({ bounds }) => useCalendarSources(service, bounds),
        { initialProps: { bounds: range } },
      );
      await waitFor(() => expect(result.current.events).toHaveLength(2));

      if (reason !== "access denied") {
        vi.mocked(service.listCalendarSources).mockResolvedValue(
          reason === "removed"
            ? [other]
            : [{ ...source, visible: false }, other],
        );
      }
      rerender({
        bounds: {
          ...range,
          from: "2026-11-01T00:00:00Z",
          to: "2026-11-08T00:00:00Z",
        },
      });
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
        expect(result.current.events).toEqual([otherEvent]);
      });

      vi.mocked(service.listCalendarSources).mockImplementation(
        () => new Promise(() => {}),
      );
      rerender({ bounds: range });
      expect(result.current.events).toEqual([otherEvent]);
    },
  );
  it("retains successful events with a stale notice when a source refresh fails", async () => {
    const service = client();
    const { result } = renderHook(() => useCalendarSources(service, range));
    await waitFor(() => expect(result.current.events).toEqual([event]));
    vi.mocked(service.listCalendarSourceEvents).mockRejectedValue(
      new Error("Unavailable"),
    );
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.events).toEqual([event]);
    expect(result.current.errors.team).toBeTruthy();
  });
  it("does not show an old range while a new range is loading", async () => {
    const service = client();
    const { result, rerender } = renderHook(
      ({ bounds }) => useCalendarSources(service, bounds),
      { initialProps: { bounds: range } },
    );
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    vi.mocked(service.listCalendarSourceEvents).mockImplementation(
      () => new Promise(() => {}),
    );
    rerender({
      bounds: {
        ...range,
        from: "2026-11-01T00:00:00Z",
        to: "2026-11-08T00:00:00Z",
      },
    });
    expect(result.current.events).toEqual([]);
  });
  it("does not restore a source deleted during a pending event request", async () => {
    const service = client();
    const { result } = renderHook(() => useCalendarSources(service, range));
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    let resolve!: (page: CalendarSourceEvents) => void;
    vi.mocked(service.listCalendarSourceEvents).mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.refresh();
    });
    await waitFor(() => expect(resolve).toBeTypeOf("function"));
    vi.mocked(service.listCalendarSources).mockResolvedValue([]);
    await act(async () => {
      await result.current.removeSource("team");
    });
    await act(async () => {
      resolve({ data: [event], stale: false, error: null, lastSyncedAt: null });
      await pending;
    });
    expect(result.current.sources).toEqual([]);
    expect(result.current.events).toEqual([]);
  });
  it("refreshes other calendars when deleting a source interrupts a read", async () => {
    const service = client();
    const community = { ...source, id: "community", name: "Community" };
    const communityEvent = {
      ...event,
      id: "community-meeting",
      sourceId: community.id,
    };
    const page = (data: CalendarOccurrence[]): CalendarSourceEvents => ({
      data,
      stale: false,
      error: null,
      lastSyncedAt: null,
    });
    vi.mocked(service.listCalendarSources).mockResolvedValue([
      source,
      community,
    ]);
    vi.mocked(service.listCalendarSourceEvents).mockImplementation(async (id) =>
      page(id === source.id ? [event] : []),
    );
    const { result } = renderHook(() => useCalendarSources(service, range));
    await waitFor(() => expect(result.current.events).toEqual([event]));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let finishCommunityRead!: (result: CalendarSourceEvents) => void;
    vi.mocked(service.listCalendarSourceEvents).mockImplementation(
      async (id) =>
        id === community.id
          ? new Promise((resolve) => {
              finishCommunityRead = resolve;
            })
          : page([event]),
    );
    let refresh!: Promise<void>;
    act(() => {
      refresh = result.current.refresh();
    });
    await waitFor(() => expect(finishCommunityRead).toBeTypeOf("function"));
    vi.mocked(service.listCalendarSources).mockResolvedValue([community]);
    vi.mocked(service.listCalendarSourceEvents).mockResolvedValue(
      page([communityEvent]),
    );
    await act(() => result.current.removeSource(source.id));

    expect(result.current.sources).toEqual([community]);
    try {
      await waitFor(() =>
        expect(result.current.events).toEqual([communityEvent]),
      );
    } finally {
      await act(async () => {
        finishCommunityRead(page([]));
        await refresh;
      });
    }
    expect(result.current.events).toEqual([communityEvent]);
    expect(result.current.loading).toBe(false);
  });
  it("clears private data immediately when the principal changes", async () => {
    const service = client();
    const { result } = renderHook(() => useCalendarSources(service, range));
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    vi.mocked(service.listCalendarSources).mockImplementation(
      () => new Promise(() => {}),
    );
    act(() => window.dispatchEvent(new Event("savia:principal-changed")));
    expect(result.current.sources).toEqual([]);
    expect(result.current.events).toEqual([]);
  });
});

describe("calendar source localization", () => {
  it.each([
    ["en", "Showing the latest available copy. Sync again."],
    ["pt", "Mostramos a última cópia disponível. Sincronize novamente."],
  ])("localizes cached stale-copy warnings in %s", async (locale, text) => {
    const api = client();
    api.listCalendarSourceEvents = vi.fn(async () => ({
      data: [event],
      stale: true,
      error: null,
      lastSyncedAt: null,
    }));
    const store = memoryStore({ locale });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StoreContextProvider value={store}>
        <AppLocaleProvider>{children}</AppLocaleProvider>
      </StoreContextProvider>
    );
    const { result } = renderHook(() => useCalendarSources(api, range), {
      wrapper,
    });
    await waitFor(() => expect(result.current.errors.team).toBe(text));
    act(() => {
      store.setItem("locale", "es");
    });
    await waitFor(() =>
      expect(result.current.errors.team).toBe(
        "Mostramos la última copia disponible. Vuelve a sincronizar.",
      ),
    );
  });
});
