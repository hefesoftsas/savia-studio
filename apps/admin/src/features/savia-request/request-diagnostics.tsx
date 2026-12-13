import { useEffect, useRef, useState } from "react";
import { Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requestSelectionAI } from "@/features/pages/selection-ai-request";
import { useAppServices } from "@/features/assistant/assistant-context";
import type { RequestRun, RequestStep } from "./types";
import {
  requestRepairCandidates,
  type RequestRepairCandidate,
} from "./request-repair-candidates";
export function diagnosis(code?: number) {
  if (code === 401 || code === 403)
    return "Verifica las credenciales, el entorno y los permisos de la conexión.";
  if (code === 404)
    return "Comprueba la ruta, la versión de la API y el identificador del registro.";
  if (code === 409)
    return "Compara la versión y la clave externa con el registro actual antes de repetir.";
  if (code === 429)
    return "Se alcanzó el límite de solicitudes. Espera el intervalo indicado por el proveedor.";
  if (code && code >= 500)
    return "Comprueba el estado del proveedor y confirma si procesó la operación antes de reintentar.";
  if (code && code >= 400)
    return "Revisa el método, los parámetros obligatorios y el formato del cuerpo.";
  if (code)
    return "Comprueba las validaciones y las rutas de extracción de la respuesta.";
  return "Verifica el destino permitido, las entradas requeridas y la disponibilidad de la conexión.";
}
export function RequestDiagnostics({
  steps,
  run,
  onInspect,
  onRepair,
  disabled,
}: {
  steps?: Array<
    Pick<RequestStep, "id" | "name"> & Partial<Omit<RequestStep, "id" | "name">>
  >;
  onRepair?: (index: number, patch: Partial<RequestStep>) => void;
  run: RequestRun;
  onInspect: (index: number) => void;
  disabled: boolean;
}) {
  const { apiClient } = useAppServices();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const index = run.steps.findIndex((s) => s.status === "failed" || s.error);
  const issue = run.steps[index];
  const matches = steps?.flatMap((s, i) =>
    (issue?.stepId ? s.id === issue.stepId : s.name === issue?.name) ? [i] : [],
  );
  const target = matches ? (matches.length === 1 ? matches[0] : -1) : index;
  const step = steps?.[target];
  const repairs =
    onRepair && target >= 0
      ? requestRepairCandidates(
          step as RequestStep | undefined,
          issue,
          run.mode,
        )
      : [];
  const requestShape = step
    ? {
        method: /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(
          step.method ?? "",
        )
          ? step.method
          : "other",
        bodyFormat: ["json", "text", "form", "raw", "multipart"].includes(
          step.bodyType ?? "",
        )
          ? step.bodyType
          : "default",
        bodyIsValidJson: (() => {
          const body = step.body ?? "";
          if (!body.trim()) return true;
          try {
            JSON.parse(body);
            return true;
          } catch {
            return false;
          }
        })(),
        hasAuthentication: Boolean(
          step.auth || step.oauth || step.connectionId,
        ),
        authenticationKind: step.oauth
          ? "oauth"
          : step.connectionId
            ? "connection"
            : step.auth
              ? "basic"
              : "none",
        placeholderCount:
          [
            step.url ?? "",
            step.body ?? "",
            ...Object.values(step.headers ?? {}),
          ]
            .join("\n")
            .match(/\{\{[^}]+\}\}/g)?.length ?? 0,
        outputMappingCount: step.outputs?.length ?? 0,
        checkKinds: [
          ...new Set(
            step.checks
              ?.map((check) => check.kind)
              .filter((kind) =>
                ["exists", "equals", "status"].includes(kind),
              ) ?? [],
          ),
        ],
      }
    : undefined;
  const [approved, setApproved] = useState<{
    step: typeof step;
    candidate: RequestRepairCandidate;
  }>();
  async function explain() {
    setApproved(undefined);
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setNotice("");
    try {
      const result = await requestSelectionAI(apiClient, {
        signal: controller.signal,
        text: JSON.stringify({
          simulation: run.mode === "mock",
          repairOptions: repairs.map(({ id }) => id),
          ...(issue?.httpStatus ? { observed: issue.httpStatus } : {}),
          ...(requestShape ? { requestShape } : {}),
          steps: run.steps.map((s, i) => ({
            position: i + 1,
            failed: s.status === "failed",
            httpStatus: Number.isInteger(s.httpStatus)
              ? s.httpStatus
              : undefined,
            slow: s.durationMs >= 5000,
          })),
        }),
        instruction:
          (repairs.length
            ? `Devuelve solo JSON {"explanation":"...","repair":"none"}. Si una reparación predefinida explica el fallo, repair puede ser exactamente uno de estos IDs: ${repairs.map(({ id }) => id).join(", ")}. `
            : "") +
          "En español, explica las posibles causas, qué revisar y cómo probar una corrección en simulación. El campo repair solo elige un ID permitido y nunca contiene parches. No inventes datos ni solicites secretos. No recomiendes repetir envíos sin verificar la entrega.",
      });
      if (!controller.signal.aborted && repairs.length) {
        try {
          const parsed = JSON.parse(result.trim());
          if (
            typeof parsed?.explanation === "string" &&
            parsed.explanation.trim()
          ) {
            setNotice(parsed.explanation);
            const candidate = repairs.find(({ id }) => id === parsed.repair);
            if (candidate && step) setApproved({ step, candidate });
            return;
          }
        } catch {
          /* Plain text is advice only. */
        }
      }
      if (!controller.signal.aborted)
        setNotice(result.trim() || "La IA no devolvió sugerencias.");
    } catch {
      if (!controller.signal.aborted)
        setNotice(
          "No se pudo consultar la IA. La orientación local sigue disponible.",
        );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <section
      className="mb-3 space-y-2 border-l-2 border-destructive py-2 pl-3 text-sm"
      aria-label="Diagnóstico de la ejecución"
    >
      <h3 className="flex items-center gap-2 font-semibold">
        <Stethoscope className="size-4" />
        Diagnóstico {issue && "· Paso " + (index + 1)}{" "}
        {issue?.httpStatus && "· HTTP " + issue.httpStatus}
      </h3>
      <p>{diagnosis(issue?.httpStatus)}</p>
      <div className="flex flex-wrap gap-2">
        {issue && target < 0 && (
          <p>
            El paso original cambió o ya no está disponible. Consulta la versión
            de esta ejecución.
          </p>
        )}
        {issue && target >= 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => onInspect(target)}
          >
            Revisar paso
          </Button>
        )}
        {issue && run.mode === "mock" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || disabled}
            onClick={() => {
              const option =
                repairs.find((r) => r.id === "mock-status-to-check") ??
                repairs.find((r) => r.id === "repair-json-trailing-commas") ??
                repairs[0];
              setNotice(
                option
                  ? "IA simulada · Revisa la corrección propuesta y vuelve a ejecutar la simulación."
                  : "IA simulada · No hay un cambio seguro para este fallo. " +
                      diagnosis(issue.httpStatus),
              );
              setApproved(
                option && step ? { candidate: option, step } : undefined,
              );
            }}
          >
            Diagnosticar con IA simulada
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy || disabled}
          onClick={explain}
        >
          {busy ? "Consultando…" : "Sugerir corrección con IA"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        El diagnóstico simulado funciona localmente. La IA conectada recibe el
        modo, posiciones, indicadores de fallo y demora, códigos HTTP,
        estructura anonimizada e identificadores de reparaciones permitidas. No
        recibe valores, secretos ni los parches candidatos.
      </p>
      {notice && (
        <p className="whitespace-pre-wrap break-words" role="status">
          {notice}
        </p>
      )}
      {approved && approved.step === step && onRepair && (
        <div className="grid justify-items-start gap-2 rounded border p-3">
          <strong>Revisar cambio del paso {target + 1}</strong>
          <strong>{approved.candidate.title}</strong>
          <p>{approved.candidate.summary}</p>
          {approved.candidate.id === "check-status-to-observed" && (
            <p>
              Confirma el contrato del proveedor antes de cambiar la prueba.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={() => {
                setApproved(undefined);
                onRepair(target, approved.candidate.patch);
              }}
            >
              Aplicar al borrador
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setApproved(undefined)}
            >
              Descartar cambio
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
