export const DATASET_LIMITS = {
  fileBytes: 5_000_000,
  rows: 500,
  columns: 100,
  cellCharacters: 10_000,
  executions: 5_000,
  previewRows: 5,
} as const;

export type DatasetRow = Record<string, string>;
export type DatasetFormat = "csv" | "json" | "excel";
export type DependencyMapping = {
  sourceFlowId: string;
  sourcePath: string;
  targetFlowId: string;
  targetInput: string;
};

export function parseDependencyMappings(
  source: string,
  selectedFlowIds: string[],
): DependencyMapping[] {
  if (!source.trim()) return [];
  let values: unknown;
  try {
    values = JSON.parse(source);
  } catch {
    throw new Error("El mapeo de dependencias debe ser JSON válido.");
  }
  if (!Array.isArray(values))
    throw new Error("El mapeo debe ser una lista JSON de conexiones.");
  const seenTargets = new Set<string>();
  return values.map((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error(`El mapeo ${index + 1} debe ser un objeto.`);
    const item = value as Record<string, unknown>;
    const mapping: DependencyMapping = {
      sourceFlowId:
        typeof item.sourceFlowId === "string" ? item.sourceFlowId.trim() : "",
      sourcePath:
        typeof item.sourcePath === "string" ? item.sourcePath.trim() : "",
      targetFlowId:
        typeof item.targetFlowId === "string" ? item.targetFlowId.trim() : "",
      targetInput:
        typeof item.targetInput === "string" ? item.targetInput.trim() : "",
    };
    if (
      !mapping.sourceFlowId ||
      !mapping.targetFlowId ||
      mapping.sourcePath.split(".").some((part) => !part.trim()) ||
      !mapping.targetInput
    )
      throw new Error(
        `El mapeo ${index + 1} necesita origen, ruta de salida, destino e input.`,
      );
    if (mapping.sourceFlowId === mapping.targetFlowId)
      throw new Error(
        `El mapeo ${index + 1} crea una dependencia circular consigo mismo.`,
      );
    if (
      !selectedFlowIds.includes(mapping.sourceFlowId) ||
      !selectedFlowIds.includes(mapping.targetFlowId)
    )
      throw new Error(
        `El mapeo ${index + 1} usa un flow que no está seleccionado.`,
      );
    const targetKey = `${mapping.targetFlowId}\u0000${mapping.targetInput}`;
    if (seenTargets.has(targetKey))
      throw new Error(
        `El input «${mapping.targetInput}» de ${mapping.targetFlowId} tiene más de un origen.`,
      );
    seenTargets.add(targetKey);
    return mapping;
  });
}

export function orderFlowsByDependencies<T extends { id: string }>(
  flows: T[],
  mappings: DependencyMapping[],
): T[] {
  const byId = new Map(flows.map((flow) => [flow.id, flow]));
  const incoming = new Map(flows.map((flow) => [flow.id, 0]));
  const outgoing = new Map(flows.map((flow) => [flow.id, new Set<string>()]));
  for (const mapping of mappings) {
    const targets = outgoing.get(mapping.sourceFlowId)!;
    if (!targets.has(mapping.targetFlowId)) {
      targets.add(mapping.targetFlowId);
      incoming.set(
        mapping.targetFlowId,
        incoming.get(mapping.targetFlowId)! + 1,
      );
    }
  }
  const ready = flows.filter((flow) => incoming.get(flow.id) === 0);
  const ordered: T[] = [];
  for (let cursor = 0; cursor < ready.length; cursor++) {
    const next = ready[cursor]!;
    ordered.push(next);
    for (const target of outgoing.get(next.id)!) {
      incoming.set(target, incoming.get(target)! - 1);
      if (incoming.get(target) === 0) ready.push(byId.get(target)!);
    }
  }
  if (ordered.length !== flows.length)
    throw new Error("El mapeo de dependencias contiene un ciclo.");
  return ordered;
}

export function readResultPath(
  result: Record<string, unknown> | null,
  path: string,
): unknown {
  let current: unknown = result;
  for (const segment of path.split(".")) {
    if (
      !segment ||
      !current ||
      typeof current !== "object" ||
      !Object.hasOwn(current, segment)
    )
      return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function normalizeRows(values: unknown[]): DatasetRow[] {
  if (!values.length) throw new Error("El dataset no contiene filas.");
  if (values.length > DATASET_LIMITS.rows)
    throw new Error(
      `El dataset supera el límite de ${DATASET_LIMITS.rows} filas.`,
    );
  const columns = new Set<string>();
  const rows = values.map((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error(`La fila ${index + 1} debe ser un objeto con columnas.`);
    const row: DatasetRow = Object.create(null) as DatasetRow;
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length)
      throw new Error(`La fila ${index + 1} no contiene columnas.`);
    if (entries.length > DATASET_LIMITS.columns)
      throw new Error(
        `La fila ${index + 1} supera el límite de ${DATASET_LIMITS.columns} columnas.`,
      );
    for (const [rawKey, rawValue] of entries) {
      const key = rawKey.trim();
      if (!key)
        throw new Error(`La fila ${index + 1} tiene una columna sin nombre.`);
      if (["__proto__", "prototype", "constructor"].includes(key))
        throw new Error(`La columna «${key}» no está permitida.`);
      if (Object.hasOwn(row, key))
        throw new Error(
          `La fila ${index + 1} contiene nombres de columna duplicados.`,
        );
      if (key.length > DATASET_LIMITS.cellCharacters)
        throw new Error("El encabezado supera el límite de caracteres.");
      columns.add(key);
      if (columns.size > DATASET_LIMITS.columns)
        throw new Error(
          `El dataset supera el límite de ${DATASET_LIMITS.columns} columnas.`,
        );
      if (typeof rawValue === "number" && !Number.isFinite(rawValue))
        throw new Error(
          `La fila ${index + 1} contiene un número fuera de rango.`,
        );
      if (rawValue === null || rawValue === undefined) row[key] = "";
      else if (["string", "number", "boolean"].includes(typeof rawValue))
        row[key] = String(rawValue);
      else
        throw new Error(
          `La celda «${key}» de la fila ${index + 1} debe ser texto, número o booleano.`,
        );
      if (row[key].length > DATASET_LIMITS.cellCharacters)
        throw new Error(
          `La celda «${key}» de la fila ${index + 1} supera el límite de caracteres.`,
        );
    }
    return row;
  });
  return rows;
}

function parseCsv(source: string): DatasetRow[] {
  const records: string[][] = [];
  let row: string[] = [],
    cell = "",
    closed = false,
    quoted = false;
  const text = source.replace(/^\uFEFF/, "");
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (closed && char !== "," && char !== "\n" && char !== "\r")
      throw new Error(
        "El CSV tiene texto después de una celda entre comillas.",
      );
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === '"')
      throw new Error(
        "El CSV tiene comillas dentro de una celda sin delimitar.",
      );
    else if (char === ",") {
      closed = false;
      if (row.length + 1 >= DATASET_LIMITS.columns)
        throw new Error(
          `El dataset supera el límite de ${DATASET_LIMITS.columns} columnas.`,
        );
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      row.push(cell);
      cell = "";
      if (closed || row.length > 1 || row.some((part) => part.trim()))
        records.push(row);
      closed = false;
      row = [];
      if (records.length > DATASET_LIMITS.rows + 1)
        throw new Error(
          `El dataset supera el límite de ${DATASET_LIMITS.rows} filas.`,
        );
    } else cell += char;
    if (cell.length > DATASET_LIMITS.cellCharacters)
      throw new Error("La celda CSV supera el límite de caracteres.");
  }
  if (quoted)
    throw new Error("El CSV tiene una celda entre comillas sin cerrar.");
  row.push(cell);
  if (closed || row.length > 1 || row.some((part) => part.trim()))
    records.push(row);
  return parseTable(records, "CSV");
}

function parseTable(records: string[][], format: "CSV" | "Excel") {
  if (!records.length) throw new Error(`El ${format} está vacío.`);
  const headers = records[0].map((value) => value.trim());
  if (headers.length > DATASET_LIMITS.columns)
    throw new Error(
      `El dataset supera el límite de ${DATASET_LIMITS.columns} columnas.`,
    );
  if (headers.some((value) => !value))
    throw new Error(`Cada columna de ${format} debe tener un encabezado.`);
  if (new Set(headers).size !== headers.length)
    throw new Error(`El ${format} contiene encabezados duplicados.`);
  return normalizeRows(
    records.slice(1).map((record, index) => {
      if (record.length !== headers.length)
        throw new Error(
          `La fila ${index + 2} tiene un número distinto de columnas.`,
        );
      return Object.fromEntries(
        headers.map((header, column) => [header, record[column]]),
      );
    }),
  );
}

export function parseDatasetJson(source: string): DatasetRow[] {
  let value: unknown;
  try {
    value = JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("El JSON del dataset no es válido.");
  }
  const records = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? ((value as Record<string, unknown>).rows ??
        (value as Record<string, unknown>).data)
      : undefined;
  if (!Array.isArray(records))
    throw new Error(
      "El JSON debe ser una lista de objetos o contener una lista «rows».",
    );
  return normalizeRows(records);
}

export function parseDatasetCsv(source: string): DatasetRow[] {
  if (source.length > DATASET_LIMITS.fileBytes)
    throw new Error("El dataset supera el límite de 5 MB.");
  return parseCsv(source);
}

export async function parseDatasetFile(
  file: File,
): Promise<{ rows: DatasetRow[]; format: DatasetFormat }> {
  if (file.size > DATASET_LIMITS.fileBytes)
    throw new Error("El dataset supera el límite de 5 MB.");
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "json")
    return { rows: parseDatasetJson(await file.text()), format: "json" };
  if (extension === "csv")
    return { rows: parseDatasetCsv(await file.text()), format: "csv" };
  if (extension === "xlsx" || extension === "xls") {
    const XLSX = await import("xlsx");
    let workbook;
    try {
      workbook = XLSX.read(await file.arrayBuffer(), {
        type: "array",
        cellDates: false,
        raw: false,
        sheets: 0,
        sheetRows: DATASET_LIMITS.rows + 2,
      });
    } catch {
      throw new Error("No se pudo leer el archivo Excel.");
    }
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet?.["!ref"]) throw new Error("El Excel no contiene datos.");
    const range = XLSX.utils.decode_range(sheet["!fullref"] ?? sheet["!ref"]);
    if (range.e.c - range.s.c + 1 > DATASET_LIMITS.columns)
      throw new Error(
        `El dataset supera el límite de ${DATASET_LIMITS.columns} columnas.`,
      );
    if (range.e.r > DATASET_LIMITS.rows)
      throw new Error(
        `La hoja supera el límite de ${DATASET_LIMITS.rows} filas de datos. Elimina las filas vacías.`,
      );
    const records = XLSX.utils.sheet_to_json<string[]>(sheet, {
      header: 1,
      defval: "",
      raw: false,
      blankrows: false,
    });
    return { rows: parseTable(records, "Excel"), format: "excel" };
  }
  throw new Error("Usa un archivo Excel .xlsx/.xls, CSV o JSON.");
}
