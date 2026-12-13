import { useLayoutEffect, useRef, useMemo, useState } from "react";
import {
  History,
  Download,
  RefreshCw,
  CheckCircle2,
  CircleX,
  Clock3,
  CircleMinus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { JsonDiff } from "./json-diff";
import { environmentNames } from "./request-tools";
import type { RequestRun } from "./types";

type StatusFilter = "all" | "success" | "running" | "failed" | "cancelled";
type ModeFilter = "all" | RequestRun["mode"];
function runState(status: string) {
  switch (status) {
    case "success":
      return { label: "Completado", Icon: CheckCircle2 };
    case "running":
      return { label: "En curso", Icon: Clock3 };
    case "cancelled":
      return { label: "Cancelada", Icon: CircleMinus };
    default:
      return { label: "No completado", Icon: CircleX };
  }
}
const SLOW_RUN_MS = 5000;

export function HistoryPanel({
  active = true,
  runs,
  working,
  loadState = "ready",
  onRefresh,
  onSelect,
  onLoadMore,
  hasMore = false,
}: {
  active?: boolean;
  runs: RequestRun[];
  working: boolean;
  loadState?: "loading" | "error" | "ready";
  onRefresh(): void;
  onSelect(run: RequestRun): void;
  onLoadMore?(): Promise<void>;
  hasMore?: boolean;
}) {
  const anchor = useRef<{ button: HTMLButtonElement; top: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const saved = anchor.current;
    if (!saved) return;
    if (!active) {
      const back = document.getElementById("request-return-history");
      back?.focus({ preventScroll: true });
      back?.scrollIntoView?.({ block: "center" });
      return;
    }
    anchor.current = null;
    if (!saved.button.isConnected) return;
    saved.button.focus({ preventScroll: true });
    let parent = saved.button.parentElement;
    while (
      parent &&
      parent !== document.body &&
      !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)
    )
      parent = parent.parentElement;
    const scroller =
      parent && parent !== document.body ? parent : document.scrollingElement;
    if (scroller)
      scroller.scrollTop +=
        saved.button.getBoundingClientRect().top - saved.top;
  }, [active]);
  const [search, setSearch] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [modeFilter, setModeFilter] = useState<ModeFilter>("all");
  const [comparisonIds, setComparisonIds] = useState<string[]>([]);
  const visibleRuns = useMemo(
    () =>
      runs.filter((run) => {
        const matchesStatus =
          statusFilter === "all" || run.status === statusFilter;
        const term = search.trim().toLowerCase();
        const matchesSearch =
          !term ||
          [
            run.id,
            run.flowId,
            run.status,
            run.mode,
            run.environment ? environmentNames[run.environment] : "Base",
            run.environment,
            run.mode === "mock" ? "Simulado" : "Real",
            runState(run.status).label,
            run.createdAt,
            new Date(run.createdAt).toLocaleString("es-CO"),
            run.error,
            ...run.steps.flatMap((step) => [
              step.name,
              step.status,
              step.httpStatus,
              step.error,
            ]),
          ].some((value) =>
            String(value ?? "")
              .toLowerCase()
              .includes(term),
          );
        return (
          matchesStatus &&
          matchesSearch &&
          (modeFilter === "all" || run.mode === modeFilter)
        );
      }),
    [modeFilter, runs, search, statusFilter],
  );
  const finalizedRuns = visibleRuns.filter(
    (run) => run.status === "success" || run.status === "failed",
  );
  const successfulRuns = finalizedRuns.filter(
    (run) => run.status === "success",
  );
  const totalDuration = finalizedRuns.reduce(
    (total, run) =>
      total +
      run.steps.reduce((duration, step) => duration + step.durationMs, 0),
    0,
  );
  const failedRuns = visibleRuns.filter((run) => run.status === "failed");
  const slowRuns = visibleRuns.filter(
    (run) =>
      run.status !== "running" &&
      run.steps.reduce((sum, step) => sum + step.durationMs, 0) >= SLOW_RUN_MS,
  );
  const environmentMetrics = (
    [undefined, "development", "test", "production"] as const
  ).map((environment) => {
    const envRuns = finalizedRuns.filter(
      (run) => run.environment === environment,
    );
    const duration = envRuns.reduce(
      (total, run) =>
        total + run.steps.reduce((sum, step) => sum + step.durationMs, 0),
      0,
    );
    return {
      environment,
      count: envRuns.length,
      averageMs: envRuns.length ? duration / envRuns.length : null,
    };
  });
  const selectedIds = comparisonIds.filter((id) =>
    runs.some((run) => run.id === id),
  );
  const comparisonRuns = selectedIds
    .map((id) => runs.find((run) => run.id === id))
    .filter((run): run is RequestRun => Boolean(run))
    .sort(
      (left, right) =>
        new Date(left.createdAt).getTime() -
        new Date(right.createdAt).getTime(),
    );

  function toggleComparison(runId: string, checked: boolean) {
    setComparisonIds((previous) => {
      const current = previous.filter((id) =>
        runs.some((run) => run.id === id),
      );
      if (checked) return current.length < 2 ? [...current, runId] : current;
      return current.filter((id) => id !== runId);
    });
  }

  async function loadMore() {
    if (!onLoadMore || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      await onLoadMore();
    } catch {
      setLoadMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section
      hidden={!active}
      aria-labelledby="request-history-title"
      className="@container/history min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold" id="request-history-title">
            Últimas ejecuciones
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => downloadHistoryCsv(visibleRuns)}
            disabled={!visibleRuns.length}
          >
            <Download aria-hidden /> Exportar CSV seguro
          </Button>
          <Button
            disabled={working}
            onClick={onRefresh}
            size="sm"
            type="button"
            variant="outline"
          >
            <RefreshCw aria-hidden /> Actualizar
          </Button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 @[48rem]/history:grid-cols-[2fr_1fr_1fr]">
        <label className="col-span-2 grid min-w-0 gap-1 text-xs @[48rem]/history:col-span-1">
          <span className="font-medium">Buscar en el historial</span>
          <input
            type="search"
            className="h-9 min-w-0 rounded-md border bg-background px-3 text-sm"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="ID, paso, entorno, error o fecha"
          />
        </label>
        <label className="grid min-w-0 gap-1 text-xs">
          <span className="font-medium">Filtrar por estado</span>
          <select
            className="h-9 min-w-0 rounded-md border bg-background px-2 text-sm"
            onChange={(event) =>
              setStatusFilter(event.target.value as StatusFilter)
            }
            value={statusFilter}
          >
            <option value="all">Todos los estados</option>
            <option value="success">Completadas</option>
            <option value="running">En curso</option>
            <option value="failed">No completadas</option>
            <option value="cancelled">Canceladas</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-xs">
          <span className="font-medium">Filtrar por modo</span>
          <select
            className="h-9 min-w-0 rounded-md border bg-background px-2 text-sm"
            onChange={(event) =>
              setModeFilter(event.target.value as ModeFilter)
            }
            value={modeFilter}
          >
            <option value="all">Todos los modos</option>
            <option value="mock">Simulado</option>
            <option value="live">Real</option>
          </select>
        </label>
      </div>

      {loadState === "error" && runs.length > 0 && (
        <p className="mt-3 text-sm text-destructive" role="alert">
          No se pudo actualizar el historial. Se muestran los últimos datos
          disponibles.
        </p>
      )}
      {finalizedRuns.length > 0 && (
        <div
          className="mt-4 flex flex-wrap items-baseline gap-x-6 gap-y-2 border-y py-2.5 text-sm tabular-nums"
          aria-label="Métricas del historial"
        >
          <div className="inline-flex items-baseline gap-2">
            <span className="text-xs text-muted-foreground">
              Disponibilidad
            </span>
            <strong>
              {Math.round((successfulRuns.length / finalizedRuns.length) * 100)}
              %
            </strong>
          </div>
          <div className="inline-flex items-baseline gap-2">
            <span className="text-xs text-muted-foreground">Promedio</span>
            <strong>
              {formatDuration(totalDuration / finalizedRuns.length)}
            </strong>
          </div>
          <details className="group min-w-0 open:basis-full">
            <summary className="cursor-pointer text-xs font-medium text-primary hover:underline">
              Duración promedio por entorno
            </summary>
            <p className="my-2 text-xs text-muted-foreground">
              {successfulRuns.length} de {finalizedRuns.length} con éxito. Se
              excluyen ejecuciones en curso y canceladas.
            </p>
            <div className="grid gap-2 @[32rem]/history:grid-cols-2">
              {environmentMetrics
                .filter((item) => item.count > 0)
                .map(({ environment, count, averageMs }) => (
                  <p
                    className="flex flex-wrap justify-between gap-1 rounded-md bg-muted/40 px-2 py-1.5 text-xs"
                    key={environment ?? "base"}
                  >
                    <span className="font-medium">
                      {environment ? environmentNames[environment] : "Base"}
                    </span>
                    {formatDuration(averageMs ?? 0)} promedio · {count}{" "}
                    {count === 1 ? "ejecución" : "ejecuciones"}
                  </p>
                ))}
            </div>
          </details>
        </div>
      )}
      {failedRuns.length || slowRuns.length ? (
        <div
          className="mt-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
          role="alert"
        >
          <p className="font-medium">Alertas de monitoreo</p>
          {failedRuns.length ? (
            <p>
              {failedRuns.length} ejecuciones fallidas en los resultados
              mostrados.
            </p>
          ) : null}
          {slowRuns.length ? (
            <p>
              {slowRuns.length} ejecuciones superaron el umbral de{" "}
              {formatDuration(SLOW_RUN_MS)}.
            </p>
          ) : null}
        </div>
      ) : null}
      {runs.length > 1 && (
        <p className="mt-3 text-xs text-muted-foreground" aria-live="polite">
          Selecciona hasta dos ejecuciones para comparar sus resultados.
          {selectedIds.length
            ? ` ${selectedIds.length} de 2 seleccionadas.`
            : ""}
        </p>
      )}
      {(modeFilter !== "all" || statusFilter !== "all" || search.trim()) && (
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {visibleRuns.length} de {runs.length} ejecuciones
          </span>
          <Button
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => {
              setModeFilter("all");
              setStatusFilter("all");
              setSearch("");
            }}
          >
            Limpiar filtros
          </Button>
        </div>
      )}
      {visibleRuns.length ? (
        <div className="mt-3 min-w-0">
          <table className="w-full table-fixed text-sm @max-[48rem]/history:block">
            <colgroup>
              <col className="w-[18%]" />
              <col className="w-[12%]" />
              <col className="w-[18%]" />
              <col className="w-[36%]" />
              <col className="w-[16%]" />
            </colgroup>
            <thead className="border-b text-left text-xs text-muted-foreground @max-[48rem]/history:sr-only">
              <tr>
                <th className="pb-2 font-medium" scope="col">
                  Fecha
                </th>
                <th className="pb-2 font-medium" scope="col">
                  Modo
                </th>
                <th className="pb-2 font-medium" scope="col">
                  Estado
                </th>
                <th className="pb-2 font-medium" scope="col">
                  Pasos y duración
                </th>
                <th className="pb-2" scope="col">
                  <span className="sr-only">Comparar y acciones</span>
                </th>
              </tr>
            </thead>
            <tbody className="@max-[48rem]/history:block">
              {visibleRuns.map((run) => {
                const { Icon, label } = runState(run.status);
                return (
                  <tr
                    className="border-b align-top last:border-0 @max-[48rem]/history:grid @max-[48rem]/history:grid-cols-[minmax(0,1fr)_auto] @max-[48rem]/history:gap-x-3 @max-[48rem]/history:gap-y-1 @max-[48rem]/history:py-2.5 @max-[48rem]/history:[&>td]:min-w-0 @max-[48rem]/history:[&>td]:p-0 @max-[48rem]/history:[&>td:first-child]:col-span-2 @max-[48rem]/history:[&>td:nth-child(4)]:col-span-2 @max-[48rem]/history:[&>td:last-child]:col-span-2"
                    key={run.id}
                  >
                    <td className="break-words py-2.5 pr-3">
                      <time dateTime={run.createdAt}>
                        {new Date(run.createdAt).toLocaleString("es-CO")}
                      </time>
                      <span className="block text-xs text-muted-foreground">
                        {run.environment
                          ? environmentNames[run.environment]
                          : "Base"}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-xs">
                      {run.mode === "mock" ? "Simulado" : "Real"}
                    </td>
                    <td className="break-words py-2.5 pr-3">
                      <span className="inline-flex items-center gap-1.5">
                        <Icon
                          aria-hidden
                          className={
                            run.status === "failed"
                              ? "size-4 shrink-0 text-destructive"
                              : run.status === "success"
                                ? "size-4 shrink-0 text-primary"
                                : "size-4 shrink-0 text-muted-foreground"
                          }
                        />
                        {label}
                      </span>
                      {run.status === "failed" ? (
                        <FailureSummary run={run} />
                      ) : null}
                    </td>
                    <td className="min-w-0 break-words py-2.5 pr-3 text-xs">
                      {run.steps.length}{" "}
                      {run.steps.length === 1 ? "paso" : "pasos"}
                      {" · "}
                      {formatDuration(
                        run.steps.reduce(
                          (total, step) => total + step.durationMs,
                          0,
                        ),
                      )}
                      {" en total"}
                      {run.status !== "running" &&
                      run.steps.reduce(
                        (total, step) => total + step.durationMs,
                        0,
                      ) >= SLOW_RUN_MS ? (
                        <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 text-xs text-destructive">
                          Ejecución lenta
                        </span>
                      ) : null}
                      {run.steps.length ? (
                        <details className="mt-1">
                          <summary className="cursor-pointer py-1 text-sm font-medium text-primary">
                            Ver pasos y duraciones
                          </summary>
                          <ol className="mt-2 space-y-2">
                            {run.steps.map((step, index) => (
                              <li
                                className="min-w-0 rounded bg-muted/40 p-2"
                                key={`${step.name}-${index}`}
                              >
                                <p className="font-medium">{step.name}</p>
                                <p className="text-muted-foreground">
                                  {formatDuration(step.durationMs)}
                                  {step.httpStatus
                                    ? ` · HTTP ${step.httpStatus}`
                                    : ""}
                                  {step.status
                                    ? ` · ${translateStepStatus(step.status)}`
                                    : ""}
                                </p>
                                {step.error ? (
                                  <p className="mt-1 break-words text-destructive">
                                    {step.error}
                                  </p>
                                ) : null}
                              </li>
                            ))}
                          </ol>
                        </details>
                      ) : null}
                    </td>
                    <td className="py-2.5 text-right">
                      <div className="flex flex-col items-end gap-1.5 @max-[48rem]/history:flex-row @max-[48rem]/history:items-center @max-[48rem]/history:justify-between">
                        <label className="flex items-center gap-2 text-xs">
                          <input
                            className="size-4 accent-primary"
                            type="checkbox"
                            checked={selectedIds.includes(run.id)}
                            disabled={
                              selectedIds.length >= 2 &&
                              !selectedIds.includes(run.id)
                            }
                            onChange={(event) =>
                              toggleComparison(run.id, event.target.checked)
                            }
                            aria-label={`Comparar ejecución del ${new Date(run.createdAt).toLocaleString("es-CO")}`}
                          />
                          Comparar
                        </label>
                        <Button
                          onClick={(e) => {
                            anchor.current = {
                              button: e.currentTarget,
                              top: e.currentTarget.getBoundingClientRect().top,
                            };
                            onSelect(run);
                          }}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          Ver resultado
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : runs.length ? (
        <p
          className="mt-6 rounded-md bg-muted/40 p-4 text-center text-sm text-muted-foreground"
          role="status"
        >
          No hay ejecuciones que coincidan con estos filtros.
        </p>
      ) : loadState === "loading" ? (
        <p
          className="mt-8 py-10 text-center text-sm text-muted-foreground"
          role="status"
        >
          Cargando historial…
        </p>
      ) : loadState === "error" ? (
        <p
          className="mt-8 py-10 text-center text-sm text-destructive"
          role="alert"
        >
          No se pudo cargar el historial. Intenta actualizar.
        </p>
      ) : (
        <div className="mt-8 flex flex-col items-center py-10 text-center">
          <History
            aria-hidden="true"
            className="size-7 text-muted-foreground"
          />
          <h3 className="mt-3 font-semibold">Aún no hay ejecuciones</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Lanza el flow desde la pestaña Ejecutar.
          </p>
        </div>
      )}
      {onLoadMore && hasMore ? (
        <div className="mt-4 text-center">
          <Button
            type="button"
            variant="outline"
            onClick={loadMore}
            disabled={loadingMore || working}
          >
            {loadingMore
              ? "Cargando ejecuciones…"
              : "Cargar ejecuciones anteriores"}
          </Button>
          {loadMoreError ? (
            <p className="mt-2 text-sm text-destructive" role="alert">
              No se pudieron cargar más ejecuciones. Intenta de nuevo.
            </p>
          ) : null}
        </div>
      ) : null}
      {comparisonRuns.length === 2 ? (
        <section
          className="mt-6 rounded-md border p-3"
          aria-labelledby="run-comparison-title"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold" id="run-comparison-title">
              Comparación de resultados
            </h3>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setComparisonIds([])}
            >
              Limpiar comparación
            </Button>
          </div>
          <div className="my-3 grid gap-2 text-sm @[32rem]/history:grid-cols-2">
            {comparisonRuns.map((run, index) => (
              <p key={run.id}>
                <span className="font-medium">
                  {index === 0 ? "Antes" : "Después"}:
                </span>{" "}
                {new Date(run.createdAt).toLocaleString("es-CO")} ·{" "}
                {run.mode === "mock" ? "Simulado" : "Real"} ·{" "}
                {run.environment ? environmentNames[run.environment] : "Base"} ·{" "}
                {translateStepStatus(run.status)}
              </p>
            ))}
          </div>
          <JsonDiff
            checkContract={comparisonRuns.every(
              (run) => run.status === "success" && run.result != null,
            )}
            before={comparisonRuns[0]?.result ?? comparisonRuns[0]?.steps}
            after={comparisonRuns[1]?.result ?? comparisonRuns[1]?.steps}
          />
        </section>
      ) : null}
    </section>
  );
}

function translateStepStatus(status: string) {
  if (status === "success") return "Completado";
  if (status === "failed") return "Fallido";
  if (status === "cancelled") return "Cancelada";
  if (status === "running") return "En curso";
  return status;
}

function FailureSummary({ run }: { run: RequestRun }) {
  const failedStep = run.steps.find(
    (step) => step.error || step.status.toLowerCase() === "failed",
  );
  const diagnostic = run.error ?? failedStep?.error;
  if (!diagnostic && !failedStep) return null;

  return (
    <p className="mt-2 break-words text-sm text-destructive">
      {failedStep ? `Falló ${failedStep.name}: ` : "Diagnóstico: "}
      {diagnostic ??
        [
          failedStep?.httpStatus ? `HTTP ${failedStep.httpStatus}` : null,
          failedStep?.status && translateStepStatus(failedStep.status),
        ]
          .filter(Boolean)
          .join(" · ")}
    </p>
  );
}

function formatDuration(durationMs: number) {
  if (durationMs < 1000) return `${durationMs} ms`;
  return `${(durationMs / 1000).toFixed(2)} s`;
}

export function buildSafeHistoryCsv(runs: RequestRun[]) {
  const rows = [
    [
      "execution_id",
      "flow_id",
      "created_at",
      "environment",
      "mode",
      "status",
      "step_count",
      "duration_ms",
    ],
    ...runs.map((run) => [
      run.id,
      run.flowId,
      run.createdAt,
      run.environment ?? "",
      run.mode,
      run.status,
      String(run.steps.length),
      String(run.steps.reduce((sum, step) => sum + step.durationMs, 0)),
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

function csvCell(value: string) {
  const safe = /^[\s]*[=+@\-]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function downloadHistoryCsv(runs: RequestRun[]) {
  const blob = new Blob([buildSafeHistoryCsv(runs)], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "savia-request-history.csv";
  link.click();
  URL.revokeObjectURL(url);
}
