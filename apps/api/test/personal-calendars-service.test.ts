import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PersonalCalendarService } from "../src/personal-calendars/service";

const migrationSqls = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, sql]) => sql);
async function applyMigrations() {
  for (const migration of migrationSqls)
    for (const statement of migration
      .split("--> statement-breakpoint")
      .map((x) =>
        x
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean))
      await env.DB.exec(statement);
}
async function seed() {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO identity_principal (id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES ('calendar-service','savia:test','calendar-service','calendar-service@savia.test','Calendar service',1,'2026-10-03','2026-10-03')",
  ).run();
}
const feed = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:meeting\r\nDTSTART:20261003T120000Z\r\nDTEND:20261003T130000Z\r\nSUMMARY:Cached event\r\nEND:VEVENT\r\nEND:VCALENDAR`;
function dnsReply(url: URL) {
  return url.hostname === "cloudflare-dns.com"
    ? Response.json({
        Status: 0,
        Answer: [
          {
            type: url.searchParams.get("type") === "A" ? 1 : 28,
            data:
              url.searchParams.get("type") === "A"
                ? "93.184.216.34"
                : "2606:2800:220:1:248:1893:25c8:1946",
          },
        ],
      })
    : null;
}

beforeAll(applyMigrations);
beforeEach(async () => {
  await env.DB.exec(
    "DELETE FROM personal_calendar_sources; DELETE FROM identity_principal WHERE id='calendar-service';",
  );
  await seed();
});

describe("personal calendar source refresh", () => {
  it("synchronizes a valid feed without expanding recurrences for the current time", async () => {
    let upstream = feed;
    const service = new PersonalCalendarService(env.DB, {
      secret: "calendar service secret",
      fetcher: async (request) =>
        dnsReply(new URL(String(request))) ?? new Response(upstream),
    });
    const source = await service.create("calendar-service", {
      kind: "subscription",
      name: "Feed",
      url: "https://feeds.example.org/cal",
      timeZone: "UTC",
    });
    upstream = feed
      .replaceAll("20261003", "19990101")
      .replace(
        "SUMMARY:Cached event",
        "RRULE:FREQ=HOURLY\r\nSUMMARY:Hourly event",
      );

    const [synchronized] = await Promise.allSettled([
      service.refresh("calendar-service", source.id),
    ]);
    const range = {
      from: "1999-01-01T12:00:00.000Z",
      to: "1999-01-01T14:00:00.000Z",
      timeZone: "UTC",
    };
    const saved = await service.events("calendar-service", source.id, range);
    expect(saved).toMatchObject({
      stale: false,
      data: [
        { title: "Hourly event", startsAt: "1999-01-01T12:00:00.000Z" },
        { title: "Hourly event", startsAt: "1999-01-01T13:00:00.000Z" },
      ],
    });
    expect(synchronized).toMatchObject({
      status: "fulfilled",
      value: { id: source.id, lastSyncedAt: saved.lastSyncedAt },
    });
  });

  it("retains the last valid feed when refresh fails", async () => {
    let feedRequests = 0;
    const fetcher: typeof fetch = async (request) => {
      const url = new URL(String(request));
      const dns = dnsReply(url);
      if (dns) return dns;
      feedRequests++;
      return new Response(feed, { status: 200, headers: { etag: '"one"' } });
    };
    const service = new PersonalCalendarService(env.DB, {
      secret: "calendar service secret",
      fetcher,
    });
    const source = await service.create("calendar-service", {
      kind: "subscription",
      name: "Feed",
      url: "https://feeds.example.org/cal",
      timeZone: "UTC",
    });
    await env.DB.prepare(
      "UPDATE personal_calendar_sources SET last_synced_at='2020-01-01T00:00:00.000Z' WHERE id=?",
    )
      .bind(source.id)
      .run();

    const failed = new PersonalCalendarService(env.DB, {
      secret: "calendar service secret",
      fetcher: async (request) => {
        const url = new URL(String(request));
        const dns = dnsReply(url);
        if (dns) return dns;
        throw new Error("offline");
      },
    });
    const result = await failed.events("calendar-service", source.id, {
      from: "2026-10-03T00:00:00.000Z",
      to: "2026-10-04T00:00:00.000Z",
      timeZone: "UTC",
    });
    expect(feedRequests).toBe(1);
    expect(result).toMatchObject({
      stale: true,
      data: [{ title: "Cached event" }],
    });
    expect(result.error).toMatch(/could not be reached/i);
    await expect(failed.refresh("calendar-service", source.id)).rejects.toThrow(
      /could not be reached/i,
    );
  });

  it.each([
    {
      scenario: "an invalid event from a range refresh",
      synchronize: false,
      invalid: feed.replace("T130000Z", "T110000Z"),
      error: "An event ends before it starts.",
    },
    {
      scenario: "a future event with a reversed interval",
      synchronize: true,
      invalid: feed
        .replace("20261003T120000Z", "20991003T120000")
        .replace("20261003T130000Z", "20991003T160000Z"),
      error: "An event ends before it starts.",
    },
    {
      scenario: "a future explicit recurrence date with a reversed interval",
      synchronize: true,
      invalid: feed.replace(
        "SUMMARY:",
        "RDATE;VALUE=PERIOD:20991003T120000Z/20991003T110000Z\r\nSUMMARY:",
      ),
      error: "A recurrence period must end after it starts.",
    },
    {
      scenario: "a future event with a negative duration",
      synchronize: true,
      invalid: feed
        .replace("DTEND:20261003T130000Z", "DURATION:-PT1H")
        .replace("20261003T120000Z", "20991003T120000Z"),
      error: "An event ends before it starts.",
    },
  ])(
    "keeps the cached body and validators for $scenario",
    async ({ synchronize, invalid, error }) => {
      let upstream = feed;
      let etag = '"original"';
      const requestedValidators: (string | null)[] = [];
      const service = new PersonalCalendarService(env.DB, {
        secret: "calendar service secret",
        fetcher: async (request, init) => {
          const dns = dnsReply(new URL(String(request)));
          if (dns) return dns;
          requestedValidators.push(
            new Headers(init?.headers).get("if-none-match"),
          );
          return new Response(upstream, { headers: { etag } });
        },
      });
      const source = await service.create("calendar-service", {
        kind: "subscription",
        name: "Feed",
        url: "https://feeds.example.org/cal",
        timeZone: "America/Bogota",
      });
      const snapshot = env.DB.prepare(
        "SELECT encrypted_payload, encrypted_validators, last_synced_at, revision FROM personal_calendar_sources WHERE id=?",
      ).bind(source.id);
      const before = await snapshot.first();
      const range = {
        from: "2026-10-03T00:00:00.000Z",
        to: "2026-10-04T00:00:00.000Z",
        timeZone: "UTC",
      };

      etag = '"invalid"';
      upstream = invalid;
      if (synchronize) {
        await expect(
          service.refresh("calendar-service", source.id),
        ).rejects.toThrow(error);
      } else {
        await expect(
          service.events("calendar-service", source.id, {
            ...range,
            refresh: true,
          }),
        ).resolves.toMatchObject({
          stale: true,
          error,
          data: [{ title: "Cached event" }],
        });
      }

      expect(await snapshot.first()).toEqual(before);
      await expect(
        service.events("calendar-service", source.id, range),
      ).resolves.toMatchObject({
        stale: false,
        data: [{ title: "Cached event" }],
      });

      upstream = feed.replace("Cached event", "Recovered event");
      etag = '"recovered"';
      await expect(
        service.events("calendar-service", source.id, {
          ...range,
          refresh: true,
        }),
      ).resolves.toMatchObject({
        stale: false,
        data: [{ title: "Recovered event" }],
      });
      expect(requestedValidators).toEqual([null, '"original"', '"original"']);
    },
  );

  const updatedFeed = feed.replace("Cached event", "Updated event");

  it("does not send a previous entity tag after installing an untagged body", async () => {
    const sentTags: (string | null)[] = [];
    const service = new PersonalCalendarService(env.DB, {
      secret: "calendar service secret",
      fetcher: async (request, init) => {
        const dns = dnsReply(new URL(String(request)));
        if (dns) return dns;
        const tag = new Headers(init?.headers).get("if-none-match");
        sentTags.push(tag);
        if (sentTags.length === 2) return new Response(updatedFeed);
        if (tag === '"original"')
          return new Response(null, {
            status: 304,
            headers: { etag: '"original"' },
          });
        return new Response(feed, { headers: { etag: '"original"' } });
      },
    });
    const source = await service.create("calendar-service", {
      kind: "subscription",
      name: "Feed",
      url: "https://feeds.example.org/cal",
      timeZone: "UTC",
    });
    const range = {
      from: "2026-10-03T00:00:00.000Z",
      to: "2026-10-04T00:00:00.000Z",
      timeZone: "UTC",
      refresh: true,
    };
    await expect(
      service.events("calendar-service", source.id, range),
    ).resolves.toMatchObject({
      stale: false,
      data: [{ title: "Updated event" }],
    });
    await expect(
      service.events("calendar-service", source.id, range),
    ).resolves.toMatchObject({
      stale: false,
      data: [{ title: "Cached event" }],
    });
    expect(sentTags).toEqual([null, '"original"', null]);
  });

  it.each([
    {
      scenario: "both requests receive the same new body",
      winnerStatus: 200,
      pendingStatus: 200,
      stale: false,
    },
    {
      scenario: "both requests receive a not-modified response",
      winnerStatus: 304,
      pendingStatus: 304,
      stale: false,
    },
    {
      scenario: "a not-modified response refers to a prior body",
      winnerStatus: 200,
      pendingStatus: 304,
      stale: true,
    },
    {
      scenario: "the timezone changes before the other request commits",
      winnerStatus: 200,
      pendingStatus: 200,
      timeZone: "America/Bogota",
      stale: true,
    },
  ])(
    "checks the committed copy when $scenario",
    async ({ winnerStatus, pendingStatus, timeZone, stale }) => {
      let feedRequests = 0;
      let reached!: () => void;
      let release!: () => void;
      const atRequest = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reply = (status: number, etag: string) =>
        new Response(status === 304 ? null : updatedFeed, {
          status,
          headers: status === 304 ? { etag: '"original"' } : { etag },
        });
      const service = new PersonalCalendarService(env.DB, {
        secret: "calendar service secret",
        fetcher: async (request) => {
          const dns = dnsReply(new URL(String(request)));
          if (dns) return dns;
          feedRequests++;
          if (feedRequests === 1)
            return new Response(feed, { headers: { etag: '"original"' } });
          if (feedRequests === 2) {
            reached();
            await blocked;
            return reply(pendingStatus, '"pending"');
          }
          return reply(winnerStatus, '"winner"');
        },
      });
      const source = await service.create("calendar-service", {
        kind: "subscription",
        name: "Feed",
        url: "https://feeds.example.org/cal",
        timeZone: "UTC",
      });
      const range = {
        from: "2026-10-03T00:00:00.000Z",
        to: "2026-10-04T00:00:00.000Z",
        timeZone: "UTC",
        refresh: true,
      };
      const snapshot = env.DB.prepare(
        "SELECT encrypted_payload, encrypted_validators, last_synced_at, revision FROM personal_calendar_sources WHERE id=?",
      ).bind(source.id);
      const pending = service.events("calendar-service", source.id, range);
      await atRequest;
      let verified;
      let savedRow;
      try {
        if (timeZone)
          await service.update("calendar-service", source.id, { timeZone });
        verified = await service.events("calendar-service", source.id, range);
        savedRow = await snapshot.first();
      } finally {
        release();
      }
      expect(verified).toMatchObject({
        stale: false,
        error: null,
        data: [
          { title: winnerStatus === 304 ? "Cached event" : "Updated event" },
        ],
      });
      await expect(pending).resolves.toEqual({
        ...verified,
        stale,
        error: stale
          ? "The calendar source changed during synchronization."
          : null,
      });
      expect(await snapshot.first()).toEqual(savedRow);
      expect(feedRequests).toBe(3);
    },
  );

  it("does not report not-found when a concurrent edit only changes source metadata", async () => {
    const initial = new PersonalCalendarService(env.DB, {
      secret: "calendar service secret",
      fetcher: async (request) => {
        const url = new URL(String(request));
        const dns = dnsReply(url);
        if (dns) return dns;
        return new Response(feed, { status: 200 });
      },
    });
    const source = await initial.create("calendar-service", {
      kind: "subscription",
      name: "Feed",
      url: "https://feeds.example.org/cal",
      timeZone: "UTC",
    });
    await env.DB.prepare(
      "UPDATE personal_calendar_sources SET last_synced_at='2020-01-01T00:00:00.000Z' WHERE id=?",
    )
      .bind(source.id)
      .run();
    let reached!: () => void;
    let release!: () => void;
    const atRequest = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = new PersonalCalendarService(env.DB, {
      secret: "calendar service secret",
      fetcher: async (request) => {
        const url = new URL(String(request));
        const dns = dnsReply(url);
        if (dns) return dns;
        reached();
        await blocked;
        return new Response(feed, { status: 200 });
      },
    });
    const eventsPromise = pending.events("calendar-service", source.id, {
      from: "2026-10-03T00:00:00.000Z",
      to: "2026-10-04T00:00:00.000Z",
      timeZone: "UTC",
      refresh: true,
    });
    await atRequest;
    await initial.update("calendar-service", source.id, {
      name: "Renamed feed",
    });
    release();
    await expect(eventsPromise).resolves.toMatchObject({
      stale: true,
      data: [{ title: "Cached event" }],
    });
    const row = await env.DB.prepare(
      "SELECT name,encrypted_payload FROM personal_calendar_sources WHERE id=?",
    )
      .bind(source.id)
      .first<{ name: string; encrypted_payload: string }>();
    expect(row?.name).toBe("Renamed feed");
    expect(row?.encrypted_payload).not.toContain("Cached event");
  });

  it("does not recreate a source deleted while a refresh is pending", async () => {
    const service = new PersonalCalendarService(env.DB, {
      secret: "calendar service secret",
      fetcher: async (request) => {
        const url = new URL(String(request));
        const dns = dnsReply(url);
        if (dns) return dns;
        return new Response(feed, { status: 200 });
      },
    });
    const source = await service.create("calendar-service", {
      kind: "subscription",
      name: "Feed",
      url: "https://feeds.example.org/cal",
      timeZone: "UTC",
    });
    await env.DB.prepare(
      "UPDATE personal_calendar_sources SET last_synced_at='2020-01-01T00:00:00.000Z' WHERE id=?",
    )
      .bind(source.id)
      .run();
    let reached!: () => void;
    let release!: () => void;
    const atRequest = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = new PersonalCalendarService(env.DB, {
      secret: "calendar service secret",
      fetcher: async (request) => {
        const url = new URL(String(request));
        const dns = dnsReply(url);
        if (dns) return dns;
        reached();
        await blocked;
        return new Response(feed, { status: 200 });
      },
    });
    const eventsPromise = pending.events("calendar-service", source.id, {
      from: "2026-10-03T00:00:00.000Z",
      to: "2026-10-04T00:00:00.000Z",
      timeZone: "UTC",
      refresh: true,
    });
    await atRequest;
    await service.delete("calendar-service", source.id);
    release();
    await expect(eventsPromise).rejects.toThrow(/not found/i);
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM personal_calendar_sources WHERE id=?",
    )
      .bind(source.id)
      .first<{ count: number }>();
    expect(row?.count).toBe(0);
  });
});
