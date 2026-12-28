import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { openLocalStore, type LocalStore } from "./store";
import { syncOnce } from "./sync";
let store: LocalStore;
afterEach(async () => {
  await store?.destroy();
});
it("pulls a known change immediately after a recent sync using the saved cursor", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const collection = {
    name: "people",
    object: { config: { fields: {} } } as never,
    capability: "read-write" as const,
    schemaVersion: 1,
  };
  const cursor = btoa(JSON.stringify({ sequence: 1 }));
  await store.refreshManifest([collection]);
  await store.applyPull("people", {
    documents: [],
    cursor,
    hasMore: false,
  });
  const pulls: string[] = [];
  await syncOnce(store, async (path) => {
    if (path.endsWith("/manifest"))
      return Response.json({
        collections: [{ ...collection, latestSequence: 2 }],
      });
    pulls.push(path);
    return Response.json({
      documents: [],
      cursor: btoa(JSON.stringify({ sequence: 2 })),
      hasMore: false,
    });
  });
  expect(pulls).toEqual([
    `/api/local-sync/pull/people?limit=250&cursor=${encodeURIComponent(cursor)}`,
  ]);
});
it("retries the exact mutation after a lost ACK then delivers dependent updates", async () => {
  store = await openLocalStore(crypto.randomUUID());
  await store.refreshManifest([
    {
      name: "people",
      object: { config: { fields: {} } } as never,
      capability: "read-write",
      schemaVersion: 1,
    },
  ]);
  await store.mutate("people", "create", "a", { name: "First" });
  await store.mutate("people", "update", "a", { name: "Second" });
  const receipts = new Map<string, unknown>();
  let lose = true;
  const ids: string[] = [];
  const transport = async (path: string, init?: RequestInit) => {
    if (path.endsWith("manifest"))
      return Response.json({
        collections: [
          {
            name: "people",
            object: {},
            capability: "read-write",
            schemaVersion: 1,
          },
        ],
      });
    if (path.includes("/pull/"))
      return Response.json({ documents: [], cursor: "1", hasMore: false });
    const m = JSON.parse(String(init?.body));
    ids.push(m.mutationId);
    if (!receipts.has(m.mutationId))
      receipts.set(m.mutationId, {
        id: m.id,
        ...m.data,
        _version: receipts.size + 1,
        created_at: "",
        updated_at: "",
      });
    if (lose) {
      lose = false;
      throw new Error("ACK lost");
    }
    return Response.json({ data: receipts.get(m.mutationId) });
  };
  await expect(syncOnce(store, transport)).rejects.toThrow("ACK lost");
  await syncOnce(store, transport);
  expect(ids[0]).toBe(ids[1]);
  expect(receipts.size).toBe(2);
  expect((await store.get("people", "a"))?.name).toBe("Second");
  expect((await store.status()).pending).toBe(0);
});
it("cancels an in-flight foreground synchronization before persisting a late response", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const original = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (
        _name: string,
        _options: unknown,
        callback: () => Promise<void>,
      ) => callback(),
    },
  });
  let respond!: (r: Response) => void;
  const response = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  const { createSyncCoordinator } = await import("./sync");
  const coordinator = createSyncCoordinator(store, () => response);
  const pending = coordinator.syncNow();
  coordinator.stop();
  respond(Response.json({ collections: [] }));
  try {
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(await store.db.collections.count()).toBe(0);
  } finally {
    if (original) Object.defineProperty(navigator, "locks", original);
    else Reflect.deleteProperty(navigator, "locks");
  }
});
it("revokes cached visibility on auth failure without losing unsynced work or retrying", async () => {
  store = await openLocalStore(crypto.randomUUID());
  await store.refreshManifest([
    {
      name: "people",
      object: { config: { fields: {} } } as never,
      capability: "read-write",
      schemaVersion: 1,
    },
  ]);
  await store.mutate("people", "create", "a", { name: "Private draft" });
  let requests = 0;
  const transport = async () => {
    requests++;
    return new Response("", { status: 401 });
  };
  await expect(syncOnce(store, transport)).rejects.toThrow("401");
  expect(await store.get("people", "a")).toBeUndefined();
  expect(await store.db.collections.count()).toBe(0);
  expect((await store.db.outbox.toArray())[0]?.localSnapshot?.name).toBe(
    "Private draft",
  );
  expect((await store.status()).authorizationError).toBeTruthy();
  await expect(syncOnce(store, transport)).rejects.toThrow("401");
  expect(requests).toBe(1);
});
it.each(["push", "pull"])(
  "blocks authorization when %s returns 403",
  async (route) => {
    store = await openLocalStore(crypto.randomUUID());
    const collections = [
      {
        name: "people",
        object: { config: { fields: {} } } as never,
        capability: "read-write" as const,
        schemaVersion: 1,
      },
    ];
    await store.refreshManifest(collections);
    if (route === "push")
      await store.mutate("people", "create", "a", { name: "Kept" });
    const transport = async (path: string) =>
      path.endsWith("/manifest")
        ? Response.json({ collections })
        : new Response("", { status: 403 });
    await expect(syncOnce(store, transport)).rejects.toThrow("403");
    expect(await store.db.collections.count()).toBe(0);
    expect((await store.status()).authorizationError).toContain("403");
  },
);
it("rejects a manifest for another principal before sending this scope outbox", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const collections = [
    {
      name: "people",
      object: { config: { fields: {} } } as never,
      capability: "read-write" as const,
      schemaVersion: 1,
    },
  ];
  await store.refreshManifest(collections);
  await store.mutate("people", "create", "a", { name: "Private" });
  const paths: string[] = [];
  await expect(
    syncOnce(
      store,
      async (path) => {
        paths.push(path);
        return Response.json({ collections, principalId: "other-user" });
      },
      "expected-user",
    ),
  ).rejects.toThrow("principal");
  expect(paths).toEqual(["/api/local-sync/manifest"]);
  expect(await store.db.records.count()).toBe(0);
  expect((await store.status()).errors).toBe(1);
});
it("halts quota failures and exposes an actionable in-memory error while preserving the cursor", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const original = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (
        _name: string,
        _options: unknown,
        callback: () => Promise<void>,
      ) => callback(),
    },
  });
  const { createSyncCoordinator } = await import("./sync");
  const collections = [
    {
      name: "people",
      object: { config: { fields: {} } },
      capability: "read-write",
      schemaVersion: 1,
    },
  ];
  const transport = async (path: string) =>
    path.endsWith("manifest")
      ? Response.json({ collections })
      : Response.json({
          documents: [
            { id: "a", name: "Remote", created_at: "", updated_at: "" },
          ],
          cursor: "1",
          hasMore: false,
        });
  const fail = () => {
    throw new DOMException("Disk full", "QuotaExceededError");
  };
  store.db.records.hook("creating", fail);
  const coordinator = createSyncCoordinator(store, transport);
  try {
    await expect(coordinator.syncNow()).rejects.toBeTruthy();
    expect((await store.status()).syncError).toContain("storage");
    expect(await store.db.syncState.get("people")).toBeUndefined();
    store.db.records.hook("creating").unsubscribe(fail);
    const status = vi.spyOn(store, "status");
    expect(store.hasSyncError).toBe(true);
    await coordinator.syncNow();
    expect(status).not.toHaveBeenCalled();
    expect(store.hasSyncError).toBe(false);
    expect((await store.status()).syncError).toBeUndefined();
    expect((await store.get("people", "a"))?.name).toBe("Remote");
  } finally {
    coordinator.stop();
    if (original) Object.defineProperty(navigator, "locks", original);
    else Reflect.deleteProperty(navigator, "locks");
  }
});
it.each(["accept", "retry"] as const)(
  "preserves explicit null master from HTTP 409 for %s resolution",
  async (resolution) => {
    store = await openLocalStore(crypto.randomUUID());
    const collections = [
      {
        name: "people",
        object: { config: { fields: {} } } as never,
        capability: "read-write" as const,
        schemaVersion: 1,
      },
    ];
    await store.refreshManifest(collections);
    await store.mutate("people", "update", "missing", { name: "Local draft" });
    const mutation = (await store.db.outbox.toArray())[0]!;
    await syncOnce(store, async (path) => {
      if (path.endsWith("/manifest")) return Response.json({ collections });
      if (path.includes("/push/"))
        return Response.json(
          { master: null, error: { message: "Record was removed" } },
          { status: 409 },
        );
      return Response.json({ documents: [], cursor: "1", hasMore: false });
    });
    expect(
      (await store.db.conflicts.get(mutation.mutationId))?.master,
    ).toBeNull();
    expect((await store.db.outbox.get(mutation.mutationId))?.error).toBe(
      "Record was removed",
    );
    if (resolution === "accept") {
      await store.acceptMaster(mutation.mutationId);
      expect(await store.get("people", "missing")).toBeUndefined();
      expect(await store.db.outbox.count()).toBe(0);
    } else {
      await store.retryWithLocal(mutation.mutationId);
      const retried = (await store.db.outbox.toArray())[0]!;
      expect(retried.action).toBe("create");
      expect(retried.mutationId).not.toBe(mutation.mutationId);
      expect(retried.data?.name).toBe("Local draft");
    }
  },
);

it("hydrates a requested collection without waiting for unrelated collections and coalesces readers", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const original = Object.getOwnPropertyDescriptor(navigator, "locks");
  let chain = Promise.resolve();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (
        _name: string,
        _options: unknown,
        callback: (lock: object) => Promise<void>,
      ) => {
        const next = chain.then(() => callback({}));
        chain = next.catch(() => undefined);
        return next;
      },
    },
  });
  const collections = ["unrelated", "people"].map((name) => ({
    name,
    object: { config: { fields: {} } },
    capability: "read-only",
    schemaVersion: 1,
  }));
  const calls: string[] = [];
  let unrelatedStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    unrelatedStarted = resolve;
  });
  let resumed!: () => void;
  const backgroundResumed = new Promise<void>((resolve) => {
    resumed = resolve;
  });
  let unrelatedRequests = 0;
  const { createSyncCoordinator } = await import("./sync");
  const coordinator = createSyncCoordinator(store, async (path, init) => {
    calls.push(path);
    if (path.endsWith("manifest")) return Response.json({ collections });
    if (path.includes("/unrelated")) {
      unrelatedStarted();
      if (++unrelatedRequests > 1) resumed();
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      });
    }
    return Response.json({ documents: [], cursor: "complete", hasMore: false });
  });
  try {
    coordinator.start();
    await started;
    await Promise.all([
      coordinator.syncNow("people"),
      coordinator.syncNow("people"),
    ]);
    expect((await store.db.syncState.get("people"))?.hydrated).toBe(true);
    expect(calls.filter((path) => path.includes("/pull/people"))).toHaveLength(
      1,
    );
    const before = calls.length;
    await coordinator.syncNow("people");
    expect(calls).toHaveLength(before);
    await coordinator.syncNow("people", true);
    expect(calls.filter((path) => path.includes("/pull/people"))).toHaveLength(
      2,
    );
    await backgroundResumed;
  } finally {
    coordinator.stop();
    if (original) Object.defineProperty(navigator, "locks", original);
    else Reflect.deleteProperty(navigator, "locks");
  }
});
it("only credits a complete workspace pass inside the observed bootstrap", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const original = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (
        _name: string,
        options: { ifAvailable?: boolean },
        callback: (lock: object | null) => Promise<void>,
      ) => callback(options.ifAvailable ? null : {}),
    },
  });
  let release!: () => void;
  let started!: () => void;
  const requested = new Promise<void>((resolve) => (started = resolve));
  const gate = new Promise<void>((resolve) => (release = resolve));
  const { createSyncCoordinator } = await import("./sync");
  let fail = false;
  const coordinator = createSyncCoordinator(store, async () => {
    started();
    await gate;
    if (fail) throw new TypeError("Failed to fetch");
    return Response.json({ collections: [] });
  });
  try {
    coordinator.start();
    const before = coordinator.watchFullSync();
    const pending = coordinator.syncNow();
    await requested;
    const during = coordinator.watchFullSync();
    expect(before()).toBe(false);
    release();
    await pending;
    expect(before()).toBe(true);
    expect(during()).toBe(false);
    const after = coordinator.watchFullSync();
    await coordinator.syncNow("people", true);
    expect(after()).toBe(false);
    fail = true;
    await expect(coordinator.syncNow()).rejects.toThrow("Failed to fetch");
    expect(before()).toBe(false);
    expect(after()).toBe(false);
    fail = false;
    await coordinator.syncNow();
    expect(after()).toBe(true);
    coordinator.stop();
    coordinator.start();
    await coordinator.syncNow();
    expect(after()).toBe(false);
  } finally {
    release();
    coordinator.stop();
    if (original) Object.defineProperty(navigator, "locks", original);
    else Reflect.deleteProperty(navigator, "locks");
  }
});

it("exposes background failures and activity, retains queued edits, and persists only successful full checks", async () => {
  const { vi } = await import("vitest");
  store = await openLocalStore(crypto.randomUUID());
  const collection = {
    name: "people",
    object: { config: { fields: {} } },
    capability: "read-write",
    schemaVersion: 1,
  } as const;
  await store.refreshManifest([collection as never]);
  await store.mutate("people", "create", "a", { name: "Retained" });
  const original = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (
        _n: string,
        _o: unknown,
        cb: (lock: object) => Promise<void>,
      ) => cb({}),
    },
  });
  let fail = true;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { createSyncCoordinator } = await import("./sync");
  const coordinator = createSyncCoordinator(store, async (path) => {
    if (fail) {
      await barrier;
      throw new TypeError("Failed to fetch");
    }
    if (path.endsWith("manifest"))
      return Response.json({ collections: [collection] });
    if (path.includes("/push/"))
      return Response.json({
        data: { id: "a", name: "Retained", _version: 1 },
      });
    return Response.json({ documents: [], cursor: "1", hasMore: false });
  });
  try {
    coordinator.start();
    await vi.waitFor(async () =>
      expect((await store.status()).syncing).toBe(true),
    );
    release();
    await vi.waitFor(async () =>
      expect((await store.status()).syncError).toBeTruthy(),
    );
    expect((await store.status()).pending).toBe(1);
    expect((await store.status()).lastSyncedAt).toBeUndefined();
    fail = false;
    await coordinator.syncNow("people", true);
    expect((await store.status()).syncError).toBeTruthy();
    expect((await store.status()).lastSyncedAt).toBeUndefined();
    await coordinator.syncNow();
    // A queued outbox notification can start a background pass just after
    // the foreground promise resolves. Check the final idle state.
    await vi.waitFor(async () => {
      const status = await store.status();
      expect(status.syncing).toBe(false);
      expect(status.syncError).toBeUndefined();
      expect(status.pending).toBe(0);
      expect(status.lastSyncedAt).toEqual(expect.any(Number));
    });
    const status = await store.status();
    const reopened = await openLocalStore(store.scope);
    try {
      expect((await reopened.status()).lastSyncedAt).toBe(status.lastSyncedAt);
    } finally {
      reopened.close();
    }
  } finally {
    release();
    coordinator.stop();
    if (original) Object.defineProperty(navigator, "locks", original);
    else Reflect.deleteProperty(navigator, "locks");
  }
});

it.each(["background", "cached opening"])(
  "yields a %s pull to a new write and resumes from the committed cursor",
  async (mode) => {
    store = await openLocalStore(crypto.randomUUID());
    const original = Object.getOwnPropertyDescriptor(navigator, "locks");
    let chain = Promise.resolve();
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (
          _name: string,
          _options: unknown,
          callback: (lock: object) => Promise<void>,
        ) => {
          const next = chain.then(() => callback({}));
          chain = next.catch(() => undefined);
          return next;
        },
      },
    });
    const collections = ["archive", "people"].map((name) => ({
      name,
      object: { config: { fields: {} } } as never,
      capability: "read-write" as const,
      schemaVersion: 1,
    }));
    await store.refreshManifest(collections);
    await store.applyPull("people", {
      documents: [],
      cursor: "current",
      hasMore: false,
    });
    const { createSyncCoordinator } = await import("./sync");
    let releaseRead!: () => void;
    const reading = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    let finish!: () => void;
    const resumed = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const events: string[] = [];
    const coordinator = createSyncCoordinator(store, async (path, init) => {
      if (path.endsWith("manifest")) return Response.json({ collections });
      if (path.includes("push/people")) {
        events.push("push");
        return Response.json({
          data: { id: "draft", name: "Edited", _version: 1 },
        });
      }
      if (path.includes("pull/archive")) {
        if (!path.includes("cursor="))
          return Response.json({
            documents: [],
            cursor: "checkpoint",
            hasMore: true,
          });
        expect(path).toContain("cursor=checkpoint");
        if (!events.length) {
          events.push("pull");
          releaseRead();
          return new Promise<Response>((_, reject) =>
            init?.signal?.addEventListener(
              "abort",
              () => {
                events.push("aborted");
                reject(new DOMException("Aborted", "AbortError"));
              },
              { once: true },
            ),
          );
        }
        events.push("resumed");
        finish();
      }
      return Response.json({ documents: [], cursor: "done", hasMore: false });
    });
    try {
      coordinator.start();
      const checked = vi.fn(async () => undefined);
      const verification =
        mode === "cached opening"
          ? coordinator
              .syncNow(undefined, true, checked)
              .catch((error) => error)
          : undefined;
      await reading;
      if (verification) expect(checked).toHaveBeenCalledOnce();
      await store.mutate("people", "create", "draft", { name: "Edited" });
      await resumed;
      if (verification)
        expect(await verification).toMatchObject({ name: "AbortError" });
      expect(events).toEqual(["pull", "aborted", "push", "resumed"]);
      expect(await store.db.outbox.count()).toBe(0);
      expect((await store.get("people", "draft"))?._version).toBe(1);
    } finally {
      coordinator.stop();
      await chain;
      if (original) Object.defineProperty(navigator, "locks", original);
      else Reflect.deleteProperty(navigator, "locks");
    }
  },
);

it("waits for a push receipt before yielding to an explicit collection read", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const original = Object.getOwnPropertyDescriptor(navigator, "locks");
  const collections = ["people", "archive"].map((name) => ({
    name,
    object: { config: { fields: {} } } as never,
    capability: "read-write" as const,
    schemaVersion: 1,
  }));
  await store.refreshManifest(collections);
  await store.mutate("people", "create", "new", { name: "Queued" });
  let release!: () => void, requested!: () => void, sending!: () => void;
  const receipt = new Promise<void>((resolve) => {
    release = resolve;
  });
  const waiting = new Promise<void>((resolve) => {
    requested = resolve;
  });
  const pushing = new Promise<void>((resolve) => {
    sending = resolve;
  });
  let chain = Promise.resolve();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (
        _name: string,
        options: { ifAvailable?: boolean },
        callback: (lock: object) => Promise<void>,
      ) => {
        if (!options.ifAvailable) requested();
        const next = chain.then(() => callback({}));
        chain = next.catch(() => undefined);
        return next;
      },
    },
  });
  const { createSyncCoordinator } = await import("./sync");
  const events: string[] = [];
  let signal: AbortSignal | undefined;
  const coordinator = createSyncCoordinator(store, async (path, init) => {
    if (path.endsWith("/manifest")) return Response.json({ collections });
    if (path.includes("/push/")) {
      events.push("push");
      signal = init?.signal ?? undefined;
      sending();
      await receipt;
      events.push("receipt");
      return Response.json({
        data: { id: "new", name: "Queued", _version: 1 },
      });
    }
    events.push(path.split("/pull/")[1].split("?")[0]);
    return Response.json({ documents: [], cursor: "next", hasMore: false });
  });
  try {
    coordinator.start();
    await pushing;
    const opening = coordinator.syncNow("archive");
    await waiting;
    expect(signal?.aborted).toBe(false);
    release();
    await opening;
    expect(events.slice(0, 3)).toEqual(["push", "receipt", "archive"]);
    expect(await store.db.outbox.count()).toBe(0);
    expect((await store.get("people", "new"))?._version).toBe(1);
  } finally {
    release();
    coordinator.stop();
    await chain;
    if (original) Object.defineProperty(navigator, "locks", original);
    else Reflect.deleteProperty(navigator, "locks");
  }
});

it("shortens only initial automatic pulls during local edits and resumes from the same cursor", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const collection = {
    name: "people",
    object: { config: { fields: {} } } as never,
    capability: "read-write" as const,
    schemaVersion: 1,
    latestSequence: 100,
  };
  let now = 100;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const requests: string[] = [];
  const network = async (path: string) => {
    if (path.endsWith("/manifest"))
      return Response.json({ collections: [collection] });
    requests.push(path);
    if (requests.length === 1) store.noteRecordEdit();
    if (requests.length === 2) now += 2000;
    return Response.json({
      documents: [],
      cursor: String(requests.length),
      hasMore: requests.length < 3,
    });
  };
  try {
    await syncOnce(store, network);
    expect(requests).toEqual([
      "/api/local-sync/pull/people?limit=250",
      "/api/local-sync/pull/people?limit=50&cursor=1",
      "/api/local-sync/pull/people?limit=250&cursor=2",
    ]);
    store.noteRecordEdit();
    await syncOnce(store, network, undefined, "people");
    expect(requests.at(-1)).toBe(
      "/api/local-sync/pull/people?limit=250&cursor=3",
    );
    await syncOnce(store, network);
    expect(requests.at(-1)).toBe(
      "/api/local-sync/pull/people?limit=250&cursor=4",
    );
    await store.db.syncState.update("people", { hydrated: false });
    await syncOnce(store, network, undefined, "people");
    expect(requests.at(-1)).toBe(
      "/api/local-sync/pull/people?limit=250&cursor=5",
    );
  } finally {
    clock.mockRestore();
  }
});

it("checks a current workspace without per-collection outbox and cursor transactions", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const collections = Array.from({ length: 100 }, (_, i) => ({
    name: "items_" + i,
    object: { config: { fields: {} } } as never,
    capability: "read-write" as const,
    schemaVersion: 1,
    latestSequence: 42,
  }));
  const cursor = btoa(JSON.stringify({ sequence: 42 }));
  await store.refreshManifest(collections);
  await store.db.syncState.bulkPut(
    collections.map(({ name }) => ({
      collection: name,
      hydrated: true,
      cursor,
    })),
  );
  const queueReads = vi.spyOn(store.db.outbox, "where");
  const cursorReads = vi.spyOn(store.db.syncState, "get");
  const transport = vi.fn(async (path: string) => {
    if (path.endsWith("/manifest")) return Response.json({ collections });
    throw new Error("Unexpected pull");
  });
  await syncOnce(store, transport);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(queueReads).not.toHaveBeenCalled();
  expect(
    cursorReads.mock.calls.filter(([key]) => String(key).startsWith("items_")),
  ).toHaveLength(0);
});

it("reads only queued collections within a large current catalog", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const collections = Array.from({ length: 100 }, (_, i) => ({
    name: "items_" + i,
    object: { config: { fields: {} } } as never,
    capability: "read-write" as const,
    schemaVersion: 1,
    latestSequence: 42,
  }));
  const cursor = btoa(JSON.stringify({ sequence: 42 }));
  await store.refreshManifest(collections);
  await store.db.syncState.bulkPut(
    collections.map(({ name }) => ({
      collection: name,
      hydrated: true,
      cursor,
    })),
  );
  await store.mutate("items_50", "create", "draft", { name: "One" });
  const where = vi.spyOn(store.db.outbox, "where");
  const calls: string[] = [];
  await syncOnce(store, async (path) => {
    calls.push(path);
    if (path.endsWith("/manifest")) return Response.json({ collections });
    if (path.includes("/push/"))
      return Response.json({ data: { id: "draft", name: "One", _version: 1 } });
    return Response.json({ documents: [], cursor, hasMore: false });
  });
  expect(
    where.mock.calls.filter(([key]) => String(key) === "collection"),
  ).toHaveLength(1);
  expect(calls).toEqual([
    "/api/local-sync/manifest",
    "/api/local-sync/push/items_50",
    expect.stringContaining("/api/local-sync/pull/items_50?"),
  ]);
  expect(await store.db.outbox.count()).toBe(0);
});

it("pulls only missing, partial or stale collections from a mixed workspace", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const collections = ["current", "partial", "missing", "stale", "remote"].map(
    (name) => ({
      name,
      object: { config: { fields: {} } } as never,
      capability:
        name === "remote" ? ("remote" as const) : ("read-write" as const),
      schemaVersion: 1,
      latestSequence: 42,
    }),
  );
  await store.refreshManifest(collections);
  const cursor = (sequence: number) => btoa(JSON.stringify({ sequence }));
  await store.db.syncState.bulkPut([
    { collection: "current", hydrated: true, cursor: cursor(42) },
    { collection: "partial", hydrated: false, cursor: cursor(42) },
    { collection: "stale", hydrated: true, cursor: cursor(41) },
  ]);
  const pulls: string[] = [];
  const network = async (path: string) => {
    if (path.endsWith("/manifest")) return Response.json({ collections });
    pulls.push(path);
    return Response.json({ documents: [], hasMore: false, cursor: cursor(42) });
  };
  await syncOnce(store, network);
  await syncOnce(store, network);
  expect(pulls).toEqual([
    `/api/local-sync/pull/partial?limit=250&cursor=${encodeURIComponent(cursor(42))}`,
    "/api/local-sync/pull/missing?limit=250",
    `/api/local-sync/pull/stale?limit=250&cursor=${encodeURIComponent(cursor(41))}`,
  ]);
});

it("pushes an edit committed during a foreground refresh as soon as its lock is free", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const definition = {
    name: "people",
    object: { config: { fields: {} } } as never,
    capability: "read-write" as const,
    schemaVersion: 1,
    latestSequence: 2,
  };
  await store.refreshManifest([definition]);
  await store.applyPull("people", {
    documents: [],
    cursor: "first",
    hasMore: false,
  });
  const original = Object.getOwnPropertyDescriptor(navigator, "locks");
  let locked = false;
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (
        _key: string,
        _options: unknown,
        callback: (lock: object) => Promise<void>,
      ) => {
        expect(locked).toBe(false);
        locked = true;
        try {
          await callback({});
        } finally {
          locked = false;
        }
      },
    },
  });
  const { createSyncCoordinator } = await import("./sync");
  let reading!: () => void;
  const started = new Promise<void>((resolve) => {
    reading = resolve;
  });
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  let pulls = 0;
  const pushes: string[] = [];
  const coordinator = createSyncCoordinator(store, async (path, init) => {
    if (path.endsWith("/manifest"))
      return Response.json({ collections: [definition] });
    if (path.includes("/push/")) {
      pushes.push(JSON.parse(String(init?.body)).mutationId);
      return Response.json({
        data: { id: "new", name: "During refresh", _version: 1 },
      });
    }
    if (++pulls === 1) {
      reading();
      await barrier;
    }
    return Response.json({ documents: [], cursor: "next", hasMore: false });
  });
  try {
    coordinator.start();
    const refresh = coordinator.syncNow(undefined, true);
    await started;
    const { mutationId } = await store.mutateWithReceipt(
      "people",
      "create",
      "new",
      { name: "During refresh" },
    );
    coordinator.requestSync();
    // Let the immediate wake-up run while the foreground pull owns the lock.
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(pushes).toEqual([]);
    release();
    await refresh;
    await vi.waitFor(async () => {
      expect(pushes).toEqual([mutationId]);
      expect(await store.db.outbox.count()).toBe(0);
      expect(locked).toBe(false);
    });
  } finally {
    release();
    coordinator.stop();
    if (original) Object.defineProperty(navigator, "locks", original);
    else Reflect.deleteProperty(navigator, "locks");
  }
});

it.each(["online event", "missed event", "health check"])(
  "defers background work offline and wakes the pending queue after a %s",
  async (recovery) => {
    store = await openLocalStore(crypto.randomUUID());
    const collection = {
      name: "people",
      object: { config: { fields: {} } } as never,
      capability: "read-write" as const,
      schemaVersion: 1,
    };
    await store.refreshManifest([collection]);
    await store.mutate("people", "create", "a", { name: "While offline" });
    const original = Object.getOwnPropertyDescriptor(navigator, "locks");
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const probe = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new TypeError("Failed to fetch"));
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: async (
          _: string,
          _options: unknown,
          run: (lock: object) => Promise<void>,
        ) => run({}),
      },
    });
    const network = vi.fn(async (path: string) => {
      if (path.endsWith("/manifest"))
        return Response.json({ collections: [collection] });
      if (path.includes("/push/"))
        return Response.json({
          data: { id: "a", name: "While offline", _version: 1 },
        });
      return Response.json({ documents: [], hasMore: false, cursor: "done" });
    });
    const { createSyncCoordinator } = await import("./sync");
    const coordinator = createSyncCoordinator(store, network);
    try {
      coordinator.start();
      coordinator.requestSync();
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(network).not.toHaveBeenCalled();
      expect(await store.status()).toMatchObject({
        pending: 1,
        syncing: false,
      });
      expect((await store.status()).syncError).toBeUndefined();
      if (recovery === "health check") {
        probe.mockResolvedValueOnce(new Response(null, { status: 200 }));
        window.dispatchEvent(new Event("focus"));
      } else {
        online.mockReturnValue(true);
        if (recovery === "online event")
          window.dispatchEvent(new Event("online"));
        else coordinator.requestSync();
      }
      await vi.waitFor(async () => {
        expect(await store.status()).toMatchObject({
          pending: 0,
          syncing: false,
        });
      });
      expect(
        network.mock.calls.filter(([path]) => path.includes("/push/")),
      ).toHaveLength(1);
    } finally {
      coordinator.stop();
      online.mockRestore();
      probe.mockRestore();
      if (original) Object.defineProperty(navigator, "locks", original);
      else Reflect.deleteProperty(navigator, "locks");
    }
  },
);
