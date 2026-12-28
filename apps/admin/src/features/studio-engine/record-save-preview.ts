import type { QueryClient } from "@tanstack/react-query";
import type { StudioRecord } from "@savia/studio-shared/metadata";

export type RecordSavePreview = {
  id: string;
  version: number;
  fields: Record<string, unknown>;
};

// Limit the preview to fields already returned for this exact row version.
// It is presentation only and must never become input to another mutation.
export function previewCell(
  row: StudioRecord,
  key: string,
  preview?: RecordSavePreview,
) {
  return preview &&
    row.id === preview.id &&
    row._version === preview.version &&
    Object.hasOwn(row, key) &&
    Object.hasOwn(preview.fields, key)
    ? preview.fields[key]
    : row[key];
}

// Reconcile the visible projection before the background read updates filtering,
// order, aggregates and membership. Never insert rows or replace newer versions.
export function publishSavedRow(
  client: QueryClient,
  collection: string,
  previous: StudioRecord,
  saved: StudioRecord,
  confirmation: "server" | "local" = "server",
) {
  if (
    saved.id !== previous.id ||
    typeof previous._version !== "number" ||
    typeof saved._version !== "number" ||
    (confirmation === "server"
      ? saved._version <= previous._version
      : saved._version !== previous._version ||
        !previous.updated_at ||
        !saved.updated_at)
  )
    return;
  function matches(row: StudioRecord) {
    if (row.id !== saved.id || row._version !== previous._version) return false;
    // Several offline edits can share one server version. Only replace an
    // unchanged projection of the editor's original snapshot. A different
    // local edit or a newer read must be reconciled by the replica itself.
    return (
      confirmation === "server" ||
      (row.updated_at === previous.updated_at &&
        Object.keys(row).every(
          (key) =>
            !Object.hasOwn(saved, key) ||
            (Object.hasOwn(previous, key) &&
              JSON.stringify(row[key]) === JSON.stringify(previous[key])),
        ))
    );
  }
  function reconcile(row: StudioRecord) {
    return Object.fromEntries(
      Object.keys(row).map((key) => [
        key,
        Object.hasOwn(saved, key) ? saved[key] : row[key],
      ]),
    ) as StudioRecord;
  }
  client.setQueriesData<{ data: StudioRecord[] }>(
    { queryKey: [collection, "getList"] },
    (page) => {
      if (!Array.isArray(page?.data)) return undefined;
      const index = page.data.findIndex(matches);
      if (index < 0) return undefined;
      const data = page.data.slice();
      data[index] = reconcile(data[index]);
      return { ...page, data };
    },
  );
  client.setQueriesData<{ data: StudioRecord }>(
    { queryKey: ["open-record", collection, saved.id] },
    (result) =>
      result?.data && matches(result.data)
        ? { ...result, data: reconcile(result.data) }
        : undefined,
  );
  client.setQueriesData<{ data: { record: StudioRecord } }>(
    { queryKey: ["record-detail", collection, saved.id] },
    (result) =>
      result?.data?.record && matches(result.data.record)
        ? {
            ...result,
            data: { ...result.data, record: reconcile(result.data.record) },
          }
        : undefined,
  );
}
