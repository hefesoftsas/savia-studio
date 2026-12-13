import { environmentNames } from "./request-tools";
import { CheckCircle2, CircleX, Clock3 } from "lucide-react";
import { JsonInspector } from "./json-inspector";
import type { RequestRun } from "./types";
import { ResponseViewer } from "./response-viewer";

const SLOW_RUN_MS = 5000;

const cacheLabels = {
  hit: "Respuesta en caché",
  miss: "Sin coincidencia en caché",
  coalesced: "Solicitud compartida",
  bypass: "Caché omitida",
};

export function RunDetails({ run }: { run: RequestRun }) {
  const totalDurationMs = run.steps.reduce(
    (sum, step) => sum + step.durationMs,
    0,
  );
  const state =
    run.status === "success"
      ? "Completado"
      : run.status === "running"
        ? "En curso"
        : run.status === "cancelled"
          ? "Cancelada"
          : "No completado";
  const StatusIcon =
    run.status === "success"
      ? CheckCircle2
      : run.status === "running"
        ? Clock3
        : CircleX;
  return (
    <div className="min-w-0 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md bg-muted/40 px-3 py-2">
        <h3 className="inline-flex items-center gap-2 font-semibold">
          <StatusIcon
            aria-hidden
            className={
              run.status === "failed"
                ? "size-4 text-destructive"
                : run.status === "success"
                  ? "size-4 text-primary"
                  : "size-4 text-muted-foreground"
            }
          />
          {state} · {run.mode === "mock" ? "Simulación" : "Real"}
        </h3>
        <span
          title={totalDurationMs + " ms en pasos"}
          className="inline-flex items-center gap-1.5 font-medium tabular-nums"
        >
          <Clock3 className="size-3.5" aria-hidden />
          {formatDuration(totalDurationMs)}
        </span>
        <p className="basis-full text-xs text-muted-foreground">
          {run.environment ? environmentNames[run.environment] : "Base"} ·{" "}
          {new Date(run.createdAt).toLocaleString("es-CO")} ·{" "}
          {run.steps.length === 1 ? "1 paso" : run.steps.length + " pasos"}
        </p>
      </div>
      {run.status === "failed" || totalDurationMs >= SLOW_RUN_MS ? (
        <div
          className={
            run.status === "failed"
              ? "my-2 rounded-md bg-destructive/5 p-2 text-destructive"
              : "my-2 rounded-md bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
          }
          role="alert"
        >
          {run.status === "failed" ? (
            <p className="font-medium text-destructive">
              Alerta: la ejecución falló.
            </p>
          ) : null}
          {totalDurationMs >= SLOW_RUN_MS ? (
            <p>
              Alerta: ejecución lenta ({formatDuration(totalDurationMs)}).
              Umbral de {formatDuration(SLOW_RUN_MS)}.
            </p>
          ) : null}
        </div>
      ) : null}
      {run.error && !run.steps.some((step) => step.error === run.error) && (
        <p className="my-2 text-destructive [overflow-wrap:anywhere]">
          {run.error}
        </p>
      )}
      {run.result && (
        <JsonInspector label="Ver resultado original" value={run.result} />
      )}
      {run.steps.length > 0 && (
        <section
          className="my-2 border-t pt-3"
          aria-label="Cronología de la ejecución"
        >
          <h4 className="font-medium">Cronología y dependencias</h4>
          {run.steps.some((step) => !step.startedAt) && (
            <p className="mt-1 text-xs text-muted-foreground">
              Algunos pasos no registraron horas o dependencias.
            </p>
          )}
        </section>
      )}
      <div className="divide-y">
        {run.steps.map((trace, index) => {
          const success = trace.status === "success";
          const pending = trace.status === "running";
          const Icon = success ? CheckCircle2 : pending ? Clock3 : CircleX;
          const dependencyNames = new Set(
            (trace.dependencyStepIds ?? [])
              .map(
                (id) =>
                  run.steps.find((candidate) => candidate.stepId === id)?.name,
              )
              .filter((name): name is string => Boolean(name)),
          );
          const usedVariables = safeVariableNames(trace.usedVariables ?? []);
          const producedVariables = safeVariableNames(
            trace.producedVariables ?? trace.extracted ?? [],
          );
          return (
            <article
              className="min-w-0 py-2 [overflow-wrap:anywhere]"
              key={index}
            >
              <div className="flex items-start gap-2">
                <Icon
                  aria-hidden
                  className={
                    success
                      ? "mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-300"
                      : pending
                        ? "mt-0.5 size-4 shrink-0"
                        : "mt-0.5 size-4 shrink-0 text-destructive"
                  }
                />
                <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <h4 className="break-words font-medium">
                    <span className="sr-only">
                      {success
                        ? "Completado"
                        : pending
                          ? "En curso"
                          : trace.status === "cancelled"
                            ? "Cancelado"
                            : "Fallido"}{" "}
                      ·{" "}
                    </span>
                    {index + 1}. {trace.name}
                  </h4>
                  <div className="flex items-center gap-2 text-xs tabular-nums">
                    {trace.httpStatus && (
                      <span
                        className={
                          trace.httpStatus >= 400
                            ? "font-mono text-destructive"
                            : "font-mono text-muted-foreground"
                        }
                      >
                        HTTP {trace.httpStatus}
                      </span>
                    )}
                    <span className="w-16 text-right font-medium">
                      {formatDuration(trace.durationMs)}
                    </span>
                  </div>
                </div>
              </div>
              {trace.startedAt || trace.endedAt ? (
                <p className="ml-6 mt-1 text-xs text-muted-foreground">
                  {trace.startedAt
                    ? `Inicio: ${formatClock(trace.startedAt)}`
                    : "Inicio no registrado"}
                  {trace.endedAt
                    ? ` · Fin: ${formatClock(trace.endedAt)}`
                    : " · Aún en curso"}
                </p>
              ) : null}
              {dependencyNames.size > 0 ? (
                <p className="ml-6 mt-1 break-words text-xs text-muted-foreground">
                  Depende de: {[...dependencyNames].join(", ")}
                </p>
              ) : null}
              {usedVariables.length > 0 || producedVariables.length > 0 ? (
                <dl className="ml-6 mt-1 grid gap-x-3 gap-y-0.5 text-xs sm:grid-cols-2">
                  {usedVariables.length > 0 ? (
                    <div className="min-w-0">
                      <dt className="inline text-muted-foreground">
                        Variables referenciadas:{" "}
                      </dt>
                      <dd className="inline break-words">
                        {usedVariables.join(", ")}
                      </dd>
                    </div>
                  ) : null}
                  {producedVariables.length > 0 ? (
                    <div className="min-w-0">
                      <dt className="inline text-muted-foreground">
                        {trace.producedVariables
                          ? "Variables generadas: "
                          : "Variables extraídas: "}
                      </dt>
                      <dd className="inline break-words">
                        {producedVariables.join(", ")}
                      </dd>
                    </div>
                  ) : null}
                </dl>
              ) : null}
              {totalDurationMs > 0 && run.steps.length > 1 && (
                <div
                  className="my-1.5 ml-6 h-1 overflow-hidden rounded-full bg-muted"
                  role="img"
                  aria-label={
                    trace.name +
                    " · " +
                    Math.round((100 * trace.durationMs) / totalDurationMs) +
                    " % del tiempo en pasos"
                  }
                >
                  <div
                    className={
                      trace.status === "failed"
                        ? "h-full bg-destructive"
                        : "h-full bg-primary/70"
                    }
                    style={{
                      width: (100 * trace.durationMs) / totalDurationMs + "%",
                    }}
                  />
                </div>
              )}
              {trace.error && (
                <p className="my-2 text-destructive [overflow-wrap:anywhere]">
                  {trace.error}
                </p>
              )}
              {trace.cacheStatus && (
                <p className="text-xs text-muted-foreground">
                  {cacheLabels[trace.cacheStatus]}
                  {trace.cacheAgeMs !== undefined &&
                    ` · Antigüedad: ${Math.floor(trace.cacheAgeMs / 1000)} s`}
                </p>
              )}
              {trace.debug ? (
                <details className="group/network min-w-0 open:rounded-md open:bg-muted/30 open:p-2">
                  <summary className="w-fit cursor-pointer py-1.5 text-sm font-medium text-primary hover:underline">
                    Consola de red (sanitizada)
                  </summary>
                  <div className="mt-2 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
                    <section aria-label="Solicitud">
                      <h5 className="font-medium">Solicitud</h5>
                      <dl className="mt-1 space-y-1 text-xs">
                        <Metadata label="Método" value={trace.debug.method} />
                        <Metadata label="Origen" value={trace.debug.origin} />
                        <Metadata
                          label="Tamaño"
                          value={formatBytes(trace.debug.requestBytes)}
                        />
                        <Metadata
                          label="Tiempo de cabeceras"
                          value={formatDuration(trace.debug.headersMs)}
                        />
                        <Metadata
                          label="Nombres de cabeceras"
                          value={
                            trace.debug.headerNames.join(", ") || "Ninguna"
                          }
                        />
                      </dl>
                      <p className="mt-2 text-xs text-muted-foreground">
                        Los valores de las cabeceras se ocultan.
                      </p>
                    </section>
                    <section aria-label="Respuesta">
                      <h5 className="font-medium">Respuesta</h5>
                      <dl className="mt-1 space-y-1 text-xs">
                        <Metadata
                          label="Tipo de contenido"
                          value={trace.debug.contentType || "Desconocido"}
                        />
                        <Metadata
                          label="Tamaño"
                          value={formatBytes(trace.debug.responseBytes)}
                        />
                      </dl>
                    </section>
                  </div>
                </details>
              ) : null}
              {trace.responseJson !== undefined && (
                <JsonInspector
                  label="Ver respuesta JSON"
                  value={trace.responseJson}
                />
              )}
              <ResponseViewer
                debug={trace.debug}
                media={trace.media}
                textPreview={trace.textPreview}
              />
            </article>
          );
        })}
      </div>
    </div>
  );
}

function safeVariableNames(names: string[]) {
  return [...new Set(names)].filter(
    (name) =>
      name.length <= 120 &&
      !/(token|session|password|secret|authorization|credential|api.?key)/i.test(
        name,
      ),
  );
}

function formatClock(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Hora no disponible"
    : date.toLocaleTimeString("es-CO", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        fractionalSecondDigits: 3,
        hour12: false,
      });
}

function Metadata({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-all">{value}</dd>
    </div>
  );
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "Desconocido";
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatDuration(durationMs: number) {
  return durationMs < 1000
    ? `${Math.round(durationMs)} ms`
    : `${(durationMs / 1000).toFixed(2)} s`;
}
