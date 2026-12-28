import Dexie, { RangeSet, rangesOverlap, type ObservabilitySet } from "dexie";

const MAX_ENTRIES = 8;
const MAX_IDS = 100_000;
// Leave room for a filtered result alongside a shared collection ordering.
export const MAX_ORDER_IDS = MAX_IDS / 2;
export const MAX_REFINEMENT_IDS = 256;
type Search = { scope: string; term: string };
export type SummaryBucket = {
  value: string | number | null;
  count: number;
  amount: number;
};
type Entry = {
  collection: string;
  ids: string[];
  search?: Search;
  summary?: SummaryBucket[];
};
const caches = new WeakMap<Dexie, ReturnType<typeof createCache>>();
function createCache(db: Dexie) {
  const entries = new Map<string, Entry>();
  let size = 0;
  let disposed = false;
  const remove = (key: string) => {
    size -= entries.get(key)?.ids.length ?? 0;
    entries.delete(key);
  };
  const prefix = `idb://${db.name}/records/`;
  const changed = (parts: ObservabilitySet) => {
    const ranges = [parts[prefix], parts[`${prefix}:dels`]];
    for (const [key, entry] of entries) {
      const scope = new RangeSet(
        [entry.collection, Dexie.minKey],
        [entry.collection, Dexie.maxKey],
      );
      if (ranges.some((range) => range && rangesOverlap(range, scope)))
        remove(key);
    }
  };
  Dexie.on("storagemutated", changed);
  const dispose = () => {
    Dexie.on("storagemutated").unsubscribe(changed);
    disposed = true;
    entries.clear();
    size = 0;
    caches.delete(db);
    db.on("close").unsubscribe(dispose);
  };
  db.on("close", dispose);
  function read(key: string) {
    if (disposed) return;
    const entry = entries.get(key);
    if (entry) {
      entries.delete(key);
      entries.set(key, entry);
    }
    return entry;
  }
  function write(key: string, entry: Entry) {
    if (disposed) return;
    remove(key);
    const count = entry.ids.length;
    if (count > MAX_IDS) return;
    while (entries.size >= MAX_ENTRIES || size + count > MAX_IDS)
      remove(entries.keys().next().value!);
    entries.set(key, entry);
    size += count;
  }
  return {
    get(key: string) {
      return read(key)?.ids;
    },
    getSummary(key: string) {
      return read(key)?.summary?.map((row) => ({ ...row }));
    },
    putSummary(key: string, collection: string, rows: SummaryBucket[]) {
      // Bound the number and size of scalar group labels. Never retain a
      // document or share mutable aggregate objects with the caller.
      if (
        rows.length > 128 ||
        rows.reduce(
          (n, row) =>
            n + (typeof row.value === "string" ? row.value.length : 0),
          0,
        ) > 16384
      )
        return;
      write(key, {
        collection,
        ids: [],
        summary: rows.map((row) => ({ ...row })),
      });
    },
    // A longer substring cannot introduce a match that did not contain
    // its prefix. Only reuse small sets at the same revision and ordering.
    prefixMatches({ scope, term }: Search) {
      let best: string[] | undefined;
      for (const { search, ids } of entries.values()) {
        if (
          search?.scope === scope &&
          term.startsWith(search.term) &&
          (!best || ids.length < best.length)
        )
          best = ids;
      }
      return best;
    },
    put(key: string, collection: string, ids: string[], search?: Search) {
      write(key, {
        collection,
        ids,
        search: ids.length <= MAX_REFINEMENT_IDS ? search : undefined,
      });
    },
  };
}
/** Bounded IDs and small summaries per open database, invalidated on committed changes. */
export function queryCache(db: Dexie) {
  let cache = caches.get(db);
  if (!cache) {
    cache = createCache(db);
    caches.set(db, cache);
  }
  return cache;
}
