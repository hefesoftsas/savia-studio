import { formatRetryTime } from "@/api/retry-after";
import { Button } from "@/components/ui/button";
import {
  retryIsBlocked,
  useRetryBlocked,
  useRetryDeadline,
} from "@/hooks/use-retry-blocked";
import { useMessages, useAppLocale, intlLocale } from "@/i18n/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { timeZoneCity } from "./booking-time-zone";
import { bookingMessages } from "./booking-messages";
import { PublicBookingAvailability } from "./public-booking-availability";
import { PublicBookingSummary } from "./public-booking-summary";
import {
  canRetryPublicBookingLoad,
  publicBookingRequest as publicRequest,
  type PublicBookingApiError as ApiError,
} from "./public-booking-request";
import {
  bookingTimeZoneSchema,
  publicBookingReservationSchema,
  type BookingSelection,
} from "./booking-types";
import { BookingConference } from "./booking-conference";

const managedReservation = publicBookingReservationSchema.extend({
  id: z.string(),
  serviceId: z.string(),
  professionalId: z.string(),
  serviceName: z.string(),
  professionalName: z.string(),
  customerName: z.string(),
  customerEmail: z.string(),
  version: z.number().int().nonnegative(),
});
type Reservation = z.infer<typeof managedReservation>;
const managementBootstrap = z.object({
  reservation: managedReservation,
  publicUrl: z
    .url({ protocol: /^https?$/ })
    .nullable()
    .default(null),
  timeZone: bookingTimeZoneSchema,
  cancellationMinutes: z.number().int().nonnegative(),
  horizonDays: z.number().int().nonnegative().default(30),
  leadMinutes: z.number().int().nonnegative().default(0),
  canReschedule: z.boolean().default(false),
});
type ManageBootstrap = z.infer<typeof managementBootstrap>;
type BookingMessage = keyof typeof bookingMessages;

async function readManagedBooking(path: string, init?: RequestInit) {
  return managementBootstrap.parse(await publicRequest<unknown>(path, init));
}
type RescheduleTime = { startsAt: string; displayTimeZone: string };
type ChangeToVerify =
  { kind: "cancel" } | ({ kind: "reschedule" } & RescheduleTime);

function isConfirmedAt(reservation: Reservation, startsAt: string) {
  return (
    reservation.status === "confirmed" &&
    Date.parse(reservation.startsAt) === Date.parse(startsAt)
  );
}

function timeForZone(iso: string, zone: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
    timeZoneName: "short",
  }).format(new Date(iso));
}

function rateLimitError(reason: unknown): ApiError | undefined {
  const error = reason as ApiError | undefined;
  return error?.status === 429 ? error : undefined;
}

function isAppointmentUnavailable(reason: unknown): boolean {
  const status = (reason as ApiError | undefined)?.status;
  return status === 404 || status === 410;
}

export function PublicBookingManagePage({ token }: { token: string }) {
  return <PublicBookingManagementLink key={token} token={token} />;
}

function PublicBookingManagementLink({ token }: { token: string }) {
  const t = useMessages(bookingMessages);
  const appointmentMoved =
    "This appointment was rescheduled. Review the updated time before making another change.";
  const locale = useAppLocale();
  const managePath = `/api/public/bookings/manage/${encodeURIComponent(token)}`;
  const [bootstrap, setBootstrap] = useState<ManageBootstrap>();
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [canRetryLoad, setCanRetryLoad] = useState(false);
  const [error, setError] = useState<BookingMessage>();
  const [readLimit, setReadLimit] = useState<ApiError>();
  const {
    retryAt: readRetryAt,
    blocked: readBlocked,
    remember: rememberReadDeadline,
    isBlockedNow: readIsBlocked,
  } = useRetryDeadline();
  const [writeLimit, setWriteLimit] = useState<ApiError>();
  const writeBlocked = useRetryBlocked(writeLimit?.retryAt);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [changeToVerify, setChangeToVerify] = useState<ChangeToVerify>();
  const needsVerification = changeToVerify !== undefined;
  const [closedDeadline, setClosedDeadline] = useState<number>();
  const [rescheduling, setRescheduling] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [rescheduleConfirmation, setRescheduleConfirmation] =
    useState<RescheduleTime>();
  const [selection, setSelection] = useState<BookingSelection>();
  const [displayTimeZone, setDisplayTimeZone] = useState("");
  const [slotsReady, setSlotsReady] = useState(false);
  const [availabilityRefreshKey, setAvailabilityRefreshKey] = useState(0);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const refreshSequence = useRef(0);
  const changeInProgress = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void readManagedBooking(managePath, {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) {
          setBootstrap(data);
          setDisplayTimeZone(data.timeZone);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          const limit = rateLimitError(error);
          rememberReadDeadline(limit?.retryAt);
          setReadLimit(limit);
          setCanRetryLoad(canRetryPublicBookingLoad(error));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [managePath, loadAttempt, rememberReadDeadline]);

  useEffect(() => {
    if (rescheduling) stepHeading.current?.focus();
  }, [rescheduling, reviewing]);

  const reservation = bootstrap?.reservation;
  const changeDeadline =
    bootstrap && reservation?.status === "confirmed"
      ? Date.parse(reservation.startsAt) - bootstrap.cancellationMinutes * 60000
      : undefined;

  useEffect(() => {
    if (changeDeadline === undefined || !Number.isFinite(changeDeadline))
      return;
    let timer: number;
    function scheduleDeadline(deadline: number) {
      const remaining = deadline - Date.now() + 1;
      if (remaining <= 0) {
        closeChangeWindow(deadline);
        return;
      }
      timer = window.setTimeout(
        () => scheduleDeadline(deadline),
        Math.min(remaining, 2_147_483_647),
      );
    }
    scheduleDeadline(changeDeadline);
    return () => window.clearTimeout(timer);
  }, [changeDeadline]);

  function checkChangeDeadline() {
    if (changeDeadline === undefined) return false;
    if (Date.now() <= changeDeadline) return true;
    closeChangeWindow(changeDeadline);
    return false;
  }

  function updateBootstrap(next: ManageBootstrap) {
    setBootstrap((current) => {
      if (
        !current ||
        next.reservation.version < current.reservation.version ||
        (current.reservation.status === "cancelled" &&
          next.reservation.status !== "cancelled")
      )
        return current;
      return next;
    });
    setRescheduleConfirmation((current) =>
      current && !isConfirmedAt(next.reservation, current.startsAt)
        ? undefined
        : current,
    );
  }
  function updateReservation(nextReservation: Reservation) {
    setBootstrap((current) => {
      if (!current) return current;
      if (
        nextReservation.version < current.reservation.version ||
        (current.reservation.status === "cancelled" &&
          nextReservation.status !== "cancelled")
      )
        return current;
      return { ...current, reservation: nextReservation };
    });
  }
  function invalidateRefresh() {
    refreshSequence.current += 1;
    setRefreshing(false);
  }

  function beginChange() {
    changeInProgress.current = true;
    invalidateRefresh();
    setBusy(true);
    setWriteLimit(undefined);
    setError(undefined);
  }

  function finishChange() {
    changeInProgress.current = false;
    setBusy(false);
  }

  function closeRescheduleReview(message?: BookingMessage) {
    setSelection(undefined);
    setReviewing(false);
    setRescheduling(false);
    setError(message);
  }

  function closeChangeWindow(deadline: number) {
    setClosedDeadline(deadline);
    closeRescheduleReview();
  }

  function showRescheduleConfirmation(confirmedTime: RescheduleTime) {
    closeRescheduleReview();
    setRescheduleConfirmation(confirmedTime);
  }

  function requireVerification(change: ChangeToVerify) {
    closeRescheduleReview();
    setRefreshFailed(false);
    setChangeToVerify(change);
  }

  function showUnavailableAppointment() {
    invalidateRefresh();
    setBootstrap(undefined);
    setCanRetryLoad(false);
    setChangeToVerify(undefined);
    setRescheduleConfirmation(undefined);
    closeRescheduleReview();
  }

  function throttledMessage(
    limit: Pick<ApiError, "status" | "retryAt"> | undefined,
    blocked: boolean,
  ) {
    if (!limit) return;
    const retryTime = blocked
      ? formatRetryTime(limit, intlLocale(locale))
      : undefined;
    if (retryTime)
      return t("Too many booking requests. Try again after %{time}.", {
        time: retryTime,
      });
    if (limit.retryAt === undefined)
      return t("Too many booking requests. Try again shortly.");
  }
  const readLimitMessage = throttledMessage(
    readBlocked ? { status: 429, retryAt: readRetryAt } : readLimit,
    readBlocked,
  );
  const writeLimitMessage = throttledMessage(writeLimit, writeBlocked);

  async function refreshAppointment() {
    if (!bootstrap || changeInProgress.current || readIsBlocked()) return;
    const previous = bootstrap.reservation;
    const request = ++refreshSequence.current;
    setRefreshing(true);
    setReadLimit(undefined);
    setRefreshFailed(false);
    try {
      const data = await readManagedBooking(managePath);
      if (request !== refreshSequence.current) return;
      if (
        data.reservation.id !== previous.id ||
        data.reservation.version < previous.version
      )
        throw new Error("The appointment refresh returned stale data");
      updateBootstrap(data);
      setChangeToVerify(undefined);

      if (
        changeToVerify?.kind === "reschedule" &&
        isConfirmedAt(data.reservation, changeToVerify.startsAt)
      ) {
        showRescheduleConfirmation({
          startsAt: data.reservation.startsAt,
          displayTimeZone: changeToVerify.displayTimeZone,
        });
        return;
      }

      const moved =
        data.reservation.status === "confirmed" &&
        Date.parse(data.reservation.startsAt) !== Date.parse(previous.startsAt);
      if (
        moved ||
        !data.canReschedule ||
        data.reservation.status !== "confirmed"
      )
        closeRescheduleReview(moved ? appointmentMoved : undefined);
    } catch (reason) {
      const limit = rateLimitError(reason);
      rememberReadDeadline(limit?.retryAt);
      if (request !== refreshSequence.current) return;
      if (isAppointmentUnavailable(reason)) showUnavailableAppointment();
      else if (limit) setReadLimit(limit);
      else setRefreshFailed(true);
    } finally {
      if (request === refreshSequence.current) setRefreshing(false);
    }
  }
  const summaryCatalog = useMemo(
    () =>
      bootstrap
        ? {
            timeZone: bootstrap.timeZone,
            services: [
              {
                id: bootstrap.reservation.serviceId,
                name: bootstrap.reservation.serviceName,
                durationMinutes: Math.round(
                  (Date.parse(bootstrap.reservation.endsAt) -
                    Date.parse(bootstrap.reservation.startsAt)) /
                    60000,
                ),
              },
            ],
            professionals: [
              {
                id: bootstrap.reservation.professionalId,
                name: bootstrap.reservation.professionalName,
              },
            ],
          }
        : undefined,
    [bootstrap],
  );

  function deferThrottledWrite(reason: unknown) {
    const failure = rateLimitError(reason);
    if (!failure) return false;
    setWriteLimit(failure);
    return true;
  }

  async function verifyAppointmentAfterChange(
    previous: Reservation,
    change: ChangeToVerify,
  ) {
    if (readIsBlocked()) {
      requireVerification(change);
      return;
    }
    setReadLimit(undefined);
    try {
      const current = await readManagedBooking(managePath);
      if (
        current.reservation?.id === previous.id &&
        current.reservation.version >= previous.version
      ) {
        updateBootstrap(current);
        return current;
      }
    } catch (reason) {
      if (isAppointmentUnavailable(reason)) {
        showUnavailableAppointment();
        return;
      }
      const limit = rateLimitError(reason);
      rememberReadDeadline(limit?.retryAt);
      setReadLimit(limit);
    }
    requireVerification(change);
  }

  async function cancel() {
    if (
      !bootstrap ||
      changeInProgress.current ||
      needsVerification ||
      retryIsBlocked(writeLimit?.retryAt) ||
      !checkChangeDeadline()
    )
      return;
    beginChange();
    try {
      const nextReservation = managedReservation.parse(
        await publicRequest<unknown>(`${managePath}/cancel`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: bootstrap.reservation.version }),
        }),
      );
      if (
        nextReservation.id !== bootstrap.reservation.id ||
        nextReservation.version <= bootstrap.reservation.version ||
        nextReservation.status !== "cancelled"
      )
        throw new Error("Cancellation was not confirmed");
      updateReservation(nextReservation);
      setRescheduleConfirmation(undefined);
      closeRescheduleReview();
    } catch (reason) {
      if (deferThrottledWrite(reason)) return;
      const failureMessage =
        "This booking could not be cancelled. Refresh the page and retry.";
      const current = await verifyAppointmentAfterChange(
        bootstrap.reservation,
        {
          kind: "cancel",
        },
      );
      if (!current) return;
      if (current.reservation.status === "cancelled") {
        setRescheduleConfirmation(undefined);
        closeRescheduleReview();
        return;
      }
      if (
        Date.parse(current.reservation.startsAt) !==
        Date.parse(bootstrap.reservation.startsAt)
      ) {
        closeRescheduleReview(appointmentMoved);
        return;
      }
      if (!current.canReschedule) {
        closeRescheduleReview(failureMessage);
        return;
      }
      setError(failureMessage);
    } finally {
      finishChange();
    }
  }

  async function reschedule() {
    if (
      !bootstrap?.canReschedule ||
      !selection ||
      Date.parse(selection.slot.startsAt) ===
        Date.parse(bootstrap.reservation.startsAt) ||
      changeInProgress.current ||
      needsVerification ||
      retryIsBlocked(writeLimit?.retryAt) ||
      !checkChangeDeadline()
    )
      return;
    const requestedTime = {
      startsAt: selection.slot.startsAt,
      displayTimeZone: selection.displayTimeZone,
    };
    beginChange();
    try {
      const nextReservation = managedReservation.parse(
        await publicRequest<unknown>(`${managePath}/reschedule`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: bootstrap.reservation.version,
            startsAt: requestedTime.startsAt,
          }),
        }),
      );
      if (
        nextReservation.id !== bootstrap.reservation.id ||
        nextReservation.version <= bootstrap.reservation.version ||
        !isConfirmedAt(nextReservation, requestedTime.startsAt)
      )
        throw new Error("The requested reschedule was not confirmed");
      updateReservation(nextReservation);
      showRescheduleConfirmation({
        startsAt: nextReservation.startsAt,
        displayTimeZone: requestedTime.displayTimeZone,
      });
    } catch (requestError) {
      if (deferThrottledWrite(requestError)) return;
      const apiError = requestError as ApiError | undefined;
      const status = apiError?.status;
      const conflict = status === 409 || isAppointmentUnavailable(apiError);
      const failureMessage =
        "This booking could not be rescheduled. Refresh the times and retry.";
      if (status !== undefined && status < 500 && status !== 408 && !conflict) {
        setError(failureMessage);
        return;
      }

      const current = await verifyAppointmentAfterChange(
        bootstrap.reservation,
        {
          kind: "reschedule",
          ...requestedTime,
        },
      );
      if (!current) return;

      const currentStart = Date.parse(current.reservation.startsAt);
      const confirmed = current.reservation.status === "confirmed";
      if (isConfirmedAt(current.reservation, requestedTime.startsAt)) {
        showRescheduleConfirmation({
          startsAt: current.reservation.startsAt,
          displayTimeZone: requestedTime.displayTimeZone,
        });
        return;
      }

      if (
        confirmed &&
        currentStart !== Date.parse(bootstrap.reservation.startsAt)
      ) {
        closeRescheduleReview(appointmentMoved);
        return;
      }

      const canContinueRescheduling =
        confirmed &&
        current.canReschedule &&
        currentStart - Date.now() >= current.cancellationMinutes * 60000;
      if (!canContinueRescheduling) {
        closeRescheduleReview(
          "To change this appointment, contact the booking business.",
        );
        return;
      }

      if (!conflict) {
        setError(failureMessage);
        return;
      }

      setDisplayTimeZone(selection.displayTimeZone);
      setSelection(undefined);
      setReviewing(false);
      setAvailabilityRefreshKey((key) => key + 1);
      setError(
        apiError?.code === "BOOKING_TIME_CONFLICT"
          ? "That time conflicts with another meeting or appointment. Choose another available time."
          : "That time is no longer available. Choose another available time.",
      );
    } finally {
      finishChange();
    }
  }

  if (loading)
    return (
      <main className="mx-auto max-w-2xl px-4 py-10" role="status">
        {t("Loading booking settings…")}
      </main>
    );
  if (!bootstrap || !reservation)
    return (
      <main className="mx-auto grid max-w-2xl gap-3 px-4 py-10">
        <p role="alert" className="text-sm text-destructive">
          {canRetryLoad
            ? (readLimitMessage ?? t("Booking settings could not be loaded."))
            : t(
                "This booking link could not be loaded. Ask the booking owner for help.",
              )}
        </p>
        {canRetryLoad && (
          <Button
            type="button"
            variant="outline"
            className="w-fit"
            disabled={readBlocked}
            onClick={() => {
              if (readIsBlocked()) return;
              setReadLimit(undefined);
              setLoading(true);
              setLoadAttempt((attempt) => attempt + 1);
            }}
          >
            {t("Retry")}
          </Button>
        )}
      </main>
    );

  const canChange =
    changeDeadline !== undefined &&
    changeDeadline !== closedDeadline &&
    Date.now() <= changeDeadline;
  const showRefresh =
    needsVerification ||
    (reservation.status === "confirmed" &&
      (refreshing ||
        refreshFailed ||
        readLimit !== undefined ||
        reservation.conference?.status === "pending"));
  const refreshMessage =
    (showRefresh && readLimitMessage) ||
    (refreshFailed &&
      t("The appointment could not be refreshed. Try again.")) ||
    (needsVerification &&
      t(
        "We could not verify the change. Refresh the appointment before making another change.",
      ));
  const bookingCatalog = {
    id: reservation.id,
    timeZone: bootstrap.timeZone,
    horizonDays: bootstrap.horizonDays,
    leadMinutes: bootstrap.leadMinutes,
  };

  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-4 max-md:pb-[calc(2rem+env(safe-area-inset-bottom))] py-8 md:py-12">
      <header className="grid gap-2">
        <h1 className="text-2xl font-semibold">
          {t("Manage or cancel this appointment")}
        </h1>
        <p>
          {reservation.serviceName} · {reservation.professionalName}
        </p>
        <p>
          {timeForZone(
            reservation.startsAt,
            bootstrap.timeZone,
            intlLocale(locale),
          )}{" "}
          · {timeZoneCity(bootstrap.timeZone, locale)}
        </p>
        <p>
          {reservation.customerName} · {reservation.customerEmail}
        </p>
        <p className="text-sm text-muted-foreground">
          {t("Cancellation cutoff (minutes)")}: {bootstrap.cancellationMinutes}
        </p>
      </header>
      <p role="status" className="text-sm">
        {t(reservation.status === "confirmed" ? "Confirmed" : "Cancelled")}
      </p>
      <BookingConference
        conference={reservation.conference}
        status={reservation.status}
      />
      {showRefresh && (
        <Button
          type="button"
          variant="outline"
          disabled={refreshing || busy || readBlocked}
          onClick={() => void refreshAppointment()}
        >
          {refreshing ? t("Refreshing appointment…") : t("Refresh appointment")}
        </Button>
      )}
      {refreshMessage && (
        <p role="alert" className="text-sm text-destructive">
          {refreshMessage}
        </p>
      )}
      {rescheduleConfirmation &&
        summaryCatalog &&
        reservation.status === "confirmed" &&
        Date.parse(reservation.startsAt) ===
          Date.parse(rescheduleConfirmation.startsAt) && (
          <section className="grid gap-2" aria-live="polite">
            <h2 className="text-lg font-semibold">
              {t("Updated appointment")}
            </h2>
            <p role="status">{t("Your appointment has been updated.")}</p>
            <PublicBookingSummary
              catalog={summaryCatalog}
              selection={{
                serviceId: reservation.serviceId,
                professionalId: reservation.professionalId,
                displayTimeZone: rescheduleConfirmation.displayTimeZone,
                slot: {
                  startsAt: reservation.startsAt,
                  endsAt: reservation.endsAt,
                },
              }}
            />
          </section>
        )}
      {reservation.status === "confirmed" && (
        <div className="flex flex-wrap gap-2">
          {!rescheduling && bootstrap.canReschedule && canChange && (
            <Button
              type="button"
              variant="outline"
              disabled={busy || needsVerification}
              onClick={() => {
                setSelection(undefined);
                setDisplayTimeZone(bootstrap.timeZone);
                setError(undefined);
                setRescheduleConfirmation(undefined);
                setReviewing(false);
                setRescheduling(true);
              }}
            >
              {t("Reschedule")}
            </Button>
          )}
          <Button
            type="button"
            variant="destructive"
            disabled={busy || needsVerification || !canChange || writeBlocked}
            onClick={() => void cancel()}
          >
            {t("Cancel reservation")}
          </Button>
        </div>
      )}
      {reservation.status === "confirmed" && !canChange && (
        <p className="text-sm text-muted-foreground">
          {t("The cancellation and rescheduling window has closed.")}
        </p>
      )}
      {reservation.status === "confirmed" &&
        !bootstrap.canReschedule &&
        error !==
          "To change this appointment, contact the booking business." && (
          <p className="text-sm text-muted-foreground">
            {t("To change this appointment, contact the booking business.")}
          </p>
        )}
      {rescheduling && canChange && (
        <section className="grid gap-4" aria-live="polite">
          {!reviewing && (
            <>
              <h2
                id="booking-step-heading"
                ref={stepHeading}
                tabIndex={-1}
                className="text-lg font-semibold focus:outline-none"
              >
                {t("Choose a new time")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t("Current appointment")}:{" "}
                {timeForZone(
                  reservation.startsAt,
                  displayTimeZone,
                  intlLocale(locale),
                )}
              </p>
              <PublicBookingAvailability
                token={token}
                mode="management"
                catalog={bookingCatalog}
                serviceId={reservation.serviceId}
                professionalId={reservation.professionalId}
                displayTimeZone={displayTimeZone}
                onTimeZoneChange={setDisplayTimeZone}
                value={selection}
                onChange={setSelection}
                onReadyChange={setSlotsReady}
                onAvailabilityUnavailable={() => void refreshAppointment()}
                readRetryAt={readRetryAt}
                onRateLimited={rememberReadDeadline}
                refreshKey={availabilityRefreshKey}
                hideHeading
                excludedStartAt={reservation.startsAt}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setRescheduling(false);
                    setSelection(undefined);
                    setError(undefined);
                  }}
                >
                  {t("Stop rescheduling")}
                </Button>
                <Button
                  type="button"
                  disabled={
                    !selection ||
                    Date.parse(selection.slot.startsAt) ===
                      Date.parse(reservation.startsAt) ||
                    !slotsReady ||
                    busy
                  }
                  onClick={() => setReviewing(true)}
                >
                  {t("Continue")}
                </Button>
              </div>
            </>
          )}
          {reviewing && summaryCatalog && (
            <>
              <h2
                id="booking-step-heading"
                ref={stepHeading}
                tabIndex={-1}
                className="text-lg font-semibold focus:outline-none"
              >
                {t("Review your change")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t("Current appointment")}:{" "}
                {timeForZone(
                  reservation.startsAt,
                  displayTimeZone,
                  intlLocale(locale),
                )}
              </p>
              <PublicBookingSummary
                catalog={summaryCatalog}
                selection={selection}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setReviewing(false)}
                >
                  {t("Back")}
                </Button>
                <Button
                  type="button"
                  disabled={busy || !selection || writeBlocked}
                  onClick={() => void reschedule()}
                >
                  {busy ? t("Saving…") : t("Confirm reschedule")}
                </Button>
              </div>
            </>
          )}
        </section>
      )}
      {(writeLimitMessage || error) && (
        <p role="alert" className="text-sm text-destructive">
          {writeLimitMessage || (error && t(error))}
        </p>
      )}
      {bootstrap.publicUrl && (
        <a
          className="text-sm underline underline-offset-4"
          href={bootstrap.publicUrl}
        >
          {t("Book another appointment")}
        </a>
      )}
    </main>
  );
}
