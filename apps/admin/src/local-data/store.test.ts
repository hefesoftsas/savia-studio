import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openLocalStore, type LocalStore } from "./store";
const stores: LocalStore[] = [];
async function open(scope: string = crypto.randomUUID()) {
  const s = await openLocalStore(scope);
  stores.push(s);
  await s.refreshManifest([
    {
      name: "people",
      object: { config: { fields: {} } } as never,
      capability: "read-write",
      schemaVersion: 1,
    },
  ]);
  return s;
}
afterEach(async () => {
  for (const s of stores.splice(0)) await s.destroy();
});
const doc = (id: string, name: string, version = 1) => ({
  id,
  name,
  _version: version,
  created_at: "",
  updated_at: "",
});
describe("durable collection store", () => {
  it("invalidates a reset that only removes rows without reading unrelated drafts", async () => {
    const store = await open();
    await store.applyPull("people", {
      documents: [doc("a", "Visible")],
      cursor: "1",
      hasMore: false,
    });
    const previous = await store.db.syncState.get("people");
    await store.db.outbox.add({
      mutationId: "another-collection",
      collection: "tasks",
      id: "a",
      action: "update",
      sequence: 1,
      state: "pending",
      data: { name: "Draft" },
    });
    const read = vi.fn((value) => value);
    store.db.outbox.hook("reading", read);
    await store.applyPull("people", {
      removedIds: ["a"],
      documents: [],
      cursor: "2",
      hasMore: false,
      reset: true,
    });
    expect(read).not.toHaveBeenCalled();
    expect(await store.get("people", "a")).toBeUndefined();
    expect((await store.db.syncState.get("people"))?.dataRevision).not.toEqual(
      previous?.dataRevision,
    );
    expect(await store.db.outbox.count()).toBe(1);
  });
  it("persists records and mutation identities across reload and isolates scopes", async () => {
    const a = await open();
    await a.mutate("people", "create", "a", { name: "Local" });
    const mutation = await a.db.outbox.toArray();
    a.close();
    const reopened = await open(a.scope);
    expect((await reopened.get("people", "a"))?.name).toBe("Local");
    expect(await reopened.db.outbox.toArray()).toEqual(mutation);
    expect(await (await open()).get("people", "a")).toBeUndefined();
  });
  it("writes document and outbox atomically", async () => {
    const s = await open();
    s.db.outbox.hook("creating", () => {
      throw new Error("disk full");
    });
    await expect(
      s.mutate("people", "create", "a", { name: "Lost" }),
    ).rejects.toThrow("disk full");
    expect(await s.get("people", "a")).toBeUndefined();
  });
  it("retains later edits after ACK and rebases their version", async () => {
    const s = await open();
    await s.mutate("people", "create", "a", { name: "First" });
    const first = (await s.db.outbox.toArray())[0]!;
    await s.mutate("people", "update", "a", { name: "Second" });
    await s.acknowledge(first, doc("a", "First", 1));
    expect((await s.get("people", "a"))?.name).toBe("Second");
    const rest = await s.db.outbox.toArray();
    expect(rest).toHaveLength(1);
    expect(rest[0]?.baseVersion).toBe(1);
  });
  it.each(["removed", "remote", "read-only"] as const)(
    "ignores stale push replies after collection access becomes %s",
    async (capability) => {
      const s = await open();
      const [person] = await s.db.collections.toArray();
      await s.mutate("people", "create", "a", { name: "Draft" });
      const [pending] = await s.db.outbox.toArray();
      await s.refreshManifest(
        capability === "removed" ? [] : [{ ...person, capability }],
      );
      const before = await s.db.outbox.toArray();
      const revision = await s.db.syncState.get("people");
      await s.rejectMutation(pending, "conflict", "Late", doc("a", "Server"));
      await s.acknowledge(pending, doc("a", "Server"));
      expect(await s.db.conflicts.count()).toBe(0);
      expect(await s.db.outbox.toArray()).toEqual(before);
      expect(await s.db.syncState.get("people")).toEqual(revision);
      expect((await s.get("people", "a"))?.name).toBe(
        capability === "read-only" ? "Draft" : undefined,
      );
      await s.refreshManifest([person]);
      expect((await s.get("people", "a"))?.name).toBe("Draft");
    },
  );
  it("keeps a confirmed conflict until it is explicitly resolved", async () => {
    const s = await open();
    await s.mutate("people", "update", "a", { name: "Mine" });
    const [pending] = await s.db.outbox.toArray();
    await s.rejectMutation(
      pending,
      "conflict",
      "Conflict",
      doc("a", "Master", 2),
    );
    await s.acknowledge(pending, doc("a", "Late"));
    await s.rejectMutation(pending, "error", "Late rejection");
    expect((await s.get("people", "a"))?.name).toBe("Mine");
    expect((await s.db.outbox.get(pending.mutationId))?.state).toBe("conflict");
    await s.db.collections.update("people", { capability: "read-only" });
    await s.acceptMaster(pending.mutationId);
    expect((await s.get("people", "a"))?.name).toBe("Master");
    expect(await s.db.outbox.count()).toBe(0);
  });
  it("does not consume drafts for mismatched server record ids", async () => {
    const s = await open();
    await s.mutate("people", "create", "a", { name: "Draft" });
    const [pending] = await s.db.outbox.toArray();
    await expect(s.acknowledge(pending, doc("b", "Other"))).rejects.toThrow(
      "Invalid record acknowledgement",
    );
    await expect(
      s.rejectMutation(pending, "conflict", "Conflict", doc("b", "Other")),
    ).rejects.toThrow("Invalid conflict record");
    expect(await s.db.outbox.toArray()).toEqual([pending]);
    expect(await s.get("people", "b")).toBeUndefined();
  });
  it("preserves pending overlays on pull and reset, advancing cursor atomically", async () => {
    const s = await open();
    await s.applyPull("people", {
      documents: [doc("a", "Server"), doc("b", "Old")],
      cursor: "1",
      hasMore: false,
    });
    await s.mutate("people", "update", "a", { name: "Mine" });
    await s.applyPull("people", {
      documents: [doc("a", "Other", 2)],
      cursor: "2",
      hasMore: false,
      reset: true,
    });
    expect((await s.get("people", "a"))?.name).toBe("Mine");
    expect(await s.get("people", "b")).toBeUndefined();
    expect((await s.db.syncState.get("people"))?.cursor).toBe("2");
  });
  it("keeps rejected local work and records master conflict", async () => {
    const s = await open();
    await s.mutate("people", "create", "a", { name: "Mine" });
    const m = (await s.db.outbox.toArray())[0]!;
    await s.rejectMutation(m, "conflict", "Conflict", doc("a", "Theirs"));
    expect((await s.get("people", "a"))?.name).toBe("Mine");
    expect((await s.status()).conflicts).toBe(1);
    expect((await s.db.conflicts.get(m.mutationId))?.master?.name).toBe(
      "Theirs",
    );
  });
});
it("resolves conflict using master while retaining dependent edits", async () => {
  const s = await open();
  await s.mutate("people", "create", "a", { name: "First" });
  const first = (await s.db.outbox.toArray())[0]!;
  await s.mutate("people", "update", "a", { name: "Later" });
  await s.rejectMutation(first, "conflict", "Conflict", doc("a", "Master", 4));
  await s.acceptMaster(first.mutationId);
  expect((await s.get("people", "a"))?.name).toBe("Later");
  expect((await s.db.outbox.toArray())[0]?.baseVersion).toBe(4);
  expect(await s.db.conflicts.count()).toBe(0);
});
it("retries local conflict with fresh identity and master version", async () => {
  const s = await open();
  await s.mutate("people", "update", "a", { name: "Mine" });
  const first = (await s.db.outbox.toArray())[0]!;
  await s.rejectMutation(first, "conflict", "Conflict", doc("a", "Master", 4));
  await s.retryWithLocal(first.mutationId);
  const next = (await s.db.outbox.toArray())[0]!;
  expect(next.mutationId).not.toBe(first.mutationId);
  expect(next.baseVersion).toBe(4);
  expect(next.state).toBe("pending");
  expect((await s.get("people", "a"))?.name).toBe("Mine");
});
it("retains delete queued after create acknowledgement", async () => {
  const s = await open();
  await s.mutate("people", "create", "a", { name: "First" });
  const first = (await s.db.outbox.toArray())[0]!;
  await s.mutateWithReceipt("people", "delete", "a", undefined, null);
  await s.acknowledge(first, doc("a", "First", 1));
  expect((await s.get("people", "a"))?.deleted_at).toBeTruthy();
  expect((await s.db.outbox.toArray())[0]).toMatchObject({
    action: "delete",
    baseVersion: 1,
  });
});
it("does not advance the cursor when the document transaction fails", async () => {
  const s = await open();
  await s.applyPull("people", {
    documents: [doc("a", "First")],
    cursor: "1",
    hasMore: false,
  });
  s.db.records.hook("creating", () => {
    throw new Error("disk full");
  });
  await expect(
    s.applyPull("people", {
      documents: [doc("b", "Second")],
      cursor: "2",
      hasMore: false,
    }),
  ).rejects.toThrow("disk full");
  expect((await s.db.syncState.get("people"))?.cursor).toBe("1");
});
it("keeps revoked edits as errors and rejects writes without permission", async () => {
  const s = await open();
  await s.mutate("people", "create", "a", { name: "Mine" });
  await s.refreshManifest([]);
  expect((await s.status()).errors).toBe(1);
  expect((await s.db.outbox.toArray())[0]?.data?.name).toBe("Mine");
  expect(await s.get("people", "a")).toBeUndefined();
  await expect(s.mutate("people", "create", "b", {})).rejects.toThrow(
    "not writable",
  );
});
it("accepts a missing server record without silently dropping a dependent edit", async () => {
  const s = await open();
  await s.mutate("people", "update", "a", { name: "First" });
  const first = (await s.db.outbox.toArray())[0]!;
  await s.mutate("people", "update", "a", { name: "Later" });
  await s.rejectMutation(first, "conflict", "Missing", null);
  await s.acceptMaster(first.mutationId);
  expect((await s.get("people", "a"))?.name).toBe("Later");
  expect((await s.status()).conflicts).toBe(1);
  const next = (await s.db.outbox.toArray())[0]!;
  await s.retryWithLocal(next.mutationId);
  expect((await s.db.outbox.toArray())[0]?.action).toBe("create");
});
it("discards a rejected update and replays later edits over its before image", async () => {
  const s = await open();
  await s.applyPull("people", {
    documents: [{ ...doc("a", "Server"), phone: "old" }],
    cursor: "1",
    hasMore: false,
  });
  await s.mutate("people", "update", "a", { name: "Rejected" });
  const first = (await s.db.outbox.toArray())[0]!;
  await s.mutate("people", "update", "a", { phone: "new" });
  await s.rejectMutation(first, "error", "Invalid name");
  await s.discardMutation(first.mutationId);
  expect((await s.get("people", "a"))?.name).toBe("Server");
  expect((await s.get("people", "a"))?.phone).toBe("new");
  expect((await s.status()).pending).toBe(1);
});
it("retries corrected terminal errors with a new identity and retains later edits", async () => {
  const s = await open();
  await s.mutate("people", "create", "a", { name: "Bad" });
  const first = (await s.db.outbox.toArray())[0]!;
  await s.mutate("people", "update", "a", { phone: "new" });
  await s.rejectMutation(first, "error", "Invalid name");
  await s.retryMutation(first.mutationId, { name: "Good" });
  const all = await s.db.outbox.orderBy("sequence").toArray();
  expect(all[0]?.mutationId).not.toBe(first.mutationId);
  expect(all[0]?.data?.name).toBe("Good");
  expect((await s.get("people", "a"))?.phone).toBe("new");
  expect((await s.get("people", "a"))?.name).toBe("Good");
});
it("blocks dependent edits after discarding their rejected create", async () => {
  const s = await open();
  await s.mutate("people", "create", "a", { name: "Bad" });
  const first = (await s.db.outbox.toArray())[0]!;
  await s.mutate("people", "update", "a", { phone: "Kept" });
  await s.rejectMutation(first, "error", "Invalid");
  await s.discardMutation(first.mutationId);
  expect((await s.get("people", "a"))?.phone).toBe("Kept");
  const next = (await s.db.outbox.toArray())[0]!;
  expect(next.state).toBe("error");
  await s.retryMutation(next.mutationId, { name: "Corrected" });
  const retried = (await s.db.outbox.toArray())[0]!;
  expect(retried.action).toBe("create");
  expect(retried.data).toEqual({ phone: "Kept", name: "Corrected" });
});
it("restores retained drafts only after a new authenticated manifest grants access", async () => {
  const s = await open();
  await s.mutate("people", "create", "a", { name: "Private" });
  const manifest = await s.db.collections.toArray();
  await s.blockAuthorization("HTTP 403");
  expect(await s.get("people", "a")).toBeUndefined();
  await s.resumeAuthorization();
  await s.refreshManifest(manifest);
  expect((await s.get("people", "a"))?.name).toBe("Private");
  const first = (await s.db.outbox.toArray())[0]!;
  expect(first.state).toBe("error");
  await s.retryMutation(first.mutationId, { name: "Corrected" });
  await s.refreshManifest(manifest);
  expect((await s.get("people", "a"))?.name).toBe("Corrected");
});
it("requires explicit server restore rather than repeatedly retrying a tombstoned master", async () => {
  const s = await open();
  await s.mutate("people", "update", "a", { name: "Mine" });
  const mutation = (await s.db.outbox.toArray())[0]!;
  await s.rejectMutation(mutation, "conflict", "Deleted", {
    ...doc("a", "Server", 4),
    deleted_at: "2026-01-01",
  });
  await expect(s.retryWithLocal(mutation.mutationId)).rejects.toThrow(
    "restore",
  );
  expect((await s.status()).conflicts).toBe(1);
  expect((await s.get("people", "a"))?.name).toBe("Mine");
});
it("reindexes missing field values when collection schema changes", async () => {
  const s = await open();
  await s.applyPull("people", {
    documents: [doc("a", "Server")],
    cursor: "1",
    hasMore: false,
  });
  const before = (await s.db.records.get(["people", "a"]))!;
  await s.refreshManifest([
    {
      name: "people",
      object: { config: { fields: { new_field: { type: "text" } } } } as never,
      capability: "read-write",
      schemaVersion: 2,
    },
  ]);
  const after = (await s.db.records.get(["people", "a"]))!;
  expect(after.sortKeys!.length).toBeGreaterThan(before.sortKeys!.length);
});

it("updates visual metadata without rewriting records or advancing the replica revision", async () => {
  const s = await open();
  const manifest = {
    name: "people",
    object: {
      config: { fields: { name: { type: "Textbox", label: "Name" } } },
    } as never,
    capability: "read-write" as const,
    schemaVersion: 1,
  };
  await s.refreshManifest([manifest]);
  await s.applyPull("people", {
    documents: [doc("a", "Server")],
    cursor: "cursor-1",
    hasMore: false,
  });
  await s.mutate("people", "update", "a", { name: "Draft" }, 1);
  const row = await s.db.records.get(["people", "a"]);
  const state = await s.db.syncState.get("people");
  const outbox = await s.db.outbox.toArray();
  const updated = vi.fn();
  s.db.records.hook("updating", updated);
  const changes = vi.fn();
  const unsubscribe = s.subscribeQueryChanges(changes);
  try {
    await vi.waitFor(() => expect(changes).toHaveBeenCalled());
    changes.mockClear();
    const next = {
      ...manifest,
      schemaVersion: 2,
      object: {
        config: { fields: { name: { type: "Textbox", label: "Full name" } } },
      } as never,
    };
    await s.refreshManifest([next]);
    await vi.waitFor(() =>
      expect(changes).toHaveBeenCalledWith(
        expect.objectContaining({ metadataChanged: true }),
      ),
    );
    expect(updated).not.toHaveBeenCalled();
    expect(await s.db.records.get(["people", "a"])).toEqual(row);
    expect(await s.db.syncState.get("people")).toEqual(state);
    expect(await s.db.outbox.toArray()).toEqual(outbox);
    expect(await s.db.collections.get("people")).toEqual(next);
  } finally {
    unsubscribe();
  }
});

it("reindexes relation keys when their membership changes at the same schema version", async () => {
  const s = await open();
  const manifest = {
    name: "people",
    object: {
      config: { fields: { groups: { type: "Lookup", config: {} } } },
    } as never,
    capability: "read-write" as const,
    schemaVersion: 1,
  };
  await s.refreshManifest([manifest]);
  await s.applyPull("people", {
    documents: [{ ...doc("a", "Server"), groups: ["g1", "g2"] }],
    cursor: "cursor-1",
    hasMore: false,
  });
  const before = await s.db.syncState.get("people");
  const next = {
    ...manifest,
    object: {
      config: {
        fields: { groups: { type: "Lookup", config: { relation: "groups" } } },
      },
    } as never,
  };
  await s.refreshManifest([next]);
  const row = await s.db.records.get(["people", "a"]);
  expect(
    row?.sortKeys?.filter((key) => key[1] === "groups:members"),
  ).toHaveLength(2);
  const after = await s.db.syncState.get("people");
  expect(after?.dataRevision).not.toBe(before?.dataRevision);
  expect(after?.cursor).toBe("cursor-1");
  await s.refreshManifest([manifest]);
  expect(
    (await s.db.records.get(["people", "a"]))?.sortKeys?.some(
      (key) => key[1] === "groups:members",
    ),
  ).toBe(false);
});

it("reindexes added and removed field names at the same schema version", async () => {
  const s = await open();
  await s.applyPull("people", {
    documents: [doc("a", "Server")],
    cursor: "cursor-1",
    hasMore: false,
  });
  const manifest = (fields: Record<string, unknown>) => ({
    name: "people",
    object: { config: { fields } } as never,
    capability: "read-write" as const,
    schemaVersion: 1,
  });
  await s.refreshManifest([manifest({ added: { type: "Textbox" } })]);
  const keys = (await s.db.records.get(["people", "a"]))!.sortKeys!;
  expect(keys.some((key) => key[1] === "added:ASC:active")).toBe(true);
  const revision = (await s.db.syncState.get("people"))?.dataRevision;
  await s.refreshManifest([manifest({})]);
  expect(
    (await s.db.records.get(["people", "a"]))!.sortKeys!.some(
      (key) => key[1] === "added:ASC:active",
    ),
  ).toBe(false);
  expect((await s.db.syncState.get("people"))?.dataRevision).not.toBe(revision);
});

describe("collection query changes", () => {
  it("publishes a first catalog without refetching the server page before hydration", async () => {
    const s = await openLocalStore(crypto.randomUUID());
    stores.push(s);
    const definition = {
      name: "people",
      object: { config: { fields: {} } } as never,
      capability: "read-write" as const,
      schemaVersion: 1,
    };
    const changes = vi.fn();
    const unsubscribe = s.subscribeQueryChanges(changes);
    try {
      await vi.waitFor(() => expect(changes).toHaveBeenCalledOnce());
      changes.mockClear();
      await s.refreshManifest([definition]);
      await vi.waitFor(() =>
        expect(changes).toHaveBeenLastCalledWith({
          current: new Set(["people"]),
          changed: new Set(),
          metadataChanged: true,
          authorizationError: undefined,
        }),
      );
      changes.mockClear();
      await s.applyPull("people", {
        documents: [],
        cursor: "empty",
        hasMore: false,
      });
      await vi.waitFor(() =>
        expect(changes).toHaveBeenLastCalledWith(
          expect.objectContaining({
            changed: new Set(["people"]),
            metadataChanged: false,
          }),
        ),
      );
      changes.mockClear();
      await s.refreshManifest([]);
      await vi.waitFor(() =>
        expect(changes).toHaveBeenLastCalledWith(
          expect.objectContaining({ current: new Set() }),
        ),
      );
      await s.refreshManifest([definition]);
      await vi.waitFor(() =>
        expect(changes).toHaveBeenLastCalledWith(
          expect.objectContaining({
            changed: new Set(["people"]),
            metadataChanged: true,
          }),
        ),
      );
    } finally {
      unsubscribe();
    }
  });

  it("reports same-count edits from another connection without refreshing other collections or heartbeat pulls", async () => {
    const s = await open();
    await s.refreshManifest([
      {
        name: "people",
        object: { config: { fields: {} } } as never,
        capability: "read-write",
        schemaVersion: 1,
      },
      {
        name: "policies",
        object: { config: { fields: {} } } as never,
        capability: "read-write",
        schemaVersion: 1,
      },
    ]);
    await s.applyPull("people", {
      documents: [doc("a", "Before")],
      cursor: "1",
      hasMore: false,
    });
    const changes: Array<{
      changed: Set<string>;
      current: Set<string>;
      authorizationError?: string;
    }> = [];
    const unsubscribe = s.subscribeQueryChanges((change) =>
      changes.push(change),
    );
    try {
      await vi.waitFor(() => expect(changes).toHaveLength(1));
      changes.length = 0;
      const other = await openLocalStore(s.scope);
      try {
        await other.applyPull("people", {
          documents: [doc("a", "After", 2)],
          cursor: "2",
          hasMore: false,
        });
        await vi.waitFor(() => expect(changes).toHaveLength(1));
        expect([...changes[0]!.changed]).toEqual(["people"]);
        changes.length = 0;
        await other.applyPull("people", {
          documents: [],
          cursor: "2",
          hasMore: false,
        });
        await other.db.outbox.add({
          mutationId: "error",
          collection: "people",
          id: "a",
          action: "update",
          sequence: 1,
          state: "error",
        });
        await new Promise((resolve) => setTimeout(resolve, 80));
        expect(changes).toHaveLength(0);
        await other.blockAuthorization("Session expired");
        await vi.waitFor(() =>
          expect(changes.at(-1)?.authorizationError).toBe("Session expired"),
        );
        expect(changes.at(-1)?.current.size).toBe(0);
      } finally {
        other.close();
      }
    } finally {
      unsubscribe();
    }
  });
});

it("persists a new data revision for same-count writes but not empty or protected pulls", async () => {
  const s = await open();
  const revision = async () =>
    (await s.db.syncState.get("people"))?.dataRevision;
  await s.applyPull("people", {
    documents: [doc("a", "Before")],
    cursor: "1",
    hasMore: false,
  });
  const first = await revision();
  expect(first).toEqual(expect.any(String));
  await s.applyPull("people", { documents: [], cursor: "2", hasMore: false });
  expect(await revision()).toBe(first);
  await s.applyPull("people", {
    documents: [doc("a", "After", 2)],
    cursor: "3",
    hasMore: false,
  });
  const second = await revision();
  expect(second).not.toBe(first);
  await s.mutate("people", "update", "a", { name: "Local" }, 2);
  const local = await revision();
  expect(local).not.toBe(second);
  await s.applyPull("people", {
    documents: [doc("a", "Protected", 3)],
    cursor: "4",
    hasMore: false,
  });
  expect(await revision()).toBe(local);
  expect((await s.db.syncState.get("people"))?.cursor).toBe("4");
});

it("rolls back record, outbox and data revision together when revision persistence fails", async () => {
  const s = await open();
  await s.applyPull("people", {
    documents: [doc("a", "Before")],
    cursor: "1",
    hasMore: false,
  });
  const before = (await s.db.syncState.get("people"))?.dataRevision;
  const reject = () => {
    throw new Error("Revision write failed");
  };
  s.db.syncState.hook("updating", reject);
  await expect(
    s.mutate("people", "update", "a", { name: "Unsaved" }, 1),
  ).rejects.toThrow("Revision write failed");
  s.db.syncState.hook("updating").unsubscribe(reject);
  expect((await s.get("people", "a"))?.name).toBe("Before");
  expect(await s.db.outbox.count()).toBe(0);
  expect((await s.db.syncState.get("people"))?.dataRevision).toBe(before);
});

it.each([
  "acknowledge",
  "accept-master",
  "accept-deleted",
  "discard",
  "retry",
  "reset",
  "schema",
])(
  "advances the data revision when %s changes visible records or indexes",
  async (action) => {
    const s = await open();
    await s.applyPull("people", {
      documents: [doc("a", "Server")],
      cursor: "1",
      hasMore: false,
    });
    if (!["reset", "schema"].includes(action))
      await s.mutate("people", "update", "a", { name: "Local" }, 1);
    const mutation = (await s.db.outbox.toArray())[0];
    if (action.startsWith("accept"))
      await s.rejectMutation(
        mutation,
        "conflict",
        "Conflict",
        action === "accept-deleted" ? null : doc("a", "Master", 2),
      );
    if (["discard", "retry"].includes(action))
      await s.rejectMutation(mutation, "error", "Invalid");
    const before = (await s.db.syncState.get("people"))!.dataRevision;
    if (action === "acknowledge")
      await s.acknowledge(mutation, doc("a", "Acknowledged", 2));
    if (action.startsWith("accept")) await s.acceptMaster(mutation.mutationId);
    if (action === "discard") await s.discardMutation(mutation.mutationId);
    if (action === "retry")
      await s.retryMutation(mutation.mutationId, { name: "Corrected" });
    if (action === "reset")
      await s.applyPull("people", {
        documents: [],
        cursor: "2",
        hasMore: false,
        reset: true,
      });
    if (action === "schema")
      await s.refreshManifest([
        {
          name: "people",
          object: {
            config: { fields: { added: { type: "Textbox" } } },
          } as never,
          capability: "read-write",
          schemaVersion: 2,
        },
      ]);
    const after = (await s.db.syncState.get("people"))!.dataRevision;
    expect(after).toEqual(expect.any(String));
    expect(after).not.toBe(before);
  },
);

it("removes revoked revisions and gives restored local snapshots a fresh revision", async () => {
  const s = await open();
  await s.mutate("people", "create", "a", { name: "Local" });
  const first = (await s.db.syncState.get("people"))!.dataRevision;
  await s.refreshManifest([]);
  expect(await s.db.syncState.get("people")).toBeUndefined();
  await s.refreshManifest([
    {
      name: "people",
      object: { config: { fields: {} } } as never,
      capability: "read-write",
      schemaVersion: 1,
    },
  ]);
  expect((await s.get("people", "a"))?.name).toBe("Local");
  const restored = (await s.db.syncState.get("people"))!.dataRevision;
  expect(restored).toEqual(expect.any(String));
  expect(restored).not.toBe(first);
  await s.blockAuthorization("Forbidden");
  expect(await s.db.syncState.get("people")).toBeUndefined();
});

it("adopts a legacy hydrated replica with no revision on its first empty pull", async () => {
  const s = await open();
  await s.applyPull("people", {
    documents: [doc("a", "Unchanged")],
    cursor: "legacy",
    hasMore: false,
  });
  await s.db.syncState.update("people", { dataRevision: undefined });
  const record = await s.get("people", "a");
  await s.applyPull("people", {
    documents: [],
    cursor: "legacy",
    hasMore: false,
  });
  const adopted = (await s.db.syncState.get("people"))!;
  expect(adopted.dataRevision).toEqual(expect.any(String));
  expect(adopted.hydrated).toBe(true);
  expect(await s.get("people", "a")).toEqual(record);
  await s.applyPull("people", {
    documents: [],
    cursor: "legacy",
    hasMore: false,
  });
  expect((await s.db.syncState.get("people"))?.dataRevision).toBe(
    adopted.dataRevision,
  );
});

it("batches initial snapshot writes and only refreshes reads when complete", async () => {
  const s = await open();
  const get = vi.spyOn(s.db.records, "get");
  const put = vi.spyOn(s.db.records, "bulkPut");
  const changes = vi.fn();
  const unsubscribe = s.subscribeQueryChanges(changes);
  try {
    await vi.waitFor(() => expect(changes).toHaveBeenCalledOnce());
    changes.mockClear();
    await s.applyPull("people", {
      documents: Array.from({ length: 250 }, (_, i) =>
        doc(String(i), "Person " + i),
      ),
      cursor: "1",
      hasMore: true,
    });
    expect(get).not.toHaveBeenCalled();
    expect(put.mock.calls.map(([rows]) => rows.length)).toEqual([
      50, 50, 50, 50, 50,
    ]);
    expect(await s.db.records.count()).toBe(250);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(changes).not.toHaveBeenCalled();
    await s.applyPull("people", {
      documents: [doc("1", "Latest", 2)],
      cursor: "2",
      hasMore: false,
    });
    await vi.waitFor(() => expect(changes).toHaveBeenCalledOnce());
    expect((await s.get("people", "1"))?.name).toBe("Latest");
    expect((await s.db.syncState.get("people"))?.hydrated).toBe(true);
  } finally {
    unsubscribe();
  }
});

it("batches a pull disjoint from pending edits without losing those edits", async () => {
  const s = await open();
  await s.mutate("people", "create", "mine", { name: "Draft" });
  const pending = await s.db.outbox.toArray();
  const bulk = vi.spyOn(s.db.records, "bulkPut");
  const read = vi.spyOn(s.db.records, "get");
  const documents = Array.from({ length: 250 }, (_, i) =>
    doc(String(i), "From server"),
  );
  await s.applyPull("people", { documents, cursor: "first", hasMore: true });
  expect(bulk).toHaveBeenCalledTimes(5);
  expect(read).not.toHaveBeenCalled();
  expect(await s.get("people", "mine")).toMatchObject({ name: "Draft" });
  expect(await s.db.outbox.toArray()).toEqual(pending);
  expect(await s.get("people", "249")).toEqual(documents[249]);
  expect(await s.db.syncState.get("people")).toMatchObject({
    cursor: "first",
    hydrated: false,
  });
  await s.applyPull("people", {
    documents: [doc("mine", "Other")],
    cursor: "next",
    hasMore: false,
  });
  expect(bulk).toHaveBeenCalledTimes(5);
  expect(await s.get("people", "mine")).toMatchObject({ name: "Draft" });
});

it("batches mixed pulls while retaining pending overlays", async () => {
  const s = await open();
  await s.applyPull("people", {
    documents: [doc("42", "Original")],
    cursor: "old",
    hasMore: false,
  });
  await s.mutate("people", "update", "42", { name: "Local" });
  const pending = await s.db.outbox.toArray();
  const bulk = vi.spyOn(s.db.records, "bulkPut");
  const read = vi.spyOn(s.db.records, "get");
  const metadata = vi.spyOn(s.db.collections, "get");
  const documents = Array.from({ length: 250 }, (_, i) =>
    doc(String(i), "Remote", 2),
  );
  await s.applyPull("people", { documents, cursor: "new", hasMore: false });
  expect(bulk.mock.calls.map(([rows]) => rows.length)).toEqual([
    50, 50, 50, 50, 49,
  ]);
  expect(read).not.toHaveBeenCalled();
  expect(metadata).toHaveBeenCalledOnce();
  expect(await s.get("people", "42")).toMatchObject({ name: "Local" });
  expect(await s.get("people", "249")).toEqual(documents[249]);
  expect(await s.db.outbox.toArray()).toEqual(pending);
  expect(await s.db.syncState.get("people")).toMatchObject({
    cursor: "new",
    hydrated: true,
  });
});

it("keeps server removals and redactions when several bundle members are revoked", async () => {
  const s = await open();
  const people = (await s.db.collections.get("people"))!;
  await s.refreshManifest([people, { ...people, name: "children" }]);
  await s.applyPull("people", { documents: [], cursor: "1", hasMore: false });
  await s.applyPull("children", {
    documents: [
      { ...doc("a", "A"), secret: "Hidden" },
      { ...doc("b", "B"), secret: "Hidden" },
      doc("c", "C"),
    ],
    cursor: "1",
    hasMore: false,
  });
  await s.enqueueBundle(
    "people",
    {
      record: { data: {} },
      relations: [
        { relationId: "rel", rows: [{ id: "a" }, { id: "b" }, { id: "c" }] },
      ],
    },
    [
      {
        id: "rel",
        sourceObject: "people",
        targetObject: "children",
        sourceLabel: "People",
        targetLabel: "Children",
        storage: "local",
        cardinality: "one-to-many",
      },
    ],
    "bundle",
  );
  const parent = (await s.db.outbox.get("bundle"))!.id;
  await s.applyPull("children", {
    documents: [doc("b", "Redacted", 2), doc("c", "Latest", 2)],
    removedIds: ["a"],
    cursor: "2",
    hasMore: false,
  });
  expect(await s.get("children", "a")).toBeUndefined();
  expect(await s.get("children", "b")).toEqual(doc("b", "Redacted", 2));
  expect(await s.get("children", "c")).toEqual(doc("c", "Latest", 2));
  expect(await s.get("people", parent)).toBeUndefined();
  expect(await s.db.outbox.get("bundle")).toMatchObject({
    quarantined: true,
    state: "error",
  });
});

it("rolls back quarantine, mixed writes and cursor together on failure", async () => {
  const s = await open();
  await s.applyPull("people", {
    documents: [{ ...doc("a", "Before"), secret: "Hidden" }],
    cursor: "old",
    hasMore: false,
  });
  await s.mutate("people", "update", "a", { name: "Local" });
  const state = await s.db.syncState.get("people");
  const pending = await s.db.outbox.toArray();
  s.db.records.hook("creating", (_key, row) => {
    if (row.id === "fail") throw new Error("Write rejected");
  });
  await expect(
    s.applyPull("people", {
      documents: [
        doc("a", "Redacted", 2),
        ...Array.from({ length: 50 }, (_, i) => doc(String(i), "New")),
        doc("fail", "Fail"),
      ],
      cursor: "new",
      hasMore: false,
    }),
  ).rejects.toThrow("Write rejected");
  expect(await s.get("people", "a")).toMatchObject({
    name: "Local",
    secret: "Hidden",
  });
  expect(await s.get("people", "0")).toBeUndefined();
  expect(await s.db.outbox.toArray()).toEqual(pending);
  expect(await s.db.syncState.get("people")).toEqual(state);
});

it("reads collection metadata once inside each local write transaction", async () => {
  const s = await open();
  const read = vi.spyOn(s.db.collections, "get");
  await s.mutate("people", "create", "mine", { name: "Draft" });
  expect(read).toHaveBeenCalledTimes(1);
  expect(await s.db.outbox.count()).toBe(1);
});

it("rolls back a disjoint pull and its cursor if indexing fails while another collection has a draft", async () => {
  const s = await open();
  const people = (await s.db.collections.get("people"))!;
  await s.refreshManifest([people, { ...people, name: "notes" }]);
  await s.mutate("notes", "create", "same-id", { name: "Keep" });
  await s.applyPull("people", {
    documents: [doc("same-id", "Before")],
    cursor: "before",
    hasMore: true,
  });
  const prior = await s.db.syncState.get("people");
  const bulk = vi.spyOn(s.db.records, "bulkPut");
  s.db.records.hook("creating", (_key, row) => {
    if (row.id === "fail") throw new Error("Write rejected");
  });
  await expect(
    s.applyPull("people", {
      documents: [
        doc("same-id", "After", 2),
        ...Array.from({ length: 50 }, (_, i) => doc(String(i), "New")),
        doc("fail", "Fail"),
      ],
      cursor: "after",
      hasMore: false,
    }),
  ).rejects.toThrow("Write rejected");
  expect(bulk).toHaveBeenCalledTimes(2);
  expect(await s.get("people", "0")).toBeUndefined();
  expect(await s.get("people", "same-id")).toEqual(doc("same-id", "Before"));
  expect(await s.get("notes", "same-id")).toMatchObject({ name: "Keep" });
  expect(await s.db.syncState.get("people")).toEqual(prior);
  expect(await s.db.outbox.count()).toBe(1);
});

it("reads the prior manifest once and writes only changed definitions", async () => {
  const s = await open();
  const people = (await s.db.collections.toArray())[0]!;
  const manifest = Array.from({ length: 100 }, (_, i) => ({
    ...people,
    name: "items_" + i,
  }));
  await s.refreshManifest(manifest);
  const scan = vi.spyOn(s.db.collections, "toArray");
  const clear = vi.spyOn(s.db.collections, "clear");
  const put = vi.spyOn(s.db.collections, "bulkPut");
  await s.refreshManifest(structuredClone(manifest).reverse());
  expect(scan).toHaveBeenCalledOnce();
  expect(clear).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();

  const updated = {
    ...manifest[1]!,
    latestSequence: 42,
    object: { ...people.object, label: "Renamed" },
  };
  await s.refreshManifest([updated, ...manifest.slice(2)]);
  expect(put).toHaveBeenCalledExactlyOnceWith([updated]);
  expect(await s.db.collections.get("items_0")).toBeUndefined();
  expect(await s.db.collections.get(updated.name)).toEqual(updated);
  expect(await s.db.collections.count()).toBe(99);
});

it("skips unrelated drafts and still purges late writes to remote collections", async () => {
  const s = await open();
  const person = (await s.db.collections.get("people"))!;
  const other = { ...person, name: "other" };
  const active = [person, other];
  const inactive = [{ ...person, capability: "remote" as const }, other];
  await s.refreshManifest(active);
  await s.mutate("people", "create", "a", { name: "Draft" });
  await s.mutate("other", "create", "a", { name: "Unrelated" });
  const draft = await s.db.records.get(["people", "a"]);
  await s.refreshManifest(inactive);
  expect(await s.get("people", "a")).toBeUndefined();
  expect(await s.db.syncState.get("people")).toBeUndefined();
  const read: string[] = [];
  s.db.outbox.hook("reading", (row) => {
    if (row) read.push(row.collection);
    return row;
  });
  // A stale tab can race the previous downgrade. The repeated check has
  // to hide its projection even though the manifest is unchanged.
  await s.db.records.put(draft!);
  await s.db.linkSnapshots.put({ collection: "people", id: "a", groups: [] });
  await s.db.syncState.put({ collection: "people", hydrated: true });
  await s.refreshManifest(inactive);
  expect(await s.get("people", "a")).toBeUndefined();
  expect(await s.db.linkSnapshots.get(["people", "a"])).toBeUndefined();
  expect(await s.db.syncState.get("people")).toBeUndefined();
  await s.refreshManifest(active);
  expect(await s.get("people", "a")).toEqual(draft!.document);
  expect(await s.get("other", "a")).toMatchObject({ name: "Unrelated" });
  expect(read).not.toContain("other");
  read.length = 0;
  await s.refreshManifest(active);
  expect(read).toEqual([]);
  expect(await s.db.outbox.count()).toBe(2);
});

it("reads sync status and recovery data without loading records or pending payloads", async () => {
  const s = await open();
  await s.mutate("people", "create", "a", { name: "First" });
  await s.mutate("people", "create", "b", { name: "Second" });
  const [first, second] = await s.db.outbox.toArray();
  await s.db.outbox.update(first.mutationId, { state: "conflict" });
  await s.db.outbox.update(second.mutationId, {
    state: "error",
    quarantined: true,
  });
  await s.mutate("people", "create", "c", { name: "Third" });
  await s.db.syncState.bulkPut([
    { collection: "$sync", hydrated: false, lastSyncedAt: 123 },
    {
      collection: "$authorization",
      hydrated: false,
      authorizationError: "revoked",
    },
  ]);
  s.setSyncing(true);
  s.setSyncError("offline");
  const expected = await s.status();
  const queueRead = vi.fn((mutation) => mutation);
  s.db.outbox.hook("reading", queueRead);
  const reads = [s.db.syncState, s.db.collections, s.db.conflicts].map(
    (table) => vi.spyOn(table, "toArray"),
  );
  const point = vi.spyOn(s.db.syncState, "get");
  const count = vi.spyOn(s.db.records, "count");
  const snapshot = await s.syncSnapshot();
  expect(snapshot.status).toEqual(expected);
  expect(snapshot.status).toMatchObject({
    conflicts: 1,
    errors: 0,
    pending: 1,
    authorizationError: "revoked",
    lastSyncedAt: 123,
    syncing: true,
    syncError: "offline",
  });
  for (const read of reads) expect(read).toHaveBeenCalledTimes(1);
  expect(queueRead).toHaveBeenCalledTimes(2);
  expect(snapshot.ops.map((m) => m.mutationId)).toEqual([first.mutationId]);
  expect(point).not.toHaveBeenCalled();
  expect(count).not.toHaveBeenCalled();
});

it("observes status commits from another connection only in the same scope", async () => {
  const s = await open();
  const peer = await open(s.scope);
  const other = await open();
  const changed = vi.fn();
  const stop = s.subscribeSyncStatus(changed);
  try {
    await other.mutate("people", "create", "a", { name: "Other" });
    await peer.db.records.put({
      collection: "people",
      id: "a",
      document: doc("a", "Server"),
    });
    expect(changed).not.toHaveBeenCalled();
    await peer.db.conflicts.put({
      mutationId: "m",
      collection: "people",
      id: "a",
      error: "Conflict",
    });
    expect(changed).toHaveBeenCalledTimes(1);
    await peer.db.syncState.put({
      collection: "$authorization",
      hydrated: false,
      authorizationError: "revoked",
    });
    expect(changed).toHaveBeenCalledTimes(2);
    s.setSyncing(true);
    expect(changed).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    peer.close();
  }
  await s.db.conflicts.clear();
  s.setSyncing(false);
  expect(changed).toHaveBeenCalledTimes(3);
});
