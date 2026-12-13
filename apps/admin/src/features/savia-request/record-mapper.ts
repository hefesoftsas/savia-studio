type Scalar = string | number | boolean | null;
export type ValuePath = {
  pointer: string;
  label: string;
  value: Scalar | Scalar[];
};
export const transforms = {
  raw: "Sin cambios",
  trim: "Quitar espacios",
  upper: "Mayúsculas",
  lower: "Minúsculas",
  number: "Convertir a número",
  localized_number: "Convertir número localizado",
  iso_date: "Normalizar fecha ISO",
  join: "Unir lista",
  count: "Contar elementos",
  sum: "Sumar lista",
  first: "Primer elemento",
};
export type Transform = keyof typeof transforms;
export const isSensitiveName = (key: string) =>
  /(?:^auth$|authorization|token|password|secret|api[_-]?key|credential|cookie)/i.test(
    key,
  );
const scalar = (v: unknown): v is Scalar =>
  v === null || ["string", "boolean", "number"].includes(typeof v);
const escape = (key: string) => key.replace(/~/g, "~0").replace(/\//g, "~1");
export function flattenResult(result: unknown) {
  const out: ValuePath[] = [];
  function visit(value: unknown, path: string[], pointer: string) {
    if (out.length >= 500 || path.length > 24) return;
    const label = path.join(" · ");
    if (scalar(value)) {
      if (path.length) out.push({ pointer, label, value });
      return;
    }
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value) && value.length <= 1000) {
      if (value.every(scalar))
        out.push({ pointer, label: label + " · Lista", value });
      else if (
        value.length &&
        value.every(
          (item) => item && typeof item === "object" && !Array.isArray(item),
        )
      ) {
        for (const key of Object.keys(value[0]).slice(0, 100)) {
          if (isSensitiveName(key) || out.length >= 500) continue;
          if (value.every((row) => Object.hasOwn(row, key) && scalar(row[key])))
            out.push({
              pointer: "list:" + pointer + "/" + escape(key),
              label: label + " · Todos · " + key,
              value: value.map((row) => row[key]),
            });
        }
      }
    }
    for (const [key, next] of Object.entries(value)) {
      if (out.length >= 500) break;
      if (!isSensitiveName(key))
        visit(next, [...path, key], pointer + "/" + escape(key));
    }
  }
  visit(result, [], "");
  return out;
}
function numeric(value: Scalar) {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    !String(value).trim() ||
    !Number.isFinite(Number(value))
  )
    throw new Error("Se necesita un número válido.");
  return Number(value);
}
function localizedNumeric(value: Scalar) {
  if (typeof value === "number") return numeric(value);
  if (typeof value !== "string")
    throw new Error("Se necesita un número válido.");
  const normalized = value.replace(/[\s\u00a0\u202f]/g, "");
  if (!normalized || !/^[+-]?[\d.,]+$/.test(normalized))
    throw new Error("Se necesita un número localizado válido.");
  const sign = normalized.startsWith("-")
    ? "-"
    : normalized.startsWith("+")
      ? "+"
      : "";
  const unsigned = normalized.replace(/^[+-]/, "");
  const comma = unsigned.lastIndexOf(",");
  const dot = unsigned.lastIndexOf(".");
  let canonical = unsigned;
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? "," : ".";
    const grouping = decimal === "," ? "." : ",";
    const [integer, fraction] = unsigned.split(decimal);
    if (
      !fraction ||
      !/^\d+$/.test(fraction) ||
      !validGroupedInteger(integer, grouping)
    )
      throw new Error("Se necesita un número localizado válido.");
    canonical = `${integer.replaceAll(grouping, "")}.${fraction}`;
  } else if (comma >= 0 || dot >= 0) {
    const separator = comma >= 0 ? "," : ".";
    const chunks = unsigned.split(separator);
    if (chunks.length > 2) {
      if (!validGroupedInteger(unsigned, separator))
        throw new Error("Se necesita un número localizado válido.");
      canonical = unsigned.replaceAll(separator, "");
    } else {
      const [integer, fraction] = chunks;
      if (!integer || !fraction)
        throw new Error("Se necesita un número localizado válido.");
      if (
        separator === "." &&
        fraction.length === 3 &&
        /^\d{1,3}$/.test(integer)
      )
        canonical = integer + fraction;
      else canonical = `${integer}.${fraction}`;
    }
  }
  const result = Number(sign + canonical);
  if (!Number.isFinite(result))
    throw new Error("Se necesita un número localizado válido.");
  return result;
}
function validGroupedInteger(value: string, separator: string) {
  if (/^\d+$/.test(value)) return true;
  const chunks = value.split(separator);
  return (
    /^\d{1,3}$/.test(chunks[0] ?? "") &&
    chunks.slice(1).every((chunk) => /^\d{3}$/.test(chunk))
  );
}
function normalizeIsoDate(value: Scalar) {
  if (typeof value !== "string")
    throw new Error("Se necesita una fecha ISO válida.");
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    const date = new Date(
      Date.UTC(Number(year), Number(month) - 1, Number(day)),
    );
    if (date.toISOString().slice(0, 10) !== value)
      throw new Error("Se necesita una fecha ISO válida.");
    return value;
  }
  const dateTime =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?)(Z|[+-]\d{2}:\d{2})?$/i.exec(
      value,
    );
  if (!dateTime)
    throw new Error(
      "Usa una fecha ISO 8601, por ejemplo 2026-04-03 o 2026-04-03T10:30:00Z.",
    );
  const [year, month, day] = dateTime[1].slice(0, 10).split("-").map(Number);
  const calendarDate = new Date(0);
  calendarDate.setUTCHours(0, 0, 0, 0);
  calendarDate.setUTCFullYear(year, month - 1, day);
  if (calendarDate.toISOString().slice(0, 10) !== dateTime[1].slice(0, 10))
    throw new Error("Se necesita una fecha ISO válida.");
  const parsed = Date.parse(dateTime[1] + (dateTime[2] ?? "Z"));
  if (!Number.isFinite(parsed))
    throw new Error("Se necesita una fecha ISO válida.");
  return new Date(parsed).toISOString();
}
export function convert(value: ValuePath["value"], op: Transform): Scalar {
  if (Array.isArray(value)) {
    if (op === "count") return value.length;
    if (op === "first" && value.length) return value[0];
    if (op === "join") return value.join(", ");
    if (op === "sum")
      return numeric(value.reduce<number>((total, v) => total + numeric(v), 0));
    throw new Error("Elige una operación válida para la lista.");
  }
  if (op === "raw") return value;
  if (op === "number") return numeric(value);
  if (op === "localized_number") return localizedNumeric(value);
  if (op === "iso_date") return normalizeIsoDate(value);
  if (typeof value === "string") {
    if (op === "trim") return value.trim();
    if (op === "upper") return value.toUpperCase();
    if (op === "lower") return value.toLowerCase();
  }
  throw new Error("La transformación no es compatible con este valor.");
}
