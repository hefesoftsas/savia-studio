import { isSensitiveName } from "./record-mapper";

type Scalar = string | number | boolean | null;
export type InferredField = {
  name: string;
  label: string;
  type: "Textbox" | "Number" | "Toggle";
  unique?: boolean;
};
export type InferredChild = {
  key: string;
  name: string;
  label: string;
  fields: InferredField[];
  rows: Record<string, unknown>[];
};
export type InferredSchema = {
  fields: InferredField[];
  children: InferredChild[];
};

const scalar = (value: unknown): value is Scalar =>
  value === null || ["string", "number", "boolean"].includes(typeof value);
const identifier = (value: string) => {
  const name = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  return /^[a-z]/.test(name) ? name.slice(0, 48) : `data_${name}`.slice(0, 48);
};
const title = (value: string) =>
  value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .slice(0, 80) || "Data";

function inferFields(rows: Record<string, unknown>[]): InferredField[] {
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))].slice(
    0,
    100,
  );
  const used = new Set<string>([
    "id",
    "_id",
    "_version",
    "created_at",
    "updated_at",
  ]);
  const idKey = keys.includes("id")
    ? "id"
    : keys.includes("external_id")
      ? "external_id"
      : null;
  const idValues = idKey ? rows.map((row) => row[idKey]) : [];
  const safeExternalId = Boolean(
    idKey &&
    idValues.length &&
    idValues.every(
      (value) =>
        (typeof value === "string" && Boolean(value.trim())) ||
        (typeof value === "number" && Number.isFinite(value)),
    ) &&
    idValues.every((value) => typeof value === typeof idValues[0]) &&
    new Set(idValues.map(String)).size === idValues.length,
  );
  const fields: InferredField[] = [];
  if (safeExternalId) {
    fields.push({
      name: "external_id",
      label: "External ID",
      type: typeof idValues[0] === "number" ? "Number" : "Textbox",
      unique: true,
    });
    used.add("external_id");
  }
  return fields.concat(
    keys.flatMap((key) => {
      if (key === "id" || (safeExternalId && key === "external_id")) return [];
      if (isSensitiveName(key) || used.has(identifier(key))) return [];
      const values = rows
        .filter((row) => Object.hasOwn(row, key))
        .map((row) => row[key]);
      if (!values.length || !values.every(scalar)) return [];
      const type = values.every((value) => typeof value === "number")
        ? "Number"
        : values.every((value) => typeof value === "boolean")
          ? "Toggle"
          : "Textbox";
      const name = identifier(key);
      if (used.has(name)) return [];
      used.add(name);
      return [{ name, label: title(key), type }];
    }),
  );
}

export function inferArraySchema(
  rows: Record<string, unknown>[],
  parentName: string,
): InferredSchema {
  const children: InferredChild[] = [];
  if (rows.length) {
    const candidates = [
      ...new Set(rows.flatMap((row) => Object.keys(row))),
    ].slice(0, 50);
    for (const key of candidates) {
      if (isSensitiveName(key)) continue;
      const samples = rows.flatMap((row) =>
        Array.isArray(row[key]) ? (row[key] as unknown[]) : [],
      );
      if (
        !samples.length ||
        !samples.every(
          (item) => item && typeof item === "object" && !Array.isArray(item),
        )
      )
        continue;
      const childRows = samples as Record<string, unknown>[];
      const name = `${parentName}_${identifier(key)}`.slice(0, 48);
      children.push({
        key,
        name,
        label: title(key),
        fields: inferFields(childRows),
        rows: childRows,
      });
    }
  }
  return { fields: inferFields(rows), children };
}

export function objectPayload(
  name: string,
  label: string,
  fields: InferredField[],
) {
  return {
    name,
    label: label.slice(0, 80),
    description: "",
    config: {
      version: 2,
      fields: Object.fromEntries(
        fields.map((field) => [
          field.name,
          {
            type: field.type,
            label: field.label,
            ...(field.unique ? { config: { unique: true } } : {}),
          },
        ]),
      ),
      fieldOrder: fields.map((field) => field.name),
    },
  };
}
