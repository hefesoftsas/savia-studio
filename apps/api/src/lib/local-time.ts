// Month availability reuses formatters; bound the cache because display zones are public input.
const wallFormatters = new Map<string, Intl.DateTimeFormat>();
function wallFormatter(zone: string) {
  let formatter = wallFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    if (wallFormatters.size >= 16)
      wallFormatters.delete(wallFormatters.keys().next().value!);
    wallFormatters.set(zone, formatter);
  }
  return formatter;
}
export const localDateTime = (instant: number, zone: string) => {
  const p = wallFormatter(zone).formatToParts(instant);
  const get = (key: string) => p.find((v) => v.type === key)?.value ?? "";
  return `${get("year").padStart(4, "0")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}`;
};
export function localDateTimeInstants(
  dateTime: string,
  zone: string,
): number[] {
  const wall = Date.parse(`${dateTime}Z`),
    offsets = new Set<number>();
  for (let h = -36; h <= 36; h += 6) {
    const sample = wall + h * 3600000;
    offsets.add(Date.parse(`${localDateTime(sample, zone)}Z`) - sample);
  }
  return [...offsets]
    .map((o) => wall - o)
    .filter((v) => localDateTime(v, zone) === dateTime);
}

export function localInstants(
  date: string,
  time: string,
  zone: string,
): number[] {
  return localDateTimeInstants(`${date}T${time}:00`, zone);
}

/** Reject both missing and repeated wall times rather than choosing a DST side. */
export function localInstant(
  date: string,
  time: string,
  zone: string,
): number | null {
  const matches = localInstants(date, time, zone);
  return matches.length === 1 ? matches[0] : null;
}

/** Date-only events start at the first instant on the local date. */
export function localDayStart(date: string, zone: string): number | null {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  if (
    !Number.isFinite(midnight) ||
    new Date(midnight).toISOString().slice(0, 10) !== date
  )
    return null;
  const exact = localInstant(date, "00:00", zone);
  if (exact !== null) return exact;

  // Search for the date transition when the clock skips or repeats midnight.
  let before = midnight / 1000 - 2 * 86400;
  let after = midnight / 1000 + 2 * 86400;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (localDateTime(middle * 1000, zone).slice(0, 10) < date) before = middle;
    else after = middle;
  }
  return after * 1000;
}
