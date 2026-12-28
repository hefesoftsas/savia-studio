import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CollectionFollow } from "./collection-follow";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("defers follow controls on a disconnected start until Savia is reachable", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
  );
  const follows = vi.fn().mockResolvedValue([]);
  const client = new QueryClient();
  try {
    const view = render(
      <QueryClientProvider client={client}>
        <CollectionFollow
          collection="projects"
          client={{ follows, follow: vi.fn(), unfollow: vi.fn() }}
        />
      </QueryClientProvider>,
    );
    expect(view.container).toBeEmptyDOMElement();
    expect(follows).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    fireEvent(window, new Event("online"));
    expect(
      await screen.findByRole("button", {
        name: "savia.notificationInbox.follow",
      }),
    ).toBeEnabled();
    expect(follows).toHaveBeenCalledOnce();
  } finally {
    online.mockRestore();
    client.clear();
  }
});

it("loads and updates follows for the selected Studio tenant", async () => {
  const stored = new Map([
    ["11", new Set(["requests"])],
    ["12", new Set<string>()],
  ]);
  const calls: Array<{ method: string; path: string; tenantId: string }> = [];
  let finishFollow!: () => void;
  const followResponse = new Promise<void>((resolve) => {
    finishFollow = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "https://savia.test");
      const tenantId = url.searchParams.get("tenantId") ?? "11";
      const method = init?.method ?? "GET";
      calls.push({ method, path: url.pathname, tenantId });
      const following = stored.get(tenantId)!;
      if (method === "POST") {
        following.add(JSON.parse(String(init?.body)).collection);
        await followResponse;
      }
      if (method === "DELETE") following.delete("requests");
      return Response.json({ data: [...following] });
    }),
  );
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
  const viewFor = (tenantId: number) => (
    <QueryClientProvider client={cache}>
      <CollectionFollow collection="requests" tenantId={tenantId} />
    </QueryClientProvider>
  );

  const view = render(viewFor(11));
  expect(
    await screen.findByRole("button", {
      name: "savia.notificationInbox.unfollow",
    }),
  ).toBeEnabled();
  view.rerender(viewFor(12));
  fireEvent.click(
    await screen.findByRole("button", {
      name: "savia.notificationInbox.follow",
    }),
  );
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: "POST",
      path: "/api/notifications/follow",
      tenantId: "12",
    }),
  );
  view.rerender(viewFor(11));
  expect(
    await screen.findByRole("button", {
      name: "savia.notificationInbox.unfollow",
    }),
  ).toBeEnabled();
  await act(async () => finishFollow());

  view.rerender(viewFor(12));
  const unfollow = await screen.findByRole("button", {
    name: "savia.notificationInbox.unfollow",
  });
  await waitFor(() => expect(unfollow).toBeEnabled());
  fireEvent.click(unfollow);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "savia.notificationInbox.follow" }),
    ).toBeEnabled(),
  );
  expect(calls.filter(({ method }) => method !== "GET")).toEqual([
    { method: "POST", path: "/api/notifications/follow", tenantId: "12" },
    {
      method: "DELETE",
      path: "/api/notifications/follow/requests",
      tenantId: "12",
    },
  ]);
  expect(
    calls.filter(
      ({ method, tenantId }) => method === "GET" && tenantId === "11",
    ),
  ).toHaveLength(1);

  view.rerender(viewFor(11));
  expect(
    await screen.findByRole("button", {
      name: "savia.notificationInbox.unfollow",
    }),
  ).toBeEnabled();
});
