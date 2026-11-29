import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClient } from "@/api/api-client";
import { PagesClient } from "./client";
import { SharePanel } from "./share-panel";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function setup(fetcher: typeof fetch) {
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "session" },
    fetcher,
  });
  render(
    <SharePanel
      client={new PagesClient(api)}
      pageId="page-1"
      pageTitle="Project"
      pageKind="folder"
      onDone={vi.fn()}
    />,
  );
}

it("reports a member-load failure, retries it, and shows the real empty-team state", async () => {
  let memberAttempts = 0;
  setup(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/members") && ++memberAttempts === 1)
      return Response.json({ error: { code: "UNAVAILABLE" } }, { status: 503 });
    if (path.endsWith("/members")) return Response.json({ data: [] });
    if (path.endsWith("/shares"))
      return Response.json({
        data: { rootId: "page-1", version: 4, shares: [] },
      });
    return Response.json({ data: [] });
  });
  expect(
    await screen.findByText("Could not load team members."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Save" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByText("There are no active members in this team."),
  ).toBeInTheDocument();
  expect(memberAttempts).toBe(2);
});

it.each([
  ["Keep current role", []],
  ["Use my role", [{ principalId: "ari", role: "editor" }]],
])(
  "recovers a version conflict and allows the owner to %s",
  async (resolution, resolvedShares) => {
    const writes: Array<{ version: number; shares: unknown[] }> = [];
    let shareReads = 0;
    setup(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/members"))
        return Response.json({
          data: [
            {
              principalId: "ari",
              displayName: "Ari",
              email: "ari@example.test",
            },
            {
              principalId: "bea",
              displayName: "Bea",
              email: "bea@example.test",
            },
            {
              principalId: "cam",
              displayName: "Cam",
              email: "cam@example.test",
            },
          ],
        });
      if (!path.endsWith("/shares")) return Response.json({ data: [] });
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        if (body.version === 4)
          return Response.json(
            { error: { code: "VERSION_CONFLICT", message: "Shares changed" } },
            { status: 409 },
          );
        return Response.json({ data: { rootId: "page-1", ...body } });
      }
      return Response.json({
        data:
          ++shareReads === 1
            ? {
                rootId: "page-1",
                version: 4,
                shares: [{ principalId: "ari", role: "reader" }],
              }
            : {
                rootId: "page-1",
                version: 5,
                shares: [{ principalId: "cam", role: "editor" }],
              },
      });
    });

    const ari = await screen.findByRole("combobox", { name: "Share Ari" });
    const bea = screen.getByRole("combobox", { name: "Share Bea" });
    const cam = screen.getByRole("combobox", { name: "Share Cam" });
    fireEvent.change(ari, { target: { value: "editor" } });
    fireEvent.change(bea, { target: { value: "reader" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const reload = await screen.findByRole("button", {
      name: "Reload access settings",
    });
    expect(ari).toHaveValue("editor");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(reload);

    const resolve = await screen.findByRole("button", { name: resolution });
    expect(ari).toHaveValue("none");
    expect(bea).toHaveValue("reader");
    expect(cam).toHaveValue("editor");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(writes).toHaveLength(1);
    fireEvent.click(resolve);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual({
      version: 5,
      shares: [
        { principalId: "cam", role: "editor" },
        { principalId: "bea", role: "reader" },
        ...resolvedShares,
      ],
    });
  },
);

it("drops cached member roles when the page's sharing settings become unavailable", async () => {
  let reads = 0;
  setup(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/members"))
      return Response.json({
        data: [
          { principalId: "ari", displayName: "Ari", email: "ari@example.test" },
        ],
      });
    if (!path.endsWith("/shares")) return Response.json({ data: [] });
    if (init?.method === "PUT")
      return Response.json(
        { error: { code: "PAGE_NOT_FOUND" } },
        { status: 404 },
      );
    return Response.json({
      data: {
        rootId: "page-1",
        version: ++reads,
        shares: reads === 1 ? [{ principalId: "ari", role: "reader" }] : [],
      },
    });
  });

  fireEvent.change(await screen.findByRole("combobox", { name: "Share Ari" }), {
    target: { value: "editor" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await screen.findByRole("alert");
  expect(screen.queryByRole("combobox", { name: "Share Ari" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByRole("combobox", { name: "Share Ari" }),
  ).toHaveValue("none");
});

it("creates, copies, opens, and revokes a public link through the Pages API", async () => {
  const calls: Array<{ path: string; method: string; body?: string }> = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  setup(async (input, init) => {
    const url = new URL(String(input));
    calls.push({
      path: url.pathname,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    if (url.pathname.endsWith("/members")) return Response.json({ data: [] });
    if (url.pathname.endsWith("/shares"))
      return Response.json({
        data: { rootId: "page-1", version: 4, shares: [] },
      });
    if (url.pathname.endsWith("/public-links") && init?.method === "POST")
      return Response.json({
        data: {
          id: "link-1",
          path: "/public/pages/abcdefghijklmnopqrstuv",
          createdAt: "2026-10-01T00:00:00Z",
          expiresAt: null,
          revokedAt: null,
        },
      });
    if (
      url.pathname.endsWith("/public-links/link-1") &&
      init?.method === "DELETE"
    )
      return Response.json({ data: {} });
    return Response.json({ data: [] });
  });
  fireEvent.click(screen.getByRole("tab", { name: "Public link" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Create public link" }),
  );
  expect(await screen.findByText("Public link created.")).toBeInTheDocument();
  const publicUrl = new URL(
    "/public/pages/abcdefghijklmnopqrstuv",
    window.location.origin,
  ).href;
  expect(screen.getByText(publicUrl)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open link" })).toHaveAttribute(
    "href",
    publicUrl,
  );
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await waitFor(() =>
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(publicUrl),
  );
  fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
  expect(await screen.findByText("Link revoked.")).toBeInTheDocument();
  expect(calls).toContainEqual({
    path: "/v1/pages/page-1/public-links",
    method: "POST",
    body: "{}",
  });
  expect(
    calls.some(
      (call) =>
        call.path === "/v1/pages/page-1/public-links/link-1" &&
        call.method === "DELETE",
    ),
  ).toBe(true);
});

it.each([false, true])(
  "uses a %s persisted short link for copying and opening",
  async (persisted) => {
    const shortUrl = "/s/p/0123456789abcdef01234567";
    const requests: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    setup(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/members")) return Response.json({ data: [] });
      if (path.endsWith("/shares"))
        return Response.json({
          data: { rootId: "page-1", version: 1, shares: [] },
        });
      if (path.endsWith("/short-url")) {
        requests.push(init?.method ?? "GET");
        return Response.json({ data: { shortUrl } });
      }
      return Response.json({
        data: [
          {
            id: "link-1",
            path: "/public/pages/long-token",
            shortUrl: persisted ? shortUrl : null,
            createdAt: "2026-10-01T00:00:00Z",
            expiresAt: null,
            revokedAt: null,
          },
        ],
      });
    });
    fireEvent.click(screen.getByRole("tab", { name: "Public link" }));
    if (!persisted) {
      fireEvent.click(
        await screen.findByRole("button", { name: "Create short link" }),
      );
      await screen.findByText("Short link ready to copy.");
    } else await screen.findByRole("link", { name: "Open link" });
    const url = new URL(shortUrl, window.location.origin).href;
    expect(screen.getByRole("link", { name: "Open link" })).toHaveAttribute(
      "href",
      url,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(url),
    );
    expect(
      screen.queryByRole("button", { name: "Create short link" }),
    ).not.toBeInTheDocument();
    expect(requests).toEqual(persisted ? [] : ["POST"]);
  },
);

it("keeps the full public URL usable when shortening fails", async () => {
  setup(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/members")) return Response.json({ data: [] });
    if (path.endsWith("/shares"))
      return Response.json({
        data: { rootId: "page-1", version: 1, shares: [] },
      });
    if (path.endsWith("/short-url"))
      return Response.json({ error: { code: "UNAVAILABLE" } }, { status: 503 });
    return Response.json({
      data: [
        {
          id: "link-1",
          path: "/public/pages/long-token",
          createdAt: "2026-10-01T00:00:00Z",
          expiresAt: null,
          revokedAt: null,
        },
      ],
    });
  });
  fireEvent.click(screen.getByRole("tab", { name: "Public link" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Create short link" }),
  );
  await screen.findByText(
    "Could not shorten the link. You can use the full link.",
  );
  expect(screen.getByRole("link", { name: "Open link" })).toHaveAttribute(
    "href",
    new URL("/public/pages/long-token", window.location.origin).href,
  );
});

it.each([403, 404])(
  "clears cached URLs when a public link action returns %s",
  async (status) => {
    const link = {
      id: "link-1",
      path: "/public/pages/old-link",
      createdAt: "2026-10-01T00:00:00Z",
      expiresAt: null,
      revokedAt: null,
    };
    let reads = 0;
    setup(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/members")) return Response.json({ data: [] });
      if (path.endsWith("/shares"))
        return Response.json({
          data: { rootId: "page-1", version: 1, shares: [] },
        });
      if (init?.method === "DELETE")
        return Response.json({ error: { code: "UNAVAILABLE" } }, { status });
      return Response.json({ data: ++reads === 1 ? [link] : [] });
    });

    fireEvent.click(screen.getByRole("tab", { name: "Public link" }));
    const previousUrl = await screen.findByRole("link", { name: "Open link" });
    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));

    await screen.findByRole("alert");
    expect(previousUrl).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create public link" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Create public link" }),
      ).toBeEnabled(),
    );
    expect(reads).toBe(2);
    expect(screen.queryByRole("link", { name: "Open link" })).toBeNull();
  },
);

async function openExpiringPublicLink(expiresAt: string) {
  await act(async () => {
    setup(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/members")) return Response.json({ data: [] });
      if (path.endsWith("/shares"))
        return Response.json({
          data: { rootId: "page-1", version: 1, shares: [] },
        });
      return Response.json({
        data: [
          {
            id: "link-1",
            path: "/public/pages/expiring-token",
            createdAt: new Date().toISOString(),
            expiresAt,
            revokedAt: null,
          },
        ],
      });
    });
  });
  fireEvent.click(screen.getByRole("tab", { name: "Public link" }));
}

it("updates public-link status and actions when a link expires", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-29T12:00:00.000Z"));
  await openExpiringPublicLink("2026-11-29T12:01:00.000Z");

  expect(screen.getByText("Active")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open link" })).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_001);
  });

  expect(screen.getByText("Expired")).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Open link" }),
  ).not.toBeInTheDocument();
});

it("bounds far-future expiry timers and syncs the clock when the tab returns", async () => {
  vi.useFakeTimers();
  const now = new Date("2026-11-29T12:00:00.000Z");
  vi.setSystemTime(now);
  const timeoutSpy = vi.spyOn(globalThis, "setTimeout");
  await openExpiringPublicLink(
    new Date(now.getTime() + 2_147_483_647 + 5_000).toISOString(),
  );

  expect(screen.getByText("Active")).toBeInTheDocument();
  expect(
    timeoutSpy.mock.calls.some(([, delay]) => delay === 2_147_483_647),
  ).toBe(true);

  vi.setSystemTime(now.getTime() + 2_147_483_647 + 6_000);
  fireEvent(document, new Event("visibilitychange"));

  expect(screen.getByText("Expired")).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Open link" }),
  ).not.toBeInTheDocument();
});
