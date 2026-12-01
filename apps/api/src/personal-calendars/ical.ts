import ICAL from "ical.js";
import {
  calendarLimits,
  type CalendarOccurrence,
} from "@savia/studio-shared/calendar-contracts";
import {
  compatibleLocalDateTimeInstant,
  localDayStart,
  localTimeOffsetsNear,
} from "../lib/local-time";

export class CalendarIcalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalendarIcalError";
  }
}

export type ExpandCalendarInput = {
  sourceId: string;
  from: string;
  to: string;
  timeZone: string;
  allDayInSourceTimeZone?: boolean;
};

const encoder = new TextEncoder();
const dayMs = 86_400_000;

function isUtcZone(zone: string | undefined): boolean {
  return zone === "UTC" || zone === "Z" || zone === "GMT";
}

function propertyZone(
  event: ICAL.Event,
  name: "dtstart" | "dtend" | "recurrence-id",
): string | undefined {
  return event.component.getFirstProperty(name)?.getParameter("tzid") as
    string | undefined;
}

function wallDateTime(time: ICAL.Time): string {
  return time
    .toString()
    .replace(/^\d+/, (year) => year.padStart(4, "0"))
    .replace(/Z$/, "");
}

type CalendarDateTimeFields = Pick<
  ICAL.Time,
  "year" | "month" | "day" | "hour" | "minute" | "second"
>;

function wallTimeEpoch({
  year,
  month,
  day,
  hour,
  minute,
  second,
}: CalendarDateTimeFields): number {
  if (year < 0 || year >= 100)
    return Date.UTC(year, month - 1, day, hour, minute, second);

  // Date.UTC otherwise treats years 0000–0099 as 1900–1999.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.setUTCHours(hour, minute, second);
}

type EmbeddedZoneChange = CalendarDateTimeFields & {
  utcOffset: number;
  prevUtcOffset: number;
};

function embeddedWallTimeToInstant(time: ICAL.Time): Date {
  const wall = wallTimeEpoch(time);
  const defaultOffset = time.utcOffset() * 1_000;
  // ICAL.js expands the embedded timezone into transitions with UTC fields.
  // The offset before the transition applies to both gaps and repeated times.
  const changes = time.zone.changes as EmbeddedZoneChange[];
  for (let index = changes.length - 1; index >= 0; index--) {
    const change = changes[index];
    const transition = wallTimeEpoch(change);
    const priorOffset = change.prevUtcOffset * 1_000;
    const before = transition + priorOffset;
    const after = transition + change.utcOffset * 1_000;
    if (wall < Math.min(before, after)) continue;
    if (wall < Math.max(before, after)) return new Date(wall - priorOffset);
    break;
  }
  return new Date(wall - defaultOffset);
}

function toInstant(
  time: ICAL.Time,
  fallbackZone: string,
  embeddedTimeZones: Set<string>,
  explicitTimeZone?: string | null,
): string {
  const tzid =
    explicitTimeZone ||
    (time.zone?.tzid === "floating" ? undefined : time.zone?.tzid);
  if (time.isDate)
    throw new CalendarIcalError(
      "Date-only value used where a timed value was expected.",
    );
  let date: Date;
  if (isUtcZone(tzid)) {
    date = new Date(wallTimeEpoch(time));
  } else if (tzid && embeddedTimeZones.has(tzid)) {
    date = embeddedWallTimeToInstant(time);
  } else {
    const zone = tzid || fallbackZone;
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
    } catch {
      throw new CalendarIcalError(
        `The event timezone ${zone} cannot be resolved.`,
      );
    }
    const instant = compatibleLocalDateTimeInstant(wallDateTime(time), zone);
    if (instant === null)
      throw new CalendarIcalError(
        `An event date in ${zone} cannot be resolved.`,
      );
    date = new Date(instant);
  }
  if (!Number.isFinite(date.getTime()))
    throw new CalendarIcalError("An event date cannot be resolved.");
  return date.toISOString();
}

function embeddedOffsetsNear(zone: ICAL.Timezone, until: number): number[] {
  const probe = ICAL.Time.fromJSDate(new Date(until + 2 * dayMs), true);
  probe.zone = zone;
  // Asking for the offset makes ICAL.js expand the observances through the limit.
  probe.utcOffset();
  const changes = zone.changes as EmbeddedZoneChange[];
  const offsets = new Set<number>();
  let initialOffset = changes[0]?.prevUtcOffset ?? 0;
  for (const change of changes) {
    const transition = wallTimeEpoch(change);
    if (transition > until + 2 * dayMs) break;
    if (transition < until - 2 * dayMs) initialOffset = change.utcOffset;
    else {
      offsets.add(change.prevUtcOffset * 1_000);
      offsets.add(change.utcOffset * 1_000);
    }
  }
  return [initialOffset * 1_000, ...offsets];
}

function prepareRecurrenceLimit(
  master: ICAL.Event,
  embeddedTimeZones: Set<string>,
  expansionCutoff: number,
  instant: (time: ICAL.Time, zone: string | undefined) => string,
): ((time: ICAL.Time, wall: number) => boolean) | undefined {
  const rules = master.component.getAllProperties("rrule");
  // RFC 5545 leaves the recurrence set undefined when an event has multiple rules.
  if (rules.length !== 1) return;
  const rule = rules[0].getFirstValue() as ICAL.Recur;
  const until = rule.until;
  const zone = propertyZone(master, "dtstart");
  if (
    !until ||
    until.isDate ||
    until.zone !== ICAL.Timezone.utcTimezone ||
    !zone ||
    isUtcZone(zone) ||
    master.startDate.isDate
  )
    return;

  const utcUntil = wallTimeEpoch(until);
  // A distant limit cannot affect this range. Avoid expanding zone transitions
  // past the years this request needs.
  if (utcUntil >= expansionCutoff + dayMs) return;
  const embedded = embeddedTimeZones.has(zone);
  let offsets: number[];
  try {
    offsets = embedded
      ? embeddedOffsetsNear(master.startDate.zone, utcUntil)
      : localTimeOffsetsNear(utcUntil, zone);
  } catch {
    // The normal occurrence conversion reports an unresolvable timezone.
    return;
  }
  const minOffset = Math.min(...offsets);
  const maxOffset = Math.max(...offsets);
  const lastCertainWall = utcUntil + minOffset;
  const lastPossibleWall = utcUntil + maxOffset;
  // ICAL.js treats unregistered IANA zones as floating. For an embedded zone
  // its offset choice can differ from ours in a repeated or skipped hour.
  // Give its iterator room to reach every potentially eligible wall time.
  const iteratorUntil = lastPossibleWall - (embedded ? minOffset : 0);
  rule.until = ICAL.Time.fromJSDate(new Date(iteratorUntil), true);

  return (time, wall) =>
    wall <= lastCertainWall ||
    (wall <= lastPossibleWall && Date.parse(instant(time, zone)) <= utcUntil);
}

type ExplicitRecurrenceDate = {
  time: ICAL.Time;
  zone: string | undefined;
  period?: ICAL.Period;
};

type ResolvedOccurrenceStart = {
  startsAt: string;
  addition?: ExplicitRecurrenceDate;
};

function explicitRecurrenceDates(
  component: ICAL.Component,
  name: "rdate" | "exdate",
): ExplicitRecurrenceDate[] {
  return component.getAllProperties(name).flatMap((property) => {
    const zone = property.getParameter("tzid") as string | undefined;
    return property.getValues().map((value) => {
      if (value instanceof ICAL.Time) return { time: value, zone };
      if (name === "rdate" && value instanceof ICAL.Period && value.start)
        return { time: value.start, zone, period: value };
      throw new CalendarIcalError(
        `An event has an invalid ${name.toUpperCase()} value.`,
      );
    });
  });
}

function overlapsRange(
  start: number,
  end: number,
  from: number,
  to: number,
): boolean {
  return start < to && (end > from || (start === end && start >= from));
}

function occurrenceOverlapsRange(
  startsAt: string,
  endsAt: string,
  allDay: boolean,
  from: number,
  to: number,
  allDayTimeZone: string | undefined,
): boolean {
  if (!allDay)
    return overlapsRange(Date.parse(startsAt), Date.parse(endsAt), from, to);

  const utcStart = Date.parse(`${startsAt}T00:00:00.000Z`);
  const utcEnd = Date.parse(`${endsAt}T00:00:00.000Z`);
  if (!allDayTimeZone) return overlapsRange(utcStart, utcEnd, from, to);

  // A day's UTC offset is less than 24 hours. Skip time zone conversion for
  // recurrence instances that cannot reach the requested range.
  if (!overlapsRange(utcStart, utcEnd, from - dayMs, to + dayMs)) return false;
  const start = localDayStart(startsAt, allDayTimeZone);
  const end = localDayStart(endsAt, allDayTimeZone);
  if (start === null || end === null)
    throw new CalendarIcalError("An all-day event date cannot be resolved.");
  return overlapsRange(start, end, from, to);
}

function occurrenceId(
  sourceId: string,
  uid: string,
  original: ICAL.Time | string,
): string {
  return `${sourceId}:${uid}:${original.toString()}`;
}

function compareRevisions(left: ICAL.Event, right: ICAL.Event): number {
  const sequence = (event: ICAL.Event) =>
    Number(event.component.getFirstPropertyValue("sequence") ?? 0);
  const difference = sequence(left) - sequence(right);
  if (difference !== 0) return difference;
  const timestamp = (event: ICAL.Event) => {
    const dtstamp = event.component.getFirstPropertyValue(
      "dtstamp",
    ) as ICAL.Time | null;
    return dtstamp?.toUnixTime() ?? 0;
  };
  return timestamp(left) - timestamp(right);
}

function propertyText(event: ICAL.Event, property: string): string | null {
  const value = event.component.getFirstPropertyValue(property);
  return typeof value === "string" ? value : null;
}

export function validateCalendar(content: string): void {
  if (
    !content ||
    encoder.encode(content).byteLength > calendarLimits.maxBytes
  ) {
    throw new CalendarIcalError(
      "The calendar feed is empty or exceeds the 1 MiB limit.",
    );
  }
  ICAL.TimezoneService.reset();
  let parsed: unknown;
  try {
    parsed = ICAL.parse(content);
  } catch {
    throw new CalendarIcalError(
      "The calendar feed is not valid iCalendar content.",
    );
  }
  try {
    const root = new ICAL.Component(parsed as never);
    if (root.name !== "vcalendar") throw new Error("not calendar");
    const components = root.getAllSubcomponents("vevent");
    for (const component of components) {
      const event = new ICAL.Event(component, { exceptions: [] });
      if (!event.uid || !event.startDate)
        throw new Error("missing required fields");
      if (
        component
          .getAllProperties("recurrence-id")
          .some(
            (property) => property.getParameter("range") === "THISANDFUTURE",
          )
      ) {
        throw new CalendarIcalError(
          "RANGE=THISANDFUTURE recurrence exceptions are not supported.",
        );
      }
    }
  } catch (error) {
    if (error instanceof CalendarIcalError) throw error;
    throw new CalendarIcalError(
      "The calendar contains a malformed event component.",
    );
  }
}

export function expandCalendar(
  content: string,
  input: ExpandCalendarInput,
): CalendarOccurrence[] {
  const from = Date.parse(input.from);
  const to = Date.parse(input.to);
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    to <= from ||
    to - from > calendarLimits.maxDays * 86_400_000
  ) {
    throw new CalendarIcalError(
      `Calendar event ranges must be positive and no longer than ${calendarLimits.maxDays} days.`,
    );
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: input.timeZone });
  } catch {
    throw new CalendarIcalError("The fallback timezone is invalid.");
  }
  validateCalendar(content);
  // ICAL.js keeps VTIMEZONE definitions in a module-level registry. Reset it
  // before each synchronous expansion so one caller cannot influence another.
  ICAL.TimezoneService.reset();
  const root = new ICAL.Component(ICAL.parse(content) as never);
  const embeddedTimeZones = new Set<string>();
  for (const component of root.getAllSubcomponents("vtimezone")) {
    const tzid = component.getFirstPropertyValue("tzid");
    if (typeof tzid === "string") embeddedTimeZones.add(tzid);
    ICAL.TimezoneService.register(component);
  }

  // Associate exceptions only after selecting the newest revision of each event.
  const events = root
    .getAllSubcomponents("vevent")
    .map((component) => new ICAL.Event(component, { exceptions: [] }));
  const newest = new Map<string, ICAL.Event>();
  for (const event of events) {
    const recurrence = event.component.getFirstPropertyValue(
      "recurrence-id",
    ) as ICAL.Time | null;
    const key = `${event.uid}\u0000${recurrence?.toString() ?? ""}`;
    const current = newest.get(key);
    if (!current || compareRevisions(event, current) >= 0)
      newest.set(key, event);
  }
  const selectedEvents = [...newest.values()];
  const masters = selectedEvents.filter(
    (event) => !event.isRecurrenceException(),
  );
  const explicitSeries = new Set(
    masters
      .filter((master) => master.component.hasProperty("rdate"))
      .map((master) => master.uid),
  );
  // A matching wall time can identify different added dates in different zones.
  // Select revisions of those exceptions after resolving their original instants.
  const exceptions = [
    ...selectedEvents.filter(
      (event) =>
        event.isRecurrenceException() && !explicitSeries.has(event.uid),
    ),
    ...events.filter(
      (event) => event.isRecurrenceException() && explicitSeries.has(event.uid),
    ),
  ];
  const masterByUid = new Map(masters.map((event) => [event.uid, event]));
  const exceptionsByUid = new Map<string, ICAL.Event[]>();
  for (const exception of exceptions) {
    const master = masterByUid.get(exception.uid);
    if (!master) continue;
    if (!explicitSeries.has(exception.uid)) {
      master.relateException(exception);
      continue;
    }
    const related = exceptionsByUid.get(exception.uid);
    if (related) related.push(exception);
    else exceptionsByUid.set(exception.uid, [exception]);
  }
  const output = new Map<string, CalendarOccurrence>();
  const matchedExceptions = new Set<ICAL.Event>();
  const allDayTimeZone = input.allDayInSourceTimeZone
    ? input.timeZone
    : undefined;
  const explicitDurations = new WeakMap<ICAL.Event, number>();
  const instant = (time: ICAL.Time, zone: string | undefined) =>
    toInstant(time, input.timeZone, embeddedTimeZones, zone);

  function durationEnd(
    start: ICAL.Time,
    startsAt: string,
    zone: string | undefined,
    duration: ICAL.Duration,
  ): string {
    // Weeks and days are calendar units. Add smaller units to the resulting instant.
    let anchor = startsAt;
    if (duration.weeks || duration.days) {
      const day = start.clone();
      day.addDuration(
        ICAL.Duration.fromData({
          weeks: duration.weeks,
          days: duration.days,
          isNegative: duration.isNegative,
        }),
      );
      anchor = instant(day, zone);
    }
    const seconds =
      duration.hours * 3_600 + duration.minutes * 60 + duration.seconds;
    return new Date(
      Date.parse(anchor) + (duration.isNegative ? -seconds : seconds) * 1_000,
    ).toISOString();
  }

  function occurrenceTimes(
    event: ICAL.Event,
    start: ICAL.Time,
    end: ICAL.Time,
    resolvedStart?: ResolvedOccurrenceStart,
  ) {
    if (start.isDate) {
      return {
        startsAt: start.toString(),
        endsAt: end.toString(),
        allDay: true,
        timeZone: input.timeZone,
      };
    }

    const addition = resolvedStart?.addition;
    const startZone = propertyZone(event, "dtstart");
    const zone = addition ? addition.zone : startZone;
    const startsAt = resolvedStart?.startsAt ?? instant(start, zone);
    const endProperty = event.component.getFirstProperty("dtend");
    const period = addition?.period;
    let endsAt = startsAt;
    if (period) {
      if (period.end) endsAt = instant(period.end, zone);
      else if (period.duration)
        endsAt = durationEnd(start, startsAt, zone, period.duration);
      if (endsAt <= startsAt)
        throw new CalendarIcalError(
          "A recurrence period must end after it starts.",
        );
    } else if (endProperty) {
      // DTEND defines the elapsed duration of this event and its recurrences.
      let duration = explicitDurations.get(event);
      if (duration === undefined) {
        const endZone = propertyZone(event, "dtend");
        duration =
          Date.parse(instant(event.endDate, endZone)) -
          Date.parse(instant(event.startDate, startZone));
        if (duration < 0)
          throw new CalendarIcalError("An event ends before it starts.");
        explicitDurations.set(event, duration);
      }
      endsAt = new Date(Date.parse(startsAt) + duration).toISOString();
    } else {
      const duration = event.component.getFirstPropertyValue(
        "duration",
      ) as ICAL.Duration | null;
      if (duration) endsAt = durationEnd(start, startsAt, zone, duration);
    }

    const timeZone =
      zone ||
      (start.zone?.tzid === "floating"
        ? input.timeZone
        : start.zone?.tzid || input.timeZone);
    return { startsAt, endsAt, allDay: false, timeZone };
  }

  function addOccurrence(
    item: ICAL.Event,
    master: ICAL.Event | undefined,
    id: string,
    start: ICAL.Time,
    end: ICAL.Time,
    resolvedStart?: ResolvedOccurrenceStart,
  ): void {
    if (propertyText(item, "status") === "CANCELLED") return;
    const times = occurrenceTimes(item, start, end, resolvedStart);
    if (
      !occurrenceOverlapsRange(
        times.startsAt,
        times.endsAt,
        times.allDay,
        from,
        to,
        allDayTimeZone,
      )
    )
      return;
    const link = propertyText(item, "url");
    output.set(id, {
      id,
      sourceId: input.sourceId,
      title: propertyText(item, "summary"),
      ...times,
      busy:
        (
          propertyText(item, "transp") ??
          (master ? propertyText(master, "transp") : null)
        )?.toUpperCase() !== "TRANSPARENT",
      webLink: link && /^https:\/\//i.test(link) ? link : null,
    });
  }

  const recurrenceKey = (time: ICAL.Time, zone: string | undefined) =>
    time.isDate ? wallDateTime(time) : instant(time, zone);

  function explicitOccurrenceId(
    master: ICAL.Event,
    time: ICAL.Time,
    zone: string | undefined,
    key: string,
  ): string {
    const original =
      time.isDate || zone === propertyZone(master, "dtstart")
        ? time
        : key.replace(/\.000Z$/, "Z");
    return occurrenceId(input.sourceId, master.uid, original);
  }

  // Compare wall times with enough margin to cover any source timezone offset.
  const originalStartCutoff = to + 2 * dayMs;
  let steps = 0;
  function countStep(): void {
    if (++steps > calendarLimits.maxRecurrenceSteps)
      throw new CalendarIcalError(
        "Calendar recurrence exceeds the 100,000 step limit.",
      );
  }

  for (const master of masters) {
    if (propertyText(master, "status") === "CANCELLED") continue;
    const hasExplicitDates = explicitSeries.has(master.uid);
    const startZone = propertyZone(master, "dtstart");
    const additions = new Map<string, ExplicitRecurrenceDate>();
    const exclusions = new Set<string>();
    const replacements = new Map<string, ICAL.Event>();
    if (hasExplicitDates) {
      for (const date of explicitRecurrenceDates(master.component, "rdate")) {
        if (wallTimeEpoch(date.time) >= originalStartCutoff) continue;
        countStep();
        const key = recurrenceKey(date.time, date.zone);
        const previous = additions.get(key);
        if (!previous || (!previous.period && date.period))
          additions.set(key, date);
      }
      for (const date of explicitRecurrenceDates(master.component, "exdate")) {
        exclusions.add(recurrenceKey(date.time, date.zone));
      }
      for (const exception of exceptionsByUid.get(master.uid) ?? []) {
        const key = recurrenceKey(
          exception.recurrenceId,
          propertyZone(exception, "recurrence-id"),
        );
        const previous = replacements.get(key);
        if (!previous || compareRevisions(exception, previous) >= 0) {
          if (previous) matchedExceptions.add(previous);
          replacements.set(key, exception);
        } else matchedExceptions.add(exception);
      }
      // ICAL.js only merges simple dates and compares unknown zones as floating.
      // Merge dates and periods ourselves after resolving their original instants.
      master.component.removeAllProperties("rdate");
      master.component.removeAllProperties("exdate");
    }

    function addExplicitSeriesOccurrence(
      original: ICAL.Time,
      key: string,
      id: string,
      addition?: ExplicitRecurrenceDate,
    ): void {
      if (
        exclusions.has(key) ||
        (!original.isDate &&
          exclusions.has(wallDateTime(original).slice(0, 10)))
      )
        return;
      const exception = replacements.get(key);
      if (exception) {
        if (matchedExceptions.has(exception)) return;
        matchedExceptions.add(exception);
        if (propertyText(exception, "status") === "CANCELLED") return;
        addOccurrence(
          exception,
          master,
          id,
          exception.startDate,
          exception.endDate,
        );
        return;
      }

      const start = addition?.time ?? original;
      const end = start.clone();
      if (start.isDate) end.addDuration(master.duration);
      addOccurrence(master, master, id, start, end, {
        startsAt: key,
        addition,
      });
    }

    const withinLimit = prepareRecurrenceLimit(
      master,
      embeddedTimeZones,
      originalStartCutoff,
      instant,
    );
    const iterator = master.iterator();
    while (true) {
      const original = iterator.next();
      if (!original) break;
      countStep();
      const wall = wallTimeEpoch(original);
      if (wall >= originalStartCutoff) break;
      if (withinLimit && !withinLimit(original, wall)) continue;
      const id = occurrenceId(input.sourceId, master.uid, original);
      if (hasExplicitDates) {
        const key = recurrenceKey(original, startZone);
        const addition = additions.get(key);
        additions.delete(key);
        // An equivalent simple date keeps the generated occurrence's identity and zone.
        addExplicitSeriesOccurrence(
          original,
          key,
          id,
          addition?.period ? addition : undefined,
        );
      } else {
        const details = master.getOccurrenceDetails(original);
        addOccurrence(
          details.item as ICAL.Event,
          master,
          id,
          details.startDate,
          details.endDate,
        );
      }
    }
    for (const [key, date] of additions) {
      addExplicitSeriesOccurrence(
        date.time,
        key,
        explicitOccurrenceId(master, date.time, date.zone, key),
        date,
      );
    }
  }
  for (const event of exceptions) {
    const master = masterByUid.get(event.uid);
    if (
      matchedExceptions.has(event) ||
      propertyText(event, "status") === "CANCELLED" ||
      (master && propertyText(master, "status") === "CANCELLED")
    )
      continue;
    const recurrence = event.recurrenceId;
    const zone = propertyZone(event, "recurrence-id");
    const id =
      master && explicitSeries.has(event.uid)
        ? explicitOccurrenceId(
            master,
            recurrence,
            zone,
            recurrenceKey(recurrence, zone),
          )
        : occurrenceId(input.sourceId, event.uid, recurrence);
    addOccurrence(event, master, id, event.startDate, event.endDate);
  }
  if (output.size > calendarLimits.maxEvents)
    throw new CalendarIcalError(
      "The calendar has more than 2,000 events in the requested range.",
    );
  return [...output.values()].sort(
    (left, right) =>
      left.startsAt.localeCompare(right.startsAt) ||
      left.id.localeCompare(right.id),
  );
}
