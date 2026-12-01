import "fake-indexeddb/auto";
import { QueryClient } from "@tanstack/react-query";
import { QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { openLocalStore, type LocalStore } from "@/local-data/store";
import { reconcileLocalQueries } from "../local-query-sync";
const stores: LocalStore[] = [];
afterEach(async () => {
  for (const store of stores.splice(0)) await store.destroy();
});
it("clears cached records and open detail after collection access is revoked", async () => {
  const client = new QueryClient();
  client.setQueryData(["accounts", "getList"], { data: [{ id: "private" }] });
  client.setQueryData(["open-record", "accounts", "private"], {
    data: { id: "private" },
  });
  const related = ["related-record", "/api", 1, "accounts", "private"];
  client.setQueryData(related, { id: "private" });
  client.setQueryData(["/api/objects"], { data: [{ name: "accounts" }] });
  await reconcileLocalQueries(client, new Set(["accounts"]), new Set());
  expect(client.getQueryData(["accounts", "getList"])).toBeUndefined();
  expect(
    client.getQueryData(["open-record", "accounts", "private"]),
  ).toBeUndefined();
  expect(client.getQueryData(related)).toBeUndefined();
  expect(client.getQueryData(["/api/objects"])).toBeUndefined();
});
it("invalidates local list and open-record queries without refetching unrelated remote collections", async () => {
  const client = new QueryClient();
  for (const key of [
    ["accounts", "getList"],
    ["open-record", "accounts", "id"],
    ["external", "getList"],
  ])
    client.setQueryData(key, {});
  await reconcileLocalQueries(
    client,
    new Set(["accounts"]),
    new Set(["accounts"]),
  );
  expect(client.getQueryState(["accounts", "getList"])?.isInvalidated).toBe(
    true,
  );
  expect(
    client.getQueryState(["open-record", "accounts", "id"])?.isInvalidated,
  ).toBe(true);
  expect(client.getQueryState(["external", "getList"])?.isInvalidated).toBe(
    false,
  );
});

it("refreshes locally resolved relation pickers after replication", async () => {
  const client = new QueryClient();
  const key = [
    "relation-selected",
    "/v1/studio/1",
    "domain-id",
    "accounts",
    "name",
    ["id"],
  ];
  client.setQueryData(key, {});
  await reconcileLocalQueries(
    client,
    new Set(["accounts"]),
    new Set(["accounts"]),
  );
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
});

it("refreshes only changed collections and their relation labels", async () => {
  const client = new QueryClient();
  const changedKeys = [
    ["people", "getList"],
    ["relation-labels", "people", ["a"]],
    ["relation-options", "/api", "domain", "people"],
    ["related-record", "/api", 1, "people", "a"],
  ];
  const untouched = ["policies", "getList"];
  for (const key of [...changedKeys, untouched]) client.setQueryData(key, {});
  await reconcileLocalQueries(
    client,
    new Set(["people", "policies"]),
    new Set(["people", "policies"]),
    new Set(["people"]),
  );
  for (const key of changedKeys)
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(untouched)?.isInvalidated).toBe(false);
});

it("refetches the active collection query when another connection applies a delta", async () => {
  const scope = crypto.randomUUID();
  const store = await openLocalStore(scope);
  stores.push(store);
  await store.refreshManifest(
    ["people", "policies"].map((name) => ({
      name,
      object: { config: { fields: {} } } as never,
      capability: "read-write" as const,
      schemaVersion: 1,
    })),
  );
  await store.applyPull("people", {
    documents: [
      { id: "changed", name: "Before", _version: 1 },
      { id: "unchanged", name: "Keep", _version: 1 },
    ],
    cursor: "1",
    hasMore: false,
  });
  await store.applyPull("policies", {
    documents: [{ id: "policy", name: "Policy", _version: 1 }],
    cursor: "1",
    hasMore: false,
  });

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const peopleKey = ["people", "getList"] as const;
  const policiesKey = ["policies", "getList"] as const;
  const readCollection = async (name: string) =>
    (await store.db.records.where("collection").equals(name).toArray()).map(
      (row) => row.document,
    );
  let peopleReads = 0;
  const peopleObserver = new QueryObserver(client, {
    queryKey: peopleKey,
    queryFn: async () => {
      peopleReads++;
      return readCollection("people");
    },
  });
  const policiesObserver = new QueryObserver(client, {
    queryKey: policiesKey,
    queryFn: () => readCollection("policies"),
  });
  const unsubscribePeople = peopleObserver.subscribe(() => {});
  const unsubscribePolicies = policiesObserver.subscribe(() => {});
  await peopleObserver.refetch();
  await policiesObserver.refetch();

  const reconciliations: Promise<void>[] = [];
  const unsubscribeChanges = store.subscribeQueryChanges((change) => {
    if (!change.changed.size) return;
    reconciliations.push(
      reconcileLocalQueries(
        client,
        change.current,
        change.current,
        change.changed,
      ),
    );
  });
  const other = await openLocalStore(scope);
  stores.push(other);
  try {
    await vi.waitFor(() => expect(reconciliations).toHaveLength(1));
    await Promise.all(reconciliations);
    reconciliations.length = 0;
    const readsBeforeDelta = peopleReads;
    await other.applyPull("people", {
      documents: [{ id: "changed", name: "After", _version: 2 }],
      cursor: "2",
      hasMore: false,
    });
    await vi.waitFor(() => expect(reconciliations).toHaveLength(1));
    await Promise.all(reconciliations);
    await vi.waitFor(() =>
      expect(
        client
          .getQueryData<Array<{ id: string; name: string }>>(peopleKey)
          ?.find((row) => row.id === "changed")?.name,
      ).toBe("After"),
    );

    expect(peopleReads).toBeGreaterThan(readsBeforeDelta);
    expect(client.getQueryData(policiesKey)).toEqual([
      { id: "policy", name: "Policy", _version: 1 },
    ]);
    expect(client.getQueryState(policiesKey)?.isInvalidated).toBe(false);
    expect(client.getQueryData(peopleKey)).toEqual([
      { id: "changed", name: "After", _version: 2 },
      { id: "unchanged", name: "Keep", _version: 1 },
    ]);
  } finally {
    unsubscribeChanges();
    unsubscribePeople();
    unsubscribePolicies();
    client.clear();
  }
});
