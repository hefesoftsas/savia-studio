import {
  getPipeline,
  type StudioObject,
  type StudioRecord,
} from "@savia/studio-shared/record-runtime";
import { resolveRecordSearchFields } from "@savia/studio-shared/record-search-fields";
import { cmp, type Table } from "dexie";
import type { StoredRecord } from "./contracts";
import {
  MAX_ORDER_IDS,
  MAX_REFINEMENT_IDS,
  queryCache,
  type SummaryBucket,
} from "./query-cache";
import {
  addRelationKeys,
  encodeIndexText,
  fold,
  matchesSearch,
  conditionIds,
  incomingRelationIds,
  searchIds,
  intersect,
  union,
  eachFieldValue,
  readScalar,
} from "./query-index";
import type { QueryFilters } from "./query-filters";

type Database = {
  records: Table<StoredRecord, [string, string]>;
  syncState?: Table<
    { collection: string; dataRevision?: string; cursor?: string },
    string
  >;
  outbox?: Table<{ collection: string; mutationId: string }, string>;
};
export type RecordSortKey = [string, string, number, string | number, string];
const scalar = (value: unknown): string | number | null =>
  value == null
    ? null
    : typeof value === "boolean"
      ? Number(value)
      : typeof value === "object"
        ? JSON.stringify(value)
        : (value as string | number);
/** Fixed multiEntry index: arbitrary collection fields need no IndexedDB schema upgrades. */
export function createRecordSortKeys(
  collection: string,
  record: StudioRecord,
  fields: string[] = [],
  relations: readonly string[] = [],
): RecordSortKey[] {
  const keys = [
    ...new Set([
      ...Object.keys(record),
      ...fields,
      "id",
      "created_at",
      "updated_at",
    ]),
  ].flatMap((field) => {
    const value = scalar(record[field]);
    const rank = value === null ? 0 : typeof value === "number" ? 1 : 2;
    return [
      [
        collection,
        field + ":ASC:" + (record.deleted_at == null ? "active" : "trash"),
        rank,
        typeof value === "string" ? encodeIndexText(value) : (value ?? ""),
        record.id,
      ],
      [
        collection,
        field + ":DESC:" + (record.deleted_at == null ? "active" : "trash"),
        -rank,
        value === null
          ? ""
          : typeof value === "number"
            ? -value
            : encodeIndexText(value, true),
        record.id,
      ],
    ] as RecordSortKey[];
  });
  if (relations.length) addRelationKeys(keys, collection, record, relations);
  return keys;
}
// The records screen serializes its default even when no filter is active.
// Only that exact value can skip loading the optional schema on a warm open.
const emptyFilters = JSON.stringify({
  logic: "and",
  conditions: [],
} satisfies QueryFilters);
async function loadFilters(raw: string) {
  if (raw === emptyFilters) return;
  return (await import("./query-filters")).parseFilters(raw);
}

const supported = new Set([
  "page",
  "perPage",
  "sort",
  "order",
  "q",
  "searchField",
  "searchFields",
  "stage",
  "emptyStage",
  "filters",
  "trash",
  "group",
  "amountField",
]);
function compare(a: ReturnType<typeof scalar>, b: ReturnType<typeof scalar>) {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a !== typeof b) return typeof a === "number" ? -1 : 1;
  if (typeof a === "string" && typeof b === "string")
    return encodeIndexText(a) < encodeIndexText(b) ? -1 : 1;
  return a < b ? -1 : 1;
}
function searchFieldsFor(object: StudioObject, params: URLSearchParams) {
  const fields = resolveRecordSearchFields(
    object,
    params.get("searchField"),
    params.get("searchFields"),
  );
  if (!fields) throw new Error("Unknown search field");
  return fields;
}

// Use the same projection as a fresh search. Older records can lack an
// index key for a field that was added after the record was written.
function storedSearch(fields: string[], trash: boolean, term: string) {
  if (!fields.length)
    return (row: StoredRecord) =>
      (row.document.deleted_at != null) === trash &&
      matchesSearch(row.document, undefined, term);
  const suffix = trash ? ":ASC:trash" : ":ASC:active";
  const keys = new Set(fields.map((field) => field + suffix));
  return (row: StoredRecord) =>
    row.sortKeys?.some((key) => {
      if (key[0] !== row.collection || !keys.has(key[1])) return false;
      const value = readScalar(key);
      return value !== null && fold(String(value)).includes(term);
    });
}

function predicate(
  object: StudioObject,
  params: URLSearchParams,
  filters?: QueryFilters,
) {
  for (const key of params.keys())
    if (!supported.has(key))
      throw new Error(`Unsupported local query parameter: ${key}`);
  for (const c of filters?.conditions ?? []) {
    if (!object.config.fields[c.field]) throw new Error("Unknown filter field");
    if (c.op === "empty") continue;
    if (c.op === "in") {
      if (
        !Array.isArray(c.value) ||
        !c.value.length ||
        c.value.length > 100 ||
        c.value.some((v) => !["string", "number", "boolean"].includes(typeof v))
      )
        throw new Error("Invalid list filter");
    } else if (
      c.value !== null &&
      !["string", "number", "boolean"].includes(typeof c.value)
    )
      throw new Error("Invalid filter value");
  }
  const q = params.get("q");
  const fields = q ? searchFieldsFor(object, params) : [];
  const pipeline = object.config.studio?.pipeline?.field ?? "stage";
  return (record: StudioRecord) => {
    if ((record.deleted_at != null) !== (params.get("trash") === "true"))
      return false;
    if (q && !matchesSearch(record, fields, fold(q.slice(0, 200))))
      return false;
    if (object.config.fields[pipeline]) {
      if (
        params.get("stage") &&
        scalar(record[pipeline]) !== params.get("stage")
      )
        return false;
      if (
        params.get("emptyStage") === "true" &&
        record[pipeline] != null &&
        record[pipeline] !== ""
      )
        return false;
    }
    const matches = (c: QueryFilters["conditions"][number]) => {
      const actual = scalar(record[c.field]);
      const expected = scalar(c.value);
      switch (c.op) {
        case "empty":
          return actual === null || actual === "" || actual === "[]";
        case "in":
          return (c.value as unknown[]).some(
            (v) => actual !== null && actual === scalar(v),
          );
        case "eq":
          return actual === expected;
        case "ne":
          return actual !== expected;
        case "contains":
          return (
            actual !== null &&
            fold(String(actual)).includes(fold(String(expected ?? "")))
          );
        case "startsWith":
          return (
            actual !== null &&
            fold(String(actual)).startsWith(fold(String(expected ?? "")))
          );
        case "endsWith":
          return (
            actual !== null &&
            fold(String(actual)).endsWith(fold(String(expected ?? "")))
          );
        default:
          if (actual === null || expected === null) return false;
          const n = compare(actual, expected);
          return c.op === "gt"
            ? n > 0
            : c.op === "gte"
              ? n >= 0
              : c.op === "lt"
                ? n < 0
                : n <= 0;
      }
    };
    return (
      !filters?.conditions.length ||
      (filters.logic === "or"
        ? filters.conditions.some(matches)
        : filters.conditions.every(matches))
    );
  };
}
async function filteredIds(
  db: Database,
  collection: string,
  object: StudioObject,
  params: URLSearchParams,
  parsed?: QueryFilters,
) {
  const trash = params.get("trash") === "true";
  const resolve = (
    condition: NonNullable<typeof parsed>["conditions"][number],
  ) => {
    const matches = predicate(
      object,
      new URLSearchParams({ trash: String(trash) }),
      { logic: "and", conditions: [condition] },
    );
    return conditionIds(db.records, collection, trash, condition, (value) =>
      matches({
        id: "",
        created_at: "",
        updated_at: "",
        [condition.field]: value,
        deleted_at: trash ? "deleted" : null,
      } as StudioRecord),
    );
  };
  let candidates: Set<string> | undefined;
  if (parsed?.conditions.length) {
    const sets = await Promise.all(parsed.conditions.map(resolve));
    candidates = parsed.logic === "or" ? union(sets) : sets.reduce(intersect);
  }
  const constrain = (set: Set<string>) => {
    candidates = candidates ? intersect(candidates, set) : set;
  };
  const pipeline = object.config.studio?.pipeline?.field ?? "stage";
  if (object.config.fields[pipeline]) {
    if (params.get("stage"))
      constrain(
        await resolve({
          field: pipeline,
          op: "eq",
          value: params.get("stage"),
        }),
      );
    if (params.get("emptyStage") === "true")
      constrain(
        union(
          await Promise.all(
            [null, ""].map((value) =>
              resolve({ field: pipeline, op: "eq", value }),
            ),
          ),
        ),
      );
  }
  const q = params.get("q");
  if (q && candidates?.size !== 0) {
    const fields = searchFieldsFor(object, params);
    // A narrow filter can rule out almost the whole collection. Limit
    // document reads to one refinement batch and at most 1/16 of the rows.
    // Broader field searches still inspect index keys without loading rows.
    if (
      candidates &&
      candidates.size <= MAX_REFINEMENT_IDS &&
      (await db.records.where("collection").equals(collection).count()) >
        Math.max(512, 16 * candidates.size)
    ) {
      const matches = storedSearch(fields, trash, fold(q.slice(0, 200)));
      const rows = await db.records.bulkGet(
        [...candidates].map((id) => [collection, id]),
      );
      return new Set(
        rows.flatMap((row) => (row && matches(row) ? [row.id] : [])),
      );
    }
    constrain(
      await searchIds(
        db.records,
        collection,
        trash,
        fields.length ? fields : undefined,
        q,
      ),
    );
  }
  return candidates;
}

// Older tabs can advance a cursor or queue a mutation without bumping the
// data revision. Read all three in the same transaction as the page.
async function projectionRevision(db: Database, collection: string) {
  const [revision, pendingIds] = await Promise.all([
    db.syncState?.get(collection),
    db.outbox?.where("collection").equals(collection).primaryKeys(),
  ]);
  if (revision?.dataRevision)
    return [
      revision.dataRevision,
      revision.cursor,
      pendingIds?.sort(),
    ] as const;
}

/** Share one ordered projection across filters and relation targets. */
async function orderedMatches(
  db: Database,
  prefix: string[],
  revision: Awaited<ReturnType<typeof projectionRevision>>,
  candidates: Set<string> | undefined,
  firstPageLimit: number,
): Promise<{ ids: string[]; selected?: StudioRecord[] }> {
  if (candidates?.size === 0) return { ids: [], selected: [] };
  if (candidates && candidates.size <= firstPageLimit) {
    // Every candidate fits on this page. Compare its actual multiEntry key,
    // including the ID tie-breaker, without walking the collection order.
    const rows = await db.records.bulkGet(
      [...candidates].map((id) => [prefix[0], id]),
    );
    const matches = rows.flatMap((row) => {
      const key = row?.sortKeys?.find(
        (k) => k[0] === prefix[0] && k[1] === prefix[1],
      );
      return row && key ? [{ row, key }] : [];
    });
    matches.sort((a, b) => cmp(a.key, b.key));
    return {
      ids: matches.map(({ row }) => row.id),
      selected: matches.map(({ row }) => row.document),
    };
  }
  const cache = revision ? queryCache(db.records.db) : undefined;
  const key = JSON.stringify(["order", prefix, revision]);
  const saved = cache?.get(key);
  if (saved)
    return {
      ids: candidates ? saved.filter((id) => candidates.has(id)) : saved,
    };
  const keys = await db.records
    .where("sortKeys")
    .between(prefix, [...prefix, []])
    .primaryKeys();
  const order =
    cache && keys.length <= MAX_ORDER_IDS ? ([] as string[]) : undefined;
  const ids: string[] = [];
  for (const [, id] of keys) {
    order?.push(id);
    if (!candidates || candidates.has(id)) ids.push(id);
  }
  if (order) cache!.put(key, prefix[0], order);
  return { ids };
}

async function pageDocuments(
  db: Database,
  collection: string,
  ids: string[],
  offset: number,
  perPage: number,
) {
  if (offset >= ids.length) return [];
  const rows = await db.records.bulkGet(
    ids.slice(offset, offset + perPage).map((id) => [collection, id]),
  );
  return rows.flatMap((row) => (row ? [row.document] : []));
}

function projectionTables(db: Database) {
  return [
    db.records,
    ...(db.syncState ? [db.syncState] : []),
    ...(db.outbox ? [db.outbox] : []),
  ];
}

function listKey(
  collection: string,
  object: StudioObject,
  params: URLSearchParams,
  revision: Awaited<ReturnType<typeof projectionRevision>>,
) {
  const constraints = new URLSearchParams(params);
  const term = fold((params.get("q") ?? "").slice(0, 200));
  for (const key of ["page", "perPage", "group", "amountField", "q"])
    constraints.delete(key);
  constraints.sort();
  const scope = JSON.stringify([
    "list",
    collection,
    object.config,
    constraints.toString(),
    revision,
  ]);
  return { key: scope + term, search: term ? { scope, term } : undefined };
}

export async function queryRecords(
  db: Database,
  collection: string,
  object: StudioObject,
  params: URLSearchParams,
) {
  params = new URLSearchParams(params);
  const raw = params.get("filters");
  const parsed = raw === null ? undefined : await loadFilters(raw);
  predicate(object, params, parsed); // Validate before any cache lookup.
  const page = Math.max(1, Math.floor(Number(params.get("page")) || 1));
  const perPage = Math.min(
    200,
    Math.max(1, Math.floor(Number(params.get("perPage")) || 25)),
  );
  if (!Number.isFinite(page)) throw new Error("Invalid page");
  const sort = params.get("sort") ?? "updated_at";
  const order = params.get("order") === "ASC" ? "ASC" : "DESC";
  if (
    !["created_at", "updated_at", "id"].includes(sort) &&
    !object.config.fields[sort]
  )
    throw new Error("Invalid sort field");
  const prefix = [
    collection,
    sort +
      ":" +
      order +
      ":" +
      (params.get("trash") === "true" ? "trash" : "active"),
  ];
  let rows = db.records.where("sortKeys").between(prefix, [...prefix, []]);
  const equality =
    parsed?.conditions.length === 1 &&
    parsed.conditions[0].op === "eq" &&
    parsed.conditions[0].field === sort
      ? parsed.conditions[0]
      : undefined;
  if (equality) {
    const indexed = createRecordSortKeys(collection, {
      id: "",
      created_at: "",
      updated_at: "",
      [sort]: equality.value,
      deleted_at: params.get("trash") === "true" ? "deleted" : null,
    } as StudioRecord).find((key) => key[1] === prefix[1])!;
    const exact = indexed.slice(0, 4);
    rows = db.records.where("sortKeys").between(exact, [...exact, []]);
  }
  const offset = (page - 1) * perPage;
  // Counts and page reads share one readonly snapshot, including concurrent replication.
  return db.records.db.transaction("r", projectionTables(db), async () => {
    if (
      !params.get("q") &&
      !params.get("stage") &&
      params.get("emptyStage") !== "true" &&
      (!parsed?.conditions.length || equality)
    ) {
      const [total, selected] = await Promise.all([
        rows.clone().count(),
        rows.clone().offset(offset).limit(perPage).toArray(),
      ]);
      return {
        data: selected.map((row) => row.document),
        total,
        page,
        perPage,
      };
    }
    const cache = queryCache(db.records.db);
    const revision = await projectionRevision(db, collection);
    const { key, search } = listKey(collection, object, params, revision);
    // The persisted revision and page share one snapshot. Broadcast delivery is
    // only an eviction hint; correctness never depends on another tab notifying us.
    let ids = revision ? cache.get(key) : undefined;
    let selected: StudioRecord[] | undefined;
    if (!ids) {
      const prior =
        revision && search ? cache.prefixMatches(search) : undefined;
      if (prior && search) {
        const match = storedSearch(
          searchFieldsFor(object, params),
          params.get("trash") === "true",
          search.term,
        );
        const candidates = await db.records.bulkGet(
          prior.map((id) => [collection, id]),
        );
        const matches = candidates.flatMap((row) =>
          row && match(row) ? [row.document] : [],
        );
        ids = matches.map((record) => record.id);
        cache.put(key, collection, ids, search);
        return {
          data: matches.slice(offset, offset + perPage),
          total: ids.length,
          page,
          perPage,
        };
      }
      const candidates = await filteredIds(
        db,
        collection,
        object,
        params,
        parsed,
      );
      // Keep the narrow equality range when the requested sort is already constrained.
      if (equality) {
        ids = [];
        if (candidates?.size !== 0)
          for (const [, id] of await rows.primaryKeys())
            if (!candidates || candidates.has(id)) ids.push(id);
      } else {
        ({ ids, selected } = await orderedMatches(
          db,
          prefix,
          revision,
          candidates,
          offset ? 0 : perPage,
        ));
      }
      if (revision) cache.put(key, collection, ids, search);
    }
    return {
      data:
        selected ?? (await pageDocuments(db, collection, ids, offset, perPage)),
      total: ids.length,
      page,
      perPage,
    };
  });
}

function amountValue(value: SummaryBucket["value"]) {
  const amount = parseFloat(String(value ?? ""));
  return Number.isFinite(amount) ? amount : 0;
}

export async function querySummary(
  db: Database,
  collection: string,
  object: StudioObject,
  params: URLSearchParams,
) {
  params = new URLSearchParams(params);
  const raw = params.get("filters");
  const parsed = raw === null ? undefined : await loadFilters(raw);
  predicate(object, params, parsed);
  const pipeline = getPipeline(object);
  const group = params.get("group") ?? pipeline?.field;
  if (!group || !object.config.fields[group])
    throw new Error("Invalid group field");
  const numeric = (field: string | undefined | null) =>
    !!field &&
    ["Number", "Currency"].includes(object.config.fields[field]?.type);
  const requested = params.get("amountField");
  const amount = numeric(requested) ? requested : pipeline?.amountField;
  return db.records.db.transaction("r", projectionTables(db), async () => {
    const revision = await projectionRevision(db, collection);
    const cache = revision ? queryCache(db.records.db) : undefined;
    const { key, search } = listKey(collection, object, params, revision);
    const summaryKey = JSON.stringify(["summary", key, group, amount]);
    const cached = cache?.getSummary(summaryKey);
    if (cached) return { data: cached };
    const groups = new Map<string, SummaryBucket>();
    const add = (value: SummaryBucket["value"], amount: number) => {
      const key = JSON.stringify(value);
      const bucket = groups.get(key) ?? { value, count: 0, amount: 0 };
      bucket.count++;
      bucket.amount += amount;
      groups.set(key, bucket);
    };
    const trash = params.get("trash") === "true";
    // A custom sort can omit legacy rows without a key for that field.
    const listed = !params.has("sort") ? cache?.get(key) : undefined;
    // The summary can arrive before the table and never supplies list order.
    const scope = search && { ...search, scope: "summary:" + search.scope };
    const prior = !listed && scope ? cache?.prefixMatches(scope) : undefined;
    const ids =
      listed || prior
        ? new Set(listed ?? prior)
        : await filteredIds(db, collection, object, params, parsed);
    if (
      scope &&
      ids &&
      ids.size <= MAX_REFINEMENT_IDS &&
      (prior ||
        (await db.records.where("collection").equals(collection).count()) > 512)
    ) {
      // Sum in the index's ID order within every bucket, even when the
      // table was sorted differently. Use persisted keys for legacy rows.
      const rows = await db.records.bulkGet(
        [...ids].sort().map((id) => [collection, id]),
      );
      const match =
        prior &&
        storedSearch(searchFieldsFor(object, params), trash, scope.term);
      const matches: string[] = [];
      const suffix = trash ? ":ASC:trash" : ":ASC:active";
      const groupKey = group + suffix;
      const amountKey = amount && numeric(amount) ? amount + suffix : undefined;
      for (const row of rows) {
        if (!row || (match && !match(row))) continue;
        matches.push(row.id);
        const groupEntry = row.sortKeys?.find(
          (k) => k[0] === collection && k[1] === groupKey,
        );
        if (!groupEntry) continue;
        const amountEntry =
          amountKey &&
          row.sortKeys?.find((k) => k[0] === collection && k[1] === amountKey);
        add(
          readScalar(groupEntry),
          amountEntry ? amountValue(readScalar(amountEntry)) : 0,
        );
      }
      cache?.put("summary:" + key, collection, matches, scope);
    } else if (ids?.size !== 0) {
      const amounts = new Map<string, number>();
      if (amount && numeric(amount))
        await eachFieldValue(
          db.records,
          collection,
          trash,
          amount,
          (id, value) => {
            if (!ids || ids.has(id)) amounts.set(id, amountValue(value));
          },
        );
      await eachFieldValue(
        db.records,
        collection,
        trash,
        group,
        (id, value) => {
          if (!ids || ids.has(id)) add(value, amounts.get(id) ?? 0);
        },
      );
    }
    const data = [...groups.values()].sort(
      (a, b) => b.count - a.count || compare(a.value, b.value),
    );
    cache?.putSummary(summaryKey, collection, data);
    return { data };
  });
}

type Relation = {
  object: string;
  label: string;
  field: string;
  fieldLabel: string;
  direction: "incoming" | "outgoing";
  total: number;
  records: StudioRecord[];
};

export class LocalRecordNotFound extends Error {}

/** Detail relations only claim completeness for fully replicated collections. */
export async function queryRecordDetail(
  db: Database,
  collection: string,
  id: string,
  params: URLSearchParams,
  definitions: import("./contracts").CollectionManifest[],
  hydratedCollections: ReadonlySet<string>,
) {
  for (const key of params.keys())
    if (key !== "page")
      throw new Error(`Unsupported local detail parameter: ${key}`);
  const record = (await db.records.get([collection, id]))?.document;
  if (!record || record.deleted_at != null)
    throw new LocalRecordNotFound("Record not found");
  const page = Math.max(1, Math.floor(Number(params.get("page")) || 1));
  if (!Number.isFinite(page)) throw new Error("Invalid page");
  const perPage = 20,
    offset = (page - 1) * perPage;
  const relations: Relation[] = [];
  let relationsComplete = true;
  const available = (name: string) =>
    definitions.some(
      (definition) =>
        definition.name === name && definition.capability !== "remote",
    ) && hydratedCollections.has(name);
  for (const definition of [...definitions].sort((a, b) =>
    compare(a.name, b.name),
  )) {
    const object = definition.object;
    let version: ReturnType<typeof projectionRevision> | undefined;
    for (const [fieldName, field] of Object.entries(object.config.fields)) {
      if (field.config?.relation === collection) {
        if (!available(object.name)) {
          relationsComplete = false;
        } else {
          const revision = await (version ??= projectionRevision(
            db,
            object.name,
          ));
          const cache = revision ? queryCache(db.records.db) : undefined;
          const key = JSON.stringify([
            "incoming",
            object.name,
            fieldName,
            id,
            revision,
          ]);
          let ids = cache?.get(key);
          let selected: StudioRecord[] | undefined;
          if (!ids) {
            const matches = await incomingRelationIds(
              db.records,
              object.name,
              fieldName,
              id,
            );
            ({ ids, selected } = await orderedMatches(
              db,
              [object.name, "updated_at:DESC:active"],
              revision,
              matches,
              offset ? 0 : perPage,
            ));
            // Cache IDs only. The revision and page are read in one transaction.
            cache?.put(key, object.name, ids);
          }
          relations.push({
            object: object.name,
            label: object.label,
            field: fieldName,
            fieldLabel: field.label,
            direction: "incoming",
            total: ids.length,
            records:
              selected ??
              (await pageDocuments(db, object.name, ids, offset, perPage)),
          });
        }
      }
      if (
        object.name === collection &&
        typeof field.config?.relation === "string"
      ) {
        const target = field.config.relation;
        if (!available(target)) {
          relationsComplete = false;
          continue;
        }
        const value = record[fieldName];
        const ids = (
          Array.isArray(value) ? value : value ? [value] : []
        ).filter((value): value is string => typeof value === "string");
        const records: StudioRecord[] = [];
        let matched = 0;
        // Foreign keys are bounded by the field's maximum of 500; fetch by primary key,
        // preserving server semantics that total counts IDs even when a target is gone.
        const unique = [...new Set(ids)].sort(compare);
        for (
          let start = 0;
          start < unique.length && records.length < perPage;
          start += perPage
        ) {
          const batch = await db.records.bulkGet(
            unique
              .slice(start, start + perPage)
              .map((targetId) => [target, targetId]),
          );
          for (const row of batch) {
            if (!row || row.document.deleted_at != null) continue;
            if (matched++ >= offset) records.push(row.document);
            if (records.length === perPage) break;
          }
        }
        relations.push({
          object: target,
          label:
            definitions.find((d) => d.name === target)?.object.label ?? target,
          field: fieldName,
          fieldLabel: field.label,
          direction: "outgoing",
          total: ids.length,
          records,
        });
      }
    }
  }
  return { data: { record, relations, page, perPage }, relationsComplete };
}
