import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
  within,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { NotificationBell } from "./notification-bell";
import { NotificationInbox } from "./notification-inbox";
import { CollectionFollow } from "./collection-follow";
import {
  notificationClient,
  type InboxFilter,
  type NoticeItem,
  type NotificationClient,
} from "./client";
import { getSessionGeneration, rotateSessionScope } from "@/auth/session-scope";
import { notificationReadKey } from "./queries";
import { REQUEST_TIMEOUT_MS } from "@/api/request-timeout";
import { beginLogout } from "@/auth/logout-progress";
import { createAdminQueryClient } from "@/queries/query-policy";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("lets a recipient confirm receipt of a read administrator notice", async () => {
  const item: NoticeItem = {
    id: "acknowledgement",
    title: "Please confirm receipt",
    body: "",
    createdAt: 1,
    readAt: 2,
    archivedAt: null,
    source: { kind: "admin-message" },
    actionState: "pending",
  };
  const resolve = vi.fn(async () => {
    item.actionState = "done";
  });
  setupNoRetry({
    resolve,
    inbox: async () => ({ items: [{ ...item }], nextCursor: null, cutoff: "" }),
  });
  fireEvent.click(
    await screen.findByRole("button", {
      name: "savia.notificationInbox.acknowledge",
    }),
  );
  expect(resolve).toHaveBeenCalledWith(item.id);
  await waitFor(() =>
    expect(
      screen.queryByRole("button", {
        name: "savia.notificationInbox.acknowledge",
      }),
    ).toBeNull(),
  );
});

it("provides an archive action for an unavailable notice", async () => {
  const archive = vi.fn(async () => {});
  setupNoRetry({
    archive,
    inbox: async () => ({
      items: [
        {
          id: "damaged",
          title: "Notification unavailable",
          body: "",
          createdAt: 1,
          readAt: null,
          archivedAt: null,
          source: { kind: "unavailable" },
          actionState: "unavailable",
        },
      ],
      nextCursor: null,
      cutoff: "",
    }),
  });
  expect(
    await screen.findByText("savia.notificationInbox.unavailableNotice"),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.archive" }),
  );
  expect(archive).toHaveBeenCalledWith("damaged");
});

it("links account security notices to the account page", async () => {
  setupNoRetry({
    inbox: async () => ({
      items: [
        {
          id: "security-notice",
          title: "Two-factor authentication enabled",
          body: "",
          createdAt: 2,
          readAt: null,
          archivedAt: null,
          source: { kind: "security-request" },
          actionState: "none",
        },
      ],
      nextCursor: null,
      cutoff: "",
    }),
  });
  const link = await screen.findByRole("link", {
    name: "savia.notificationInbox.openAccount",
  });
  expect(link).toHaveAttribute("href", "/account");
});

it("appends older notices and retries a failed page without losing the inbox", async () => {
  const first: NoticeItem = {
    id: "newer",
    title: "Newer notice",
    body: "",
    createdAt: 2,
    readAt: null,
    archivedAt: null,
    source: { kind: "admin-message" },
    actionState: "none",
  };
  const older = { ...first, id: "older", title: "Older notice", createdAt: 1 };
  const inbox = vi
    .fn()
    .mockResolvedValueOnce({
      items: [first],
      nextCursor: "older-cursor",
      cutoff: "first",
    })
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValueOnce({
      items: [older],
      nextCursor: null,
      cutoff: "last",
    });
  setupNoRetry({ inbox });

  await screen.findByText(first.title);
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.loadMore" }),
  );
  expect(
    await screen.findByText("savia.notificationInbox.loadMoreError"),
  ).toBeVisible();
  expect(screen.getByText(first.title)).toBeVisible();

  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.retry" }),
  );
  expect(await screen.findByText(older.title)).toBeVisible();
  expect(screen.getByText(first.title)).toBeVisible();
  expect(inbox.mock.calls.map(([, cursor]) => cursor)).toEqual([
    undefined,
    "older-cursor",
    "older-cursor",
  ]);
  expect(
    screen.queryByRole("button", { name: "savia.notificationInbox.loadMore" }),
  ).toBeNull();
});

it("finishes loading older notices when an inbox action refreshes the list", async () => {
  const first: NoticeItem = {
    id: "newer",
    title: "Current task",
    body: "",
    createdAt: 3,
    readAt: null,
    archivedAt: null,
    source: { kind: "workflow-task", id: "task-1" },
    actionState: "pending",
  };
  const boundary = {
    ...first,
    id: "boundary",
    title: "Another task",
    createdAt: 2,
  };
  const older = { ...first, id: "older", title: "Older task", createdAt: 1 };
  const olderPage = { items: [older], nextCursor: null, cutoff: "last" };
  const pendingPage =
    deferred<Awaited<ReturnType<NotificationClient["inbox"]>>>();
  let olderSignal: AbortSignal | undefined;
  let archived = false;
  const archive = vi.fn(async () => {
    archived = true;
  });
  const inbox = vi.fn<NotificationClient["inbox"]>(
    async (_filter, cursor, signal) => {
      if (cursor === undefined)
        return {
          items: archived ? [boundary] : [first, boundary],
          nextCursor: "older-cursor",
          cutoff: "older-cursor",
        };
      if (!olderSignal) {
        olderSignal = signal;
        return pendingPage.promise;
      }
      return olderPage;
    },
  );
  setupNoRetry({ inbox, archive });

  const notice = await screen.findByRole("listitem", { name: first.title });
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.loadMore" }),
  );
  expect(olderSignal).toBeDefined();
  await act(async () => {
    fireEvent.click(
      within(notice).getByRole("button", {
        name: "savia.notificationInbox.archive",
      }),
    );
  });
  expect(archive).toHaveBeenCalledWith(first.id);
  expect(olderSignal?.aborted).toBe(false);

  await act(async () => pendingPage.resolve(olderPage));
  expect(await screen.findByText(older.title)).toBeVisible();
  await waitFor(() => expect(screen.queryByText(first.title)).toBeNull());
  expect(inbox.mock.calls.map(([, cursor]) => cursor)).toEqual([
    undefined,
    "older-cursor",
    undefined,
    "older-cursor",
  ]);
});

it("marks every page of notifications as read from a single action", async () => {
  let unread = 201;
  const readAll = vi.fn(async (cursor?: string) => {
    const updated = Math.min(unread, 100);
    unread -= updated;
    return {
      updated,
      nextCursor: unread > 0 ? `after-${cursor ? 200 : 100}` : null,
    };
  });
  setup({ readAll, unreadCount: async () => unread });
  expect(
    await screen.findByLabelText("savia.notificationInbox.title (201)"),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.markAllRead" }),
  );

  await waitFor(() =>
    expect(readAll.mock.calls).toEqual([
      [undefined],
      ["after-100"],
      ["after-200"],
    ]),
  );
  expect(
    await screen.findByRole("button", {
      name: "savia.notificationInbox.title",
    }),
  ).toBeVisible();
});

it("refreshes counts and resumes the failed bulk-read page without including newer notices", async () => {
  let unread = 101;
  const readAll = vi
    .fn<(cursor?: string) => ReturnType<NotificationClient["readAll"]>>()
    .mockImplementationOnce(async () => {
      unread = 1;
      return { updated: 100, nextCursor: "after-100" };
    })
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockImplementation(async (cursor) => {
      const updated = cursor ? 1 : unread;
      unread -= updated;
      return { updated, nextCursor: null };
    });
  setup({ readAll, unreadCount: async () => unread });
  await screen.findByLabelText("savia.notificationInbox.title (101)");
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.markAllRead" }),
  );

  expect(
    await screen.findByText("savia.notificationInbox.actionError"),
  ).toBeVisible();
  expect(
    await screen.findByLabelText("savia.notificationInbox.title (1)"),
  ).toBeVisible();
  unread += 1;
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.markAllRead" }),
  );
  await waitFor(() =>
    expect(readAll.mock.calls).toEqual([
      [undefined],
      ["after-100"],
      ["after-100"],
    ]),
  );
  expect(unread).toBe(1);
});

it("pauses bulk reads during logout and resumes the saved cursor if logout fails", async () => {
  const firstBatch = deferred<{ updated: number; nextCursor: string | null }>();
  const readAll = vi
    .fn<NotificationClient["readAll"]>()
    .mockReturnValueOnce(firstBatch.promise)
    .mockResolvedValue({ updated: 1, nextCursor: null });
  const inbox = vi.fn(async () => ({
    items: [],
    nextCursor: null,
    cutoff: "",
  }));
  setupNoRetry({ readAll, inbox });
  await screen.findByTestId("notifications-empty");
  const markAll = screen.getByRole("button", {
    name: "savia.notificationInbox.markAllRead",
  });
  fireEvent.click(markAll);
  expect(readAll.mock.calls).toEqual([[undefined]]);

  let finishLogout!: () => void;
  try {
    act(() => {
      finishLogout = beginLogout();
    });
    await act(async () =>
      firstBatch.resolve({ updated: 100, nextCursor: "after-100" }),
    );
    expect(readAll).toHaveBeenCalledTimes(1);
    expect(inbox).toHaveBeenCalledTimes(1);
  } finally {
    act(() => finishLogout?.());
  }

  await waitFor(() => expect(inbox).toHaveBeenCalledTimes(2));
  fireEvent.click(markAll);
  await waitFor(() =>
    expect(readAll.mock.calls).toEqual([[undefined], ["after-100"]]),
  );
});

it("clears the previous principal's notification action error", async () => {
  const readAll = vi.fn().mockRejectedValue(new Error("Unavailable"));
  setupNoRetry({ readAll });
  await screen.findByTestId("notifications-empty");
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.markAllRead" }),
  );
  expect(
    await screen.findByText("savia.notificationInbox.actionError"),
  ).toBeVisible();

  act(() => rotateSessionScope("principal-change"));

  expect(
    screen.queryByText("savia.notificationInbox.actionError"),
  ).not.toBeInTheDocument();
});

function setupNoRetry(client: Partial<NotificationClient>) {
  const full = {
    inbox: async () => ({ items: [], nextCursor: null, cutoff: "" }),
    unreadCount: async () => 0,
    setRead: async () => {},
    archive: async () => {},
    readAll: async () => ({ updated: 0, nextCursor: null }),
    resolve: async () => {},
    ...client,
  } as NotificationClient;
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false } },
        })
      }
    >
      <MemoryRouter>
        <NotificationInbox client={full} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return full;
}

function setup(client: Partial<NotificationClient>) {
  const full = {
    inbox: async () => ({ items: [], nextCursor: null, cutoff: "" }),
    unreadCount: async () => 0,
    setRead: async () => {},
    archive: async () => {},
    readAll: async () => ({ updated: 0, nextCursor: null }),
    resolve: async () => {},
    ...client,
  } as NotificationClient;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <NotificationBell client={full} />
        <NotificationInbox client={full} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return full;
}

it.each([false, true])(
  "keeps a confirmed follow change when the list refresh fails (was following: %s)",
  async (wasFollowing) => {
    const before = wasFollowing ? ["requests", "other"] : ["other"];
    const after = wasFollowing ? ["other"] : ["other", "requests"];
    const follows = vi
      .fn<NotificationClient["follows"]>()
      .mockResolvedValueOnce(before)
      .mockRejectedValueOnce(new Error("Connection interrupted"))
      .mockResolvedValue(after);
    const change = vi.fn(async () => {});
    const client = {
      ...notificationClient,
      follows,
      ...(wasFollowing ? { unfollow: change } : { follow: change }),
    };
    const cache = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={cache}>
        <CollectionFollow collection="requests" client={client} />
      </QueryClientProvider>,
    );
    const action = wasFollowing ? "unfollow" : "follow";
    const nextAction = wasFollowing ? "follow" : "unfollow";
    fireEvent.click(
      await screen.findByRole("button", {
        name: `savia.notificationInbox.${action}`,
      }),
    );

    expect(
      await screen.findByRole("button", {
        name: `savia.notificationInbox.${nextAction}`,
        pressed: !wasFollowing,
      }),
    ).toBeVisible();
    expect(change).toHaveBeenCalledExactlyOnceWith("requests");
    expect(
      await screen.findByText("savia.notificationInbox.followLoadError"),
    ).toBeVisible();
    expect(
      cache.getQueryData(
        notificationReadKey(getSessionGeneration(), "follows"),
      ),
    ).toEqual(after);

    fireEvent.click(
      screen.getByRole("button", { name: "savia.notificationInbox.retry" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByText("savia.notificationInbox.followLoadError"),
      ).toBeNull(),
    );
  },
);

it.each(["collection", "session"] as const)(
  "keeps a pending follow error in the original %s",
  async (scope) => {
    let rejectFollow!: (error: Error) => void;
    const follow = vi.fn(
      () => new Promise<void>((_, reject) => (rejectFollow = reject)),
    );
    const client = { ...notificationClient, follows: async () => [], follow };
    const cache = new QueryClient();
    const viewFor = (collection: string) => (
      <QueryClientProvider client={cache}>
        <CollectionFollow collection={collection} client={client} />
      </QueryClientProvider>
    );
    const view = render(viewFor("first"));
    const button = () =>
      screen.getByRole("button", { name: "savia.notificationInbox.follow" });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "savia.notificationInbox.follow",
      }),
    );
    await waitFor(() => expect(button()).toBeDisabled());
    expect(follow).toHaveBeenCalledExactlyOnceWith("first");

    if (scope === "collection") view.rerender(viewFor("second"));
    else act(() => rotateSessionScope("principal-change"));
    await waitFor(() => expect(button()).toBeEnabled());
    await act(async () => rejectFollow(new Error("Connection interrupted")));

    expect(
      screen.queryByText("savia.notificationInbox.actionError"),
    ).toBeNull();
    expect(button()).toBeEnabled();
    expect(follow).toHaveBeenCalledExactlyOnceWith("first");
  },
);

it("pauses a queued follow action when sign-out starts", async () => {
  const follow = vi.fn(async () => {});
  const client = { ...notificationClient, follows: async () => [], follow };
  render(
    <QueryClientProvider client={createAdminQueryClient()}>
      <CollectionFollow collection="requests" client={client} />
    </QueryClientProvider>,
  );
  const button = await screen.findByRole("button", {
    name: "savia.notificationInbox.follow",
  });
  let finishLogout!: () => void;
  try {
    await act(async () => {
      fireEvent.click(button);
      finishLogout = beginLogout();
    });
    expect(button).toBeDisabled();
    expect(follow).not.toHaveBeenCalled();
  } finally {
    act(() => finishLogout?.());
  }
});

it("shows the unread badge and opens the inbox dialog", async () => {
  setup({ unreadCount: async () => 3 });
  expect(
    await screen.findByLabelText("savia.notificationInbox.title (3)"),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.title (3)" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "savia.notificationInbox.title",
  });
  expect(dialog).toBeVisible();
  const bell = screen.getByRole("button", {
    name: "savia.notificationInbox.title (3)",
  });
  const rect = vi
    .spyOn(bell, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(200, 10, 32, 32));
  try {
    fireEvent.resize(window);
    expect(dialog.style.top).toBe("46px");
    expect(dialog.style.right).toBe(window.innerWidth - 232 + "px");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(bell).toHaveFocus());
  } finally {
    rect.mockRestore();
  }
});

it("opens the inbox directly from the labeled phone link without a popup", async () => {
  const unreadCount = vi.fn(async () => 123);
  const cache = new QueryClient();
  render(
    <QueryClientProvider client={cache}>
      <MemoryRouter>
        <NotificationBell
          mobileNavigation
          client={{ ...notificationClient, unreadCount }}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const link = await screen.findByRole("link", { name: /\(123\)/ });
  expect(link).toHaveAttribute("href", "/notifications");
  expect(link).toHaveTextContent("99+");
  fireEvent.click(link);
  expect(link).toHaveAttribute("aria-current", "page");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(unreadCount).toHaveBeenCalledOnce();
});

it("keeps notification reads and writes quiet offline and resumes on reconnect", async () => {
  const wasOnline = onlineManager.isOnline();
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
  );
  const unreadCount = vi.fn(async () => 1);
  const inbox = vi.fn(async () => ({
    items: [
      {
        id: "one",
        title: "Cached notification",
        body: "",
        createdAt: 1,
        readAt: null,
        archivedAt: null,
        source: { kind: "admin-message" },
        actionState: "none" as const,
      },
    ],
    nextCursor: "next",
    cutoff: "",
  }));
  const readAll = vi.fn();
  try {
    setup({ unreadCount, inbox, readAll });
    const bell = screen.getByRole("button", {
      name: "savia.notificationInbox.title",
    });
    fireEvent.click(bell);
    expect(
      within(await screen.findByRole("dialog")).getByRole("status"),
    ).toHaveTextContent("savia.notificationInbox.offline");
    expect(
      screen.queryByLabelText("savia.notificationInbox.loading"),
    ).toBeNull();
    expect(unreadCount).not.toHaveBeenCalled();
    expect(inbox).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    online.mockReturnValue(true);
    fireEvent(window, new Event("online"));
    await screen.findByText("Cached notification");
    await screen.findByLabelText("savia.notificationInbox.title (1)");
    expect(unreadCount).toHaveBeenCalledOnce();
    expect(inbox).toHaveBeenCalledOnce();
    online.mockReturnValue(false);
    fireEvent(window, new Event("offline"));
    expect(
      await screen.findByText("savia.notificationInbox.offline"),
    ).toBeVisible();
    expect(screen.getByText("Cached notification")).toBeVisible();
    expect(screen.queryByText("savia.notificationInbox.loadMore")).toBeNull();
    const markAll = screen.getByRole("button", {
      name: "savia.notificationInbox.markAllRead",
    });
    expect(markAll).toBeDisabled();
    fireEvent.click(markAll);
    expect(readAll).not.toHaveBeenCalled();
    expect(unreadCount).toHaveBeenCalledOnce();
    expect(inbox).toHaveBeenCalledOnce();
  } finally {
    cleanup();
    online.mockRestore();
    onlineManager.setOnline(wasOnline);
  }
});

it("does not refetch the unread badge when logout rotates the mounted session", async () => {
  const unreadCount = vi.fn(async () => 2);
  const cache = new QueryClient();
  render(
    <QueryClientProvider client={cache}>
      <MemoryRouter>
        <NotificationBell client={{ ...notificationClient, unreadCount }} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByLabelText("savia.notificationInbox.title (2)");
  let finishLogout!: () => void;
  try {
    await act(async () => {
      finishLogout = beginLogout();
      rotateSessionScope("logout");
    });
    expect(unreadCount).toHaveBeenCalledOnce();
  } finally {
    cleanup();
    finishLogout?.();
  }
});

it("checks a stale notification count when the bell opens and reuses a fresh count", async () => {
  const unreadCount = vi.fn(async () => 1);
  const cache = new QueryClient();
  cache.setQueryData(
    notificationReadKey(getSessionGeneration(), "unread-count"),
    3,
    { updatedAt: Date.now() - 31_000 },
  );
  render(
    <QueryClientProvider client={cache}>
      <MemoryRouter>
        <NotificationBell client={{ ...notificationClient, unreadCount }} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const oldCount = screen.getByRole("button", {
    name: "savia.notificationInbox.title (3)",
  });
  expect(unreadCount).not.toHaveBeenCalled();
  fireEvent.click(oldCount);
  const updatedCount = await screen.findByRole("button", {
    name: "savia.notificationInbox.title (1)",
  });
  fireEvent.click(updatedCount);
  fireEvent.click(updatedCount);
  expect(unreadCount).toHaveBeenCalledTimes(1);
});

it("shows a retry when refreshing a stale notification count fails", async () => {
  const unreadCount = vi
    .fn<NotificationClient["unreadCount"]>()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValue(1);
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  cache.setQueryData(
    notificationReadKey(getSessionGeneration(), "unread-count"),
    3,
    { updatedAt: Date.now() - 31_000 },
  );
  render(
    <QueryClientProvider client={cache}>
      <MemoryRouter>
        <NotificationBell client={{ ...notificationClient, unreadCount }} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.title (3)" }),
  );

  expect(
    await screen.findByText("savia.notificationInbox.countLoadError"),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "savia.notificationInbox.title (3)" }),
  ).toBeVisible();
  const retry = screen.getByRole("button", {
    name: "savia.notificationInbox.retry",
  });
  let finishLogout!: () => void;
  try {
    act(() => {
      finishLogout = beginLogout();
    });
    expect(retry).toBeDisabled();
    fireEvent.click(retry);
    expect(unreadCount).toHaveBeenCalledOnce();
  } finally {
    act(() => finishLogout?.());
  }

  fireEvent.click(retry);
  expect(
    await screen.findByRole("button", {
      name: "savia.notificationInbox.title (1)",
    }),
  ).toBeVisible();
});

it("shows loading and retries when the notification count is unavailable", async () => {
  let failCount!: (reason: Error) => void;
  const initialCount = new Promise<number>((_resolve, reject) => {
    failCount = reject;
  });
  const unreadCount = vi
    .fn<NotificationClient["unreadCount"]>()
    .mockReturnValueOnce(initialCount)
    .mockResolvedValue(2);
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={cache}>
      <MemoryRouter>
        <NotificationBell client={{ ...notificationClient, unreadCount }} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.title" }),
  );
  expect(screen.getByText("savia.notificationInbox.loading")).toBeVisible();
  expect(screen.queryByText("savia.notificationInbox.noNew")).toBeNull();
  await act(async () => failCount(new Error("Offline")));
  expect(
    await screen.findByText("savia.notificationInbox.countLoadError"),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.retry" }),
  );
  expect(
    await screen.findByRole("button", {
      name: "savia.notificationInbox.title (2)",
    }),
  ).toBeVisible();
});

it("reads a fresh notification count after the authenticated principal changes", async () => {
  const unreadCount = vi.fn().mockResolvedValueOnce(4).mockResolvedValueOnce(1);
  setup({ unreadCount });
  expect(
    await screen.findByLabelText("savia.notificationInbox.title (4)"),
  ).toBeVisible();

  act(() => rotateSessionScope("principal-change"));

  expect(
    await screen.findByLabelText("savia.notificationInbox.title (1)"),
  ).toBeVisible();
  expect(unreadCount).toHaveBeenCalledTimes(2);
});

it("paginates filters and retries failed mutations", async () => {
  const setRead = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(undefined);
  setup({
    inbox: async () => ({
      items: [
        {
          id: "n1",
          title: "Review",
          body: "",
          createdAt: Date.now(),
          readAt: null,
          archivedAt: null,
          source: { kind: "admin-message", id: "m1" },
          actionState: "pending",
        },
      ],
      nextCursor: null,
      cutoff: "",
    }),
    setRead,
  });
  await screen.findByText("Review");
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.markRead" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "savia.notificationInbox.actionError",
  );
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.markRead" }),
  );
  await screen.findByText("Review");
  expect(setRead).toHaveBeenCalledTimes(2);
  fireEvent.click(
    screen.getByRole("tab", { name: "savia.notificationInbox.pending" }),
  );
  await screen.findByText("Review");
});

it("keeps overlapping inbox writes busy until every write finishes", async () => {
  const firstWrite = deferred<void>();
  const secondWrite = deferred<void>();
  const archive = vi.fn((id: string) =>
    id === "first" ? firstWrite.promise : secondWrite.promise,
  );
  setupNoRetry({
    archive,
    inbox: async () => ({
      items: [
        {
          id: "first",
          title: "First notice",
          body: "",
          createdAt: 2,
          readAt: null,
          archivedAt: null,
          source: { kind: "admin-message" },
          actionState: "none",
        },
        {
          id: "second",
          title: "Second notice",
          body: "",
          createdAt: 1,
          readAt: null,
          archivedAt: null,
          source: { kind: "admin-message" },
          actionState: "none",
        },
      ],
      nextCursor: null,
      cutoff: "",
    }),
  });

  await screen.findByText("First notice");
  const firstRow = screen.getByRole("listitem", { name: "First notice" });
  const secondRow = screen.getByRole("listitem", { name: "Second notice" });
  const firstArchive = within(firstRow).getByRole("button", {
    name: "savia.notificationInbox.archive",
  });
  const secondArchive = within(secondRow).getByRole("button", {
    name: "savia.notificationInbox.archive",
  });
  const markAllRead = screen.getByRole("button", {
    name: "savia.notificationInbox.markAllRead",
  });

  fireEvent.click(firstArchive);
  await waitFor(() => expect(archive).toHaveBeenCalledWith("first"));
  expect(firstArchive).toBeDisabled();

  fireEvent.click(secondArchive);
  await waitFor(() => expect(archive).toHaveBeenCalledWith("second"));
  expect(firstArchive).toBeDisabled();
  expect(secondArchive).toBeDisabled();
  expect(markAllRead).toBeDisabled();

  await act(async () => firstWrite.resolve());

  expect(secondArchive).toBeDisabled();
  expect(markAllRead).toBeDisabled();

  await act(async () => secondWrite.resolve());
  await waitFor(() => {
    expect(secondArchive).toBeEnabled();
    expect(markAllRead).toBeEnabled();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

it.each(["mark-read", "archive", "read-all"] as const)(
  "refreshes cached unread notifications after %s from the all filter",
  async (mutation) => {
    const item: NoticeItem = {
      id: "n1",
      title: "Review",
      body: "Needs attention",
      createdAt: Date.now(),
      readAt: null,
      archivedAt: null,
      source: { kind: "admin-message", id: "m1" },
      actionState: "pending",
    };
    const inbox = vi.fn(async (filter: InboxFilter) => {
      const visible =
        item.archivedAt === null &&
        (filter !== "unread" || item.readAt === null) &&
        (filter !== "pending" || item.actionState === "pending");
      return {
        items: visible ? [{ ...item }] : [],
        nextCursor: null,
        cutoff: "",
      };
    });
    const unreadCount = vi.fn(async () =>
      item.readAt === null && item.archivedAt === null ? 1 : 0,
    );
    const client = {
      inbox,
      unreadCount,
      setRead: vi.fn(async (_id: string, read: boolean) => {
        item.readAt = read ? Date.now() : null;
      }),
      archive: vi.fn(async () => {
        item.archivedAt = Date.now();
      }),
      readAll: vi.fn(async () => {
        item.readAt = Date.now();
        return { updated: 1, nextCursor: null };
      }),
      resolve: vi.fn(async () => {}),
    } as unknown as NotificationClient;
    render(
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: false } },
          })
        }
      >
        <MemoryRouter>
          <NotificationBell client={client} />
          <NotificationInbox client={client} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByLabelText("savia.notificationInbox.title (1)"),
    ).toBeVisible();
    expect(await screen.findByText("Review")).toBeVisible();
    fireEvent.click(
      screen.getByRole("tab", { name: "savia.notificationInbox.unread" }),
    );
    await waitFor(() =>
      expect(
        inbox.mock.calls.filter(([filter]) => filter === "unread"),
      ).toHaveLength(1),
    );
    expect(await screen.findByText("Review")).toBeVisible();
    fireEvent.click(
      screen.getByRole("tab", { name: "savia.notificationInbox.all" }),
    );

    if (mutation === "mark-read") {
      fireEvent.click(
        screen.getByRole("button", {
          name: "savia.notificationInbox.markRead",
        }),
      );
      await waitFor(() => expect(client.setRead).toHaveBeenCalledTimes(1));
    } else if (mutation === "archive") {
      fireEvent.click(
        screen.getByRole("button", { name: "savia.notificationInbox.archive" }),
      );
      await waitFor(() => expect(client.archive).toHaveBeenCalledTimes(1));
    } else {
      fireEvent.click(
        screen.getByRole("button", {
          name: "savia.notificationInbox.markAllRead",
        }),
      );
      await waitFor(() => expect(client.readAll).toHaveBeenCalledTimes(1));
    }

    await waitFor(() =>
      expect(
        inbox.mock.calls.filter(([filter]) => filter === "all"),
      ).toHaveLength(2),
    );
    if (mutation === "archive") {
      await waitFor(() =>
        expect(screen.queryByText("Review")).not.toBeInTheDocument(),
      );
    }
    fireEvent.click(
      screen.getByRole("tab", { name: "savia.notificationInbox.unread" }),
    );
    await waitFor(() =>
      expect(
        inbox.mock.calls.filter(([filter]) => filter === "unread"),
      ).toHaveLength(2),
    );
    await waitFor(() =>
      expect(screen.queryByText("Review")).not.toBeInTheDocument(),
    );
    expect(
      await screen.findByRole("button", {
        name: "savia.notificationInbox.title",
      }),
    ).toBeVisible();
  },
);

it("shows an empty state without the load error when the inbox is empty", async () => {
  setup({});
  expect(await screen.findByTestId("notifications-empty")).toBeVisible();
  expect(screen.getByText("savia.notificationInbox.empty")).toBeVisible();
  expect(
    screen.queryByText("savia.notificationInbox.loadError"),
  ).not.toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("tab", { name: "savia.notificationInbox.unread" }),
  );
  expect(
    await screen.findByRole("button", {
      name: "savia.notificationInbox.showAll",
    }),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.showAll" }),
  );
  expect(
    screen.getByRole("tab", { name: "savia.notificationInbox.all" }),
  ).toHaveAttribute("aria-selected", "true");
});

it("shows a retryable error without the empty state when loading fails", async () => {
  const inbox = vi.fn().mockRejectedValue(new Error("offline"));
  setupNoRetry({ inbox });
  expect(
    await screen.findByText("savia.notificationInbox.loadError"),
  ).toBeVisible();
  expect(screen.queryByTestId("notifications-empty")).not.toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.retry" }),
  );
  await vi.waitFor(() => expect(inbox.mock.calls.length).toBeGreaterThan(1));
});

it("discards cached notification reads across inbox filters when access is denied", async () => {
  const cache = createAdminQueryClient();
  const defaults = cache.getDefaultOptions();
  cache.setDefaultOptions({
    ...defaults,
    queries: { ...defaults.queries, retryDelay: 0 },
  });
  const generation = getSessionGeneration();
  const allKey = notificationReadKey(generation, "inbox", "all");
  const unreadKey = notificationReadKey(generation, "inbox", "unread");
  const countKey = notificationReadKey(generation, "unread-count");
  const notice: NoticeItem = {
    id: "cached-notice",
    title: "Previously loaded notice",
    body: "",
    createdAt: 1,
    readAt: null,
    archivedAt: null,
    source: { kind: "admin-message" },
    actionState: "none",
  };
  const page = (items: NoticeItem[]) => ({
    items,
    nextCursor: null,
    cutoff: "",
  });
  cache.setQueryData(allKey, {
    pages: [page([notice])],
    pageParams: [undefined],
  });
  cache.setQueryData(unreadKey, {
    pages: [page([{ ...notice, title: "Cached unread notice" }])],
    pageParams: [undefined],
  });
  cache.setQueryData(countKey, 3);

  let status = 403;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      if (status !== 200) return new Response(null, { status });
      const data = input.includes("/notifications/count")
        ? { count: 1 }
        : page([{ ...notice, title: "Fresh notice" }]);
      return Response.json({ data });
    }),
  );
  render(
    <QueryClientProvider client={cache}>
      <MemoryRouter>
        <NotificationBell />
        <NotificationInbox />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  fireEvent.click(
    screen.getByRole("tab", { name: "savia.notificationInbox.unread" }),
  );
  expect(await screen.findByText("Cached unread notice")).toBeVisible();
  fireEvent.click(
    screen.getByRole("tab", { name: "savia.notificationInbox.all" }),
  );
  expect(await screen.findByText(notice.title)).toBeVisible();

  await act(async () => {
    await cache.invalidateQueries({ queryKey: allKey, exact: true });
  });
  await waitFor(() => expect(screen.queryByText(notice.title)).toBeNull());
  expect(
    screen.queryByLabelText("savia.notificationInbox.title (3)"),
  ).toBeNull();
  expect(cache.getQueryData(unreadKey)).toBeUndefined();
  expect(
    screen.getByRole("button", { name: "savia.notificationInbox.markAllRead" }),
  ).toBeDisabled();

  status = 503;
  fireEvent.click(
    screen.getByRole("tab", { name: "savia.notificationInbox.unread" }),
  );
  expect(
    await screen.findByText("savia.notificationInbox.loadError"),
  ).toBeVisible();
  expect(screen.queryByText("Cached unread notice")).toBeNull();
  expect(screen.queryByTestId("notifications-empty")).toBeNull();

  status = 200;
  fireEvent.click(
    screen.getByRole("button", { name: "savia.notificationInbox.retry" }),
  );
  expect(await screen.findByText("Fresh notice")).toBeVisible();
  expect(
    await screen.findByLabelText("savia.notificationInbox.title (1)"),
  ).toBeVisible();
  cache.clear();
});

it.each(["headers", "body"])(
  "lets the inbox retry after the notification request stalls waiting for %s",
  async (stage) => {
    vi.useFakeTimers();
    const stalled = new Promise<never>(() => {});
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() =>
        stage === "headers"
          ? stalled
          : Promise.resolve(
              Object.assign(new Response(), { json: () => stalled }),
            ),
      )
      .mockResolvedValueOnce(
        Response.json({ data: { items: [], nextCursor: null, cutoff: "" } }),
      );
    vi.stubGlobal("fetch", fetcher);
    setupNoRetry({ inbox: notificationClient.inbox });

    await act(() => vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1));
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(screen.getByText("savia.notificationInbox.loadError")).toBeVisible();
    expect(screen.queryByTestId("notifications-empty")).not.toBeInTheDocument();

    vi.useRealTimers();
    fireEvent.click(
      screen.getByRole("button", { name: "savia.notificationInbox.retry" }),
    );
    expect(await screen.findByTestId("notifications-empty")).toBeVisible();
    expect(fetcher.mock.calls[1][0]).toBe(fetcher.mock.calls[0][0]);
  },
);
