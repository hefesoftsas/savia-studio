import { Upload } from "lucide-react";
import { RequestHelp } from "./request-help";
import { isSampleDestination } from "./request-preflight";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { SaviaRequestApi } from "./savia-request-api";
import type { FlowSummary, RequestFlow, RequestRun } from "./types";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { EnvironmentSelect } from "./request-tools";
import {
  DATASET_LIMITS,
  orderFlowsByDependencies,
  parseDatasetFile,
  parseDependencyMappings,
  readResultPath,
  type DatasetRow,
  type DependencyMapping,
} from "./dataset-parser";

const MAX_SELECTED_FLOWS = 200;
const DISPLAYED_RESULTS = 250;

export function CollectionRunner({
  onRunningChange,
  workspaceEnvironment,
  flows,
  api,
  working,
  onFinish,
}: {
  onRunningChange?: (running: boolean) => void;
  workspaceEnvironment?: { value: RequestRun["environment"] };
  flows: FlowSummary[];
  api: SaviaRequestApi;
  working: boolean;
  onFinish(): void;
}) {
  const [folder, setFolder] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [localEnvironment, setEnvironment] =
    useState<RequestRun["environment"]>();
  const environment = workspaceEnvironment
    ? workspaceEnvironment.value
    : localEnvironment;
  const [live, setLive] = useState(false);

  const [summaryText, setSummaryText] = useState("");
  const [results, setResults] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dataset, setDataset] = useState<{
    name: string;
    rows: DatasetRow[];
  }>();
  const [datasetError, setDatasetError] = useState("");
  const [datasetLoading, setDatasetLoading] = useState(false);
  const mappingId = useId();
  const [mappingSource, setMappingSource] = useState("");
  const [setupError, setSetupError] = useState("");
  useEffect(() => {
    setLive(false);
    setSetupError("");
  }, [environment, selected, mappingSource]);
  const controller = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    onRunningChange?.(running);
    return () => onRunningChange?.(false);
  }, [onRunningChange, running]);
  useEffect(() => () => controller.current?.abort(), []);

  const visible = flows.filter(
    (flow) =>
      !folder ||
      flow.folderPath === folder ||
      flow.folderPath?.startsWith(`${folder}/`),
  );
  const [page, setPage] = useState(0);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const batch = visible.filter((flow) => selectedIds.has(flow.id));
  const pageSize = 100;
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = visible.slice(
    currentPage * pageSize,
    (currentPage + 1) * pageSize,
  );
  const pageSelected = pageRows.every((flow) => selectedIds.has(flow.id));
  const remaining = MAX_SELECTED_FLOWS - selected.length;
  const unselectedCount = pageRows.filter(
    (row) => !selectedIds.has(row.id),
  ).length;
  const datasetRows = dataset?.rows ?? [{}];
  const executionCount = batch.length * datasetRows.length;
  const [previewStart, setPreviewStart] = useState(0);
  const columns = useMemo(
    () => [...new Set(dataset?.rows.flatMap((row) => Object.keys(row)))],
    [dataset],
  );

  async function loadDataset(file?: File) {
    setPreviewStart(0);
    setSetupError("");
    setDatasetError("");
    setLive(false);
    setDataset(undefined);
    if (!file) return;
    setDatasetLoading(true);
    try {
      const parsed = await parseDatasetFile(file);
      setDataset({ name: file.name, rows: parsed.rows });
    } catch (error) {
      setDatasetError(
        error instanceof Error ? error.message : "No se pudo leer el dataset.",
      );
    } finally {
      setDatasetLoading(false);
    }
  }

  function appendResult(row: string) {
    setResults((current) => {
      if (current.length < DISPLAYED_RESULTS) return [...current, row];
      if (current.length === DISPLAYED_RESULTS)
        return [...current, "Se alcanzó el límite de resultados visibles."];
      return current;
    });
  }

  async function run() {
    if (
      controller.current ||
      !batch.length ||
      datasetLoading ||
      datasetError ||
      working
    )
      return;

    let mappings: DependencyMapping[];
    let ordered: FlowSummary[];
    try {
      if (batch.length > MAX_SELECTED_FLOWS)
        throw new Error(
          `Selecciona como máximo ${MAX_SELECTED_FLOWS} flows por lote.`,
        );
      if (executionCount > DATASET_LIMITS.executions)
        throw new Error(
          `El lote supera el límite de ${DATASET_LIMITS.executions} ejecuciones.`,
        );
      mappings = parseDependencyMappings(
        mappingSource,
        batch.map((flow) => flow.id),
      );
      ordered = orderFlowsByDependencies(batch, mappings);

      setSetupError("");
    } catch (error) {
      setSetupError(
        error instanceof Error
          ? error.message
          : "Revisa la configuración del lote.",
      );
      return;
    }
    if (
      live &&
      !window.confirm(
        `¿Ejecutar ${executionCount} requests reales con el dataset actual? Pueden modificar datos externos.`,
      )
    )
      return;

    const action = new AbortController();
    controller.current = action;
    setSummaryText("");
    setResults([]);
    setRunning(true);
    let completed = 0;
    let failed = 0;
    let started = false;
    try {
      const loaded = new Map<string, RequestFlow>();

      for (const flow of ordered) {
        if (action.signal.aborted) break;
        try {
          loaded.set(flow.id, await api.readFlow(flow.id, action.signal));
        } catch (error) {
          if (action.signal.aborted) break;
          // Missing entries are handled before a live batch or per row in simulation.
        }
      }

      if (live && !action.signal.aborted) {
        const blocked = ordered.find(({ id }) => {
          const flow = loaded.get(id);
          return (
            !flow ||
            flow.steps.some((step) =>
              isSampleDestination(step.url, flow.input, datasetRows),
            )
          );
        });
        if (blocked) {
          setSetupError(
            loaded.has(blocked.id)
              ? `${blocked.name} tiene un destino de ejemplo. Corrígelo o simula el lote.`
              : `No se pudo cargar ${blocked.name}. No se inició el lote real.`,
          );
          setLive(false);
          return;
        }
        const invalidMapping = mappings.findIndex(
          (mapping) =>
            !Object.hasOwn(
              loaded.get(mapping.targetFlowId)!.input,
              mapping.targetInput,
            ),
        );
        if (invalidMapping !== -1) {
          setSetupError(
            `El input de destino del mapeo ${invalidMapping + 1} no existe. Revisa las dependencias.`,
          );
          setLive(false);
          return;
        }
        if (dataset) {
          const inputs = new Set(
            [...loaded.values()].flatMap((flow) => Object.keys(flow.input)),
          );
          const unmatched = dataset.rows.findIndex(
            (row) => !Object.keys(row).some((key) => inputs.has(key)),
          );
          if (unmatched !== -1) {
            setSetupError(
              `La fila ${unmatched + 1} no coincide con ningún input del lote. Revisa las columnas o quita el dataset.`,
            );
            setPreviewStart(
              Math.floor(unmatched / DATASET_LIMITS.previewRows) *
                DATASET_LIMITS.previewRows,
            );
            setLive(false);
            return;
          }
        }
      }
      for (let rowIndex = 0; rowIndex < datasetRows.length; rowIndex++) {
        if (action.signal.aborted) break;
        const outputs = new Map<string, Record<string, unknown> | null>();
        const row = datasetRows[rowIndex];
        for (const summary of ordered) {
          if (action.signal.aborted) break;
          const flow = loaded.get(summary.id);
          const prefix = dataset ? `Fila ${rowIndex + 1} · ` : "";
          if (!flow) {
            outputs.set(summary.id, null);
            failed++;
            appendResult(
              `${prefix}${summary.name} · No se pudo cargar el flow`,
            );
            continue;
          }
          const input: Record<string, string> = { ...flow.input };
          for (const [key, value] of Object.entries(row))
            if (Object.hasOwn(flow.input, key)) input[key] = value;
          let dependencyFailure = false;
          for (const mapping of mappings.filter(
            (item) => item.targetFlowId === summary.id,
          )) {
            if (!Object.hasOwn(flow.input, mapping.targetInput)) {
              dependencyFailure = true;
              break;
            }
            const value = readResultPath(
              outputs.get(mapping.sourceFlowId) ?? null,
              mapping.sourcePath,
            );
            if (value === undefined || value === null) {
              dependencyFailure = true;
              break;
            }
            const serialized =
              typeof value === "string" ? value : JSON.stringify(value);
            if (serialized === undefined) {
              dependencyFailure = true;
              break;
            }
            input[mapping.targetInput] = serialized;
          }
          if (dependencyFailure) {
            outputs.set(summary.id, null);
            failed++;
            appendResult(
              `${prefix}${summary.name} · No se ejecutó: falta una salida requerida`,
            );
            continue;
          }
          started = true;
          try {
            const result = await api.run(
              summary.id,
              live ? "live" : "mock",
              input,
              {
                environment,
                signal: action.signal,
              },
            );
            if (action.signal.aborted) break;
            outputs.set(
              summary.id,
              result.status === "success" ? result.result : null,
            );
            if (result.status === "success") {
              completed++;
              appendResult(`${prefix}${summary.name} · Completado`);
            } else {
              failed++;
              appendResult(
                `${prefix}${summary.name} · ${result.error ?? "No completado"}`,
              );
            }
          } catch (error) {
            if (action.signal.aborted) break;
            outputs.set(summary.id, null);
            failed++;
            appendResult(
              `${prefix}${summary.name} · ${error instanceof Error ? error.message : "Error de ejecución"}`,
            );
          }
        }
      }
    } finally {
      if (action.signal.aborted)
        setSummaryText(
          "Lote detenido. Revisa el historial antes de volver a ejecutar.",
        );
      else if (started || failed)
        setSummaryText(
          `Lote terminado · Correctas ${completed} · Fallidas ${failed}`,
        );
      if (started || action.signal.aborted) onFinish();
      controller.current = null;
      setRunning(false);
    }
  }

  const previewRows =
    dataset?.rows.slice(
      previewStart,
      previewStart + DATASET_LIMITS.previewRows,
    ) ?? [];
  return (
    <section className="min-w-0 space-y-3 rounded-md border p-4 text-sm">
      <h2 className="font-semibold">Ejecutar colección</h2>
      <p className="text-muted-foreground">
        Las columnas reemplazan los inputs del mismo nombre. Las dependencias se
        aplican después.
      </p>
      <fieldset
        disabled={working || running || datasetLoading}
        className="min-w-0 space-y-3"
      >
        <label className="grid gap-1">
          Carpeta del lote
          <select
            className="h-9 rounded-md border bg-background px-2"
            value={folder}
            onChange={(event) => {
              setFolder(event.target.value);
              setPage(0);
              setSelected([]);
            }}
          >
            <option value="">Todas las carpetas</option>
            {[...new Set(flows.map((flow) => flow.folderPath).filter(Boolean))]
              .sort()
              .map((path) => (
                <option key={path}>{path}</option>
              ))}
          </select>
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!pageRows.length || (!pageSelected && !remaining)}
          onClick={() =>
            setSelected(
              pageSelected
                ? selected.filter(
                    (id) => !pageRows.some((flow) => flow.id === id),
                  )
                : [
                    ...new Set([
                      ...selected,
                      ...pageRows.map((flow) => flow.id),
                    ]),
                  ].slice(0, MAX_SELECTED_FLOWS),
            )
          }
        >
          {pageCount > 1
            ? pageSelected
              ? "Desmarcar página"
              : !remaining
                ? "Límite alcanzado"
                : unselectedCount > remaining
                  ? `Marcar ${remaining} disponibles`
                  : "Marcar página"
            : pageSelected
              ? "Desmarcar todos"
              : "Marcar todos"}
        </Button>
        {pageCount > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!currentPage}
              onClick={() => setPage(currentPage - 1)}
            >
              Anterior
            </Button>
            <span>
              Página {currentPage + 1} de {pageCount} · {batch.length} de{" "}
              {MAX_SELECTED_FLOWS} seleccionados
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={currentPage + 1 >= pageCount}
              onClick={() => setPage(currentPage + 1)}
            >
              Siguiente
            </Button>
          </div>
        )}
        <div className="grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">
          {pageRows.map((flow) => (
            <label key={flow.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={selectedIds.has(flow.id)}
                disabled={
                  selected.length >= MAX_SELECTED_FLOWS &&
                  !selectedIds.has(flow.id)
                }
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? [...selected, flow.id]
                      : selected.filter((id) => id !== flow.id),
                  )
                }
              />
              {flow.name}
            </label>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => fileInput.current?.click()}
          >
            <Upload aria-hidden="true" />
            {dataset ? "Cambiar dataset" : "Cargar dataset"}
          </Button>
          <span className="text-xs text-muted-foreground">
            Excel, CSV o JSON
          </span>
          <RequestHelp label="Ayuda del dataset">
            Hasta 5 MB, 500 filas y 100 columnas. Vacío borra el valor del input
            en esa ejecución. Sin cambio conserva el valor guardado.
          </RequestHelp>
          <input
            hidden
            ref={fileInput}
            type="file"
            accept=".xlsx,.xls,.csv,.json,application/json,text/csv"
            aria-label="Dataset de prueba"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void loadDataset(file);
            }}
          />
        </div>
        {datasetLoading ? <p role="status">Leyendo dataset…</p> : null}
        {datasetError ? (
          <p role="alert" className="text-destructive">
            {datasetError}
          </p>
        ) : null}
        {dataset ? (
          <div className="min-w-0 space-y-2 rounded-md border p-2 [overflow-wrap:anywhere]">
            <p>
              {dataset.name}: {dataset.rows.length}{" "}
              {dataset.rows.length === 1 ? "fila" : "filas"} · {columns.length}{" "}
              {columns.length === 1 ? "columna" : "columnas"}
            </p>
            <div className="overflow-x-auto">
              <table
                aria-label="Vista previa del dataset"
                className="w-full text-left text-xs"
              >
                <thead>
                  <tr>
                    <th scope="col" className="p-1">
                      Fila
                    </th>
                    {columns.map((column) => (
                      <th key={column} scope="col" className="min-w-20 p-1">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row, index) => (
                    <tr key={index + previewStart}>
                      <th scope="row" className="p-1">
                        {previewStart + index + 1}
                      </th>
                      {columns.map((column) => (
                        <td key={column} className="max-w-48 truncate p-1">
                          {row[column] || (
                            <span className="italic text-muted-foreground">
                              {Object.hasOwn(row, column)
                                ? "Vacío"
                                : "Sin cambio"}
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {dataset.rows.length > DATASET_LIMITS.previewRows && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label="Filas anteriores"
                  disabled={previewStart === 0}
                  onClick={() =>
                    setPreviewStart(previewStart - DATASET_LIMITS.previewRows)
                  }
                >
                  Anterior
                </Button>
                <span role="status" className="text-xs">
                  {previewRows.length === 1
                    ? `Fila ${previewStart + 1}`
                    : `Filas ${previewStart + 1}–${previewStart + previewRows.length}`}{" "}
                  de {dataset.rows.length}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label="Filas siguientes"
                  disabled={
                    previewStart + previewRows.length >= dataset.rows.length
                  }
                  onClick={() =>
                    setPreviewStart(previewStart + DATASET_LIMITS.previewRows)
                  }
                >
                  Siguiente
                </Button>
              </div>
            )}
          </div>
        ) : null}
        {(dataset || datasetError) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void loadDataset()}
          >
            Quitar dataset
          </Button>
        )}
        <div className="grid gap-1">
          <div className="flex items-center gap-1">
            <label htmlFor={mappingId}>Mapeo de dependencias</label>
            <RequestHelp label="Ejemplo de mapeo de dependencias">
              {
                '[{ "sourceFlowId": "login", "sourcePath": "token", "targetFlowId": "profile", "targetInput": "accessToken" }]'
              }
            </RequestHelp>
          </div>
          <Textarea
            id={mappingId}
            value={mappingSource}
            onChange={(event) => {
              setMappingSource(event.target.value);
            }}
            rows={4}
            placeholder="Opcional · Pega una lista JSON"
          />
        </div>
        {!workspaceEnvironment && (
          <EnvironmentSelect
            value={environment}
            onChange={setEnvironment}
            disabled={running}
          />
        )}
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={live}
            onChange={(event) => setLive(event.target.checked)}
          />
          Ejecutar en modo real
        </label>
      </fieldset>
      {setupError ? (
        <p role="alert" className="text-destructive">
          {setupError}
        </p>
      ) : null}
      <p role="status">
        {executionCount} {executionCount === 1 ? "ejecución" : "ejecuciones"} en
        el lote.
      </p>
      {running ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => controller.current?.abort()}
        >
          Detener lote
        </Button>
      ) : (
        <Button
          type="button"
          disabled={
            working || datasetLoading || !!datasetError || !batch.length
          }
          onClick={() => void run()}
        >
          {live ? "Ejecutar lote real" : "Simular lote"} ({executionCount})
        </Button>
      )}
      {summaryText && (
        <p role="status" className="mt-2 font-medium">
          {summaryText}
        </p>
      )}
      <ol aria-live="polite" className="max-h-64 overflow-y-auto">
        {results.map((row, index) => (
          <li key={index}>{row}</li>
        ))}
      </ol>
    </section>
  );
}
