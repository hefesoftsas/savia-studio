import { pagesReadCache } from "@/api/pages-read-cache";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { usePagesIndex } from "./use-pages-index";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClient } from "@/api/api-client";
import { PagesClient, type PageDocument } from "./client";

const page: PageDocument = {
  id: "notes",
  rootId: "notes",
  parentId: null,
  ownerId: "owner",
  title: "Notes",
  kind: "page",
  version: 1,
  updatedAt: "2026-10-01T10:00:00Z",
  isShared: false,
  role: "owner",
  content: [],
};
function setup() {
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (init?.method === "PUT")
        return Response.json({
          data: { ...page, ...JSON.parse(String(init.body)), version: 2 },
        });
      return Response.json({
        data: url.pathname === "/v1/pages" ? [page] : page,
      });
    },
  );
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => null },
    fetcher,
  });
  return { api, fetcher, client: new PagesClient(api) };
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("shares concurrent and repeated reads between sidebar and workspace clients", async () => {
  const { api, fetcher, client } = setup();
  await Promise.all([client.list(), new PagesClient(api).list()]);
  await new PagesClient(api).list();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("opens a previously read document offline without a network request", async () => {
  const { client, fetcher } = setup();
  await client.get("notes");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fetcher.mockRejectedValue(new TypeError("offline"));
  expect(await client.get("notes")).toEqual(page);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("reuses saved content on the next visit and updates the cached index", async () => {
  const { client, fetcher } = setup();
  await client.list();
  await client.get("notes");
  await client.save("notes", { title: "Renamed", content: [], version: 1 });
  expect((await client.get("notes")).title).toBe("Renamed");
  expect((await client.list())[0].title).toBe("Renamed");
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it("bounds a stalled document read, including a stalled token lookup", async () => {
  vi.useFakeTimers();
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: () => new Promise(() => {}) },
  });
  const result = new PagesClient(api).get("notes");
  const assertion = expect(result).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(15_000);
  await assertion;
});
it.each(["savia:session-cleared", "savia:principal-changed"])(
  "discards retained documents on %s",
  async (event) => {
    const { client, fetcher } = setup();
    await client.get("notes");
    window.dispatchEvent(new Event(event));
    fetcher.mockResolvedValue(
      Response.json({ data: { ...page, title: "Other session" } }),
    );
    expect((await client.get("notes")).title).toBe("Other session");
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);

it("retains the private document cache after a same-principal profile refresh", async () => {
  const { client, fetcher } = setup();
  await client.get("notes");

  window.dispatchEvent(new Event("savia:identity-changed"));

  expect(await client.get("notes")).toEqual(page);
  expect(fetcher).toHaveBeenCalledOnce();
});

it("does not let a delayed document read overwrite a successful save", async () => {
  const { client, fetcher } = setup();
  let release!: (response: Response) => void;
  fetcher.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = client.get("notes");
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  await client.save("notes", { title: "New title", content: [], version: 1 });
  release(Response.json({ data: page }));
  expect((await pending).title).toBe("New title");
  expect((await client.get("notes")).version).toBe(2);
});
it("does not retain a response from a cleared session", async () => {
  const { client, fetcher } = setup();
  let release!: (response: Response) => void;
  fetcher.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = client.get("notes");
  const assertion = expect(pending).rejects.toThrow("session changed");
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  window.dispatchEvent(new Event("savia:session-cleared"));
  release(Response.json({ data: page }));
  await assertion;
  expect(client.cachedDocument("notes")).toBeUndefined();
});

const pageOperations: Array<
  [string, (client: PagesClient) => Promise<unknown>]
> = [
  ["archive export", (client) => client.exportAll()],
  [
    "archive import",
    (client) =>
      client.importArchive({
        format: "savia-pages",
        version: 1,
        exportedAt: page.updatedAt,
        pages: [],
        files: [],
      }),
  ],
  ["page creation", (client) => client.create({ title: "New page" })],
  [
    "link capture",
    (client) =>
      client.capture({
        captureId: "capture-1",
        title: "Captured page",
        url: "https://example.test/article",
      }),
  ],
  ["page deletion", (client) => client.remove(page.id, page.version)],
  ["revision listing", (client) => client.revisions(page.id)],
  ["revision reading", (client) => client.revision(page.id, page.version)],
  [
    "revision restoration",
    (client) => client.restore(page.id, 1, page.version),
  ],
  ["history clearing", (client) => client.clearHistory(page.id, page.version)],
  ["member listing", (client) => client.members()],
  ["sharing review", (client) => client.shares(page.id)],
  ["sharing update", (client) => client.share(page.id, [], page.version)],
  ["public link listing", (client) => client.publicLinks(page.id)],
  ["public link creation", (client) => client.createPublicLink(page.id)],
  [
    "public link shortening",
    (client) => client.shortenPublicLink(page.id, "link"),
  ],
  [
    "public link revocation",
    (client) => client.revokePublicLink(page.id, "link"),
  ],
];

it.each(pageOperations)(
  "keeps %s in the session that requested it",
  async (_name, operation) => {
    let resolveToken!: (value: string) => void;
    const getAccessToken = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveToken = resolve;
        }),
    );
    const fetcher = vi.fn(async () => new Response(null, { status: 403 }));
    const client = new PagesClient(
      new ApiClient({
        baseUrl: "https://savia.test",
        tokenSource: { getAccessToken },
        fetcher,
      }),
    );
    const completion = operation(client).catch((error: unknown) => error);
    await waitFor(() => expect(getAccessToken).toHaveBeenCalledOnce());
    window.dispatchEvent(new Event("savia:principal-changed"));
    resolveToken("next-account");

    expect(await completion).toEqual(new Error("Page session changed"));
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it("cancels an in-progress revision request on sign-out and discards its response", async () => {
  const { client, fetcher } = setup();
  let finish!: (response: Response) => void;
  fetcher.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const completion = client
    .revision(page.id, 1)
    .catch((error: unknown) => error);
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());

  window.dispatchEvent(new Event("savia:session-cleared"));
  finish(Response.json({ data: { title: page.title, content: [] } }));

  expect(await completion).toEqual(new Error("Page session changed"));
  expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

it("does not share private document snapshots between API clients", async () => {
  const first = setup();
  const second = setup();
  await first.client.get("notes");
  second.fetcher.mockResolvedValue(
    Response.json({ data: { ...page, title: "Another user" } }),
  );
  expect((await second.client.get("notes")).title).toBe("Another user");
});
it("isolates cached content from mutations by the editor", async () => {
  const { client } = setup();
  const document = await client.get("notes");
  document.content.push({ type: "p", children: [{ text: "Unsaved edit" }] });
  expect((await client.get("notes")).content).toEqual([]);
});
it("expires online snapshots and honors an explicit reload", async () => {
  vi.useFakeTimers();
  const { client, fetcher } = setup();
  await client.get("notes");
  await client.get("notes", true);
  expect(fetcher).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(60_000);
  await client.get("notes");
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it("evicts denied documents instead of falling back to a cached copy", async () => {
  const { client, fetcher } = setup();
  await client.get("notes");
  fetcher.mockResolvedValue(
    Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 }),
  );
  await expect(client.get("notes", true)).rejects.toThrow();
  expect(client.cachedDocument("notes")).toBeUndefined();
});

it.each([401, 403])(
  "clears both mounted indexes after one index refresh receives HTTP %s",
  async (status) => {
    const { api, fetcher } = setup();
    const workspace = renderHook(() => usePagesIndex(api));
    const sidebar = renderHook(() => usePagesIndex(api));
    await waitFor(() => {
      expect(workspace.result.current.pages).toHaveLength(1);
      expect(sidebar.result.current.pages).toHaveLength(1);
    });
    fetcher.mockResolvedValueOnce(
      Response.json({ error: { code: "DENIED" } }, { status }),
    );

    await act(async () => workspace.result.current.refresh());

    expect(workspace.result.current.pages).toEqual([]);
    expect(sidebar.result.current.pages).toEqual([]);
    expect(workspace.result.current.error).toBe(true);
    expect(sidebar.result.current.error).toBe(true);

    await act(async () => sidebar.result.current.refresh());
    expect(sidebar.result.current.pages).toEqual([page]);
    expect(sidebar.result.current.error).toBe(false);
  },
);

it("keeps the new index when a superseded read reports a late denial", async () => {
  const { api, client, fetcher } = setup();
  const { result } = renderHook(() => usePagesIndex(api));
  await waitFor(() => expect(result.current.pages).toHaveLength(1));

  let rejectRead!: (response: Response) => void;
  fetcher.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        rejectRead = resolve;
      }),
  );
  const obsolete = client.list("", true);
  const expectedFailure = expect(obsolete).rejects.toThrow();
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  await act(async () => {
    await client.save("notes", {
      title: "Confirmed changes",
      content: [],
      version: 1,
    });
    rejectRead(Response.json({ error: "Denied" }, { status: 403 }));
    await expectedFailure;
  });

  expect(client.cachedList()?.[0].title).toBe("Confirmed changes");
  expect(result.current.pages[0]?.title).toBe("Confirmed changes");
  expect(result.current.error).toBe(false);
});

it("removes a deleted document from retained reads and the index", async () => {
  const { client } = setup();
  await client.list();
  await client.get("notes");
  await client.remove("notes", 1);
  expect(client.cachedDocument("notes")).toBeUndefined();
  expect(await client.list()).toEqual([]);
});

it("does not populate the next session with a late save response", async () => {
  const { client, fetcher } = setup();
  let release!: (response: Response) => void;
  fetcher.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = client.save("notes", {
    title: "Private",
    content: [],
    version: 1,
  });
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  window.dispatchEvent(new Event("savia:session-cleared"));
  release(Response.json({ data: { ...page, title: "Private" } }));
  await pending.catch(() => undefined);
  expect(client.cachedDocument("notes")).toBeUndefined();
});

it("does not restore a cached document from a save completed after index access was denied", async () => {
  const { client, fetcher } = setup();
  await client.get("notes");
  let finishSave!: (response: Response) => void;
  fetcher.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishSave = resolve;
      }),
  );
  const saving = client.save("notes", {
    title: "Old draft",
    content: [],
    version: 1,
  });
  const staleSave = expect(saving).rejects.toThrow("Page session changed");
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  fetcher.mockResolvedValueOnce(
    Response.json({ error: "Access denied" }, { status: 403 }),
  );
  await expect(client.list("", true)).rejects.toMatchObject({ status: 403 });
  expect(client.cachedDocument("notes")).toBeUndefined();
  finishSave(Response.json({ data: { ...page, title: "Old draft" } }));

  await staleSave;
  expect(client.cachedDocument("notes")).toBeUndefined();
  expect(await client.get("notes")).toEqual(page);
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it.each(["savia:session-cleared", "savia:principal-changed"])(
  "discards a pending link capture after %s",
  async (event) => {
    const { client, fetcher } = setup();
    let finishCapture!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishCapture = resolve;
        }),
    );
    const completion = client
      .capture({
        captureId: "capture-1",
        title: "Captured page",
        url: "https://example.test/article",
      })
      .catch((error: unknown) => error);
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());

    window.dispatchEvent(new Event(event));
    await client.list();
    const captured = { ...page, id: "captured", title: "Captured page" };
    finishCapture(Response.json({ data: captured }));

    expect(await completion).toEqual(new Error("Page session changed"));
    expect(client.cachedDocument(captured.id)).toBeUndefined();
    expect(client.cachedList()).toEqual([page]);
  },
);

it.each([30_000, 61_000])(
  "preserves the original index expiry when saving after %i ms",
  async (delay) => {
    vi.useFakeTimers();
    const { client, fetcher } = setup();
    await client.list();
    await vi.advanceTimersByTimeAsync(delay);
    await client.save("notes", { title: "Renamed", content: [], version: 1 });
    await vi.advanceTimersByTimeAsync(Math.max(0, 60_000 - delay));
    expect(client.cachedList()).toBeUndefined();
    await client.list();
    expect(fetcher).toHaveBeenCalledTimes(3);
  },
);

it("keeps the live index ordered and bounded after saving a page outside the list", async () => {
  const { api, client, fetcher } = setup();
  const rows = Array.from({ length: 200 }, (_, i) => ({
    ...page,
    id: `row-${i}`,
    updatedAt: "2026-09-01T00:00:00Z",
  }));
  fetcher.mockResolvedValueOnce(Response.json({ data: rows }));
  const { result } = renderHook(() => usePagesIndex(api));
  await waitFor(() => expect(result.current.pages).toHaveLength(200));
  await act(async () => {
    await client.save("notes", { title: "Latest", content: [], version: 1 });
  });
  expect(result.current.pages).toHaveLength(200);
  expect(result.current.pages[0].id).toBe("notes");
});

it("uses the startup index once and never resurrects it after access denial", async () => {
  const { api, client, fetcher } = setup();
  pagesReadCache(api, []);
  expect(await client.list()).toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(
    Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 }),
  );
  await expect(client.list("", true)).rejects.toMatchObject({ status: 403 });
  pagesReadCache(api, []);
  expect(client.cachedList()).toBeUndefined();
  expect(await client.list()).toEqual([page]);
});
