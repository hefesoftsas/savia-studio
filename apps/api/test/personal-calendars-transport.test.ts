import { describe, expect, it, vi } from "vitest";
import {
  fetchCalendar,
  normalizeCalendarUrl,
} from "../src/personal-calendars/transport";

function publicDnsAnd(
  fetchFeed: (
    request: RequestInfo | URL,
    init?: RequestInit,
  ) => Response | Promise<Response>,
) {
  return vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(request));
    if (url.hostname === "cloudflare-dns.com")
      return Response.json({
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
      });
    return fetchFeed(request, init);
  }) as unknown as typeof fetch;
}

describe("calendar subscription transport", () => {
  it("normalizes WebCal and rejects credentialed or private destinations", () => {
    expect(
      normalizeCalendarUrl("webcal://calendar.example.org/feed").protocol,
    ).toBe("https:");
    expect(() =>
      normalizeCalendarUrl("https://user:secret@calendar.example.org/feed"),
    ).toThrow();
    expect(() => normalizeCalendarUrl("https://127.0.0.1/feed")).toThrow();
  });

  it("revalidates redirects and drops conditional headers when the hostname changes", async () => {
    const calls: Array<{ url: URL; headers: Headers }> = [];
    const fetcher = publicDnsAnd((request, init) => {
      const url = new URL(String(request));
      calls.push({ url, headers: new Headers(init?.headers) });
      if (url.hostname === "cloudflare-dns.com")
        return Response.json({
          Status: 0,
          Answer: [{ type: 1, data: "93.184.216.34" }],
        });
      if (url.hostname === "feeds.example.org")
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.example.org/calendar" },
        });
      return new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR", {
        status: 200,
        headers: { etag: '"new"' },
      });
    });
    const result = await fetchCalendar({
      url: "https://feeds.example.org/calendar",
      validators: { etag: '"old"' },
      fetcher,
    });

    expect(result.status).toBe(200);
    expect(result.validators.etag).toBeUndefined();
    const feedCalls = calls.filter(
      (call) => call.url.hostname !== "cloudflare-dns.com",
    );
    expect(feedCalls[0].headers.get("if-none-match")).toBe('"old"');
    expect(feedCalls[1].headers.has("if-none-match")).toBe(false);
  });

  it("does not attach a prior validator to a replacement body", async () => {
    const fetcher = publicDnsAnd(
      () =>
        new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR", {
          headers: { etag: '"new"' },
        }),
    );
    const result = await fetchCalendar({
      url: "https://feeds.example.org/calendar",
      validators: {
        etag: '"old"',
        lastModified: "Sat, 03 Oct 2026 12:00:00 GMT",
      },
      fetcher,
    });
    expect(result).toEqual({
      status: 200,
      content: "BEGIN:VCALENDAR\r\nEND:VCALENDAR",
      validators: { etag: '"new"' },
    });
  });

  it.each([undefined, 'W/"same"'])(
    "keeps a 304 as a successful conditional response with ETag %s",
    async (etag) => {
      const lastModified = "Sat, 03 Oct 2026 12:00:00 GMT";
      const fetcher = publicDnsAnd((_request, init) => {
        const headers = new Headers(init?.headers);
        expect(headers.get("if-none-match")).toBe('"same"');
        expect(headers.get("if-modified-since")).toBe(lastModified);
        return new Response(null, {
          status: 304,
          headers: etag ? { etag } : undefined,
        });
      });
      await expect(
        fetchCalendar({
          url: "https://feeds.example.org/calendar",
          validators: { etag: '"same"', lastModified },
          fetcher,
        }),
      ).resolves.toEqual({
        status: 304,
        validators: { etag: etag ?? '"same"', lastModified },
      });
    },
  );

  it.each([false, true])(
    "rejects an unconditional 304 with redirect=%s",
    async (redirect) => {
      const fetcher = publicDnsAnd((request) => {
        if (
          redirect &&
          new URL(String(request)).hostname === "feeds.example.org"
        )
          return new Response(null, {
            status: 302,
            headers: { location: "https://cdn.example.org/calendar" },
          });
        return new Response(null, { status: 304 });
      });
      await expect(
        fetchCalendar({
          url: "https://feeds.example.org/calendar",
          validators: redirect ? { etag: '"original"' } : undefined,
          fetcher,
        }),
      ).rejects.toThrow("The calendar feed returned an unexpected HTTP 304.");
    },
  );

  it("rejects a 304 for a different entity tag", async () => {
    const fetcher = publicDnsAnd(
      () => new Response(null, { status: 304, headers: { etag: '"other"' } }),
    );
    await expect(
      fetchCalendar({
        url: "https://feeds.example.org/calendar",
        validators: { etag: '"original"' },
        fetcher,
      }),
    ).rejects.toThrow("The calendar feed returned an unexpected HTTP 304.");
  });
});
