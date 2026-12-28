import type { Table } from "dexie";
import type { StudioRecord } from "@savia/studio-shared/metadata";
import type { StoredRecord } from "./contracts";

type Row = { collection: string; id: string; document: StudioRecord };
type Records = Table<Row, [string, string]>;
export type Condition = { field: string; op: string; value?: unknown };
const scalar = (value: unknown): string | number | null =>
  value == null
    ? null
    : typeof value === "boolean"
      ? Number(value)
      : typeof value === "object"
        ? JSON.stringify(value)
        : (value as string | number);
// The persisted keys use six lowercase hex digits per Unicode code point.
// Cache only the alphabet, never field values from a workspace.
const hex = (code: number) => code.toString(16).padStart(6, "0");
const ascending = Array.from({ length: 128 }, (_, i) => hex(i));
const descending = Array.from({ length: 128 }, (_, i) => hex(0x10ffff - i));

export function encodeIndexText(value: string, reverse = false) {
  const alphabet = reverse ? descending : ascending;
  let result = "";
  for (const char of value) {
    const code = char.codePointAt(0)!;
    result += alphabet[code] ?? hex(reverse ? 0x10ffff - code : code);
  }
  return reverse ? result + "z" : result;
}
function decode(value: string) {
  let text = "";
  for (let i = 0; i < value.length; i += 6)
    text += String.fromCodePoint(parseInt(value.slice(i, i + 6), 16));
  return text;
}
const valueKey = (value: unknown) => {
  const v = scalar(value);
  return [
    v === null ? 0 : typeof v === "number" ? 1 : 2,
    typeof v === "string" ? encodeIndexText(v) : (v ?? ""),
  ];
};
export const intersect = (left: Set<string>, right: Set<string>) =>
  new Set([...left].filter((id) => right.has(id)));
export const union = (sets: Set<string>[]) =>
  new Set(sets.flatMap((set) => [...set]));

// The first member doubles as a coverage marker. Every indexed array has
// exactly one entry before REST, including empty and oversized arrays.
// Secondary entries share the same multiEntry index as ordinary sort keys.
const EMPTY = 0,
  OVERFLOW = 1,
  FIRST = 2,
  REST = 3;
const membersKey = (field: string) => field + ":members";
export function addRelationKeys(
  keys: NonNullable<StoredRecord["sortKeys"]>,
  collection: string,
  record: StudioRecord,
  relations: readonly string[],
) {
  if (record.deleted_at != null) return;
  for (const field of relations) {
    const value = record[field];
    if (!Array.isArray(value)) continue;
    const name = membersKey(field);
    // Cap write amplification for wide links. The original document remains
    // authoritative and is checked only when querying this relation.
    if (
      value.length > 16 ||
      value.some((id) => typeof id === "string" && id.length > 256)
    ) {
      keys.push([collection, name, OVERFLOW, "", ""]);
      continue;
    }
    const ids = new Set(
      value.filter((id): id is string => typeof id === "string"),
    );
    if (!ids.size) keys.push([collection, name, EMPTY, "", ""]);
    let position = FIRST;
    for (const id of ids) {
      keys.push([collection, name, position, id, ""]);
      position = REST;
    }
  }
}

// Walk the primary store in bounded batches when many full documents are needed.
async function eachRecordBatch(
  records: Records,
  collection: string,
  visit: (rows: Row[]) => void,
) {
  let lower: unknown[] = [collection];
  while (true) {
    const batch = await records
      .where("[collection+id]")
      .between(lower, [collection, []], false, false)
      .limit(256)
      .toArray();
    visit(batch);
    if (batch.length < 256) break;
    lower = [collection, batch[batch.length - 1].id];
  }
}

/** The caller holds one read snapshot for the coverage check and the page. */
export async function incomingRelationIds(
  records: Records,
  collection: string,
  field: string,
  id: string,
) {
  const prefix = [collection, `${field}:ASC:active`, 2];
  const exact = [...prefix, encodeIndexText(id)];
  const arrayStart = encodeIndexText("[");
  const matches = new Set<string>();
  const inspect = (row: Row | undefined) => {
    if (!row || row.document.deleted_at != null) return;
    const value = row.document[field];
    if (value === id || (Array.isArray(value) && value.includes(id)))
      matches.add(row.id);
  };
  const arrays = records
    .where("sortKeys")
    .between([...prefix, arrayStart], [...prefix, arrayStart + "\uffff"]);
  const arrayCount = await arrays.clone().count();
  const members = [collection, membersKey(field)];
  // Old writers have no membership keys. A literal string starting with "["
  // also appears in the array range. In either case fall back to the original
  // projection unless every candidate is covered in this transaction.
  const covered =
    arrayCount > 0 &&
    (await records
      .where("sortKeys")
      .between(members, [...members, REST])
      .count()) === arrayCount;
  const overflow = records
    .where("sortKeys")
    .equals([...members, OVERFLOW, "", ""]);
  const scanCount = covered ? await overflow.clone().count() : arrayCount;
  if (
    scanCount > 512 &&
    scanCount * 3 >
      (await records.where("collection").equals(collection).count())
  ) {
    // Scanning keys and then fetching thousands of matching arrays individually
    // is slower than streaming the primary store once for a dense relation.
    await eachRecordBatch(records, collection, (batch) =>
      batch.forEach(inspect),
    );
    return matches;
  }
  const verify = new Set<string>();
  const collectArrays = async () => {
    if (!arrayCount) return;
    if (covered) {
      const [first, rest, wide] = await Promise.all([
        records
          .where("sortKeys")
          .equals([...members, FIRST, id, ""])
          .primaryKeys(),
        records
          .where("sortKeys")
          .equals([...members, REST, id, ""])
          .primaryKeys(),
        scanCount ? overflow.primaryKeys() : [],
      ]);
      for (const [, key] of first) matches.add(key);
      for (const [, key] of rest) matches.add(key);
      for (const [, key] of wide) verify.add(key);
      return;
    }
    const needle = encodeIndexText(JSON.stringify(id));
    await arrays.eachKey((key, cursor) => {
      const encoded = (key as string[])[3];
      if (encoded.includes(needle))
        verify.add((cursor.primaryKey as [string, string])[1]);
    });
  };
  const [scalarKeys] = await Promise.all([
    records
      .where("sortKeys")
      .between(exact, [...exact, []])
      .primaryKeys(),
    collectArrays(),
  ]);
  // An ID may itself look like a serialized array or object.
  const scalarMatches =
    id.startsWith("[") || id.startsWith("{") ? verify : matches;
  for (const [, key] of scalarKeys) scalarMatches.add(key);
  const ids = [...verify];
  for (let start = 0; start < ids.length; start += 100) {
    const batch = await records.bulkGet(
      ids.slice(start, start + 100).map((key) => [collection, key]),
    );
    batch.forEach(inspect);
  }
  return matches;
}

/** Resolve exact scalar predicates from existing compound index ranges, without loading documents. */
export async function conditionIds(
  records: Records,
  collection: string,
  trash: boolean,
  condition: Condition,
  test: (value: unknown) => boolean,
): Promise<Set<string>> {
  const prefix = [
    collection,
    `${condition.field}:ASC:${trash ? "trash" : "active"}`,
  ];
  const exact = [...prefix, ...valueKey(condition.value)];
  const range = async (lower: unknown[], upper: unknown[]) =>
    new Set(
      (await records.where("sortKeys").between(lower, upper).primaryKeys()).map(
        (key) => key[1],
      ),
    );
  const equal = (value: unknown) => {
    const key = [...prefix, ...valueKey(value)];
    return range(key, [...key, []]);
  };
  switch (condition.op) {
    case "eq":
      return equal(condition.value);
    case "in":
      return union(
        await Promise.all((condition.value as unknown[]).map(equal)),
      );
    case "empty":
      return union(await Promise.all([null, "", "[]"].map(equal)));
    case "ne":
      return union(
        await Promise.all([
          range(prefix, exact),
          range([...exact, []], [...prefix, []]),
        ]),
      );
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      if (condition.value == null) return new Set();
      return condition.op === "gt" || condition.op === "gte"
        ? range(condition.op === "gt" ? [...exact, []] : exact, [...prefix, []])
        : range(
            [...prefix, 1],
            condition.op === "lte" ? [...exact, []] : exact,
          );
    }
    default: {
      const ids = new Set<string>();
      await eachFieldValue(
        records,
        collection,
        trash,
        condition.field,
        (id) => ids.add(id),
        test,
      );
      return ids;
    }
  }
}

// Match SQLite's ASCII-only case folding, including after reading an
// indexed scalar back from a cached list of candidate IDs.
export const fold = (text: string) =>
  /[^\x00-\x7f]/.test(text)
    ? text.replace(/[A-Z]/g, (c) => c.toLowerCase())
    : text.toLowerCase();
const excluded = new Set([
  "id",
  "created_at",
  "updated_at",
  "deleted_at",
  "_version",
]);
export function matchesSearch(
  record: StudioRecord,
  fields: string[] | undefined,
  needle: string,
) {
  const contains = (value: unknown) =>
    value != null && fold(String(scalar(value))).includes(needle);
  return fields?.length
    ? fields.some((field) => contains(record[field]))
    : Object.entries(record).some(
        ([field, value]) => !excluded.has(field) && contains(value),
      );
}

/** Field search uses scalar keys. Unrestricted substring search uses bounded batches once. */
export async function searchIds(
  records: Records,
  collection: string,
  trash: boolean,
  fields: string[] | undefined,
  query: string,
) {
  const ids = new Set<string>();
  const needle = fold(query.slice(0, 200));
  if (fields?.length)
    await Promise.all(
      [...new Set(fields)].map((field) =>
        eachFieldValue(
          records,
          collection,
          trash,
          field,
          (id) => ids.add(id),
          (value) => value !== null && fold(String(value)).includes(needle),
        ),
      ),
    );
  else {
    // A cursor over every field's ASC/DESC sort key is slower than a single
    // document pass. Read bounded primary-key batches for unrestricted text.
    await eachRecordBatch(records, collection, (batch) => {
      for (const row of batch) {
        if ((row.document.deleted_at != null) !== trash) continue;
        if (matchesSearch(row.document, undefined, needle)) ids.add(row.id);
      }
    });
  }
  return ids;
}

type ScalarKey = [string, string, number, string | number, string];
export function readScalar([, , rank, value]: ScalarKey) {
  return rank === 0 ? null : rank === 2 ? decode(String(value)) : value;
}

/** Read scalar keys in index order. For repeated values seek past the
 * trailing record IDs and page through primary keys. When most values are
 * distinct, switch to a single cursor at the first unvisited range. */
export async function eachFieldValue(
  records: Records,
  collection: string,
  trash: boolean,
  field: string,
  visit: (id: string, value: string | number | null) => void,
  accepts?: (value: string | number | null) => boolean,
) {
  const prefix = [collection, `${field}:ASC:${trash ? "trash" : "active"}`];
  const end = [...prefix, []];
  let start: unknown[] = prefix;
  const remaining = () =>
    records.where("sortKeys").between(start, end, false, false);
  if ((await remaining().count()) > 512) {
    // Stop seeking after four small or skipped ranges. Large groups cost
    // one request per 4096 IDs and retain the cursor's exact summation order.
    let sparse = 0;
    while (sparse < 4) {
      const key = (await remaining().firstKey()) as ScalarKey | undefined;
      if (!key) return;
      const value = readScalar(key);
      const exact = key.slice(0, 4);
      start = [...exact, []];
      if (accepts && !accepts(value)) {
        sparse++;
        continue;
      }
      let lower = exact;
      let size = 0;
      while (true) {
        const keys = await records
          .where("sortKeys")
          .between(lower, start, false, false)
          .limit(4096)
          .primaryKeys();
        for (const [, id] of keys) visit(id, value);
        size += keys.length;
        if (keys.length < 4096) break;
        lower = [...exact, keys[keys.length - 1][1]];
      }
      if (size < 48) sparse++;
    }
  }
  await remaining().eachKey((key, cursor) => {
    const value = readScalar(key as ScalarKey);
    if (!accepts || accepts(value))
      visit((cursor.primaryKey as [string, string])[1], value);
  });
}
