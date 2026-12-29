import { useMessages } from "@/i18n/core";
import { studioWorkspaceMessages } from "@/i18n/locales/studio-workspace";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "./api";
import { getStudioRuntime } from "./runtime";
import type { StudioRecord } from "@savia/studio-shared/metadata";
import {
  loadConnectorActionConfiguration,
  type Connector,
  type ConnectorActionPreset,
} from "./connector-action-presets";
import { readPath, connectorInputValue } from "./record-action-values";

export function RecordActionButtons({
  object,
  record,
  fields,
}: {
  object: string;
  record: StudioRecord;
  fields: string[];
}) {
  const t = useMessages(studioWorkspaceMessages);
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
