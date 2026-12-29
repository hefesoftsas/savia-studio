import {
  CSV_IMPORT_MAX_LENGTH,
  CSV_IMPORT_MAX_ROWS,
  csvImportLine,
} from "@savia/studio-shared/csv";

export type ImportSourceRow = { position: number; values: string[] };
export type ImportFailure = ImportSourceRow & {
  status: "error" | "skipped" | "oversized";
  reason?: string;
};
export type ImportBatch = { csv: string; rows: ImportSourceRow[] };

export function planCollectionImport(
  headers: string[],
  rows: ImportSourceRow[],
) {
  const header = "\uFEFF" + csvImportLine(headers);
  const batches: ImportBatch[] = [];
  const oversized: ImportFailure[] = [];
  let csv = header;
  let batchRows: ImportSourceRow[] = [];
  const flush = () => {
    batches.push({ csv, rows: batchRows });
    csv = header;
    batchRows = [];
  };
  for (const row of rows) {
    const line = csvImportLine(row.values);
    if (header.length + line.length > CSV_IMPORT_MAX_LENGTH) {
      oversized.push({ ...row, status: "oversized" });
      continue;
    }
    if (
      batchRows.length &&
      (batchRows.length === CSV_IMPORT_MAX_ROWS ||
        csv.length + line.length > CSV_IMPORT_MAX_LENGTH)
    )
      flush();
    csv += line;
    batchRows.push(row);
  }
  if (batchRows.length) flush();
  return { batches, oversized };
}

/** A commit must account for every input row before its results are accepted. */
export function readCollectionImportResult(
  batch: ImportBatch,
  expectedImportId: string,
  response: unknown,
): { created: number; failures: ImportFailure[] } | undefined {
  if (!response || typeof response !== "object") return;
  const { importId, total, data, summary } = response as {
    importId?: unknown;
    total?: unknown;
    data?: unknown;
    summary?: Record<string, unknown>;
  };
  if (importId !== expectedImportId || total !== batch.rows.length) return;
  if (!Array.isArray(data) || data.length !== batch.rows.length || !summary)
    return;
  const seen = new Set<number>();
  const failures: ImportFailure[] = [];
  let created = 0;
  let skipped = 0;
  let errors = 0;
  for (const result of data) {
    if (!result || typeof result !== "object") return;
    const index = result.row - 2;
    if (
      !Number.isInteger(result.row) ||
      index < 0 ||
      index >= batch.rows.length ||
      seen.has(index)
    )
      return;
    seen.add(index);
    if (result.status === "created") created++;
    else if (result.status === "skipped" || result.status === "error") {
      if (result.status === "skipped") skipped++;
      else errors++;
      failures.push({
        ...batch.rows[index],
        status: result.status,
        ...(typeof result.error === "string" ? { reason: result.error } : {}),
      });
    } else return;
  }
  if (
    summary.created !== created ||
    summary.skipped !== skipped ||
    summary.errors !== errors
  )
    return;
  return { created, failures };
}

/** UTF-8 BOM and quoting support spreadsheet apps; prefix formula inputs. */
export function collectionImportReport(
  headers: string[],
  failures: ImportFailure[],
  labels: [string, string, string],
  statusFor: (failure: ImportFailure) => string,
  reasonFor: (failure: ImportFailure) => string,
) {
  const line = (values: (string | number)[]) =>
    csvImportLine(
      values.map((value) =>
        typeof value === "string" &&
        (/^[\t\r\n]/.test(value) || /^[\s\u0000-\u001f]*[=+\-@]/.test(value))
          ? "'" + value
          : value,
      ),
    );
  return (
    "\uFEFF" +
    line([...labels, ...headers]) +
    failures
      .map((failure) =>
        line([
          failure.position,
          statusFor(failure),
          reasonFor(failure),
          ...failure.values,
        ]),
      )
      .join("")
  );
}
