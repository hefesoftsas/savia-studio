import { localDateTime, localInstant, localInstants } from "../lib/local-time";
import type {
  BookingSettings,
  BookingProfessional,
  BookingService,
  BusyInterval,
} from "./contracts";
const minute = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
const clock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function overlapsBusy(
  start: number,
  occupiedEnd: number,
  busy: BusyInterval[],
) {
  return busy.some(
    (interval) =>
      Date.parse(interval.start) < occupiedEnd &&
      Date.parse(interval.end) > start,
  );
}

export function slotsForDate(
  settings: BookingSettings,
  professional: BookingProfessional,
  service: BookingService,
  date: string,
  busy: BusyInterval[],
  now = Date.now(),
) {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  const exception = professional.exceptions.find((e) => e.date === date);
  const periods = exception
    ? exception.periods
    : professional.weekly.filter((p) => p.day === day);
  const slots: Array<{ startsAt: string; endsAt: string }> = [];
  for (const period of periods) {
    const closingInstants = localInstants(date, period.end, settings.timeZone);
    // Stop at the first occurrence when the configured closing time repeats.
    const last = closingInstants.length ? Math.min(...closingInstants) : null;
    const closingWallTime = `${date}T${period.end}:00`;
    const endMinute = minute(period.end);
    for (
      let m = Math.ceil(minute(period.start) / 15) * 15;
      m < endMinute;
      m += 15
    ) {
      const start = localInstant(date, clock(m), settings.timeZone);
      if (start === null) continue;
      const end = start + service.durationMinutes * 60000,
        occupiedEnd = end + service.bufferMinutes * 60000;
      // Appointment length is elapsed time, including across clock changes.
      if (last !== null && occupiedEnd > last) break;
      // If the clock skips over closing time, occupancy may end at the jump.
      if (
        last === null &&
        localDateTime(occupiedEnd - 1, settings.timeZone) >= closingWallTime
      )
        continue;
      if (
        start < now + settings.leadMinutes * 60000 ||
        start > now + settings.horizonDays * 86400000
      )
        continue;
      if (overlapsBusy(start, occupiedEnd, busy)) continue;
      slots.push({
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(end).toISOString(),
      });
    }
  }
  return slots;
}
export function dateInZone(instant: string, zone: string) {
  return localDateTime(Date.parse(instant), zone).slice(0, 10);
}
export function occupancyMinutes(
  startsAt: string,
  endsAt: string,
  buffer: number,
) {
  const first = Date.parse(startsAt) / 60000,
    last = Date.parse(endsAt) / 60000 + buffer;
  if (
    !Number.isInteger(first) ||
    first % 5 !== 0 ||
    !Number.isInteger(last) ||
    last % 5 !== 0
  )
    throw Error("Invalid occupancy interval");
  return Array.from({ length: (last - first) / 5 }, (_, i) => first + i * 5);
}
export async function digest(value: string) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  ]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("");
}
