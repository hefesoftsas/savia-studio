import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CircleAlert,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Settings2,
} from "lucide-react";
import GoogleMeet from "@thesvg/react/google-meet";
import MicrosoftTeams from "@thesvg/react/microsoft-teams";
import Zoom from "@thesvg/react/zoom";
import Jitsi from "@thesvg/react/jitsi";
import { IconButtonWithTooltip } from "@/components/admin/icon-button-with-tooltip";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import GoogleCalendar from "@thesvg/react/google-calendar";
import MicrosoftOutlook from "@thesvg/react/microsoft-outlook";
import type {
  CalendarColor,
  CalendarOccurrence,
} from "@savia/studio-shared/calendar-contracts";
import type { BookingAgendaEntry } from "@savia/studio-shared/booking-agenda-contracts";
import { bookingDateInZone } from "@/lib/calendar-date";
import {
  buildTenantOrigin,
  KNOWN_CANONICAL_HOSTS,
  normalizeTenantSlug,
  parseTenantSlugFromHostname,
} from "@savia/tenant-host";
import { Button } from "@/components/ui/button";
import { MeetingLinkActions } from "@/components/meeting-link-actions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  isCalendarConnectionChanged,
  safeConferenceLink,
  samePersonalCalendarEvent,
  type AgendaState,
  type CalendarEvent,
} from "./agenda-widget";
import type { PersonalCalendarConference } from "@/api/personal-integrations-client";
import { agendaMessages } from "./agenda-messages";
import {
  calendarDays,
  addDays,
  dateKey,
  eventsForDay,
  localDate,
  moveCalendarDate,
} from "./calendar-dates";
import { CalendarSourceManager } from "./calendar-source-manager";
import {
  useAppLocale,
  useMessages,
  intlLocale,
  type MessageParams,
} from "@/i18n/core";
import { calendarMessages } from "./calendar-messages";

const meetingIcons = {
  google_meet: GoogleMeet,
  teams: MicrosoftTeams,
  zoom: Zoom,
  jitsi: Jitsi,
};

const sourceColors: Record<CalendarColor, string> = {
  blue: "bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-100",
  emerald:
    "bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100",
  violet:
    "bg-violet-50 text-violet-900 dark:bg-violet-950 dark:text-violet-100",
  amber: "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
  rose: "bg-rose-50 text-rose-900 dark:bg-rose-950 dark:text-rose-100",
  slate: "bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100",
};
function safeLink(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
export function tenantBookingsLink(
  slug: string,
  startsAt: string,
  hostname: string,
  timeZone: string,
): string | null {
  const normalizedSlug = normalizeTenantSlug(slug);
  if (!normalizedSlug) return null;
  const canonical = KNOWN_CANONICAL_HOSTS.find(
    (host) =>
      hostname === host ||
      (hostname.endsWith(`.${host}`) &&
        parseTenantSlugFromHostname(hostname, host) !== null),
  );
  const start = new Date(startsAt);
  const date = Number.isNaN(start.getTime())
    ? ""
    : bookingDateInZone(start, timeZone);
  return canonical && date
    ? `${buildTenantOrigin(normalizedSlug, canonical)}/#/bookings?tab=reservations&date=${encodeURIComponent(date)}`
    : null;
}
type AgendaOccurrence = CalendarOccurrence & {
  booking?: BookingAgendaEntry;
  conference?: PersonalCalendarConference;
  personalEvent?: CalendarEvent;
};

function safeEventConferenceLink(
  conference: PersonalCalendarConference | undefined,
) {
  return conference?.status === "ready"
    ? safeConferenceLink(conference.provider, conference.joinUrl)
    : undefined;
}
function eventTime(
  event: CalendarOccurrence,
  locale: string,
  allDayLabel: string,
): string {
  return event.allDay
    ? allDayLabel
    : new Date(event.startsAt).toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
      });
}
function calendarEra(date: Date): "short" | undefined {
  return date.getFullYear() <= 0 ? "short" : undefined;
}
function allDayPeriod(event: CalendarOccurrence, locale: string): string {
  const parseDate = (value: string) => {
    const [year, month, day] = value.split("-").map(Number);
    return localDate(year, month - 1, day);
  };
  const first = parseDate(event.startsAt),
    last = addDays(parseDate(event.endsAt), -1);
  const format = (date: Date) =>
    date.toLocaleDateString(locale, {
      day: "numeric",
      month: "long",
      year: "numeric",
      era: calendarEra(date),
    });
  return dateKey(first) === dateKey(last)
    ? format(first)
    : `${format(first)} – ${format(last)}`;
}
export type WorkspaceCalendar = {
  sourceId: string;
  label: string;
  events: CalendarOccurrence[];
  onEdit: (id: string) => void;
};

export function CalendarView({
  agenda,
  legacyDay,
  showRefresh = true,
  workspace,
}: {
  agenda: AgendaState;
  legacyDay: ReactNode;
  showRefresh?: boolean;
  workspace?: WorkspaceCalendar;
}) {
  const t = useMessages(calendarMessages);
  const agendaText = useMessages(agendaMessages);
  const locale = intlLocale(useAppLocale());
  const [managerOpen, setManagerOpen] = useState(false),
    [selectedDetail, setDetail] = useState<AgendaOccurrence | null>(null),
    [deleteConfirmation, setDeleteConfirmation] = useState(false),
    [deletePending, setDeletePending] = useState(false),
    [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteGeneration = useRef(0);
  const closeDetail = useCallback(() => {
    setDetail(null);
    setDeleteConfirmation(false);
    setDeletePending(false);
    setDeleteError(null);
    deleteGeneration.current += 1;
  }, []);
  const {
    selectedDay,
    setSelectedDay,
    view,
    setView,
    bounds,
    sources,
    timeZone,
    checkingCalendars,
  } = agenda;
  useEffect(() => {
    const reset = () => {
      setManagerOpen(false);
      closeDetail();
    };
    reset();
    window.addEventListener("savia:principal-changed", reset);
    window.addEventListener("savia:session-cleared", reset);
    window.addEventListener("savia:personal-integrations-changed", reset);
    return () => {
      deleteGeneration.current += 1;
      window.removeEventListener("savia:principal-changed", reset);
      window.removeEventListener("savia:session-cleared", reset);
      window.removeEventListener("savia:personal-integrations-changed", reset);
    };
  }, [agenda.personalIntegrations, closeDetail]);
  const events = useMemo<AgendaOccurrence[]>(
    () => [
      ...agenda.events
        .filter(
          (event) =>
            !agenda.bookings.entries.some(
              (booking) =>
                booking.externalEvent?.provider === event.provider &&
                booking.externalEvent.id === event.id,
            ),
        )
        .filter((event) => sources.preferences[event.provider])
        .flatMap((event) =>
          event.startsAt
            ? [
                {
                  id: `${event.provider}:${event.id}`,
                  sourceId: event.provider,
                  title: event.title,
                  startsAt: event.startsAt,
                  endsAt: event.endsAt ?? event.startsAt,
                  allDay:
                    event.allDay ?? /^\d{4}-\d{2}-\d{2}$/.test(event.startsAt),
                  timeZone: event.timeZone ?? timeZone,
                  webLink: event.webLink,
                  conference: event.conference,
                  personalEvent: event,
                },
              ]
            : [],
        ),
      ...agenda.bookings.entries.map((booking) => ({
        id: `savia-booking:${booking.id}`,
        sourceId: `savia-bookings:${booking.tenantId}`,
        title: `${booking.serviceName} · ${booking.customerName}`,
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        allDay: false,
        timeZone: booking.timeZone,
        webLink: null,
        conference: booking.conference ?? undefined,
        booking,
      })),
      ...sources.events,
      ...(workspace?.events ?? []),
    ],
    [
      agenda.events,
      agenda.bookings.entries,
      sources.events,
      sources.preferences,
      workspace?.events,
      timeZone,
    ],
  );
  const detail =
    selectedDetail &&
    events.find((event) => {
      if (
        event.id !== selectedDetail.id ||
        event.sourceId !== selectedDetail.sourceId
      )
        return false;
      if (!event.personalEvent || !selectedDetail.personalEvent)
        return event.personalEvent === selectedDetail.personalEvent;
      return samePersonalCalendarEvent(
        event.personalEvent,
        selectedDetail.personalEvent,
      );
    });
  useEffect(() => {
    if (selectedDetail && !detail) closeDetail();
  }, [closeDetail, detail, selectedDetail]);
  const days = calendarDays(bounds.start, bounds.end);
  const today = dateKey(new Date());
  const label =
    view === "month"
      ? selectedDay.toLocaleDateString(locale, {
          month: "long",
          year: "numeric",
          era: calendarEra(selectedDay),
        })
      : view === "week"
        ? `${bounds.start.toLocaleDateString(locale, { day: "numeric", month: "short" })} – ${days[6].toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", era: calendarEra(days[6]) })}`
        : selectedDay.toLocaleDateString(locale, {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
            era: calendarEra(selectedDay),
          });
  const compactLabel =
    view === "day"
      ? selectedDay.toLocaleDateString(locale, {
          weekday: "short",
          day: "numeric",
          month: "short",
          year: "numeric",
          era: calendarEra(selectedDay),
        })
      : label;
  function sourceName(id: string) {
    if (workspace?.sourceId === id) return workspace.label;
    if (id.startsWith("savia-bookings:")) {
      const tenantId = Number(id.slice("savia-bookings:".length));
      return (
        agenda.bookings.entries.find((entry) => entry.tenantId === tenantId)
          ?.tenantName ?? t("Savia bookings")
      );
    }
    return id === "google_calendar"
      ? t("Google Calendar")
      : id === "outlook"
        ? t("Outlook")
        : (sources.sources.find((source) => source.id === id)?.name ??
          t("Calendars"));
  }
  function sourceColor(id: string): CalendarColor {
    if (workspace?.sourceId === id) return "violet";
    return id === "google_calendar"
      ? "blue"
      : id === "outlook"
        ? "emerald"
        : (sources.sources.find((source) => source.id === id)?.color ??
          "slate");
  }
  function eventRow(event: AgendaOccurrence, compact = false) {
    const ProviderIcon =
      event.sourceId === "google_calendar"
        ? GoogleCalendar
        : event.sourceId === "outlook"
          ? MicrosoftOutlook
          : null;
    const conference = event.conference;
    const joinUrl = safeEventConferenceLink(conference);
    const MeetingIcon = meetingIcons[conference?.provider ?? "teams"];
    const meetingProvider =
      conference?.provider === "jitsi"
        ? "Jitsi"
        : conference?.provider === "zoom"
          ? agendaText("Zoom")
          : conference?.provider === "google_meet"
            ? agendaText("Google Meet")
            : agendaText("Microsoft Teams");
    const personalCalendarStatus = event.booking?.externalEvent
      ? agendaText("Vinculado a %{provider}", {
          provider: sourceName(event.booking.externalEvent.provider),
        })
      : null;
    return (
      <div
        key={`${event.sourceId}:${event.id}`}
        className={
          compact
            ? `min-w-0 rounded-md px-2 py-1.5 ${sourceColors[sourceColor(event.sourceId)]}`
            : "min-w-0 rounded-lg border border-border/60 bg-card px-3 py-2 text-card-foreground"
        }
      >
        <button
          type="button"
          onClick={() => {
            if (workspace?.sourceId === event.sourceId) {
              workspace.onEdit(event.id);
              return;
            }
            closeDetail();
            setDetail(event);
          }}
          className={`relative w-full min-h-11 min-w-0 rounded-sm text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${ProviderIcon ? "pr-8" : ""}`}
          aria-label={`${event.title || t("Untitled event")}, ${eventTime(event, locale, t("All day"))}, ${sourceName(event.sourceId)}`}
        >
          {compact ? (
            <span className="block wrap-anywhere font-medium">
              {`${eventTime(event, locale, t("All day"))} · `}
              {event.title || t("Untitled event")}
            </span>
          ) : (
            <>
              <span className="block text-xs font-medium tabular-nums text-muted-foreground">
                {eventTime(event, locale, t("All day"))}
              </span>
              <span className="mt-1 block break-words text-base font-semibold leading-snug">
                {event.title || t("Untitled event")}
              </span>
            </>
          )}
          <span
            className={
              ProviderIcon
                ? "absolute right-0 top-0 inline-flex"
                : "mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
            }
          >
            {ProviderIcon ? (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      role="img"
                      aria-label={sourceName(event.sourceId)}
                      title={sourceName(event.sourceId)}
                      className="inline-flex shrink-0"
                    >
                      <ProviderIcon aria-hidden="true" className="size-5" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{sourceName(event.sourceId)}</TooltipContent>
                </Tooltip>
              </>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  className={`size-1.5 shrink-0 rounded-full ${
                    {
                      blue: "bg-blue-500",
                      emerald: "bg-emerald-500",
                      violet: "bg-violet-500",
                      amber: "bg-amber-500",
                      rose: "bg-rose-500",
                      slate: "bg-slate-500",
                    }[sourceColor(event.sourceId)]
                  }`}
                />
                <span className="min-w-0 wrap-anywhere">
                  {sourceName(event.sourceId)}
                </span>
              </>
            )}
          </span>
          {personalCalendarStatus ? (
            <span className="mt-0.5 block text-[11px] font-medium">
              {personalCalendarStatus}
            </span>
          ) : null}
        </button>
        {conference ? (
          <div className="mt-1 text-xs text-muted-foreground">
            {conference.status === "ready" && joinUrl ? (
              <div className="flex flex-wrap items-center gap-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <a
                      href={joinUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={agendaText("Unirse a %{provider}", {
                        provider: meetingProvider,
                      })}
                      className={`inline-flex shrink-0 items-center justify-center rounded-md hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${compact ? "size-8" : "size-11"}`}
                    >
                      <MeetingIcon
                        aria-hidden="true"
                        className="size-6 text-foreground"
                        {...(conference.provider === "jitsi"
                          ? { fill: "currentColor" }
                          : {})}
                      />
                    </a>
                  </TooltipTrigger>
                  <TooltipContent>
                    {agendaText("Unirse a %{provider}", {
                      provider: meetingProvider,
                    })}
                  </TooltipContent>
                </Tooltip>
                {!compact ? <MeetingLinkActions url={joinUrl} compact /> : null}
              </div>
            ) : (
              <span>
                {conference.status === "pending"
                  ? agendaText("El enlace de la reunión se está preparando.")
                  : conference.status === "unsupported"
                    ? agendaText(
                        "Las videollamadas no son compatibles con esta cuenta de calendario.",
                      )
                    : conference.status === "failed"
                      ? agendaText("No se pudo crear el enlace de la reunión.")
                      : agendaText(
                          "El enlace de la reunión no está disponible.",
                        )}
              </span>
            )}
          </div>
        ) : null}
      </div>
    );
  }
  function showDay(day: Date) {
    setSelectedDay(day);
    setView("day");
  }
  const currentEvents = eventsForDay(events, selectedDay);
  const useEventDetails =
    Boolean(workspace) ||
    Boolean(agenda.personalIntegrations?.listBookingAgenda) ||
    Boolean(agenda.personalIntegrations?.deleteCalendarEvent) ||
    sources.events.length > 0 ||
    events.some((event) => !safeLink(event.webLink));
  const incomplete = Boolean(
    Object.keys(sources.errors).length ||
    agenda.syncError ||
    agenda.bookings.error,
  );
  const personalEvent = detail?.personalEvent;
  const personalIntegrations = agenda.personalIntegrations;
  const canDeletePersonalEvent = Boolean(
    personalEvent?.connectionId &&
    agenda.calendarProviders.includes(personalEvent.provider) &&
    personalIntegrations?.deleteCalendarEvent &&
    agenda.isCalendarConnectionCurrent(personalEvent),
  );
  async function confirmDeleteEvent() {
    if (
      !canDeletePersonalEvent ||
      !personalEvent?.connectionId ||
      !personalIntegrations?.deleteCalendarEvent ||
      !agenda.isCalendarConnectionCurrent(personalEvent)
    )
      return;
    const generation = deleteGeneration.current;
    const isCurrent = () =>
      generation === deleteGeneration.current &&
      agenda.isCalendarConnectionCurrent(personalEvent);
    setDeletePending(true);
    setDeleteError(null);
    try {
      await personalIntegrations.deleteCalendarEvent({
        provider: personalEvent.provider,
        eventId: personalEvent.id,
        connectionId: personalEvent.connectionId,
        ...(personalEvent.connectionUpdatedAt === undefined
          ? {}
          : {
              connectionUpdatedAt: personalEvent.connectionUpdatedAt,
            }),
      });
    } catch (error) {
      if (!isCurrent()) return;
      if (isCalendarConnectionChanged(error)) {
        closeDetail();
        await agenda.reloadChangedCalendars([personalEvent.provider]);
        return;
      }
      setDeleteError(t("Could not delete this event. Try again."));
      setDeletePending(false);
      return;
    }
    if (!isCurrent()) return;
    agenda.removeDeletedEvent(personalEvent);
    closeDetail();
    try {
      await agenda.refresh();
    } catch {
      // The provider confirmed deletion; the agenda's normal sync notice handles refresh failures.
    }
  }
  return (
    <div className="@container/calendar min-w-0 space-y-3 sm:space-y-4">
      <div className="flex items-center gap-2">
        <div
          className="flex min-w-0 flex-1 rounded-lg border border-border/60 bg-card p-0.5 @min-[28rem]/calendar:flex-none"
          role="group"
          aria-label={t("Calendar view")}
        >
          {(["day", "week", "month"] as const).map((mode) => (
            <Button
              key={mode}
              type="button"
              variant="ghost"
              className="h-11 min-w-11 flex-auto px-1 font-medium text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground @min-[24rem]/calendar:px-3"
              aria-pressed={view === mode}
              onClick={() => setView(mode)}
            >
              {t(mode === "day" ? "Day" : mode === "week" ? "Week" : "Month")}
            </Button>
          ))}
        </div>
        {showRefresh && (
          <IconButtonWithTooltip
            label={t("Refresh agenda")}
            className="size-11"
            onClick={() => void agenda.refresh()}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
          </IconButtonWithTooltip>
        )}
        <Button
          type="button"
          variant="ghost"
          aria-label={t("Manage calendars")}
          title={t("Manage calendars")}
          className="ml-auto h-11 w-11 px-0 @min-[28rem]/calendar:w-auto @min-[28rem]/calendar:px-2"
          onClick={() => setManagerOpen(true)}
        >
          <Settings2 aria-hidden="true" className="size-4" />
          <span className="hidden @min-[28rem]/calendar:inline">
            {t("Calendars")}
          </span>
        </Button>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
        <h3
          className="col-span-2 text-sm font-semibold first-letter:uppercase @min-[28rem]/calendar:col-span-1 @min-[28rem]/calendar:text-base"
          aria-live="polite"
          aria-label={label}
        >
          <span className="@min-[28rem]/calendar:hidden">{compactLabel}</span>
          <span className="hidden @min-[28rem]/calendar:inline">{label}</span>
        </h3>
        <p className="col-start-1 row-start-2 min-w-0 break-words text-xs text-muted-foreground @max-[16rem]/calendar:col-span-2">
          {timeZone.replaceAll("_", " ")}
        </p>
        <div className="col-start-2 row-start-2 flex items-center gap-0.5 @max-[16rem]/calendar:col-span-2 @max-[16rem]/calendar:row-start-3 @max-[16rem]/calendar:justify-between @min-[28rem]/calendar:row-span-2 @min-[28rem]/calendar:row-start-1">
          <IconButtonWithTooltip
            label={t("Previous period")}
            className="size-11"
            onClick={() =>
              setSelectedDay(moveCalendarDate(selectedDay, view, -1))
            }
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
          </IconButtonWithTooltip>
          <Button
            type="button"
            variant="ghost"
            className="h-11 px-2"
            onClick={() => setSelectedDay(new Date())}
          >
            {t("Today")}
          </Button>
          <IconButtonWithTooltip
            label={t("Next period")}
            className="size-11"
            onClick={() =>
              setSelectedDay(moveCalendarDate(selectedDay, view, 1))
            }
          >
            <ChevronRight aria-hidden="true" className="size-4" />
          </IconButtonWithTooltip>
        </div>
      </div>
      {Object.entries(sources.errors).map(([id, error]) => (
        <p
          key={id}
          role="alert"
          className="rounded-md bg-muted px-3 py-2 text-sm"
        >
          {id.startsWith("_") ? t("Calendars") : sourceName(id)}: {error}{" "}
          <button
            className="font-medium underline underline-offset-4"
            type="button"
            onClick={() => void sources.refresh()}
          >
            {t("Retry")}
          </button>
        </p>
      ))}
      {agenda.bookings.error ? (
        <p role="alert" className="rounded-md bg-muted px-3 py-2 text-sm">
          {t("Could not load Savia bookings.")}{" "}
          <button
            className="font-medium underline underline-offset-4"
            type="button"
            onClick={() => void agenda.bookings.refresh()}
          >
            {t("Retry")}
          </button>
        </p>
      ) : null}
      {checkingCalendars ? (
        <div
          role="status"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <LoaderCircle className="size-4 animate-spin" />
          {t("Loading calendar…")}
        </div>
      ) : null}
      {view === "day" ? (
        incomplete && !currentEvents.length && !checkingCalendars ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 rounded-md bg-muted/60 p-3 text-sm text-muted-foreground"
          >
            <CircleAlert
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 self-start"
            />
            <p className="min-w-0 flex-1">
              {t("Could not check all your calendars.")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11"
              aria-label={t("Sync calendars")}
              onClick={() => void agenda.refresh()}
            >
              {t("Retry")}
            </Button>
          </div>
        ) : useEventDetails ? (
          <div className="space-y-2">
            {currentEvents.length ? (
              currentEvents.map((event) => eventRow(event))
            ) : checkingCalendars ? null : (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t("No events for this day.")}
              </p>
            )}
          </div>
        ) : (
          legacyDay
        )
      ) : view === "week" ? (
        <div className="grid min-w-0 gap-px overflow-hidden rounded-lg border bg-border @min-[60rem]/calendar:grid-cols-7">
          {days.map((day) => {
            const dayEvents = eventsForDay(events, day);
            return (
              <section
                key={dateKey(day)}
                data-testid="calendar-week-day"
                className="grid min-w-0 content-start items-start gap-2 bg-card p-2 @min-[26rem]/calendar:grid-cols-[9rem_minmax(0,1fr)] @min-[60rem]/calendar:min-h-64 @min-[60rem]/calendar:grid-cols-1"
              >
                <button
                  type="button"
                  onClick={() => showDay(day)}
                  className={`min-h-11 w-full rounded-md py-1.5 text-left text-sm font-medium first-letter:uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[60rem]/calendar:mb-2 ${dateKey(day) === today ? "bg-primary/10 text-primary" : ""}`}
                >
                  {day.toLocaleDateString(locale, { weekday: "long" })}{" "}
                  <span className="ml-2 inline tabular-nums @min-[26rem]/calendar:ml-0 @min-[26rem]/calendar:block">
                    {day.toLocaleDateString(locale, {
                      day: "numeric",
                      month: "short",
                    })}
                  </span>
                </button>
                <div className="min-w-0 space-y-1.5">
                  {dayEvents.some((event) => event.allDay) ? (
                    <div className="space-y-1.5 border-b pb-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        {t("All day")}
                      </p>
                      {dayEvents
                        .filter((event) => event.allDay)
                        .map((event) => eventRow(event))}
                    </div>
                  ) : null}
                  {dayEvents
                    .filter((event) => !event.allDay)
                    .map((event) => eventRow(event))}
                  {!dayEvents.length ? (
                    <p className="py-2 text-xs text-muted-foreground">
                      {t("No events")}
                    </p>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border max-md:-mx-2">
          <div className="grid grid-cols-7 bg-muted/60">
            {Array.from({ length: 7 }, (_, index) =>
              new Date(2026, 9, 5 + index).toLocaleDateString(locale, {
                weekday: "short",
              }),
            ).map((day) => (
              <div
                key={day}
                className="py-2 text-center text-xs font-medium text-muted-foreground"
              >
                {day}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-px bg-border">
            {days.map((day) => {
              const dayEvents = eventsForDay(events, day);
              return (
                <div
                  key={dateKey(day)}
                  className={`min-w-0 bg-card p-0.5 @min-[56rem]/calendar:min-h-36 @min-[56rem]/calendar:p-1.5 ${day.getMonth() !== selectedDay.getMonth() ? "bg-muted/70" : ""}`}
                >
                  <button
                    type="button"
                    aria-label={day.toLocaleDateString(locale, {
                      weekday: "long",
                      day: "numeric",
                      month: "long",
                    })}
                    aria-current={dateKey(day) === today ? "date" : undefined}
                    onClick={() => showDay(day)}
                    aria-description={
                      dayEvents.length
                        ? t("View %{count} events for %{date}", {
                            count: dayEvents.length,
                            date: day.toLocaleDateString(locale),
                          })
                        : undefined
                    }
                    className={`flex min-h-12 w-full flex-col items-center justify-center gap-1 rounded-md text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[34rem]/calendar:min-h-16 @min-[56rem]/calendar:mb-1 @min-[56rem]/calendar:min-h-11 ${dateKey(day) === today ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                  >
                    {day.getDate()}
                    <span
                      className="flex h-2 items-center justify-center gap-0.5 @min-[56rem]/calendar:hidden"
                      aria-hidden="true"
                    >
                      {dayEvents.slice(0, 3).map((event) => (
                        <span
                          key={`${event.sourceId}:${event.id}`}
                          className={`rounded-full p-0.5 ${sourceColors[sourceColor(event.sourceId)]}`}
                        >
                          <span className="block size-1 rounded-full bg-current" />
                        </span>
                      ))}
                    </span>
                  </button>
                  <div className="hidden space-y-1 @min-[56rem]/calendar:block">
                    {dayEvents
                      .slice(0, 3)
                      .map((event) => eventRow(event, true))}
                    {dayEvents.length > 3 ? (
                      <button
                        type="button"
                        className="w-full min-h-11 rounded px-1 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={t("View %{count} more events for %{date}", {
                          count: dayEvents.length - 3,
                          date: day.toLocaleDateString(locale),
                        })}
                        onClick={() => showDay(day)}
                      >
                        {t("+%{count} more", { count: dayEvents.length - 3 })}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {managerOpen ? (
        <CalendarSourceManager
          state={sources}
          providers={agenda.calendarProviders}
          timeZone={timeZone}
          onClose={() => setManagerOpen(false)}
        />
      ) : null}
      <Dialog
        open={Boolean(detail)}
        onOpenChange={(open) => {
          if (!open && !deletePending) closeDetail();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{detail?.title || t("Untitled event")}</DialogTitle>
            <DialogDescription>
              {detail ? sourceName(detail.sourceId) : t("Event details")}
            </DialogDescription>
          </DialogHeader>
          {detail ? (
            <div className="space-y-3 text-sm">
              <p>
                {detail.allDay
                  ? t("All day")
                  : new Date(detail.startsAt).toLocaleString(locale)}
              </p>
              <p>
                {detail.allDay
                  ? allDayPeriod(detail, locale)
                  : t("Until %{date}", {
                      date: new Date(detail.endsAt).toLocaleString(locale),
                    })}
              </p>
              <p className="text-muted-foreground">
                {t("Source time zone: %{zone}", { zone: detail.timeZone })}
              </p>
              {detail.conference
                ? (() => {
                    const conference = detail.conference!;
                    const joinUrl = safeEventConferenceLink(conference);
                    const providerName =
                      conference.provider === "jitsi"
                        ? "Jitsi"
                        : conference.provider === "zoom"
                          ? agendaText("Zoom")
                          : conference.provider === "google_meet"
                            ? agendaText("Google Meet")
                            : agendaText("Microsoft Teams");
                    const DetailMeetingIcon =
                      meetingIcons[conference?.provider ?? "teams"];
                    return joinUrl ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button asChild variant="outline">
                          <a
                            href={joinUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={agendaText("Unirse a %{provider}", {
                              provider: providerName,
                            })}
                          >
                            <DetailMeetingIcon
                              aria-hidden="true"
                              className="size-5"
                            />
                            {agendaText("Unirse a %{provider}", {
                              provider: providerName,
                            })}
                            <ExternalLink className="size-4" />
                          </a>
                        </Button>
                        <MeetingLinkActions url={joinUrl} compact />
                      </div>
                    ) : (
                      <p className="text-muted-foreground">
                        {conference.status === "pending"
                          ? agendaText(
                              "El enlace de la reunión se está preparando.",
                            )
                          : conference.status === "unsupported"
                            ? agendaText(
                                "Las videollamadas no son compatibles con esta cuenta de calendario.",
                              )
                            : conference.status === "failed"
                              ? agendaText(
                                  "No se pudo crear el enlace de la reunión.",
                                )
                              : agendaText(
                                  "El enlace de la reunión no está disponible.",
                                )}
                      </p>
                    );
                  })()
                : null}
              {detail.booking ? (
                <BookingDetails booking={detail.booking} t={t} />
              ) : null}
              {safeLink(detail.webLink) ? (
                <Button asChild variant="outline">
                  <a
                    href={safeLink(detail.webLink)!}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("Open in calendar")} <ExternalLink className="size-4" />
                  </a>
                </Button>
              ) : null}
              {canDeletePersonalEvent ? (
                <div className="space-y-2 border-t pt-3">
                  {deleteError ? (
                    <p role="alert" className="text-sm text-destructive">
                      {deleteError}
                    </p>
                  ) : null}
                  {deleteConfirmation ? (
                    <>
                      <p className="text-sm text-muted-foreground">
                        {t(
                          "This permanently removes the event from your connected calendar.",
                        )}
                      </p>
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={deletePending}
                          onClick={() => setDeleteConfirmation(false)}
                        >
                          {t("Cancel")}
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          disabled={deletePending}
                          onClick={() => void confirmDeleteEvent()}
                        >
                          {deletePending ? t("Deleting…") : t("Confirm delete")}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={deletePending}
                      onClick={() => setDeleteConfirmation(true)}
                    >
                      {t("Delete event")}
                    </Button>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BookingDetails({
  booking,
  t,
}: {
  booking: BookingAgendaEntry;
  t: (
    key: keyof typeof calendarMessages & string,
    params?: MessageParams,
  ) => string;
}) {
  const tenantLink =
    typeof window === "undefined"
      ? null
      : tenantBookingsLink(
          booking.tenantSlug,
          booking.startsAt,
          window.location.hostname,
          booking.timeZone,
        );
  return (
    <div className="space-y-1 rounded-md bg-muted/50 p-3">
      <p className="break-words">
        {t("Customer: %{name}", { name: booking.customerName })}
      </p>
      <p className="break-all">
        {t("Customer email: %{email}", { email: booking.customerEmail })}
      </p>
      <p className="break-words">
        {t("Professional: %{name}", { name: booking.professionalName })}
      </p>
      <p className="break-words">
        {t("Tenant: %{name}", { name: booking.tenantName })}
      </p>
      {tenantLink ? (
        <Button asChild variant="link" className="h-auto px-0 py-1">
          <a href={tenantLink}>
            {t("Open bookings in tenant")}
            <ExternalLink className="size-3.5" />
          </a>
        </Button>
      ) : null}
    </div>
  );
}
