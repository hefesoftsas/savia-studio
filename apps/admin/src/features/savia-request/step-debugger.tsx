import { useEffect, useRef, useState } from "react";
import { StepForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SaviaRequestApi } from "./savia-request-api";
import type { RequestFlow, RequestRun } from "./types";
import { diagnosis } from "./request-diagnostics";

export function StepDebugger({
  api,
  flow,
  environment,
  input,
  inputText,
  disabled,
}: {
  api: Pick<SaviaRequestApi, "debug">;
  flow: RequestFlow;
  environment: RequestRun["environment"];
  inputText: string;
  input: () => Record<string, string>;
  disabled: boolean;
}) {
  const [result, setResult] =
    useState<Awaited<ReturnType<SaviaRequestApi["debug"]>>>();
  const [inspect, setInspect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [breakpoints, setBreakpoints] = useState<Set<number>>(() => new Set());
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const next = (result?.steps.length ?? 0) + 1;
  const failed = result?.status === "failed";
  function reset() {
    pending.current?.abort();
    pending.current = null;
    setResult(undefined);
    setBusy(false);
    setError(false);
  }
  useEffect(() => {
    reset();
    setInspect(false);
  }, [inputText, flow, environment]);
  async function advance(target: number) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(false);
    try {
      const preview = await api.debug(
        flow.id,
        target,
        input(),
        environment,
        controller.signal,
        ...(inspect ? ([true] as const) : ([] as const)),
      );
      if (controller.signal.aborted) return;
      if (
        preview.steps.length > target ||
        preview.steps.some((s, i) => s.stepId !== flow.steps[i]?.id) ||
        (preview.status === "success" && preview.steps.length !== target)
      )
        throw Error();
      setResult(preview);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <details className="my-3 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Depurar paso a paso
      </summary>
      <p className="my-2 text-muted-foreground">
        Cada simulación empieza desde el primer paso y queda fuera del
        historial.
      </p>
      <label className="flex items-start gap-2">
        <input
          className="mt-1"
          type="checkbox"
          checked={inspect}
          disabled={busy || disabled}
          onChange={(e) => {
            reset();
            setInspect(e.target.checked);
          }}
        />
        Mostrar estados y conteos públicos de respuestas simuladas
      </label>
      <fieldset className="my-2 rounded border p-2">
        <legend className="px-1 font-medium">Puntos de interrupción</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {flow.steps.map((step, i) => (
            <label className="flex items-center gap-2" key={step.id}>
              <input
                type="checkbox"
                checked={breakpoints.has(i + 1)}
                onChange={(event) =>
                  setBreakpoints((current) => {
                    const updated = new Set(current);
                    if (event.target.checked) updated.add(i + 1);
                    else updated.delete(i + 1);
                    return updated;
                  })
                }
              />
              {i + 1}. {step.name}
            </label>
          ))}
        </div>
      </fieldset>
      <ol aria-live="polite" className="divide-y">
        {result?.steps.map((s, i) => (
          <li className="grid gap-1 py-2" key={s.stepId}>
            <div className="flex flex-wrap justify-between gap-1">
              <strong className="break-all">
                {i + 1}. {flow.steps[i].name}
              </strong>
              <span className="tabular-nums">
                {s.status === "success" ? "Completado" : "Fallido"} ·{" "}
                {s.httpStatus && "HTTP " + s.httpStatus + " · "}
                {s.durationMs} ms
              </span>
            </div>
            <span className="break-all">
              Entradas: {s.usedVariables?.join(", ") || "—"}
            </span>
            <span className="break-all">
              Salidas: {s.producedVariables?.join(", ") || "—"}
            </span>
            {!!s.inspectedVariables?.length && (
              <details className="mt-1 rounded border p-2">
                <summary className="cursor-pointer">
                  Inspeccionar salidas mapeadas
                </summary>
                <p className="my-1 text-xs text-muted-foreground">
                  Solo se muestran los valores de prueba permitidos.
                </p>
                <dl className="grid gap-1">
                  {s.inspectedVariables.map((key) => (
                    <div
                      className="grid grid-cols-[minmax(5rem,auto)_1fr] gap-2"
                      key={key}
                    >
                      <dt className="break-all font-medium">{key}</dt>
                      <dd>
                        {inspect &&
                        s.publicMockValues &&
                        Object.hasOwn(s.publicMockValues, key)
                          ? String(s.publicMockValues[key])
                          : "Valor protegido"}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
            {s.status === "failed" && (
              <p className="text-destructive">{diagnosis(s.httpStatus)}</p>
            )}
          </li>
        ))}
      </ol>
      {failed && (
        <p role="alert">
          Simulación detenida. Revisa la configuración y las entradas antes de
          reiniciar.
        </p>
      )}
      {error && (
        <p role="alert">
          No se pudo comprobar el paso. Revisa la versión guardada y la entrada.
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {!failed && next <= flow.steps.length && (
          <Button
            size="sm"
            type="button"
            disabled={disabled || busy}
            onClick={() =>
              advance(
                [...breakpoints]
                  .filter((point) => point >= next)
                  .sort((a, b) => a - b)[0] ?? next,
              )
            }
          >
            <StepForward />
            {busy
              ? "Simulando…"
              : breakpoints.has(
                    [...breakpoints]
                      .filter((point) => point >= next)
                      .sort((a, b) => a - b)[0] ?? next,
                  )
                ? "Simular hasta punto de interrupción " +
                  [...breakpoints]
                    .filter((point) => point >= next)
                    .sort((a, b) => a - b)[0]
                : "Simular paso " + next + " de " + flow.steps.length}
          </Button>
        )}
        {!failed && next <= flow.steps.length && flow.steps.length > 1 && (
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={disabled || busy}
            onClick={() => advance(flow.steps.length)}
          >
            {busy ? "Simulando…" : "Simular escenario completo"}
          </Button>
        )}
        {(result || busy || error) && (
          <Button type="button" size="sm" variant="outline" onClick={reset}>
            {busy ? "Cancelar depuración" : "Reiniciar depuración"}
          </Button>
        )}
      </div>
    </details>
  );
}
