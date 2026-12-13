import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RequestFlow, RequestRun } from "./types";
import type { SaviaRequestApi } from "./savia-request-api";

export function RunAutomation({
  api,
  flow,
  mode,
  environment,
  run,
  tenant,
  disabled,
  blockSchedule = false,
  input,
  refresh,
}: {
  api: SaviaRequestApi;
  flow: RequestFlow;
  mode: RequestRun["mode"];
  environment: RequestRun["environment"];
  run: RequestRun | null;
  tenant?: string;
  disabled: boolean;
  blockSchedule?: boolean;
  input: () => Record<string, string>;
  refresh(): Promise<void>;
}) {
  const [minutes, setMinutes] = useState(5);
  const [count, setCount] = useState(3);
  const [remaining, setRemaining] = useState(0);
  const [message, setMessage] = useState("");
  const [workflow, setWorkflow] = useState("");
  const [options, setOptions] = useState<
    { id: string; name: string; version: string }[]
  >([]);
  const [cursor, setCursor] = useState<string | null>();
  const [sending, setSending] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if ((disabled || blockSchedule) && controller.current) {
      controller.current.abort();
      controller.current = null;
      setRemaining(0);
      setMessage(
        "Programación detenida. Revisa la solicitud antes de volver a programar.",
      );
    }
  }, [disabled, blockSchedule]);
  function schedule() {
    if (controller.current || disabled || blockSchedule) return;
    if (
      mode === "live" &&
      !window.confirm(
        `¿Programar ${count} envíos reales cada ${minutes} min? Pueden modificar datos externos.`,
      )
    )
      return;
    const snapshot = input();
    const job = new AbortController();
    controller.current = job;
    setRemaining(count);
    setMessage("");
    let left = count;
    function queue() {
      const timer = setTimeout(async () => {
        if (job.signal.aborted) return;
        try {
          const result = await api.run(flow.id, mode, snapshot, {
            environment,
            signal: job.signal,
          });
          if (job.signal.aborted) return;
          await refresh();
          if (job.signal.aborted) return;
          const duration = result.steps.reduce((n, s) => n + s.durationMs, 0);
          setMessage(
            `Última ejecución · ${result.status} · ${duration} ms${duration >= 5000 ? " · Respuesta lenta" : ""}`,
          );
          if (result.status !== "success") left = 1;
          if (--left > 0) {
            setRemaining(left);
            queue();
            return;
          }
        } catch {
          if (job.signal.aborted) return;
          setMessage(
            "Programación detenida. Comprueba el historial antes de repetir.",
          );
        }
        controller.current = null;
        setRemaining(0);
      }, minutes * 60000);
      job.signal.addEventListener("abort", () => clearTimeout(timer), {
        once: true,
      });
    }
    queue();
  }
  return (
    <details className="mb-3 rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Programación y workflows {remaining > 0 && `· ${remaining} pendientes`}
      </summary>
      <p className="my-2 text-xs text-muted-foreground">
        Se repite la entrada que confirmes al programar. Mantén abierta esta
        pestaña. Para ejecutar en segundo plano, usa Integraciones → Workflows.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label>
          Intervalo en minutos
          <Input
            className="w-28"
            disabled={!!remaining}
            type="number"
            min={1}
            max={1440}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
          />
        </label>
        <label>
          Repeticiones
          <Input
            className="w-28"
            disabled={!!remaining}
            type="number"
            min={1}
            max={100}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
          />
        </label>
        {remaining ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              controller.current?.abort();
              controller.current = null;
              setRemaining(0);
              setMessage("Programación cancelada.");
            }}
          >
            Detener programación
          </Button>
        ) : (
          <Button
            type="button"
            disabled={
              disabled ||
              blockSchedule ||
              !Number.isInteger(minutes) ||
              minutes < 1 ||
              minutes > 1440 ||
              !Number.isInteger(count) ||
              count < 1 ||
              count > 100
            }
            onClick={schedule}
          >
            Programar {mode === "live" ? "envíos reales" : "simulaciones"}
          </Button>
        )}
      </div>
      {tenant && run && run.flowId === flow.id && (
        <div className="mt-3 grid gap-2 border-t pt-3">
          <Button
            type="button"
            variant="outline"
            disabled={sending || disabled}
            onClick={async () => {
              setSending(true);
              try {
                const page = await api.listManualWorkflows(cursor ?? undefined);
                setOptions((prev) =>
                  cursor ? [...prev, ...page.items] : page.items,
                );
                setCursor(page.cursor ?? null);
                setMessage(
                  !page.items.length && !cursor
                    ? "No hay workflows manuales compatibles en esta página."
                    : "",
                );
              } catch {
                setMessage(
                  "Catálogo no disponible. Puedes ingresar el ID manualmente.",
                );
              } finally {
                setSending(false);
              }
            }}
          >
            {cursor ? "Cargar más workflows" : "Consultar workflows publicados"}
          </Button>
          {options.length > 0 && (
            <label>
              Workflow manual
              <select
                className="block w-full rounded-md border bg-background p-2"
                value={options.find((w) => w.id === workflow)?.id ?? ""}
                onChange={(e) => setWorkflow(e.target.value)}
                disabled={sending}
              >
                <option value="">Selecciona un workflow</option>
                {options.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} · {w.version}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            ID de workflow manual publicado
            <Input
              value={workflow}
              onChange={(e) => setWorkflow(e.target.value)}
            />
          </label>
          <p className="text-xs">
            Envía solo identificadores, estado, modo y entorno de la ejecución
            seleccionada. El workflow puede producir acciones externas.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={sending || disabled || !workflow.trim()}
            onClick={async () => {
              setSending(true);
              try {
                const result = await api.startWorkflow(
                  workflow.trim(),
                  run,
                  options.find((w) => w.id === workflow.trim())?.version,
                );
                setMessage("Workflow iniciado · " + result.data.id);
              } catch {
                setMessage(
                  "No se pudo confirmar el inicio del workflow. Revisa su historial.",
                );
              } finally {
                setSending(false);
              }
            }}
          >
            Iniciar workflow
          </Button>
        </div>
      )}
      {message && (
        <p className="mt-2" role="status">
          {message}
        </p>
      )}
    </details>
  );
}
