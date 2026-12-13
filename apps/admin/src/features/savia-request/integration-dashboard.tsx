import { workflowHref } from "../savia-flows/native-link";
import { RunTrace } from "./run-trace";
import { labels, date } from "./integration-display";
import { IntegrationHistory } from "./integration-history";
import { useEffect, useState, useCallback } from "react";
import type { ApiClient } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { RequestDependencies } from "./request-dependencies";

type Group = {
  flow: string;
  mode: string;
  status: string;
  total: number;
  latest: string;
  timed?: number;
  degraded?: boolean;
  recurrent?: boolean;
  averageMs?: number | null;
  peakMs?: number | null;
};
type Item = {
  workflow_id?: string;
  requests?: { node: string; id: string; flow: string }[];
  id: string;
  name: string;
  status: string;
  flow: string | null;
  delivery: "unconfirmed" | "reviewed" | null;
  recoverable: boolean;
  reason?: string;
  created_at: string;
};
type Health = { nextCursor?: string | null; items: Item[]; truncated: boolean };
type MonitorSnapshot = {
  checkedAt: string;
  groups: Group[];
  expiring: { name: string; environment: string; expiresAt: string }[];
  contracts: {
    flowId: string;
    versionId: string;
    added: string[];
    removed: string[];
    changed: { path: string; from: string; to: string }[];
    consumers: {
      connectorId: string;
      connectorName: string;
      actions: string[];
    }[];
  }[];
  providers: { providerId: string; ok: boolean; error?: string }[];
  providerContracts: {
    providerId: string;
    eventId: string;
    flowIds: string[];
    added: string[];
    removed: string[];
    changed: { path: string; from: string; to: string }[];
    consumers: {
      connectorId: string;
      connectorName: string;
      actions: string[];
    }[];
  }[];
};
function contractType(value: string) {
  try {
    return (JSON.parse(value) as { type?: string }).type ?? "estructura";
  } catch {
    return value;
  }
}
export function IntegrationDashboard({
  apiClient,
  tenant,
  working,
}: {
  apiClient: ApiClient;
  tenant: string;
  working: boolean;
}) {
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [expiry, setExpiry] = useState<
    { name: string; environment: string; expiresAt: string }[]
  >([]);
  const [more, setMore] = useState(false);
  const [hours, setHours] = useState("24");
  const [mode, setMode] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [groups, setGroups] = useState<Group[] | null>();
  const [health, setHealth] = useState<Health | null>();
  const [monitor, setMonitor] = useState<MonitorSnapshot | null>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden && !busy && !working) setRefresh((n) => n + 1);
    }, 60000);
    return () => window.clearInterval(timer);
  }, [busy, working]);
  const [notice, setNotice] = useState("");
  const [pages, setPages] = useState([""]);
  const reload = useCallback(() => setRefresh((v) => v + 1), []);
  const [issues, setIssues] = useState(true);
  const id = /^tenant:([1-9]\d*)$/.exec(tenant)?.[1];
  const base = "/v1/studio/" + id + "/api/workflow-executions/";
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const signal = controller.signal;
    setHealth(undefined);
    setGroups(undefined);
    setMonitor(undefined);
    void apiClient
      .get<{
        groups: Group[];
        expiring?: typeof expiry;
        moreExpiring?: boolean;
      }>(
        "/v1/savia-request/api/connectors/metrics?tenant=" +
          encodeURIComponent(tenant) +
          "&hours=" +
          hours,
        { signal },
      )
      .then((res) => {
        if (!signal.aborted) {
          setExpiry(res?.expiring ?? []);
          setMore(!!res?.moreExpiring);
          setGroups(Array.isArray(res?.groups) ? res.groups : null);
        }
      })
      .catch(() => {
        if (!signal.aborted) setGroups(null);
      });
    void apiClient
      .get<{ snapshot: MonitorSnapshot | null }>(
        "/v1/savia-request/api/connectors/monitoring?tenant=" +
          encodeURIComponent(tenant),
        { signal },
      )
      .then((res) => {
        if (!signal.aborted) setMonitor(res?.snapshot ?? null);
      })
      .catch(() => {
        if (!signal.aborted) setMonitor(null);
      });
    void apiClient
      .get<{ data: Health }>(
        base +
          "request-health?issues=" +
          Number(issues) +
          "&cursor=" +
          encodeURIComponent(pages.at(-1) ?? ""),
        { signal },
      )
      .then((res) => {
        if (!signal.aborted)
          setHealth(Array.isArray(res?.data?.items) ? res.data : null);
      })
      .catch(() => {
        if (!signal.aborted) setHealth(null);
      });
    return () => controller.abort();
  }, [apiClient, tenant, id, hours, refresh, base, issues, pages]);
  async function recover(row: Item) {
    const review = row.delivery === "unconfirmed";
    if (busy || working || (!review && !row.recoverable)) return;
    if (
      !window.confirm(
        review
          ? "¿Verificaste el resultado con el proveedor? Se marcará como revisado sin reenviar la solicitud."
          : "¿Volver a poner en cola esta simulación?",
      )
    )
      return;
    setBusy(true);
    setNotice("");
    try {
      await apiClient.post(
        base +
          encodeURIComponent(row.id) +
          (review ? "/request-review" : "/request-retry"),
        {},
      );
      setNotice(
        review
          ? "Revisión registrada. No se reenvió la acción."
          : "Simulación en cola.",
      );
      setRefresh((v) => v + 1);
    } catch {
      setNotice(
        "No se confirmó la operación. Actualiza el panel antes de volver a intentarlo.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (!id) return <p role="alert">Selecciona una organización.</p>;
  const rows = groups?.filter((g) => !mode || g.mode === mode) ?? [];
  const total = (status?: string) =>
    rows.reduce(
      (sum, row) =>
        sum + (!status || row.status === status ? Number(row.total) : 0),
      0,
    );
  const affected = new Set(
    rows.filter((row) => row.status === "failed").map((row) => row.flow),
  );
  const visible = onlyFailed
    ? rows.filter((row) => row.status === "failed")
    : rows;
  const completed = total("success") + total("failed");
  const runs =
    health?.items.filter(
      (r) =>
        !issues ||
        r.delivery === "unconfirmed" ||
        (["failed", "blocked"].includes(r.status) && r.delivery !== "reviewed"),
    ) ?? [];
  return (
    <section className="grid min-w-0 gap-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Actividad de la organización</h3>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => setRefresh((v) => v + 1)}
        >
          Actualizar panel
        </Button>
      </div>
      <div className="flex flex-wrap gap-3">
        <label>
          Periodo de solicitudes{" "}
          <select
            className="rounded border bg-background p-2"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
          >
            <option value="24">24 horas</option>
            <option value="168">7 días</option>
            <option value="720">30 días</option>
            <option value="0">Todo el historial</option>
          </select>
        </label>
        <label>
          Modo{" "}
          <select
            className="rounded border bg-background p-2"
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            <option value="">Todos</option>
            <option value="live">Real</option>
            <option value="mock">Simulación</option>
          </select>
        </label>
      </div>
      {monitor && (
        <section
          aria-label="Monitoreo en segundo plano"
          className="grid gap-2 rounded-lg border p-3"
        >
          <h4 className="font-semibold">Monitoreo en segundo plano</h4>
          <p className="text-muted-foreground">
            Última revisión automática: {date(monitor.checkedAt)}. La revisión
            se ejecuta cada hora aunque esta vista esté cerrada.
          </p>
          {monitor.groups.some(
            (group) => group.degraded || group.recurrent,
          ) && (
            <ul className="grid gap-1">
              {monitor.groups
                .filter((group) => group.degraded || group.recurrent)
                .map((group) => (
                  <li key={[group.flow, group.mode, group.status].join(":")}>
                    {group.flow} ·{" "}
                    {group.mode === "mock" ? "Simulación" : "Real"}
                    {group.recurrent && ` · ${group.total} fallos recurrentes`}
                    {group.degraded && " · latencia degradada"}
                  </li>
                ))}
            </ul>
          )}
          {monitor.contracts.length ? (
            <ul className="grid gap-2">
              {monitor.contracts.map((change) => (
                <li className="rounded border p-2" key={change.flowId}>
                  <strong>
                    Entradas publicadas de Savia actualizadas · {change.flowId}
                  </strong>
                  <p>
                    {change.added.length
                      ? `Agregados: ${change.added.join(", ")}. `
                      : ""}
                    {change.removed.length
                      ? `Eliminados: ${change.removed.join(", ")}.`
                      : ""}
                  </p>
                  {change.changed.length > 0 && (
                    <ul className="text-xs">
                      {change.changed.map((field) => (
                        <li key={field.path}>
                          <code className="break-all">{field.path}</code>:{" "}
                          {contractType(field.from)} → {contractType(field.to)}
                        </li>
                      ))}
                    </ul>
                  )}
                  {change.consumers.length ? (
                    <p>
                      Consumidores afectados:{" "}
                      {change.consumers
                        .map((consumer) => consumer.connectorName)
                        .join(", ")}
                    </p>
                  ) : (
                    <p>No se detectaron conectores consumidores.</p>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || working}
                    onClick={() => {
                      void apiClient
                        .post(
                          "/v1/savia-request/api/connectors/monitoring/contracts/" +
                            encodeURIComponent(change.flowId) +
                            "/review?tenant=" +
                            encodeURIComponent(tenant),
                          {},
                        )
                        .then(() => setRefresh((value) => value + 1))
                        .catch(() =>
                          setNotice(
                            "No se pudo registrar la revisión del contrato.",
                          ),
                        );
                    }}
                  >
                    Marcar contrato como revisado
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p>Sin cambios en las entradas publicadas de Savia.</p>
          )}
          {monitor.providers.some((provider) => !provider.ok) && (
            <p role="status">
              No se pudieron revisar algunos OpenAPI configurados:{" "}
              {monitor.providers
                .filter((provider) => !provider.ok)
                .map((provider) => provider.providerId)
                .join(", ")}
              .
            </p>
          )}
          {monitor.providerContracts.length > 0 && (
            <ul className="grid gap-2">
              {monitor.providerContracts.map((change) => (
                <li
                  className="rounded border p-2"
                  key={change.providerId + ":" + change.eventId}
                >
                  <strong>
                    OpenAPI del proveedor actualizado · {change.providerId}
                  </strong>
                  {change.added.length > 0 && (
                    <p>Rutas agregadas: {change.added.join(", ")}</p>
                  )}
                  {change.removed.length > 0 && (
                    <p>Rutas eliminadas: {change.removed.join(", ")}</p>
                  )}
                  {change.changed.length > 0 && (
                    <ul className="text-xs">
                      {change.changed.map((field) => (
                        <li key={field.path}>
                          <code className="break-all">{field.path}</code>:{" "}
                          {contractType(field.from)} → {contractType(field.to)}
                        </li>
                      ))}
                    </ul>
                  )}
                  {change.consumers.length ? (
                    <p>
                      Consumidores afectados:{" "}
                      {change.consumers
                        .map((consumer) => consumer.connectorName)
                        .join(", ")}
                    </p>
                  ) : (
                    <p>No se detectaron conectores consumidores.</p>
                  )}
                  <details className="mt-2 rounded border p-2">
                    <summary className="cursor-pointer">
                      Ver formularios y workflows por solicitud
                    </summary>
                    <div className="mt-2 grid gap-2">
                      {change.flowIds.map((flowId) => (
                        <RequestDependencies
                          key={flowId}
                          client={apiClient}
                          tenant={tenant}
                          flowId={flowId}
                        />
                      ))}
                    </div>
                  </details>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || working}
                    onClick={() => {
                      void apiClient
                        .post(
                          "/v1/savia-request/api/connectors/monitoring/providers/" +
                            encodeURIComponent(change.providerId) +
                            "/review?tenant=" +
                            encodeURIComponent(tenant),
                          {},
                        )
                        .then(() => setRefresh((value) => value + 1))
                        .catch(() =>
                          setNotice(
                            "No se pudo registrar la revisión OpenAPI.",
                          ),
                        );
                    }}
                  >
                    Marcar OpenAPI como revisado
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {groups === undefined ? (
        <p>Cargando actividad…</p>
      ) : groups === null ? (
        <p role="alert">
          No se pudieron consultar las métricas. Comprueba el acceso de
          administración.
        </p>
      ) : (
        <>
          {(expiry.length > 0 ||
            rows.some(
              (g) => g.degraded || (g.status === "failed" && g.total >= 3),
            )) && (
            <section
              aria-label="Alertas de integración"
              className="rounded-lg border-l-4 border-amber-500 bg-muted/40 p-3"
            >
              <h4 className="font-semibold">Alertas de integración</h4>
              <ul className="my-1 grid gap-1 break-words">
                {rows.map(
                  (g) =>
                    (g.degraded || (g.status === "failed" && g.total >= 3)) && (
                      <li key={JSON.stringify([g.flow, g.mode, g.status])}>
                        {g.flow} · {g.mode === "mock" ? "Simulación" : "Real"} ·{" "}
                        {g.status === "failed" &&
                          g.total >= 3 &&
                          `${g.total} fallos recurrentes. `}
                        {g.degraded &&
                          "Duración media duplicada en las últimas cinco ejecuciones del mismo estado."}
                      </li>
                    ),
                )}
                {expiry.map((c, i) => (
                  <li key={i}>
                    <a
                      className="underline"
                      href={`#/savia-request?view=secretos&tenantId=${id}&environment=${encodeURIComponent(c.environment)}`}
                    >
                      {c.name} · {c.environment}
                    </a>{" "}
                    ·{" "}
                    {Date.parse(c.expiresAt) <= Date.now()
                      ? "Credencial vencida"
                      : "Vence pronto"}{" "}
                    · {new Date(c.expiresAt).toLocaleString()}
                  </li>
                ))}
              </ul>
              {more && (
                <p>Se muestran las primeras 50 conexiones por vencimiento.</p>
              )}
            </section>
          )}
          <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {[
              ["Ejecuciones", total()],
              ["Fallidas", total("failed")],
              ["Canceladas", total("cancelled")],
              [
                "Éxito al finalizar",
                completed
                  ? Math.round((100 * total("success")) / completed) + "%"
                  : "—",
              ],
            ].map(([key, value]) => (
              <div className="rounded-md border p-3" key={key}>
                <dt>{key}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={onlyFailed}
              onChange={(event) => setOnlyFailed(event.target.checked)}
            />
            Solo fallos · Solicitudes afectadas: {affected.size}
          </label>
          {visible.length ? (
            <div className="@container/metrics min-w-0 max-h-72 overflow-auto">
              <table className="w-full text-left text-xs tabular-nums @max-[42rem]/metrics:block">
                <thead className="@max-[42rem]/metrics:sr-only">
                  <tr>
                    {[
                      "Solicitud",
                      "Modo",
                      "Estado",
                      "Total",
                      "Media / máxima",
                      "Última ejecución",
                    ].map((h) => (
                      <th className="p-2" key={h}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="@max-[42rem]/metrics:block">
                  {visible.map((g) => (
                    <tr
                      key={[g.flow, g.mode, g.status].join(":")}
                      className="border-t [&>td]:p-2 @max-[42rem]/metrics:grid @max-[42rem]/metrics:grid-cols-2 @max-[42rem]/metrics:py-2 @max-[42rem]/metrics:[&>td]:p-1"
                    >
                      <td className="break-all font-semibold">{g.flow}</td>
                      <td>{g.mode === "live" ? "Real" : "Simulación"}</td>
                      <td>{labels[g.status] ?? g.status}</td>
                      <td>
                        <span className="@[42rem]/metrics:hidden">
                          Total ·{" "}
                        </span>
                        {g.total}
                      </td>
                      <td>
                        <span className="block font-medium @[42rem]/metrics:hidden">
                          Media / máxima
                        </span>
                        {g.timed && g.averageMs != null && g.peakMs != null ? (
                          <>
                            {g.averageMs} ms / {g.peakMs} ms
                            <span className="block text-muted-foreground">
                              {g.timed} con duración
                            </span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <span className="block font-medium @[42rem]/metrics:hidden">
                          Última ejecución
                        </span>
                        {date(g.latest)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>
              {onlyFailed
                ? "Sin fallos en este periodo."
                : "Sin solicitudes en este periodo."}
            </p>
          )}
        </>
      )}
      <IntegrationHistory
        key={tenant + "-" + mode + "-" + hours}
        client={apiClient}
        tenant={tenant}
        hours={hours}
        mode={mode}
        disabled={busy || working}
        onRefresh={reload}
        refresh={refresh}
      />
      <h3 className="font-semibold">Cola de incidencias y recuperación</h3>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={pages.length < 2 || busy}
          onClick={() => setPages((p) => p.slice(0, -1))}
        >
          Incidencias anteriores
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!health?.nextCursor || busy}
          onClick={() => setPages((p) => [...p, health!.nextCursor!])}
        >
          Ver más ejecuciones
        </Button>
      </div>
      <p className="text-muted-foreground">
        Hasta 100 ejecuciones por página con Requests o webhooks,
        independientemente del periodo del panel. Solo se ofrecen reintentos
        para simulaciones sin escrituras.
      </p>
      <label>
        <input
          type="checkbox"
          checked={issues}
          onChange={(e) => {
            setPages([""]);
            setIssues(e.target.checked);
          }}
        />{" "}
        Solo incidencias pendientes
      </label>
      {notice && <p role="status">{notice}</p>}
      {!health ? (
        health === null ? (
          <p role="alert">Historial de workflows no disponible.</p>
        ) : (
          <p>Cargando historial…</p>
        )
      ) : !runs.length ? (
        <p>Sin ejecuciones para este filtro.</p>
      ) : (
        runs.map((row) => (
          <div className="grid gap-1 rounded-md border p-3" key={row.id}>
            <strong>
              {row.name} · {labels[row.status] ?? row.status}
            </strong>
            <span className="break-all text-xs">
              {date(row.created_at)} · {row.flow} · {row.id}
            </span>
            {row.workflow_id && (
              <a
                className="underline"
                href={workflowHref(tenant, row.workflow_id)}
              >
                Abrir en Savia Flows
              </a>
            )}
            {row.requests?.map((r) => (
              <RunTrace
                key={r.node + r.id}
                client={apiClient}
                tenant={tenant}
                flow={r.flow}
                id={r.id}
                label={r.node + " · " + r.flow + " · " + r.id}
              />
            ))}
            {row.reason && !row.delivery && (
              <p>
                {
                  (
                    {
                      permission:
                        "Revisa los permisos del propietario y la política de ejecución.",
                      conflict:
                        "El registro cambió. Compara su versión actual antes de aplicar los resultados.",
                      mapping:
                        "Revisa las rutas de entrada y los resultados de pasos anteriores.",
                      request: "Comprueba el conector y la versión publicada.",
                      workflow:
                        "Consulta el paso fallido en el historial de Studio.",
                    } as Record<string, string>
                  )[row.reason]
                }
              </p>
            )}
            {row.delivery === "unconfirmed" ? (
              <p>
                Entrega sin confirmar. Verifica el resultado con el proveedor
                antes de decidir si hace falta una nueva ejecución.
              </p>
            ) : row.delivery === "reviewed" ? (
              <p>Entrega revisada</p>
            ) : null}
            {(row.recoverable || row.delivery === "unconfirmed") && (
              <Button
                type="button"
                className="w-fit"
                variant="outline"
                disabled={busy || working}
                onClick={() => void recover(row)}
              >
                {row.recoverable
                  ? "Reintentar simulación"
                  : "Marcar como revisada"}
              </Button>
            )}
          </div>
        ))
      )}
    </section>
  );
}
