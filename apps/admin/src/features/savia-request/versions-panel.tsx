import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { RequestFlow } from "./types";
import type { SaviaRequestApi } from "./savia-request-api";
import { JsonDiff } from "./json-diff";

function definition(flow: RequestFlow) {
  const {
    name,
    folderPath,
    description,
    provider,
    kind,
    resultPrefix,
    allowedOrigins,
    input,
    steps,
  } = flow;
  return {
    name,
    folderPath,
    description,
    provider,
    kind,
    resultPrefix,
    allowedOrigins,
    input,
    steps,
  };
}

function comparable(flow: RequestFlow) {
  const signature = (text: string) => (text ? "Configurado" : "");
  return {
    name: flow.name,
    folderPath: flow.folderPath,
    kind: flow.kind,
    provider: flow.provider,
    input: Object.keys(flow.input).sort(),
    steps: flow.steps.map((step) => ({
      id: step.id,
      name: step.name,
      method: step.method,
      bodyType: step.bodyType,
      headers: Object.keys(step.headers).sort(),
      auth: step.oauth ? "OAuth" : step.auth ? "Basic" : step.connectionId,
      cache: step.cache,
      checks: step.checks?.map(({ kind, path }) => ({ kind, path })),
      outputs: step.outputs,
      body: signature(step.body),
      pre: signature(step.pre),
      post: signature(step.post),
    })),
  };
}
function StepChanges({
  before,
  after,
}: {
  before: RequestFlow;
  after: RequestFlow;
}) {
  const ids = new Set([...before.steps, ...after.steps].map((step) => step.id));
  const rows = Array.from(ids).flatMap((id) => {
    const from = before.steps.findIndex((s) => s.id === id),
      to = after.steps.findIndex((s) => s.id === id);
    const previous = before.steps[from],
      current = after.steps[to];
    const fields = Object.keys({
      ...previous,
      ...current,
    }) as (keyof typeof current)[];
    const changes = fields.filter(
      (k) => JSON.stringify(previous?.[k]) !== JSON.stringify(current?.[k]),
    );
    if (from === to && !changes.length) return [];
    const label =
      from === -1
        ? "Añadido"
        : to === -1
          ? "Eliminado"
          : from !== to
            ? "Reordenado"
            : "Modificado";
    const names: Record<string, string> = {
      url: "destino",
      method: "método",
      body: "cuerpo",
      headers: "cabeceras",
      checks: "validaciones",
      auth: "autenticación",
      connectionId: "conexión",
      pre: "script previo",
      post: "script posterior",
      outputs: "salidas",
      name: "nombre",
      mock: "simulación",
      bodyType: "formato",
    };
    return [
      <li
        key={id}
        className="flex flex-wrap items-baseline gap-2 border-b py-2"
      >
        <strong>{(current ?? previous).name}</strong>
        <span
          className={
            from === -1
              ? "text-emerald-700 dark:text-emerald-300"
              : to === -1
                ? "text-destructive"
                : "text-muted-foreground"
          }
        >
          {label}
        </span>
        {previous && current && (
          <span>{changes.map((k) => names[k] ?? k).join(", ")}</span>
        )}
      </li>,
    ];
  });
  return rows.length ? <ul aria-label="Cambios por paso">{rows}</ul> : null;
}
export function VersionsPanel({
  flow,
  api,
  working,
  onRestore,
}: {
  flow: RequestFlow;
  api: SaviaRequestApi;
  working: boolean;
  onRestore(flow: RequestFlow): void;
}) {
  const [versions, setVersions] = useState(flow.versions);
  useEffect(() => {
    let active = true;
    void api.readFlow(flow.id).then(
      (fresh) => {
        if (active) setVersions(fresh.versions);
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [api, flow.id]);
  const [target, setTarget] = useState("");
  const [other, setOther] = useState<RequestFlow>();
  useEffect(() => {
    if (!target) return;
    let active = true;
    void api.readVersion(flow.id, target).then(
      (value) => {
        if (active) setOther(value);
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [target, flow.id, api]);
  const [id, setId] = useState("");
  const [snapshot, setSnapshot] = useState<RequestFlow>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!id) return;
    let active = true;
    void api.readVersion(flow.id, id).then(
      (value) => {
        if (active) setSnapshot(value);
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [id, api, flow.id]);
  return (
    <section className="space-y-3 rounded-lg border p-4 text-sm">
      <h2 className="font-semibold">Versiones publicadas</h2>
      {error && versions.length === 0 ? (
        <p role="alert">No se pudo consultar la lista de versiones.</p>
      ) : versions.length === 0 ? (
        <p>Publica una versión para conservar una copia de la definición.</p>
      ) : (
        <>
          <label className="grid gap-2">
            Versión de origen
            <select
              className="h-9 max-w-full rounded-md border bg-background px-2"
              value={id}
              onChange={(e) => {
                setId(e.target.value);
                setOther(undefined);
                setTarget("");
                setSnapshot(undefined);
                setError(false);
              }}
            >
              <option value="">Elige una versión</option>
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {new Date(v.created_at).toLocaleString("es-CO")} ·{" "}
                  {v.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          {snapshot && versions.length > 1 && (
            <label className="grid gap-2">
              Comparar con
              <select
                className="h-9 min-w-0 rounded-md border bg-background px-2"
                value={target}
                onChange={(e) => {
                  setOther(undefined);
                  setError(false);
                  setTarget(e.target.value);
                }}
              >
                <option value="">Borrador actual</option>
                {versions
                  .filter((v) => v.id !== id)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {new Date(v.created_at).toLocaleString("es-CO")} ·{" "}
                      {v.id.slice(0, 8)}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {error ? (
            <p role="alert">No se pudo leer la versión.</p>
          ) : (id && !snapshot) || (target && !other) ? (
            <p role="status">Cargando versión…</p>
          ) : null}
          {snapshot && (!target || other) && (
            <>
              <StepChanges before={snapshot} after={other ?? flow} />
              <details>
                <summary className="cursor-pointer font-medium">
                  Comparar estructura
                </summary>
                <p className="my-2 text-muted-foreground">
                  Los valores de entrada, destinos, cuerpos, scripts y
                  credenciales se omiten.
                </p>
                <JsonDiff
                  key={id + ":" + target}
                  before={comparable(snapshot)}
                  after={comparable(other ?? flow)}
                />
              </details>
              {!target && (
                <>
                  <p>
                    Restaurar reemplaza la definición y la entrada del borrador.
                    Se mantienen las variables y los secretos actuales.
                  </p>
                  <Button
                    type="button"
                    disabled={working}
                    onClick={() =>
                      onRestore({ ...flow, ...definition(snapshot) })
                    }
                  >
                    Restaurar en borrador
                  </Button>
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
