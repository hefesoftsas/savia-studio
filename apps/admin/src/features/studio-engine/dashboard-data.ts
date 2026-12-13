import type { ApiClient } from "@/api/api-client";
import type { DashboardWidget as Widget } from "@savia/studio-shared/dashboard-layout";
export type Row = Record<string, unknown>;
export type Source = {
  id: string;
  label: string;
  fields: string[];
  exportFields?: string[];
};
export type Dataset = { rows: Row[]; fields: string[] };
type Page = {
  data: Row[];
  total?: number;
  hasNext?: boolean;
  nextCursor?: string;
};
const maxRows = 5000;
const bad = () =>
  new Error(
    "Datos incompletos o incompatibles. Revisa el origen y sus límites.",
  );
function scalar(v: unknown) {
  return (
    v === null ||
    typeof v === "string" ||
    typeof v === "boolean" ||
    (typeof v === "number" && Number.isFinite(v))
  );
}
export function dataset(rows: Row[], source: Source): Dataset {
  if (
    !Array.isArray(rows) ||
    rows.length > maxRows ||
    rows.some((r) => !r || typeof r !== "object" || Array.isArray(r))
  )
    throw bad();
  const bi = source.id.startsWith("metabase:");
  if (
    bi &&
    rows.some((r) => "total_filas" in r) &&
    rows.some((r) => r.total_filas !== rows.length)
  )
    throw bad();
  const keys = bi
    ? [...new Set(rows.flatMap((r) => Object.keys(r)))]
    : source.fields;
  const fields = keys.filter(
    (k) =>
      k &&
      k.length <= 128 &&
      !["__proto__", "prototype", "constructor", "total_filas"].includes(k) &&
      rows.every((r) => !Object.hasOwn(r, k) || scalar(r[k])),
  );
  if (fields.length > 150) throw bad();
  return {
    fields,
    rows: rows.map((r) =>
      Object.fromEntries(
        fields.filter((k) => Object.hasOwn(r, k)).map((k) => [k, r[k]]),
      ),
    ),
  };
}
export function sources(client: ApiClient, base: string) {
  const path = base + "/api";
  async function action(
    name: "cards" | "query",
    input: Row,
    signal: AbortSignal,
  ) {
    const result = await client.request<{
      data: { output: { status: number; data: Row[] } };
    }>(path + "/extensions/custom.bi-metabase/actions/" + name, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ connectionId: "metabase", input }),
    });
    if (
      result.data?.output?.status !== 200 ||
      !Array.isArray(result.data.output.data)
    )
      throw bad();
    return result.data.output.data;
  }
  return {
    async collections(signal: AbortSignal) {
      const { data } = await client.get<{
        data: {
          name: string;
          label: string;
          config: { fields?: Row; studio?: { screen?: { hidden?: boolean } } };
          exportFields?: string[];
        }[];
      }>(path + "/objects", { signal });
      return data
        .filter(
          (o) =>
            /^[a-z][a-z0-9_]{0,47}$/.test(o.name) &&
            !o.config.studio?.screen?.hidden &&
            Object.keys(o.config.fields ?? {}).length,
        )
        .map((o) => ({
          id: "collection:" + o.name,
          label: "Savia · " + o.label,
          fields: Object.keys(o.config.fields ?? {}),
          exportFields: o.exportFields,
        }));
    },
    async metabase(signal: AbortSignal) {
      const cards = await action("cards", {}, signal);
      return cards
        .filter(
          (r) =>
            !r.archived &&
            Number.isSafeInteger(r.id) &&
            Number(r.id) > 0 &&
            typeof r.name === "string",
        )
        .map((r) => ({
          id: "metabase:" + r.id,
          label: "Metabase · " + r.name,
          fields: [],
        }));
    },
    async read(source: Source, signal: AbortSignal) {
      const [provider, name] = source.id.split(":");
      if (provider === "metabase")
        return dataset(
          await action(
            "query",
            { cardId: Number(name), parameters: [] },
            signal,
          ),
          source,
        );
      const rows: Row[] = [];
      let total: number | undefined;
      const ids = new Set<unknown>();
      for (let page = 1; page <= 51; page++) {
        const result: Page = await client.get(
          path +
            "/records/" +
            encodeURIComponent(name) +
            "?page=" +
            page +
            "&perPage=100",
          { signal },
        );
        if (
          !Array.isArray(result.data) ||
          result.data.length > 100 ||
          (result.total !== undefined &&
            (!Number.isSafeInteger(result.total) ||
              result.total < 0 ||
              result.total > maxRows ||
              (total !== undefined && result.total !== total)))
        )
          throw bad();
        total = result.total ?? total;
        for (const row of result.data) {
          if (row.id == null || ids.has(row.id)) throw bad();
          ids.add(row.id);
          rows.push(row);
        }
        if (
          rows.length > maxRows ||
          (total !== undefined && rows.length > total)
        )
          throw bad();
        if (
          (total === rows.length && !result.hasNext && !result.nextCursor) ||
          (total === undefined &&
            !result.hasNext &&
            !result.nextCursor &&
            result.data.length < 100)
        )
          return dataset(rows, source);
        if (!result.data.length) throw bad();
      }
      throw bad();
    },
  };
}
export function scoped(data: Dataset, widget: Widget, value: string) {
  if (
    [
      widget.filterField,
      widget.dimension,
      widget.measure,
      widget.secondary,
    ].some((k) => k && !data.fields.includes(k))
  )
    throw bad();
  if (!value || !widget.filterField) return data.rows;
  return data.rows.filter(
    (row) => String(row[widget.filterField] ?? "") === value,
  );
}
export function canExport(source: Source, widget: Widget) {
  return (
    !source.exportFields ||
    ([widget.dimension, widget.measure, widget.secondary, widget.filterField]
      .filter(Boolean)
      .every((k) => source.exportFields!.includes(k)) &&
      source.exportFields.length > 0)
  );
}
