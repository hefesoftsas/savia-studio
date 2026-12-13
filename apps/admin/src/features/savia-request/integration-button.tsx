import { getSessionGeneration } from "@/auth/session-scope";
import { useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { ApiClient } from "@/api/api-client";
import type { StudioObject } from "@savia/studio-shared/metadata";
import {
  isConnectorActionPreset,
  type Connector,
  type ConnectorActionPreset,
} from "../studio-engine/connector-action-presets";
import type { RequestFlow } from "./types";

export function IntegrationButton({
  apiClient,
  flow,
  tenant,
  working,
}: {
  apiClient: ApiClient;
  flow: RequestFlow;
  tenant: string;
  working: boolean;
}) {
  const org = /^tenant:([1-9]\d*)$/.exec(tenant)?.[1];
  const query = "?tenant=" + encodeURIComponent(tenant);
  const [options, setOptions] = useState<{
    objects: StudioObject[];
    connectors: Connector[];
  }>();
  const [selected, setSelected] = useState("");
  const [collection, setCollection] = useState("");
  const [name, setName] = useState(flow.name);
  const [mappings, setMappings] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const catalog = "/v1/savia-request/api/connectors" + query;
  const allowed = (c: Connector) =>
    ["manage", "execute"].includes(c.permission) &&
    c.actions.some((a) => a.flowId === flow.id);
  const scope = useRef<AbortSignal | null>(null);
  useEffect(() => {
    if (!org) return;
    const controller = new AbortController();
    const signal = controller.signal;
    scope.current = signal;
    setOptions(undefined);
    setMessage("");
    void Promise.all([
      apiClient.get<Connector[]>(catalog, { signal }),
      apiClient.get<{ data: StudioObject[] }>(
        "/v1/studio/" + org + "/api/objects",
        { signal },
      ),
    ])
      .then(([rows, { data }]) => {
        if (signal.aborted) return;
        const connectors = rows.filter(allowed);
        setOptions({
          connectors,
          objects: data.filter(
            (o) => o.config?.fields && /^[a-zA-Z0-9._-]{1,180}$/.test(o.name),
          ),
        });
        setSelected(connectors[0]?.id ?? "");
        setCollection("");
        setMappings({});
      })
      .catch(() => {
        if (!signal.aborted)
          setMessage("No se pudieron cargar los destinos autorizados.");
      });
    return () => controller.abort();
  }, [apiClient, catalog, org, flow.id, reload]);
  const connector = options?.connectors.find((c) => c.id === selected);
  const action = connector?.actions.find((a) => a.flowId === flow.id);
  const object = options?.objects.find((o) => o.name === collection);
  const fields = Object.entries(object?.config.fields ?? {})
    .filter(
      ([key, f]) =>
        !f.hidden &&
        !f.config?.sensitive &&
        !/password|token|secret|api.?key|credential|authorization|^_version$|^id$/i.test(
          key,
        ),
    )
    .map(([key]) => key);
  const valid =
    !!org &&
    !!object &&
    !!connector &&
    !!action &&
    !!name.trim() &&
    !name.trim().startsWith("Equipo · ") &&
    action.inputs.every((k) => fields.includes(mappings[k]));
  async function save() {
    if (!valid || !action || !connector || busy || working) return;
    const generation = getSessionGeneration();
    const signal = scope.current;
    setBusy(true);
    setMessage("");
    const path =
      "/v1/savia-request/api/workspace/" +
      encodeURIComponent("buttons:" + collection) +
      query;
    try {
      const [current, grants] = await Promise.all([
        apiClient.get<{ value: unknown }>(path),
        apiClient.get<Connector[]>(catalog),
      ]);
      if (
        signal?.aborted ||
        generation !== getSessionGeneration() ||
        !grants.some(
          (c) =>
            allowed(c) &&
            c.id === connector.id &&
            c.revision === connector.revision &&
            c.actions.some(
              (a) => a.flowId === flow.id && a.versionId === action.versionId,
            ),
        )
      )
        throw Error();
      const existing = current.value ?? [];
      if (!Array.isArray(existing) || !existing.every(isConnectorActionPreset))
        throw Error();
      if (
        existing.some(
          (p) => p.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase(),
        )
      ) {
        setMessage("Ya existe un botón con ese nombre. Elige otro.");
        return;
      }
      const item: ConnectorActionPreset = {
        name: name.trim(),
        connectorId: connector.id,
        connectorRevision: connector.revision,
        actionId: action.flowId,
        actionVersionId: action.versionId,
        inputMappings: action.inputs.map((input) => ({
          input,
          field: mappings[input],
        })),
        outputMappings: [],
        mode: "mock",
      };
      await apiClient.put(path, [...existing, item]);
      window.dispatchEvent(
        new CustomEvent("studio-connector-presets-changed", {
          detail: { collection, tenantId: Number(org) },
        }),
      );
      setMessage(
        "Botón guardado en modo simulación. Ábrelo en la tabla de " +
          object.label +
          ".",
      );
    } catch {
      setMessage(
        "No se guardó el botón. Actualiza el catálogo y revisa los permisos.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (!org) return <p role="alert">Selecciona una organización.</p>;
  return (
    <section className="grid gap-3 text-sm">
      <h3 className="font-semibold">Botón personal de registro o tabla</h3>
      <p>
        Vincula los campos de cada registro a una acción autorizada. El botón se
        guarda para tu usuario y comienza en simulación.
      </p>
      {message && <p role="status">{message}</p>}
      <Button
        className="justify-self-start"
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => setReload((v) => v + 1)}
      >
        Actualizar destinos
      </Button>
      {options && !connector && (
        <p>
          Necesitas un conector con permiso de ejecución para esta solicitud.
        </p>
      )}
      {options && connector && (
        <fieldset
          disabled={busy || working}
          className="grid min-w-0 gap-3 sm:grid-cols-2 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1 [&_select]:min-w-0 [&_select]:rounded-md [&_select]:border [&_select]:bg-background [&_select]:p-2"
        >
          <label>
            Conector
            <select
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                setMappings({});
              }}
            >
              {options.connectors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Tabla de destino
            <select
              value={collection}
              onChange={(e) => {
                setCollection(e.target.value);
                setMappings({});
              }}
            >
              <option value="">Selecciona una tabla</option>
              {options.objects.map((o) => (
                <option key={o.name} value={o.name}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {object &&
            action?.inputs.map((k) => (
              <label key={k}>
                Entrada · {k}
                <select
                  value={mappings[k] ?? ""}
                  onChange={(e) =>
                    setMappings({ ...mappings, [k]: e.target.value })
                  }
                >
                  <option value="">Selecciona un campo</option>
                  {fields.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </label>
            ))}
          <label>
            Nombre del botón
            <input
              className="min-w-0 rounded-md border p-2"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <Button
            className="self-end justify-self-start"
            type="button"
            disabled={!valid}
            onClick={save}
          >
            Guardar botón personal
          </Button>
        </fieldset>
      )}
    </section>
  );
}
