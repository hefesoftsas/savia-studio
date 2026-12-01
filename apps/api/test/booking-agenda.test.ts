import { env } from "cloudflare:workers";
import { beforeAll, expect, it, vi } from "vitest";
import { BookingAgenda } from "../src/bookings/agenda";
import { PersonalCalendarService } from "../src/personal-calendars/service";
import type { PersonalIntegrationNangoClient } from "../src/personal-integrations/contracts";

beforeAll(async () => {
  const migrations = Object.entries(
    import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
      eager: true,
      import: "default",
      query: "?raw",
    }),
  ).sort(([a], [b]) => a.localeCompare(b));
  for (const [, sql] of migrations)
    for (const entry of sql.split("--> statement-breakpoint")) {
      const statement = entry
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (statement) await env.DB.exec(statement);
    }
});
const secret = "booking busy sources secret";
const from = "2026-10-04T00:00:00.000Z",
  to = "2026-10-05T00:00:00.000Z";
const content = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:private",
  "DTSTART:20261004T120000Z",
  "DTEND:20261004T130000Z",
  "SUMMARY:Private meeting",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");
let sequence = 888700;
async function owner() {
  const tenantId = ++sequence,
    principalId = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at) VALUES(?,?, 'Agenda tenant',1,'now','now')",
  )
    .bind(tenantId, `agenda-${tenantId}`)
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES(?, 'savia:better-auth', ?, ?, 'Professional',1,'now','now')",
  )
    .bind(principalId, principalId, `${principalId}@example.test`)
    .run();
  return { tenantId, principalId, from, to };
}
async function connect(
  principalId: string,
  provider: "google_calendar" | "outlook",
) {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO personal_integration_connections(id,principal_id,provider,nango_connection_id,nango_integration_id,status,scopes,created_at,updated_at) VALUES(?,?,?,?,?,'connected','[]','now','now')",
  )
    .bind(id, principalId, provider, id, provider)
    .run();
  return id;
}

it("combines authorized Google, Outlook and owned calendar imports without meeting metadata or free Outlook time", async () => {
  const input = await owner();
  const google = await connect(input.principalId, "google_calendar");
  await connect(input.principalId, "outlook");
  const calendars = new PersonalCalendarService(env.DB, { secret });
  const source = await calendars.create(input.principalId, {
    kind: "import",
    name: "Private source",
    content,
    timeZone: "UTC",
    color: "blue",
  });
  await calendars.update(input.principalId, source.id, { visible: false });
  const proxy = vi.fn(async ({ path }: { path: string }) =>
    path === "/calendar/v3/freeBusy"
      ? Response.json({
          calendars: {
            primary: {
              busy: [
                { start: "2026-10-04T10:00:00Z", end: "2026-10-04T11:00:00Z" },
              ],
            },
          },
        })
      : Response.json({
          value: [
            {
              isCancelled: false,
              showAs: "workingElsewhere",
              isAllDay: true,
              start: { dateTime: "2026-10-04T00:00:00", timeZone: "UTC" },
              end: { dateTime: "2026-10-05T00:00:00", timeZone: "UTC" },
            },
            {
              isCancelled: false,
              showAs: "busy",
              start: { dateTime: "2026-10-04T14:00:00", timeZone: "UTC" },
              end: { dateTime: "2026-10-04T15:00:00", timeZone: "UTC" },
            },
          ],
        }),
  );
  const agenda = new BookingAgenda(env.DB, {
    secret,
    nango: { proxy } as unknown as PersonalIntegrationNangoClient,
  });
  expect(await agenda.busy(input)).toEqual([]);
  expect(proxy).not.toHaveBeenCalled();
  await agenda.authorize(input.tenantId, input.principalId, true);
  expect(await agenda.status(input.tenantId, input.principalId)).toEqual({
    enabled: true,
    sourceCount: 3,
  });
  expect(await agenda.busy(input)).toEqual([
    { start: "2026-10-04T10:00:00.000Z", end: "2026-10-04T11:00:00.000Z" },
    { start: "2026-10-04T14:00:00.000Z", end: "2026-10-04T15:00:00.000Z" },
    { start: "2026-10-04T12:00:00.000Z", end: "2026-10-04T13:00:00.000Z" },
  ]);
  expect(JSON.stringify(await agenda.busy(input))).not.toMatch(
    /Private|title|name|sourceId/,
  );
  const other = await owner();
  expect(
    await agenda.busy({ ...input, principalId: other.principalId }),
  ).toEqual([]);
  await env.DB.prepare(
    "UPDATE personal_integration_connections SET status='reconnect_required' WHERE id=?",
  )
    .bind(google)
    .run();
  await expect(agenda.busy(input)).rejects.toThrow(/unavailable/i);
  await agenda.authorize(input.tenantId, input.principalId, false);
  expect(await agenda.busy(input)).toEqual([]);
});

it("blocks booking times until an imported all-day event ends in its source time zone", async () => {
  const input = await owner();
  const calendars = new PersonalCalendarService(env.DB, { secret });
  await calendars.create(input.principalId, {
    kind: "import",
    name: "All-day schedule",
    content: content
      .replace("DTSTART:20261004T120000Z", "DTSTART;VALUE=DATE:20261004")
      .replace("DTEND:20261004T130000Z", "DTEND;VALUE=DATE:20261005"),
    timeZone: "America/Los_Angeles",
    color: "blue",
  });
  const agenda = new BookingAgenda(env.DB, { calendars });
  await agenda.authorize(input.tenantId, input.principalId, true);

  await expect(
    agenda.busy({
      ...input,
      from: "2026-10-05T05:00:00.000Z",
      to: "2026-10-05T05:30:00.000Z",
      refresh: true,
    }),
  ).resolves.toEqual([
    { start: "2026-10-04T07:00:00.000Z", end: "2026-10-05T07:00:00.000Z" },
  ]);
  await expect(
    agenda.busy({
      ...input,
      from: "2026-10-05T07:00:00.000Z",
      to: "2026-10-05T07:30:00.000Z",
    }),
  ).resolves.toEqual([]);
});

it("uses the source timezone for an all-day booking interval in year zero", async () => {
  const input = await owner();
  const calendars = new PersonalCalendarService(env.DB, { secret });
  await calendars.create(input.principalId, {
    kind: "import",
    name: "Early all-day schedule",
    content: content
      .replace("DTSTART:20261004T120000Z", "DTSTART;VALUE=DATE:00000101")
      .replace("DTEND:20261004T130000Z", "DTEND;VALUE=DATE:00000102"),
    timeZone: "Etc/GMT-5",
    color: "blue",
  });
  const agenda = new BookingAgenda(env.DB, { calendars });
  await agenda.authorize(input.tenantId, input.principalId, true);

  await expect(
    agenda.busy({
      ...input,
      from: "0000-01-01T18:00:00.000Z",
      to: "0000-01-01T19:00:00.000Z",
    }),
  ).resolves.toEqual([
    { start: "-000001-12-31T19:00:00.000Z", end: "0000-01-01T19:00:00.000Z" },
  ]);
  await expect(
    agenda.busy({
      ...input,
      from: "0000-01-01T19:00:00.000Z",
      to: "0000-01-01T19:30:00.000Z",
    }),
  ).resolves.toEqual([]);
});

it.each([
  {
    change: "repeated",
    first: "20261011",
    original: "20261018",
    moved: "20261025",
    endTime: "030000",
    from: "2026-10-25T00:00:00.000Z",
    to: "2026-10-25T01:00:00.000Z",
    start: "2026-10-25T00:30:00.000Z",
    end: "2026-10-25T02:00:00.000Z",
  },
  {
    change: "skipped",
    first: "20260315",
    original: "20260322",
    moved: "20260329",
    endTime: "040000",
    from: "2026-03-29T01:00:00.000Z",
    to: "2026-03-29T02:00:00.000Z",
    start: "2026-03-29T01:30:00.000Z",
    end: "2026-03-29T02:00:00.000Z",
  },
])(
  "blocks booking time for a moved occurrence at a $change wall time",
  async ({ first, original, moved, endTime, from, to, start, end }) => {
    const input = await owner();
    const calendars = new PersonalCalendarService(env.DB, { secret });
    await calendars.create(input.principalId, {
      kind: "import",
      name: "Team calendar",
      content: [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "BEGIN:VEVENT",
        "UID:moved-occurrence",
        `DTSTART;TZID=Europe/Berlin:${first}T023000`,
        `DTEND;TZID=Europe/Berlin:${first}T030000`,
        "RRULE:FREQ=WEEKLY;COUNT=2",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:moved-occurrence",
        `RECURRENCE-ID;TZID=Europe/Berlin:${original}T023000`,
        `DTSTART;TZID=Europe/Berlin:${moved}T023000`,
        `DTEND;TZID=Europe/Berlin:${moved}T${endTime}`,
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n"),
      timeZone: "UTC",
      color: "blue",
    });
    const agenda = new BookingAgenda(env.DB, { calendars });
    await agenda.authorize(input.tenantId, input.principalId, true);

    await expect(agenda.busy({ ...input, from, to })).resolves.toEqual([
      { start, end },
    ]);
  },
);

it("blocks booking time through the inclusive UTC limit of a named-zone series", async () => {
  const input = await owner();
  const calendars = new PersonalCalendarService(env.DB, { secret });
  await calendars.create(input.principalId, {
    kind: "import",
    name: "Team calendar",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:bounded-series",
      "DTSTART;TZID=Europe/Berlin:20260328T090000",
      "DURATION:PT45M",
      "RRULE:FREQ=DAILY;UNTIL=20260329T070000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
    timeZone: "UTC",
    color: "blue",
  });
  const agenda = new BookingAgenda(env.DB, { calendars });
  await agenda.authorize(input.tenantId, input.principalId, true);

  await expect(
    agenda.busy({
      ...input,
      from: "2026-03-29T07:15:00.000Z",
      to: "2026-03-30T08:00:00.000Z",
    }),
  ).resolves.toEqual([
    { start: "2026-03-29T07:00:00.000Z", end: "2026-03-29T07:45:00.000Z" },
  ]);
});

it("releases booking time when a UTC exclusion matches a zoned recurrence", async () => {
  const input = await owner();
  const calendars = new PersonalCalendarService(env.DB, { secret });
  await calendars.create(input.principalId, {
    kind: "import",
    name: "Team calendar",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:excluded-zoned-occurrence",
      "DTSTART;TZID=Europe/Berlin:20260328T090000",
      "DURATION:PT45M",
      "RRULE:FREQ=DAILY;COUNT=3",
      "EXDATE:20260329T070000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
    timeZone: "UTC",
    color: "blue",
  });
  const agenda = new BookingAgenda(env.DB, { calendars });
  await agenda.authorize(input.tenantId, input.principalId, true);
  await expect(
    agenda.busy({
      ...input,
      from: "2026-03-29T00:00:00.000Z",
      to: "2026-03-31T00:00:00.000Z",
    }),
  ).resolves.toEqual([
    { start: "2026-03-30T07:00:00.000Z", end: "2026-03-30T07:45:00.000Z" },
  ]);
});

it("reads timed booking intervals across Gregorian February in a non-leap century", async () => {
  const input = await owner();
  const calendars = new PersonalCalendarService(env.DB, { secret });
  await calendars.create(input.principalId, {
    kind: "import",
    name: "Gregorian schedule",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:gregorian-schedule",
      "DTSTART;TZID=Etc/GMT-5:17000228T093000",
      "DURATION:PT30M",
      "RRULE:FREQ=DAILY;COUNT=3",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
    timeZone: "UTC",
    color: "blue",
  });
  const agenda = new BookingAgenda(env.DB, { calendars });
  await agenda.authorize(input.tenantId, input.principalId, true);
  await expect(
    agenda.busy({
      ...input,
      from: "1700-03-01T00:00:00.000Z",
      to: "1700-03-03T00:00:00.000Z",
    }),
  ).resolves.toEqual([
    { start: "1700-03-01T04:30:00.000Z", end: "1700-03-01T05:00:00.000Z" },
    { start: "1700-03-02T04:30:00.000Z", end: "1700-03-02T05:00:00.000Z" },
  ]);
});

it("blocks only dates selected by the monthly recurrence position", async () => {
  const input = await owner();
  const calendars = new PersonalCalendarService(env.DB, { secret });
  await calendars.create(input.principalId, {
    kind: "import",
    name: "Month-end schedule",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:month-end-schedule",
      "DTSTART:20260130T090000Z",
      "DURATION:PT30M",
      "RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1;COUNT=4",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
    timeZone: "UTC",
    color: "blue",
  });
  const agenda = new BookingAgenda(env.DB, { calendars });
  await agenda.authorize(input.tenantId, input.principalId, true);
  await expect(
    agenda.busy({
      ...input,
      from: "2026-03-28T00:00:00.000Z",
      to: "2026-04-01T00:00:00.000Z",
    }),
  ).resolves.toEqual([
    { start: "2026-03-30T09:00:00.000Z", end: "2026-03-30T09:30:00.000Z" },
  ]);
});

it("checks a recent booking range on an older imported UTC series", async () => {
  const input = await owner();
  const calendars = new PersonalCalendarService(env.DB, { secret });
  await calendars.create(input.principalId, {
    kind: "import",
    name: "Hourly appointments",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:hourly-appointments",
      "DTSTART:19990101T120000Z",
      "DURATION:PT30M",
      "RRULE:FREQ=HOURLY",
      "EXDATE:20261005T120000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
    timeZone: "UTC",
  });
  const agenda = new BookingAgenda(env.DB, { calendars });
  await agenda.authorize(input.tenantId, input.principalId, true);
  await expect(
    agenda.busy({
      ...input,
      from: "2026-10-05T11:45:00Z",
      to: "2026-10-05T13:15:00Z",
    }),
  ).resolves.toEqual([
    { start: "2026-10-05T13:00:00.000Z", end: "2026-10-05T13:30:00.000Z" },
  ]);
});

it("blocks the UTC interval of an explicitly added recurrence period", async () => {
  const input = await owner();
  const calendars = new PersonalCalendarService(env.DB, { secret });
  await calendars.create(input.principalId, {
    kind: "import",
    name: "Team calendar",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:explicit-period",
      "DTSTART;TZID=Europe/Berlin:20260328T090000",
      "DURATION:PT30M",
      "RDATE;VALUE=PERIOD:20260330T070000Z/20260330T083000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
    timeZone: "UTC",
    color: "blue",
  });
  const agenda = new BookingAgenda(env.DB, { calendars });
  await agenda.authorize(input.tenantId, input.principalId, true);

  await expect(
    agenda.busy({
      ...input,
      from: "2026-03-30T05:00:00.000Z",
      to: "2026-03-30T09:00:00.000Z",
    }),
  ).resolves.toEqual([
    { start: "2026-03-30T07:00:00.000Z", end: "2026-03-30T08:30:00.000Z" },
  ]);
});

it("releases booking time for a moved occurrence of a series with mixed-case cancellation", async () => {
  const input = await owner();
  const calendars = new PersonalCalendarService(env.DB, { secret });
  await calendars.create(input.principalId, {
    kind: "import",
    name: "Team calendar",
    content: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:cancelled-series",
      "STATUS:Cancelled",
      "SEQUENCE:2",
      "DTSTART:20261001T090000Z",
      "DTEND:20261001T100000Z",
      "RRULE:FREQ=DAILY;COUNT=2",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:cancelled-series",
      "RECURRENCE-ID:20261002T090000Z",
      "DTSTART:20261004T120000Z",
      "DTEND:20261004T130000Z",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:other-meeting",
      "DTSTART:20261004T140000Z",
      "DTEND:20261004T150000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
    timeZone: "UTC",
    color: "blue",
  });
  const agenda = new BookingAgenda(env.DB, { calendars });
  await agenda.authorize(input.tenantId, input.principalId, true);

  await expect(agenda.busy(input)).resolves.toEqual([
    { start: "2026-10-04T14:00:00.000Z", end: "2026-10-04T15:00:00.000Z" },
  ]);
});

it("refuses stale subscription availability when refreshing a booking confirmation fails", async () => {
  const input = await owner();
  let unavailable = false;
  let currentContent = content;
  const calendars = new PersonalCalendarService(env.DB, {
    secret,
    fetcher: async (request) => {
      const url = new URL(String(request));
      if (url.hostname === "cloudflare-dns.com")
        return Response.json({
          Status: 0,
          Answer: [
            {
              type: url.searchParams.get("type") === "AAAA" ? 28 : 1,
              data:
                url.searchParams.get("type") === "AAAA"
                  ? "2606:4700:4700::1111"
                  : "1.1.1.1",
            },
          ],
        });
      if (unavailable) throw new Error("Private upstream failure");
      return new Response(currentContent, {
        headers: { "content-type": "text/calendar" },
      });
    },
  });
  await calendars.create(input.principalId, {
    kind: "subscription",
    url: "https://calendar.example.org/private.ics",
    name: "Private source",
    timeZone: "UTC",
    color: "blue",
  });
  const agenda = new BookingAgenda(env.DB, { calendars });
  await agenda.authorize(input.tenantId, input.principalId, true);
  expect(await agenda.busy(input)).toHaveLength(1);
  currentContent = content
    .replace("T120000Z", "T140000Z")
    .replace("T130000Z", "T150000Z");
  expect((await agenda.busy(input))[0].start).toBe("2026-10-04T12:00:00.000Z");
  expect((await agenda.busy({ ...input, refresh: true }))[0].start).toBe(
    "2026-10-04T14:00:00.000Z",
  );
  currentContent = currentContent.replace("T150000Z", "T130000Z");
  await expect(agenda.busy({ ...input, refresh: true })).rejects.toThrow(
    /could not be verified/,
  );
  expect((await agenda.busy(input))[0].start).toBe("2026-10-04T14:00:00.000Z");

  unavailable = true;
  await expect(agenda.busy({ ...input, refresh: true })).rejects.toThrow(
    /could not be verified/,
  );
});
