import { RequestHelp } from "./request-help";
import { useEffect, useRef, useState } from "react";
import { FlaskConical, CheckCircle2, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SaviaRequestApi } from "./savia-request-api";
import type { RequestFlow } from "./types";

const choices = [
  "baseline",
  200,
  201,
  204,
  400,
  401,
  403,
  404,
  409,
  429,
  500,
  503,
  "timeout",
] as const;
type Scenario = (typeof choices)[number];
const label = (code: Scenario) =>
  code === "baseline"
    ? "Control"
    : code === "timeout"
      ? "Tiempo agotado"
      : "HTTP " + code;
const suite: Scenario[] = [
  "baseline",
  401,
  403,
  404,
  429,
  500,
  "timeout",
  "baseline",
];
type Row = {
  code: Scenario;
  pass: boolean;
  message: string;
  duration?: number;
};
export function RequestLab({
  flow,
  api,
  input,
  inputText,
  disabled,
  initialIndex,
}: {
  flow: RequestFlow;
  api: Pick<SaviaRequestApi, "scenario">;
  inputText: string;
  input: () => Record<string, string>;
  disabled: boolean;
  initialIndex: number;
}) {
  const [index, setIndex] = useState(
    flow.steps[initialIndex] ? initialIndex : 0,
  );
  const [code, setCode] = useState<Scenario>(429);
  const [delay, setDelay] = useState("0");
  const [body, setBody] = useState("{}");
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const running = total > 0;
  const [error, setError] = useState("");
  const job = useRef<AbortController | null>(null);
  useEffect(() => {
    reset();
    setTotal(0);
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, [inputText, flow]);
  const step = flow.steps[index];
  const canEdit = typeof code === "number" && code !== 204;
  function reset() {
    setRows([]);
    setError("");
  }
  async function run(batch: boolean) {
    if (!step || disabled || job.current) return;
    reset();
    const delayMs = Number(delay);
    if (!delay || !Number.isInteger(delayMs) || delayMs < 0 || delayMs > 3000) {
      setError("Elige una demora entre 0 y 3000 ms.");
      return;
    }
    if (!batch && canEdit) {
      try {
        JSON.parse(body);
      } catch {
        setError("Revisa el JSON de la respuesta.");
        return;
      }
    }
    const controller = new AbortController();
    job.current = controller;
    setTotal(batch ? suite.length : 1);
    try {
      const values = input();
      for (const status of batch ? suite : [code]) {
        if (controller.signal.aborted) return;
        const result = await api.scenario(
          flow.id,
          index + 1,
          values,
          {
            stepId: step.id,
            status,
            delayMs,
            ...(!batch && canEdit ? { json: body } : {}),
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const target = result.steps[index];
        const reached =
          target?.stepId === step.id && target.scenarioApplied === true;
        const shouldFail =
          status === "timeout" || (typeof status === "number" && status >= 400);
        const pass =
          !!reached &&
          result.status === (shouldFail ? "failed" : "success") &&
          (typeof status !== "number" || target.httpStatus === status);
        const message = !reached
          ? "No se alcanzó la simulación del paso"
          : pass
            ? shouldFail
              ? "Fallo detectado"
              : "Validaciones correctas"
            : shouldFail
              ? "Fallo no confirmado"
              : "Revisa los datos y validaciones";
        setRows((prev) => [
          ...prev,
          { code: status, pass, message, duration: target?.durationMs },
        ]);
      }
    } catch {
      if (!controller.signal.aborted)
        setError(
          "No se pudo completar la prueba. Revisa la entrada y los permisos.",
        );
    } finally {
      if (job.current === controller) {
        job.current = null;
        setTotal(0);
      }
    }
  }
  return (
    <details className="mb-3 rounded-lg border bg-card text-sm">
      <summary className="cursor-pointer px-3 py-2 font-medium">
        <FlaskConical className="mr-2 inline size-4 text-primary" />
        Laboratorio de API
      </summary>
      <div className="grid min-w-0 gap-3 border-t p-3">
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            Entorno de prueba · Sin proveedor ni historial
          </span>
          <RequestHelp label="Cómo probar un escenario">
            Se simulan los pasos anteriores con tu entrada actual. Usa datos
            ficticios. Control usa la respuesta guardada.
          </RequestHelp>
        </div>
        <fieldset
          disabled={disabled || running}
          className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3"
          onChange={reset}
        >
          <label className="col-span-2 grid min-w-0 gap-1 sm:col-span-1">
            Paso de prueba
            <select
              className="min-w-0 w-full rounded-md border bg-background p-2"
              value={index}
              onChange={(e) => setIndex(Number(e.target.value))}
            >
              {flow.steps.map((s, i) => (
                <option key={s.id} value={i}>
                  {i + 1}. {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-0 gap-1">
            Escenario
            <select
              className="min-w-0 w-full rounded-md border bg-background p-2"
              value={code}
              onChange={(e) =>
                setCode(
                  choices.find((c) => String(c) === e.target.value) ?? 429,
                )
              }
            >
              {choices.map((c) => (
                <option key={c} value={c}>
                  {label(c)}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-0 gap-1">
            Demora (ms)
            <input
              type="number"
              min={0}
              max={3000}
              className="min-w-0 w-full rounded-md border bg-background p-2"
              value={delay}
              onChange={(e) => setDelay(e.target.value)}
            />
          </label>
          {canEdit && (
            <label className="grid min-w-0 gap-1 col-span-2 sm:col-span-3">
              Respuesta JSON simulada
              <textarea
                maxLength={16384}
                className="min-w-0 w-full rounded-md border bg-muted/30 p-2 font-mono text-xs"
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </label>
          )}
        </fieldset>
        <div className="flex flex-wrap items-center gap-2 [&_button]:pointer-coarse:min-h-11">
          {running ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                job.current?.abort();
                job.current = null;
                setTotal(0);
                setError("Prueba cancelada.");
              }}
            >
              Cancelar prueba
            </Button>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                disabled={disabled || !step}
                onClick={() => void run(false)}
              >
                Probar escenario
              </Button>
              <div className="flex items-center gap-1">
                {" "}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled || !step}
                  onClick={() => void run(true)}
                >
                  Ejecutar 8 pruebas
                </Button>
                <RequestHelp label="Qué incluyen las 8 pruebas">
                  Control inicial, cinco errores HTTP, tiempo agotado y control
                  de recuperación. Solo se aplica la demora, sin usar tu JSON.
                </RequestHelp>
              </div>{" "}
              {rows.length > 0 && (
                <Button type="button" variant="ghost" size="sm" onClick={reset}>
                  Limpiar resultados
                </Button>
              )}
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium">
            {error}
          </p>
        )}
        <div aria-live="polite">
          {running && (
            <p>
              Prueba {Math.min(rows.length + 1, total)} de {total}…
            </p>
          )}
          {rows.length > 0 && (
            <>
              <strong>
                {rows.length === 1 && !running
                  ? rows[0].pass
                    ? "Prueba correcta"
                    : "Revisa el resultado"
                  : `${rows.filter((r) => r.pass).length} de ${rows.length} pruebas correctas`}
              </strong>
              <ol className="mt-2 divide-y">
                {rows.map((r, i) => (
                  <li
                    key={i}
                    className="flex flex-wrap items-center gap-2 py-2 text-xs"
                  >
                    {r.pass ? (
                      <CheckCircle2 className="size-4 text-primary" />
                    ) : (
                      <CircleAlert className="size-4 text-destructive" />
                    )}
                    <b>{label(r.code)}</b>
                    {r.message}
                    {r.duration !== undefined && (
                      <span className="ml-auto tabular-nums">
                        {r.duration} ms
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </div>
    </details>
  );
}
