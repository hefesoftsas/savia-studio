import { workflowHref } from "../savia-flows/native-link";
import { useEffect, useState } from "react";
import type { ApiClient } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { workflowDefinitionSchema } from "@savia/studio-shared/workflows";
import type { FlowSummary, RequestFlow } from "./types";
import { ReconcilePanel } from "./reconcile-panel";

type TriggerType =
  | "manual"
  | "webhook"
  | "created"
  | "updated"
  | "created_or_updated"
  | "deleted"
  | "schedule";
type ConnectorAction = { flowId: string; versionId: string };
type Connector = {
  id: string;
  name: string;
  revision: string;
  actions: ConnectorAction[];
  allowLive: boolean;
  allowAutomation?: boolean;
  permission: "manage" | "read" | "execute";
};
type PinnedFlow = {
  item: RequestFlow;
  version: { id: string };
  inputKeys: string[];
};

const connectorPath = "/v1/savia-request/api/connectors";

export function IntegrationWorkflow({
  scheduledSource = false,
  flows,
  flow,
  tenant,
  working,
  apiClient,
}: {
  scheduledSource?: boolean;
  flows: FlowSummary[];
  flow: RequestFlow;
  tenant: string;
  working: boolean;
  apiClient: ApiClient;
}) {
  const [open, setOpen] = useState(scheduledSource);
  const [selected, setSelected] = useState<string[]>([flow.id]);
  const [name, setName] = useState(`Integración: ${flow.name}`);
  const [busy, setBusy] = useState(false);
  const [createdId, setCreatedId] = useState("");
  const [notice, setNotice] = useState("");
  const [triggerType, setTriggerType] = useState<TriggerType>(
    scheduledSource ? "schedule" : "manual",
  );
  const [collection, setCollection] = useState("");
  const [intervalMinutes, setIntervalMinutes] = useState("60");
  const [startAt, setStartAt] = useState(() => {
    const date = new Date(Date.now() + 60_000);
    date.setSeconds(0, 0);
    return date.toISOString().slice(0, 16);
  });
  const [mappings, setMappings] = useState<Record<string, string>>({});
  const [writeBack, setWriteBack] = useState(false);
  const [runRequests, setRunRequests] = useState(true);
  const [writeBackMappings, setWriteBackMappings] = useState<
    Record<string, string>
  >({});
  const [writeBackField, setWriteBackField] = useState("");
  const [writeBackRef, setWriteBackRef] = useState("");
  const [syncRecords, setSyncRecords] = useState(scheduledSource);
  const [syncMappings, setSyncMappings] = useState<Record<string, string>>({});
  const [matchField, setMatchField] = useState("");
  const [syncRowsPath, setSyncRowsPath] = useState("items");
  const [syncCursorInput, setSyncCursorInput] = useState("");
  const [syncCursorPath, setSyncCursorPath] = useState("nextCursor");
  const [syncMode, setSyncMode] = useState<"single" | "paginated">("single");
  const [conflictPolicy, setConflictPolicy] = useState<"skip" | "update">(
    "skip",
  );
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [inputFields, setInputFields] = useState<Record<string, string[]>>({
    [flow.id]: Object.keys(flow.input ?? {}),
  });
  const [collections, setCollections] = useState<
    Array<{
      name: string;
      label: string;
      fields: string[];
      uniqueFields: string[];
    }>
  >([]);
  const [connectorsLoaded, setConnectorsLoaded] = useState(false);
  const [liveEnabled, setLiveEnabled] = useState(false);
  const [connectorId, setConnectorId] = useState("");
  const [confirmLive, setConfirmLive] = useState(false);
  const organizationId = /^tenant:([1-9]\d*)$/.exec(tenant)?.[1];
  const isRecordEvent = [
    "webhook",
    "created",
    "updated",
    "created_or_updated",
    "deleted",
  ].includes(triggerType);
  const needsCollection =
    scheduledSource ||
    (triggerType !== "webhook" ? isRecordEvent : writeBack || syncRecords);

  useEffect(() => {
    let active = true;
    void Promise.all(
      selected.map(async (id) => {
        try {
          const item =
            id === flow.id
              ? flow
              : await apiClient.get<RequestFlow>(
                  `/v1/savia-request/api/flows/${encodeURIComponent(id)}?tenant=${encodeURIComponent(tenant)}`,
                );
          const version = [...item.versions].sort((a, b) =>
            b.created_at.localeCompare(a.created_at),
          )[0];
          if (!version) return [id, []] as const;
          const snapshot = await apiClient.get<{
            input?: Record<string, string>;
          }>(
            `/v1/savia-request/api/flows/${encodeURIComponent(id)}/versions/${encodeURIComponent(version.id)}?tenant=${encodeURIComponent(tenant)}`,
          );
          return [id, Object.keys(snapshot.input ?? {})] as const;
        } catch {
          return [id, []] as const;
        }
      }),
    ).then((entries) => {
      if (active) setInputFields(Object.fromEntries(entries));
    });
    return () => {
      active = false;
    };
  }, [selected, flow, flows, apiClient, tenant]);

  useEffect(() => {
    if ((!isRecordEvent && !scheduledSource) || !organizationId) return;
    let active = true;
    void apiClient
      .get<{
        data?: Array<{
          name?: string;
          label?: string;
          config?: {
            fields?: Record<
              string,
              {
                type?: string;
                hidden?: boolean;
                readOnly?: boolean;
                config?: {
                  sensitive?: boolean;
                  formula?: unknown;
                  unique?: boolean;
                  multiple?: boolean;
                };
              }
            >;
          };
        }>;
      }>(`/v1/studio/${organizationId}/api/objects`)
      .then((result) => {
        if (active && Array.isArray(result?.data))
          setCollections(
            result.data.flatMap((object) =>
              typeof object.name === "string"
                ? [
                    {
                      name: object.name,
                      label: object.label ?? object.name,
                      fields: Object.entries(object.config?.fields ?? {})
                        .filter(
                          ([key, f]) =>
                            !f.hidden &&
                            !f.readOnly &&
                            !f.config?.sensitive &&
                            !f.config?.formula &&
                            !/secret|password|token|credential|api.?key|authorization/i.test(
                              key,
                            ),
                        )
                        .map(([key]) => key),
                      uniqueFields: Object.entries(object.config?.fields ?? {})
                        .filter(
                          ([key, f]) =>
                            !f.hidden &&
                            !f.readOnly &&
                            f.config?.unique &&
                            !f.config?.multiple &&
                            ["Textbox", "Dropdown"].includes(String(f.type)) &&
                            !f.config?.sensitive &&
                            !f.config?.formula &&
                            !/secret|password|token|credential|api.?key|authorization/i.test(
                              key,
                            ),
                        )
                        .map(([key]) => key),
                    },
                  ]
                : [],
            ),
          );
      })
      .catch(() => {
        if (active && scheduledSource)
          setNotice(
            "No se pudieron cargar las tablas. Revisa los permisos de la organización.",
          );
      });
    return () => {
      active = false;
    };
  }, [isRecordEvent, scheduledSource, organizationId, apiClient]);

  const fields = collections.find((c) => c.name === collection)?.fields ?? [];
  const uniqueFields =
    collections.find((c) => c.name === collection)?.uniqueFields ?? [];
  function resetMappings() {
    setMappings({});
    setWriteBackMappings({});
    setWriteBackField("");
    setWriteBackRef("");
    setSyncMappings({});
    setMatchField("");
    setConfirmLive(false);
  }
  const loadConnectors = async () => {
    if (connectorsLoaded) return;
    try {
      const result = await apiClient.get<Connector[]>(
        `${connectorPath}?tenant=${encodeURIComponent(tenant)}`,
      );
      setConnectors(
        Array.isArray(result)
          ? result.filter(
              (item) =>
                item.allowLive &&
                item.allowAutomation &&
                item.permission !== "read",
            )
          : [],
      );
      setConnectorsLoaded(true);
    } catch {
      setNotice(
        "No se pudieron cargar los conectores aptos para ejecución en vivo.",
      );
    }
  };

  const create = async () => {
    if (!organizationId || !name.trim()) return;
    if (runRequests && !selected.length) {
      setNotice("Selecciona al menos un flujo de Savia Request.");
      return;
    }
    if (
      triggerType === "webhook" &&
      !runRequests &&
      !writeBack &&
      !syncRecords
    ) {
      setNotice("Activa la ejecución de flujos o el mapeo a registros.");
      return;
    }
    if ((scheduledSource || triggerType === "webhook") && syncRecords) {
      const refs = Object.entries(syncMappings).filter(([, ref]) => ref.trim());
      if (
        !uniqueFields.includes(matchField) ||
        !syncMappings[matchField]?.trim()
      ) {
        setNotice(
          "Selecciona un campo único y mapea su clave del evento entrante.",
        );
        return;
      }
      if (refs.length < 2) {
        setNotice("Mapea al menos un campo adicional a la clave externa.");
        return;
      }
      if (
        refs.some(
          ([field, ref]) =>
            !fields.includes(field) ||
            !(
              scheduledSource
                ? syncMode === "paginated"
                  ? /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/
                  : /^steps\.request_1\.result\.response(?:\.[A-Za-z0-9_-]+)+$/
                : /^trigger\.[A-Za-z0-9_.-]+$/
            ).test(ref.trim()),
        )
      ) {
        setNotice(
          scheduledSource
            ? syncMode === "paginated"
              ? "Usa rutas del registro, como id o customer.externalId."
              : "Usa rutas de la respuesta, como steps.request_1.result.response.id."
            : "Las rutas de sincronización deben usar campos trigger.campo del evento.",
        );
        return;
      }
      if (
        scheduledSource &&
        syncMode === "paginated" &&
        (!syncCursorInput ||
          !inputFields[flow.id]?.includes(syncCursorInput) ||
          !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(syncRowsPath) ||
          !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(syncCursorPath))
      ) {
        setNotice(
          "Configura la entrada de cursor y las rutas del arreglo y cursor siguiente.",
        );
        return;
      }
      if (
        scheduledSource &&
        syncMode === "paginated" &&
        selected.length !== 1
      ) {
        setNotice(
          "La sincronización paginada requiere un solo flujo de origen.",
        );
        return;
      }
    }
    if (needsCollection && !collection.trim()) {
      setNotice("Indica la colección que iniciará el workflow.");
      return;
    }
    if (
      triggerType === "schedule" &&
      (!Number.isInteger(Number(intervalMinutes)) ||
        Number(intervalMinutes) < 1 ||
        !startAt)
    ) {
      setNotice("Indica una frecuencia y fecha inicial válidas.");
      return;
    }
    if (liveEnabled && (!connectorId || !confirmLive)) {
      setNotice(
        "Selecciona un conector y confirma que el borrador podrá ejecutar solicitudes reales.",
      );
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const chosen = await Promise.all(
        (runRequests ? selected : []).map(async (id) =>
          id === flow.id
            ? flow
            : apiClient.get<RequestFlow>(
                `/v1/savia-request/api/flows/${encodeURIComponent(id)}?tenant=${encodeURIComponent(tenant)}`,
              ),
        ),
      );
      if (chosen.length > 50)
        throw new Error("El workflow admite hasta 50 pasos.");
      const pinned: PinnedFlow[] = await Promise.all(
        chosen.map(async (item) => {
          const version = [...item.versions].sort((a, b) =>
            b.created_at.localeCompare(a.created_at),
          )[0];
          if (!version)
            throw new Error(
              `El flujo “${item.name}” no tiene una versión publicada.`,
            );
          const snapshot = await apiClient.get<{
            input?: Record<string, string>;
          }>(
            `/v1/savia-request/api/flows/${encodeURIComponent(item.id)}/versions/${encodeURIComponent(version.id)}?tenant=${encodeURIComponent(tenant)}`,
          );
          if (
            !snapshot.input ||
            typeof snapshot.input !== "object" ||
            Array.isArray(snapshot.input)
          )
            throw new Error(
              `La versión publicada de “${item.name}” no contiene entradas válidas.`,
            );
          return { item, version, inputKeys: Object.keys(snapshot.input) };
        }),
      );
      let connector: Connector | undefined;
      if (liveEnabled) {
        connector = connectors.find(
          (candidate) => candidate.id === connectorId,
        );
        if (
          !connector ||
          !connector.allowLive ||
          !connector.allowAutomation ||
          connector.permission === "read"
        )
          throw new Error(
            "El conector seleccionado ya no permite automatizaciones en vivo.",
          );
        for (const { item, version } of pinned) {
          if (
            !connector.actions.some(
              (action) =>
                action.flowId === item.id && action.versionId === version.id,
            )
          )
            throw new Error(
              `El conector “${connector.name}” no contiene la versión publicada de “${item.name}”.`,
            );
        }
      }
      const nodes: Record<string, unknown>[] =
        scheduledSource && syncRecords && syncMode === "paginated"
          ? (() => {
              const { item, version, inputKeys } = pinned[0];
              const input: Record<string, { ref: string }> = {};
              inputKeys.forEach((key) => {
                const mappingKey = `request_1.${key}`;
                input[key] = {
                  ref: mappings[mappingKey] ?? "trigger.scheduledAt",
                };
              });
              return [
                {
                  id: "sync_external",
                  type: "savia_request_sync",
                  label: `Sincronizar ${item.name}`,
                  flowId: item.id,
                  versionId: version.id,
                  input,
                  collection: collection.trim(),
                  cursorInput: syncCursorInput,
                  rowsPath: syncRowsPath.trim(),
                  cursorPath: syncCursorPath.trim(),
                  values: Object.fromEntries(
                    Object.entries(syncMappings)
                      .filter(([, path]) => path.trim())
                      .map(([field, path]) => [field, path.trim()]),
                  ),
                  matchField,
                  conflictPolicy,
                  ...(connector
                    ? {
                        liveConnector: {
                          id: connector.id,
                          revision: connector.revision,
                        },
                      }
                    : {}),
                },
              ];
            })()
          : pinned.map(({ item, version, inputKeys }, index) => {
              const nodeId = `request_${index + 1}`;
              const input: Record<string, { ref: string }> = {};
              inputKeys.forEach((key, inputIndex) => {
                const mappingKey = `${nodeId}.${key}`;
                const defaultRef =
                  triggerType === "manual"
                    ? `trigger.input_${index + 1}_${inputIndex + 1}`
                    : triggerType === "schedule"
                      ? "trigger.scheduledAt"
                      : `trigger.${key}`;
                input[key] = { ref: mappings[mappingKey] ?? defaultRef };
              });
              return {
                id: nodeId,
                type: "savia_request",
                label: item.name,
                flowId: item.id,
                versionId: version.id,
                input,
                ...(connector
                  ? {
                      liveConnector: {
                        id: connector.id,
                        revision: connector.revision,
                      },
                    }
                  : {}),
                ...(index + 1 < pinned.length
                  ? { next: `request_${index + 2}` }
                  : syncRecords
                    ? { next: "sync_external" }
                    : writeBack &&
                        [
                          "created",
                          "updated",
                          "created_or_updated",
                          "webhook",
                        ].includes(triggerType)
                      ? { next: "update_source" }
                      : {}),
              };
            });
      if (
        ((scheduledSource && syncMode === "single") ||
          triggerType === "webhook") &&
        syncRecords
      ) {
        const values = Object.fromEntries(
          Object.entries(syncMappings)
            .filter(([, ref]) => ref.trim())
            .map(([field, ref]) => [field, { ref: ref.trim() }]),
        );
        nodes.push({
          id: "sync_external",
          type: "create",
          label: "Sincronizar registro externo",
          collection: collection.trim(),
          values,
          matchField,
          conflictPolicy,
          ...(writeBack ? { next: "update_source" } : {}),
        });
      }
      if (
        writeBack &&
        ["created", "updated", "created_or_updated", "webhook"].includes(
          triggerType,
        )
      ) {
        const values: Record<string, { ref: string }> = {};
        Object.entries(writeBackMappings).forEach(([field, ref]) => {
          if (ref.trim()) values[field] = { ref: ref.trim() };
        });
        if (Boolean(writeBackField.trim()) !== Boolean(writeBackRef.trim()))
          throw new Error(
            "Completa tanto el campo destino como la ruta de respuesta.",
          );
        if (writeBackField.trim() && writeBackRef.trim())
          values[writeBackField.trim()] = { ref: writeBackRef.trim() };
        if (
          triggerType === "webhook" &&
          !runRequests &&
          Object.values(values).some(
            (value) => !value.ref.startsWith("trigger."),
          )
        )
          throw new Error(
            "Sin flujos de Savia Request, las rutas de respuesta deben usar campos del evento: trigger.campo.",
          );
        if (!Object.keys(values).length)
          throw new Error(
            "Selecciona al menos un campo de respuesta para actualizar.",
          );
        nodes.push({
          id: "update_source",
          type: "update",
          label: "Actualizar registro de origen",
          collection: collection.trim(),
          recordId: { ref: "trigger.id" },
          values,
          expectedVersion: { ref: "trigger._version" },
        });
      }
      const inputGuide: Record<string, string> = {};
      pinned.forEach(({ item, inputKeys }, index) =>
        inputKeys.forEach((key, inputIndex) => {
          const ref =
            mappings[`request_${index + 1}.${key}`] ??
            `trigger.input_${index + 1}_${inputIndex + 1}`;
          if (ref.startsWith("trigger."))
            inputGuide[ref.slice(8)] = `${item.name}: ${key}`;
        }),
      );
      const outputFields = writeBack
        ? new Set([
            ...Object.keys(writeBackMappings),
            ...(writeBackField.trim() && writeBackRef.trim()
              ? [writeBackField.trim()]
              : []),
          ])
        : new Set<string>();
      const eligibleChangedFields = fields.filter(
        (field) => !outputFields.has(field),
      );
      if (
        writeBack &&
        ["updated", "created_or_updated"].includes(triggerType) &&
        eligibleChangedFields.length === 0
      )
        throw new Error(
          "Deja al menos un campo de origen fuera de los campos de respuesta para evitar ciclos de actualización.",
        );
      const trigger =
        triggerType === "schedule"
          ? {
              type: "schedule",
              intervalMinutes: Number(intervalMinutes),
              startAt: new Date(`${startAt}:00Z`).toISOString(),
            }
          : triggerType === "manual"
            ? { type: "manual" }
            : triggerType === "webhook"
              ? { type: "webhook" }
              : {
                  type: triggerType,
                  collection: collection.trim(),
                  ...(writeBack &&
                  ["updated", "created_or_updated"].includes(triggerType)
                    ? { changedFields: eligibleChangedFields }
                    : {}),
                };
      const definition = workflowDefinitionSchema.parse({ trigger, nodes });
      const created = await apiClient.post<{ data: { id: string } }>(
        `/v1/studio/${organizationId}/api/workflows`,
        { name: name.trim(), definition },
      );
      setCreatedId(created.data.id);
      setNotice(
        triggerType === "manual"
          ? `Borrador creado. Al iniciar el workflow, envía estos valores: ${JSON.stringify(inputGuide)}. ID: ${created.data.id}`
          : triggerType === "webhook"
            ? `Borrador creado. En Studio, publica y activa el workflow; después crea la URL y el secreto en “Recibir eventos externos”. Envía id y _version para habilitar la actualización segura. ID: ${created.data.id}`
            : `Borrador creado. Revisa y publica el workflow en Studio. ID: ${created.data.id}`,
      );
      setOpen(false);
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "No se pudo crear el borrador.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Workflow de integración">
      {scheduledSource && (
        <p className="text-sm">
          Sincroniza un registro por ejecución programada. Mapea la clave única
          y los campos desde la respuesta. El borrador empieza en simulación.
          Revisa el horario y las entradas antes de activarlo en Savia Flows.
        </p>
      )}
      {(!scheduledSource || !open) && (
        <Button
          type="button"
          variant="outline"
          disabled={working || busy}
          onClick={() => setOpen(true)}
        >
          Crear workflow en Savia Studio
        </Button>
      )}
      {notice ? <p role="status">{notice}</p> : null}
      {createdId && (
        <a className="underline" href={workflowHref(tenant, createdId)}>
          Abrir el borrador en Savia Flows
        </a>
      )}
      <ReconcilePanel tenant={tenant} apiClient={apiClient} />
      {open ? (
        <div
          className="mt-3 grid gap-3 rounded-md border p-4 text-sm"
          role="dialog"
          aria-labelledby="integration-workflow-title"
        >
          <h2 id="integration-workflow-title">Crear borrador de workflow</h2>
          <label>
            Nombre
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label>
            Inicio
            <select
              disabled={scheduledSource}
              value={triggerType}
              onChange={(event) => {
                resetMappings();
                setTriggerType(event.target.value as TriggerType);
                if (event.target.value !== "webhook") setRunRequests(true);
              }}
              className="ml-2 rounded border p-2"
            >
              <option value="manual">Manual</option>
              <option value="webhook">Webhook entrante</option>
              <option value="created">Al crear un registro</option>
              <option value="updated">Al actualizar un registro</option>
              <option value="created_or_updated">
                Al crear o actualizar un registro
              </option>
              <option value="deleted">Al eliminar un registro</option>
              <option value="schedule">Según horario</option>
            </select>
          </label>
          {needsCollection ? (
            <label>
              Colección
              <Input
                value={collection}
                onChange={(event) => {
                  resetMappings();
                  setCollection(event.target.value);
                }}
                placeholder="requests"
                list="workflow-collections"
              />
              <datalist id="workflow-collections">
                {collections.map((item) => (
                  <option key={item.name} value={item.name}>
                    {item.label}
                  </option>
                ))}
              </datalist>
            </label>
          ) : null}
          {triggerType === "schedule" ? (
            <div className="grid gap-2">
              <p>La hora se interpreta en UTC.</p>
              <label>
                Frecuencia en minutos
                <Input
                  type="number"
                  min="1"
                  value={intervalMinutes}
                  onChange={(event) => setIntervalMinutes(event.target.value)}
                />
              </label>
              <label>
                Primera ejecución
                <Input
                  type="datetime-local"
                  value={startAt}
                  onChange={(event) => setStartAt(event.target.value)}
                />
              </label>
            </div>
          ) : null}
          {scheduledSource || triggerType === "webhook" ? (
            <>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={scheduledSource}
                  checked={runRequests}
                  onChange={(event) => {
                    setRunRequests(event.target.checked);
                    if (!event.target.checked) {
                      setLiveEnabled(false);
                      setConfirmLive(false);
                    }
                  }}
                />
                Ejecutar flujos de Savia Request
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={scheduledSource}
                  checked={syncRecords}
                  onChange={(event) => {
                    setSyncRecords(event.target.checked);
                    if (!event.target.checked) {
                      setSyncMappings({});
                      setMatchField("");
                    }
                  }}
                />
                Crear o sincronizar registros por clave externa única
              </label>
              {syncRecords ? (
                <fieldset className="grid gap-2 rounded border p-2">
                  <legend>
                    {scheduledSource
                      ? "Sincronización de la respuesta"
                      : "Sincronización del evento"}
                  </legend>
                  <p>
                    {scheduledSource
                      ? "Cada ejecución pagina la respuesta, conserva el cursor de avance y reanuda desde la última fila confirmada."
                      : "El workflow crea un registro nuevo o aplica la política elegida cuando ya existe la clave. Las actualizaciones usan la versión actual del registro como control de concurrencia."}
                  </p>
                  {scheduledSource ? (
                    <label>
                      Modo de sincronización
                      <select
                        aria-label="Modo de sincronización"
                        className="ml-2 rounded border p-2"
                        value={syncMode}
                        onChange={(event) =>
                          setSyncMode(
                            event.target.value === "paginated"
                              ? "paginated"
                              : "single",
                          )
                        }
                      >
                        <option value="single">
                          Una respuesta, un registro
                        </option>
                        <option value="paginated">
                          Páginas de registros con cursor
                        </option>
                      </select>
                    </label>
                  ) : null}
                  {scheduledSource && syncMode === "paginated" ? (
                    <>
                      <label>
                        Entrada de cursor
                        <select
                          aria-label="Entrada de cursor"
                          className="ml-2 rounded border p-2"
                          value={syncCursorInput}
                          onChange={(event) =>
                            setSyncCursorInput(event.target.value)
                          }
                        >
                          <option value="">
                            Selecciona una entrada del flujo
                          </option>
                          {(inputFields[flow.id] ?? []).map((key) => (
                            <option key={key} value={key}>
                              {key}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Ruta del arreglo de registros
                        <Input
                          aria-label="Ruta del arreglo de registros"
                          value={syncRowsPath}
                          onChange={(event) =>
                            setSyncRowsPath(event.target.value)
                          }
                          placeholder="items"
                        />
                      </label>
                      <label>
                        Ruta del cursor siguiente
                        <Input
                          aria-label="Ruta del cursor siguiente"
                          value={syncCursorPath}
                          onChange={(event) =>
                            setSyncCursorPath(event.target.value)
                          }
                          placeholder="nextCursor"
                        />
                      </label>
                    </>
                  ) : null}
                  <label>
                    Campo único de Savia
                    <select
                      aria-label="Campo único externo"
                      className="ml-2 rounded border p-2"
                      value={matchField}
                      onChange={(event) => setMatchField(event.target.value)}
                    >
                      <option value="">Selecciona un campo único</option>
                      {uniqueFields.map((field) => (
                        <option key={field} value={field}>
                          {field}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Política si la clave ya existe
                    <select
                      aria-label="Política de conflicto"
                      className="ml-2 rounded border p-2"
                      value={conflictPolicy}
                      onChange={(event) =>
                        setConflictPolicy(
                          event.target.value as "skip" | "update",
                        )
                      }
                    >
                      <option value="skip">
                        Conservar el registro existente
                      </option>
                      <option value="update">
                        Actualizar con control de versión
                      </option>
                    </select>
                  </label>
                  {fields.map((field) => (
                    <label key={field}>
                      {field}
                      <Input
                        aria-label={
                          scheduledSource
                            ? `Ruta de respuesta para ${field}`
                            : `Ruta del evento para ${field}`
                        }
                        value={syncMappings[field] ?? ""}
                        onChange={(event) =>
                          setSyncMappings((current) => ({
                            ...current,
                            [field]: event.target.value,
                          }))
                        }
                        placeholder={
                          scheduledSource
                            ? syncMode === "paginated"
                              ? "id o customer.externalId"
                              : "steps.request_1.result.response.id"
                            : "trigger.campo"
                        }
                      />
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </>
          ) : null}
          {runRequests ? (
            <fieldset className="grid max-h-64 gap-2 overflow-auto">
              <legend>Flujos publicados</legend>
              {flows.map((item) => (
                <label className="flex items-center gap-2" key={item.id}>
                  <input
                    type="checkbox"
                    disabled={
                      busy ||
                      scheduledSource ||
                      (selected.length >= 50 && !selected.includes(item.id))
                    }
                    checked={selected.includes(item.id)}
                    onChange={(event) => {
                      resetMappings();
                      setSelected((current) =>
                        event.target.checked
                          ? current.length < 50
                            ? [...current, item.id]
                            : current
                          : current.filter((id) => id !== item.id),
                      );
                    }}
                  />
                  {item.name}
                </label>
              ))}
            </fieldset>
          ) : null}
          {runRequests
            ? selected.map((id, index) => {
                const item =
                  id === flow.id
                    ? flow
                    : flows.find((candidate) => candidate.id === id);
                return item ? (
                  <fieldset className="grid gap-2 rounded border p-2" key={id}>
                    <legend>
                      Entradas · {index + 1}. {item.name}
                    </legend>
                    <datalist id={`sources-${index}`}>
                      {isRecordEvent &&
                        ["id", ...fields].map((field) => (
                          <option key={field} value={"trigger." + field} />
                        ))}
                      {selected.slice(0, index).map((source, i) => (
                        <option
                          key={source}
                          value={`steps.request_${i + 1}.result.`}
                        >
                          {flows.find((f) => f.id === source)?.name ?? source}
                        </option>
                      ))}
                    </datalist>
                    {(inputFields[id] ?? []).map((key, inputIndex) => {
                      const nodeId = `request_${index + 1}`;
                      const mappingKey = `${nodeId}.${key}`;
                      const defaultRef =
                        triggerType === "manual"
                          ? `trigger.input_${index + 1}_${inputIndex + 1}`
                          : triggerType === "schedule"
                            ? "trigger.scheduledAt"
                            : `trigger.${key}`;
                      return (
                        <label key={key}>
                          {key}
                          <Input
                            list={`sources-${index}`}
                            aria-label={`Origen de ${item.name}: ${key}`}
                            placeholder="trigger.campo o steps.request_1.result.campo"
                            value={mappings[mappingKey] ?? defaultRef}
                            onChange={(event) =>
                              setMappings((current) => ({
                                ...current,
                                [mappingKey]: event.target.value,
                              }))
                            }
                          />
                        </label>
                      );
                    })}
                  </fieldset>
                ) : null;
              })
            : null}
          {["created", "updated", "created_or_updated", "webhook"].includes(
            triggerType,
          ) ? (
            <fieldset className="grid gap-2 rounded border p-2">
              <legend>Respuesta al registro de origen (opcional)</legend>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={writeBack}
                  onChange={(event) => setWriteBack(event.target.checked)}
                />
                {triggerType === "webhook"
                  ? "Actualizar un registro existente con el evento entrante"
                  : "Guardar campos de respuesta en el registro"}
              </label>
              {writeBack ? (
                <>
                  <p>
                    {triggerType === "webhook"
                      ? "El evento debe incluir id y _version del registro. El nodo actualiza ese registro con control de concurrencia después de las solicitudes."
                      : "El nodo actualiza el mismo registro después de las solicitudes. El workflow publicado puede guardar valores en Studio incluso en simulación. Usa registros de prueba."}
                  </p>
                  <label>
                    Campo destino
                    <Input
                      list="workflow-destinations"
                      aria-label="Campo de registro destino"
                      value={writeBackField}
                      onChange={(event) =>
                        setWriteBackField(event.target.value)
                      }
                      placeholder="response_code"
                    />
                  </label>
                  <label>
                    Ruta de respuesta
                    <Input
                      aria-label="Ruta de respuesta"
                      value={writeBackRef}
                      onChange={(event) => setWriteBackRef(event.target.value)}
                      placeholder={
                        triggerType === "webhook" && !runRequests
                          ? "trigger.new_status"
                          : "steps.request_1.result.code"
                      }
                    />
                  </label>
                  <datalist id="workflow-destinations">
                    {fields.map((key) => (
                      <option key={key} value={key} />
                    ))}
                  </datalist>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!writeBackField.trim() || !writeBackRef.trim()}
                    onClick={() => {
                      setWriteBackMappings({
                        ...writeBackMappings,
                        [writeBackField.trim()]: writeBackRef.trim(),
                      });
                      setWriteBackField("");
                      setWriteBackRef("");
                    }}
                  >
                    Añadir otro campo
                  </Button>
                  {Object.entries(writeBackMappings).map(([field, ref]) => (
                    <div className="flex items-center gap-2" key={field}>
                      <code className="break-all">
                        {ref} → {field}
                      </code>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          const next = { ...writeBackMappings };
                          delete next[field];
                          setWriteBackMappings(next);
                        }}
                      >
                        Quitar {field}
                      </Button>
                    </div>
                  ))}
                </>
              ) : null}
            </fieldset>
          ) : null}
          {writeBack &&
          ["updated", "created_or_updated"].includes(triggerType) ? (
            <fieldset className="grid gap-2 rounded border p-2">
              <legend>Campos que inician el workflow</legend>
              <p>
                Los campos escritos por el workflow quedan fuera de la
                vigilancia para evitar ciclos. Se vigilan los demás campos
                disponibles:
              </p>
              <p>
                {fields
                  .filter(
                    (field) =>
                      !Object.keys(writeBackMappings).includes(field) &&
                      !(
                        writeBackField.trim() &&
                        writeBackRef.trim() &&
                        field === writeBackField.trim()
                      ),
                  )
                  .join(", ") || "Ninguno"}
              </p>
            </fieldset>
          ) : null}
          {runRequests ? (
            <fieldset className="grid gap-2 rounded border p-2">
              <legend>Ejecución en vivo (opcional)</legend>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={liveEnabled}
                  onChange={(event) => {
                    setLiveEnabled(event.target.checked);
                    if (event.target.checked) void loadConnectors();
                    else setConfirmLive(false);
                  }}
                />
                Usar un conector para ejecución real
              </label>
              {liveEnabled ? (
                <>
                  <label>
                    Conector
                    <select
                      aria-label="Conector en vivo"
                      value={connectorId}
                      onChange={(event) => {
                        setConfirmLive(false);
                        setConnectorId(event.target.value);
                      }}
                      className="ml-2 rounded border p-2"
                    >
                      <option value="">Selecciona un conector</option>
                      {connectors.map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {connectorsLoaded && !connectors.length && (
                    <p role="status">
                      No hay conectores con permiso para ejecución real en
                      segundo plano. Revisa Conectores y API.
                    </p>
                  )}
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={confirmLive}
                      onChange={(event) => setConfirmLive(event.target.checked)}
                    />
                    Confirmo que el workflow puede enviar solicitudes reales al
                    publicarse
                  </label>
                </>
              ) : (
                <p>Los nodos usarán el modo simulado (mock).</p>
              )}
            </fieldset>
          ) : null}
          {runRequests ? (
            <p>Se usará la versión publicada más reciente de cada flujo.</p>
          ) : null}
          <Button
            type="button"
            disabled={
              !organizationId ||
              !name.trim() ||
              (runRequests && !selected.length) ||
              (triggerType === "webhook" &&
                !runRequests &&
                !writeBack &&
                !syncRecords) ||
              busy ||
              working
            }
            onClick={() => void create()}
          >
            {busy ? "Creando…" : "Crear borrador"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            Cancelar
          </Button>
        </div>
      ) : null}
    </section>
  );
}
