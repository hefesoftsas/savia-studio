import { useMessages } from "@/i18n/core";
import { recordActionMessages } from "@/i18n/locales/record-actions";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "./api";
import { getStudioRuntime } from "./runtime";
import type { FormActionTools } from "./dynamic-form";
import type { StudioRecord } from "@savia/studio-shared/metadata";
import {
  clearConnectorActionConfigurationCache,
  loadConnectorActionConfiguration,
  writeConnectorActionPresets,
  type Connector,
  type ConnectorActionPreset,
} from "./connector-action-presets";
type Mapping = { input: string; field: string };
type OutputMapping = { path: string; field: string };
const readPath = (value: unknown, path: string): unknown =>
  path
    .split(".")
    .filter(Boolean)
    .reduce<unknown>(
      (node, key) =>
        node && typeof node === "object" && Object.hasOwn(node, key)
          ? (node as Record<string, unknown>)[key]
          : undefined,
      value,
    );
const connectorInputValue = (value: unknown): string =>
  value == null
    ? ""
    : typeof value === "string"
      ? value
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);

export function RecordActions({
  object,
  version,
  fields,
  tools,
}: {
  object: string;
  version?: unknown;
  fields: string[];
  tools: FormActionTools;
}) {
  const t = useMessages(recordActionMessages);
  const runtime = getStudioRuntime();
  const tenant = runtime.tenantId;
  const query =
    tenant && tenant > 0
      ? `?tenant=${encodeURIComponent(`tenant:${tenant}`)}`
      : "";
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [connectorId, setConnectorId] = useState("");
  const [actionId, setActionId] = useState("");
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [outputMappings, setOutputMappings] = useState<OutputMapping[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<unknown>();
  const [review, setReview] = useState<Record<string, unknown>>();
  const [mode, setMode] = useState<"mock" | "live">("mock");
  const inFlight = useRef(false);
  const [runValues, setRunValues] = useState<Record<string, unknown>>();
  const [presets, setPresets] = useState<ConnectorActionPreset[]>([]);
  const [selectedPreset, setSelectedPreset] = useState("");
  const selected = presets.find((p) => p.name === selectedPreset);
  const [roles, setRoles] = useState("");
  const [members, setMembers] = useState("");
  const [apps, setApps] = useState(runtime.connectorApp ?? "studio");
  const [shareNotice, setShareNotice] = useState("");
  const connector = connectors.find((item) => item.id === connectorId);
  const action = connector?.actions.find((item) => item.flowId === actionId);
  const editable = fields.filter(
    (name) =>
      name !== "id" &&
      name !== "_version" &&
      !/(password|token|secret|api.?key|credential|authorization)/i.test(name),
  );
  useEffect(() => {
    if (!tenant) return;
    let active = true;
    void loadConnectorActionConfiguration(runtime, object, tenant)
      .then(({ connectors: rows, presets: saved }) => {
        if (active) {
          setConnectors(rows);
          setPresets(saved);
        }
      })
      .catch(() => {
        if (active) setError("No se pudo cargar el catálogo autorizado.");
      });
    return () => {
      active = false;
    };
  }, [
    tenant,
    object,
    runtime.connectorTransport,
    runtime.connectorPresetTransport,
  ]);
  if (!tenant || !runtime.connectorTransport) return null;
  const updateInput = (input: string, field: string) => {
    setMappings((current) => [
      ...current.filter((m) => m.input !== input),
      { input, field },
    ]);
    setReview(undefined);
  };
  const updateOutput = (path: string, field: string) => {
    setOutputMappings((current) => [
      ...current.filter((m) => m.field !== field),
      { path, field },
    ]);
    setReview(undefined);
  };
  async function run() {
    if (inFlight.current || !connector || !action) return;
    if (
      mode === "live" &&
      (!connector.allowLive ||
        !window.confirm("¿Ejecutar esta acción real en el proveedor?"))
    )
      return;
    inFlight.current = true;
    setBusy(true);
    setRunValues(structuredClone(tools.values));
    setError("");
    setResult(undefined);
    setReview(undefined);
    try {
      const input = Object.fromEntries(
        action.inputs.map((key) => {
          const field = mappings.find(
            (mapping) => mapping.input === key,
          )?.field;
          return [key, field ? connectorInputValue(tools.values[field]) : ""];
        }),
      );
      const response = await apiFetch<unknown>(
        `/${encodeURIComponent(connector.id)}/actions/${encodeURIComponent(action.flowId)}${query}`,
        {
          method: "POST",
          body: JSON.stringify({ revision: connector.revision, mode, input }),
        },
        runtime.connectorTransport,
      );
      setResult(response);
      if (readPath(response, "status") !== "success") {
        setError(
          "La ejecución no se completó. Revisa el resultado antes de repetirla.",
        );
        return;
      }
      const payload = readPath(response, "result");
      const proposed = Object.fromEntries(
        outputMappings
          .filter((m) => m.field && m.path)
          .map((m) => [m.field, readPath(payload, m.path)])
          .filter(([, value]) => value !== undefined),
      );
      setReview(proposed);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No se pudo ejecutar la acción.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function shareButton(preset: ConnectorActionPreset, tenantId: number) {
    if (!runtime.connectorTransport || busy) return;
    const split = (s: string) =>
      s
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
    setBusy(true);
    setShareNotice("");
    setError("");
    try {
      await apiFetch(
        "/" + encodeURIComponent(preset.connectorId) + "/buttons" + query,
        {
          method: "PUT",
          body: JSON.stringify({
            ...preset,
            name: preset.sharedName ?? preset.name,
            remove: !!preset.sharedName,
            collection: object,
            roles: split(roles),
            members: split(members),
            apps: split(apps),
          }),
        },
        runtime.connectorTransport,
      );
      clearConnectorActionConfigurationCache(runtime);
      window.dispatchEvent(
        new CustomEvent("studio-connector-presets-changed", {
          detail: { collection: object, tenantId },
        }),
      );
      const saved = await loadConnectorActionConfiguration(
        runtime,
        object,
        tenantId,
      );
      setPresets(saved.presets);
      setSelectedPreset("");
      setShareNotice(
        preset.sharedName
          ? "Se retiró el botón compartido."
          : "Botón compartido. Se mantienen los permisos del conector.",
      );
    } catch {
      setError(
        "No se pudo confirmar el cambio. Revisa los permisos, las aplicaciones y la versión del conector.",
      );
    } finally {
      setBusy(false);
    }
  }
  const savePreset = async () => {
    if (!connector || !action || !runtime.connectorPresetTransport) return;
    const entered = window.prompt("Nombre del botón");
    const name = entered?.trim();
    if (!name) return;
    if (name.startsWith("Equipo · "))
      return setError("Elige un nombre que no comience por Equipo · ");
    const preset: ConnectorActionPreset = {
      name,
      connectorId: connector.id,
      connectorRevision: connector.revision,
      actionId: action.flowId,
      actionVersionId: action.versionId,
      inputMappings: mappings.map(({ input, field }) => ({ input, field })),
      outputMappings: outputMappings.map(({ path, field }) => ({
        path,
        field,
      })),
      mode,
    };
    const next = [
      ...presets.filter(
        (item) => item.name.toLocaleLowerCase() !== name.toLocaleLowerCase(),
      ),
      preset,
    ];
    try {
      await writeConnectorActionPresets(runtime, object, tenant, next);
      setPresets(next);
      setSelectedPreset(name);
      setError("");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "No se pudo guardar el botón.",
      );
    }
  };
  const loadPreset = (name: string) => {
    setSelectedPreset(name);
    const preset = presets.find((item) => item.name === name);
    if (!preset) return;
    const authorizedConnector = connectors.find(
      (item) => item.id === preset.connectorId,
    );
    const authorizedAction = authorizedConnector?.actions.find(
      (item) => item.flowId === preset.actionId,
    );
    if (!authorizedConnector || !authorizedAction) {
      setError("El conector o la acción guardada ya no está autorizada.");
      return;
    }
    if (
      authorizedConnector.revision !== preset.connectorRevision ||
      authorizedAction.versionId !== preset.actionVersionId
    ) {
      setError(
        "La configuración del conector cambió. Revisa y guarda de nuevo este botón.",
      );
      return;
    }
    setConnectorId(authorizedConnector.id);
    setActionId(authorizedAction.flowId);
    setMappings(
      preset.inputMappings.filter(
        (mapping) =>
          authorizedAction.inputs.includes(mapping.input) &&
          editable.includes(mapping.field),
      ),
    );
    setOutputMappings(
      preset.outputMappings.filter((mapping) =>
        editable.includes(mapping.field),
      ),
    );
    setMode(
      preset.mode === "live" && authorizedConnector.allowLive ? "live" : "mock",
    );
    setResult(undefined);
    setReview(undefined);
    setError("");
  };
  const removePreset = async () => {
    const next = presets.filter((item) => item.name !== selectedPreset);
    try {
      await writeConnectorActionPresets(runtime, object, tenant, next);
      setPresets(next);
      setSelectedPreset("");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "No se pudo quitar el botón.",
      );
    }
  };
  async function apply() {
    if (!review || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      if (
        runValues &&
        [...Object.keys(review), ...mappings.map((mapping) => mapping.field)]
          .filter(Boolean)
          .some(
            (field) =>
              JSON.stringify(tools.values[field]) !==
              JSON.stringify(runValues[field]),
          )
      )
        throw new Error(
          "Uno o más campos cambiaron desde la ejecución. Revisa los valores y ejecuta de nuevo.",
        );
      if (version !== undefined && tools.values.id) {
        const current = await apiFetch<{ data?: { _version?: unknown } }>(
          `/api/records/${encodeURIComponent(object)}/${encodeURIComponent(String(tools.values.id))}`,
          { method: "GET" },
          runtime.transport,
        );
        if (current.data?._version !== version)
          throw new Error(
            "El registro cambió desde que abriste el formulario. Recarga antes de aplicar estos resultados.",
          );
      }
      Object.entries(review).forEach(([field, value]) =>
        tools.setValue(field, value),
      );
      setReview(undefined);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No se pudieron aplicar los resultados.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <details className="mb-3 rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        {t("Acciones de registro y completar formulario")}
      </summary>
      <fieldset disabled={busy} className="mt-3 grid gap-3">
        {runtime.connectorPresetTransport && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid flex-1 gap-1">
              {t("Botón guardado")}
              <select
                className="h-9 rounded border bg-background px-2"
                value={selectedPreset}
                onChange={(event) => loadPreset(event.target.value)}
              >
                <option value="">{t("Selecciona un botón")}</option>
                {presets.map((preset) => (
                  <option key={preset.name} value={preset.name}>
                    {preset.name}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              disabled={!connector || !action || busy}
              onClick={() => void savePreset()}
            >
              {t("Guardar como botón")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!selectedPreset || !!selected?.sharedName || busy}
              onClick={() => void removePreset()}
            >
              {t("Quitar botón")}
            </Button>
          </div>
        )}
        {shareNotice && <p role="status">{shareNotice}</p>}
        {selected &&
          selected.connectorId === connectorId &&
          connector?.permission === "manage" && (
            <details key={selected.name} className="rounded border p-2">
              <summary>{t("Compartir el botón guardado")}</summary>
              {selected.sharedName ? (
                <p>
                  {t("Retira esta configuración para todos los destinatarios.")}
                </p>
              ) : (
                <div className="grid gap-2">
                  <p>
                    {t(
                      "Escribe roles de ejecución o integrantes del equipo separados por comas. Compartir el mismo nombre reemplaza el alcance anterior. Al republicar el conector se retiran los botones compartidos.",
                    )}
                  </p>
                  {(
                    [
                      ["Roles", roles, setRoles],
                      ["Equipo (ID de cada usuario)", members, setMembers],
                      ["Aplicaciones (studio, plugins)", apps, setApps],
                    ] as const
                  ).map(([label, value, set]) => (
                    <label key={label}>
                      {label}
                      <input
                        className="block w-full rounded border bg-background p-2"
                        value={value}
                        onChange={(e) => set(e.target.value)}
                      />
                    </label>
                  ))}
                </div>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={
                  busy ||
                  (!selected.sharedName &&
                    (!apps.trim() || !(roles.trim() || members.trim())))
                }
                onClick={() => void shareButton(selected, tenant)}
              >
                {selected.sharedName
                  ? t("Retirar botón compartido")
                  : t("Compartir botón")}
              </Button>
            </details>
          )}
        <label>
          {t("Conector")}
          <select
            className="block h-9 w-full rounded border bg-background px-2"
            value={connectorId}
            onChange={(e) => {
              setConnectorId(e.target.value);
              setActionId("");
              setMappings([]);
              setOutputMappings([]);
              setMode("mock");
              setResult(undefined);
              setReview(undefined);
            }}
          >
            <option value="">{t("Selecciona un conector")}</option>
            {connectors.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        {connector && (
          <label>
            {t("Acción")}
            <select
              className="block h-9 w-full rounded border bg-background px-2"
              value={actionId}
              onChange={(e) => {
                setActionId(e.target.value);
                setMappings([]);
                setOutputMappings([]);
                setMode("mock");
                setResult(undefined);
                setReview(undefined);
              }}
            >
              <option value="">{t("Selecciona una acción")}</option>
              {connector.actions.map((item) => (
                <option key={item.flowId} value={item.flowId}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {action && (
          <>
            <label>
              {t("Modo")}
              <select
                className="block h-9 w-full rounded border bg-background px-2"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value as "mock" | "live");
                  setReview(undefined);
                }}
              >
                <option value="mock">{t("Simulación")}</option>
                {connector?.allowLive && (
                  <option value="live">{t("En vivo")}</option>
                )}
              </select>
            </label>
            <fieldset className="grid gap-2 rounded border p-2">
              <legend>{t("Entradas desde campos editables")}</legend>
              {action.inputs.map((input) => (
                <label key={input} className="grid gap-1">
                  {input}
                  <select
                    className="h-9 rounded border bg-background px-2"
                    value={mappings.find((m) => m.input === input)?.field ?? ""}
                    onChange={(e) => updateInput(input, e.target.value)}
                  >
                    <option value="">{t("Sin asignar")}</option>
                    {editable.map((field) => (
                      <option key={field} value={field}>
                        {field}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>
            <fieldset className="grid gap-2 rounded border p-2">
              <legend>{t("Salidas a campos del formulario")}</legend>
              {editable.map((field) => (
                <label key={field} className="grid gap-1">
                  {field}
                  <input
                    className="h-9 rounded border bg-background px-2"
                    placeholder={t("Ruta en el resultado, p. ej. data.name")}
                    value={
                      outputMappings.find((m) => m.field === field)?.path ?? ""
                    }
                    onChange={(e) => updateOutput(e.target.value, field)}
                  />
                </label>
              ))}
            </fieldset>
            <div className="flex gap-2">
              <Button type="button" disabled={busy} onClick={() => void run()}>
                {busy
                  ? t("Procesando…")
                  : mode === "live"
                    ? t("Ejecutar y revisar")
                    : t("Probar y revisar")}
              </Button>
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {result !== undefined && (
          <details>
            <summary>{t("Ver resultado recibido")}</summary>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap">
              {JSON.stringify(result, null, 2)}
            </pre>
          </details>
        )}
        {review && (
          <div className="grid gap-2 rounded border p-2">
            <strong>{t("Revisa los cambios propuestos")}</strong>
            {Object.entries(review).length ? (
              Object.entries(review).map(([field, value]) => (
                <p key={field}>
                  {field}: {JSON.stringify(value)}
                </p>
              ))
            ) : (
              <p>
                {t(
                  "No hay valores para aplicar. Configura las rutas de salida.",
                )}
              </p>
            )}
            <Button
              type="button"
              disabled={busy || !Object.keys(review).length}
              onClick={() => void apply()}
            >
              {t("Aplicar al formulario")}
            </Button>
          </div>
        )}
      </fieldset>
    </details>
  );
}

export function RecordActionButtons({
  object,
  record,
  fields,
}: {
  object: string;
  record: StudioRecord;
  fields: string[];
}) {
  const t = useMessages(recordActionMessages);
  const runtime = getStudioRuntime();
  const tenant = runtime.tenantId;
  const [presets, setPresets] = useState<ConnectorActionPreset[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [busyName, setBusyName] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (
      !tenant ||
      !runtime.connectorPresetTransport ||
      !runtime.connectorTransport
    )
      return;
    let active = true;
    const refresh = () => {
      void loadConnectorActionConfiguration(runtime, object, tenant)
        .then(({ presets: saved, connectors: catalog }) => {
          if (!active) return;
          setPresets(saved);
          setConnectors(catalog);
        })
        .catch(() => {
          if (active)
            setMessage("No se pudieron cargar los botones autorizados.");
        });
    };
    const onPresetsChanged = (event: Event) => {
      const detail = (
        event as CustomEvent<{ collection?: string; tenantId?: number }>
      ).detail;
      if (detail?.collection === object && detail.tenantId === tenant)
        refresh();
    };
    refresh();
    window.addEventListener(
      "studio-connector-presets-changed",
      onPresetsChanged,
    );
    return () => {
      active = false;
      window.removeEventListener(
        "studio-connector-presets-changed",
        onPresetsChanged,
      );
    };
  }, [
    tenant,
    object,
    runtime.connectorPresetTransport,
    runtime.connectorTransport,
  ]);
  if (
    !tenant ||
    !runtime.connectorPresetTransport ||
    !runtime.connectorTransport ||
    !presets.length
  )
    return null;
  const runPreset = async (preset: ConnectorActionPreset) => {
    if (busyName) return;
    const connector = connectors.find((item) => item.id === preset.connectorId);
    const action = connector?.actions.find(
      (item) => item.flowId === preset.actionId,
    );
    if (!connector || !action) {
      setMessage("El conector o la acción guardada ya no está autorizada.");
      return;
    }
    if (
      connector.revision !== preset.connectorRevision ||
      action.versionId !== preset.actionVersionId
    ) {
      setMessage(
        "La configuración del conector cambió. Revisa y guarda de nuevo este botón.",
      );
      return;
    }
    if (
      preset.mode === "live" &&
      (!connector.allowLive ||
        !window.confirm("¿Ejecutar esta acción real en el proveedor?"))
    )
      return;
    setBusyName(preset.name);
    setMessage("");
    try {
      if (!runtime.transport)
        throw new Error("No está disponible la conexión con los registros.");
      const current = await apiFetch<{ data?: { _version?: unknown } }>(
        `/api/records/${encodeURIComponent(object)}/${encodeURIComponent(String(record.id))}`,
        { method: "GET", cache: "no-store" },
        runtime.transport,
      );
      if (current.data?._version !== record._version)
        throw new Error(
          "El registro cambió. Actualiza la tabla antes de ejecutar el botón.",
        );
      const input = Object.fromEntries(
        action.inputs.map((key) => {
          const field = preset.inputMappings.find(
            (mapping) => mapping.input === key,
          )?.field;
          const allowedField =
            field &&
            fields.includes(field) &&
            !/(password|token|secret|api.?key|credential|authorization)/i.test(
              field,
            )
              ? field
              : undefined;
          return [
            key,
            allowedField ? connectorInputValue(record[allowedField]) : "",
          ];
        }),
      );
      const response = await apiFetch<unknown>(
        `/${encodeURIComponent(connector.id)}/actions/${encodeURIComponent(action.flowId)}?tenant=${encodeURIComponent(`tenant:${tenant}`)}`,
        {
          method: "POST",
          body: JSON.stringify({
            revision: connector.revision,
            mode:
              preset.mode === "live" && connector.allowLive ? "live" : "mock",
            input,
          }),
        },
        runtime.connectorTransport,
      );
      if (readPath(response, "status") !== "success")
        throw new Error(
          "La ejecución no se completó. Revisa el resultado antes de repetirla.",
        );
      setMessage(`Se ejecutó «${preset.name}».`);
    } catch (cause) {
      setMessage(
        cause instanceof Error
          ? cause.message
          : "No se pudo ejecutar el botón.",
      );
    } finally {
      setBusyName("");
    }
  };
  return (
    <div
      className="grid justify-items-start gap-1"
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex flex-wrap gap-1">
        {presets.map((preset) => (
          <Button
            key={preset.name}
            type="button"
            size="sm"
            variant="outline"
            disabled={!!busyName}
            onClick={() => void runPreset(preset)}
          >
            {busyName === preset.name ? t("Procesando…") : preset.name}
          </Button>
        ))}
      </div>
      {message && (
        <span role="status" className="text-xs">
          {message}
        </span>
      )}
    </div>
  );
}
