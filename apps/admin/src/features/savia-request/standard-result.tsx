import { JsonInspector } from "./json-inspector";
import { useEffect, useState, type ReactNode } from "react";
import type { RequestResult } from "../../../../api/src/request-results/contracts";
import { releaseCatalog } from "@savia/release-catalog";

const statusLabels = {
  success: "Resultado disponible",
  partial: "Resultado parcial",
  no_result: "Sin resultados",
  error: "No se completó la operación",
  pending: "En proceso",
};

export function StandardResult({
  extensionId,
  flowId,
  runId,
  read,
  renderer,
}: {
  extensionId?: string;
  flowId: string;
  runId: string;
  read(flowId: string, runId: string): Promise<RequestResult>;
  renderer?: (result: RequestResult) => ReactNode;
}) {
  const [result, setResult] = useState<RequestResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const catalogRenderer = extensionId
    ? releaseCatalog.extensionResultRenderers.find(
        (item) => item.extensionId === extensionId,
      )
    : undefined;

  useEffect(() => {
    let active = true;
    setResult(null);
    setError("");
    const unavailable = () => {
      if (active)
        setError(
          "No se pudo cargar el resultado estándar. La respuesta original sigue disponible.",
        );
    };
    void read(flowId, runId).then((value) => {
      if (!active) return;
      if (
        value?.schemaVersion !== "1.0" ||
        !Object.hasOwn(statusLabels, value.status) ||
        !value.metadata ||
        ![value.errors, value.warnings].every(
          (messages) =>
            Array.isArray(messages) &&
            messages.every(
              (item) =>
                typeof item?.code === "string" &&
                typeof item.message === "string",
            ),
        )
      )
        return unavailable();
      setResult(value);
    }, unavailable);
    return () => {
      active = false;
    };
  }, [flowId, read, runId, attempt]);

  return (
    <section
      aria-label="Resultado estándar"
      className="space-y-3"
      data-extension-id={extensionId}
    >
      <div className="border-b pb-3">
        <h3 className="text-sm font-semibold">Resultado estándar</h3>
        {error ? (
          <p className="mt-2 text-sm text-destructive" role="alert">
            {error}{" "}
            <button
              type="button"
              className="font-medium underline"
              onClick={() => setAttempt((current) => current + 1)}
            >
              Reintentar lectura
            </button>
          </p>
        ) : null}
        {!result && !error ? (
          <p className="mt-2 text-sm text-muted-foreground" role="status">
            Preparando resultado…
          </p>
        ) : null}
        {result ? (
          <p
            className={
              result.status === "success"
                ? "mt-2 text-sm text-emerald-700 dark:text-emerald-300"
                : result.status === "error"
                  ? "mt-2 text-sm text-destructive"
                  : "mt-2 text-sm text-muted-foreground"
            }
            role="status"
          >
            {statusLabels[result.status]}
            {result.metadata.simulated ? " · Simulación" : ""}
          </p>
        ) : null}
      </div>
      {result?.errors.map((item, index) => (
        <p
          className="text-sm text-destructive"
          key={`${item.code}-${index}`}
          role="alert"
        >
          {item.message}
        </p>
      ))}
      {result?.warnings.map((item, index) => (
        <p
          className="text-sm text-amber-700 dark:text-amber-300"
          key={`${item.code}-${index}`}
        >
          {item.message}
        </p>
      ))}
      {result && renderer ? renderer(result) : null}
      {result && !renderer && catalogRenderer ? (
        <catalogRenderer.Renderer result={result} />
      ) : null}
      {result ? (
        <JsonInspector label="Ver JSON estándar y metadata" value={result} />
      ) : null}
    </section>
  );
}
