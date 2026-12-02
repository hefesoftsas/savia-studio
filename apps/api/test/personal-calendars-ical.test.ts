import { describe, expect, it } from "vitest";
import {
  expandCalendar,
  validateCalendar,
} from "../src/personal-calendars/ical";

const calendar = (events: string) =>
  `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events}\r\nEND:VCALENDAR`;

describe("iCalendar expansion", () => {
  it.each(["series", "detached occurrence"])(
    "validates the current revision of a %s",
    (kind) => {
      const detached = kind === "detached occurrence";
      const content = calendar(
        [
          "BEGIN:VEVENT",
          "UID:revised-interval",
          ...(detached ? ["RECURRENCE-ID:20261005T090000Z"] : []),
          "SEQUENCE:1",
          "DTSTART:20261005T090000Z",
          "DTEND:20261005T080000Z",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:revised-interval",
          ...(detached
            ? ["RECURRENCE-ID;TZID=America/Bogota:20261005T040000"]
            : []),
          "SEQUENCE:2",
          "DTSTART:20261005T090000Z",
          "DTEND:20261005T100000Z",
          "END:VEVENT",
        ].join("\r\n"),
      );
      expect(() => validateCalendar(content)).not.toThrow();
      expect(
        expandCalendar(content, {
          sourceId: "source",
          from: "2026-10-05T00:00:00Z",
          to: "2026-10-06T00:00:00Z",
          timeZone: "UTC",
        }),
      ).toMatchObject([
        {
          startsAt: "2026-10-05T09:00:00.000Z",
          endsAt: "2026-10-05T10:00:00.000Z",
        },
      ]);
    },
  );

  it("accepts mixed-case recurrence fields and preserves event text", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:MixedCase",
          "SUMMARY:Weekly Team Call",
          "DTSTART:20261004T090000Z",
          "RRULE:fReQ=wEeKlY;ByDaY=sU,mO;wKsT=sU;InTeRvAl=2;CoUnT=4",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-01T00:00:00Z",
        to: "2026-11-01T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(
      result.map(({ id, startsAt, title }) => ({ id, startsAt, title })),
    ).toEqual(
      ["04", "05", "18", "19"].map((day) => ({
        id: `source:MixedCase:2026-10-${day}T09:00:00Z`,
        startsAt: `2026-10-${day}T09:00:00.000Z`,
        title: "Weekly Team Call",
      })),
    );
  });

  it("treats lowercase UTC suffixes as UTC in events and recurrence limits", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:utc-suffix",
          "DTSTART:20261005t090000z",
          "DTEND:20261005t100000z",
          "RRULE:FREQ=DAILY;UNTIL=20261007t090000z",
          "EXDATE:20261006t090000z",
          "RDATE:20261008t110000z",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-05T00:00:00Z",
        to: "2026-10-09T00:00:00Z",
        timeZone: "America/Bogota",
      },
    );
    expect(result.map(({ startsAt, endsAt }) => [startsAt, endsAt])).toEqual([
      ["2026-10-05T09:00:00.000Z", "2026-10-05T10:00:00.000Z"],
      ["2026-10-07T09:00:00.000Z", "2026-10-07T10:00:00.000Z"],
      ["2026-10-08T11:00:00.000Z", "2026-10-08T12:00:00.000Z"],
    ]);
  });

  it("reads mixed-case duration units in events and explicit recurrence periods", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:duration-units",
          "DTSTART:20261005T090000Z",
          "DURATION:pT30m",
          "RDATE;VALUE=PERIOD:20261006T090000Z/pT1h15m",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-05T00:00:00Z",
        to: "2026-10-07T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result.map(({ startsAt, endsAt }) => [startsAt, endsAt])).toEqual([
      ["2026-10-05T09:00:00.000Z", "2026-10-05T09:30:00.000Z"],
      ["2026-10-06T09:00:00.000Z", "2026-10-06T10:15:00.000Z"],
    ]);
  });

  it("inherits a recurring event's free status unless an exception overrides it", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:free\r\nDTSTART:20261005T090000Z\r\nDTEND:20261005T100000Z\r\nRRULE:FREQ=DAILY;COUNT=2\r\nTRANSP:TRANSPARENT\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:free\r\nRECURRENCE-ID:20261006T090000Z\r\nDTSTART:20261006T110000Z\r\nDTEND:20261006T120000Z\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source",
        from: "2026-10-05T00:00:00Z",
        to: "2026-10-07T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toHaveLength(2);
    expect(result.map((event) => event.busy)).toEqual([false, false]);
  });
  it("expands recurring occurrences with exclusions and stable original identities", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:weekly\r\nDTSTART:20261005T090000Z\r\nDTEND:20261005T100000Z\r\nRRULE:FREQ=WEEKLY;COUNT=4\r\nEXDATE:20261012T090000Z\r\nSUMMARY:Weekly\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source-1",
        from: "2026-10-01T00:00:00.000Z",
        to: "2026-11-01T00:00:00.000Z",
        timeZone: "UTC",
      },
    );

    expect(result.map((event) => event.startsAt)).toEqual([
      "2026-10-05T09:00:00.000Z",
      "2026-10-19T09:00:00.000Z",
      "2026-10-26T09:00:00.000Z",
    ]);
    expect(new Set(result.map((event) => event.id)).size).toBe(3);
  });

  it.each([
    {
      start: "20260328T090000",
      cutoff: "20260329T070000Z",
      day: "2026-03-29",
      expected: [],
    },
    {
      start: "20260328T090000",
      cutoff: "20260329T090000Z",
      day: "2026-03-29",
      expected: ["2026-03-29T07:00:00.000Z"],
    },
    {
      start: "20261024T023000",
      cutoff: "20261025T003000Z",
      day: "2026-10-25",
      expected: [],
    },
    {
      start: "20261024T023000",
      cutoff: "20261025T013000Z",
      day: "2026-10-25",
      expected: ["2026-10-25T00:30:00.000Z"],
    },
  ])(
    "compares EXDATE $cutoff to the original zoned recurrence instant",
    ({ start, cutoff, day, expected }) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:utc-exclusion",
            `DTSTART;TZID=Europe/Berlin:${start}`,
            "RRULE:FREQ=DAILY;COUNT=2",
            `EXDATE:${cutoff}`,
            "END:VEVENT",
          ].join("\r\n"),
        ),
        {
          sourceId: "source",
          from: `${day}T00:00:00Z`,
          to: `${day}T23:59:59Z`,
          timeZone: "UTC",
        },
      );
      expect(result.map((entry) => entry.startsAt)).toEqual(expected);
    },
  );

  it("uses the latest detached revision when different zone references identify the same occurrence", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:occurrence-revisions",
          "DTSTART;TZID=Europe/Berlin:20260328T090000",
          "RRULE:FREQ=DAILY;COUNT=2",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:occurrence-revisions",
          "RECURRENCE-ID;TZID=Europe/Berlin:20260329T090000",
          "DTSTART:20260329T140000Z",
          "SEQUENCE:1",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:occurrence-revisions",
          "RECURRENCE-ID;TZID=America/New_York:20260329T030000",
          "DTSTART;TZID=America/New_York:20260329T030000",
          "SEQUENCE:2",
          "STATUS:CANCELLED",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-29T00:00:00Z",
        to: "2026-03-30T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toEqual([]);
  });

  it("keeps a moved occurrence's original identity across query cutoffs", () => {
    const content = calendar(
      [
        "BEGIN:VEVENT",
        "UID:cross-zone-move",
        "DTSTART;TZID=Europe/Berlin:20260328T090000",
        "RRULE:FREQ=DAILY;COUNT=6",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:cross-zone-move",
        "RECURRENCE-ID;TZID=America/New_York:20260402T030000",
        "DTSTART:20260329T140000Z",
        "END:VEVENT",
      ].join("\r\n"),
    );
    const input = {
      sourceId: "source",
      from: "2026-03-29T00:00:00Z",
      timeZone: "UTC",
    };
    const narrow = expandCalendar(content, {
      ...input,
      to: "2026-03-30T00:00:00Z",
    });
    const wide = expandCalendar(content, {
      ...input,
      to: "2026-04-03T00:00:00Z",
    });
    expect(
      wide.some((entry) => entry.startsAt === "2026-04-02T07:00:00.000Z"),
    ).toBe(false);
    const moved = narrow.find(
      (entry) => entry.startsAt === "2026-03-29T14:00:00.000Z",
    );
    expect(moved).toMatchObject({
      id: "source:cross-zone-move:2026-04-02T07:00:00Z",
    });
    expect(wide.filter((entry) => entry.startsAt === moved?.startsAt)).toEqual([
      moved,
    ]);
  });

  it.each([
    {
      start: "20260130T090000Z",
      limit: "COUNT=4",
      expected: ["2026-03-30T09:00:00.000Z", "2026-04-30T09:00:00.000Z"],
    },
    {
      start: "20260130T090000Z",
      limit: "UNTIL=20260329T090000Z",
      expected: [],
    },
  ])(
    "selects a monthly position before applying $limit",
    ({ start, limit, expected }) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:month-position",
            `DTSTART:${start}`,
            `RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1;${limit}`,
            "END:VEVENT",
          ].join("\r\n"),
        ),
        {
          sourceId: "source",
          from: "2026-03-01T00:00:00Z",
          to: "2026-05-01T00:00:00Z",
          timeZone: "UTC",
        },
      );
      expect(result.map((entry) => entry.startsAt)).toEqual(expected);
    },
  );

  it.each([
    {
      start: "DTSTART:20260202T090000Z",
      rule: "FREQ=WEEKLY;BYDAY=MO,WE,FR;BYSETPOS=1,-1;COUNT=4",
      from: "2026-02-01T00:00:00Z",
      to: "2026-02-15T00:00:00Z",
      expected: [
        "2026-02-02T09:00:00.000Z",
        "2026-02-06T09:00:00.000Z",
        "2026-02-09T09:00:00.000Z",
        "2026-02-13T09:00:00.000Z",
      ],
    },
    {
      start: "DTSTART;TZID=Europe/Berlin:20260328T090000",
      rule: "FREQ=DAILY;BYHOUR=9,12,17;BYSETPOS=1,-1;COUNT=4",
      from: "2026-03-28T00:00:00Z",
      to: "2026-03-31T00:00:00Z",
      expected: [
        "2026-03-28T08:00:00.000Z",
        "2026-03-28T16:00:00.000Z",
        "2026-03-29T07:00:00.000Z",
        "2026-03-29T15:00:00.000Z",
      ],
    },
    {
      start: "DTSTART:20260103T090000Z",
      rule: "FREQ=YEARLY;BYMONTH=1,2;BYDAY=SA;BYSETPOS=1,-1;COUNT=2",
      from: "2026-01-01T00:00:00Z",
      to: "2026-03-01T00:00:00Z",
      expected: ["2026-01-03T09:00:00.000Z", "2026-02-28T09:00:00.000Z"],
    },
    {
      start: "DTSTART:20260101T090000Z",
      rule: "FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1;BYHOUR=9,17;COUNT=2",
      from: "2026-01-01T00:00:00Z",
      to: "2026-01-02T00:00:00Z",
      expected: ["2026-01-01T09:00:00.000Z", "2026-01-01T17:00:00.000Z"],
    },
  ])(
    "selects each period's recurrence candidates for $rule",
    ({ start, rule, from, to, expected }) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:period-positions",
            start,
            `RRULE:${rule}`,
            "END:VEVENT",
          ].join("\r\n"),
        ),
        { sourceId: "source", from, to, timeZone: "UTC" },
      );
      expect(result.map((entry) => entry.startsAt)).toEqual(expected);
    },
  );

  function densePositionRule(
    dates = "FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1,2",
    count = 1,
  ) {
    const hours = Array.from({ length: 24 }, (_, index) => index).join(",");
    const parts = Array.from({ length: 60 }, (_, index) => index).join(",");
    return (
      `RRULE:${dates};BYHOUR=${hours};` +
      `BYMINUTE=${parts};BYSECOND=${parts};BYSETPOS=-1;COUNT=${count}`
    );
  }

  it("counts unselected recurrence candidates against the existing expansion limit", () => {
    const content = calendar(
      [
        "BEGIN:VEVENT",
        "UID:dense-position",
        "DTSTART:20260102T235959Z",
        densePositionRule(),
        "END:VEVENT",
      ].join("\r\n"),
    );
    expect(() =>
      expandCalendar(content, {
        sourceId: "source",
        from: "2026-01-01T00:00:00Z",
        to: "2026-01-03T00:00:00Z",
        timeZone: "UTC",
      }),
    ).toThrow("Calendar recurrence exceeds the 100,000 step limit.");
  });

  it("reads explicit dates before a position rule starts", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:dense-future-position",
          "DTSTART:20260102T235959Z",
          "RDATE:20251202T090000Z",
          densePositionRule(),
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2025-12-01T00:00:00Z",
        to: "2025-12-03T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result.map((entry) => entry.startsAt)).toEqual([
      "2025-12-02T09:00:00.000Z",
    ]);
  });

  it("keeps a position inside the range when the next period is outside it", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:dense-position-window",
          "DTSTART:20260701T235959Z",
          densePositionRule("FREQ=MONTHLY;BYMONTHDAY=1", 2),
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-07-01T23:59:00Z",
        to: "2026-07-02T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result.map((entry) => entry.startsAt)).toEqual([
      "2026-07-01T23:59:59.000Z",
    ]);
  });

  it("ranks a complete period when some candidates are after the range", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:partial-position-window",
          "DTSTART:20260120T090000Z",
          "RRULE:FREQ=MONTHLY;BYMONTHDAY=1,2,20;BYSETPOS=-1",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-07-01T00:00:00Z",
        to: "2026-07-03T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toEqual([]);
  });

  it("preserves sparse timed rules without a position filter", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:sparse-seconds",
          "DTSTART:20260301T095959Z",
          "RRULE:FREQ=SECONDLY;BYHOUR=9;COUNT=2",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-01T00:00:00Z",
        to: "2026-03-03T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result.map((entry) => entry.startsAt)).toEqual([
      "2026-03-01T09:59:59.000Z",
      "2026-03-02T09:00:00.000Z",
    ]);
  });

  it("stops an ongoing daily series after the requested range", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:ongoing",
          "DTSTART:20261001T090000Z",
          "DTEND:20261001T100000Z",
          "RRULE:FREQ=DAILY",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-03T00:00:00Z",
        to: "2026-10-04T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      {
        id: "source:ongoing:2026-10-03T09:00:00Z",
        startsAt: "2026-10-03T09:00:00.000Z",
      },
    ]);
  });

  it("finds overlapping intervals and explicit changes on a long-running UTC series", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:long-utc-series",
          "DTSTART:19990101T123000Z",
          "DURATION:PT3H",
          "RRULE:FREQ=HOURLY;INTERVAL=2",
          "EXDATE:20261005T123000Z",
          "RDATE;VALUE=PERIOD:20261004T123000Z/20261005T133000Z",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:long-utc-series",
          "RECURRENCE-ID:19990101T123000Z",
          "DTSTART:20261005T131000Z",
          "DURATION:PT10M",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-05T13:00:00Z",
        to: "2026-10-05T15:00:00Z",
        timeZone: "America/Bogota",
      },
    );
    expect(
      result.map(({ id, startsAt, endsAt }) => [id, startsAt, endsAt]),
    ).toEqual([
      [
        "source:long-utc-series:2026-10-04T12:30:00Z",
        "2026-10-04T12:30:00.000Z",
        "2026-10-05T13:30:00.000Z",
      ],
      [
        "source:long-utc-series:2026-10-05T10:30:00Z",
        "2026-10-05T10:30:00.000Z",
        "2026-10-05T13:30:00.000Z",
      ],
      [
        "source:long-utc-series:1999-01-01T12:30:00Z",
        "2026-10-05T13:10:00.000Z",
        "2026-10-05T13:20:00.000Z",
      ],
      [
        "source:long-utc-series:2026-10-05T14:30:00Z",
        "2026-10-05T14:30:00.000Z",
        "2026-10-05T17:30:00.000Z",
      ],
    ]);
  });

  it.each([
    { limit: "COUNT", last: "15", hours: ["13", "14", "15"] },
    { limit: "COUNT", last: "10", hours: [] },
    { limit: "UNTIL", last: "15", hours: ["13", "14", "15"] },
  ])(
    "retains $limit ending at $last when seeking into a UTC series",
    ({ limit, last, hours }) => {
      const count =
        (Date.parse(`2026-10-05T${last}:00:00Z`) -
          Date.parse("1999-01-01T12:00:00Z")) /
          3_600_000 +
        1;
      const bound =
        limit === "COUNT" ? `COUNT=${count}` : `UNTIL=20261005T${last}0000Z`;
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:bounded-utc-series",
            "DTSTART:19990101T120000Z",
            `RRULE:FREQ=HOURLY;${bound}`,
            "RDATE:20261005T163000Z",
            "END:VEVENT",
          ].join("\r\n"),
        ),
        {
          sourceId: "source",
          from: "2026-10-05T13:00:00Z",
          to: "2026-10-05T17:00:00Z",
          timeZone: "UTC",
        },
      );
      expect(result.map(({ startsAt }) => startsAt)).toEqual([
        ...hours.map((hour) => `2026-10-05T${hour}:00:00.000Z`),
        "2026-10-05T16:30:00.000Z",
      ]);
    },
  );

  it("bounds a long-running UTC second-by-second series to the requested seconds", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:seconds",
          "DTSTART:19990101T120000Z",
          "RRULE:FREQ=SECONDLY",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-05T12:00:00Z",
        to: "2026-10-05T12:00:03Z",
        timeZone: "UTC",
      },
    );
    expect(result.map(({ startsAt }) => startsAt)).toEqual([
      "2026-10-05T12:00:00.000Z",
      "2026-10-05T12:00:01.000Z",
      "2026-10-05T12:00:02.000Z",
    ]);
  });

  it("checks date-only exclusions with the original UTC date of an added period", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:excluded-period",
          "DTSTART:20261004T230000Z",
          "RRULE:FREQ=HOURLY;COUNT=1",
          "EXDATE;VALUE=DATE:20261004",
          "RDATE;TZID=Europe/Berlin;VALUE=PERIOD:20261005T010000/20261005T160000",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-05T12:00:00Z",
        to: "2026-10-05T13:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toEqual([]);
  });

  it.each([
    {
      zone: "Europe/Berlin",
      start: "20260328T090000",
      until: "20260329T070000Z",
      extraDate: "20260330T090000",
      expected: [
        "2026-03-28T08:00:00.000Z",
        "2026-03-29T07:00:00.000Z",
        "2026-03-30T07:00:00.000Z",
      ],
    },
    {
      zone: "America/New_York",
      start: "20260307T090000",
      until: "20260308T125959Z",
      extraDate: "20260309T090000",
      expected: ["2026-03-07T14:00:00.000Z", "2026-03-09T13:00:00.000Z"],
    },
  ])(
    "compares a UTC recurrence limit in $zone and preserves explicitly added dates",
    ({ zone, start, until, extraDate, expected }) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:bounded-series",
            `DTSTART;TZID=${zone}:${start}`,
            `RRULE:FREQ=DAILY;UNTIL=${until}`,
            `RDATE;TZID=${zone}:${extraDate}`,
            "END:VEVENT",
          ].join("\r\n"),
        ),
        {
          sourceId: "source",
          from: "2026-03-07T00:00:00Z",
          to: "2026-03-31T00:00:00Z",
          timeZone: "UTC",
        },
      );
      expect(result.map((entry) => entry.startsAt)).toEqual(expected);
    },
  );

  it.each([
    {
      start: "20260329T013500",
      interval: 50,
      until: "20260329T011500Z",
      from: "2026-03-29T00:00:00Z",
      to: "2026-03-30T00:00:00Z",
      expected: ["2026-03-29T00:35:00.000Z", "2026-03-29T01:15:00.000Z"],
    },
    {
      start: "20261025T020000",
      interval: 30,
      until: "20261025T011500Z",
      from: "2026-10-25T00:00:00Z",
      to: "2026-10-26T00:00:00Z",
      expected: ["2026-10-25T00:00:00.000Z", "2026-10-25T00:30:00.000Z"],
    },
  ])(
    "keeps exactly the instances at or before UTC UNTIL around a clock change ($start)",
    ({ start, interval, until, from, to, expected }) => {
      const customZone = [
        "BEGIN:VTIMEZONE",
        "TZID:Custom/Berlin",
        "BEGIN:STANDARD",
        "DTSTART:20251026T030000",
        "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
        "TZOFFSETFROM:+0200",
        "TZOFFSETTO:+0100",
        "END:STANDARD",
        "BEGIN:DAYLIGHT",
        "DTSTART:20260329T020000",
        "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
        "TZOFFSETFROM:+0100",
        "TZOFFSETTO:+0200",
        "END:DAYLIGHT",
        "END:VTIMEZONE",
      ];
      for (const zone of ["Europe/Berlin", "Custom/Berlin"]) {
        const result = expandCalendar(
          calendar(
            [
              ...(zone === "Custom/Berlin" ? customZone : []),
              "BEGIN:VEVENT",
              "UID:bounded-clock-change",
              `DTSTART;TZID=${zone}:${start}`,
              `RRULE:FREQ=MINUTELY;INTERVAL=${interval};UNTIL=${until}`,
              "END:VEVENT",
            ].join("\r\n"),
          ),
          { sourceId: "source", from, to, timeZone: "UTC" },
        );
        expect(
          result.map((entry) => entry.startsAt),
          zone,
        ).toEqual(expected);
      }
    },
  );

  it("preserves the precedence of explicit exclusions over a UTC recurrence limit", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:explicit-precedence",
          "DTSTART;TZID=Europe/Berlin:20260329T013500",
          "RRULE:FREQ=MINUTELY;INTERVAL=50;UNTIL=20260329T011500Z",
          "RDATE;TZID=Europe/Berlin:20260329T022500,20260329T040500",
          "EXDATE;TZID=Europe/Berlin:20260329T031500,20260329T040500",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-29T00:00:00Z",
        to: "2026-03-30T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result.map((entry) => entry.startsAt)).toEqual([
      "2026-03-29T00:35:00.000Z",
      "2026-03-29T01:25:00.000Z",
    ]);
  });

  it("uses each explicitly added date's own timezone and preserves the inherited duration", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:explicit-zones",
          "DTSTART;TZID=Europe/Berlin:20260328T090000",
          "DTEND;TZID=Europe/Berlin:20260328T094500",
          "RRULE:FREQ=DAILY;COUNT=1",
          "RDATE:20260330T070000Z",
          "RDATE;TZID=Europe/Berlin:20260331T090000",
          "RDATE;TZID=America/New_York:20260331T090000",
          "RDATE:20260401T090000",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-28T00:00:00Z",
        to: "2026-04-02T00:00:00Z",
        timeZone: "America/Bogota",
      },
    );
    expect(result).toMatchObject([
      {
        startsAt: "2026-03-28T08:00:00.000Z",
        endsAt: "2026-03-28T08:45:00.000Z",
        timeZone: "Europe/Berlin",
      },
      {
        startsAt: "2026-03-30T07:00:00.000Z",
        endsAt: "2026-03-30T07:45:00.000Z",
        timeZone: "UTC",
      },
      {
        startsAt: "2026-03-31T07:00:00.000Z",
        endsAt: "2026-03-31T07:45:00.000Z",
        timeZone: "Europe/Berlin",
      },
      {
        startsAt: "2026-03-31T13:00:00.000Z",
        endsAt: "2026-03-31T13:45:00.000Z",
        timeZone: "America/New_York",
      },
      {
        startsAt: "2026-04-01T14:00:00.000Z",
        endsAt: "2026-04-01T14:45:00.000Z",
        timeZone: "America/Bogota",
      },
    ]);
  });

  it("includes DTSTART when a series has only explicit dates and applies exclusions", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:explicit-days",
          "DTSTART;VALUE=DATE:20260328",
          "DTEND;VALUE=DATE:20260330",
          "RDATE;VALUE=DATE:20260401,20260404",
          "EXDATE;VALUE=DATE:20260401",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-28T00:00:00Z",
        to: "2026-04-08T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      { startsAt: "2026-03-28", endsAt: "2026-03-30", allDay: true },
      { startsAt: "2026-04-04", endsAt: "2026-04-06", allDay: true },
    ]);
  });

  it("uses explicit period lengths and deduplicates equal recurrence instants", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:explicit-periods",
          "DTSTART;TZID=Europe/Berlin:20260328T090000",
          "DURATION:PT45M",
          "RRULE:FREQ=DAILY;COUNT=2",
          "RDATE;VALUE=PERIOD:20260329T070000Z/20260329T090000Z,20260330T080000Z/PT90M",
          "RDATE;TZID=America/New_York:20260328T040000",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-28T00:00:00Z",
        to: "2026-03-31T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      {
        id: "source:explicit-periods:2026-03-28T09:00:00",
        startsAt: "2026-03-28T08:00:00.000Z",
        endsAt: "2026-03-28T08:45:00.000Z",
      },
      {
        id: "source:explicit-periods:2026-03-29T09:00:00",
        startsAt: "2026-03-29T07:00:00.000Z",
        endsAt: "2026-03-29T09:00:00.000Z",
      },
      {
        startsAt: "2026-03-30T08:00:00.000Z",
        endsAt: "2026-03-30T09:30:00.000Z",
      },
    ]);
  });

  it("applies exclusions to equivalent recurrence instants across timezones", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:explicit-exclusions",
          "DTSTART;TZID=Europe/Berlin:20260328T090000",
          "RRULE:FREQ=DAILY;COUNT=3",
          "RDATE:20260329T070000Z,20260330T070000Z,20260331T070000Z,20260401T070000Z",
          "EXDATE;TZID=Europe/Berlin:20260329T090000",
          "EXDATE;VALUE=DATE:20260330,20260401",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-28T00:00:00Z",
        to: "2026-04-02T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result.map((entry) => entry.startsAt)).toEqual([
      "2026-03-28T08:00:00.000Z",
      "2026-03-31T07:00:00.000Z",
    ]);
  });

  it("replaces or cancels a matching explicit date without reviving the original", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:explicit-changes",
          "DTSTART;TZID=Europe/Berlin:20260328T090000",
          "DURATION:PT30M",
          "RRULE:FREQ=DAILY;COUNT=3",
          "RDATE;VALUE=PERIOD:20260329T070000Z/PT2H,20260330T070000Z/PT2H,20260331T070000Z/PT2H",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:explicit-changes",
          "RECURRENCE-ID;TZID=Europe/Berlin:20260329T090000",
          "DTSTART;TZID=Europe/Berlin:20260329T090000",
          "STATUS:CANCELLED",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:explicit-changes",
          "RECURRENCE-ID;TZID=Europe/Berlin:20260330T090000",
          "DTSTART:20260330T100000Z",
          "DURATION:PT15M",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:explicit-changes",
          "RECURRENCE-ID;TZID=Europe/Berlin:20260331T090000",
          "DTSTART;TZID=Europe/Berlin:20260331T090000",
          "STATUS:CANCELLED",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-28T00:00:00Z",
        to: "2026-04-01T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      {
        startsAt: "2026-03-28T08:00:00.000Z",
        endsAt: "2026-03-28T08:30:00.000Z",
      },
      {
        id: "source:explicit-changes:2026-03-30T09:00:00",
        startsAt: "2026-03-30T10:00:00.000Z",
        endsAt: "2026-03-30T10:15:00.000Z",
      },
    ]);
  });

  it("keeps distinct exceptions for added dates with the same local clock time", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:explicit-exception-zones",
          "DTSTART;TZID=Europe/Berlin:20260328T090000",
          "RDATE;TZID=Europe/Berlin:20260331T090000",
          "RDATE;TZID=America/New_York:20260331T090000",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:explicit-exception-zones",
          "RECURRENCE-ID;TZID=Europe/Berlin:20260331T090000",
          "DTSTART;TZID=Europe/Berlin:20260331T100000",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:explicit-exception-zones",
          "RECURRENCE-ID;TZID=America/New_York:20260331T090000",
          "DTSTART;TZID=America/New_York:20260331T090000",
          "STATUS:CANCELLED",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-28T00:00:00Z",
        to: "2026-04-01T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      { startsAt: "2026-03-28T08:00:00.000Z" },
      {
        id: "source:explicit-exception-zones:2026-03-31T09:00:00",
        startsAt: "2026-03-31T08:00:00.000Z",
      },
    ]);
  });

  it("keeps all-day dates exclusive and includes events overlapping the range", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:all-day\r\nDTSTART;VALUE=DATE:20261004\r\nDTEND;VALUE=DATE:20261007\r\nSUMMARY:Conference\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source-1",
        from: "2026-10-06T00:00:00.000Z",
        to: "2026-10-07T00:00:00.000Z",
        timeZone: "America/Los_Angeles",
      },
    );

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      startsAt: "2026-10-04",
      endsAt: "2026-10-07",
      allDay: true,
      title: "Conference",
      timeZone: "America/Los_Angeles",
    });
  });

  it.each(["0000", "0050", "0099"])(
    "preserves four-digit all-day dates and recurrence IDs in %s",
    (year) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:early-all-day",
            `DTSTART;VALUE=DATE:${year}0329`,
            `DTEND;VALUE=DATE:${year}0330`,
            `RRULE:FREQ=DAILY;UNTIL=${year}0331`,
            `EXDATE;VALUE=DATE:${year}0330`,
            "END:VEVENT",
            "BEGIN:VEVENT",
            "UID:early-all-day",
            `RECURRENCE-ID;VALUE=DATE:${year}0331`,
            `DTSTART;VALUE=DATE:${year}0402`,
            "END:VEVENT",
          ].join("\r\n"),
        ),
        {
          sourceId: "source",
          from: `${year}-03-29T00:00:00Z`,
          to: `${year}-04-04T00:00:00Z`,
          timeZone: "UTC",
        },
      );
      expect(result).toMatchObject([
        {
          id: `source:early-all-day:${year}-03-29`,
          startsAt: `${year}-03-29`,
          endsAt: `${year}-03-30`,
          allDay: true,
        },
        {
          id: `source:early-all-day:${year}-03-31`,
          startsAt: `${year}-04-02`,
          endsAt: `${year}-04-03`,
          allDay: true,
        },
      ]);
    },
  );

  it.each(["COUNT=2", "UNTIL=01000101"])(
    "expands a date-only rule across the year 0100 boundary with %s",
    (limit) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:century-boundary",
            "DTSTART;VALUE=DATE:00991231",
            `RRULE:FREQ=DAILY;${limit}`,
            "END:VEVENT",
          ].join("\r\n"),
        ),
        {
          sourceId: "source",
          from: "0099-12-31T00:00:00Z",
          to: "0100-01-03T00:00:00Z",
          timeZone: "UTC",
        },
      );
      expect(result).toMatchObject([
        { startsAt: "0099-12-31", endsAt: "0100-01-01", allDay: true },
        { startsAt: "0100-01-01", endsAt: "0100-01-02", allDay: true },
      ]);
    },
  );

  it.each([
    { year: "0100", dates: ["02-28", "03-01", "03-02"] },
    { year: "1600", dates: ["02-28", "02-29", "03-01"] },
    { year: "1700", dates: ["02-28", "03-01", "03-02"] },
  ])(
    "expands an all-day series across Gregorian February in $year",
    ({ year, dates }) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:gregorian-february",
            `DTSTART;VALUE=DATE:${year}0228`,
            "RRULE:FREQ=DAILY;COUNT=3",
            "END:VEVENT",
          ].join("\r\n"),
        ),
        {
          sourceId: "source",
          from: `${year}-02-28T00:00:00Z`,
          to: `${year}-03-04T00:00:00Z`,
          timeZone: "UTC",
        },
      );
      expect(result.map((entry) => entry.startsAt)).toEqual(
        dates.map((date) => `${year}-${date}`),
      );
    },
  );

  it("finds the Gregorian last day of each month in a historical series", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:gregorian-month-end",
          "DTSTART;VALUE=DATE:17000131",
          "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "1700-02-01T00:00:00Z",
        to: "1700-04-01T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      { startsAt: "1700-02-28", endsAt: "1700-03-01" },
      { startsAt: "1700-03-31", endsAt: "1700-04-01" },
    ]);
  });

  it("counts only Gregorian February 29 occurrences in a yearly rule", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:gregorian-leap-day",
          "DTSTART;VALUE=DATE:16960229",
          "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29;COUNT=2",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "1704-02-28T00:00:00Z",
        to: "1704-03-02T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      { startsAt: "1704-02-29", endsAt: "1704-03-01" },
    ]);
  });

  it("keeps its Gregorian weekday when a weekly series starts in year zero", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:gregorian-week",
          "DTSTART;VALUE=DATE:00000103",
          "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "0000-01-01T00:00:00Z",
        to: "0000-01-20T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result.map((entry) => entry.startsAt)).toEqual([
      "0000-01-03",
      "0000-01-10",
    ]);
  });

  it("can filter a moved all-day occurrence by its source zone without changing its dates", () => {
    const content = calendar(
      `BEGIN:VEVENT\r\nUID:moved-day\r\nDTSTART;VALUE=DATE:20261001\r\nDTEND;VALUE=DATE:20261002\r\nRRULE:FREQ=DAILY;COUNT=2\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:moved-day\r\nRECURRENCE-ID;VALUE=DATE:20261002\r\nDTSTART;VALUE=DATE:20261004\r\nDTEND;VALUE=DATE:20261005\r\nEND:VEVENT`,
    );
    const input = {
      sourceId: "source",
      from: "2026-10-03T16:00:00Z",
      to: "2026-10-03T17:00:00Z",
      timeZone: "Asia/Tokyo",
    };

    expect(expandCalendar(content, input)).toEqual([]);
    expect(
      expandCalendar(content, { ...input, allDayInSourceTimeZone: true }),
    ).toMatchObject([
      { startsAt: "2026-10-04", endsAt: "2026-10-05", allDay: true },
    ]);
  });

  it("moves detached exceptions into the requested range and preserves the recurrence identity", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:moved\r\nDTSTART:20261001T090000Z\r\nDTEND:20261001T100000Z\r\nRRULE:FREQ=DAILY;COUNT=10\r\nSUMMARY:Moved meeting\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:moved\r\nRECURRENCE-ID:20261002T090000Z\r\nDTSTART:20261020T120000Z\r\nDTEND:20261020T130000Z\r\nSUMMARY:Moved meeting\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source-1",
        from: "2026-10-20T00:00:00.000Z",
        to: "2026-10-21T00:00:00.000Z",
        timeZone: "UTC",
      },
    );

    expect(result).toHaveLength(1);
    expect(result[0].startsAt).toBe("2026-10-20T12:00:00.000Z");
    expect(result[0].id).toContain("2026-10-02T09:00:00Z");
  });

  it("keeps an exception moved into the range from beyond the iteration cutoff", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:advanced",
          "DTSTART:20261020T090000Z",
          "DTEND:20261020T100000Z",
          "RRULE:FREQ=DAILY;COUNT=4",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:advanced",
          "RECURRENCE-ID:20261022T090000Z",
          "DTSTART:20261005T120000Z",
          "DTEND:20261005T130000Z",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-05T00:00:00Z",
        to: "2026-10-06T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      {
        id: "source:advanced:2026-10-22T09:00:00Z",
        startsAt: "2026-10-05T12:00:00.000Z",
      },
    ]);
  });
  it("keeps a cancelled series out of the agenda, including its moved exceptions", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:series",
          "SEQUENCE:2",
          "STATUS:Cancelled",
          "DTSTART:20261001T090000Z",
          "RRULE:FREQ=DAILY;COUNT=2",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:series",
          "SEQUENCE:1",
          "STATUS:CONFIRMED",
          "DTSTART:20261001T090000Z",
          "RRULE:FREQ=DAILY;COUNT=2",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:series",
          "SEQUENCE:1",
          "RECURRENCE-ID:20261002T090000Z",
          "DTSTART:20261003T100000Z",
          "DTEND:20261003T110000Z",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:standalone-exception",
          "RECURRENCE-ID:20260926T090000Z",
          "DTSTART:20261003T120000Z",
          "DTEND:20261003T130000Z",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-03T00:00:00Z",
        to: "2026-10-04T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      {
        id: "source:standalone-exception:2026-09-26T09:00:00Z",
        startsAt: "2026-10-03T12:00:00.000Z",
      },
    ]);
  });
  it("applies a cancellation only to its own recurring series", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:alpha",
          "DTSTART:20261001T090000Z",
          "DTEND:20261001T100000Z",
          "RRULE:FREQ=DAILY;COUNT=2",
          "SUMMARY:Alpha",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:beta",
          "DTSTART:20261001T090000Z",
          "DTEND:20261001T100000Z",
          "RRULE:FREQ=DAILY;COUNT=2",
          "SUMMARY:Beta",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:beta",
          "RECURRENCE-ID:20261002T090000Z",
          "DTSTART:20261002T090000Z",
          "DTEND:20261002T100000Z",
          "STATUS:cancelled",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-02T00:00:00Z",
        to: "2026-10-03T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      { id: "source:alpha:2026-10-02T09:00:00Z", title: "Alpha" },
    ]);
  });
  it.each(["THISANDFUTURE", "ThisAndFuture"])(
    "rejects a range exception with RANGE=%s",
    (range) => {
      const content = calendar(
        [
          "BEGIN:VEVENT",
          "UID:range-change",
          "DTSTART:20261001T090000Z",
          "RRULE:FREQ=DAILY;COUNT=3",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:range-change",
          `RECURRENCE-ID;RANGE=${range}:20261002T090000Z`,
          "DTSTART:20261002T120000Z",
          "END:VEVENT",
        ].join("\r\n"),
      );
      expect(() => validateCalendar(content)).toThrow(
        "RANGE=THISANDFUTURE recurrence exceptions are not supported.",
      );
    },
  );
  it.each([
    {
      revision: "cancelled",
      sameSequence: false,
      start: "20261002T090000Z",
      end: "20261002T100000Z",
      status: "CANCELLED",
    },
    {
      revision: "moved out of range",
      sameSequence: false,
      start: "20261009T090000Z",
      end: "20261009T100000Z",
      status: "CONFIRMED",
    },
    {
      revision: "cancelled at the same sequence",
      sameSequence: true,
      start: "20261002T090000Z",
      end: "20261002T100000Z",
      status: "CANCELLED",
    },
  ])(
    "uses the newest detached revision when an occurrence is $revision",
    ({ start, end, status, sameSequence }) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:revised",
            "DTSTART:20261001T090000Z",
            "DTEND:20261001T100000Z",
            "RRULE:FREQ=DAILY;COUNT=2",
            "END:VEVENT",
            "BEGIN:VEVENT",
            "UID:revised",
            "RECURRENCE-ID:20261002T090000Z",
            ...(sameSequence
              ? ["SEQUENCE:100", "DTSTAMP:20261001T000001Z"]
              : ["SEQUENCE:2"]),
            `DTSTART:${start}`,
            `DTEND:${end}`,
            `STATUS:${status}`,
            "END:VEVENT",
            "BEGIN:VEVENT",
            "UID:revised",
            "RECURRENCE-ID:20261002T090000Z",
            ...(sameSequence
              ? ["SEQUENCE:100", "DTSTAMP:20261001T000000Z"]
              : ["SEQUENCE:1"]),
            "DTSTART:20261002T090000Z",
            "DTEND:20261002T100000Z",
            "END:VEVENT",
          ].join("\r\n"),
        ),
        {
          sourceId: "source",
          from: "2026-10-02T00:00:00Z",
          to: "2026-10-03T00:00:00Z",
          timeZone: "UTC",
        },
      );
      expect(result).toEqual([]);
    },
  );
  it("suppresses a cancelled detached recurrence instance", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:cancelled\r\nDTSTART:20261001T090000Z\r\nDTEND:20261001T100000Z\r\nRRULE:FREQ=DAILY;COUNT=5\r\nSUMMARY:Daily\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:cancelled\r\nRECURRENCE-ID:20261003T090000Z\r\nDTSTART:20261003T090000Z\r\nDTEND:20261003T100000Z\r\nSTATUS:CANCELLED\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source-1",
        from: "2026-10-03T00:00:00.000Z",
        to: "2026-10-04T00:00:00.000Z",
        timeZone: "UTC",
      },
    );
    expect(result).toEqual([]);
  });

  it("does not show an original occurrence moved outside the requested range", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:moved-out\r\nDTSTART:20261001T090000Z\r\nDTEND:20261001T100000Z\r\nRRULE:FREQ=DAILY;COUNT=5\r\nSUMMARY:Daily\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:moved-out\r\nRECURRENCE-ID:20261003T090000Z\r\nDTSTART:20261020T090000Z\r\nDTEND:20261020T100000Z\r\nSUMMARY:Moved away\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source-1",
        from: "2026-10-03T00:00:00.000Z",
        to: "2026-10-04T00:00:00.000Z",
        timeZone: "UTC",
      },
    );
    expect(result).toEqual([]);
  });

  it("filters a moved occurrence using its own time zone", () => {
    const content = calendar(
      `BEGIN:VEVENT\r\nUID:moved-zone\r\nDTSTART;TZID=Asia/Tokyo:20261003T090000\r\nDTEND;TZID=Asia/Tokyo:20261003T100000\r\nRRULE:FREQ=DAILY;COUNT=2\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:moved-zone\r\nRECURRENCE-ID;TZID=Asia/Tokyo:20261004T090000\r\nDTSTART:20261004T170000Z\r\nDTEND:20261004T180000Z\r\nEND:VEVENT`,
    );
    const input = { sourceId: "source", timeZone: "Asia/Tokyo" };

    expect(
      expandCalendar(content, {
        ...input,
        from: "2026-10-04T08:00:00Z",
        to: "2026-10-04T09:00:00Z",
      }),
    ).toEqual([]);
    expect(
      expandCalendar(content, {
        ...input,
        from: "2026-10-04T17:00:00Z",
        to: "2026-10-04T18:00:00Z",
      }),
    ).toMatchObject([
      {
        id: "source:moved-zone:2026-10-04T09:00:00",
        startsAt: "2026-10-04T17:00:00.000Z",
        endsAt: "2026-10-04T18:00:00.000Z",
      },
    ]);
  });

  it("includes a zero-duration event whose start is on the range boundary", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:instant\r\nDTSTART:20261003T000000Z\r\nSUMMARY:Reminder\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source-1",
        from: "2026-10-03T00:00:00.000Z",
        to: "2026-10-04T00:00:00.000Z",
        timeZone: "UTC",
      },
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      startsAt: "2026-10-03T00:00:00.000Z",
      endsAt: "2026-10-03T00:00:00.000Z",
    });
  });

  it("resolves IANA timezone values across daylight-saving changes", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:iana-zone\r\nDTSTART;TZID=America/New_York:20260308T090000\r\nDTEND;TZID=America/New_York:20260308T100000\r\nSUMMARY:Morning\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source-1",
        from: "2026-03-08T00:00:00.000Z",
        to: "2026-03-09T00:00:00.000Z",
        timeZone: "UTC",
      },
    );
    expect(result[0]).toMatchObject({
      startsAt: "2026-03-08T13:00:00.000Z",
      endsAt: "2026-03-08T14:00:00.000Z",
      timeZone: "America/New_York",
    });
  });

  it.each([
    {
      zone: "Europe/Berlin",
      start: "20261025T023000",
      end: "20261025T030000",
      from: "2026-10-25T00:00:00Z",
      to: "2026-10-26T00:00:00Z",
      firstStart: "2026-10-25T00:30:00.000Z",
      firstEnd: "2026-10-25T02:00:00.000Z",
    },
    {
      zone: "Australia/Lord_Howe",
      start: "20260405T014515",
      end: "20260405T015030",
      from: "2026-04-04T12:00:00Z",
      to: "2026-04-05T12:00:00Z",
      firstStart: "2026-04-04T14:45:15.000Z",
      firstEnd: "2026-04-04T14:50:30.000Z",
    },
  ])(
    "uses the first instance of a repeated wall time in $zone",
    ({ zone, start, end, from, to, firstStart, firstEnd }) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:overlap",
            `DTSTART;TZID=${zone}:${start}`,
            `DTEND;TZID=${zone}:${end}`,
            "END:VEVENT",
          ].join("\r\n"),
        ),
        { sourceId: "source", from, to, timeZone: "UTC" },
      );
      expect(result).toMatchObject([
        { startsAt: firstStart, endsAt: firstEnd, timeZone: zone },
      ]);
    },
  );

  it("uses the first instance of a repeated wall time in an embedded timezone", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VTIMEZONE",
          "TZID:Custom/Seasonal",
          "BEGIN:DAYLIGHT",
          "DTSTART:20260329T020000",
          "TZOFFSETFROM:+0100",
          "TZOFFSETTO:+0200",
          "END:DAYLIGHT",
          "BEGIN:STANDARD",
          "DTSTART:20261025T030000",
          "TZOFFSETFROM:+0200",
          "TZOFFSETTO:+0100",
          "END:STANDARD",
          "END:VTIMEZONE",
          "BEGIN:VEVENT",
          "UID:embedded-overlap",
          "DTSTART;TZID=Custom/Seasonal:20261025T023000",
          "DTEND;TZID=Custom/Seasonal:20261025T030000",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-10-25T00:00:00Z",
        to: "2026-10-26T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      {
        startsAt: "2026-10-25T00:30:00.000Z",
        endsAt: "2026-10-25T02:00:00.000Z",
        timeZone: "Custom/Seasonal",
      },
    ]);
  });

  it.each([
    {
      zone: "Europe/Berlin",
      start: "20260329T023000",
      end: "20260329T040000",
      from: "2026-03-29T00:00:00Z",
      to: "2026-03-30T00:00:00Z",
      utcStart: "2026-03-29T01:30:00.000Z",
      utcEnd: "2026-03-29T02:00:00.000Z",
    },
    {
      zone: "Australia/Lord_Howe",
      start: "20261004T021515",
      end: "20261004T030000",
      from: "2026-10-03T12:00:00Z",
      to: "2026-10-04T12:00:00Z",
      utcStart: "2026-10-03T15:45:15.000Z",
      utcEnd: "2026-10-03T16:00:00.000Z",
    },
  ])(
    "uses the offset before a skipped wall time in $zone",
    ({ zone, start, end, from, to, utcStart, utcEnd }) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VEVENT",
            "UID:clock-gap",
            `DTSTART;TZID=${zone}:${start}`,
            `DTEND;TZID=${zone}:${end}`,
            "END:VEVENT",
          ].join("\r\n"),
        ),
        { sourceId: "source", from, to, timeZone: "UTC" },
      );
      expect(result).toMatchObject([
        { startsAt: utcStart, endsAt: utcEnd, timeZone: zone },
      ]);
    },
  );

  it.each(["2026", "0050"])(
    "uses the offset before a skipped wall time in an embedded timezone in %s",
    (year) => {
      const result = expandCalendar(
        calendar(
          [
            "BEGIN:VTIMEZONE",
            "TZID:Custom/Seasonal",
            "BEGIN:DAYLIGHT",
            `DTSTART:${year}0329T020000`,
            "TZOFFSETFROM:+0100",
            "TZOFFSETTO:+0200",
            "END:DAYLIGHT",
            "BEGIN:STANDARD",
            `DTSTART:${year}1025T030000`,
            "TZOFFSETFROM:+0200",
            "TZOFFSETTO:+0100",
            "END:STANDARD",
            "END:VTIMEZONE",
            "BEGIN:VEVENT",
            "UID:embedded-gap",
            `DTSTART;TZID=Custom/Seasonal:${year}0329T023000`,
            `DTEND;TZID=Custom/Seasonal:${year}0329T040000`,
            "END:VEVENT",
            "BEGIN:VEVENT",
            "UID:utc",
            `DTSTART:${year}0329T040000Z`,
            "END:VEVENT",
          ].join("\r\n"),
        ),
        {
          sourceId: "source",
          from: `${year}-03-29T00:00:00Z`,
          to: `${year}-03-30T00:00:00Z`,
          timeZone: "UTC",
        },
      );
      expect(result).toMatchObject([
        {
          startsAt: `${year}-03-29T01:30:00.000Z`,
          endsAt: `${year}-03-29T02:00:00.000Z`,
          timeZone: "Custom/Seasonal",
        },
        {
          startsAt: `${year}-03-29T04:00:00.000Z`,
          endsAt: `${year}-03-29T04:00:00.000Z`,
          timeZone: "UTC",
        },
      ]);
    },
  );

  it("keeps a skipped recurrence and preserves its duration and occurrence count", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:recurring-gap",
          "DTSTART;TZID=Europe/Berlin:20260328T023000",
          "DURATION:PT1H",
          "RRULE:FREQ=DAILY;COUNT=3",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-28T00:00:00Z",
        to: "2026-04-01T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      {
        startsAt: "2026-03-28T01:30:00.000Z",
        endsAt: "2026-03-28T02:30:00.000Z",
      },
      {
        id: "source:recurring-gap:2026-03-29T02:30:00",
        startsAt: "2026-03-29T01:30:00.000Z",
        endsAt: "2026-03-29T02:30:00.000Z",
      },
      {
        startsAt: "2026-03-30T00:30:00.000Z",
        endsAt: "2026-03-30T01:30:00.000Z",
      },
    ]);
  });

  it("adds calendar days before elapsed hours across a clock change", () => {
    const result = expandCalendar(
      calendar(
        [
          "BEGIN:VEVENT",
          "UID:nominal-duration",
          "DTSTART;TZID=Europe/Berlin:20260328T013000",
          "DURATION:P1DT2H",
          "END:VEVENT",
        ].join("\r\n"),
      ),
      {
        sourceId: "source",
        from: "2026-03-28T00:00:00Z",
        to: "2026-03-30T00:00:00Z",
        timeZone: "UTC",
      },
    );
    expect(result).toMatchObject([
      {
        startsAt: "2026-03-28T00:30:00.000Z",
        endsAt: "2026-03-29T02:30:00.000Z",
      },
    ]);
  });

  it("resolves start and end times in their own zones", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:cross-zone\r\nDTSTART;TZID=America/Los_Angeles:20261004T090000\r\nDTEND;TZID=America/New_York:20261004T123000\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source",
        from: "2026-10-04T00:00:00Z",
        to: "2026-10-05T00:00:00Z",
        timeZone: "UTC",
      },
    );

    expect(result).toMatchObject([
      {
        startsAt: "2026-10-04T16:00:00.000Z",
        endsAt: "2026-10-04T16:30:00.000Z",
        timeZone: "America/Los_Angeles",
      },
    ]);
  });

  it("preserves a recurring event's explicit elapsed duration across a clock change", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:clock-change\r\nDTSTART;TZID=America/New_York:20260308T013000\r\nDTEND;TZID=America/New_York:20260308T033000\r\nRRULE:FREQ=WEEKLY;COUNT=2\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source",
        from: "2026-03-08T00:00:00Z",
        to: "2026-03-16T00:00:00Z",
        timeZone: "UTC",
      },
    );

    expect(result).toMatchObject([
      {
        startsAt: "2026-03-08T06:30:00.000Z",
        endsAt: "2026-03-08T07:30:00.000Z",
      },
      {
        startsAt: "2026-03-15T05:30:00.000Z",
        endsAt: "2026-03-15T06:30:00.000Z",
      },
    ]);
  });

  it("rejects an explicit end before the start after resolving both zones", () => {
    expect(() =>
      expandCalendar(
        calendar(
          `BEGIN:VEVENT\r\nUID:inverted-interval\r\nDTSTART;TZID=America/Los_Angeles:20261004T090000\r\nDTEND;TZID=America/New_York:20261004T113000\r\nEND:VEVENT`,
        ),
        {
          sourceId: "source",
          from: "2026-10-04T00:00:00Z",
          to: "2026-10-05T00:00:00Z",
          timeZone: "UTC",
        },
      ),
    ).toThrow("An event ends before it starts.");
  });

  it("uses an embedded VTIMEZONE definition for event instants", () => {
    const result = expandCalendar(
      `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTIMEZONE\r\nTZID:Custom/PlusTwo\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0200\r\nTZNAME:PLUS2\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\nUID:embedded\r\nDTSTART;TZID=Custom/PlusTwo:20261003T090000\r\nDTEND;TZID=Custom/PlusTwo:20261003T100000\r\nSUMMARY:Embedded zone\r\nEND:VEVENT\r\nEND:VCALENDAR`,
      {
        sourceId: "source-1",
        from: "2026-10-03T00:00:00.000Z",
        to: "2026-10-04T00:00:00.000Z",
        timeZone: "UTC",
      },
    );
    expect(result[0]).toMatchObject({
      startsAt: "2026-10-03T07:00:00.000Z",
      endsAt: "2026-10-03T08:00:00.000Z",
      timeZone: "Custom/PlusTwo",
    });
  });

  it("resolves floating wall times at a month end without crossing UTC boundaries", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:madrid\r\nDTSTART:20261031T003000\r\nDTEND:20261031T013000\r\nSUMMARY:Month end\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source-1",
        from: "2026-10-30T00:00:00.000Z",
        to: "2026-11-01T00:00:00.000Z",
        timeZone: "Europe/Madrid",
      },
    );
    expect(result[0]).toMatchObject({
      startsAt: "2026-10-30T23:30:00.000Z",
      endsAt: "2026-10-31T00:30:00.000Z",
    });
  });

  it("resolves floating local times in the source fallback timezone", () => {
    const result = expandCalendar(
      calendar(
        `BEGIN:VEVENT\r\nUID:floating\r\nDTSTART:20261003T090000\r\nDTEND:20261003T100000\r\nSUMMARY:Floating\r\nEND:VEVENT`,
      ),
      {
        sourceId: "source-1",
        from: "2026-10-03T00:00:00.000Z",
        to: "2026-10-04T00:00:00.000Z",
        timeZone: "America/New_York",
      },
    );
    expect(result[0]).toMatchObject({
      startsAt: "2026-10-03T13:00:00.000Z",
      timeZone: "America/New_York",
    });
  });

  it("rejects a range that exceeds the visible query limit", () => {
    expect(() =>
      expandCalendar(calendar(""), {
        sourceId: "source-1",
        from: "2026-01-01T00:00:00.000Z",
        to: "2026-03-05T00:00:00.000Z",
        timeZone: "UTC",
      }),
    ).toThrow(/62/);
  });
});
