import { afterEach, describe, expect, it, vi } from "vitest";
import {
  companionDownloadsResponse,
  createCompanionDownloadsHandler,
} from "./companion-downloads-catalog";

const githubReleasesUrl =
  "https://api.github.com/repos/hefesoftsas/savia-studio/releases?per_page=30";

const sample = [
  {
    tag_name: "companion-preview-12-1",
    draft: false,
    prerelease: true,
    published_at: "2026-10-03T12:00:00Z",
    assets: [
      {
        name: "savia-companion-android.apk",
        size: 123,
        state: "uploaded",
        browser_download_url:
          "https://github.com/hefesoftsas/savia-studio/releases/download/companion-preview-12-1/savia-companion-android.apk",
      },
    ],
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Companion download catalog", () => {
  it("reuses a validated catalog across query strings without forwarding them upstream", async () => {
    const fetchUpstream = vi.fn(async () => Response.json(sample));
    vi.stubGlobal("fetch", fetchUpstream);
    const handler = createCompanionDownloadsHandler();
    const first = await handler(
      new Request("https://savia-cache.test/companion-downloads.json?first=1"),
    );
    const second = await handler(
      new Request("https://other-host.test/companion-downloads.json?second=2"),
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(sample);
    expect(fetchUpstream).toHaveBeenCalledOnce();
    expect(fetchUpstream).toHaveBeenCalledWith(
      githubReleasesUrl,
      expect.objectContaining({
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "Savia-Companion-Downloads",
        },
      }),
    );
    expect(first.headers.get("Cache-Control")).toBe("no-store");
  });

  it("coalesces concurrent cache misses into one upstream request", async () => {
    let finishFetch!: (response: Response) => void;
    const fetchUpstream = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finishFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchUpstream);
    const request = () =>
      new Request("https://savia-concurrent.test/companion-downloads.json");

    const handler = createCompanionDownloadsHandler();
    const first = handler(request());
    const second = handler(request());
    await vi.waitFor(() => expect(fetchUpstream).toHaveBeenCalledOnce());
    finishFetch(Response.json(sample));

    const responses = await Promise.all([first, second]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(fetchUpstream).toHaveBeenCalledOnce();
  });

  it("returns a generic non-cacheable 503 for upstream errors and retries next time", async () => {
    const fetchUpstream = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("private upstream details", { status: 500 }),
      )
      .mockResolvedValueOnce(new Response("feed unavailable", { status: 503 }))
      .mockResolvedValueOnce(Response.json(sample));
    vi.stubGlobal("fetch", fetchUpstream);
    const request = new Request(
      "https://savia-retry.test/companion-downloads.json",
    );

    const handler = createCompanionDownloadsHandler();
    const failed = await handler(request);
    const recovered = await handler(request);

    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain("private upstream details");
    expect(failed.headers.get("Cache-Control")).toBe("no-store");
    expect(recovered.status).toBe(200);
    expect(fetchUpstream).toHaveBeenCalledTimes(3);
  });

  it.each([
    new TypeError("connection reset"),
    new DOMException("timeout", "AbortError"),
  ])(
    "tries public discovery after a 200 response with a failed body (%s)",
    async (error) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("["));
        },
        pull(controller) {
          controller.error(error);
        },
      });
      const upstream = vi
        .fn()
        .mockResolvedValueOnce(new Response(stream, { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(Response.json(sample));
      vi.stubGlobal("fetch", upstream);
      const request = new Request(
        "https://fallback.test/companion-downloads.json",
      );
      const handler = createCompanionDownloadsHandler();
      expect((await handler(request)).status).toBe(503);
      expect(upstream).toHaveBeenNthCalledWith(
        2,
        "https://github.com/hefesoftsas/savia-studio/releases.atom",
        expect.objectContaining({ credentials: "omit", redirect: "manual" }),
      );
      expect(await (await handler(request)).json()).toEqual(sample);
    },
  );

  it.each([
    "unrelated feed",
    "stable release",
    "missing file",
    "wrong repository",
    "wrong host",
    "invalid size",
    "wrong filename",
  ])(
    "refuses a fallback with %s and retries the API on the next request",
    async (problem) => {
      const tag = sample[0].tag_name;
      const root = "https://github.com/hefesoftsas/savia-studio/releases";
      const repo = "1470838962";
      let attempts = 0;
      const calls: string[] = [];
      vi.stubGlobal("fetch", async (url: string) => {
        calls.push(url);
        if (url === githubReleasesUrl) {
          if (attempts++) return Response.json(sample);
          return new Response(null, { status: 403 });
        }
        if (url === root + ".atom")
          return new Response(`<feed><entry>
            <id>tag:github.com,2008:Repository/${problem === "unrelated feed" ? "1" : repo}/${tag}</id>
            <updated>2026-10-03T12:00:00Z</updated>
            <link href="${root}/tag/${tag}"/></entry></feed>`);
        if (url === root + "/tag/" + tag)
          return new Response(
            problem === "stable release"
              ? "Latest"
              : '<span class="Label">Pre-release</span>',
          );
        if (url.startsWith(root + "/download/")) {
          const name = url.split("/").at(-1)!;
          const android = name.endsWith(".apk");
          if (android && problem === "missing file")
            return new Response(null, { status: 404 });
          const host =
            android && problem === "wrong host"
              ? "release-assets.githubusercontent.com.invalid"
              : "release-assets.githubusercontent.com";
          const owner = android && problem === "wrong repository" ? "1" : repo;
          return new Response(null, {
            status: 302,
            headers: {
              Location: `https://${host}/github-production-release-asset/${owner}/12345678-abcd-1234-abcd-123456789abc?file=${name}`,
            },
          });
        }
        const file = new URL(url).searchParams.get("file");
        const android = file?.endsWith(".apk");
        return new Response(null, {
          headers: {
            "content-length":
              android && problem === "invalid size" ? "0" : "123",
            "content-disposition": `attachment; filename=${android && problem === "wrong filename" ? "other.apk" : file}`,
          },
        });
      });
      const handler = createCompanionDownloadsHandler();
      const request = new Request(
        "https://fallback.test/companion-downloads.json",
      );
      const failed = await handler(request);
      expect(failed.status).toBe(503);
      expect(
        calls.some(
          (url) =>
            url.includes(".invalid/") || url.includes("release-asset/1/"),
        ),
      ).toBe(false);
      expect(await (await handler(request)).json()).toEqual(sample);
    },
  );

  it("rejects oversized or malformed release payloads without caching them", async () => {
    const fetchUpstream = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ releases: sample }))
      .mockResolvedValueOnce(Response.json(sample));
    vi.stubGlobal("fetch", fetchUpstream);
    const request = new Request(
      "https://savia-invalid.test/companion-downloads.json",
    );

    const handler = createCompanionDownloadsHandler();
    const invalid = await handler(request);
    const valid = await handler(request);

    expect(invalid.status).toBe(503);
    expect(valid.status).toBe(200);
    expect(fetchUpstream).toHaveBeenCalledTimes(2);
  });
});
