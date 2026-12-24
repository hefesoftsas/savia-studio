import { formatRetryTime } from "@/api/retry-after";
import { Button } from "@/components/ui/button";
import { retryIsBlocked, useRetryBlocked } from "@/hooks/use-retry-blocked";
import { useAppLocale, useMessages, intlLocale } from "@/i18n/core";
import { DayPicker } from "react-day-picker";
import { enUS, es, ptBR } from "react-day-picker/locale";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { BookingTimeZoneSelect } from "./booking-time-zone-select";
import { bookingMessages } from "./booking-messages";
import {
  publicBookingRequest,
  type PublicBookingApiError,
} from "./public-booking-request";
import { publicBookingWizardMessages } from "./public-booking-wizard-messages";
import {
  publicBookingSlotSchema,
  type BookingSelection,
} from "./booking-types";

const monthButton =
  "pointer-events-auto inline-flex size-11 items-center justify-center rounded-md border text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40";

const availabilityDaySchema = z.object({
  date: z.iso.date(),
  slots: z.array(publicBookingSlotSchema),
});
const availabilitySchema = z.object({ days: z.array(availabilityDaySchema) });
type AvailabilityDay = z.infer<typeof availabilityDaySchema>;
type Props = {
  token: string;
  mode?: "booking" | "management";
  catalog: {
    id: string;
    timeZone: string;
    horizonDays: number;
    leadMinutes: number;
  };
  serviceId: string;
  professionalId: string;
  displayTimeZone: string;
  onTimeZoneChange(timeZone: string): void;
  value: BookingSelection | undefined;
  onChange(selection: BookingSelection | undefined): void;
  onReadyChange?(ready: boolean): void;
  onAvailabilityUnavailable?(): void;
  onReloadBookingOptions?(): void;
  readRetryAt?: number;
  onRateLimited?(retryAt: number): void;
  refreshKey?: number;
  hideHeading?: boolean;
  excludedStartAt?: string;
};

const dayString = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

function fromDayString(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function dayForInstant(instant: string | number, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function formatSlot(
  instant: string,
  zone: string,
  locale: string,
  includeZone = false,
) {
  const time = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
  }).format(new Date(instant));
  if (!includeZone) return time;
  const shortZone = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    timeZoneName: "short",
  })
    .formatToParts(new Date(instant))
    .find((part) => part.type === "timeZoneName")?.value;
  return `${time} ${shortZone ?? ""}`.trim();
}

function monthStart(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1, 12);
}

function addMonths(date: Date, amount: number) {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1, 12);
}

function sameMonth(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth()
  );
}

export function PublicBookingAvailability({
  token,
  mode = "booking",
  catalog,
  serviceId,
  professionalId,
  displayTimeZone,
  onTimeZoneChange,
  value,
  onChange,
  onReadyChange,
  onAvailabilityUnavailable,
  onReloadBookingOptions,
  readRetryAt,
  onRateLimited,
  refreshKey = 0,
  hideHeading = false,
  excludedStartAt,
}: Props) {
  const t = useMessages(bookingMessages);
  const wt = useMessages(publicBookingWizardMessages);
  const locale = useAppLocale();
  const now = Date.now();
  const today = dayForInstant(now, displayTimeZone);
  const horizonEnd = dayForInstant(
    now + Math.max(0, catalog.horizonDays) * 86_400_000,
    displayTimeZone,
  );
  const firstMonth = monthStart(fromDayString(today));
  const lastMonth = monthStart(fromDayString(horizonEnd));
  const initialDay = value
    ? dayForInstant(value.slot.startsAt, displayTimeZone)
    : today;
  const [requestedMonth, setVisibleMonth] = useState(() =>
    monthStart(fromDayString(initialDay)),
  );
  const visibleMonth =
    requestedMonth < firstMonth
      ? firstMonth
      : requestedMonth > lastMonth
        ? lastMonth
        : requestedMonth;
  const [selectedDay, setSelectedDay] = useState(
    value ? dayForInstant(value.slot.startsAt, displayTimeZone) : "",
  );
  const [days, setDays] = useState<AvailabilityDay[]>([]);
  const [loading, setLoading] = useState(false);
  const [requestError, setRequestError] = useState<Pick<
    PublicBookingApiError,
    "status" | "retryAt"
  > | null>(null);
  const retryAt =
    Math.max(requestError?.retryAt ?? 0, readRetryAt ?? 0) || undefined;
  const retryBlocked = useRetryBlocked(retryAt);
  const retryReady =
    requestError?.status === 429 &&
    requestError.retryAt !== undefined &&
    !retryBlocked;
  const reloadBookingOptions =
    requestError?.status === 404 || requestError?.status === 410
      ? onReloadBookingOptions
      : undefined;
  const retryTime = formatRetryTime(
    { status: 429, retryAt: retryBlocked ? retryAt : undefined },
    intlLocale(locale),
  );
  const [attempt, setAttempt] = useState(0);
  const requestId = useRef(0);
  const latestRetryAt = useEffectEvent(() => retryAt);
  const reportRateLimit = useEffectEvent((deadline: number) =>
    onRateLimited?.(deadline),
  );
  const reportUnavailable = useEffectEvent(() => onAvailabilityUnavailable?.());
  const excludedStart = excludedStartAt ? Date.parse(excludedStartAt) : null;

  const firstOfMonth = dayString(visibleMonth);
  const lastOfMonth = dayString(
    new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0, 12),
  );
  const rangeFrom = firstOfMonth < today ? today : firstOfMonth;
  const rangeTo = lastOfMonth > horizonEnd ? horizonEnd : lastOfMonth;

  useEffect(() => {
    onReadyChange?.(false);
    if (!serviceId || !professionalId || rangeFrom > rangeTo) {
      setDays([]);
      setLoading(false);
      return;
    }
    const deadline = latestRetryAt();
    if (retryIsBlocked(deadline)) {
      setDays([]);
      setLoading(false);
      setRequestError({ status: 429, retryAt: deadline });
      return;
    }
    const controller = new AbortController();
    const id = ++requestId.current;
    setLoading(true);
    setRequestError(null);
    setDays([]);
    const query = new URLSearchParams({
      serviceId,
      professionalId,
      from: rangeFrom,
      to: rangeTo,
      displayTimeZone,
    });
    const endpoint =
      mode === "management"
        ? `/api/public/bookings/manage/${encodeURIComponent(token)}/availability`
        : `/api/public/bookings/${encodeURIComponent(token)}/availability`;
    void publicBookingRequest<unknown>(`${endpoint}?${query}`, {
      signal: controller.signal,
    })
      .then((payload) => {
        if (controller.signal.aborted || requestId.current !== id) return;
        const result = availabilitySchema.parse(payload);
        const bookableDays =
          excludedStart === null
            ? result.days
            : result.days.map((day) => ({
                ...day,
                slots: day.slots.filter(
                  (slot) => Date.parse(slot.startsAt) !== excludedStart,
                ),
              }));
        setDays(bookableDays);
        setRequestError(null);
        if (
          !bookableDays.some(
            ({ date, slots }) => date === selectedDay && slots.length,
          )
        ) {
          setSelectedDay(
            bookableDays.find((day) => day.slots.length)?.date ?? "",
          );
        }
        if (value) {
          const previousStart = Date.parse(value.slot.startsAt);
          const matching = bookableDays
            .flatMap((day) => day.slots)
            .find((slot) => Date.parse(slot.startsAt) === previousStart);
          if (matching) {
            const nextDay = dayForInstant(matching.startsAt, displayTimeZone);
            setSelectedDay(nextDay);
            onChange({ ...value, slot: matching, displayTimeZone });
          } else {
            onChange(undefined);
          }
        }
        onReadyChange?.(true);
      })
      .catch((error: PublicBookingApiError | undefined) => {
        if (!controller.signal.aborted && requestId.current === id) {
          setRequestError({ status: error?.status, retryAt: error?.retryAt });
          setDays([]);
          if (error?.status === 429 && error.retryAt !== undefined)
            reportRateLimit(error.retryAt);
          if (
            error?.status === 404 ||
            error?.status === 409 ||
            error?.status === 410
          )
            reportUnavailable();
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && requestId.current === id) {
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [
    token,
    mode,
    serviceId,
    professionalId,
    displayTimeZone,
    rangeFrom,
    rangeTo,
    attempt,
    refreshKey,
    onReadyChange,
    excludedStart,
  ]);

  useEffect(() => {
    if (value) {
      const date = dayForInstant(value.slot.startsAt, displayTimeZone);
      setSelectedDay(date);
      setVisibleMonth(monthStart(fromDayString(date)));
    }
  }, [displayTimeZone]);

  const availableDays = useMemo(
    () =>
      new Set(days.filter((day) => day.slots.length).map((day) => day.date)),
    [days],
  );
  const selectedSlots =
    days.find((day) => day.date === selectedDay)?.slots ?? [];
  const selectedDateUtc = selectedDay
    ? new Date(`${selectedDay}T00:00:00Z`)
    : undefined;
  const nextMonth = addMonths(visibleMonth, 1);
  const nextAllowed = dayString(nextMonth) <= horizonEnd;
  const repeatedLabels = useMemo(() => {
    const labels = selectedSlots.map((slot) =>
      formatSlot(slot.startsAt, displayTimeZone, intlLocale(locale)),
    );
    return new Set(
      labels.filter((label, index) => labels.indexOf(label) !== index),
    );
  }, [selectedSlots, displayTimeZone, locale]);

  function pickDay(date: Date | undefined) {
    if (!date) return;
    const nextDay = dayString(date);
    if (!availableDays.has(nextDay)) return;
    setSelectedDay(nextDay);
    onChange(undefined);
  }

  function changeZone(zone: string) {
    if (!zone || zone === displayTimeZone) return;
    onTimeZoneChange(zone);
    if (value) {
      const date = dayForInstant(value.slot.startsAt, zone);
      setSelectedDay(date);
      setVisibleMonth(monthStart(fromDayString(date)));
    } else {
      setSelectedDay("");
      onChange(undefined);
    }
  }

  const dayPickerLocale = locale === "es" ? es : locale === "pt" ? ptBR : enUS;

  return (
    <section
      aria-labelledby={
        hideHeading ? "booking-step-heading" : "availability-heading"
      }
      className="grid min-w-0 gap-4"
    >
      <div className="grid min-w-0 gap-1">
        {!hideHeading && (
          <h2 id="availability-heading" className="text-lg font-semibold">
            {wt("Choose a day and time")}
          </h2>
        )}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <label htmlFor="booking-display-zone">{t("Booking time zone")}</label>
          <BookingTimeZoneSelect
            id="booking-display-zone"
            className="h-11 min-w-0 max-w-full max-md:w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={displayTimeZone}
            businessTimeZone={catalog.timeZone}
            onChange={changeZone}
          />
        </div>
      </div>
      <div className="grid min-w-0 gap-4 rounded-lg border bg-card p-2 max-[360px]:-mx-4 max-[360px]:rounded-none max-[360px]:border-x-0 max-[360px]:px-1 min-[660px]:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] sm:gap-5 sm:p-4">
        <div className="min-w-0">
          <DayPicker
            mode="single"
            month={visibleMonth}
            onMonthChange={(month) => {
              setSelectedDay("");
              onChange(undefined);
              setVisibleMonth(monthStart(month));
            }}
            selected={selectedDay ? fromDayString(selectedDay) : undefined}
            onSelect={pickDay}
            lang={intlLocale(locale)}
            locale={dayPickerLocale}
            showOutsideDays={false}
            disabled={(date) => {
              const day = dayString(date);
              return day < today || day > horizonEnd || !availableDays.has(day);
            }}
            today={fromDayString(today)}
            startMonth={firstMonth}
            endMonth={lastMonth}
            className="mx-auto w-full max-w-[21rem]"
            classNames={{
              root: "relative w-full",
              months: "w-full",
              month: "relative w-full space-y-3",
              month_caption:
                "relative z-0 flex min-h-11 items-center justify-center px-12 text-center",
              caption_label: "text-base font-semibold",
              nav: "absolute inset-x-0 top-0 z-10 flex h-11 items-center justify-between pointer-events-none",
              button_previous: monthButton,
              button_next: monthButton,
              chevron: "size-5 fill-current text-foreground",
              month_grid: "w-full border-collapse",
              weekdays: "grid grid-cols-7",
              weekday:
                "flex h-9 items-center justify-center text-xs font-medium text-muted-foreground",
              week: "mt-1 grid grid-cols-7",
              day: "flex min-w-0 items-center justify-center text-sm",
              day_button:
                "inline-flex h-11 w-full max-w-11 items-center justify-center rounded-md text-sm font-medium tabular-nums enabled:hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-65 aria-selected:bg-primary aria-selected:text-primary-foreground",
              selected:
                "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button:hover]:bg-primary/90",
              today:
                "[&>button]:font-bold [&>button]:underline [&>button]:underline-offset-2",
              outside: "invisible",
            }}
            labels={{
              labelPrevious: () => t("Previous month"),
              labelNext: () => t("Next month"),
            }}
          />
          <p className="mt-2 text-center text-xs text-muted-foreground">
            {t("Days with availability are enabled.")}
          </p>
        </div>
        <div className="min-w-0 border-t pt-4 max-[360px]:px-3 min-[660px]:border-l min-[660px]:border-t-0 min-[660px]:pl-5 min-[660px]:pt-1">
          <h3 className="mb-3 text-sm font-semibold">
            {selectedDateUtc
              ? new Intl.DateTimeFormat(intlLocale(locale), {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  timeZone: "UTC",
                }).format(selectedDateUtc)
              : t("Choose an available day")}
          </h3>
          {loading && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("Loading available times…")}
            </p>
          )}
          {!loading && requestError && (
            <div className="grid gap-3 text-sm">
              <p
                role={retryReady ? "status" : "alert"}
                className={
                  retryReady ? "text-muted-foreground" : "text-destructive"
                }
              >
                {retryReady
                  ? t("Retry to check available times.")
                  : requestError.status === 429 || retryBlocked
                    ? retryTime
                      ? t(
                          "Too many booking requests. Try again after %{time}.",
                          {
                            time: retryTime,
                          },
                        )
                      : t("Too many booking requests. Try again shortly.")
                    : reloadBookingOptions
                      ? t(
                          "Booking options changed. Review the available options.",
                        )
                      : t(
                          "Available times could not be loaded. Check your connection and retry.",
                        )}
              </p>
              <Button
                type="button"
                variant="outline"
                className="h-11 w-fit"
                disabled={retryBlocked}
                onClick={() => {
                  if (retryIsBlocked(retryAt)) return;
                  if (reloadBookingOptions) reloadBookingOptions();
                  else setAttempt((current) => current + 1);
                }}
              >
                {t("Retry")}
              </Button>
            </div>
          )}
          {!loading && !requestError && !availableDays.size && (
            <div className="grid gap-3 text-sm">
              <p>{t("No availability in this month.")}</p>
              {nextAllowed && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 w-fit"
                  onClick={() => setVisibleMonth(nextMonth)}
                >
                  {t("Next month")}
                </Button>
              )}
              {!nextAllowed && (
                <p className="text-muted-foreground">
                  {t("No more dates are available in this booking window.")}
                </p>
              )}
            </div>
          )}
          {!loading &&
            !requestError &&
            availableDays.size > 0 &&
            !selectedDay && (
              <p className="text-sm text-muted-foreground">
                {t("Choose an available day")}
              </p>
            )}
          {!loading &&
            !requestError &&
            selectedDay &&
            selectedSlots.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {t("No available times")}
              </p>
            )}
          {selectedDateUtc && !!selectedSlots.length && (
            <div
              role="group"
              aria-label={t("Available times for %{date}", {
                date: new Intl.DateTimeFormat(intlLocale(locale), {
                  dateStyle: "long",
                  timeZone: "UTC",
                }).format(selectedDateUtc),
              })}
              className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto overscroll-contain pr-1 sm:grid-cols-2"
            >
              {selectedSlots.map((slot) => {
                const chosen = value?.slot.startsAt === slot.startsAt;
                return (
                  <Button
                    key={slot.startsAt}
                    type="button"
                    variant={chosen ? "default" : "outline"}
                    aria-pressed={chosen}
                    className="min-h-11 px-2 tabular-nums"
                    onClick={() =>
                      onChange({
                        professionalId,
                        serviceId,
                        slot,
                        displayTimeZone,
                      })
                    }
                  >
                    {formatSlot(
                      slot.startsAt,
                      displayTimeZone,
                      intlLocale(locale),
                      repeatedLabels.has(
                        formatSlot(
                          slot.startsAt,
                          displayTimeZone,
                          intlLocale(locale),
                        ),
                      ),
                    )}
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
