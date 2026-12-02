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
const fixedUtcStepsMs: Partial<Record<ICAL.Recur["freq"], number>> = {
  SECONDLY: 1_000,
  MINUTELY: 60_000,
  HOURLY: 3_600_000,
  DAILY: dayMs,
  WEEKLY: 7 * dayMs,
};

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
    let values: unknown[];
    try {
      values = property.getValues();
    } catch {
      throw new CalendarIcalError(
        `An event has an invalid ${name.toUpperCase()} value.`,
      );
    }
    return values.map((value) => {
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
  const value =
    typeof original !== "string" && original.isDate
      ? wallDateTime(original)
      : original.toString();
  return `${sourceId}:${uid}:${value}`;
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

function isCancelled(event: ICAL.Event): boolean {
  return propertyText(event, "status")?.toUpperCase() === "CANCELLED";
}

type CalendarInstant = (time: ICAL.Time, zone: string | undefined) => string;

function resolveRecurrenceKey(
  time: ICAL.Time,
  zone: string | undefined,
  instant: CalendarInstant,
): string {
  return time.isDate ? wallDateTime(time) : instant(time, zone);
}

function selectEventRevisions(events: ICAL.Event[], instant: CalendarInstant) {
  const masterByUid = new Map<string, ICAL.Event>();
  const exceptions: ICAL.Event[] = [];
  for (const event of events) {
    if (event.isRecurrenceException()) {
      exceptions.push(event);
      continue;
    }
    const current = masterByUid.get(event.uid);
    if (!current || compareRevisions(event, current) >= 0)
      masterByUid.set(event.uid, event);
  }

  const replacementsByUid = new Map<string, Map<string, ICAL.Event>>();
  for (const event of exceptions) {
    const master = masterByUid.get(event.uid);
    if (master && isCancelled(master)) continue;
    const key = resolveRecurrenceKey(
      event.recurrenceId,
      propertyZone(event, "recurrence-id"),
      instant,
    );
    let replacements = replacementsByUid.get(event.uid);
    if (!replacements) {
      replacements = new Map();
      replacementsByUid.set(event.uid, replacements);
    }
    const existing = replacements.get(key);
    if (!existing || compareRevisions(event, existing) >= 0)
      replacements.set(key, event);
  }
  return { masterByUid, replacementsByUid };
}

function explicitEventDuration(
  event: ICAL.Event,
  endProperty: ICAL.Property,
  instant: CalendarInstant,
): number {
  let end: unknown;
  try {
    end = endProperty.getFirstValue();
  } catch {
    throw new CalendarIcalError("An event has an invalid end date.");
  }
  if (!(end instanceof ICAL.Time))
    throw new CalendarIcalError("An event has an invalid end date.");
  const start = event.startDate;
  if (start.isDate !== end.isDate)
    throw new CalendarIcalError(
      "An event start and end must use the same date type.",
    );
  const duration = start.isDate
    ? wallTimeEpoch(end) - wallTimeEpoch(start)
    : Date.parse(instant(end, propertyZone(event, "dtend"))) -
      Date.parse(instant(start, propertyZone(event, "dtstart")));
  if (duration < 0)
    throw new CalendarIcalError("An event ends before it starts.");
  return duration;
}

function readEventDuration(event: ICAL.Event): ICAL.Duration | undefined {
  const property = event.component.getFirstProperty("duration");
  if (!property) return;
  let duration: unknown;
  try {
    duration = property.getFirstValue();
  } catch {
    throw new CalendarIcalError("An event has an invalid duration.");
  }
  if (!(duration instanceof ICAL.Duration))
    throw new CalendarIcalError("An event has an invalid duration.");
  if (duration.toSeconds() < 0)
    throw new CalendarIcalError("An event ends before it starts.");
  return duration;
}

function durationEnd(
  start: ICAL.Time,
  startsAt: string,
  zone: string | undefined,
  duration: ICAL.Duration,
  instant: CalendarInstant,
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

function recurrencePeriodEnd(
  start: ICAL.Time,
  startsAt: string,
  zone: string | undefined,
  period: ICAL.Period,
  instant: CalendarInstant,
): string {
  let endsAt = startsAt;
  if (period.end) endsAt = instant(period.end, zone);
  else if (period.duration)
    endsAt = durationEnd(start, startsAt, zone, period.duration, instant);
  if (endsAt <= startsAt)
    throw new CalendarIcalError(
      "A recurrence period must end after it starts.",
    );
  return endsAt;
}

function parseCalendar(content: string): {
  events: ICAL.Event[];
  embeddedTimeZones: Set<string>;
} {
  if (
    !content ||
    encoder.encode(content).byteLength > calendarLimits.maxBytes
  ) {
    throw new CalendarIcalError(
      "The calendar feed is empty or exceeds the 1 MiB limit.",
    );
  }
  // The registry is shared. Each synchronous parse must use its own zones.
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
    const embeddedTimeZones = new Set<string>();
    for (const component of root.getAllSubcomponents("vtimezone")) {
      const tzid = component.getFirstPropertyValue("tzid");
      if (typeof tzid === "string") embeddedTimeZones.add(tzid);
      ICAL.TimezoneService.register(component);
    }
    const events = root.getAllSubcomponents("vevent").map((component) => {
      const event = new ICAL.Event(component, { exceptions: [] });
      if (!event.uid || !event.startDate)
        throw new Error("missing required fields");
      if (
        component.getAllProperties("recurrence-id").some((property) => {
          const range = property.getParameter("range");
          return (
            typeof range === "string" && range.toUpperCase() === "THISANDFUTURE"
          );
        })
      ) {
        throw new CalendarIcalError(
          "RANGE=THISANDFUTURE recurrence exceptions are not supported.",
        );
      }
      return event;
    });
    return { events, embeddedTimeZones };
  } catch (error) {
    if (error instanceof CalendarIcalError) throw error;
    throw new CalendarIcalError(
      "The calendar contains a malformed event component.",
    );
  }
}

export function validateCalendar(content: string, timeZone = "UTC"): void {
  withRecurrenceStepLimit(() => {
    const { events, embeddedTimeZones } = parseCalendar(content);
    const instant: CalendarInstant = (time, zone) =>
      toInstant(time, timeZone, embeddedTimeZones, zone);
    const { masterByUid, replacementsByUid } = selectEventRevisions(
      events,
      instant,
    );
    function validateEnd(event: ICAL.Event): void {
      const endProperty = event.component.getFirstProperty("dtend");
      if (endProperty) explicitEventDuration(event, endProperty, instant);
      else readEventDuration(event);
    }
    for (const event of masterByUid.values()) {
      if (isCancelled(event)) continue;
      validateEnd(event);
      for (const { time, zone, period } of explicitRecurrenceDates(
        event.component,
        "rdate",
      )) {
        if (period)
          recurrencePeriodEnd(time, instant(time, zone), zone, period, instant);
      }
    }
    for (const replacements of replacementsByUid.values())
      for (const event of replacements.values())
        if (!isCancelled(event)) validateEnd(event);
  });
}

function withRecurrenceStepLimit<T>(run: (countStep: () => void) => T): T {
  let steps = 0;
  function countStep(): void {
    if (++steps > calendarLimits.maxRecurrenceSteps)
      throw new CalendarIcalError(
        "Calendar recurrence exceeds the 100,000 step limit.",
      );
  }

  const previous = ICAL.RecurIterator.countBySetPosStep;
  ICAL.RecurIterator.countBySetPosStep = countStep;
  try {
    return run(countStep);
  } finally {
    ICAL.RecurIterator.countBySetPosStep = previous;
  }
}

export function expandCalendar(
  content: string,
  input: ExpandCalendarInput,
): CalendarOccurrence[] {
  return withRecurrenceStepLimit((countStep) =>
    expandCalendarOccurrences(content, input, countStep),
  );
}

function expandCalendarOccurrences(
  content: string,
  input: ExpandCalendarInput,
  countStep: () => void,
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
  const { events, embeddedTimeZones } = parseCalendar(content);

  const instant: CalendarInstant = (time, zone) =>
    toInstant(time, input.timeZone, embeddedTimeZones, zone);
  const { masterByUid, replacementsByUid } = selectEventRevisions(
    events,
    instant,
  );
  const output = new Map<string, CalendarOccurrence>();
  const matchedExceptions = new Set<ICAL.Event>();
  const allDayTimeZone = input.allDayInSourceTimeZone
    ? input.timeZone
    : undefined;
  const explicitDurations = new WeakMap<ICAL.Event, number>();
  const allDayDurations = new WeakMap<ICAL.Event, number>();

  function allDayDuration(event: ICAL.Event): number {
    const cached = allDayDurations.get(event);
    if (cached !== undefined) return cached;
    const endProperty = event.component.getFirstProperty("dtend");
    // Date-only lengths count calendar days, independently of the source zone.
    const length = endProperty
      ? explicitEventDuration(event, endProperty, instant)
      : (readEventDuration(event)?.toSeconds() ??
          (event.startDate.isDate ? 86_400 : 0)) * 1_000;
    allDayDurations.set(event, length);
    return length;
  }

  function occurrenceTimes(
    event: ICAL.Event,
    start: ICAL.Time,
    resolvedStart?: ResolvedOccurrenceStart,
  ) {
    if (start.isDate) {
      return {
        startsAt: wallDateTime(start),
        endsAt: new Date(wallTimeEpoch(start) + allDayDuration(event))
          .toISOString()
          .split("T", 1)[0],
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
      endsAt = recurrencePeriodEnd(start, startsAt, zone, period, instant);
    } else if (endProperty) {
      // DTEND defines the elapsed duration of this event and its recurrences.
      let duration = explicitDurations.get(event);
      if (duration === undefined) {
        duration = explicitEventDuration(event, endProperty, instant);
        explicitDurations.set(event, duration);
      }
      endsAt = new Date(Date.parse(startsAt) + duration).toISOString();
    } else {
      const duration = readEventDuration(event);
      if (duration)
        endsAt = durationEnd(start, startsAt, zone, duration, instant);
    }

    const timeZone =
      zone ||
      (start.zone?.tzid === "floating"
        ? input.timeZone
        : start.zone?.tzid || input.timeZone);
    return { startsAt, endsAt, allDay: false, timeZone };
  }

  function seekFixedUtcSeries(
    master: ICAL.Event,
    rules: ICAL.Property[],
    startZone: string | undefined,
  ):
    | {
        iterator: ICAL.RecurIterator | null;
        skippedOccurrenceAt: (key: string) => ICAL.Time | undefined;
      }
    | undefined {
    const start = master.startDate;
    if (
      rules.length !== 1 ||
      start.isDate ||
      start.zone !== ICAL.Timezone.utcTimezone ||
      (startZone && !isUtcZone(startZone))
    )
      return;
    const rule = rules[0].getFirstValue() as ICAL.Recur;
    const stepMs = (fixedUtcStepsMs[rule.freq] ?? 0) * rule.interval;
    if (
      !Number.isSafeInteger(stepMs) ||
      stepMs <= 0 ||
      Object.keys(rule.parts).length > 0 ||
      (rule.until &&
        (rule.until.isDate || rule.until.zone !== ICAL.Timezone.utcTimezone))
    )
      return;

    let firstEnd: number;
    try {
      firstEnd = Date.parse(occurrenceTimes(master, start).endsAt);
    } catch (error) {
      // The regular iterator can still exclude an invalid original occurrence.
      if (error instanceof CalendarIcalError) return;
      throw error;
    }
    // Shift the original end by the same number of intervals as its start.
    // Keep the preceding grid point so an occurrence overlapping from is visited.
    const skipped = Math.max(0, Math.floor((from - firstEnd) / stepMs));
    const startsAt = wallTimeEpoch(start);
    const until = rule.until ? wallTimeEpoch(rule.until) : Infinity;
    function skippedOccurrenceAt(key: string): ICAL.Time | undefined {
      const instant = Date.parse(key);
      const index = (instant - startsAt) / stepMs;
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= skipped ||
        (rule.count && index >= rule.count) ||
        instant > until
      )
        return;
      return ICAL.Time.fromJSDate(new Date(instant), true);
    }

    let iterator: ICAL.RecurIterator | null = null;
    if (!rule.count || skipped < rule.count) {
      const remaining = rule.clone();
      if (remaining.count) remaining.count -= skipped;
      const anchor = ICAL.Time.fromJSDate(
        new Date(startsAt + skipped * stepMs),
        true,
      );
      iterator = remaining.iterator(anchor);
    }
    return { iterator, skippedOccurrenceAt };
  }

  function addOccurrence(
    item: ICAL.Event,
    master: ICAL.Event | undefined,
    id: string,
    start: ICAL.Time,
    resolvedStart?: ResolvedOccurrenceStart,
  ): void {
    const times = occurrenceTimes(item, start, resolvedStart);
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
    resolveRecurrenceKey(time, zone, instant);

  function zonedOccurrenceId(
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

  function addReplacement(
    event: ICAL.Event,
    master: ICAL.Event | undefined,
    key: string,
  ): void {
    if (matchedExceptions.has(event) || isCancelled(event)) return;
    matchedExceptions.add(event);
    // Use the same original ID even when the query ends before the old slot.
    const original = event.recurrenceId;
    const id = master
      ? zonedOccurrenceId(
          master,
          original,
          propertyZone(event, "recurrence-id"),
          key,
        )
      : occurrenceId(input.sourceId, event.uid, original);
    addOccurrence(event, master, id, event.startDate);
  }

  // Compare wall times with enough margin to cover any source timezone offset.
  const originalStartCutoff = to + 2 * dayMs;
  const isPastCutoff = (time: ICAL.Time) =>
    wallTimeEpoch(time) >= originalStartCutoff;

  for (const master of masterByUid.values()) {
    if (isCancelled(master)) continue;
    const startZone = propertyZone(master, "dtstart");
    const additions = new Map<string, ExplicitRecurrenceDate>();
    for (const date of explicitRecurrenceDates(master.component, "rdate")) {
      if (isPastCutoff(date.time)) continue;
      countStep();
      const key = recurrenceKey(date.time, date.zone);
      const previous = additions.get(key);
      if (!previous || (!previous.period && date.period))
        additions.set(key, date);
    }
    const exclusions = new Set(
      explicitRecurrenceDates(master.component, "exdate").map(
        ({ time, zone }) => recurrenceKey(time, zone),
      ),
    );
    const replacements = replacementsByUid.get(master.uid);
    const hasDatesToMatch =
      additions.size || exclusions.size || replacements?.size;
    // ICAL.js does not compare unregistered zones by their actual instants.
    // It generates rule dates while we reconcile the explicit dates and changes.
    master.component.removeAllProperties("rdate");
    master.component.removeAllProperties("exdate");

    function addSeriesOccurrence(
      original: ICAL.Time,
      id: string,
      key?: string,
      addition?: ExplicitRecurrenceDate,
    ): void {
      if (key !== undefined) {
        if (
          exclusions.has(key) ||
          (!original.isDate &&
            exclusions.has(wallDateTime(original).slice(0, 10)))
        )
          return;
        const replacement = replacements?.get(key);
        if (replacement) {
          addReplacement(replacement, master, key);
          return;
        }
      }

      addOccurrence(
        master,
        master,
        id,
        addition?.time ?? original,
        key === undefined ? undefined : { startsAt: key, addition },
      );
    }

    // Explicit dates and detached changes can precede the rule's start.
    const startsBeforeCutoff = !isPastCutoff(master.startDate);
    const rules = master.component.getAllProperties("rrule");
    const fixed = startsBeforeCutoff
      ? seekFixedUtcSeries(master, rules, startZone)
      : undefined;
    if (startsBeforeCutoff) {
      for (const property of rules) {
        const rule = property.getFirstValue() as ICAL.Recur;
        if (rule.parts.BYSETPOS) rule.stopBeforeBySetPosPeriod = isPastCutoff;
      }
      const withinLimit = fixed
        ? undefined
        : prepareRecurrenceLimit(
            master,
            embeddedTimeZones,
            originalStartCutoff,
            instant,
          );
      const cutoff = fixed ? to : originalStartCutoff;
      const iterator = fixed ? fixed.iterator : master.iterator();
      while (true) {
        const original = iterator?.next();
        if (!original) break;
        countStep();
        const wall = wallTimeEpoch(original);
        if (wall >= cutoff) break;
        if (withinLimit && !withinLimit(original, wall)) continue;
        const id = occurrenceId(input.sourceId, master.uid, original);
        const key = hasDatesToMatch
          ? recurrenceKey(original, startZone)
          : undefined;
        const addition = key === undefined ? undefined : additions.get(key);
        if (key !== undefined && addition) additions.delete(key);
        // An equivalent simple date keeps the generated occurrence's identity and zone.
        addSeriesOccurrence(
          original,
          id,
          key,
          addition?.period ? addition : undefined,
        );
      }
    }
    for (const [key, date] of additions) {
      // Match a skipped rule occurrence before applying date-only exclusions.
      const original = date.time.isDate
        ? undefined
        : fixed?.skippedOccurrenceAt(key);
      addSeriesOccurrence(
        original ?? date.time,
        original
          ? occurrenceId(input.sourceId, master.uid, original)
          : zonedOccurrenceId(master, date.time, date.zone, key),
        key,
        original && !date.period ? undefined : date,
      );
    }
  }
  for (const [uid, replacements] of replacementsByUid) {
    const master = masterByUid.get(uid);
    for (const [key, replacement] of replacements)
      addReplacement(replacement, master, key);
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
