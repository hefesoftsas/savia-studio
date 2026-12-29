import "fake-indexeddb/auto";
import { afterEach, expect, it } from "vitest";
import { openLocalStore, type LocalStore } from "./store";
import { syncOnce } from "./sync";
import type { CollectionManifest } from "./contracts";

function barrier() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let store: LocalStore;
afterEach(async () => {
  await store?.destroy();
});
const people: CollectionManifest = {
  name: "people",
  object: { config: { fields: { name: { type: "Textbox" } } } } as never,
  capability: "read-write",
  schemaVersion: 1,
};
const manifest = (revision?: number) =>
  Response.json({
    collections: [people],
    principalId: "reader",
    ...(revision === undefined
      ? {}
      : { policyRevision: revision, policyScope: "tenant:9" }),
  });
const page = (name: string, cursor: string) => ({
  documents: [{ id: "row", name, _version: 1, created_at: "", updated_at: "" }],
  cursor,
  hasMore: false,
});

it.each([
  "blocked",
  "resumed",
  "remote",
  "removed",
  "policy",
  "schema",
  "cursor",
] as const)(
  "discards a pull that arrives after the replica has changed (%s)",
  async (mode) => {
    store = await openLocalStore(crypto.randomUUID());
    const reached = barrier();
    const release = barrier();
    const scoped = mode === "policy";
    const pending = syncOnce(
      store,
      async (path) => {
        if (path.endsWith("/manifest")) return manifest(scoped ? 1 : undefined);
        reached.resolve();
        await release.promise;
        return Response.json(page("Old value", "old"));
      },
      "reader",
    );
    await reached.promise;
    if (mode === "blocked" || mode === "resumed") {
      await store.blockAuthorization("revoked");
      if (mode === "resumed") {
        await store.resumeAuthorization();
        await store.refreshManifest([people]);
      }
    } else if (mode === "policy") {
      await store.acceptPolicy(JSON.stringify(["reader", "tenant:9", 2]));
      await store.refreshManifest([people]);
    } else if (mode === "remote") {
      await store.refreshManifest([{ ...people, capability: "remote" }]);
    } else if (mode === "removed") {
      await store.refreshManifest([]);
    } else if (mode === "schema") {
      await store.refreshManifest([{ ...people, schemaVersion: 2 }]);
    } else {
      await store.applyPull("people", page("Newer value", "new"));
    }
    release.resolve();
    await expect(pending).rejects.toThrow(/changed|revoked/i);
    expect((await store.get("people", "row"))?.name).toBe(
      mode === "cursor" ? "Newer value" : undefined,
    );
    expect((await store.db.syncState.get("people"))?.cursor).toBe(
      mode === "cursor" ? "new" : undefined,
    );
  },
);

it.each(["blocked", "policy", "resumed"] as const)(
  "rejects a delayed manifest after a %s change",
  async (mode) => {
    store = await openLocalStore(crypto.randomUUID());
    const reached = barrier();
    const release = barrier();
    const pending = syncOnce(
      store,
      async (path) => {
        if (!path.endsWith("/manifest")) throw new Error("unexpected pull");
        reached.resolve();
        await release.promise;
        return manifest(1);
      },
      "reader",
    );
    await reached.promise;
    if (mode === "policy") await store.acceptPolicy("new-policy");
    else {
      await store.blockAuthorization("revoked");
      if (mode === "resumed") await store.resumeAuthorization();
    }
    release.resolve();
    await expect(pending).rejects.toThrow(/changed|revoked/i);
    expect(await store.db.collections.count()).toBe(0);
    expect((await store.db.syncState.get("$policy"))?.policyIdentity).toBe(
      mode === "policy" ? "new-policy" : undefined,
    );
    expect(await store.authorizationError()).toBe(
      mode === "blocked" ? "revoked" : undefined,
    );
  },
);

it("ignores a late denial after a newer policy has already synchronized", async () => {
  store = await openLocalStore(crypto.randomUUID());
  const reached = barrier();
  const release = barrier();
  const pending = syncOnce(
    store,
    async (path) => {
      if (path.endsWith("/manifest")) return manifest(1);
      reached.resolve();
      await release.promise;
      return new Response(null, { status: 403 });
    },
    "reader",
  );
  await reached.promise;
  await syncOnce(
    store,
    async (path) =>
      path.endsWith("/manifest")
        ? manifest(2)
        : Response.json(page("Current", "new")),
    "reader",
  );
  release.resolve();
  await expect(pending).rejects.toThrow(/changed/i);
  expect(await store.authorizationError()).toBeUndefined();
  expect((await store.get("people", "row"))?.name).toBe("Current");
  expect((await store.db.syncState.get("people"))?.cursor).toBe("new");
});

it("keeps edits submitted while a valid download is in flight", async () => {
  store = await openLocalStore(crypto.randomUUID());
  await store.refreshManifest([people]);
  await store.applyPull("people", page("Before", "before"));
  const reached = barrier();
  const release = barrier();
  const pending = syncOnce(
    store,
    async (path) => {
      if (path.endsWith("/manifest")) return manifest();
      reached.resolve();
      await release.promise;
      return Response.json(page("Incoming", "next"));
    },
    "reader",
    "people",
  );
  await reached.promise;
  await store.mutate("people", "update", "row", { name: "My edit" });
  release.resolve();
  await pending;
  expect((await store.get("people", "row"))?.name).toBe("My edit");
  expect((await store.status()).pending).toBe(1);
  expect((await store.db.syncState.get("people"))?.cursor).toBe("next");
});

it.each([
  { hasMore: undefined },
  { hasMore: 0 },
  { cursor: "" },
  { documents: null },
  { documents: [{ id: "row", _version: 0 }] },
  { documents: [{ id: null }] },
  { removedIds: "row" },
  { removedIds: [null] },
  { reset: "false" },
])(
  "keeps the last good snapshot on an invalid reset page %j",
  async (change) => {
    store = await openLocalStore(crypto.randomUUID());
    await store.refreshManifest([people]);
    await store.applyPull("people", page("Current", "good"));
    await expect(
      syncOnce(
        store,
        async (path) =>
          path.endsWith("/manifest")
            ? manifest()
            : Response.json({
                ...page("Invalid", "bad"),
                reset: true,
                ...change,
              }),
        "reader",
        "people",
      ),
    ).rejects.toThrow(/Invalid local sync page/);
    expect((await store.get("people", "row"))?.name).toBe("Current");
    expect((await store.db.syncState.get("people"))?.cursor).toBe("good");
  },
);

it.each([
  { collections: [people, people] },
  { collections: [{ ...people, capability: "unavailable" }] },
  { collections: [{ ...people, schemaVersion: 0 }] },
  { collections: [], policyRevision: -1 },
])(
  "rejects an invalid catalog before applying policy changes %j",
  async (change) => {
    store = await openLocalStore(crypto.randomUUID());
    await store.refreshManifest([people]);
    await store.applyPull("people", page("Current", "good"));
    await expect(
      syncOnce(
        store,
        async () =>
          Response.json({
            principalId: "reader",
            policyRevision: 2,
            ...change,
          }),
        "reader",
      ),
    ).rejects.toThrow(/Invalid local sync/);
    expect((await store.get("people", "row"))?.name).toBe("Current");
    expect(await store.db.syncState.get("$policy")).toBeUndefined();
  },
);

it.each([undefined, 0, -1, 1.5, "2"])(
  "retains the pending write when the server acknowledges version %s",
  async (version) => {
    store = await openLocalStore(crypto.randomUUID());
    await store.refreshManifest([people]);
    await store.mutate("people", "create", "row", { name: "My edit" });
    const queued = await store.db.outbox.toArray();
    await expect(
      syncOnce(
        store,
        async (path) =>
          path.endsWith("/manifest")
            ? manifest()
            : Response.json({ data: { id: "row", _version: version } }),
        "reader",
      ),
    ).rejects.toThrow("Invalid record acknowledgement");
    expect(await store.db.outbox.toArray()).toEqual(queued);
    expect((await store.get("people", "row"))?.name).toBe("My edit");
  },
);
