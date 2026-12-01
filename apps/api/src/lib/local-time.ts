// Month availability reuses formatters; bound the cache because display zones are public input.
const wallFormatters = new Map<string, Intl.DateTimeFormat>();
function wallFormatter(zone: string) {
  let formatter = wallFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      calendar: "iso8601",
      era: "short",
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
  const yearOfEra = Number(get("year"));
  const year = get("era") === "BC" ? 1 - yearOfEra : yearOfEra;
  const isoYear =
    year >= 0 && year <= 9999
      ? String(year).padStart(4, "0")
      : `${year < 0 ? "-" : "+"}${String(Math.abs(year)).padStart(6, "0")}`;
  return `${isoYear}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}`;
};

export function localTimeOffsetsNear(instant: number, zone: string): number[] {
  const offsets = new Set<number>();
  for (let h = -36; h <= 36; h += 6) {
    const sample = instant + h * 3_600_000;
    offsets.add(Date.parse(`${localDateTime(sample, zone)}Z`) - sample);
  }
  return [...offsets];
}

function localDateTimeCandidates(dateTime: string, zone: string) {
  const wall = Date.parse(`${dateTime}Z`);
  if (
    !Number.isFinite(wall) ||
    new Date(wall).toISOString() !== `${dateTime}.000Z`
  )
    return [];

  return localTimeOffsetsNear(wall, zone).map((offset) => {
    const instant = wall - offset;
    return { instant, localTime: localDateTime(instant, zone) };
  });
}

/** Select the first repeated time, or use the offset before a clock gap. */
export function compatibleLocalDateTimeInstant(
  dateTime: string,
  zone: string,
): number | null {
  const candidates = localDateTimeCandidates(dateTime, zone);
  const matches = candidates.filter(({ localTime }) => localTime === dateTime);
  if (matches.length) return Math.min(...matches.map(({ instant }) => instant));

  // Applying the pre-gap offset lands on the nearest later wall time.
  const after = candidates
    .filter(({ localTime }) => localTime > dateTime)
    .sort((left, right) => left.localTime.localeCompare(right.localTime));
  return after[0]?.instant ?? null;
}

export function localInstants(
  date: string,
  time: string,
  zone: string,
): number[] {
  const dateTime = `${date}T${time}:00`;
  return localDateTimeCandidates(dateTime, zone)
    .filter(({ localTime }) => localTime === dateTime)
    .map(({ instant }) => instant);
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
    if (Date.parse(`${localDateTime(middle * 1000, zone)}Z`) < midnight)
      before = middle;
    else after = middle;
  }
  return after * 1000;
}
