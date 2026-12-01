import { dialectFor } from "@savia/db/dialect";
import type { createBookingCalendarAdapter } from "./calendar";
import { readBooking, readSettings, readGrant } from "./repository";
import { formatBookingEmail } from "./email";
import { safeBookingConferenceUrl } from "./conference";
import { cleanupBookingAdmissions } from "./public-policy";
import { createPersonalIntegrationRepository } from "../personal-integrations/repository";
import type { createZoomMeetingService } from "../personal-integrations/zoom";
export type BookingJobsOptions = {
  now?: () => number;
  publicOrigin: string;
  calendar?: ReturnType<typeof createBookingCalendarAdapter>;
  zoom?: Pick<ReturnType<typeof createZoomMeetingService>, "sync">;
  sendMail?: (input: {
    tenantId: number;
    to: string;
    subject: string;
    text: string;
  }) => Promise<void>;
  mailAvailability?: (tenantId: number) => Promise<boolean>;
};
type Job = {
  id: string;
  tenant_id: number;
  booking_id: string;
  revision: number;
  kind: "confirmation" | "change" | "cancellation" | "reminder" | "calendar";
  attempts: number;
};
const maxDeliveryAttempts = 5;

/** A per-booking lock orders calendar revisions and notices across schedulers. */
export async function runBookingJobs(
  db: D1Database,
  options: BookingJobsOptions,
) {
  const clock = options.now ?? Date.now,
    started = clock(),
    realStarted = Date.now();
  await db
    .prepare("DELETE FROM tenant_booking_rate_limits WHERE expires_at<?")
    .bind(started)
    .run();
  await cleanupBookingAdmissions(db, started);
  const pending = await db
    .prepare(
      `SELECT j.* FROM tenant_booking_jobs j JOIN tenants t ON t.id=j.tenant_id WHERE t.is_active=1 AND ((j.status IN ('pending','failed') AND j.attempts<${maxDeliveryAttempts} AND j.due_at<=?) OR (j.status='processing' AND j.lease_until<=?)) ORDER BY j.due_at,j.id LIMIT 20`,
    )
    .bind(started, started)
    .all<Job>();
  const report = { completed: 0, failed: 0, skipped: 0 };
  for (const candidate of pending.results) {
    if (Date.now() - realStarted > 20000) break;
    const current = clock(),
      lease = crypto.randomUUID(),
      until = current + 90000;
    // A shared booking-row write coordinates leases with mutation batches on
    // PostgreSQL SERIALIZABLE as well as D1's atomic writer transactions.
    const locked = await db.batch<{ lease_token: string }>([
      db
        .prepare("UPDATE tenant_bookings SET id=id WHERE tenant_id=? AND id=?")
        .bind(candidate.tenant_id, candidate.booking_id),
      db
        .prepare(
          "INSERT INTO tenant_booking_delivery_locks(tenant_id,booking_id,lease_until,lease_token) VALUES(?,?,?,?) ON CONFLICT(tenant_id,booking_id) DO UPDATE SET lease_until=excluded.lease_until,lease_token=excluded.lease_token WHERE tenant_booking_delivery_locks.lease_until<=? RETURNING lease_token",
        )
        .bind(candidate.tenant_id, candidate.booking_id, until, lease, current),
    ]);
    const lock = locked[1].results[0];
    if (!lock || lock.lease_token !== lease) continue;
    try {
      const attemptsExhausted = candidate.attempts >= maxDeliveryAttempts;
      const job = await db
        .prepare(
          `UPDATE tenant_booking_jobs SET status='processing',attempts=attempts+?,lease_until=?,lease_token=? WHERE id=? AND tenant_id=? AND attempts=? AND ((status IN ('pending','failed') AND attempts<${maxDeliveryAttempts} AND due_at<=?) OR (status='processing' AND lease_until<=?)) RETURNING *`,
        )
        .bind(
          attemptsExhausted ? 0 : 1,
          until,
          lease,
          candidate.id,
          candidate.tenant_id,
          candidate.attempts,
          current,
          current,
        )
        .first<Job>();
      if (!job) continue;
      const deliveryError =
        job.kind === "calendar"
          ? "BOOKING_CALENDAR_UNAVAILABLE"
          : "BOOKING_EMAIL_UNAVAILABLE";
      const finish = async (
        status: "completed" | "failed" | "skipped",
        error: string | null = null,
      ) => {
        const updateJob = db
          .prepare(
            "UPDATE tenant_booking_jobs SET status=?,error_code=?,due_at=?,lease_until=NULL,lease_token=NULL WHERE id=? AND tenant_id=? AND lease_token=? AND EXISTS(SELECT 1 FROM tenant_booking_delivery_locks WHERE tenant_id=? AND booking_id=? AND lease_token=?)",
          )
          .bind(
            status,
            error,
            status === "failed"
              ? clock() + Math.min(3600000, 60000 * 2 ** (job.attempts - 1))
              : clock(),
            job.id,
            job.tenant_id,
            lease,
            job.tenant_id,
            job.booking_id,
            lease,
          );
        if (
          status === "failed" &&
          job.kind === "calendar" &&
          job.attempts >= maxDeliveryAttempts
        ) {
          await db.batch([
            db
              .prepare(
                "UPDATE tenant_bookings SET conference_status='failed',conference_url=NULL WHERE tenant_id=? AND id=? AND version=? AND (conference_status IS NULL OR conference_status='pending') AND EXISTS(SELECT 1 FROM tenant_booking_delivery_locks WHERE tenant_id=? AND booking_id=? AND lease_token=?)",
              )
              .bind(
                job.tenant_id,
                job.booking_id,
                job.revision,
                job.tenant_id,
                job.booking_id,
                lease,
              ),
            updateJob,
          ]);
        } else {
          await updateJob.run();
        }
        report[status]++;
      };
      const booking = await readBooking(db, job.tenant_id, job.booking_id);
      if (
        !booking ||
        booking.version !== job.revision ||
        (job.kind !== "cancellation" &&
          job.kind !== "calendar" &&
          booking.status === "cancelled") ||
        (job.kind === "reminder" && Date.parse(booking.starts_at) <= clock())
      ) {
        await finish("skipped");
        continue;
      }
      if (attemptsExhausted) {
        await finish("failed", deliveryError);
        continue;
      }
      try {
        if (job.kind === "calendar") {
          const grant = await readGrant(
            db,
            job.tenant_id,
            booking.principal_id,
          );
          if (
            !grant ||
            grant.provider !== booking.calendar_provider ||
            grant.connection_id !== booking.calendar_connection_id ||
            (booking.zoom_connection_id &&
              grant.zoom_connection_id !== booking.zoom_connection_id)
          ) {
            await finish("skipped");
            continue;
          }
          if (!options.calendar) throw Error();
          const active = await db
            .prepare(
              "SELECT 1 FROM identity_principal p JOIN identity_tenant_membership m ON m.principal_id=p.id WHERE p.id=? AND p.is_active=1 AND m.tenant_id=? AND m.is_active=1",
            )
            .bind(booking.principal_id, job.tenant_id)
            .first();
          if (!active) {
            await finish("skipped");
            continue;
          }
          if (booking.zoom_connection_id) {
            const calendarConnection =
              await createPersonalIntegrationRepository(
                db,
              ).findActiveConnection(booking.principal_id, grant.provider);
            if (
              !calendarConnection ||
              calendarConnection.status !== "connected" ||
              calendarConnection.id !== grant.connection_id
            )
              throw Error("Calendar connection unavailable");
          }
          const zoomMeeting = booking.zoom_connection_id
            ? await options.zoom?.sync({
                principalId: booking.principal_id,
                connectionId: booking.zoom_connection_id,
                resourceKey: `booking:${booking.id}`,
                title: booking.service_name,
                startsAt: booking.starts_at,
                endsAt: booking.ends_at,
                cancelled: booking.status === "cancelled",
              })
            : undefined;
          if (booking.zoom_connection_id && !options.zoom) throw Error();
          const synced = await options.calendar.sync({
            principalId: booking.principal_id,
            provider: grant.provider,
            connectionId: grant.connection_id,
            id: booking.id,
            title: booking.service_name,
            startsAt: booking.starts_at,
            endsAt: booking.ends_at,
            externalId: booking.external_id,
            ...(booking.zoom_connection_id
              ? { conferenceProvider: "zoom" as const }
              : booking.conference_provider
                ? { conferenceProvider: booking.conference_provider }
                : {}),
            ...(zoomMeeting && booking.status === "confirmed"
              ? { zoomJoinUrl: zoomMeeting.joinUrl }
              : {}),
            ...(!booking.zoom_connection_id &&
            booking.conference_status === "pending"
              ? { requestConference: true }
              : {}),
            ...(booking.conference_provider === "jitsi" &&
            booking.conference_url
              ? { conferenceUrl: booking.conference_url }
              : {}),
            cancelled: booking.status === "cancelled",
          });
          const externalId = synced.externalId;
          // Keep an ID recovered during I/O for the next revision. Compare
          // with the ID this job read so it cannot overwrite newer evidence.
          if (externalId)
            await db
              .prepare(
                `UPDATE tenant_bookings SET external_id=? WHERE tenant_id=? AND id=? AND external_id ${dialectFor(db).nullSafeEqual} ? AND EXISTS(SELECT 1 FROM tenant_booking_delivery_locks WHERE tenant_id=? AND booking_id=? AND lease_token=?)`,
              )
              .bind(
                externalId,
                job.tenant_id,
                booking.id,
                booking.external_id,
                job.tenant_id,
                booking.id,
                lease,
              )
              .run();
          const conference =
            booking.conference_provider === "jitsi"
              ? {
                  provider: "jitsi" as const,
                  joinUrl: booking.conference_url ?? null,
                  status: "ready" as const,
                }
              : synced.conference;
          const joinUrl =
            conference?.status === "ready"
              ? safeBookingConferenceUrl(
                  conference.provider,
                  conference.joinUrl,
                )
              : null;
          const conferenceStatus =
            conference?.status === "pending" &&
            job.attempts >= maxDeliveryAttempts
              ? "failed"
              : conference?.status === "ready" && !joinUrl
                ? "failed"
                : (conference?.status ?? null);
          await db
            .prepare(
              "UPDATE tenant_bookings SET conference_provider=?,conference_url=?,conference_status=? WHERE tenant_id=? AND id=? AND version=? AND EXISTS(SELECT 1 FROM tenant_booking_delivery_locks WHERE tenant_id=? AND booking_id=? AND lease_token=?)",
            )
            .bind(
              conference?.provider === "zoom"
                ? null
                : (conference?.provider ?? null),
              joinUrl,
              conferenceStatus,
              job.tenant_id,
              booking.id,
              job.revision,
              job.tenant_id,
              booking.id,
              lease,
            )
            .run();
          if (conferenceStatus === "pending") {
            await finish("failed", "BOOKING_CONFERENCE_PENDING");
            continue;
          }
        } else {
          if (!options.sendMail && !options.mailAvailability) {
            await finish("skipped", "BOOKING_EMAIL_NOT_CONFIGURED");
            continue;
          }
          if (
            options.mailAvailability &&
            !(await options.mailAvailability(job.tenant_id))
          ) {
            await finish("skipped", "BOOKING_EMAIL_NOT_CONFIGURED");
            continue;
          }
          if (!options.sendMail) throw Error();
          const state = await readSettings(db, job.tenant_id),
            managementUrl = new URL(
              `/public/bookings/manage/${booking.manage_token}`,
              options.publicOrigin,
            ).toString();
          const message = formatBookingEmail({
            booking,
            kind: job.kind,
            timeZone: state.settings.timeZone,
            managementUrl,
          });
          await options.sendMail({
            tenantId: job.tenant_id,
            to: booking.customer_email,
            ...message,
          });
        }
        await finish("completed");
      } catch {
        await finish("failed", deliveryError);
      }
    } finally {
      await db
        .prepare(
          "DELETE FROM tenant_booking_delivery_locks WHERE tenant_id=? AND booking_id=? AND lease_token=?",
        )
        .bind(candidate.tenant_id, candidate.booking_id, lease)
        .run();
    }
  }
  return report;
}
