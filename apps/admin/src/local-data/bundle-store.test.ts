import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, expect, it, vi } from "vitest";
import { openLocalStore, type LocalStore } from "./store";
import type { RelationDefinition } from "@savia/studio-shared/relations";
const stores: LocalStore[] = [];
const definition: RelationDefinition = {
  id: "rel",
  sourceObject: "parents",
  targetObject: "children",
  sourceLabel: "Parents",
  targetLabel: "Children",
  storage: "local",
  cardinality: "one-to-many",
};
const manifest = ["parents", "children"].map((name) => ({
  name,
  object: { config: { fields: {} } } as never,
  capability: "read-write" as const,
  schemaVersion: 1,
}));
async function setup() {
  const s = await openLocalStore(crypto.randomUUID());
  stores.push(s);
  await s.refreshManifest(manifest);
  for (const collection of ["parents", "children"])
    await s.applyPull(collection, {
      documents: [],
      cursor: "1",
      hasMore: false,
    });
  return s;
}
const input = () => ({
  record: { data: {} },
  relations: [{ relationId: "rel", rows: [{ data: {} }] }],
});
afterEach(async () => {
  for (const s of stores.splice(0)) await s.destroy();
});

it("indexes a version 2 queue without rewriting drafts or losing cross-collection bundle protection", async () => {
  const source = await setup();
  await source.enqueueBundle("parents", input(), [definition], "bundle");
  const original = (await source.db.outbox.get("bundle"))!;
  const child = original.bundle!.members[1];
  const drafts = Array.from({ length: 100 }, (_, i) => ({
    mutationId: "draft-" + i,
    action: "create",
    collection: "parents",
    id: "p" + i,
    data: { name: "Offline draft " + i },
    sequence: i + 2,
    state: "pending",
  }));
  const scope = crypto.randomUUID();
  const legacy = new Dexie("savia-local-v1:" + scope);
  legacy.version(2).stores({
    records: "[collection+id],collection,*sortKeys",
    collections: "name",
    outbox: "mutationId,collection,[collection+id],sequence,state",
    syncState: "collection",
    conflicts: "mutationId,collection",
    linkSnapshots: "[collection+id],collection",
  });
  await legacy.table("collections").bulkAdd(manifest);
  await legacy.table("outbox").bulkAdd([original, ...drafts]);
  await legacy.table("records").bulkAdd(await source.db.records.toArray());
  legacy.close();

  const s = await openLocalStore(scope);
  stores.push(s);
  expect(await s.db.outbox.orderBy("sequence").toArray()).toEqual([
    original,
    ...drafts,
  ]);
  expect(await s.get("children", child.id)).toEqual(child.document);
  const reads: string[] = [];
  s.db.outbox.hook("reading", (row) => {
    if (row) reads.push(row.mutationId);
    return row;
  });
  expect(await s.getPendingBundle("children", child.id)).toEqual(original);
  expect(reads).toEqual(["bundle"]);
  await expect(s.mutate("children", "update", child.id, {})).rejects.toThrow(
    "pending bundle",
  );
  await s.mutate("parents", "create", "fresh", {});
  // Each save also reads the sequence tail, but never the other drafts.
  expect(new Set(reads)).toEqual(new Set(["bundle", "draft-99"]));
  expect(await s.db.outbox.count()).toBe(drafts.length + 2);

  // An older tab can still write a bundle. IndexedDB maintains the index
  // from its action field, even when the writer has no knowledge of it.
  try {
    await legacy.open();
    const later = structuredClone(original);
    later.mutationId = "later";
    later.bundle!.members[1].id = "later-child";
    await legacy.table("outbox").add(later);
    expect(
      (await s.getPendingBundle("children", "later-child"))?.mutationId,
    ).toBe("later");
  } finally {
    legacy.close();
  }
});
it("rolls records, links and outbox back together on storage failure", async () => {
  const s = await setup();
  s.db.outbox.hook("creating", () => {
    throw new Error("disk full");
  });
  await expect(
    s.enqueueBundle("parents", input(), [definition], "op"),
  ).rejects.toThrow("disk full");
  expect(await s.db.records.count()).toBe(0);
  expect(await s.db.linkSnapshots.count()).toBe(0);
});
it("persists immutable bundle identities and protects children from pull resets", async () => {
  const s = await setup();
  const parent = await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  const child = mutation.bundle!.members[1];
  await s.applyPull("children", {
    documents: [{ ...child.document, changed: true }],
    cursor: "2",
    hasMore: false,
    reset: true,
  });
  expect(await s.get("children", child.id)).toEqual(child.document);
  await expect(s.mutate("children", "update", child.id, {})).rejects.toThrow(
    "pending bundle",
  );
  s.close();
  const reopened = await openLocalStore(s.scope);
  stores.push(reopened);
  expect(await reopened.db.outbox.get("op")).toEqual(mutation);
  expect(
    (await reopened.db.linkSnapshots.get(["parents", parent.id]))?.groups[0]
      .ids,
  ).toEqual([child.id]);
});
it("returns the exact enriched request committed to the local outbox", async () => {
  const s = await setup();
  const original = input();
  const staged = await s.enqueueBundleWithInput(
    "parents",
    original,
    [definition],
    "op",
  );
  const mutation = (await s.db.outbox.get("op"))!;

  expect(staged.input).toEqual(mutation.bundle!.input);
  expect(staged.input).not.toBe(original);
  expect(original.record).not.toHaveProperty("clientId");
  expect(staged.data.id).toBe(staged.input.record.clientId);
  expect(staged.input.relations[0].rows[0].clientId).toBe(
    mutation.bundle!.members[1].id,
  );
  expect(staged.input.relations[0].rows[0].data).toEqual({});
});

it("reuses collection metadata and batches writes for a large bundle", async () => {
  const s = await setup();
  const children = Array.from({ length: 100 }, (_, i) => ({
    id: `child-${i}`,
    created_at: "",
    updated_at: "",
    _version: 1,
  }));
  await s.applyPull("children", {
    documents: children,
    cursor: "2",
    hasMore: false,
  });
  await s.db.outbox.bulkAdd(
    Array.from({ length: 200 }, (_, i) => ({
      mutationId: `unrelated-${i}`,
      collection: "parents",
      id: `other-${i}`,
      action: "update" as const,
      sequence: i + 1,
      state: "pending" as const,
    })),
  );
  const metadata = vi.spyOn(s.db.collections, "get");
  const hydration = vi.spyOn(s.db.syncState, "get");
  const outboxScan = vi.spyOn(s.db.outbox, "toArray");
  const reads = vi.spyOn(s.db.records, "bulkGet");
  const writes = vi.spyOn(s.db.records, "bulkPut");
  const touch = vi.spyOn(s, "touch");
  const original = {
    record: { data: {} },
    relations: [
      { relationId: "rel", rows: children.map(({ id }) => ({ id })) },
    ],
  };
  const unchanged = structuredClone(original);
  await s.enqueueBundle("parents", original, [definition], "large");
  expect(original).toEqual(unchanged);
  expect(metadata).toHaveBeenCalledTimes(2);
  // One hydration read and one revision read per collection.
  expect(hydration.mock.calls.map(([name]) => name)).toEqual([
    "parents",
    "children",
    "parents",
    "children",
  ]);
  expect(outboxScan).not.toHaveBeenCalled();
  expect(reads.mock.calls.map(([keys]) => keys.length)).toEqual([1, 50, 50]);
  expect(writes.mock.calls.map(([rows]) => rows.length)).toEqual([50, 50, 1]);
  expect(touch.mock.calls.map(([name]) => name)).toEqual([
    "parents",
    "children",
  ]);
  const operation = (await s.db.outbox.get("large"))!;
  expect(operation.sequence).toBe(201);
  expect(operation.bundle?.members.slice(1).map((m) => m.before)).toEqual(
    children,
  );
  expect(operation.bundle?.groups[0].ids).toEqual(
    children.map((row) => row.id),
  );
  const manifests = vi.spyOn(s.db.collections, "bulkGet");
  metadata.mockClear();
  writes.mockClear();
  touch.mockClear();
  const receipt = {
    data: { ...operation.bundle!.members[0].document, _version: 1 },
    related: [
      {
        relationId: definition.id,
        records: children.map((record) => ({ ...record, _version: 2 })),
      },
    ],
  };
  await s.acknowledgeBundle(operation, receipt);
  expect(manifests).toHaveBeenCalledExactlyOnceWith(["parents", "children"]);
  expect(metadata).not.toHaveBeenCalled();
  expect(writes.mock.calls.map(([rows]) => rows.length)).toEqual([50, 50, 1]);
  expect(touch.mock.calls.map(([name]) => name)).toEqual([
    "parents",
    "children",
  ]);
  expect(await s.db.outbox.count()).toBe(200);
  expect((await s.get("children", children.at(-1)!.id))?._version).toBe(2);
});
it("rolls back a late receipt batch before delivering the acknowledgement", async () => {
  const s = await setup();
  const original = {
    record: { data: {} },
    relations: [
      {
        relationId: "rel",
        rows: Array.from({ length: 55 }, () => ({ data: {} })),
      },
    ],
  };
  await s.enqueueBundle("parents", original, [definition], "large");
  const operation = (await s.db.outbox.get("large"))!;
  const before = await s.db.records.toArray();
  const revisions = await s.db.syncState.toArray();
  const links = await s.db.linkSnapshots.toArray();
  const receipt = {
    data: { ...operation.bundle!.members[0].document, _version: 1 },
    related: [
      {
        relationId: "rel",
        records: operation
          .bundle!.members.slice(1)
          .map(({ document }) => ({ ...document, _version: 1 })),
      },
    ],
  };
  const observer = vi.fn();
  s.observeBundleReceipt("large", observer, new AbortController().signal);
  const fail = (_changes: unknown, key: [string, string]) => {
    if (key[1] === receipt.related[0].records.at(-1)!.id)
      throw new Error("Write rejected");
  };
  s.db.records.hook("updating", fail);
  await expect(s.acknowledgeBundle(operation, receipt)).rejects.toThrow(
    "Write rejected",
  );
  expect(observer).not.toHaveBeenCalled();
  expect(await s.db.outbox.get("large")).toEqual(operation);
  expect(await s.db.records.toArray()).toEqual(before);
  expect(await s.db.syncState.toArray()).toEqual(revisions);
  expect(await s.db.linkSnapshots.toArray()).toEqual(links);
  s.db.records.hook("updating").unsubscribe(fail);
  await s.acknowledgeBundle(operation, receipt);
  expect(observer).toHaveBeenCalledExactlyOnceWith(receipt);
});

it("checks overlaps in later batches and removed links before committing anything", async () => {
  const s = await setup();
  await s.mutate("children", "create", "z", {});
  const create = Array.from({ length: 50 }, (_, i) => ({
    clientId: "new-" + i,
    data: {},
  }));
  const request = (
    rows: Array<{
      id?: string;
      clientId?: string;
      data?: Record<string, unknown>;
    }>,
    previousIds: string[] = [],
  ) => ({
    record: { data: {} },
    relations: [{ relationId: "rel", rows, previousIds }],
  });
  for (const attempt of [
    request([...create, { id: "z" }]),
    request(create, ["z"]),
  ])
    await expect(
      s.enqueueBundle("parents", attempt, [definition], "blocked"),
    ).rejects.toThrow("pending changes");
  await expect(
    s.enqueueBundle(
      "parents",
      request([...create, create[0]]),
      [definition],
      "duplicate",
    ),
  ).rejects.toThrow("twice");
  expect(await s.db.records.count()).toBe(1);
  expect(await s.db.outbox.count()).toBe(1);
  expect(await s.db.linkSnapshots.count()).toBe(0);
});

it("rejects direct and cross collection bundle overlaps, including quarantined work", async () => {
  const s = await setup();
  await s.applyPull("children", {
    documents: ["a", "b"].map((id) => ({
      id,
      created_at: "",
      updated_at: "",
      _version: 1,
    })),
    cursor: "2",
    hasMore: false,
  });
  await s.mutate("children", "update", "a", {});
  const direct = (await s.db.outbox.toArray())[0]!;
  await s.db.outbox.update(direct.mutationId, {
    quarantined: true,
    state: "error",
  });
  const request = (id: string) => ({
    record: { data: {} },
    relations: [{ relationId: "rel", rows: [{ id }] }],
  });
  await expect(
    s.enqueueBundle("parents", request("a"), [definition], "direct"),
  ).rejects.toThrow("pending changes");
  await s.enqueueBundle("parents", request("b"), [definition], "first");
  await expect(
    s.enqueueBundle("parents", request("b"), [definition], "second"),
  ).rejects.toThrow("pending changes");
  expect(await s.db.outbox.count()).toBe(2);
});

it("rolls back earlier batches and revisions if a later bundle write fails", async () => {
  const s = await setup();
  const prior = await s.db.syncState.toArray();
  s.db.records.hook("creating", (_key, row) => {
    if (row.id === "child-75") throw new Error("Write rejected");
  });
  const request = {
    record: { clientId: "parent", data: {} },
    relations: [
      {
        relationId: "rel",
        rows: Array.from({ length: 100 }, (_, i) => ({
          clientId: `child-${i}`,
          data: {},
        })),
      },
    ],
  };
  await expect(
    s.enqueueBundle("parents", request, [definition], "fail"),
  ).rejects.toThrow("Write rejected");
  expect(await s.db.records.count()).toBe(0);
  expect(await s.db.linkSnapshots.count()).toBe(0);
  expect(await s.db.outbox.count()).toBe(0);
  expect(await s.db.syncState.toArray()).toEqual(prior);
});
it("leaves complete bundle projections untouched and repairs missing members and links", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  const child = mutation.bundle!.members[1];
  const parentLink: [string, string] = ["parents", mutation.id];
  const prior = await s.db.syncState.toArray();
  const writes = vi.spyOn(s.db.records, "bulkPut");
  const links = vi.spyOn(s.db.linkSnapshots, "put");
  await s.refreshManifest(structuredClone(manifest));
  expect(writes).not.toHaveBeenCalled();
  expect(links).not.toHaveBeenCalled();
  expect(await s.db.syncState.toArray()).toEqual(prior);
  await s.db.records.delete(["children", child.id]);
  await s.db.linkSnapshots.delete(parentLink);
  await s.refreshManifest(manifest);
  expect(await s.get("children", child.id)).toEqual(child.document);
  expect((await s.db.linkSnapshots.get(parentLink))?.groups).toEqual(
    mutation.bundle!.groups,
  );
  expect(await s.db.syncState.get("parents")).toEqual(
    prior.find((row) => row.collection === "parents"),
  );
  expect((await s.db.syncState.get("children"))?.dataRevision).not.toEqual(
    prior.find((row) => row.collection === "children")?.dataRevision,
  );
  expect(await s.db.outbox.get("op")).toEqual(mutation);
});
it("marks the entire operation rejected on child revocation and restores optimistic members", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  await s.refreshManifest([manifest[0]]);
  expect((await s.db.outbox.get("op"))?.state).toBe("error");
  expect(
    await s.db.records.where("collection").equals("children").count(),
  ).toBe(0);
  await s.refreshManifest(manifest);
  expect(await s.get("children", mutation.bundle!.members[1].id)).toEqual(
    mutation.bundle!.members[1].document,
  );
  await expect(s.discardMutation("op")).rejects.toThrow("complete bundle");
});
it("does not resolve an operation that may be in flight", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  await expect(s.resolveBundle("op", "server", [], [])).rejects.toThrow(
    "definitive rejection",
  );
  expect(await s.db.outbox.count()).toBe(1);
});
it("acknowledges parent and children together and clears the single queue entry", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  await s.acknowledgeBundle(mutation, {
    data: { ...mutation.bundle!.members[0].document, _version: 1 },
    related: [
      {
        relationId: "rel",
        records: [{ ...mutation.bundle!.members[1].document, _version: 1 }],
      },
    ],
  });
  expect(await s.db.outbox.count()).toBe(0);
  expect(
    (await s.get("children", mutation.bundle!.members[1].id))?._version,
  ).toBe(1);
});
it("hands the exact committed bundle receipt to one-shot observers", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  const receipt = {
    data: { ...mutation.bundle!.members[0].document, _version: 1 },
    related: [
      {
        relationId: "rel",
        records: [{ ...mutation.bundle!.members[1].document, _version: 1 }],
      },
    ],
  };
  const delivered: unknown[] = [];
  const signal = new AbortController();
  s.observeBundleReceipt(
    "op",
    () => {
      throw new Error("observer failure");
    },
    signal.signal,
  );
  s.observeBundleReceipt("op", (value) => delivered.push(value), signal.signal);
  const unsubscribe = s.observeBundleReceipt(
    "op",
    () => delivered.push("unsubscribed"),
    signal.signal,
  );
  unsubscribe();

  await expect(
    s.acknowledgeBundle(mutation, { ...receipt, related: [] }),
  ).rejects.toThrow("Incomplete bundle acknowledgement");
  expect(delivered).toEqual([]);
  expect(await s.db.outbox.get("op")).toEqual(mutation);

  await s.acknowledgeBundle(mutation, receipt);
  expect(delivered).toEqual([receipt]);
  expect(await s.db.outbox.get("op")).toBeUndefined();
  expect((await s.get("parents", mutation.id))?._version).toBe(1);
  expect(
    (await s.get("children", mutation.bundle!.members[1].id))?._version,
  ).toBe(1);

  await s.acknowledgeBundle(mutation, receipt);
  expect(delivered).toEqual([receipt]);
});
it("drops aborted receipt observers and does not notify rejected bundles", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  const receipt = {
    data: { ...mutation.bundle!.members[0].document, _version: 1 },
    related: [
      {
        relationId: "rel",
        records: [{ ...mutation.bundle!.members[1].document, _version: 1 }],
      },
    ],
  };
  const delivered: unknown[] = [];
  const controller = new AbortController();
  s.observeBundleReceipt(
    "op",
    (value) => delivered.push(value),
    controller.signal,
  );
  controller.abort();
  s.observeBundleReceipt(
    "op",
    (value) => delivered.push(value),
    new AbortController().signal,
  );
  await s.rejectMutation(mutation, "conflict", "Changed remotely");
  await s.acknowledgeBundle(mutation, receipt);
  expect(delivered).toEqual([]);
  expect((await s.db.outbox.get("op"))?.state).toBe("conflict");
});
it("does not notify a receipt observer after its queued bundle disappears", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  const receipt = {
    data: { ...mutation.bundle!.members[0].document, _version: 1 },
    related: [
      {
        relationId: "rel",
        records: [{ ...mutation.bundle!.members[1].document, _version: 1 }],
      },
    ],
  };
  const delivered: unknown[] = [];
  s.observeBundleReceipt(
    "op",
    (value) => delivered.push(value),
    new AbortController().signal,
  );
  await s.db.outbox.delete("op");
  await s.acknowledgeBundle(mutation, receipt);
  expect(delivered).toEqual([]);
});
it("rebases a rejected bundle atomically under a fresh operation ID", async () => {
  const s = await setup();
  const parent = { id: "parent", created_at: "", updated_at: "", _version: 1 };
  const child = { id: "child", created_at: "", updated_at: "", _version: 1 };
  await s.applyPull("parents", {
    documents: [parent],
    cursor: "2",
    hasMore: false,
  });
  await s.applyPull("children", {
    documents: [child],
    cursor: "2",
    hasMore: false,
  });
  await s.enqueueBundle(
    "parents",
    {
      record: { id: parent.id, version: 1, data: {} },
      relations: [
        {
          relationId: "rel",
          previousIds: [child.id],
          rows: [{ id: child.id, version: 1, data: {} }],
        },
      ],
    },
    [definition],
    "op",
  );
  const mutation = (await s.db.outbox.get("op"))!;
  await s.rejectMutation(mutation, "conflict", "changed");
  const masters = [
    {
      collection: "parents",
      id: parent.id,
      document: { ...parent, _version: 3 },
    },
    {
      collection: "children",
      id: child.id,
      document: { ...child, _version: 4 },
    },
  ];
  const groups = [
    {
      definition,
      direction: "outgoing" as const,
      targetObject: "children",
      targetLabel: "Children",
      label: "Children",
      records: [{ id: child.id, label: "Child" }],
      total: 1,
      canEdit: true,
    },
  ];
  await s.resolveBundle("op", "local", masters, groups);
  const retry = (await s.db.outbox.toArray())[0];
  expect(retry.mutationId).not.toBe("op");
  expect(retry.bundle?.input.record.version).toBe(3);
  expect(retry.bundle?.input.relations[0].rows[0].version).toBe(4);
  await s.acknowledgeBundle(mutation, {
    data: { ...parent, _version: 99 },
    related: [],
  });
  expect(await s.db.outbox.count()).toBe(1);
  expect((await s.get("parents", parent.id))?._version).toBe(3);
});
it("preserves all bundle snapshots through authorization blocking", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  await s.blockAuthorization("expired");
  expect(await s.db.records.count()).toBe(0);
  expect(await s.db.linkSnapshots.count()).toBe(0);
  await s.resumeAuthorization();
  await s.refreshManifest(manifest);
  for (const member of mutation.bundle!.members)
    expect(await s.get(member.collection, member.id)).toEqual(member.document);
  expect(await s.db.linkSnapshots.count()).toBe(1);
});
it("retains a remote parent's bundle without rewriting it on every refresh", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const [parent, child] = manifest;
  const remote = [{ ...parent, capability: "remote" as const }, child];
  await s.refreshManifest(remote);
  const draft = (await s.db.outbox.get("op"))!;
  expect(draft.state).toBe("error");
  expect(await s.get("parents", draft.id)).toBeUndefined();
  const update = vi.spyOn(s.db.outbox, "update");
  await s.refreshManifest(remote);
  expect(update).not.toHaveBeenCalled();
  await s.refreshManifest(manifest);
  expect(await s.get("parents", draft.id)).toEqual(
    draft.bundle!.members[0].document,
  );
  expect((await s.db.outbox.get("op"))?.state).toBe("error");
});
it("keeps revoked bundle replicas hidden when a late success arrives", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  const delivered: unknown[] = [];
  s.observeBundleReceipt(
    "op",
    (value) => delivered.push(value),
    new AbortController().signal,
  );
  await s.refreshManifest([manifest[0]]);
  await s.acknowledgeBundle(mutation, {
    data: mutation.bundle!.members[0].document,
    related: [
      { relationId: "rel", records: [mutation.bundle!.members[1].document] },
    ],
  });
  expect(
    await s.db.records.where("collection").equals("children").count(),
  ).toBe(0);
  expect((await s.db.outbox.get("op"))?.state).toBe("error");
  expect(delivered).toEqual([]);
});
it("queues link-only rows without a version and preserves writable update patches", async () => {
  const s = await setup();
  const child = {
    id: "child",
    created_at: "",
    updated_at: "",
    _version: 2,
    name: "Old",
    locked: "Server",
    attachment: [{ key: "a" }],
    nested: ["x"],
  };
  await s.refreshManifest([
    manifest[0],
    {
      ...manifest[1],
      object: {
        config: {
          fields: {
            name: { type: "Textbox", label: "Name" },
            locked: { type: "Textbox", label: "Locked", readOnly: true },
            attachment: { type: "R2Attachment", label: "File" },
            nested: {
              type: "Dropdown",
              label: "Nested",
              config: { relation: "other", multiple: true },
            },
          },
        },
      },
    } as never,
  ]);
  await s.applyPull("children", {
    documents: [child],
    cursor: "3",
    hasMore: false,
  });
  await s.enqueueBundle(
    "parents",
    {
      record: { data: {} },
      relations: [{ relationId: "rel", rows: [{ id: "child" }] }],
    },
    [definition],
    "link",
  );
  expect(
    (await s.db.outbox.get("link"))?.bundle?.input.relations[0].rows[0],
  ).toEqual({ id: "child" });
  await s.db.outbox.clear();
  await s.enqueueBundle(
    "parents",
    {
      record: { data: {} },
      relations: [
        {
          relationId: "rel",
          rows: [
            {
              id: "child",
              data: { name: "New", locked: "Bad", attachment: [], nested: [] },
            },
          ],
        },
      ],
    },
    [definition],
    "edit",
  );
  expect(
    (await s.db.outbox.get("edit"))?.bundle?.input.relations[0].rows[0],
  ).toEqual({ id: "child", version: 2, data: { name: "New" } });
});
it("validates required virtual parent selections without persisting or transmitting them", async () => {
  const s = await setup();
  await s.refreshManifest([
    {
      ...manifest[0],
      object: {
        config: {
          fields: {
            children: {
              type: "Dropdown",
              label: "Children",
              required: true,
              config: { collectionRelation: "rel", multiple: true },
            },
          },
        },
      },
    } as never,
    manifest[1],
  ]);
  const parent = await s.enqueueBundle("parents", input(), [definition], "op");
  expect(parent).not.toHaveProperty("children");
  expect((await s.db.outbox.get("op"))?.bundle?.input.record.data).toEqual({});
  await expect(
    s.enqueueBundle(
      "parents",
      { record: { data: {} }, relations: [{ relationId: "rel", rows: [] }] },
      [definition],
      "empty",
    ),
  ).rejects.toThrow("obligatorio");
});
it("rejects multiple incoming parents and malformed acknowledgements atomically", async () => {
  const s = await setup();
  await expect(
    s.enqueueBundle(
      "children",
      {
        record: { data: {} },
        relations: [{ relationId: "rel", rows: [{ data: {} }, { data: {} }] }],
      },
      [definition],
      "incoming",
    ),
  ).rejects.toThrow("one record");
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  await expect(
    s.acknowledgeBundle(mutation, {
      data: mutation.bundle!.members[0].document,
      related: [],
    }),
  ).rejects.toThrow("Incomplete");
  await expect(
    s.acknowledgeBundle(mutation, {
      data: { ...mutation.bundle!.members[0].document, id: "wrong" },
      related: [
        { relationId: "rel", records: [mutation.bundle!.members[1].document] },
      ],
    }),
  ).rejects.toThrow("Incomplete");
  expect(await s.db.outbox.get("op")).toEqual(mutation);
});
it("preserves pending receipt identity across same-policy authentication renewal", async () => {
  const s = await setup();
  await s.acceptPolicy("principal:policy1");
  await s.refreshManifest(manifest);
  for (const collection of ["parents", "children"])
    await s.applyPull(collection, {
      documents: [],
      cursor: "1",
      hasMore: false,
    });
  await s.enqueueBundle("parents", input(), [definition], "receipt");
  await s.blockAuthorization("expired", false);
  expect((await s.db.outbox.get("receipt"))?.state).toBe("pending");
  expect((await s.db.syncState.get("$policy"))?.policyIdentity).toBe(
    "principal:policy1",
  );
  await s.resumeAuthorization();
  await s.acceptPolicy("principal:policy1");
  await s.refreshManifest(manifest);
  expect((await s.db.outbox.get("receipt"))?.quarantined).not.toBe(true);
  expect(await s.db.records.count()).toBe(2);
  await s.acceptPolicy("principal:policy2");
  await s.refreshManifest(manifest);
  expect((await s.db.outbox.get("receipt"))?.quarantined).toBe(true);
  expect(await s.db.records.count()).toBe(0);
  expect(await s.db.linkSnapshots.count()).toBe(0);
});
it("quarantines a whole bundle on child removal and ignores late acknowledgements", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  const child = mutation.bundle!.members[1];
  await s.applyPull("children", {
    documents: [],
    removedIds: [child.id],
    cursor: "2",
    hasMore: false,
  });
  expect((await s.db.outbox.get("op"))?.quarantined).toBe(true);
  expect(await s.db.linkSnapshots.count()).toBe(0);
  await s.acknowledgeBundle(mutation, {
    data: mutation.bundle!.members[0].document,
    related: [{ relationId: "rel", records: [child.document] }],
  });
  await s.refreshManifest(manifest);
  expect(await s.get("children", child.id)).toBeUndefined();
  expect(await s.db.records.count()).toBe(0);
});
it("rebases newly linked server records and rejects overlapping queued owners atomically", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  await s.rejectMutation(mutation, "conflict", "links changed");
  const fresh = { id: "fresh", created_at: "", updated_at: "", _version: 3 };
  const masters = [
    ...mutation.bundle!.members.map((m) => ({
      collection: m.collection,
      id: m.id,
      document: null,
    })),
    { collection: "children", id: fresh.id, document: fresh },
  ];
  const groups = [
    {
      definition,
      direction: "outgoing" as const,
      targetObject: "children",
      targetLabel: "Children",
      label: "Children",
      records: [{ id: fresh.id, label: "Fresh" }],
      total: 1,
      canEdit: true,
    },
  ];
  await s.mutate("children", "create", fresh.id, {});
  await expect(s.resolveBundle("op", "local", masters, groups)).rejects.toThrow(
    "pending changes",
  );
  expect(await s.db.outbox.get("op")).toEqual({
    ...mutation,
    state: "conflict",
    error: "links changed",
  });
  await s.db.outbox.where("collection").equals("children").delete();
  await s.resolveBundle("op", "local", masters, groups);
  const retry = (await s.db.outbox.toArray())[0];
  expect(retry.bundle?.input.relations[0].previousIds).toEqual([fresh.id]);
  expect(retry.bundle?.members.some((m) => m.id === fresh.id)).toBe(true);
});
it("quarantines a parent-owned bundle when a child field is redacted", async () => {
  const s = await setup();
  const child = {
    id: "child",
    created_at: "",
    updated_at: "",
    _version: 1,
    secret: "hidden",
  };
  await s.applyPull("children", {
    documents: [child],
    cursor: "1",
    hasMore: false,
  });
  await s.enqueueBundle(
    "parents",
    {
      record: { data: {} },
      relations: [{ relationId: "rel", rows: [{ id: child.id }] }],
    },
    [definition],
    "op",
  );
  await s.applyPull("children", {
    documents: [{ id: child.id, created_at: "", updated_at: "", _version: 1 }],
    cursor: "2",
    hasMore: false,
  });
  expect((await s.db.outbox.get("op"))?.quarantined).toBe(true);
  await s.refreshManifest(manifest);
  expect(await s.get("children", child.id)).not.toHaveProperty("secret");
  expect(await s.getPendingBundle("children", child.id)).toBeUndefined();
});
it("accept-server stores new linked records without overwriting another local mutation", async () => {
  const s = await setup();
  await s.enqueueBundle("parents", input(), [definition], "op");
  const mutation = (await s.db.outbox.get("op"))!;
  await s.rejectMutation(mutation, "conflict", "links changed");
  const fresh = { id: "fresh", created_at: "", updated_at: "", _version: 3 };
  await s.mutate("children", "create", fresh.id, { local: true });
  const masters = [
    ...mutation.bundle!.members.map((m) => ({
      collection: m.collection,
      id: m.id,
      document: null,
    })),
    { collection: "children", id: fresh.id, document: fresh },
  ];
  const groups = [
    {
      definition,
      direction: "outgoing" as const,
      targetObject: "children",
      targetLabel: "Children",
      label: "Children",
      records: [{ id: fresh.id, label: "Fresh" }],
      total: 1,
      canEdit: true,
    },
  ];
  await s.resolveBundle("op", "server", masters, groups);
  expect(await s.get("children", fresh.id)).toHaveProperty("local", true);
  expect(await s.db.outbox.count()).toBe(1);
});
