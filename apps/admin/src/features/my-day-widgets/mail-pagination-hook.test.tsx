import {
  act,
  cleanup,
  renderHook as renderHookBase,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { memoryStore } from "ra-core";
import { ApiClientError } from "@/api/api-client";
import { useMyDayMail, type PersonalMailLike } from "./use-my-day-mail";
import {
  AppLocaleTestWrapper,
  appLocaleWrapperFor,
} from "./app-locale-test-wrapper";

const realtime = vi.hoisted(() => ({
  refresh: undefined as (() => Promise<void>) | undefined,
}));
vi.mock("@/realtime/use-realtime-refresh", () => ({
  useRealtimeRefresh: ({ refresh }: { refresh: () => Promise<void> }) => {
    realtime.refresh = refresh;
    return { changed: false, reload: refresh, status: "connected" };
  },
}));

function renderHook<Props, Result>(
  callback: (props: Props) => Result,
  options?: { initialProps?: Props },
) {
  return renderHookBase(callback, {
    ...options,
    wrapper: AppLocaleTestWrapper,
  });
}

afterEach(() => {
  cleanup();
  realtime.refresh = undefined;
  vi.restoreAllMocks();
});
const message = (id: string) => ({
  id,
  subject: id,
  sender: null,
  receivedAt: null,
  webLink: null,
});
const gmailConnection = {
  id: "gmail-connection",
  provider: "gmail",
  status: "connected",
  externalAccountLabel: "me@example.com",
  updatedAt: "2026-10-04T10:00:00.000Z",
};
const replacementConnection = {
  ...gmailConnection,
  updatedAt: "2026-10-04T11:00:00.000Z",
};
function service() {
  return {
    listConnections: vi.fn(async () => [gmailConnection]),
    listMessages: vi.fn(async () => []),
    listMessagePage: vi.fn(async ({ cursor }: { cursor?: string }) =>
      cursor
        ? { messages: [message("first"), message("older")], nextCursor: null }
        : { messages: [message("first")], nextCursor: "next" },
    ),
    sendMail: vi.fn(),
  };
}

it("checks connections again after a realtime hint during the initial inventory read", async () => {
  const client = service();
  let finishInitial!: (connections: (typeof gmailConnection)[]) => void;
  client.listConnections.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishInitial = resolve;
      }),
  );
  client.listConnections.mockResolvedValue([replacementConnection]);
  const { result } = renderHook(() => useMyDayMail(client));
  expect(finishInitial).toBeTypeOf("function");

  let refresh!: Promise<void>;
  act(() => {
    refresh = realtime.refresh!();
  });
  expect(client.listConnections).toHaveBeenCalledTimes(1);
  await act(async () => {
    finishInitial([gmailConnection]);
    await refresh;
  });
  expect(client.listConnections).toHaveBeenCalledTimes(2);
  expect(result.current.connections[0]?.updatedAt).toBe(
    replacementConnection.updatedAt,
  );
});

it("clears inbox history, cursors, and notices for a replaced account before its messages load", async () => {
  const client = service();
  const { result } = renderHook(() => useMyDayMail(client));
  await waitFor(() => expect(result.current.messages).toHaveLength(1));
  client.listMessagePage.mockResolvedValueOnce({
    messages: [message("older")],
    nextCursor: "old-next",
  });
  await act(() => result.current.loadMore!());
  client.listMessagePage.mockResolvedValueOnce({
    messages: [message("new"), message("first")],
    nextCursor: "head-next",
  });
  await act(() => result.current.refresh());
  expect(result.current.messages.map(({ id }) => id)).toContain("older");
  expect(result.current.hasMore?.gmail).toBe(true);
  expect(result.current.newMessageCount).toBe(1);

  let finishReplacement!: (
    page: Awaited<ReturnType<typeof client.listMessagePage>>,
  ) => void;
  client.listConnections.mockResolvedValue([replacementConnection]);
  client.listMessagePage.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishReplacement = resolve;
      }),
  );
  act(() => {
    void result.current.refresh();
  });
  await waitFor(() => expect(finishReplacement).toBeTypeOf("function"));
  try {
    expect(result.current.messages).toEqual([]);
    expect(result.current.hasMore?.gmail).toBe(false);
    expect(result.current.newMessageCount).toBe(0);
  } finally {
    await act(async () =>
      finishReplacement({
        messages: [message("replacement")],
        nextCursor: "replacement-next",
      }),
    );
  }
  expect(result.current.messages.map(({ id }) => id)).toEqual(["replacement"]);
  expect(result.current.newMessageCount).toBe(0);
  await act(() => result.current.loadMore!());
  expect(client.listMessagePage).toHaveBeenLastCalledWith({
    provider: "gmail",
    cursor: "replacement-next",
  });
});

it("supersedes an older page when a local mail connection change arrives", async () => {
  const client = service();
  const { result } = renderHook(() => useMyDayMail(client));
  await waitFor(() => expect(result.current.messages).toHaveLength(1));
  let finishOldPage!: (
    page: Awaited<ReturnType<typeof client.listMessagePage>>,
  ) => void;
  client.listMessagePage.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishOldPage = resolve;
      }),
  );
  act(() => {
    void result.current.loadMore!();
  });
  expect(finishOldPage).toBeTypeOf("function");
  client.listConnections.mockResolvedValue([replacementConnection]);
  client.listMessagePage.mockResolvedValue({
    messages: [message("replacement")],
    nextCursor: null,
  });
  act(() =>
    window.dispatchEvent(new Event("savia:personal-integrations-changed")),
  );
  try {
    await waitFor(() =>
      expect(result.current.messages.map(({ id }) => id)).toEqual([
        "replacement",
      ]),
    );
  } finally {
    await act(async () =>
      finishOldPage({ messages: [message("stale")], nextCursor: null }),
    );
  }
  expect(result.current.messages.map(({ id }) => id)).toEqual(["replacement"]);
  expect(result.current.loadingMore).toBe(false);
});
it("loads and deduplicates older pages without announcing them as new mail, retaining history on refresh", async () => {
  const client = service();
  const { result } = renderHook(() => useMyDayMail(client));
  await waitFor(() => expect(result.current.messages).toHaveLength(1));
  expect(result.current.hasMore?.gmail).toBe(true);
  await act(() => result.current.loadMore!(["gmail"]));
  expect(result.current.messages.map((row) => row.id)).toEqual([
    "first",
    "older",
  ]);
  expect(result.current.hasMore?.gmail).toBe(false);
  expect(result.current.newMessageCount).toBe(0);
  vi.mocked(client.listMessagePage).mockResolvedValue({
    messages: [message("new"), message("first")],
    nextCursor: "head-next",
  });
  await act(() => result.current.refresh());
  expect(result.current.messages.map((row) => row.id)).toContain("older");
  expect(result.current.newMessageCount).toBe(1);
  expect(result.current.hasMore?.gmail).toBe(false);
});
it("keeps a failed continuation retryable without erasing the current page", async () => {
  const client = service();
  const { result } = renderHook(() => useMyDayMail(client));
  await waitFor(() => expect(result.current.messages).toHaveLength(1));
  client.listMessagePage.mockRejectedValueOnce(new Error("offline"));
  await act(() => result.current.loadMore!());
  expect(result.current.messages.map((row) => row.id)).toEqual(["first"]);
  expect(result.current.hasMore?.gmail).toBe(true);
  await act(() => result.current.loadMore!());
  expect(result.current.messages).toHaveLength(2);
  expect(client.listMessagePage).toHaveBeenLastCalledWith({
    provider: "gmail",
    cursor: "next",
  });
});

it.each(["continuation-first", "head-first"])(
  "supersedes pending pagination with a head refresh when %s settles",
  async (settleOrder) => {
    const client = service();
    const { result } = renderHook(() => useMyDayMail(client));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    client.listMessagePage.mockResolvedValueOnce({
      messages: [message("older")],
      nextCursor: "cursor-3",
    });
    await act(() => result.current.loadMore!());
    expect(result.current.messages.map((row) => row.id)).toEqual([
      "first",
      "older",
    ]);

    let finishContinuation!: (
      page: Awaited<ReturnType<typeof client.listMessagePage>>,
    ) => void;
    client.listMessagePage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishContinuation = resolve;
        }),
    );
    let finishHead!: (
      page: Awaited<ReturnType<typeof client.listMessagePage>>,
    ) => void;
    const pagination = result.current.loadMore!();
    await waitFor(() => expect(finishContinuation).toBeTypeOf("function"));
    client.listMessagePage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishHead = resolve;
        }),
    );

    let refresh!: Promise<void>;
    act(() => {
      refresh = result.current.refresh();
    });
    try {
      expect(client.listConnections).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(finishHead).toBeTypeOf("function"));
      expect(client.listMessagePage).toHaveBeenLastCalledWith({
        provider: "gmail",
      });

      const cursorPage = { messages: [message("too-old")], nextCursor: null };
      const headPage = {
        messages: [message("new"), message("first")],
        nextCursor: "head-next",
      };
      if (settleOrder === "continuation-first") {
        await act(async () => finishContinuation(cursorPage));
        expect(result.current.loading).toBe(true);
        expect(result.current.loadingMore).toBe(false);
        expect(result.current.messages.map((row) => row.id)).toEqual([
          "first",
          "older",
        ]);
        await act(async () => {
          finishHead(headPage);
          await refresh;
        });
      } else {
        await act(async () => {
          finishHead(headPage);
          await refresh;
        });
        expect(result.current.loading).toBe(false);
        expect(result.current.messages.map((row) => row.id)).toEqual([
          "first",
          "new",
          "older",
        ]);
        await act(async () => finishContinuation(cursorPage));
      }

      await pagination;
      expect(result.current.loading).toBe(false);
      expect(result.current.loadingMore).toBe(false);
      expect(result.current.messages.map((row) => row.id)).toEqual([
        "first",
        "new",
        "older",
      ]);
    } finally {
      if (finishContinuation && finishHead) {
        await act(async () => {
          finishContinuation({ messages: [], nextCursor: null });
          finishHead({ messages: [], nextCursor: null });
          await Promise.all([pagination, refresh]);
        });
      }
    }
  },
);

it.each(["ready", "unavailable"])(
  "restarts from the inbox head after a stale cursor (%s)",
  async (connectionRead) => {
    const client = service();
    const { result } = renderHook(() => useMyDayMail(client));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    client.listMessagePage.mockResolvedValueOnce({
      messages: [message("older")],
      nextCursor: "old-cursor",
    });
    await act(() => result.current.loadMore!());
    client.listMessagePage.mockRejectedValueOnce(
      new ApiClientError(
        409,
        "PERSONAL_INTEGRATION_CONNECTION_CHANGED",
        "The mail connection changed",
      ),
    );
    if (connectionRead === "unavailable")
      client.listConnections.mockRejectedValueOnce(
        new Error("network unavailable"),
      );
    client.listMessagePage.mockResolvedValue({
      messages: [message("current")],
      nextCursor: "current-cursor",
    });

    await act(() => result.current.loadMore!());

    expect(client.listConnections).toHaveBeenCalledTimes(2);
    expect(result.current.paginationRevision).toBe(1);
    expect(result.current.loadingMore).toBe(false);
    if (connectionRead === "unavailable") {
      expect(result.current.messages).toEqual([]);
      expect(result.current.hasMore?.gmail).toBe(false);
      expect(result.current.errors).toHaveLength(1);
      await act(() => result.current.refresh());
    }
    expect(client.listMessagePage).toHaveBeenLastCalledWith({
      provider: "gmail",
    });
    expect(result.current.messages.map(({ id }) => id)).toEqual(["current"]);
    expect(result.current.hasMore?.gmail).toBe(true);
    expect(result.current.errors).toEqual([]);
  },
);
it("clears unreadable history on denied pagination", async () => {
  const client = service();
  const { result } = renderHook(() => useMyDayMail(client));
  await waitFor(() => expect(result.current.messages).toHaveLength(1));
  client.listMessagePage.mockRejectedValueOnce(
    new ApiClientError(403, "FORBIDDEN", "Access denied"),
  );
  await act(async () => {
    expect(await result.current.loadMore!()).toBe("failed");
  });
  expect(result.current.messages).toEqual([]);
  expect(result.current.hasMore?.gmail).toBe(false);
});

it("keeps the other provider's warning when paging a healthy inbox", async () => {
  const olderPage = { messages: [message("older")], nextCursor: null };
  let resolveOlder!: (page: typeof olderPage) => void;
  const client = {
    ...service(),
    listConnections: vi.fn(async () => [
      gmailConnection,
      { ...gmailConnection, id: "outlook-connection", provider: "outlook" },
    ]),
    listMessagePage: vi.fn(
      async ({ provider, cursor }: { provider: string; cursor?: string }) => {
        if (provider === "outlook") throw new Error("Outlook is unavailable");
        if (!cursor)
          return { messages: [message("first")], nextCursor: "next" };
        return new Promise<typeof olderPage>((resolve) => {
          resolveOlder = resolve;
        });
      },
    ),
  };
  const { result } = renderHook(() => useMyDayMail(client));
  await waitFor(() => expect(result.current.errors).toHaveLength(1));
  const [warning] = result.current.errors;
  expect(warning).toContain("No pudimos cargar Outlook.");

  let pagination!: ReturnType<NonNullable<typeof result.current.loadMore>>;
  act(() => {
    pagination = result.current.loadMore!(["gmail"]);
  });
  expect(result.current.loadingMore).toBe(true);
  expect(result.current.errors).toEqual([warning]);

  await act(async () => {
    resolveOlder(olderPage);
    await pagination;
  });
  expect(result.current.messages.map(({ id }) => id)).toEqual([
    "first",
    "older",
  ]);
  expect(result.current.errors).toEqual([warning]);
  expect(client.listMessagePage).toHaveBeenCalledTimes(3);
});
it("coalesces pagination and ignores a previous principal's pending response", async () => {
  const client = service();
  const { result } = renderHook(() => useMyDayMail(client as PersonalMailLike));
  await waitFor(() => expect(result.current.messages).toHaveLength(1));
  let resolve!: (page: {
    messages: ReturnType<typeof message>[];
    nextCursor: null;
  }) => void;
  client.listMessagePage.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  let first!: ReturnType<NonNullable<typeof result.current.loadMore>>;
  act(() => {
    first = result.current.loadMore!();
    void result.current.loadMore!();
  });
  expect(client.listMessagePage).toHaveBeenCalledTimes(2);
  act(() => window.dispatchEvent(new Event("savia:principal-changed")));
  await act(async () => {
    resolve({ messages: [message("old-identity")], nextCursor: null });
    await first;
  });
  expect(result.current.messages.map((row) => row.id)).not.toContain(
    "old-identity",
  );
});

it("translates cached provider errors when the mounted locale changes", async () => {
  const client = service();
  vi.mocked(client.listMessagePage).mockRejectedValue(new Error("offline"));
  const store = memoryStore({ locale: "es" });
  const wrapper = appLocaleWrapperFor(store);
  const { result } = renderHookBase(() => useMyDayMail(client), { wrapper });
  await waitFor(() => expect(result.current.errors).toHaveLength(1));
  expect(result.current.errors[0]).toContain("No pudimos cargar Gmail.");
  act(() => store.setItem("locale", "en"));
  await waitFor(() =>
    expect(result.current.errors[0]).toContain("Could not load Gmail."),
  );
  expect(client.listMessagePage).toHaveBeenCalledTimes(1);
});
