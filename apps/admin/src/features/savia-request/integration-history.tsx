import { RunTrace } from "./run-trace";
import { labels, date } from "./integration-display";
import { useEffect, useState } from "react";
import type { ApiClient } from "@/api/api-client";
import { Button } from "@/components/ui/button";
type Row = {
  id: string;
  status: string;
  created_at: string;
  flow_id?: string;
  mode?: string;
  duration?: number | null;
  retries?: number;
  name?: string;
  endpoint_id?: string;
  attempts?: number;
};
type Page = { items: Row[]; nextCursor?: string | null };
type Receipt = {
  id: string;
  node: string | null;
  version: string;
  allowed: boolean;
  fields: { path: string; type: string }[];
};
export function IntegrationHistory({
  client,
  tenant,
  mode,
  hours,
  refresh,
  onRefresh,
  disabled,
}: {
  client: ApiClient;
  tenant: string;
  mode: string;
  hours: string;
  refresh: number;
  onRefresh: () => void;
  disabled: boolean;
}) {
  const [hooks, setHooks] = useState(false);
  const [cursors, setCursors] = useState([""]);
  const [page, setPage] = useState<Page | null>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [threshold, setThreshold] = useState(5000);
  const [automatic, setAutomatic] = useState(false);
  const endpoint = "/v1/studio/" + tenant.slice(7) + "/api/workflow-receipts";
  const cursor = cursors.at(-1) ?? "";
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setPage(undefined);
    setReceipt(undefined);
    setError("");
    const params = new URLSearchParams(cursor ? { cursor } : {});
    if (!hooks) {
      params.set("tenant", tenant);
      params.set("hours", hours);
      params.set("mode", mode);
    }
    const query = params.size ? "?" + params : "";
    const data = hooks
      ? client
          .get<{ data: Page }>(endpoint + query, { signal })
          .then((res) => res.data)
      : client.get<Page>("/v1/savia-request/api/connectors/history" + query, {
          signal,
        });
    void data
      .then((result) => {
        if (!signal.aborted)
          setPage(Array.isArray(result?.items) ? result : null);
      })
      .catch(() => {
        if (!signal.aborted) setPage(null);
      });
    return () => controller.abort();
  }, [client, endpoint, tenant, mode, hours, hooks, cursor, refresh]);
  useEffect(() => {
    if (!automatic || busy || receipt || cursor) return;
    const handle = setInterval(() => {
      if (!document.hidden) onRefresh();
    }, 30000);
    return () => clearInterval(handle);
  }, [automatic, busy, cursor, receipt, onRefresh]);
  async function inspect(id: string) {
    setBusy(true);
    setError("");
    setReceipt(undefined);
    try {
      setReceipt(
        (
          await client.get<{ data: Receipt }>(
            endpoint + "/" + encodeURIComponent(id),
          )
        ).data,
      );
    } catch {
      setError("No se pudo inspeccionar el evento.");
    } finally {
      setBusy(false);
    }
  }
  async function resume() {
    if (
      !receipt?.allowed ||
      busy ||
      disabled ||
      !window.confirm(
        "¿Reanudar este evento desde el paso fallido? Los pasos completados se conservarán.",
      )
    )
      return;
    setBusy(true);
    try {
      await client.post(
        endpoint + "/" + encodeURIComponent(receipt.id) + "/resume",
        {},
      );
      setReceipt(undefined);
      onRefresh();
    } catch {
      setError(
        "No se confirmó la reanudación. Comprueba el estado del evento.",
      );
    } finally {
      setBusy(false);
    }
  }
  const rows = page?.items ?? [];
  const measured = rows.filter((row) => typeof row.duration === "number");
  const slow = measured.filter((row) => row.duration! >= threshold);
  const failed = rows.filter((row) =>
    ["failed", "blocked"].includes(row.status),
  );
  const max = Math.max(0, ...measured.map((row) => row.duration!));
  return (
    <section className="grid gap-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2">
        {["Historial de solicitudes", "Webhooks entrantes"].map(
          (label, index) => (
            <Button
              type="button"
              disabled={busy}
              key={label}
              aria-pressed={hooks === !!index}
              variant={hooks === !!index ? "secondary" : "ghost"}
              onClick={() => {
                setHooks(!!index);
                setCursors([""]);
              }}
            >
              {label}
            </Button>
          ),
        )}
        <label>
          <input
            type="checkbox"
            checked={automatic}
            onChange={(e) => setAutomatic(e.target.checked)}
          />{" "}
          Actualizar cada 30 s en la primera página
        </label>
      </div>
      {hooks ? (
        <p>
          Eventos aceptados por Studio en esta organización, sin filtro de fecha
          ni modo.
        </p>
      ) : (
        <label>
          Alerta de lentitud{" "}
          <select
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
            className="rounded border bg-background p-1"
          >
            {[1000, 3000, 5000, 10000].map((n) => (
              <option key={n} value={n}>
                {n / 1000} s
              </option>
            ))}
          </select>
        </label>
      )}
      {(failed.length > 0 || slow.length > 0) && (
        <p role="alert" className="rounded border border-destructive/50 p-2">
          Fallos o bloqueos en esta página ({failed.length})
          {!hooks && " · Ejecuciones lentas (" + slow.length + ")"}.
        </p>
      )}
      {measured.length > 0 && (
        <figure>
          <figcaption>
            Duración en esta página · Media{" "}
            {Math.round(
              measured.reduce((sum, row) => sum + row.duration!, 0) /
                measured.length,
            )}{" "}
            ms · Máxima {max} ms
          </figcaption>
          <div
            className="mt-2 flex h-24 items-end gap-1 border-b"
            role="img"
            aria-label="Duración por ejecución, más reciente a la izquierda"
          >
            {measured.map((row) => (
              <div
                key={row.id}
                title={row.flow_id + " · " + row.duration + " ms"}
                className={
                  "flex-1 rounded-t " +
                  (row.status === "failed"
                    ? "bg-destructive"
                    : row.duration! >= threshold
                      ? "bg-amber-500"
                      : "bg-primary")
                }
                style={{
                  height: Math.max(3, (100 * row.duration!) / (max || 1)) + "%",
                }}
              />
            ))}
          </div>
        </figure>
      )}
      {page === undefined ? (
        <p>Cargando historial…</p>
      ) : page === null ? (
        <p>Historial no disponible para esta sesión.</p>
      ) : !rows.length ? (
        <p>Sin eventos.</p>
      ) : (
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                {[
                  "Fecha",
                  hooks ? "Workflow" : "Solicitud",
                  "Estado",
                  hooks ? "Evento" : "Tiempo y reintentos",
                ].map((h) => (
                  <th key={h} className="p-2">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr className="border-t" key={row.id}>
                  <td className="p-2">{date(row.created_at)}</td>
                  <td>
                    {row.name ?? row.flow_id}
                    <div className="text-muted-foreground">
                      {row.mode
                        ? (row.mode === "live" ? "Real" : "Simulación") + " · "
                        : ""}
                      {row.id}
                    </div>
                  </td>
                  <td>{labels[row.status] ?? row.status}</td>
                  <td>
                    {hooks ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void inspect(row.id)}
                      >
                        Inspeccionar
                      </Button>
                    ) : (
                      <>
                        {row.duration == null ? "—" : row.duration + " ms"} ·{" "}
                        {row.retries ?? 0} reintentos{" "}
                        {row.flow_id && (
                          <RunTrace
                            client={client}
                            tenant={tenant}
                            flow={row.flow_id}
                            id={row.id}
                            label={row.flow_id}
                          />
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          type="button"
          size="sm"
          disabled={busy || !cursor}
          onClick={() => setCursors((c) => c.slice(0, -1))}
        >
          Anterior
        </Button>
        Página {cursors.length}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || !page?.nextCursor}
          onClick={() => setCursors((c) => [...c, page!.nextCursor!])}
        >
          Siguiente
        </Button>
      </div>
      {receipt && (
        <div className="grid gap-1 rounded bg-muted p-3">
          <strong>Evento {receipt.id}</strong>
          <p>
            Versión {receipt.version} · Paso {receipt.node ?? "finalizado"}
          </p>
          <p>Se muestran rutas y tipos sin valores del remitente.</p>
          {receipt.fields.map((f, i) => (
            <code key={i}>
              {f.path} · {f.type}
            </code>
          ))}
          {receipt.allowed ? (
            <Button
              type="button"
              disabled={disabled || busy}
              onClick={() => void resume()}
            >
              Reanudar desde el fallo
            </Button>
          ) : (
            <p>Este evento no admite reprocesamiento seguro.</p>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => setReceipt(undefined)}
          >
            Cerrar detalle
          </Button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
