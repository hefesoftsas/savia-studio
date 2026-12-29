import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, expect, test, vi } from "vitest";
import type { StudioObject, StudioRecord } from "@savia/studio-shared/metadata";
import {
  createRecordSortKeys,
  queryRecordDetail,
  queryRecords,
  querySummary,
} from "./query";
const object = {
  name: "deals",
  config: {
    fields: {
      name: { type: "Textbox" },
      stage: { type: "Dropdown" },
      amount: { type: "Currency" },
      active: { type: "Toggle" },
      date: { type: "DateControl" },
    },
  },
} as unknown as StudioObject;
const dbs: Dexie[] = [];
async function setup(
  documents: Partial<StudioRecord>[],
  relations: readonly string[] = [],
) {
  const db = new Dexie(`queries-${Math.random()}`);
  db.version(1).stores({
    records: "[collection+id],collection,*sortKeys",
    syncState: "collection",
    outbox: "mutationId,collection",
  });
  dbs.push(db);
  const records = db.table<
    {
      collection: string;
      id: string;
      document: StudioRecord;
      sortKeys: ReturnType<typeof createRecordSortKeys>;
    },
    [string, string]
  >("records");
  await records.bulkPut(
    documents.map((data, i) => {
      const document = {
        id: String(i).padStart(5, "0"),
        created_at: "2026-01-01",
        updated_at: "2026-01-01",
        ...data,
      } as StudioRecord;
      return {
        collection: "deals",
        id: document.id,
        document,
        sortKeys: createRecordSortKeys(
          "deals",
          document,
          Object.keys(object.config.fields),
          relations,
        ),
      };
    }),
  );
  const syncState = db.table<
    { collection: string; dataRevision?: string },
    string
  >("syncState");
  await syncState.put({ collection: "deals", dataRevision: "initial" });
  const outbox = db.table<{ collection: string; mutationId: string }, string>(
    "outbox",
  );
  return { records, syncState, outbox };
}
afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});
test("orders 10k rows with stable id ties and paginates indexed arbitrary fields", async () => {
  const db = await setup(
    Array.from({ length: 10000 }, (_, i) => ({
      amount: i % 100,
      name: `Deal ${i}`,
      stage: i < 4096 ? "A" : i < 8193 ? "AB" : null,
    })),
  );
  const result = await queryRecords(
    db,
    "deals",
    object,
    new URLSearchParams({
      sort: "amount",
      order: "DESC",
      page: "2",
      perPage: "3",
    }),
  );
  expect(result.total).toBe(10000);
  expect(result.data.map((r) => r.id)).toEqual(["00399", "00499", "00599"]);
  // Exact and partial windows must both continue at the next group.
  const summary = await querySummary(
    db,
    "deals",
    object,
    new URLSearchParams({ group: "stage", amountField: "amount" }),
  );
  expect(summary.data.map(({ value, count }) => [value, count])).toEqual([
    ["AB", 4097],
    ["A", 4096],
    [null, 1807],
  ]);
  expect(summary.data.reduce((n, item) => n + item.amount, 0)).toBe(495000);
  const filtered = await queryRecords(
    db,
    "deals",
    object,
    new URLSearchParams({ q: "ab", searchFields: "stage,stage", perPage: "2" }),
  );
  expect(filtered.total).toBe(4097);
  expect(filtered.data.map((r) => r.id)).toEqual(["04096", "04097"]);
}, 120000);
test("matches SQL null, boolean, literal text, date and empty-stage filtering", async () => {
  const db = await setup([
    { name: "100%_real", active: true, date: "2026-02-01", stage: null },
    { name: "100XXreal", active: false, date: "2025-01-01", stage: "Won" },
  ]);
  const result = await queryRecords(
    db,
    "deals",
    object,
    new URLSearchParams({
      q: "%_",
      searchField: "name",
      emptyStage: "true",
      filters: JSON.stringify({
        conditions: [
          { field: "active", op: "eq", value: true },
          { field: "date", op: "gt", value: "2026-01-01" },
        ],
      }),
    }),
  );
  expect(result.data.map((r) => r.id)).toEqual(["00000"]);
  expect(
    (
      await queryRecords(
        db,
        "deals",
        object,
        new URLSearchParams({
          filters: JSON.stringify({
            conditions: [{ field: "stage", op: "eq", value: null }],
          }),
        }),
      )
    ).total,
  ).toBe(1);
});
test.each([
  ["searchField", "removed"],
  ["searchFields", "removed,missing"],
] as const)(
  "rejects a search when none of the requested fields still exist (%s: %s)",
  async (parameter, value) => {
    const db = await setup([{ name: "Matching value" }]);
    const params = new URLSearchParams({ [parameter]: value, q: "Matching" });
    await expect(queryRecords(db, "deals", object, params)).rejects.toThrow(
      "Unknown search field",
    );
  },
);
test("summary shares filters, sums numeric amounts and excludes trash", async () => {
  const db = await setup([
    { stage: "Won", amount: 10 },
    { stage: "Won", amount: "20.5" },
    { stage: null, amount: 3 },
    { stage: "Won", amount: 100, deleted_at: "2026-01-02" },
  ]);
  expect(
    await querySummary(db, "deals", object, new URLSearchParams()),
  ).toEqual({
    data: [
      { value: "Won", count: 2, amount: 30.5 },
      { value: null, count: 1, amount: 3 },
    ],
  });
});
test("rejects unsupported or malformed queries instead of returning misleading data", async () => {
  const db = await setup([]);
  await expect(
    queryRecords(db, "deals", object, new URLSearchParams({ filters: "{}" })),
  ).rejects.toThrow();
  await expect(
    queryRecords(db, "deals", object, new URLSearchParams({ sort: "unknown" })),
  ).rejects.toThrow();
  await expect(
    queryRecords(
      db,
      "deals",
      object,
      new URLSearchParams({ unsupported: "yes" }),
    ),
  ).rejects.toThrow();
});

test("sorts missing values, booleans and prefix strings with id tie breaks in both directions", async () => {
  const db = await setup([
    { name: "a", active: true },
    { name: "aa", active: false },
    { name: "a", active: true },
    { active: null },
  ]);
  expect(
    (
      await queryRecords(
        db,
        "deals",
        object,
        new URLSearchParams({ sort: "name", order: "DESC" }),
      )
    ).data.map((r) => r.id),
  ).toEqual(["00001", "00000", "00002", "00003"]);
  expect(
    (
      await queryRecords(
        db,
        "deals",
        object,
        new URLSearchParams({ sort: "active", order: "ASC" }),
      )
    ).data.map((r) => r.id),
  ).toEqual(["00003", "00001", "00000", "00002"]);
  const result = await queryRecords(
    db,
    "deals",
    object,
    new URLSearchParams({
      sort: "active",
      order: "DESC",
      filters: JSON.stringify({
        conditions: [{ field: "active", op: "eq", value: true }],
      }),
      perPage: "10000",
    }),
  );
  expect(result.total).toBe(2);
  expect(result.perPage).toBe(200);
  expect(result.data.map((r) => r.id)).toEqual(["00000", "00002"]);
});

test("record detail finds scalar and array incoming links, outgoing links and excludes deleted relations", async () => {
  const db = await setup([
    { id: "parent", name: "Parent" },
    { id: "other", name: "Other" },
  ]);
  const related = {
    name: "children",
    label: "Children",
    config: {
      fields: {
        parent: {
          label: "Parent",
          type: "Relation",
          config: { relation: "deals", multiple: true },
        },
      },
    },
  } as unknown as StudioObject;
  await db.records.bulkPut(
    [
      { id: "c1", parent: ["parent", "other"] },
      { id: "c2", parent: "parent" },
      { id: "c3", parent: "parent", deleted_at: "deleted" },
    ].map((value) => {
      const document = { ...value, created_at: "2026", updated_at: "2026" };
      return {
        collection: "children",
        id: value.id,
        document,
        sortKeys: createRecordSortKeys("children", document, ["parent"]),
      };
    }),
  );
  const definitions = [object, related].map((object) => ({
    name: object.name,
    object,
    capability: "read-write" as const,
    schemaVersion: 1,
  }));
  const result = await queryRecordDetail(
    db,
    "deals",
    "parent",
    new URLSearchParams(),
    definitions,
    new Set(["deals", "children"]),
  );
  expect(result.relationsComplete).toBe(true);
  expect(result.data.perPage).toBe(20);
  expect(result.data.relations[0]).toMatchObject({
    direction: "incoming",
    total: 2,
    field: "parent",
  });
  expect(result.data.relations[0].records.map((r) => r.id)).toEqual([
    "c1",
    "c2",
  ]);
  const outgoing = await queryRecordDetail(
    db,
    "children",
    "c1",
    new URLSearchParams(),
    definitions,
    new Set(["deals", "children"]),
  );
  expect(outgoing.data.relations[0]).toMatchObject({
    direction: "outgoing",
    total: 2,
  });
  expect(outgoing.data.relations[0].records.map((r) => r.id)).toEqual([
    "other",
    "parent",
  ]);
  const incomplete = await queryRecordDetail(
    db,
    "deals",
    "parent",
    new URLSearchParams(),
    definitions,
    new Set(["deals"]),
  );
  expect(incomplete.relationsComplete).toBe(false);
  expect(incomplete.data.relations).toEqual([]);
});

const selfLinks = [
  {
    name: object.name,
    capability: "read-write" as const,
    schemaVersion: 1,
    object: {
      ...object,
      config: {
        ...object.config,
        fields: {
          peer: {
            type: "Relation",
            label: "Peer",
            config: { relation: object.name, multiple: true },
          },
        },
      },
    } as unknown as StudioObject,
  },
];

test("paginates incoming links in index order and reads only candidates and page documents", async () => {
  const id = 'root"🪴';
  const children = Array.from({ length: 400 }, (_, i) => ({
    id: String(i).padStart(3, "0"),
    peer:
      i === 1
        ? [id, id]
        : i === 2
          ? JSON.stringify([id])
          : i % 5 === 0
            ? id
            : [id + "x"],
    updated_at: i % 2 ? "2026-02" : "2026-01",
    deleted_at: i === 5 ? "removed" : null,
  }));
  const db = await setup([{ id }, ...children]);
  const reads: string[] = [];
  db.records.hook("reading", (row) => {
    if (row) reads.push(row.id);
    return row;
  });
  const expected = children
    .filter(
      (child) =>
        !child.deleted_at &&
        (child.peer === id ||
          (Array.isArray(child.peer) && child.peer.includes(id))),
    )
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map((child) => child.id);
  const detail = await queryRecordDetail(
    db,
    "deals",
    id,
    new URLSearchParams("page=2"),
    selfLinks,
    new Set(["deals"]),
  );
  const incoming = detail.data.relations[0];
  expect(incoming.total).toBe(expected.length);
  expect(incoming.records.map((row) => row.id)).toEqual(expected.slice(20, 40));
  expect(reads.length).toBeLessThanOrEqual(23);
  expect(reads).not.toContain("003");
});

test("uses bounded membership keys for dense links and falls back after a legacy write", async () => {
  const id = 'root"🪴';
  const peers: unknown[] = [
    [id, id],
    ["other", id],
    [],
    [false, 1, null],
    id,
    [id + "x"],
    [id],
  ];
  const children = Array.from({ length: 840 }, (_, i) => ({
    id: String(i).padStart(4, "0"),
    peer:
      i === 0
        ? [...Array(16).fill("a"), id]
        : i === 1
          ? ["a".repeat(257), id]
          : peers[i % peers.length],
    updated_at: i % 2 ? "2026-02" : "2026-01",
    deleted_at: i === 7 ? "deleted" : null,
  }));
  const db = await setup([{ id }, ...children], ["peer"]);
  const where = vi.spyOn(db.records, "where");
  const reads: string[] = [];
  db.records.hook("reading", (row) => {
    if (row) reads.push(row.id);
    return row;
  });
  const check = async () => {
    const expected = children
      .filter(
        (child) =>
          !child.deleted_at &&
          (child.peer === id ||
            (Array.isArray(child.peer) && child.peer.includes(id))),
      )
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((row) => row.id);
    const result = await queryRecordDetail(
      db,
      "deals",
      id,
      new URLSearchParams("page=2"),
      selfLinks,
      new Set(["deals"]),
    );
    const incoming = result.data.relations[0];
    expect(incoming.total).toBe(expected.length);
    expect(incoming.records.map((row) => row.id)).toEqual(
      expected.slice(20, 40),
    );
  };
  await check();
  expect(reads.length).toBeLessThanOrEqual(23);
  expect(where).not.toHaveBeenCalledWith("[collection+id]");
  // A previous client rewrites a non-matching array as a match, without
  // supplying membership entries or bumping dataRevision.
  const legacy = (await db.records.get(["deals", "0005"]))!;
  legacy.document.peer = children[5].peer = [id];
  legacy.sortKeys = createRecordSortKeys("deals", legacy.document, []);
  await db.records.put(legacy);
  await check();
  expect(where).toHaveBeenCalledWith("[collection+id]");
});

test("bounds extra keys and skips unconfigured and deleted relations", () => {
  const keys = (peer: unknown, deleted_at: string | null = null) =>
    createRecordSortKeys(
      "deals",
      {
        id: "me",
        created_at: "",
        updated_at: "",
        peer,
        tags: ["x"],
        deleted_at,
      },
      ["peer", "tags"],
      ["peer"],
    ).filter((key) => key[1].endsWith(":members"));
  expect(keys(["a", "a", "b"]).map((key) => key[3])).toEqual(["a", "b"]);
  expect(keys(Array.from({ length: 500 }, (_, i) => String(i)))).toHaveLength(
    1,
  );
  expect(keys(["x".repeat(257)])[0][3]).toBe("");
  expect(keys([])).toHaveLength(1);
  expect(keys("a")).toHaveLength(0);
  expect(keys(["a"], "deleted")).toHaveLength(0);
});

test("streams a dense set of arrays once and only reuses ordered IDs at the same revision", async () => {
  const id = "parent";
  const children = Array.from({ length: 800 }, (_, index) => ({
    id: String(index).padStart(4, "0"),
    peer: index === 20 ? JSON.stringify([id]) : index === 21 ? id : [id, id],
    deleted_at: index === 23 ? "removed" : null,
  }));
  const db = await setup([{ id }, ...children]);
  const readPage = (page: number) =>
    queryRecordDetail(
      db,
      "deals",
      id,
      new URLSearchParams({ page: String(page) }),
      selfLinks,
      new Set(["deals"]),
    );
  const query = vi.spyOn(db.records, "where");
  const first = await readPage(1);
  expect(first.data.relations[0].total).toBe(798);
  expect(query).toHaveBeenCalledWith("[collection+id]");
  query.mockClear();
  const second = await readPage(2);
  expect(
    second.data.relations[0].records.slice(0, 3).map((row) => row.id),
  ).toEqual(["0021", "0022", "0024"]);
  expect(query).not.toHaveBeenCalled();
  await db.syncState.put({ collection: "deals", dataRevision: "r2" });
  await readPage(2);
  expect(query).toHaveBeenCalledWith("sortKeys");
  query.mockClear();
  await db.records.delete(["deals", "0021"]);
  const afterDelete = await readPage(2);
  expect(afterDelete.data.relations[0].total).toBe(797);
  expect(query).toHaveBeenCalledWith("sortKeys");
  await db.syncState.put({ collection: "deals" });
  await readPage(1);
  query.mockClear();
  await readPage(1);
  expect(query).toHaveBeenCalledWith("[collection+id]");
});

test("keeps literal JSON IDs distinct from arrays and objects in the same index range", async () => {
  const id = '["root"]';
  const db = await setup([
    { id },
    { id: "array", peer: ["root"] },
    { id: "literal", peer: id },
    { id: "nested", peer: [id, "other"] },
    { id: "text", peer: JSON.stringify([id, "other"]) },
  ]);
  const detail = await queryRecordDetail(
    db,
    "deals",
    id,
    new URLSearchParams(),
    selfLinks,
    new Set(["deals"]),
  );
  const incoming = detail.data.relations[0];
  expect(incoming.total).toBe(2);
  expect(incoming.records.map((row) => row.id)).toEqual(["literal", "nested"]);
});

test("stops outgoing reads after filling the page, skipping missing, duplicate and deleted targets", async () => {
  const ids = Array.from({ length: 200 }, (_, i) => String(i).padStart(3, "0"));
  const links = [...ids].reverse().concat("002", "000-missing");
  const db = await setup([
    { id: "source", peer: links },
    ...ids.map((id) => ({ id, deleted_at: id === "001" ? "deleted" : null })),
  ]);
  const reads = vi.spyOn(db.records, "bulkGet");
  const detail = await queryRecordDetail(
    db,
    "deals",
    "source",
    new URLSearchParams("page=2"),
    selfLinks,
    new Set(["deals"]),
  );
  const outgoing = detail.data.relations.find(
    (r) => r.direction === "outgoing",
  )!;
  expect(outgoing.total).toBe(links.length);
  expect(outgoing.records.map((row) => row.id)).toEqual(ids.slice(21, 41));
  expect(reads.mock.calls.map(([keys]) => keys.length)).toEqual([20, 20, 20]);
});

test.each<Record<string, string>>([
  { q: "" },
  { filters: JSON.stringify({ conditions: [] }) },
  {
    q: "",
    filters: JSON.stringify({ logic: "or", conditions: [] }),
    stage: "",
    emptyStage: "false",
  },
])(
  "reads only the requested page for inactive query constraints: %j",
  async (constraints) => {
    const db = await setup(
      Array.from({ length: 100 }, (_, amount) => ({ amount })),
    );
    let documentsRead = 0;
    db.records.hook("reading", (row) => {
      documentsRead++;
      return row;
    });
    const result = await queryRecords(
      db,
      "deals",
      object,
      new URLSearchParams({
        ...constraints,
        sort: "amount",
        order: "ASC",
        page: "2",
        perPage: "3",
      }),
    );
    expect(result.total).toBe(100);
    expect(result.data.map((record) => record.amount)).toEqual([3, 4, 5]);
    expect(documentsRead).toBe(3);
  },
);

test("compound filters count from indexes and load only the selected page", async () => {
  const db = await setup(
    Array.from({ length: 100 }, (_, amount) => ({
      amount,
      stage: amount % 2 ? "Won" : "Open",
    })),
  );
  let reads = 0;
  db.records.hook("reading", (row) => {
    reads++;
    return row;
  });
  const result = await queryRecords(
    db,
    "deals",
    object,
    new URLSearchParams({
      sort: "amount",
      order: "DESC",
      perPage: "3",
      page: "2",
      filters: JSON.stringify({
        conditions: [
          { field: "amount", op: "gte", value: 50 },
          { field: "stage", op: "eq", value: "Won" },
        ],
      }),
    }),
  );
  expect(result.total).toBe(25);
  expect(result.data.map((r) => r.amount)).toEqual([93, 91, 89]);
  expect(reads).toBe(3);
});

test("text filters load page documents only and reuse matches across pages", async () => {
  const db = await setup(
    Array.from({ length: 100 }, (_, amount) => ({
      amount,
      name: `Deal ${amount}`,
    })),
  );
  let reads = 0;
  db.records.hook("reading", (row) => {
    reads++;
    return row;
  });
  const params = new URLSearchParams({
    q: "Deal",
    searchField: "name",
    sort: "amount",
    order: "ASC",
    perPage: "3",
  });
  const first = await queryRecords(db, "deals", object, params);
  expect(first.total).toBe(100);
  expect(reads).toBe(3);
  params.set("page", "2");
  const second = await queryRecords(db, "deals", object, params);
  expect(second.data.map((r) => r.amount)).toEqual([3, 4, 5]);
  expect(reads).toBe(6);
});

test("reuses a filtered index result across page sizes and invalidates same-count changes from another connection", async () => {
  const db = await setup(
    Array.from({ length: 20 }, (_, amount) => ({
      amount,
      stage: amount % 2 ? "Won" : "Open",
    })),
  );
  const params = new URLSearchParams({
    sort: "amount",
    order: "ASC",
    perPage: "3",
    filters: JSON.stringify({
      conditions: [{ field: "stage", op: "eq", value: "Won" }],
    }),
  });
  const first = await queryRecords(db, "deals", object, params);
  expect(first.total).toBe(10);
  const where = vi.spyOn(db.records, "where");
  params.set("page", "2");
  params.set("perPage", "2");
  expect(
    (await queryRecords(db, "deals", object, params)).data.map((r) => r.amount),
  ).toEqual([5, 7]);
  expect(where).toHaveBeenCalledTimes(1); // sort range constructed, but no predicate or ordering scan
  where.mockRestore();
  const other = new Dexie(db.records.db.name);
  other.version(1).stores({
    records: "[collection+id],collection,*sortKeys",
    syncState: "collection",
    outbox: "mutationId,collection",
  });
  dbs.push(other);
  const row = (await db.records.get(["deals", "00001"]))!;
  row.document.stage = "Open";
  row.sortKeys = createRecordSortKeys(
    "deals",
    row.document,
    Object.keys(object.config.fields),
  );
  await other.open();
  // A native transaction deliberately emits no Dexie/BroadcastChannel event:
  // this reproduces a committed cross-tab write whose notification is delayed.
  await new Promise<void>((resolve, reject) => {
    const tx = other
      .backendDB()
      .transaction(["records", "syncState"], "readwrite");
    tx.objectStore("records").put(row);
    tx.objectStore("syncState").put({
      collection: "deals",
      dataRevision: "updated",
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const updated = await queryRecords(db, "deals", object, params);
  expect(updated.total).toBe(9);
  expect(updated.data.map((r) => r.amount)).toEqual([7, 9]);
  other.close();
});

test.each([
  ["eq", null, [0]],
  ["ne", null, [1, 2, 3, 4, 5]],
  ["gt", 5, [3, 4, 5]],
  ["gte", 5, [2, 3, 4, 5]],
  ["lt", "b", [1, 2, 3, 4]],
  ["lte", "a", [1, 2, 3, 4]],
  ["empty", undefined, [0]],
  ["in", [5, "a"], [2, 4]],
])(
  "indexed %s preserves null and mixed scalar ordering",
  async (op, value, expected) => {
    const db = await setup(
      [null, 0, 5, 10, "a", "b"].map((amount) => ({ amount })),
    );
    const result = await queryRecords(
      db,
      "deals",
      object,
      new URLSearchParams({
        sort: "id",
        order: "ASC",
        filters: JSON.stringify({
          conditions: [{ field: "amount", op, value }],
        }),
      }),
    );
    expect(result.data.map((r) => Number(r.id))).toEqual(expected);
  },
);

test("OR filters deduplicate matches, preserve trash scope and intersect with search", async () => {
  const db = await setup([
    { name: "ALPHA", stage: "Won", amount: 10 },
    { name: "alpha", stage: "Open", amount: 20 },
    { name: "other", stage: "Won", amount: 10 },
    { name: "alpha", stage: "Won", amount: 10, deleted_at: "deleted" },
  ]);
  const constraints = {
    logic: "or",
    conditions: [
      { field: "stage", op: "eq", value: "Won" },
      { field: "amount", op: "gte", value: 10 },
    ],
  };
  const params = new URLSearchParams({
    q: "alpha",
    searchField: "name",
    filters: JSON.stringify(constraints),
  });
  expect((await queryRecords(db, "deals", object, params)).total).toBe(2);
  params.set("trash", "true");
  expect(
    (await queryRecords(db, "deals", object, params)).data.map((r) => r.id),
  ).toEqual(["00003"]);
});

test("limits a text search to a small filter and respects legacy keys when refining across fields", async () => {
  const db = await setup([
    { name: "SALE Ω", stage: "sale", amount: 10 },
    { name: "Sale Ω legacy", stage: "sale", amount: 20 },
    { name: "Other", stage: "sale", amount: 12 },
    { name: "Sale Ω", stage: "sale", amount: 3, deleted_at: "gone" },
    { name: "Sale Ω", stage: "Open", amount: 30 },
    ...Array.from({ length: 600 }, () => ({ name: "Sale Ω", stage: "Open" })),
  ]);
  const legacy = (await db.records.get(["deals", "00001"]))!;
  legacy.sortKeys = legacy.sortKeys.filter((k) => !k[1].startsWith("name:"));
  await db.records.put(legacy);
  const loaded = vi.spyOn(db.records, "bulkGet");
  const params = new URLSearchParams({
    stage: "sale",
    q: "sale",
    searchFields: "name,stage,stage",
    sort: "amount",
    group: "stage",
    amountField: "amount",
  });
  const list = () => queryRecords(db, "deals", object, params);
  const summary = () => querySummary(db, "deals", object, params);
  expect((await list()).data.map((r) => r.amount)).toEqual([20, 12, 10]);
  expect(loaded.mock.calls[0][0]).toHaveLength(3);
  expect((await summary()).data).toEqual([
    { value: "sale", count: 3, amount: 42 },
  ]);
  params.set("q", "sale Ω");
  expect((await summary()).data).toEqual([
    { value: "sale", count: 1, amount: 10 },
  ]);
  expect((await list()).data.map((r) => r.amount)).toEqual([10]);
  params.set("searchField", "name");
  params.delete("searchFields");
  expect((await list()).data.map((r) => r.amount)).toEqual([10]);
  params.delete("searchField");
  expect((await list()).data.map((r) => r.amount)).toEqual([20, 10]);
  params.set("trash", "true");
  expect((await list()).data.map((r) => r.amount)).toEqual([3]);
  expect(loaded.mock.calls.every(([keys]) => keys.length <= 3)).toBe(true);
});

test("keeps broad field searches on the index when a filter still covers many records", async () => {
  const db = await setup(
    Array.from({ length: 640 }, (_, i) => ({
      name: "Sale " + i,
      stage: i < 48 ? "Won" : "Open",
    })),
  );
  const loaded = vi.spyOn(db.records, "bulkGet");
  const result = await queryRecords(
    db,
    "deals",
    object,
    new URLSearchParams({
      q: "Sale",
      searchField: "name",
      stage: "Won",
      perPage: "4",
    }),
  );
  expect(result.total).toBe(48);
  expect(loaded.mock.calls.map(([keys]) => keys.length)).toEqual([4]);
});

test("filtered summaries aggregate index values without deserializing records", async () => {
  const db = await setup([
    { stage: "Won", amount: 10 },
    { stage: "Won", amount: "20.5" },
    { stage: "Open", amount: 4 },
    { stage: "Won", amount: 50, deleted_at: "deleted" },
  ]);
  let reads = 0;
  db.records.hook("reading", (row) => {
    reads++;
    return row;
  });
  const result = await querySummary(
    db,
    "deals",
    object,
    new URLSearchParams({
      group: "stage",
      amountField: "amount",
      filters: JSON.stringify({
        conditions: [{ field: "stage", op: "eq", value: "Won" }],
      }),
    }),
  );
  expect(result.data).toEqual([{ value: "Won", count: 2, amount: 30.5 }]);
  expect(reads).toBe(0);
});

test.each([true, false])(
  "refines a small search in stable order within its exact scope (field=%s)",
  async (field) => {
    const db = await setup([
      { name: "Alpha Ω🪴", amount: 1 },
      { name: "alpha Ω🪴", amount: 3 },
      { name: "alPHA Ωx", amount: 2 },
      { name: "beta", stage: "Alpha Ω🪴", amount: 4 },
      { name: "Alpha Ω🪴", amount: 5, deleted_at: "gone" },
      { name: "other", amount: 6 },
    ]);
    const params = new URLSearchParams({
      q: "Alpha",
      sort: "amount",
      order: "DESC",
      perPage: "1",
    });
    if (field) params.set("searchField", "name");
    const read = () => queryRecords(db, "deals", object, params);
    expect((await read()).total).toBe(field ? 3 : 4);
    const loaded = vi.spyOn(db.records, "bulkGet");
    params.set("q", "ALPHA Ω🪴");
    params.set("page", "2");
    const narrowed = await read();
    expect(narrowed.total).toBe(field ? 2 : 3);
    expect(narrowed.data[0].amount).toBe(field ? 1 : 3);
    expect(loaded.mock.calls.map(([ids]) => ids.length)).toEqual([
      field ? 3 : 4,
    ]);
    params.set("page", "1");
    params.set("order", "ASC");
    expect((await read()).data[0].amount).toBe(1);
    params.set("trash", "true");
    expect((await read()).data[0].amount).toBe(5);
    params.delete("trash");
    params.set("q", "alpha ω"); // SQLite folds ASCII only.
    expect((await read()).total).toBe(0);
    params.set("q", "alpha ωx");
    expect((await read()).total).toBe(0);
    params.set("q", "A");
    expect((await read()).total).toBe(4);
  },
);

test("skips large search refinements, isolates filters and invalidates the shared ordering", async () => {
  const db = await setup(
    Array.from({ length: 270 }, (_, amount) => ({
      name: "Item " + amount,
      stage: amount % 2 ? "Won" : "Open",
      amount,
    })),
  );
  const params = new URLSearchParams({
    q: "Item",
    searchField: "name",
    sort: "amount",
    order: "DESC",
  });
  const read = () => queryRecords(db, "deals", object, params);
  await read();
  const loaded = vi.spyOn(db.records, "bulkGet");
  params.set("q", "Item 2");
  expect((await read()).total).toBe(81);
  expect(loaded.mock.calls[0][0]).toHaveLength(25);
  params.set("stage", "Won");
  params.set("q", "Item 26");
  expect((await read()).data.map((row) => row.amount)).toEqual([
    269, 267, 265, 263, 261,
  ]);
  params.set("stage", "Open");
  expect((await read()).data.map((row) => row.amount)).toEqual([
    268, 266, 264, 262, 260, 26,
  ]);
  const first = (await db.records.get(["deals", "00000"]))!;
  first.document.name = "Item 2600";
  first.document.amount = 999;
  first.sortKeys = createRecordSortKeys("deals", first.document);
  await db.records.put(first);
  params.set("q", "Item 260");
  expect((await read()).data.map((row) => row.amount)).toEqual([999, 260]);
});

test("aggregates repeated keys and falls back for many distinct groups without reading documents", async () => {
  const values = [null, "", 0, 1, "1", "A", "AB", "🪴"];
  const db = await setup(
    Array.from({ length: 640 }, (_, i) => ({
      name: "row" + i,
      stage: values[i % values.length],
      amount: i % 2 ? 0.5 : 1,
    })),
  );
  const reads = vi.fn((row) => row);
  db.records.hook("reading", reads);
  const params = new URLSearchParams({ group: "stage" });
  const read = () => querySummary(db, "deals", object, params);
  const first = await read();
  expect(first.data.map((row) => row.value)).toEqual([
    null,
    0,
    1,
    "",
    "1",
    "A",
    "AB",
    "🪴",
  ]);
  expect(first.data.every((row) => row.count === 80)).toBe(true);
  expect(first.data.reduce((n, row) => n + row.amount, 0)).toBe(480);
  first.data[0].count = 0;
  const where = vi.spyOn(db.records, "where");
  expect((await read()).data[0].count).toBe(80);
  expect(where).not.toHaveBeenCalled();
  params.set("group", "name");
  expect((await read()).data).toHaveLength(640);
  where.mockClear();
  expect((await read()).data).toHaveLength(640);
  expect(where).toHaveBeenCalled();
  // After four skipped keys the cursor must start at the next distinct
  // value. No partial count or duplicated row should survive the switch.
  params.set("group", "stage");
  params.set(
    "filters",
    JSON.stringify({
      conditions: [{ field: "stage", op: "contains", value: "a" }],
    }),
  );
  expect((await read()).data.map((row) => [row.value, row.count])).toEqual([
    ["A", 80],
    ["AB", 80],
  ]);
  expect(reads).not.toHaveBeenCalled();
}, 30000);

test("accounts for each cached id once across replacement, eviction and large results", async () => {
  const { queryCache } = await import("./query-cache");
  const db = await setup([]);
  const cache = queryCache(db.records.db);
  const order = Array<string>(50_000).fill("a");
  const matches = Array<string>(50_000).fill("b");
  cache.put("order", "deals", order);
  cache.put("matches", "deals", matches);
  expect(cache.get("order")).toBe(order);
  expect(cache.get("matches")).toBe(matches);
  for (let i = 0; i < 10; i++) cache.put("order", "deals", order);
  cache.put("overflow", "deals", Array<string>(100_001).fill("c"));
  expect(cache.get("overflow")).toBeUndefined();
  expect(cache.get("matches")).toBe(matches);
  cache.put("extra", "deals", ["one"]);
  expect(cache.get("order")).toBeUndefined();
  expect(cache.get("matches")).toBe(matches);
});

test("limits summary memory and never retains caller-owned buckets", async () => {
  const { queryCache } = await import("./query-cache");
  const db = await setup([]);
  const cache = queryCache(db.records.db);
  const bucket = { value: "a", count: 2, amount: 9 };
  cache.putSummary("first", "deals", [bucket]);
  bucket.count = 0;
  expect(cache.getSummary("first")?.[0].count).toBe(2);
  cache.putSummary("large", "deals", [{ ...bucket, value: "a".repeat(16385) }]);
  expect(cache.getSummary("large")).toBeUndefined();
  for (let i = 0; i < 8; i++) cache.put("items" + i, "deals", ["a"]);
  expect(cache.getSummary("first")).toBeUndefined();
  db.records.db.close();
  cache.putSummary("closed", "deals", [bucket]);
  expect(cache.getSummary("closed")).toBeUndefined();
});

test("unrestricted text scans bounded batches once and reuses exact matches for later pages", async () => {
  const db = await setup(
    Array.from({ length: 600 }, (_, amount) => ({
      name: `Deal ${amount}`,
      amount,
    })),
  );
  let reads = 0;
  db.records.hook("reading", (row) => {
    reads++;
    return row;
  });
  const params = new URLSearchParams({
    q: "deal",
    sort: "amount",
    order: "ASC",
    perPage: "3",
  });
  const first = await queryRecords(db, "deals", object, params);
  expect(first.total).toBe(600);
  expect(reads).toBe(603);
  params.set("page", "2");
  expect(
    (await queryRecords(db, "deals", object, params)).data.map((r) => r.amount),
  ).toEqual([3, 4, 5]);
  expect(reads).toBe(606);
});

test.each(["cursor", "outbox"])(
  "invalidates legacy %s writes even before notifications arrive",
  async (kind) => {
    const db = await setup([
      { stage: "Won", amount: 1 },
      { stage: "Open", amount: 2 },
    ]);
    const params = new URLSearchParams({
      filters: JSON.stringify({
        conditions: [{ field: "stage", op: "eq", value: "Won" }],
      }),
    });
    expect((await queryRecords(db, "deals", object, params)).total).toBe(1);
    const detail = () =>
      queryRecordDetail(
        db,
        "deals",
        "00000",
        new URLSearchParams(),
        selfLinks,
        new Set(["deals"]),
      );
    expect((await detail()).data.relations[0].total).toBe(0);
    const summary = () => querySummary(db, "deals", object, params);
    expect((await summary()).data).toEqual([
      { value: "Won", count: 1, amount: 1 },
    ]);
    const row = (await db.records.get(["deals", "00001"]))!;
    row.document.stage = "Won";
    row.document.peer = "00000";
    row.sortKeys = createRecordSortKeys(
      "deals",
      row.document,
      Object.keys(object.config.fields),
    );
    await new Promise<void>((resolve, reject) => {
      const tx = db.records.db
        .backendDB()
        .transaction(["records", "syncState", "outbox"], "readwrite");
      tx.objectStore("records").put(row);
      if (kind === "cursor")
        tx.objectStore("syncState").put({
          collection: "deals",
          dataRevision: "initial",
          cursor: "advanced",
        });
      else
        tx.objectStore("outbox").put({
          collection: "deals",
          mutationId: "legacy-edit",
        });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    expect((await queryRecords(db, "deals", object, params)).total).toBe(2);
    expect((await detail()).data.relations[0].total).toBe(1);
    expect((await summary()).data).toEqual([
      { value: "Won", count: 2, amount: 3 },
    ]);
  },
);

test("a query finishing after database close cannot repopulate its disposed cache", async () => {
  const { queryCache } = await import("./query-cache");
  const db = await setup([]);
  const cache = queryCache(db.records.db);
  cache.put("existing", "deals", ["one"]);
  db.records.db.close();
  cache.put("late", "deals", ["two"]);
  expect(cache.get("late")).toBeUndefined();
});

test("preserves stored ascending and descending Unicode keys byte for byte", () => {
  const text =
    Array.from({ length: 256 }, (_, i) => String.fromCodePoint(i)).join("") +
    "中é🧭\ud800!\udfff\u{10ffff}";
  for (const value of ["", "A", "AA", text, { title: text }]) {
    const row = { id: "1", name: value } as unknown as StudioRecord;
    const [asc, desc] = createRecordSortKeys("people", row).filter((key) =>
      key[1].startsWith("name:"),
    );
    const source = typeof value === "string" ? value : JSON.stringify(value);
    const encode = (reverse: boolean) =>
      Array.from(source, (c) => {
        const cp = c.codePointAt(0)!;
        return (reverse ? 0x10ffff - cp : cp).toString(16).padStart(6, "0");
      }).join("");
    expect(asc).toEqual(["people", "name:ASC:active", 2, encode(false), "1"]);
    expect(desc).toEqual([
      "people",
      "name:DESC:active",
      -2,
      encode(true) + "z",
      "1",
    ]);
  }
});

test("validates filters before opening a list or summary transaction", async () => {
  const db = await setup([]);
  const transaction = vi.spyOn(db.records.db, "transaction");
  for (const read of [queryRecords, querySummary]) {
    for (const filters of [
      "{",
      '{"logic":"invalid","conditions":[]}',
      '{"conditions":[{"field":"stage","op":"other"}]}',
      JSON.stringify({
        conditions: Array(21).fill({ field: "stage", op: "empty" }),
      }),
    ]) {
      await expect(
        read(
          db,
          "deals",
          object,
          new URLSearchParams({ group: "stage", filters }),
        ),
      ).rejects.toThrow();
    }
  }
  expect(transaction).not.toHaveBeenCalled();
});

test("skips the schema only for the exact empty filter sent by the records screen", async () => {
  const db = await setup([{ stage: "Won" }, { stage: "Open" }]);
  const parse = vi.spyOn(await import("./query-filters"), "parseFilters");
  try {
    const params = new URLSearchParams({
      filters: JSON.stringify({ logic: "and", conditions: [] }),
    });
    expect((await queryRecords(db, "deals", object, params)).total).toBe(2);
    expect((await querySummary(db, "deals", object, params)).data).toHaveLength(
      2,
    );
    expect(parse).not.toHaveBeenCalled();
    params.set("filters", '{"logic":"or","conditions":[]}');
    expect((await queryRecords(db, "deals", object, params)).total).toBe(2);
    expect(parse).toHaveBeenCalledOnce();
  } finally {
    parse.mockRestore();
  }
});

test("keeps the validated filter and cache key together across an asynchronous import", async () => {
  const db = await setup([{ stage: "Won" }, { stage: "Open" }]);
  const filter = (value: string) =>
    JSON.stringify({ conditions: [{ field: "stage", op: "eq", value }] });
  const params = new URLSearchParams({ filters: filter("Won") });
  const first = queryRecords(db, "deals", object, params);
  params.set("filters", filter("Open"));
  expect((await first).data.map((row) => row.stage)).toEqual(["Won"]);
  const second = await queryRecords(db, "deals", object, params);
  expect(second.data.map((row) => row.stage)).toEqual(["Open"]);
});

test("orders small filtered pages and incoming links from their persisted keys", async () => {
  const db = await setup(
    [
      { id: "p", stage: "Open" },
      { id: "a", name: "🪴", stage: "Won", peer: "p", updated_at: "2025" },
      { id: "b", name: "Ω", stage: "Won", peer: ["p"], updated_at: "2026" },
      { id: "c", name: "Ω", stage: "Won", peer: "p", updated_at: "2026" },
      {
        id: "d",
        name: null,
        stage: "Won",
        peer: ["p", "p"],
        updated_at: "2024",
      },
      { id: "e", name: "Ω", stage: "Won", peer: "p", deleted_at: "removed" },
    ],
    ["peer"],
  );
  const legacy = (await db.records.get(["deals", "c"]))!;
  legacy.sortKeys = legacy.sortKeys.filter((k) => !k[1].startsWith("name:"));
  await db.records.put(legacy);
  const where = vi.spyOn(db.records, "where");
  const loaded = vi.spyOn(db.records, "bulkGet");
  for (const order of ["ASC", "DESC"]) {
    where.mockClear();
    loaded.mockClear();
    const params = new URLSearchParams({
      sort: "name",
      order,
      stage: "Won",
      perPage: "4",
    });
    const first = await queryRecords(db, "deals", object, params);
    expect(first.total).toBe(3);
    expect(first.data.map((r) => r.id)).toEqual(
      order === "ASC" ? ["d", "b", "a"] : ["a", "b", "d"],
    );
    expect(loaded.mock.calls.map(([keys]) => keys.length)).toEqual([4]);
    // Construct the sort range and look up the stage. Never scan the full ordering.
    expect(where.mock.calls).toEqual([["sortKeys"], ["sortKeys"]]);
    params.set("page", "2");
    params.set("perPage", "1");
    expect((await queryRecords(db, "deals", object, params)).data[0].id).toBe(
      "b",
    );
  }
  loaded.mockClear();
  const detail = await queryRecordDetail(
    db,
    "deals",
    "p",
    new URLSearchParams(),
    selfLinks,
    new Set(["deals"]),
  );
  expect(detail.data.relations[0].records.map((r) => r.id)).toEqual([
    "b",
    "c",
    "a",
    "d",
  ]);
  expect(loaded.mock.calls.map(([keys]) => keys.length)).toEqual([4]);
});

test("a summary can refine text before the table without changing sum order or list order", async () => {
  const db = await setup([
    { name: "Sale π", stage: "A", amount: 1e16, updated_at: "2025" },
    { name: "Sale π", stage: "A", amount: -1e16, updated_at: "2024" },
    { name: "Sale π", stage: "A", amount: 1, updated_at: "2026" },
    { name: "Sale π", stage: null, amount: "21.5" },
    { name: "Sale Ω", stage: "B", amount: "bad" },
    { name: "Sale π", stage: "C", amount: 9, deleted_at: "removed" },
    { name: "Sale π", stage: "D", amount: 13 },
    ...Array.from({ length: 520 }, () => ({
      name: "Other",
      stage: "B",
      amount: 2,
    })),
  ]);
  const legacy = (await db.records.get(["deals", "00006"]))!;
  legacy.sortKeys = legacy.sortKeys.filter((k) => !k[1].startsWith("stage:"));
  await db.records.put(legacy);
  const params = new URLSearchParams({
    q: "sale",
    searchField: "name",
    group: "stage",
    amountField: "amount",
  });
  const read = () => querySummary(db, "deals", object, params);
  const loaded = vi.spyOn(db.records, "bulkGet");
  const narrowed = [
    { value: "A", count: 3, amount: 1 },
    { value: null, count: 1, amount: 21.5 },
  ];
  expect((await read()).data).toEqual([
    ...narrowed,
    { value: "B", count: 1, amount: 0 },
  ]);
  params.set("q", "SALE π");
  const where = vi.spyOn(db.records, "where");
  expect((await read()).data).toEqual(narrowed);
  expect(where).not.toHaveBeenCalled();
  expect(loaded.mock.calls.map(([keys]) => keys.length)).toEqual([6, 6]);
  expect(
    (await queryRecords(db, "deals", object, params)).data
      .slice(0, 3)
      .map((r) => r.amount),
  ).toEqual(["21.5", 13, 1]);
  params.set("group", "amount");
  expect((await read()).data.reduce((n, row) => n + row.count, 0)).toBe(5);
  params.set("group", "stage");
  params.set("trash", "true");
  expect((await read()).data).toEqual([{ value: "C", count: 1, amount: 9 }]);
  params.delete("trash");
  params.set(
    "filters",
    JSON.stringify({ conditions: [{ field: "stage", op: "eq", value: "A" }] }),
  );
  expect((await read()).data).toEqual([narrowed[0]]);
  params.delete("filters");
  params.set("q", "SALE Π");
  expect((await read()).data).toEqual([]);
  params.set("q", "other");
  loaded.mockClear();
  expect((await read()).data[0].count).toBe(520);
  expect(loaded).not.toHaveBeenCalled();

  // An older tab can queue a newly matching row without emitting a Dexie
  // notification or updating the revision. Its ID must invalidate the prefix.
  params.set("q", "sale");
  await read();
  const updated = (await db.records.get(["deals", "00007"]))!;
  Object.assign(updated.document, { name: "Sale π!", stage: "A", amount: 7 });
  updated.sortKeys = createRecordSortKeys("deals", updated.document);
  await new Promise<void>((resolve, reject) => {
    const tx = db.records.db
      .backendDB()
      .transaction(["records", "outbox"], "readwrite");
    tx.objectStore("records").put(updated);
    tx.objectStore("outbox").put({ collection: "deals", mutationId: "legacy" });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  params.set("q", "sale π!");
  expect((await read()).data).toEqual([{ value: "A", count: 1, amount: 7 }]);
});

test("filters local records by the saved boolean false without matching null or absent values", async () => {
  const db = await setup([
    { id: "yes", active: true },
    { id: "no", active: false },
    { id: "unset", active: null },
    { id: "missing" },
  ]);
  const filters = JSON.stringify({
    logic: "and",
    conditions: [{ field: "active", op: "eq", value: false }],
  });
  for (const sort of ["active", "name"]) {
    const page = await queryRecords(
      db,
      "deals",
      object,
      new URLSearchParams({ sort, filters }),
    );
    expect(page.data.map((record) => record.id)).toEqual(["no"]);
    expect(page.total).toBe(1);
  }
});
