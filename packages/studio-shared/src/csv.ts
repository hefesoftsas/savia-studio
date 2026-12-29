import {
  fieldEntries,
  R2_ATTACHMENT_TYPE,
  validateRecord,
  type StudioObject,
} from "./metadata";
import { parseCurrencyValue, parseNumberValue } from "./spreadsheet-inference";

export const CSV_IMPORT_MAX_ROWS = 1000;
export const CSV_IMPORT_MAX_LENGTH = 1024 * 1024;

function detectCsvDelimiter(text: string): "," | ";" {
  let quoted = false;
  let hasText = false;
  let hasSemicolon = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        hasText = true;
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (quoted) {
      hasText = true;
    } else if (char === ",") {
      return ",";
    } else if (char === ";") {
      hasSemicolon = true;
    } else if (char === "\n" || char === "\r") {
      if (hasText || hasSemicolon) break;
    } else {
      hasText = true;
    }
  }
  return hasSemicolon ? ";" : ",";
}

export function parseCsv(
  text: string,
  maxRows = CSV_IMPORT_MAX_ROWS,
): { headers: string[]; rows: string[][] } {
  const { headers, rows } = parseCsvWithSourceRows(text, maxRows);
  return { headers, rows };
}

/** Keep the physical start line of each data row in the same pass as parsing. */
export function parseCsvWithSourceRows(
  text: string,
  maxRows = CSV_IMPORT_MAX_ROWS,
): { headers: string[]; rows: string[][]; sourceRows: number[] } {
  text = text.replace(/^\uFEFF/, "");
  const delimiter = detectCsvDelimiter(text);
  const rows: string[][] = [];
  const sourceRows: number[] = [];
  let line = 1;
  let rowStart = 1;
  let row: string[] = [],
    cell = "",
    quoted = false,
    endedQuote = false;
  const finishCell = () => {
    row.push(cell);
    cell = "";
    endedQuote = false;
  };
  const finishRow = () => {
    finishCell();
    if (row.some((v) => v !== "")) {
      if (rows.length) sourceRows.push(rowStart);
      rows.push(row);
    }
    row = [];
    if (rows.length > maxRows + 1)
      throw new Error(`Máximo ${maxRows} filas por importación.`);
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          endedQuote = true;
        }
      } else {
        if (ch === "\r" || (ch === "\n" && text[i - 1] !== "\r")) line++;
        cell += ch;
      }
    } else if (ch === '"') {
      if (cell || endedQuote)
        throw new Error(
          "CSV inválido: comillas fuera de una celda entrecomillada.",
        );
      quoted = true;
    } else if (ch === delimiter) finishCell();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      finishRow();
      rowStart = ++line;
    } else {
      if (endedQuote)
        throw new Error(
          "CSV inválido: texto después de las comillas de cierre.",
        );
      cell += ch;
    }
  }
  if (quoted) throw new Error("CSV inválido: faltan comillas de cierre.");
  if (cell || row.length || endedQuote) finishRow();
  const headers = (rows.shift() ?? []).map((h) => h.trim());
  if (!headers.length || headers.some((h) => !h))
    throw new Error("El CSV necesita encabezados no vacíos.");
  if (new Set(headers).size !== headers.length)
    throw new Error("Los encabezados del CSV deben ser únicos.");
  if (headers.length > 105) throw new Error("Máximo 105 columnas.");
  for (const [i, values] of rows.entries())
    if (values.length !== headers.length)
      throw new Error(
        `Fila ${sourceRows[i]}: se esperaban ${headers.length} columnas y hay ${values.length}.`,
      );
  return { headers, rows, sourceRows };
}

export function mapCsvRow(
  object: StudioObject,
  headers: string[],
  values: string[],
  mapping: Record<string, string>,
) {
  const input: Record<string, unknown> = {};
  const conversionErrors: Record<string, string> = {};
  headers.forEach((header, index) => {
    const key = mapping[header];
    if (!key) return;
    const field = object.config.fields[key];
    if (!field) {
      conversionErrors[key] = `Campo desconocido: ${key}`;
      return;
    }
    const raw = values[index] ?? "";
    if (raw === "") {
      if (field.defaultValue === undefined) input[key] = null;
      return;
    }
    if (field.config?.multiple || field.type === "MultiSelect") {
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error();
        input[key] = parsed;
      } catch {
        conversionErrors[key] =
          `${field.label}: use a JSON array for multiple values.`;
      }
    } else if (
      ["Number", "Currency", "Percentage", "Rating"].includes(field.type)
    ) {
      const value =
        field.type === "Currency"
          ? parseCurrencyValue(raw, String(field.config?.currency || "COP"))
          : field.type === "Number"
            ? parseNumberValue(raw)
            : Number(raw);
      if (value === null || !Number.isFinite(value))
        conversionErrors[key] = `${field.label}: número inválido.`;
      else input[key] = value;
    } else if (field.type === "Toggle") {
      if (/^(true|1|sí|si)$/i.test(raw)) input[key] = true;
      else if (/^(false|0|no)$/i.test(raw)) input[key] = false;
      else
        conversionErrors[key] = `${field.label}: usa true/false, sí/no o 1/0.`;
    } else input[key] = raw;
  });
  const validated = validateRecord(object, input);
  return {
    data: validated.data,
    errors: { ...validated.errors, ...conversionErrors },
  };
}

function quoteCsvCell(text: string): string {
  return '"' + text.replace(/"/g, '""') + '"';
}

export function csvCell(value: unknown): string {
  let text =
    value === null || value === undefined
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  // Prevent spreadsheet formula execution while retaining negative numeric values.
  if (typeof value === "string" && /^[\s]*[=+\-@\t\r]/.test(text))
    text = "'" + text;
  return quoteCsvCell(text);
}

/** Encodes values for the import API. Downloadable CSVs use csvLine. */
export function csvImportLine(
  values: readonly (string | number | boolean | null)[],
): string {
  return (
    values.map((value) => quoteCsvCell(String(value ?? ""))).join(",") + "\r\n"
  );
}
export function csvHeaders(object: StudioObject) {
  return [
    "id",
    ...fieldEntries(object)
      .filter(([, field]) => field.type !== R2_ATTACHMENT_TYPE)
      .map(([key]) => key),
    "created_at",
    "updated_at",
  ];
}
export function csvLine(values: unknown[]) {
  return values.map(csvCell).join(",") + "\r\n";
}
