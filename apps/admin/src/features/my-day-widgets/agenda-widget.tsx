import {
  intlLocale,
  useAppLocale,
  useMessages,
  translateMessage,
} from "@/i18n/core";
import type { AppLocale } from "@/i18n/app-locale";
import { agendaMessages } from "./agenda-messages";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import { MeetingLinkActions } from "@/components/meeting-link-actions";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import GoogleCalendar from "@thesvg/react/google-calendar";
import MicrosoftOutlook from "@thesvg/react/microsoft-outlook";
import {
  CalendarDays,
  ExternalLink,
  LoaderCircle,
  Plus,
  RefreshCw,
} from "lucide-react";
import type { PersonalCalendarEvent } from "@/api/personal-integrations-client";
import type { CalendarSourcesClient } from "@/api/personal-integrations-client";
import { ApiClientError } from "@/api/api-client";
import { isReadAccessDenied } from "@/queries/read-state";
import {
  calendarRange,
  dateKey,
  normalizedEventTime,
  type CalendarViewMode,
} from "./calendar-dates";
import {
  isCalendarSourcesClient,
  useCalendarSources,
} from "./use-calendar-sources";
import { CalendarView, type WorkspaceCalendar } from "./calendar-view";
import {
  useMyDayBookings,
  type BookingAgendaClient,
} from "./use-my-day-bookings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export type CalendarProvider = "google_calendar" | "outlook";
export type CalendarEvent = PersonalCalendarEvent & {
  provider: CalendarProvider;
  connectionId?: string;
  connectionUpdatedAt?: string;
  accessRevision?: number;
};

export function samePersonalCalendarEvent(
  left: CalendarEvent,
  right: CalendarEvent,
): boolean {
  return (
    left.provider === right.provider &&
    left.id === right.id &&
    left.connectionId === right.connectionId &&
    left.accessRevision === right.accessRevision
  );
}
export type CalendarEventGroup = {
  id: string;
  title: string;
  allDay: boolean;
  startsAt: string | null;
  endsAt: string | null;
  events: CalendarEvent[];
};
type CalendarEventLink = { provider: CalendarProvider; webLink: string };
type PendingCalendarTask = {
  title: string;
  startsAt: string;
  endsAt: string;
  minutes: number;
  videoCall: boolean;
  providers: CalendarProvider[];
  createdProviders: CalendarProvider[];
  connections: Map<CalendarProvider, CalendarConnection>;
  hasOriginalAccess: (provider: CalendarProvider) => boolean;
  conferenceProvider?: "jitsi" | "zoom";
  requestId?: string;
  attendees?: string[];
};

type CalendarConnection = {
  id?: string;
  updatedAt?: string;
  status: string;
  provider: string;
};

export type PersonalIntegrationsLike = {
  listConnections: (refresh?: boolean) => Promise<CalendarConnection[]>;
  clearCache?: () => void;
  listEvents: (args: {
    provider: CalendarProvider;
    from: string;
    to: string;
    connectionVersion: string;
  }) => Promise<PersonalCalendarEvent[]>;
  createCalendarEvent: (args: {
    provider: CalendarProvider;
    connectionId?: string;
    connectionUpdatedAt?: string;
    title: string;
    startsAt: string;
    endsAt: string;
    videoCall?: boolean;
    conferenceProvider?: "jitsi" | "zoom";
    requestId?: string;
    attendees?: string[];
  }) => Promise<PersonalCalendarEvent>;
  deleteCalendarEvent?: (args: {
    provider: CalendarProvider;
    eventId: string;
    connectionId: string;
    connectionUpdatedAt?: string;
  }) => Promise<void>;
} & BookingAgendaClient;

const calendarProviderOrder: CalendarProvider[] = [
  "google_calendar",
  "outlook",
];

export function isCalendarProvider(value: string): value is CalendarProvider {
  return value === "google_calendar" || value === "outlook";
}

export function calendarProviderLabel(provider: CalendarProvider): string {
  return provider === "google_calendar" ? "Google Calendar" : "Outlook";
}

function conferenceProviderLabel(
  provider: "google_meet" | "teams" | "jitsi" | "zoom",
): string {
  return provider === "jitsi"
    ? "Jitsi"
    : provider === "zoom"
      ? "Zoom"
      : provider === "google_meet"
        ? "Google Meet"
        : "Microsoft Teams";
}

export function safeConferenceLink(
  provider: "google_meet" | "teams" | "jitsi" | "zoom" | null,
  value: string | null,
): string | undefined {
  if (!provider) return undefined;
  const safe = secureCalendarLink(value);
  if (!safe) return undefined;
  const hostname = new URL(safe).hostname.toLowerCase();
  const allowed =
    provider === "jitsi"
      ? hostname === "meet.jit.si" &&
        new URL(safe).port === "" &&
        /^\/[A-Za-z0-9_-]+$/.test(new URL(safe).pathname)
      : provider === "zoom"
        ? hostname === "zoom.us" || hostname.endsWith(".zoom.us")
        : provider === "google_meet"
          ? hostname === "meet.google.com"
          : [
              "teams.microsoft.com",
              "teams.live.com",
              "teams.cloud.microsoft",
              "gov.teams.microsoft.us",
              "dod.teams.microsoft.us",
              "teams.microsoftonline.cn",
            ].includes(hostname);
  return allowed ? safe : undefined;
}

type AgendaParams = Readonly<
  Record<string, string | number | readonly string[]>
>;
type AgendaMessage = {
  key: keyof typeof agendaMessages;
  params?: AgendaParams;
};
type AgendaFeedback = string | AgendaMessage | null;
const message = (
  key: keyof typeof agendaMessages,
  params?: AgendaParams,
): AgendaMessage => ({ key, params });
const calendarConnectionChanged = message(
  "Cambió una conexión del calendario. Revisa tu agenda antes de volver a intentar.",
);

export function isCalendarConnectionChanged(error: unknown): boolean {
  return (
    error instanceof ApiClientError &&
    error.code === "PERSONAL_INTEGRATION_CONNECTION_CHANGED"
  );
}

type AgendaSnapshot = {
  events: CalendarEvent[];
  calendarProviders: CalendarProvider[];
  zoomConnected: boolean;
  loading: boolean;
  checkingProviders: boolean;
  feedback: AgendaFeedback;
  syncError: AgendaFeedback;
};
type AgendaCacheRecord = {
  snapshot: AgendaSnapshot;
  revision: number;
  pendingRead: { deletedEvents: CalendarEvent[] } | null;
  listeners: Map<(snapshot: AgendaSnapshot) => void, () => void>;
};
type AgendaCache = {
  ranges: Map<string, AgendaCacheRecord>;
  providerAccessRevision: Record<CalendarProvider, number>;
  inventory: {
    request: number;
    calendars: Map<CalendarProvider, CalendarConnection>;
    zoomConnected: boolean;
  };
  nextInventoryRequest: number;
};
const agendaCache = new Map<PersonalIntegrationsLike, AgendaCache>();
let agendaSessionGeneration = 0;

function emptyAgendaSnapshot(): AgendaSnapshot {
  return {
    events: [],
    calendarProviders: [],
    zoomConnected: false,
    loading: true,
    checkingProviders: false,
    feedback: null,
    syncError: null,
  };
}

function agendaCacheFor(client: PersonalIntegrationsLike): AgendaCache {
  let cache = agendaCache.get(client);
  if (!cache) {
    cache = {
      ranges: new Map(),
      providerAccessRevision: { google_calendar: 0, outlook: 0 },
      inventory: { request: 0, calendars: new Map(), zoomConnected: false },
      nextInventoryRequest: 0,
    };
    agendaCache.set(client, cache);
  }
  return cache;
}

function agendaRecord(cache: AgendaCache, dayKey: string): AgendaCacheRecord {
  let record = cache.ranges.get(dayKey);
  if (!record) {
    record = {
      snapshot: emptyAgendaSnapshot(),
      revision: 0,
      pendingRead: null,
      listeners: new Map(),
    };
    cache.ranges.set(dayKey, record);
  }
  return record;
}

function publishAgenda(record: AgendaCacheRecord, snapshot: AgendaSnapshot) {
  record.snapshot = snapshot;
  for (const listener of record.listeners.keys()) listener(snapshot);
}

function reconcileCalendarConnections(
  cache: AgendaCache,
  currentRange: AgendaCacheRecord,
  request: number,
  connections: CalendarConnection[],
): CalendarProvider[] {
  // A delayed read must never replace a newer inventory for another range.
  if (request < cache.inventory.request) return [];
  const calendars = new Map<CalendarProvider, CalendarConnection>();
  for (const connection of connections) {
    if (
      connection.status === "connected" &&
      isCalendarProvider(connection.provider)
    )
      calendars.set(connection.provider, connection);
  }
  const changed = [...cache.inventory.calendars].flatMap(
    ([provider, previous]) => {
      const next = calendars.get(provider);
      return !next ||
        previous.id !== next.id ||
        previous.updatedAt !== next.updatedAt
        ? [provider]
        : [];
    },
  );
  cache.inventory = {
    request,
    calendars,
    zoomConnected: connections.some(
      (connection) =>
        connection.provider === "zoom" && connection.status === "connected",
    ),
  };
  if (!changed.length) return changed;
  for (const provider of changed) cache.providerAccessRevision[provider] += 1;
  for (const record of cache.ranges.values()) {
    const snapshot = record.snapshot;
    publishAgenda(record, {
      ...snapshot,
      events: snapshot.events.filter(
        (event) => !changed.includes(event.provider),
      ),
      calendarProviders: snapshot.calendarProviders.filter((provider) =>
        calendars.has(provider),
      ),
    });
    // One subscriber revalidates each live range, superseding its previous read.
    if (record !== currentRange) record.listeners.values().next().value?.();
  }
  return changed;
}

function clearCalendarEvents(
  cache: AgendaCache,
  error: AgendaMessage,
  provider?: CalendarProvider,
) {
  for (const calendar of provider ? [provider] : calendarProviderOrder)
    cache.providerAccessRevision[calendar] += 1;
  for (const record of cache.ranges.values()) {
    if (!provider) {
      record.revision += 1;
      record.pendingRead = null;
      publishAgenda(record, {
        ...emptyAgendaSnapshot(),
        loading: false,
        feedback: error,
        syncError: error,
      });
      continue;
    }
    const snapshot = record.snapshot;
    const events = snapshot.events.filter(
      (event) => event.provider !== provider,
    );
    if (
      events.length !== snapshot.events.length ||
      snapshot.calendarProviders.includes(provider)
    ) {
      publishAgenda(record, {
        ...snapshot,
        events,
        feedback: snapshot.feedback ?? error,
        syncError: snapshot.syncError ?? error,
      });
    }
  }
}

function clearAgendaCache() {
  agendaSessionGeneration += 1;
  for (const cache of agendaCache.values()) {
    for (const record of cache.ranges.values()) {
      record.revision += 1;
      record.pendingRead = null;
      publishAgenda(record, emptyAgendaSnapshot());
    }
  }
  agendaCache.clear();
}

if (typeof window !== "undefined") {
  window.addEventListener("savia:session-cleared", clearAgendaCache);
  window.addEventListener("savia:principal-changed", clearAgendaCache);
}

export const CALENDAR_CONNECT_MESSAGE =
  "Conecta Google Calendar u Outlook desde Mi cuenta → Mis conexiones.";
export const CALENDAR_CONNECT_NOTICE_KEY =
  "savia.my-day.calendar-connect-dismissed";

export function isCalendarConnectNoticeDismissed(): boolean {
  try {
    return localStorage.getItem(CALENDAR_CONNECT_NOTICE_KEY) === "1";
  } catch {
    return false;
  }
}

export function startOfLocalDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

export function endOfLocalDay(value: Date): Date {
  const end = startOfLocalDay(value);
  end.setDate(end.getDate() + 1);
  return end;
}

export function nextHalfHour(value = new Date()): string {
  const next = new Date(value);
  next.setMinutes(Math.ceil(next.getMinutes() / 30) * 30, 0, 0);
  return `${String(next.getHours()).padStart(2, "0")}:${String(next.getMinutes()).padStart(2, "0")}`;
}

function eventStart(day: Date, time: string): Date | undefined {
  const [hours, minutes] = time.split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return undefined;
  return new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    hours,
    minutes,
  );
}

function localDateFromInput(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const [, year, month, day] = match.map(Number);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
    ? parsed
    : undefined;
}

export function formatDay(value: Date, locale: AppLocale = "es"): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(value);
}

function formatTime(value: string | null, locale: AppLocale): string {
  if (!value) return translateMessage(agendaMessages, "Sin hora", locale);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(intlLocale(locale), {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function secureCalendarLink(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

function sorted(events: CalendarEvent[]): CalendarEvent[] {
  return [...events].sort((left, right) =>
    normalizedEventTime(left.startsAt).localeCompare(
      normalizedEventTime(right.startsAt),
    ),
  );
}

function eventTitle(event: CalendarEvent): string {
  return event.title?.trim() || "Evento sin título";
}

function eventGroupId(event: CalendarEvent, allDay: boolean): string {
  return [
    allDay ? "all-day" : "timed",
    eventTitle(event).replaceAll(/\s+/g, " ").toLocaleLowerCase("es-CO"),
    normalizedEventTime(event.startsAt),
    normalizedEventTime(event.endsAt),
  ].join("\u0000");
}

export function groupCalendarEvents(
  events: CalendarEvent[],
): CalendarEventGroup[] {
  const groups = new Map<string, CalendarEventGroup>();
  for (const event of sorted(events)) {
    const allDay =
      event.allDay ?? /^\d{4}-\d{2}-\d{2}$/.test(event.startsAt ?? "");
    const id = eventGroupId(event, allDay);
    const group = groups.get(id);
    if (group) {
      group.events.push(event);
      continue;
    }
    groups.set(id, {
      id,
      title: eventTitle(event),
      allDay,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      events: [event],
    });
  }
  return [...groups.values()];
}

function groupProviders(group: CalendarEventGroup): CalendarProvider[] {
  return calendarProviderOrder.filter((provider) =>
    group.events.some((event) => event.provider === provider),
  );
}

function groupCalendarLinks(group: CalendarEventGroup): CalendarEventLink[] {
  return calendarProviderOrder.flatMap((provider) => {
    const event = group.events.find(
      (candidate) =>
        candidate.provider === provider &&
        secureCalendarLink(candidate.webLink),
    );
    const webLink = event && secureCalendarLink(event.webLink);
    return webLink ? [{ provider, webLink }] : [];
  });
}

function calendarProviderIcon(provider: CalendarProvider) {
  return provider === "google_calendar" ? GoogleCalendar : MicrosoftOutlook;
}

function CalendarProviderIcon({ provider }: { provider: CalendarProvider }) {
  const t = useMessages(agendaMessages);
  const Icon = calendarProviderIcon(provider);
  const displayName = calendarProviderLabel(provider);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          aria-label={t("Logo de %{name}", { name: displayName })}
          className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-foreground"
          role="img"
        >
          <Icon aria-hidden="true" className="size-4" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {displayName}
      </TooltipContent>
    </Tooltip>
  );
}

function feedbackFrom(_error: unknown): AgendaMessage {
  return message("No pudimos sincronizar tus agendas.");
}

function calendarSyncFeedback(providers: CalendarProvider[]): AgendaMessage {
  return message("No se pudo sincronizar %{providers}.", {
    providers: providers.map(calendarProviderLabel),
  });
}

export function useMyDayAgenda(
  personalIntegrations?: PersonalIntegrationsLike &
    Partial<CalendarSourcesClient>,
  options?: { from: string; to: string },
) {
  const locale = useAppLocale();
  const localizeFeedback = (value: AgendaFeedback) =>
    typeof value === "object" && value
      ? translateMessage(
          agendaMessages,
          value.key,
          locale,
          Object.fromEntries(
            Object.entries(value.params ?? {}).map(([key, param]) => [
              key,
              Array.isArray(param)
                ? new Intl.ListFormat(intlLocale(locale)).format(param)
                : param,
            ]),
          ) as Record<string, string | number>,
        )
      : value;
  const [day] = useState(() => startOfLocalDay(new Date()));
  const [selectedDay, setSelectedDay] = useState(day);
  const [view, setView] = useState<CalendarViewMode>("day");
  const bounds = useMemo(
    () => calendarRange(selectedDay, view),
    [selectedDay, view],
  );
  const from = options?.from ?? bounds.from;
  const to = options?.to ?? bounds.to;
  const dayKey = `${from}/${to}`;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const bookings = useMyDayBookings(personalIntegrations, {
    from,
    to,
    timeZone,
  });
  const sources = useCalendarSources(
    isCalendarSourcesClient(personalIntegrations)
      ? personalIntegrations
      : undefined,
    { from, to, timeZone },
  );
  const record = personalIntegrations
    ? agendaRecord(agendaCacheFor(personalIntegrations), dayKey)
    : undefined;
  const [snapshotState, setSnapshot] = useState<AgendaSnapshot>(
    () => record?.snapshot ?? emptyAgendaSnapshot(),
  );
  const [snapshotOwner, setSnapshotOwner] = useState(personalIntegrations);
  const [snapshotKey, setSnapshotKey] = useState(dayKey);
  const [localEvents, setLocalEvents] = useState<CalendarEvent[]>([]);
  const localEventsRef = useRef(localEvents);
  localEventsRef.current = localEvents;
  const generationRef = useRef(agendaSessionGeneration);
  const snapshotSession = agendaSessionGeneration;

  const dismissConnectNotice = useCallback(() => {
    try {
      localStorage.setItem(CALENDAR_CONNECT_NOTICE_KEY, "1");
    } catch {
      // storage unavailable: dismiss for this session only
    }
    setFeedback((current) =>
      typeof current === "object" && current?.key === CALENDAR_CONNECT_MESSAGE
        ? null
        : current,
    );
  }, []);

  const range = useMemo(() => ({ from, to }), [from, to]);
  const snapshot =
    snapshotOwner === personalIntegrations && snapshotKey === dayKey
      ? snapshotState
      : (record?.snapshot ?? emptyAgendaSnapshot());
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const events = record ? snapshot.events : localEvents;
  const calendarProviders = record ? snapshot.calendarProviders : [];
  const loading = record ? snapshot.loading : false;
  const feedback = localizeFeedback(snapshot.feedback);
  const eventGroups = useMemo(() => groupCalendarEvents(events), [events]);

  const refresh = useCallback(
    async (background = false) => {
      if (!personalIntegrations) {
        return;
      }
      const cache = agendaCacheFor(personalIntegrations);
      const target = agendaRecord(cache, dayKey);
      if (background && target.pendingRead) return;
      const generation = agendaSessionGeneration;
      generationRef.current = generation;
      const requestRevision = ++target.revision;
      const providerAccess = { ...cache.providerAccessRevision };
      const accessChanged = (provider: CalendarProvider) =>
        providerAccess[provider] !== cache.providerAccessRevision[provider];
      const inventoryRequest = ++cache.nextInventoryRequest;
      const startedWithEventIds = new Set(
        target.snapshot.events.map((event) => `${event.provider}:${event.id}`),
      );
      const isCurrent = () =>
        generation === agendaSessionGeneration &&
        generationRef.current === generation &&
        target.revision === requestRevision;
      const deletedEvents: CalendarEvent[] = [];
      target.pendingRead = { deletedEvents };
      const initialRead =
        target.snapshot.loading && !target.snapshot.events.length;
      publishAgenda(target, {
        ...target.snapshot,
        checkingProviders: true,
        feedback: initialRead ? null : target.snapshot.feedback,
        syncError: initialRead ? null : target.snapshot.syncError,
      });
      try {
        const connections = await personalIntegrations.listConnections(true);
        if (!isCurrent()) return;
        for (const provider of reconcileCalendarConnections(
          cache,
          target,
          inventoryRequest,
          connections,
        ))
          providerAccess[provider] = cache.providerAccessRevision[provider];
        const { calendars, zoomConnected } = cache.inventory;
        publishAgenda(target, {
          ...target.snapshot,
          calendarProviders: [...calendars.keys()],
          zoomConnected,
          events: target.snapshot.events.filter((event) =>
            calendars.has(event.provider),
          ),
          feedback: null,
          syncError: null,
        });
        if (calendars.size === 0) {
          publishAgenda(target, {
            events: [],
            calendarProviders: [],
            zoomConnected: false,
            loading: false,
            checkingProviders: false,
            syncError: null,
            feedback: isCalendarConnectNoticeDismissed()
              ? null
              : message(CALENDAR_CONNECT_MESSAGE),
          });
          return;
        }
        const failedProviders = new Set<CalendarProvider>();
        const syncFailure = () => {
          const failed = target.snapshot.calendarProviders.filter(
            (provider) =>
              failedProviders.has(provider) || accessChanged(provider),
          );
          return failed.length > 0 ? calendarSyncFeedback(failed) : null;
        };
        await Promise.all(
          [...calendars].map(async ([provider, connection]) => {
            if (accessChanged(provider)) return;
            try {
              const providerEvents = await personalIntegrations.listEvents({
                provider,
                ...range,
                connectionVersion: JSON.stringify([
                  connection.id,
                  connection.updatedAt,
                  providerAccess[provider],
                ]),
              });
              if (!isCurrent() || accessChanged(provider)) return;
              const withoutProvider = target.snapshot.events.filter(
                (event) => event.provider !== provider,
              );
              const addedWhilePending = target.snapshot.events.filter(
                (event) =>
                  event.provider === provider &&
                  !startedWithEventIds.has(`${event.provider}:${event.id}`),
              );
              const refreshedEvents = [
                ...providerEvents
                  .map((event) => ({
                    ...event,
                    provider,
                    connectionId: connection.id,
                    connectionUpdatedAt: connection.updatedAt,
                    accessRevision: providerAccess[provider],
                  }))
                  .filter(
                    (event) =>
                      !deletedEvents.some((deleted) =>
                        samePersonalCalendarEvent(event, deleted),
                      ),
                  ),
                ...addedWhilePending,
              ];
              const uniqueRefreshedEvents = refreshedEvents.filter(
                (event, index, values) =>
                  values.findIndex(
                    (candidate) =>
                      candidate.provider === event.provider &&
                      candidate.id === event.id,
                  ) === index,
              );
              const nextEvents = [...withoutProvider, ...uniqueRefreshedEvents];
              const feedback = syncFailure();
              publishAgenda(target, {
                ...target.snapshot,
                events: sorted(nextEvents),
                loading: false,
                feedback,
                syncError: feedback,
              });
            } catch (error) {
              if (!isCurrent() || accessChanged(provider)) return;
              failedProviders.add(provider);
              if (isReadAccessDenied(error))
                clearCalendarEvents(
                  cache,
                  calendarSyncFeedback([provider]),
                  provider,
                );
              const feedback = syncFailure();
              publishAgenda(target, {
                ...target.snapshot,
                loading: false,
                feedback,
                syncError: feedback,
              });
            }
          }),
        );
        if (!isCurrent()) return;
        const feedback = syncFailure();
        publishAgenda(target, {
          ...target.snapshot,
          loading: false,
          checkingProviders: false,
          feedback: target.snapshot.feedback ?? feedback,
          syncError: feedback,
        });
      } catch (error) {
        if (isCurrent()) {
          if (inventoryRequest < cache.inventory.request) {
            publishAgenda(target, {
              ...target.snapshot,
              loading: false,
              checkingProviders: false,
            });
            return;
          }
          const feedback = feedbackFrom(error);
          if (isReadAccessDenied(error)) {
            cache.inventory.request = inventoryRequest;
            clearCalendarEvents(cache, feedback);
            return;
          }
          publishAgenda(target, {
            ...target.snapshot,
            loading: false,
            checkingProviders: false,
            feedback,
            syncError: feedback,
          });
        }
      } finally {
        if (isCurrent()) target.pendingRead = null;
      }
    },
    [dayKey, range, personalIntegrations],
  );

  async function refreshAgenda() {
    await Promise.all([refresh(), sources.refresh(), bookings.refresh()]);
  }

  useRealtimeRefresh({
    topics: ["personal-integrations"],
    enabled: Boolean(personalIntegrations),
    refreshScope: personalIntegrations,
    refresh: () => {
      // An inventory read started before this hint may still be in flight.
      // Let every dashboard consumer join the replacement request.
      personalIntegrations?.clearCache?.();
      return refreshAgenda();
    },
  });

  useEffect(() => {
    if (!record) return;
    const listener = (next: AgendaSnapshot) => {
      setSnapshot(next);
      setSnapshotKey(dayKey);
    };
    record.listeners.set(listener, () => void refresh());
    setSnapshot(record.snapshot);
    setSnapshotOwner(personalIntegrations);
    setSnapshotKey(dayKey);
    void refresh(true);
    return () => {
      record.listeners.delete(listener);
    };
  }, [record, refresh, personalIntegrations, dayKey]);

  useEffect(() => {
    const reset = () => {
      generationRef.current = agendaSessionGeneration;
      setSnapshot(emptyAgendaSnapshot());
      setSnapshotOwner(personalIntegrations);
      setLocalEvents([]);
      localEventsRef.current = [];
      void refresh(true);
    };
    window.addEventListener("savia:session-cleared", reset);
    window.addEventListener("savia:principal-changed", reset);
    return () => {
      window.removeEventListener("savia:session-cleared", reset);
      window.removeEventListener("savia:principal-changed", reset);
    };
  }, [personalIntegrations, refresh]);

  useEffect(() => {
    if (!personalIntegrations) return;
    const visible = () =>
      document.visibilityState !== "hidden" && navigator.onLine;
    const resume = () => {
      if (visible()) void refresh(true);
    };
    // Local connection changes must supersede any earlier inventory read,
    // including when this agenda is already mounted in the dashboard.
    const connectionsChanged = () => void refresh();
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    window.addEventListener(
      "savia:personal-integrations-changed",
      connectionsChanged,
    );
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener(
        "savia:personal-integrations-changed",
        connectionsChanged,
      );
      document.removeEventListener("visibilitychange", resume);
    };
  }, [personalIntegrations, refresh]);

  const setEvents = useCallback<
    React.Dispatch<React.SetStateAction<CalendarEvent[]>>
  >(
    (update) => {
      if (snapshotSession !== agendaSessionGeneration) return;
      if (record) {
        const events =
          typeof update === "function"
            ? update(record.snapshot.events)
            : update;
        const visibleEvents = events.filter((event) => {
          if (!event.startsAt) return false;
          const end = event.endsAt ?? event.startsAt;
          if (event.allDay || /^\d{4}-\d{2}-\d{2}$/.test(event.startsAt))
            return (
              event.startsAt < dateKey(new Date(to)) &&
              end > dateKey(new Date(from))
            );
          const startsAt = Date.parse(event.startsAt),
            endsAt = Date.parse(end);
          return (
            startsAt < Date.parse(to) &&
            (endsAt > Date.parse(from) ||
              (endsAt === startsAt && startsAt >= Date.parse(from)))
          );
        });
        publishAgenda(record, {
          ...record.snapshot,
          events: sorted(visibleEvents),
        });
      } else {
        const events =
          typeof update === "function"
            ? update(localEventsRef.current)
            : update;
        localEventsRef.current = events;
        setLocalEvents(events);
      }
    },
    [record, from, to, snapshotSession],
  );

  const setFeedback = useCallback<
    React.Dispatch<React.SetStateAction<AgendaFeedback>>
  >(
    (update) => {
      if (snapshotSession !== agendaSessionGeneration) return;
      const next =
        typeof update === "function"
          ? update(snapshotRef.current.feedback)
          : update;
      if (record) publishAgenda(record, { ...record.snapshot, feedback: next });
      else setSnapshot((current) => ({ ...current, feedback: next }));
    },
    [record, snapshotSession],
  );

  return {
    day,
    selectedDay,
    setSelectedDay,
    view,
    setView,
    bounds,
    timeZone,
    sources,
    personalIntegrations,
    events,
    setEvents,
    removeDeletedEvent: (event: CalendarEvent) => {
      if (!personalIntegrations || snapshotSession !== agendaSessionGeneration)
        return;
      const cache = agendaCache.get(personalIntegrations);
      if (!cache) return;
      for (const record of cache.ranges.values()) {
        // A read already in progress can still contain the removed event.
        record.pendingRead?.deletedEvents.push(event);
        const snapshot = record.snapshot;
        const events = snapshot.events.filter(
          (candidate) => !samePersonalCalendarEvent(candidate, event),
        );
        if (events.length !== snapshot.events.length)
          publishAgenda(record, { ...snapshot, events });
      }
    },
    isCalendarConnectionCurrent: (event: CalendarEvent) => {
      const cache =
        personalIntegrations && agendaCache.get(personalIntegrations);
      const connection = cache?.inventory.calendars.get(event.provider);
      return (
        snapshotSession === agendaSessionGeneration &&
        cache !== undefined &&
        !!connection &&
        connection.id === event.connectionId &&
        connection.updatedAt === event.connectionUpdatedAt &&
        cache.providerAccessRevision[event.provider] === event.accessRevision
      );
    },
    eventGroups,
    calendarProviders,
    zoomConnected: snapshot.zoomConnected,
    loading: loading || bookings.loading,
    checkingCalendars:
      loading ||
      bookings.loading ||
      sources.loading ||
      snapshot.checkingProviders,
    bookings,
    feedback,
    syncError: localizeFeedback(snapshot.syncError),
    isCalendarConnectNotice:
      typeof snapshot.feedback === "object" &&
      snapshot.feedback?.key === CALENDAR_CONNECT_MESSAGE,
    setFeedback,
    dismissConnectNotice,
    reloadChangedCalendars: async (providers: CalendarProvider[]) => {
      if (!personalIntegrations || snapshotSession !== agendaSessionGeneration)
        return;
      const cache = agendaCache.get(personalIntegrations);
      if (!cache) return;
      personalIntegrations.clearCache?.();
      for (const provider of providers)
        clearCalendarEvents(cache, calendarConnectionChanged, provider);
      try {
        await refresh();
      } finally {
        setFeedback(calendarConnectionChanged);
      }
    },
    refresh: refreshAgenda,
  };
}

export type AgendaState = ReturnType<typeof useMyDayAgenda>;

export function AgendaWidgetBody({
  agenda,
  showRefresh,
  workspace,
}: {
  agenda: AgendaState;
  showRefresh?: boolean;
  workspace?: WorkspaceCalendar;
}) {
  const visibleEvents = agenda.events.filter(
    (event) => agenda.sources.preferences[event.provider],
  );
  return (
    <CalendarView
      agenda={agenda}
      showRefresh={showRefresh}
      workspace={workspace}
      legacyDay={
        <ProviderAgendaBody
          agenda={{
            ...agenda,
            events: visibleEvents,
            eventGroups: groupCalendarEvents(visibleEvents),
            loading: agenda.checkingCalendars,
          }}
        />
      }
    />
  );
}

function ProviderAgendaBody({ agenda }: { agenda: AgendaState }) {
  const t = useMessages(agendaMessages);
  const locale = useAppLocale();
  const { eventGroups, loading, refresh } = agenda;

  if (loading && !eventGroups.length) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={t("Cargando agenda…")}
        className="space-y-3"
      >
        <span className="sr-only">{t("Cargando agenda…")}</span>
        <div className="divide-y rounded-xl border border-border/60 bg-card">
          {Array.from({ length: 3 }, (_, index) => (
            <div
              key={index}
              className="flex flex-wrap items-center gap-3 px-4 py-3.5"
            >
              <Skeleton className="h-4 w-20" />
              <div className="min-w-44 flex-1 space-y-2">
                <Skeleton className="h-4 w-44" />
                <Skeleton className="h-3 w-28" />
              </div>
              <Skeleton className="size-6 rounded-md" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (eventGroups.length === 0) {
    return (
      <div
        className="flex min-h-44 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/40 px-6 py-8 text-center"
        data-testid="my-day-agenda-empty"
      >
        <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 ring-1 ring-primary/20">
          <CalendarDays aria-hidden="true" className="size-6 text-primary" />
        </div>
        <h3 className="mt-4 text-base font-semibold text-foreground">
          {agenda.selectedDay.toDateString() === agenda.day.toDateString()
            ? t("Sin eventos para hoy")
            : t("Sin eventos para este día")}
        </h3>
        <p className="mt-1.5 max-w-sm text-sm leading-6 text-muted-foreground">
          {t(
            "Tu agenda está libre. Crea una tarea para bloquear tiempo en tu calendario.",
          )}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            title={t("Agregar tarea")}
            onClick={() =>
              document.getElementById("my-day-task")?.focus({
                preventScroll: false,
              })
            }
          >
            <Plus aria-hidden="true" className="size-4 sm:hidden" />
            <span>{t("Agregar tarea")}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            title={t("Sincronizar")}
            onClick={() => void refresh()}
          >
            <RefreshCw aria-hidden="true" className="size-3.5" />
            <span>{t("Sincronizar")}</span>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <ul className="divide-y rounded-xl border border-border/60 bg-card">
      {eventGroups.map((group) => {
        const linkedCalendars = groupCalendarLinks(group);
        const linkedCalendar = linkedCalendars[0];
        const providers = groupProviders(group);
        const conference = group.events.find(
          (event) => event.conference,
        )?.conference;
        const joinUrl =
          conference?.status === "ready"
            ? safeConferenceLink(conference.provider, conference.joinUrl)
            : undefined;
        return (
          <li
            key={group.id}
            className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
          >
            <span className="min-w-20 text-sm font-semibold tabular-nums text-muted-foreground">
              {group.allDay
                ? t("Todo el día")
                : formatTime(group.startsAt, locale)}
            </span>
            <div className="min-w-44 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium leading-5">
                  {group.events[0]?.title?.trim() || t("Evento sin título")}
                </p>
                <div
                  aria-label={t("Agendada en %{providers}", {
                    providers: new Intl.ListFormat(intlLocale(locale)).format(
                      providers.map(calendarProviderLabel),
                    ),
                  })}
                  className="flex items-center gap-1"
                >
                  {providers.map((provider) => (
                    <CalendarProviderIcon key={provider} provider={provider} />
                  ))}
                </div>
                <span className="text-xs text-muted-foreground">
                  {t("Agendada en %{providers}", {
                    providers: new Intl.ListFormat(intlLocale(locale)).format(
                      providers.map(calendarProviderLabel),
                    ),
                  })}
                </span>
              </div>
              {!group.allDay ? (
                <p className="text-sm tabular-nums text-muted-foreground">
                  {t("Hasta %{time}", {
                    time: formatTime(group.endsAt, locale),
                  })}
                </p>
              ) : null}
              {conference ? (
                conference.status === "ready" && joinUrl ? (
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <a
                      className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                      href={joinUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t("Unirse a %{provider}", {
                        provider: conferenceProviderLabel(conference.provider!),
                      })}
                    >
                      {t("Unirse a %{provider}", {
                        provider: conferenceProviderLabel(conference.provider!),
                      })}
                      <ExternalLink className="size-3.5" />
                    </a>
                    <MeetingLinkActions url={joinUrl} />
                  </div>
                ) : (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {conference.status === "pending"
                      ? t("El enlace de la reunión se está preparando.")
                      : conference.status === "unsupported"
                        ? t(
                            "Las videollamadas no son compatibles con esta cuenta de calendario.",
                          )
                        : conference.status === "failed"
                          ? t("No se pudo crear el enlace de la reunión.")
                          : t("El enlace de la reunión no está disponible.")}
                  </p>
                )
              ) : null}
            </div>
            {linkedCalendars.length > 1 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto gap-1 px-0 py-0"
                    aria-label={t("Ver en calendario")}
                  >
                    {t("Ver")}
                    <ExternalLink className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {linkedCalendars.map(({ provider, webLink }) => {
                    const Icon = calendarProviderIcon(provider);
                    return (
                      <DropdownMenuItem asChild key={provider}>
                        <a
                          aria-label={t("Abrir en %{provider}", {
                            provider: calendarProviderLabel(provider),
                          })}
                          href={webLink}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <Icon aria-hidden="true" className="size-4" />
                          {calendarProviderLabel(provider)}
                          <ExternalLink className="ml-auto size-3.5" />
                        </a>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : linkedCalendar ? (
              <a
                aria-label={t("Ver en %{provider}", {
                  provider: calendarProviderLabel(linkedCalendar.provider),
                })}
                className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                href={linkedCalendar.webLink}
                target="_blank"
                rel="noreferrer"
              >
                {t("Ver")}
                <ExternalLink className="size-3.5" />
              </a>
            ) : (
              <span className="text-sm text-muted-foreground">
                {t("Enlace no disponible")}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function QuickTaskWidgetBody({
  agenda,
  personalIntegrations,
}: {
  agenda: AgendaState;
  personalIntegrations?: PersonalIntegrationsLike;
}) {
  const t = useMessages(agendaMessages);
  const locale = useAppLocale();
  const list = (providers: CalendarProvider[]) =>
    new Intl.ListFormat(intlLocale(locale), { type: "conjunction" }).format(
      providers.map(calendarProviderLabel),
    );
  const [title, setTitle] = useState("");
  const [time, setTime] = useState(nextHalfHour);
  const [duration, setDuration] = useState("30");
  const [videoCall, setVideoCall] = useState(false);
  const [conferencePlatform, setConferencePlatform] = useState<
    "automatic" | "jitsi" | "zoom"
  >("automatic");
  const [guestEmails, setGuestEmails] = useState("");
  const [callDate, setCallDate] = useState(() => dateKey(new Date()));
  const [selectedDestination, setSelectedDestination] = useState<
    CalendarProvider | ""
  >("");
  const [pendingTask, setPendingTask] = useState<PendingCalendarTask | null>(
    null,
  );
  const [creating, setCreating] = useState(false);
  const creationGeneration = useRef(0);
  const { day, calendarProviders, setEvents, setFeedback } = agenda;
  const pendingCallCalendar = pendingTask?.videoCall
    ? pendingTask.providers[0]
    : undefined;

  useEffect(() => {
    const reset = () => {
      creationGeneration.current += 1;
      setPendingTask(null);
      setTitle("");
      setCreating(false);
      setVideoCall(false);
      setConferencePlatform("automatic");
      setGuestEmails("");
      setCallDate(dateKey(new Date()));
      setSelectedDestination("");
    };
    reset();
    window.addEventListener("savia:principal-changed", reset);
    window.addEventListener("savia:session-cleared", reset);
    return () => {
      creationGeneration.current += 1;
      window.removeEventListener("savia:principal-changed", reset);
      window.removeEventListener("savia:session-cleared", reset);
    };
  }, [personalIntegrations]);

  function prepareEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!personalIntegrations) return;
    const startsAt = eventStart(
      videoCall ? (localDateFromInput(callDate) ?? new Date(Number.NaN)) : day,
      time,
    );
    const minutes = Number(duration);
    if (
      !title.trim() ||
      !startsAt ||
      Number.isNaN(startsAt.getTime()) ||
      !Number.isInteger(minutes) ||
      minutes < 5
    ) {
      setFeedback(
        message(
          "Indica una tarea, una hora válida y una duración de al menos 5 minutos.",
        ),
      );
      return;
    }
    if (calendarProviders.length === 0) {
      setFeedback(message(CALENDAR_CONNECT_MESSAGE));
      return;
    }
    const attendees = videoCall
      ? [
          ...new Set(
            guestEmails
              .split(",")
              .map((email) => email.trim().toLowerCase())
              .filter(Boolean),
          ),
        ]
      : [];
    if (attendees.length > 50) {
      setFeedback(message("Puedes invitar hasta 50 personas."));
      return;
    }
    if (videoCall && conferencePlatform === "zoom" && !agenda.zoomConnected) {
      setFeedback(message("Conecta Zoom para crear videollamadas."));
      return;
    }
    const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
    const destination =
      selectedDestination && calendarProviders.includes(selectedDestination)
        ? selectedDestination
        : calendarProviders[0];
    const cache = agendaCache.get(personalIntegrations);
    const providerAccess = { ...cache?.providerAccessRevision };
    setFeedback(null);
    setPendingTask({
      title: title.trim(),
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      minutes,
      videoCall,
      providers: videoCall ? [destination] : calendarProviders,
      createdProviders: [],
      connections: new Map(cache?.inventory.calendars),
      ...(!videoCall ? { requestId: crypto.randomUUID() } : {}),
      hasOriginalAccess: (provider) =>
        cache !== undefined &&
        cache === agendaCache.get(personalIntegrations) &&
        providerAccess[provider] === cache.providerAccessRevision[provider],
      ...(videoCall
        ? {
            ...(conferencePlatform === "jitsi"
              ? { conferenceProvider: "jitsi" as const }
              : conferencePlatform === "zoom"
                ? {
                    conferenceProvider: "zoom" as const,
                    requestId: crypto.randomUUID(),
                  }
                : {}),
            ...(attendees.length ? { attendees } : {}),
          }
        : {}),
    });
  }

  async function createEvent() {
    if (!pendingTask || !personalIntegrations) return;
    if (
      pendingTask.providers.some(
        (provider) =>
          !calendarProviders.includes(provider) ||
          !pendingTask.hasOriginalAccess(provider),
      )
    ) {
      setFeedback(calendarConnectionChanged);
      setPendingTask(null);
      return;
    }
    setCreating(true);
    setFeedback(null);
    let closeConfirmation = true;
    const generation = creationGeneration.current;
    try {
      const results = await Promise.all(
        pendingTask.providers.map(async (provider) => {
          const connection = pendingTask.connections.get(provider);
          try {
            return {
              provider,
              event: await personalIntegrations.createCalendarEvent({
                provider,
                ...(connection?.id === undefined
                  ? {}
                  : { connectionId: connection.id }),
                ...(connection?.updatedAt === undefined
                  ? {}
                  : { connectionUpdatedAt: connection.updatedAt }),
                title: pendingTask.title,
                startsAt: pendingTask.startsAt,
                endsAt: pendingTask.endsAt,
                ...(pendingTask.requestId
                  ? { requestId: pendingTask.requestId }
                  : {}),
                ...(pendingTask.videoCall
                  ? {
                      videoCall: true,
                      ...(pendingTask.conferenceProvider
                        ? { conferenceProvider: pendingTask.conferenceProvider }
                        : {}),
                      ...(pendingTask.attendees?.length
                        ? { attendees: pendingTask.attendees }
                        : {}),
                    }
                  : {}),
              }),
            };
          } catch (error) {
            return {
              provider,
              staleConnection: isCalendarConnectionChanged(error),
            };
          }
        }),
      );
      if (generation !== creationGeneration.current) return;
      const cache = agendaCache.get(personalIntegrations);
      const changedProviders = results.filter(
        ({ provider, staleConnection }) =>
          staleConnection && pendingTask.hasOriginalAccess(provider),
      );
      if (changedProviders.length > 0) {
        await agenda.reloadChangedCalendars(
          changedProviders.map(({ provider }) => provider),
        );
        if (generation !== creationGeneration.current) return;
      }
      const currentResults = results.filter(
        ({ provider, staleConnection }) =>
          !staleConnection && pendingTask.hasOriginalAccess(provider),
      );
      const changedConnections = currentResults.length !== results.length;
      const created = currentResults.flatMap(({ event, provider }) =>
        event
          ? [
              {
                ...event,
                provider,
                connectionUpdatedAt:
                  cache?.inventory.calendars.get(provider)?.updatedAt,
                accessRevision: cache?.providerAccessRevision[provider],
              },
            ]
          : [],
      );
      const failedProviderIds = currentResults.flatMap((result) =>
        result.event ? [] : [result.provider],
      );
      const failedProviders = failedProviderIds.map(calendarProviderLabel);
      const canRetryCurrentFailures =
        !pendingTask.videoCall && failedProviderIds.length > 0;
      if (created.length === 0) {
        closeConfirmation =
          (changedConnections && !canRetryCurrentFailures) ||
          (pendingTask.videoCall && pendingTask.conferenceProvider !== "zoom");
        if (canRetryCurrentFailures)
          setPendingTask({ ...pendingTask, providers: failedProviderIds });
        setFeedback(
          changedConnections && pendingTask.createdProviders.length > 0
            ? message(
                "La tarea quedó creada en %{providers}. Cambió una conexión del calendario. Revisa tu agenda antes de volver a intentar.",
                {
                  providers: pendingTask.createdProviders.map(
                    calendarProviderLabel,
                  ),
                },
              )
            : changedConnections
              ? failedProviders.length > 0
                ? message(
                    "No se pudo crear la tarea en %{failed}. Cambió una conexión del calendario. Revisa tu agenda antes de volver a intentar.",
                    { failed: failedProviders },
                  )
                : calendarConnectionChanged
              : pendingTask.createdProviders.length > 0
                ? message(
                    "La tarea quedó creada en %{providers}. No se pudo crear en %{failed}.",
                    {
                      providers: pendingTask.createdProviders.map(
                        calendarProviderLabel,
                      ),
                      failed: failedProviders,
                    },
                  )
                : message(
                    "No pudimos crear la tarea en tus calendarios conectados.",
                  ),
        );
        return;
      }
      setEvents((current) => [
        ...current,
        ...created.filter(
          (event) =>
            !current.some((existing) =>
              samePersonalCalendarEvent(existing, event),
            ),
        ),
      ]);
      setTitle("");
      setGuestEmails("");
      const allSuccessfulProviders = [
        ...pendingTask.createdProviders,
        ...created.map(({ provider }) => provider),
      ];
      const allSuccessfulNames = allSuccessfulProviders.map(
        calendarProviderLabel,
      );
      setFeedback(
        changedConnections
          ? message(
              "La tarea quedó creada en %{providers}. Cambió una conexión del calendario. Revisa tu agenda antes de volver a intentar.",
              { providers: allSuccessfulNames },
            )
          : failedProviders.length > 0
            ? message(
                "La tarea quedó creada en %{providers}. No se pudo crear en %{failed}.",
                {
                  providers: allSuccessfulNames,
                  failed: failedProviders,
                },
              )
            : message("La tarea quedó creada en %{providers}.", {
                providers: allSuccessfulNames,
              }),
      );
      if (canRetryCurrentFailures) {
        closeConfirmation = false;
        setPendingTask({
          ...pendingTask,
          providers: failedProviderIds,
          createdProviders: allSuccessfulProviders,
        });
      }
    } finally {
      if (generation === creationGeneration.current) {
        setCreating(false);
        if (closeConfirmation) setPendingTask(null);
      }
    }
  }

  const connectCalendar =
    !calendarProviders.length && !agenda.checkingCalendars ? (
      <div className="space-y-3 text-sm leading-5 text-muted-foreground">
        <p>
          {t("Conecta un calendario para habilitar la creación de tareas.")}
        </p>
        <Button asChild variant="outline" className="min-h-11 text-foreground">
          <a href="#/my-integrations?tab=connections">
            {t("Connect a calendar")}
          </a>
        </Button>
      </div>
    ) : null;

  // Preserve the draft and confirmation if access changes while editing.
  if (
    !calendarProviders.length &&
    !title &&
    !videoCall &&
    !pendingTask &&
    !creating
  ) {
    return connectCalendar ?? <Skeleton className="h-24 w-full" />;
  }

  return (
    <>
      <form className="@container/task space-y-4" onSubmit={prepareEvent}>
        <p className="text-xs text-muted-foreground">
          {videoCall
            ? t("Fecha: %{date}", {
                date: formatDay(localDateFromInput(callDate) ?? day, locale),
              })
            : `${t("Crear para hoy:")} ${formatDay(day, locale)}`}
        </p>
        <div className="grid gap-4 @min-[36rem]/task:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)]">
          <div className="min-w-0 space-y-2">
            <Label htmlFor="my-day-task">{t("Tarea")}</Label>
            <Input
              id="my-day-task"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("Ej. Preparar propuesta")}
              maxLength={2000}
              required
            />
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
            <div className="space-y-2">
              <Label htmlFor="my-day-time">{t("Hora")}</Label>
              <Input
                id="my-day-time"
                type="time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="my-day-duration">{t("Duración (min)")}</Label>
              <Input
                id="my-day-duration"
                type="number"
                min="5"
                step="5"
                value={duration}
                onChange={(event) => setDuration(event.target.value)}
                required
              />
            </div>
          </div>
        </div>
        <div className="space-y-2 rounded-lg border border-border/60 px-3 py-1">
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={videoCall}
              onChange={(event) => setVideoCall(event.target.checked)}
              aria-label={t("Crear una videollamada")}
              className="size-5 accent-primary"
            />
            {t("Crear una videollamada")}
          </label>
          {videoCall ? (
            <div className="space-y-2 pb-2">
              <Label htmlFor="my-day-call-platform">
                {t("Proveedor de videollamada")}
              </Label>
              <select
                id="my-day-call-platform"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={conferencePlatform}
                onChange={(event) =>
                  setConferencePlatform(
                    event.target.value as "automatic" | "jitsi" | "zoom",
                  )
                }
              >
                <option value="automatic">
                  {t("Automático (Google Meet o Teams)")}
                </option>
                <option value="jitsi">{t("Jitsi")}</option>
                <option value="zoom" disabled={!agenda.zoomConnected}>
                  {t("Zoom")}
                </option>
              </select>
              {!agenda.zoomConnected && (
                <a
                  href="#/my-integrations?tab=connections"
                  className="block text-sm underline"
                >
                  {t("Conecta Zoom para crear videollamadas.")}
                </a>
              )}
              <Label htmlFor="my-day-guests">
                {t("Correos de los invitados")}
              </Label>
              <Input
                id="my-day-guests"
                type="email"
                multiple
                value={guestEmails}
                onChange={(event) => setGuestEmails(event.target.value)}
                maxLength={13000}
                aria-describedby="my-day-guests-help"
                placeholder={t("ana@example.com, bob@example.com")}
              />
              <p
                id="my-day-guests-help"
                className="text-xs text-muted-foreground"
              >
                {t(
                  "Separa los correos con comas. Recibirán una invitación con el enlace de la reunión.",
                )}
              </p>
              <Label htmlFor="my-day-call-date">
                {t("Fecha de la videollamada")}
              </Label>
              <Input
                id="my-day-call-date"
                type="date"
                value={callDate}
                onChange={(event) => setCallDate(event.target.value)}
                required
              />
              <Label htmlFor="my-day-video-calendar">
                {t("Calendario para la videollamada")}
              </Label>
              <select
                id="my-day-video-calendar"
                aria-label={t("Calendario para la videollamada")}
                value={
                  selectedDestination &&
                  calendarProviders.includes(selectedDestination)
                    ? selectedDestination
                    : calendarProviders[0] || ""
                }
                onChange={(event) =>
                  setSelectedDestination(event.target.value as CalendarProvider)
                }
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {calendarProviders.map((provider) => (
                  <option key={provider} value={provider}>
                    {calendarProviderLabel(provider)} —{" "}
                    {t(
                      conferencePlatform === "jitsi"
                        ? "Jitsi"
                        : conferencePlatform === "zoom"
                          ? "Zoom"
                          : provider === "google_calendar"
                            ? "Google Meet"
                            : "Microsoft Teams",
                    )}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
        <Button
          className="w-full @min-[36rem]/task:ml-auto @min-[36rem]/task:flex @min-[36rem]/task:w-auto @min-[36rem]/task:min-w-40"
          type="submit"
          disabled={creating || calendarProviders.length === 0}
        >
          {creating ? <LoaderCircle className="animate-spin" /> : null}
          {t("Crear tarea")}
        </Button>
        {connectCalendar}
      </form>
      <Dialog
        open={pendingTask !== null}
        onOpenChange={(open) => {
          if (!open && !creating) setPendingTask(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Confirmar tarea")}</DialogTitle>
            <DialogDescription>
              {t(
                "Crearás “%{title}” de %{start} a %{end} durante %{minutes} minutos en %{providers}.",
                {
                  title: pendingTask?.title ?? "",
                  start: formatTime(pendingTask?.startsAt ?? null, locale),
                  end: formatTime(pendingTask?.endsAt ?? null, locale),
                  minutes: pendingTask?.minutes ?? 0,
                  providers: list(pendingTask?.providers ?? []),
                },
              )}
              {pendingTask && pendingCallCalendar ? (
                <span className="mt-1 block">
                  {t("Fecha: %{date}", {
                    date: formatDay(new Date(pendingTask.startsAt), locale),
                  })}{" "}
                  {t(
                    "Crearás esta videollamada en %{calendar} con %{provider}.",
                    {
                      calendar: calendarProviderLabel(pendingCallCalendar),
                      provider: t(
                        pendingTask.conferenceProvider === "jitsi"
                          ? "Jitsi"
                          : pendingTask.conferenceProvider === "zoom"
                            ? "Zoom"
                            : pendingCallCalendar === "google_calendar"
                              ? "Google Meet"
                              : "Microsoft Teams",
                      ),
                    },
                  )}
                </span>
              ) : null}
              {pendingTask?.attendees?.length ? (
                <span className="mt-2 block break-words">
                  {t("Se enviará la invitación a: %{guests}", {
                    guests: pendingTask.attendees.join(", "),
                  })}
                </span>
              ) : null}
              {pendingTask?.createdProviders.length && !agenda.feedback ? (
                <span className="mt-2 block">
                  {t("La tarea quedó creada en %{providers}.", {
                    providers: list(pendingTask.createdProviders),
                  })}
                </span>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          {pendingTask && agenda.feedback && (
            <p role="alert" className="text-sm text-destructive">
              {agenda.feedback}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPendingTask(null)}
              disabled={creating}
            >
              {t("Cancelar")}
            </Button>
            <Button
              type="button"
              onClick={() => void createEvent()}
              disabled={creating}
            >
              {creating ? <LoaderCircle className="animate-spin" /> : null}
              {t("Confirmar creación")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
