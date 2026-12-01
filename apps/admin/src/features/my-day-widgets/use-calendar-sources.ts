import { useMessages } from "@/i18n/core";
import { calendarSourceMessages } from "./calendar-source-messages";
type SourceError = string | { key: keyof typeof calendarSourceMessages };
import { useCallback, useEffect, useRef, useState } from "react";
import type { CalendarSourcesClient } from "@/api/personal-integrations-client";
import type {
  CalendarOccurrence,
  CalendarPreferences,
  CalendarRange,
  CalendarSource,
  CreateCalendarSourceInput,
  UpdateCalendarSourceInput,
} from "@savia/studio-shared/calendar-contracts";

type Snapshot = {
  sources: CalendarSource[];
  events: CalendarOccurrence[];
  preferences: CalendarPreferences;
  errors: Record<string, SourceError>;
  loading: boolean;
};
const empty = (loading = false): Snapshot => ({
  sources: [],
  events: [],
  preferences: { google_calendar: true, outlook: true },
  errors: {},
  loading,
});
let generation = 0;
let cache = new WeakMap<CalendarSourcesClient, Map<string, Snapshot>>();
if (typeof window !== "undefined") {
  const reset = () => {
    generation++;
    cache = new WeakMap();
  };
  window.addEventListener("savia:session-cleared", reset);
  window.addEventListener("savia:principal-changed", reset);
}
export function isCalendarSourcesClient(
  value: unknown,
): value is CalendarSourcesClient {
  if (!value || typeof value !== "object") return false;
  return [
    "listCalendarSources",
    "listCalendarSourceEvents",
    "createCalendarSource",
    "updateCalendarSource",
    "deleteCalendarSource",
    "refreshCalendarSource",
    "getCalendarPreferences",
    "saveCalendarPreferences",
  ].every(
    (key) => typeof (value as Record<string, unknown>)[key] === "function",
  );
}
const errorMessage = (error: unknown): SourceError =>
  error instanceof Error
    ? error.message
    : { key: "No pudimos leer este calendario. Vuelve a sincronizar." };
const accessDenied = (error: unknown) =>
  Boolean(
    error &&
    typeof error === "object" &&
    "status" in error &&
    [401, 403].includes(Number(error.status)),
  );

function pruneCachedEvents(
  client: CalendarSourcesClient,
  keep: (event: CalendarOccurrence) => boolean,
) {
  const records = cache.get(client);
  if (!records) return;
  for (const [key, snapshot] of records) {
    const events = snapshot.events.filter(keep);
    if (events.length !== snapshot.events.length)
      records.set(key, { ...snapshot, events });
  }
}

export function useCalendarSources(
  client: CalendarSourcesClient | undefined,
  range: CalendarRange,
) {
  const t = useMessages(calendarSourceMessages);
  const key = `${range.from}/${range.to}/${range.timeZone}`;
  const active = useRef({ client, key, generation });
  active.current = { client, key, generation };
  const revision = useRef(0);
  const preferencesRevision = useRef(0);
  const pending = useRef<{
    key: string;
    force: boolean;
    promise: Promise<void>;
  } | null>(null);
  const [state, setState] = useState(() => ({
    client,
    key,
    generation,
    snapshot: (client && cache.get(client)?.get(key)) || empty(Boolean(client)),
  }));
  const snapshot =
    state.client === client &&
    state.key === key &&
    state.generation === generation
      ? state.snapshot
      : (client && cache.get(client)?.get(key)) || empty(Boolean(client));
  const current = useRef(snapshot);
  current.current = snapshot;
  const publish = useCallback(
    (next: Snapshot) => {
      current.current = next;
      if (client) {
        let records = cache.get(client);
        if (!records) {
          records = new Map();
          cache.set(client, records);
        }
        records.set(key, next);
        if (records.size > 16) records.delete(records.keys().next().value!);
      }
      setState({ client, key, generation, snapshot: next });
    },
    [client, key],
  );

  const refresh = useCallback(
    (force = true): Promise<void> => {
      if (!client) return Promise.resolve();
      if (pending.current?.key === key && (pending.current.force || !force))
        return pending.current.promise;
      const request = ++revision.current,
        session = generation;
      const readPreferencesRevision = preferencesRevision.current;
      const isCurrent = () =>
        revision.current === request &&
        session === generation &&
        active.current.client === client &&
        active.current.key === key;
      publish({ ...current.current, loading: true });
      const promise = (async () => {
        try {
          const [sourcesResult, preferencesResult] = await Promise.allSettled([
            client.listCalendarSources(),
            client.getCalendarPreferences(),
          ]);
          if (!isCurrent()) return;
          if (sourcesResult.status === "rejected") {
            if (accessDenied(sourcesResult.reason)) cache.delete(client);
            publish({
              ...(accessDenied(sourcesResult.reason)
                ? empty()
                : current.current),
              loading: false,
              errors: {
                ...current.current.errors,
                _sources: errorMessage(sourcesResult.reason),
              },
            });
            return;
          }
          const sources = sourcesResult.value;
          const ids = new Set(
            sources
              .filter((source) => source.visible)
              .map((source) => source.id),
          );
          const visible = (event: CalendarOccurrence) =>
            ids.has(event.sourceId);
          pruneCachedEvents(client, visible);
          const currentPreferencesResult =
            readPreferencesRevision === preferencesRevision.current
              ? preferencesResult
              : undefined;
          publish({
            ...current.current,
            sources,
            preferences:
              currentPreferencesResult?.status === "fulfilled"
                ? currentPreferencesResult.value
                : current.current.preferences,
            events: current.current.events.filter(visible),
            errors:
              currentPreferencesResult?.status === "rejected"
                ? {
                    _preferences: {
                      key: "No pudimos cargar la visibilidad de tus calendarios.",
                    },
                  }
                : {},
            loading: ids.size > 0,
          });
          await Promise.all(
            sources
              .filter((source) => source.visible)
              .map(async (source) => {
                try {
                  const page = await client.listCalendarSourceEvents(
                    source.id,
                    { ...range, refresh: force },
                  );
                  if (!isCurrent()) return;
                  const errors = { ...current.current.errors };
                  if (page.stale || page.error)
                    errors[source.id] = page.error || {
                      key: "Mostramos la última copia disponible. Vuelve a sincronizar.",
                    };
                  else delete errors[source.id];
                  publish({
                    ...current.current,
                    events: [
                      ...current.current.events.filter(
                        (event) => event.sourceId !== source.id,
                      ),
                      ...page.data,
                    ],
                    sources: current.current.sources.map((item) =>
                      item.id === source.id
                        ? { ...item, lastSyncedAt: page.lastSyncedAt }
                        : item,
                    ),
                    errors,
                  });
                } catch (error) {
                  if (!isCurrent()) return;
                  const denied =
                    error &&
                    typeof error === "object" &&
                    "status" in error &&
                    [401, 403, 404].includes(Number(error.status));
                  const otherSource = (event: CalendarOccurrence) =>
                    event.sourceId !== source.id;
                  if (denied) pruneCachedEvents(client, otherSource);
                  publish({
                    ...current.current,
                    events: denied
                      ? current.current.events.filter(otherSource)
                      : current.current.events,
                    errors: {
                      ...current.current.errors,
                      [source.id]: errorMessage(error),
                    },
                  });
                }
              }),
          );
          if (isCurrent()) publish({ ...current.current, loading: false });
        } catch (error) {
          if (isCurrent())
            publish({
              ...current.current,
              loading: false,
              errors: {
                ...current.current.errors,
                _sources: errorMessage(error),
              },
            });
        } finally {
          if (revision.current === request) pending.current = null;
        }
      })();
      pending.current = { key, force, promise };
      return promise;
    },
    [client, key, range.from, range.to, range.timeZone, publish],
  );

  useEffect(() => {
    revision.current++;
    pending.current = null;
    void refresh(false);
    return () => {
      revision.current++;
      pending.current = null;
    };
  }, [refresh]);
  useEffect(() => {
    const reset = () => {
      revision.current++;
      pending.current = null;
      publish(empty(Boolean(client)));
      void refresh(false);
    };
    window.addEventListener("savia:principal-changed", reset);
    window.addEventListener("savia:session-cleared", reset);
    return () => {
      window.removeEventListener("savia:principal-changed", reset);
      window.removeEventListener("savia:session-cleared", reset);
    };
  }, [client, publish, refresh]);
  useEffect(() => {
    if (!client) return;
    const visible = () =>
      document.visibilityState !== "hidden" && navigator.onLine;
    const resume = () => {
      if (visible()) void refresh(false);
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("focus", resume);
    };
  }, [client, refresh]);

  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;
  const latestPublish = useRef(publish);
  latestPublish.current = publish;

  const requireClient = () => {
    if (!client)
      throw new Error(t("Los calendarios compartidos no están disponibles."));
    return client;
  };
  const mutateSource = async (action: () => Promise<CalendarSource>) => {
    const session = generation;
    const result = await action();
    if (session !== generation)
      throw new Error(
        t("La sesión ha cambiado. Vuelve a abrir tus calendarios."),
      );
    if (active.current.client !== client) return result;
    if (client) cache.delete(client);
    revision.current++;
    pending.current = null;
    const snapshot = current.current;
    const sources = [...snapshot.sources];
    const index = sources.findIndex((source) => source.id === result.id);
    if (index === -1) sources.push(result);
    else sources[index] = result;
    const errors = { ...snapshot.errors };
    if (!result.visible) delete errors[result.id];
    latestPublish.current({
      ...snapshot,
      sources,
      events: result.visible
        ? snapshot.events
        : snapshot.events.filter((event) => event.sourceId !== result.id),
      errors,
    });
    await latestRefresh.current(false);
    return result;
  };
  const addSource = (input: CreateCalendarSourceInput) =>
    mutateSource(() => requireClient().createCalendarSource(input));
  const updateSource = (id: string, input: UpdateCalendarSourceInput) =>
    mutateSource(() => requireClient().updateCalendarSource(id, input));
  const removeSource = async (id: string) => {
    const session = generation;
    await requireClient().deleteCalendarSource(id);
    if (session !== generation) return;
    if (active.current.client !== client) return;
    if (client) cache.delete(client);
    const interruptedRead = pending.current;
    revision.current++;
    pending.current = null;
    const errors = { ...current.current.errors };
    delete errors[id];
    latestPublish.current({
      ...current.current,
      sources: current.current.sources.filter((source) => source.id !== id),
      events: current.current.events.filter((event) => event.sourceId !== id),
      errors,
      loading: false,
    });
    if (interruptedRead) void latestRefresh.current(interruptedRead.force);
  };
  const refreshSource = (id: string) =>
    mutateSource(() => requireClient().refreshCalendarSource(id));
  const savePreferences = async (preferences: CalendarPreferences) => {
    const session = generation;
    const saved = await requireClient().saveCalendarPreferences(preferences);
    if (session === generation && active.current.client === client) {
      preferencesRevision.current++;
      if (client) cache.delete(client);
      const errors = { ...current.current.errors };
      delete errors._preferences;
      latestPublish.current({ ...current.current, preferences: saved, errors });
    }
  };
  return {
    ...snapshot,
    errors: Object.fromEntries(
      Object.entries(snapshot.errors).map(([id, error]) => [
        id,
        typeof error === "string" ? error : t(error.key),
      ]),
    ),
    refresh,
    addSource,
    updateSource,
    removeSource,
    refreshSource,
    savePreferences,
    available: Boolean(client),
  };
}
export type CalendarSourcesState = ReturnType<typeof useCalendarSources>;
