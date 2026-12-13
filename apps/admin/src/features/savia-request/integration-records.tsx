import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ApiClient } from "@/api/api-client";
import {
  reservedRecordFields,
  type StudioObject,
  type StudioRecord,
} from "@savia/studio-shared/metadata";
import type { RequestFlow, RequestRun } from "./types";
import { createSaviaRequestApi } from "./savia-request-api";
import { collectionCapabilities } from "@/features/studio-engine/collection-capabilities";
import type { RelationDefinition } from "@savia/studio-shared/relations";
import { IntegrationSchema } from "./integration-schema";
import { JsonDiff } from "./json-diff";
import { RequestHelp } from "./request-help";

type Props = {
  flow: RequestFlow;
  run: RequestRun | null;
  tenant: string;
  working: boolean;
  apiClient: ApiClient;
};

import {
  convert,
  flattenResult,
  isSensitiveName,
  transforms,
  type Transform,
  type ValuePath,
} from "./record-mapper";
type PendingUpdate = { id: string; version: number; record: StudioRecord };
type WriteMode = "create" | "update" | "create_many";

export function IntegrationRecords({
  flow,
  run,
  tenant,
  working,
  apiClient,
}: Props) {
  const tenantId = parseTenantId(tenant);
  const [objects, setObjects] = useState<StudioObject[]>([]);
  const [selectedName, setSelectedName] = useState("");
  const [relations, setRelations] = useState<RelationDefinition[]>([]);
  const [selectedRelations, setSelectedRelations] = useState<string[]>([]);
  const [relationMapping, setRelationMapping] = useState<
    Record<string, Record<string, string>>
  >({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mode, setMode] = useState<WriteMode>("create");
  const [recordId, setRecordId] = useState("");
  const [pendingUpdate, setPendingUpdate] = useState<PendingUpdate | null>(
    null,
  );
  const [explicit, setExplicit] = useState(false);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mappingBusy, setMappingBusy] = useState(false);
  const savingRef = useRef(false);
  const idempotencyRef = useRef<string | null>(null);
  const targetLoadRef = useRef(0);
  const interactionRef = useRef(0);
  const currentContextRef = useRef({
    studioPath: null as string | null,
    selectedName: "",
    recordId: "",
    mode: "create" as WriteMode,
    flowId: "",
    runId: "",
  });
  const privateApi = useMemo(
    () => createSaviaRequestApi(apiClient, { tenant }),
    [apiClient, tenant],
  );
  const canUseRun = Boolean(run && run.flowId === flow.id && run.result);
  const values = useMemo(
    () => (canUseRun ? flattenResult(run?.result) : []),
    [canUseRun, run?.result],
  );
  const selectedObject = objects.find((item) => item.name === selectedName);
  const selectedCapabilities = selectedObject
    ? collectionCapabilities(selectedObject)
    : null;
  const canWrite = selectedCapabilities
    ? mode !== "update"
      ? selectedCapabilities.create
      : selectedCapabilities.update
    : false;
  const fields = useMemo(
    () =>
      selectedObject
        ? Object.entries(selectedObject.config.fields ?? {}).filter(
            ([name, field]) => isMappableField(name, field),
          )
        : [],
    [selectedObject],
  );
  const [operations, setOperations] = useState<Record<string, Transform>>({});
  const [filter, setFilter] = useState("");
  const arrays = useMemo(() => extractObjectArrays(run?.result), [run?.result]);
  const [arrayPath, setArrayPath] = useState("");
  const selectedArray = arrays.find((item) => item.pointer === arrayPath);
  const arrayValuePrefix = `list:${arrayPath === "/" ? "" : arrayPath}/`;
  const availableRelations = relations.filter(
    (relation) =>
      relation.storage === "native" &&
      (relation.sourceObject === selectedName ||
        relation.targetObject === selectedName),
  );
  const selectedRelationSpecs = availableRelations
    .filter((relation) => selectedRelations.includes(relation.id))
    .map((relation) => {
      const targetName =
        relation.sourceObject === selectedName
          ? relation.targetObject
          : relation.sourceObject;
      const target = objects.find((object) => object.name === targetName);
      const targetFields = Object.entries(target?.config.fields ?? {}).filter(
        ([name, field]) => isMappableField(name, field),
      );
      return { relation, targetName, target, targetFields };
    });
  const preview: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [field, definition] of fields) {
    if (!mapping[field]) continue;
    const source = values.find((v) => v.pointer === mapping[field]);
    if (!source) continue;
    try {
      preview[field] =
        mode === "create_many" && Array.isArray(source.value)
          ? source.value.length
            ? convert(source.value[0], operations[field] ?? "raw")
            : null
          : convert(source.value, operations[field] ?? "raw");
    } catch (error) {
      problems.push(
        (definition.label || field) + " · " + (error as Error).message,
      );
    }
  }
  const manyPreview = useMemo(() => {
    const rows: Record<string, unknown>[] = [];
    const issues: string[] = [];
    if (mode !== "create_many" || !selectedArray) return { rows, issues };
    const sourceFor = (pointer: string | undefined, label: string) => {
      const source = values.find((value) => value.pointer === pointer);
      if (
        !source ||
        !source.pointer.startsWith(arrayValuePrefix) ||
        !Array.isArray(source.value) ||
        source.value.length !== selectedArray.rows.length
      ) {
        issues.push(`${label}: selecciona una ruta de la lista elegida.`);
        return null;
      }
      return { value: source.value };
    };
    if (selectedArray.rows.length > 100)
      issues.push("La creación múltiple admite hasta 100 elementos.");
    for (const [field, definition] of fields) {
      if (!mapping[field]) continue;
      const source = sourceFor(mapping[field], definition.label || field);
      if (!source) continue;
      for (let index = 0; index < selectedArray.rows.length; index++) {
        try {
          convert(source.value[index], operations[field] ?? "raw");
        } catch (error) {
          issues.push(
            `${definition.label || field} · fila ${index + 1}: ${(error as Error).message}`,
          );
        }
      }
    }
    for (const spec of selectedRelationSpecs) {
      const relationMap = relationMapping[spec.relation.id] ?? {};
      if (!spec.targetFields.some(([field]) => relationMap[field])) {
        issues.push(`Mapea al menos un campo para ${spec.targetName}.`);
        continue;
      }
      for (const [field, definition] of spec.targetFields) {
        const pointer = relationMap[field];
        if (!pointer) continue;
        const source = sourceFor(
          pointer,
          `${definition.label || field} · ${spec.targetName}`,
        );
        if (!source) continue;
        for (let index = 0; index < selectedArray.rows.length; index++)
          if (!isBundleScalar(source.value[index]))
            issues.push(
              `${definition.label || field} · ${spec.targetName} · fila ${index + 1}: el valor no es escalar.`,
            );
      }
    }
    if (!fields.some(([field]) => mapping[field]))
      issues.push("Mapea al menos un campo del registro principal.");
    for (
      let index = 0;
      index < Math.min(100, selectedArray.rows.length);
      index++
    ) {
      const row: Record<string, unknown> = {};
      for (const [field] of fields) {
        const source = values.find((value) => value.pointer === mapping[field]);
        if (!source || !Array.isArray(source.value)) continue;
        try {
          row[field] = convert(source.value[index], operations[field] ?? "raw");
        } catch {
          // Issues above prevent submission until every row converts cleanly.
        }
      }
      rows.push(row);
    }
    if (rows.some((row) => !Object.keys(row).length))
      issues.push("Cada fila debe incluir al menos un campo válido.");
    return { rows, issues: [...new Set(issues)] };
  }, [
    mode,
    selectedArray,
    arrayValuePrefix,
    fields,
    mapping,
    values,
    operations,
    selectedRelationSpecs,
    relationMapping,
  ]);
  const previewRows = manyPreview.rows;
  const manyProblems = manyPreview.issues;
  const manyBundles = previewRows.map((record, index) => ({
    record,
    relations: selectedRelationSpecs.map((spec) => {
      const data: Record<string, unknown> = {};
      for (const [field] of spec.targetFields) {
        const pointer = relationMapping[spec.relation.id]?.[field];
        const source = values.find((value) => value.pointer === pointer);
        if (
          source &&
          Array.isArray(source.value) &&
          index < source.value.length
        )
          data[field] = source.value[index];
      }
      return {
        relation: spec.targetName,
        rows: Object.keys(data).length ? [data] : [],
      };
    }),
  }));
  const previewRecord =
    mode === "update" && pendingUpdate
      ? { id: pendingUpdate.id, ...preview, _version: pendingUpdate.version }
      : preview;
  function assignRelated(relationId: string, field: string, pointer: string) {
    if (
      working ||
      (pointer &&
        (!pointer.startsWith(arrayValuePrefix) ||
          !values.some((v) => v.pointer === pointer)))
    )
      return;
    interactionRef.current++;
    setRelationMapping((current) => ({
      ...current,
      [relationId]: { ...current[relationId], [field]: pointer },
    }));
  }
  function assign(field: string, pointer: string) {
    if (pointer && !values.some((v) => v.pointer === pointer)) return;
    interactionRef.current++;
    setExplicit(true);
    setMapping((current) => ({ ...current, [field]: pointer }));
    setOperations((current) => ({ ...current, [field]: "raw" }));
  }
  const studioPath = tenantId === null ? null : `/v1/studio/${tenantId}/api`;
  currentContextRef.current = {
    studioPath,
    selectedName,
    recordId,
    mode,
    flowId: flow.id,
    runId: run?.id ?? "",
  };

  useEffect(() => {
    targetLoadRef.current++;
    setPendingUpdate(null);
  }, [studioPath, apiClient]);

  useEffect(() => {
    if (!studioPath) {
      setObjects([]);
      setLoadError(
        "Selecciona un tenant válido para consultar las colecciones.",
      );
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError("");
    apiClient
      .get<{ data: StudioObject[] }>(`${studioPath}/objects`)
      .then((response) => {
        if (!active) return;
        const available = Array.isArray(response?.data)
          ? response.data.filter((object) => !object.config.studio?.requestPage)
          : [];
        setObjects(available);
        setSelectedName((current) =>
          available.some((item) => item.name === current) ? current : "",
        );
      })
      .catch((cause) => {
        if (active)
          setLoadError(
            readableError(
              cause,
              "No se pudieron cargar las colecciones de Savia.",
            ),
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiClient, studioPath]);

  useEffect(() => {
    if (!studioPath || !selectedName) {
      setRelations([]);
      setSelectedRelations([]);
      setRelationMapping({});
      return;
    }
    let active = true;
    void apiClient
      .get<{ data: RelationDefinition[] }>(`${studioPath}/collection-relations`)
      .then((response) => {
        if (active)
          setRelations(Array.isArray(response?.data) ? response.data : []);
      })
      .catch(() => {
        if (active) setRelations([]);
      });
    return () => {
      active = false;
    };
  }, [apiClient, studioPath, selectedName]);

  useEffect(() => {
    if (!arrayPath && arrays.length === 1) setArrayPath(arrays[0].pointer);
    else if (arrayPath && !arrays.some((item) => item.pointer === arrayPath))
      setArrayPath("");
  }, [arrays, arrayPath]);

  useEffect(() => {
    setMapping((current) => {
      const next: Record<string, string> = {};
      for (const [field] of fields) {
        const existing = current[field];
        const matched = values.filter(
          (value) =>
            !Array.isArray(value.value) &&
            leafName(value).toLowerCase() === field.toLowerCase(),
        );
        if (existing && values.some((value) => value.pointer === existing))
          next[field] = existing;
        else if (!explicit && matched.length === 1)
          next[field] = matched[0].pointer;
      }
      return next;
    });
  }, [fields, values, explicit]);

  async function loadTarget() {
    if (!studioPath || !selectedName || !recordId.trim()) return;
    const request = ++targetLoadRef.current;
    const context = { ...currentContextRef.current };
    setError("");
    setNotice("");
    setPendingUpdate(null);
    setLoading(true);
    try {
      const response = await apiClient.get<{ data: StudioRecord }>(
        `${studioPath}/records/${encodeURIComponent(selectedName)}/${encodeURIComponent(recordId.trim())}`,
      );
      if (
        request !== targetLoadRef.current ||
        context.studioPath !== currentContextRef.current.studioPath ||
        context.selectedName !== currentContextRef.current.selectedName ||
        context.recordId !== currentContextRef.current.recordId ||
        context.mode !== currentContextRef.current.mode
      )
        return;
      const record = response.data;
      if (!record || String(record.id ?? "") !== recordId.trim())
        throw new Error(
          "El registro devuelto no coincide con el ID solicitado.",
        );
      if (!Number.isSafeInteger(record._version))
        throw new Error(
          "El registro no devolvió una versión de edición válida.",
        );
      setPendingUpdate({
        id: String(record.id),
        version: record._version!,
        record,
      });
      setNotice(
        "Registro cargado. Revisa la vista previa antes de confirmar la actualización.",
      );
    } catch (cause) {
      if (request !== targetLoadRef.current) return;
      setError(
        readableError(
          cause,
          "No se pudo cargar el registro para actualizarlo.",
        ),
      );
    } finally {
      if (request === targetLoadRef.current) setLoading(false);
    }
  }

  async function confirmWrite() {
    if (
      !studioPath ||
      !selectedObject ||
      !canWrite ||
      problems.length > 0 ||
      manyProblems.length > 0 ||
      (mode === "create_many"
        ? !previewRows.length ||
          previewRows.length !== selectedArray?.rows.length
        : !Object.keys(preview).length) ||
      working ||
      saving ||
      savingRef.current
    )
      return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    setNotice("");
    let createdRows = 0;
    try {
      if (mode === "create_many") {
        if (!selectedArray || previewRows.length > 100)
          throw new Error("Selecciona una respuesta de hasta 100 elementos.");
        for (const spec of selectedRelationSpecs)
          if (
            !spec.target ||
            !spec.targetFields.some(
              ([field]) => relationMapping[spec.relation.id]?.[field],
            )
          )
            throw new Error(
              `Mapea campos para la relación ${spec.relation.targetLabel || spec.targetName}.`,
            );
        const operationKey =
          idempotencyRef.current ??
          (idempotencyRef.current = crypto.randomUUID());
        for (let index = 0; index < previewRows.length; index++) {
          const related = selectedRelationSpecs.map((spec) => {
            const data: Record<string, unknown> = {};
            for (const [field] of spec.targetFields) {
              const pointer = relationMapping[spec.relation.id]?.[field];
              const source = values.find((value) => value.pointer === pointer);
              if (
                source &&
                Array.isArray(source.value) &&
                index < source.value.length
              )
                data[field] = source.value[index];
            }
            return { relationId: spec.relation.id, rows: [{ data }] };
          });
          await apiClient.post(
            `${studioPath}/record-bundles/${encodeURIComponent(selectedName)}`,
            { record: { data: previewRows[index] }, relations: related },
            { headers: { "Idempotency-Key": `${operationKey}:${index}` } },
          );
          createdRows++;
        }
        idempotencyRef.current = null;
        setNotice(
          `${previewRows.length} registros creados con sus relaciones.`,
        );
      } else if (mode === "create") {
        const response = await apiClient.post<{ data: StudioRecord }>(
          `${studioPath}/records/${encodeURIComponent(selectedName)}`,
          preview,
        );
        setNotice(
          `Registro creado${response?.data?.id ? ` · ${response.data.id}` : ""}.`,
        );
      } else {
        if (!pendingUpdate)
          throw new Error(
            "Carga el registro de destino antes de actualizarlo.",
          );
        await apiClient.patch<{ data: StudioRecord }>(
          `${studioPath}/records/${encodeURIComponent(selectedName)}/${encodeURIComponent(pendingUpdate.id)}`,
          { ...preview, _version: pendingUpdate.version },
        );
        setNotice("Registro actualizado.");
        setPendingUpdate(null);
      }
    } catch (cause) {
      const detail = readableError(cause, "Savia no pudo guardar el registro.");
      setError(
        mode === "create_many" && createdRows > 0
          ? `Se confirmaron ${createdRows} de ${previewRows.length} registros. Reintenta para continuar; las filas ya confirmadas se reproducen con la misma clave y no se duplican. ${detail}`
          : detail,
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function saveMapping() {
    if (!selectedObject || !Object.keys(mapping).length || mappingBusy) return;
    setMappingBusy(true);
    setError("");
    setNotice("");
    const safeMapping = Object.fromEntries(
      Object.entries(mapping).filter(
        ([field, pointer]) =>
          fields.some(([key]) => key === field) &&
          values.some((value) => value.pointer === pointer),
      ),
    );
    if (!Object.keys(safeMapping).length) {
      setError(
        "Selecciona al menos una ruta válida antes de guardar el mapeo.",
      );
      setMappingBusy(false);
      return;
    }
    try {
      await privateApi.writePrivate(`mapping:${flow.id}`, {
        collection: selectedObject.name,
        mapping: safeMapping,
        ...(Object.keys(safeMapping).some(
          (k) => operations[k] && operations[k] !== "raw",
        )
          ? {
              operations: Object.fromEntries(
                Object.keys(safeMapping).map((k) => [
                  k,
                  operations[k] ?? "raw",
                ]),
              ),
            }
          : {}),
      });
      setNotice("Mapeo guardado de forma privada para este usuario y tenant.");
    } catch (cause) {
      setError(readableError(cause, "No se pudo guardar el mapeo privado."));
    } finally {
      setMappingBusy(false);
    }
  }

  async function recoverMapping() {
    if (mappingBusy) return;
    const interaction = interactionRef.current;
    const context = { ...currentContextRef.current };
    setMappingBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await privateApi.readPrivate<{
        collection?: unknown;
        mapping?: unknown;
        operations?: Record<string, Transform>;
      }>(`mapping:${flow.id}`);
      if (
        interaction !== interactionRef.current ||
        context.studioPath !== currentContextRef.current.studioPath ||
        context.flowId !== currentContextRef.current.flowId ||
        context.runId !== currentContextRef.current.runId ||
        context.selectedName !== currentContextRef.current.selectedName ||
        context.mode !== currentContextRef.current.mode
      )
        return;
      if (
        !saved ||
        typeof saved.collection !== "string" ||
        !saved.mapping ||
        typeof saved.mapping !== "object" ||
        Array.isArray(saved.mapping)
      ) {
        throw new Error("No hay un mapeo guardado para recuperar.");
      }
      const targetObject = objects.find(
        (object) => object.name === saved.collection,
      );
      const targetFields = new Set(
        Object.entries(targetObject?.config.fields ?? {})
          .filter(([field, definition]) => isMappableField(field, definition))
          .map(([field]) => field),
      );
      const restored = Object.fromEntries(
        Object.entries(saved.mapping as Record<string, unknown>).filter(
          ([field, pointer]) =>
            targetFields.has(field) &&
            typeof pointer === "string" &&
            values.some((value) => value.pointer === pointer),
        ),
      ) as Record<string, string>;
      if (!targetObject || !Object.keys(restored).length) {
        throw new Error(
          "La colección o los campos del mapeo ya no están disponibles.",
        );
      }
      setSelectedName(saved.collection);
      setExplicit(true);
      setMapping(restored);
      setOperations(
        Object.fromEntries(
          Object.keys(restored).map((field) => {
            const op = saved.operations?.[field];
            return [field, op && Object.hasOwn(transforms, op) ? op : "raw"];
          }),
        ),
      );
      setMode("create");
      setPendingUpdate(null);
      setNotice(
        "Mapeo recuperado. Revisa la vista previa antes de guardar registros.",
      );
    } catch (cause) {
      if (
        interaction !== interactionRef.current ||
        context.studioPath !== currentContextRef.current.studioPath ||
        context.flowId !== currentContextRef.current.flowId ||
        context.runId !== currentContextRef.current.runId ||
        context.selectedName !== currentContextRef.current.selectedName ||
        context.mode !== currentContextRef.current.mode
      )
        return;
      setError(readableError(cause, "No se pudo recuperar el mapeo privado."));
    } finally {
      setMappingBusy(false);
    }
  }

  return (
    <section
      className="min-w-0 max-w-full space-y-3 rounded-md border p-4"
      aria-labelledby="integration-records-title"
    >
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold" id="integration-records-title">
            Mapear resultado a registros
          </h3>
          <RequestHelp label="Cómo funciona el mapeo">
            Elige una colección. Arrastra una ruta del resultado JSON a cada
            campo o elígela en el selector. Revisa los valores antes de
            confirmar.
          </RequestHelp>
        </div>
        <p className="text-sm text-muted-foreground">
          La vista previa no guarda datos. Cada escritura requiere confirmación.
        </p>
      </div>
      {!canUseRun ? (
        <p className="text-sm text-muted-foreground" role="status">
          Ejecuta este flow y selecciona un resultado JSON antes de mapear
          registros.
        </p>
      ) : null}
      <label className="grid min-w-0 gap-1 text-sm">
        <span className="font-medium">Colección de Savia</span>
        <select
          aria-label="Colección de Savia"
          className="h-9 w-full min-w-0 max-w-full rounded-md border bg-background px-3"
          value={selectedName}
          onChange={(event) => {
            interactionRef.current++;
            targetLoadRef.current++;
            setLoading(false);
            setSelectedName(event.target.value);
            setExplicit(false);
            setMapping({});
            setOperations({});
            setSelectedRelations([]);
            setRelationMapping({});
            setPendingUpdate(null);
            idempotencyRef.current = null;
            setError("");
          }}
          disabled={loading || working}
        >
          <option value="">Selecciona una colección</option>
          {objects.map((object) => (
            <option key={object.name} value={object.name}>
              {object.label} · {object.name}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="flex min-w-0 flex-wrap gap-x-4 gap-y-2">
        <legend className="sr-only">Modo de escritura</legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="record-write-mode"
            checked={mode === "create"}
            onChange={() => {
              interactionRef.current++;
              targetLoadRef.current++;
              setLoading(false);
              setMode("create");
              setPendingUpdate(null);
            }}
          />
          Crear registro
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="record-write-mode"
            checked={mode === "update"}
            onChange={() => {
              interactionRef.current++;
              targetLoadRef.current++;
              setLoading(false);
              setMode("update");
              setPendingUpdate(null);
            }}
          />
          Actualizar registro
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="record-write-mode"
            checked={mode === "create_many"}
            onChange={() => {
              interactionRef.current++;
              targetLoadRef.current++;
              setLoading(false);
              setMode("create_many");
              setPendingUpdate(null);
            }}
          />
          Crear varios desde una lista
        </label>
      </fieldset>
      {mode === "create_many" ? (
        <div className="grid min-w-0 gap-2">
          <label className="grid min-w-0 gap-1 text-sm">
            <span className="font-medium">
              Lista de registros en la respuesta
            </span>
            <select
              aria-label="Lista de registros"
              className="h-9 w-full min-w-0 max-w-full rounded-md border bg-background px-3"
              value={arrayPath}
              onChange={(event) => {
                interactionRef.current++;
                setArrayPath(event.target.value);
              }}
              disabled={!canUseRun || working}
            >
              <option value="">Selecciona una lista de objetos</option>
              {arrays.map((item) => (
                <option key={item.pointer} value={item.pointer}>
                  {item.label} · {item.rows.length} elementos
                </option>
              ))}
            </select>
          </label>
          {selectedArray && selectedArray.rows.length > 100 ? (
            <p role="alert">
              La creación múltiple admite hasta 100 elementos por confirmación.
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            Cada elemento crea un registro. La vista previa no guarda datos; la
            escritura requiere confirmación.
          </p>
          <IntegrationSchema
            rows={selectedArray?.rows}
            arrayLabel={selectedArray?.label ?? "la lista seleccionada"}
            studioPath={studioPath}
            objects={objects}
            apiClient={apiClient}
            working={working}
            onCreated={(created) => {
              setObjects((current) => [
                ...current,
                ...created.filter(
                  (item) =>
                    !current.some((existing) => existing.name === item.name),
                ),
              ]);
              if (created[0]) {
                setSelectedName(created[0].name);
                setMapping({});
                setOperations({});
                setExplicit(false);
              }
            }}
          />
        </div>
      ) : null}
      {mode === "update" ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-48 gap-1 text-sm">
            <span className="font-medium">ID del registro existente</span>
            <input
              className="h-9 w-full min-w-0 max-w-full rounded-md border bg-background px-3"
              value={recordId}
              onChange={(event) => {
                interactionRef.current++;
                targetLoadRef.current++;
                setLoading(false);
                setRecordId(event.target.value);
                setPendingUpdate(null);
              }}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadTarget()}
            disabled={!selectedName || !recordId.trim() || loading || working}
          >
            Cargar destino
          </Button>
        </div>
      ) : null}
      {selectedObject ? (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(15rem,0.85fr)_minmax(0,1.4fr)]">
          <aside
            className="min-w-0 rounded-md border bg-muted/20 p-3"
            aria-label="Rutas del resultado JSON"
          >
            <div className="mb-2">
              <h4 className="font-medium">Resultado JSON</h4>
              <p className="text-xs text-muted-foreground">
                Selecciona una ruta en cada campo. Puedes arrastrarla si usas
                mouse. Se muestran hasta 500 rutas.
              </p>
            </div>
            <label className="grid min-w-0 gap-1 text-sm">
              <span className="sr-only">Buscar ruta</span>
              <input
                className="h-9 w-full rounded-md border bg-background px-3"
                aria-label="Buscar ruta"
                placeholder="Buscar ruta"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            <ul
              className="mt-2 grid max-h-80 gap-1 overflow-auto"
              aria-label="Valores disponibles"
            >
              {values
                .filter((v) =>
                  v.label.toLowerCase().includes(filter.toLowerCase()),
                )
                .map((v) => (
                  <li key={v.pointer}>
                    <button
                      type="button"
                      className="flex w-full min-w-0 cursor-grab items-start justify-between gap-2 rounded border bg-background px-2 py-1.5 text-left text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Arrastrar valor ${v.label}; ejemplo ${previewText(v.value)}`}
                      draggable={!working}
                      onDragStart={(e) =>
                        e.dataTransfer.setData(
                          "application/x-savia-pointer",
                          v.pointer,
                        )
                      }
                    >
                      <span className="break-words">{v.label}</span>
                      <span className="shrink-0 text-muted-foreground">
                        {previewText(v.value)}
                      </span>
                    </button>
                  </li>
                ))}
              {values.length === 0 ? (
                <li className="text-sm text-muted-foreground">
                  No hay valores escalares para mapear.
                </li>
              ) : null}
            </ul>
          </aside>
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            {fields.map(([field, definition]) => (
              <article
                className="grid min-w-0 content-start gap-2 rounded-md border p-3 transition-colors hover:border-primary/50"
                key={field}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const pointer = event.dataTransfer.getData(
                    "application/x-savia-pointer",
                  );
                  if (!working && pointer) assign(field, pointer);
                }}
              >
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="break-words text-sm font-medium">
                      {definition.label || field}
                    </h4>
                    <p className="break-all font-mono text-xs text-muted-foreground">
                      {field}
                    </p>
                  </div>
                  <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-xs">
                    {mapping[field] ? "Mapeado" : "Vacío"}
                  </span>
                </div>
                <label className="grid gap-1 text-xs text-muted-foreground">
                  <span>Origen del valor</span>
                  <select
                    aria-label={`Valor para ${definition.label || field}`}
                    className="h-9 min-w-0 w-full rounded-md border bg-background px-2 text-sm text-foreground"
                    value={mapping[field] ?? ""}
                    onChange={(event) => assign(field, event.target.value)}
                    disabled={!canUseRun || working}
                  >
                    <option value="">No incluir</option>
                    {values.map((value) => (
                      <option key={value.pointer} value={value.pointer}>
                        {value.label} · {previewText(value.value)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs text-muted-foreground">
                  <span>Transformación</span>
                  <select
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm text-foreground"
                    aria-label={"Transformar " + (definition.label || field)}
                    value={operations[field] ?? "raw"}
                    disabled={!mapping[field] || working}
                    onChange={(e) => {
                      interactionRef.current++;
                      setOperations({
                        ...operations,
                        [field]: e.target.value as Transform,
                      });
                    }}
                  >
                    {Object.entries(transforms).map(([key, label]) => (
                      <option value={key} key={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </article>
            ))}
            {fields.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No hay campos editables disponibles en esta colección.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {mode === "create_many" && selectedArray ? (
        <fieldset className="grid min-w-0 gap-2 rounded border p-3">
          <legend>Relaciones nativas opcionales</legend>
          <div className="flex items-center gap-2">
            <p className="text-sm text-muted-foreground">
              Las filas se crean junto con el registro principal.
            </p>
            <RequestHelp label="Acerca de las relaciones">
              Activa una relación y asigna al menos un campo de la colección
              relacionada.
            </RequestHelp>
          </div>
          {availableRelations.length ? (
            availableRelations.map((relation) => {
              const targetName =
                relation.sourceObject === selectedName
                  ? relation.targetObject
                  : relation.sourceObject;
              const target = objects.find(
                (object) => object.name === targetName,
              );
              const targetFields = Object.entries(
                target?.config.fields ?? {},
              ).filter(([field, definition]) =>
                isMappableField(field, definition),
              );
              const checked = selectedRelations.includes(relation.id);
              return (
                <div
                  className="grid gap-2 rounded border p-2"
                  key={relation.id}
                >
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) => {
                        interactionRef.current++;
                        setSelectedRelations((current) =>
                          event.target.checked
                            ? [...current, relation.id]
                            : current.filter((id) => id !== relation.id),
                        );
                      }}
                    />
                    {relation.sourceLabel} ↔ {relation.targetLabel} ·{" "}
                    {targetName}
                  </label>
                  {checked
                    ? targetFields.map(([field, definition]) => (
                        <label
                          key={field}
                          className="grid min-w-0 gap-1 rounded-md border border-dashed p-2 hover:border-primary"
                          onDragOver={(event) => event.preventDefault()}
                          onDrop={(event) => {
                            event.preventDefault();
                            const pointer = event.dataTransfer.getData(
                              "application/x-savia-pointer",
                            );
                            if (pointer)
                              assignRelated(relation.id, field, pointer);
                          }}
                        >
                          {definition.label || field} · {targetName}
                          <select
                            aria-label={`Origen relacionado ${targetName}: ${field}`}
                            className="h-9 min-w-0 max-w-full rounded-md border bg-background px-2"
                            value={relationMapping[relation.id]?.[field] ?? ""}
                            onChange={(event) =>
                              assignRelated(
                                relation.id,
                                field,
                                event.target.value,
                              )
                            }
                          >
                            <option value="">No incluir</option>
                            {values
                              .filter((value) =>
                                value.pointer.startsWith(arrayValuePrefix),
                              )
                              .map((value) => (
                                <option
                                  key={value.pointer}
                                  value={value.pointer}
                                >
                                  {value.label}
                                </option>
                              ))}
                          </select>
                        </label>
                      ))
                    : null}
                </div>
              );
            })
          ) : (
            <p className="text-sm">
              No hay relaciones nativas disponibles para esta colección.
            </p>
          )}
        </fieldset>
      ) : null}
      {selectedObject && canUseRun ? (
        <div className="min-w-0 space-y-2 rounded-md bg-muted/40 p-3">
          <h4 className="font-medium">
            {mode === "create_many"
              ? `Vista previa · ${previewRows.length} registros y sus relaciones`
              : mode === "update"
                ? "Vista previa del registro actualizado"
                : "Vista previa del registro creado"}
          </h4>
          <p className="text-sm">
            Destino · <strong>{selectedObject.label}</strong> (
            {selectedObject.name}).{" "}
            {mode === "create_many"
              ? `Se preparan ${previewRows.length} registros${selectedRelationSpecs.length ? ` y ${selectedRelationSpecs.length} relaciones` : ""}.`
              : mode === "update"
                ? "Se cambiarán los campos mapeados del registro existente."
                : `Se creará un registro con ${Object.keys(preview).length} campos mapeados.`}
          </p>
          {mode === "update" && pendingUpdate ? (
            <div className="min-w-0">
              <JsonDiff
                before={Object.fromEntries(
                  Object.keys(preview)
                    .filter((key) => Object.hasOwn(pendingUpdate.record, key))
                    .map((key) => [key, pendingUpdate.record[key]]),
                )}
                after={preview}
              />
            </div>
          ) : null}
          {problems.length > 0 && <p role="alert">{problems.join(" · ")}</p>}
          {manyProblems.length > 0 && (
            <p role="alert">{manyProblems.join(" · ")}</p>
          )}
          <pre className="max-h-64 max-w-full overflow-auto whitespace-pre-wrap break-all text-xs">
            {JSON.stringify(
              mode === "create_many" ? manyBundles : previewRecord,
              null,
              2,
            )}
          </pre>
          <p className="text-xs text-muted-foreground">
            Revisa el destino y los valores. Solo se guardan al confirmar.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void saveMapping()}
              disabled={
                !Object.keys(mapping).length || working || saving || mappingBusy
              }
            >
              {mappingBusy ? "Guardando mapeo…" : "Guardar mapeo"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void recoverMapping()}
              disabled={working || saving || mappingBusy}
            >
              Recuperar mapeo
            </Button>
          </div>
          <Button
            type="button"
            onClick={() => void confirmWrite()}
            disabled={
              problems.length > 0 ||
              manyProblems.length > 0 ||
              (mode === "create_many"
                ? !selectedArray ||
                  !previewRows.length ||
                  previewRows.length > 100 ||
                  previewRows.length !== selectedArray.rows.length
                : !Object.keys(preview).length) ||
              (mode === "create_many" &&
                selectedRelationSpecs.some(
                  (spec) =>
                    !spec.targetFields.some(
                      ([field]) => relationMapping[spec.relation.id]?.[field],
                    ),
                )) ||
              !canWrite ||
              working ||
              saving ||
              (mode === "update" && !pendingUpdate)
            }
          >
            {saving
              ? "Guardando…"
              : mode === "create_many"
                ? `Confirmar y crear ${previewRows.length} registros`
                : mode === "create"
                  ? "Confirmar y crear registro"
                  : "Confirmar y actualizar registro"}
          </Button>
          {!canWrite ? (
            <p className="text-sm text-destructive" role="status">
              Esta colección no permite{" "}
              {mode === "create" ? "crear" : "actualizar"} registros según sus
              permisos de Savia.
            </p>
          ) : null}
        </div>
      ) : null}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Cargando datos…
        </p>
      ) : null}
      {loadError ? (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
    </section>
  );
}

function parseTenantId(tenant: string) {
  const match = /^tenant:([1-9]\d*)$/.exec(tenant);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isSafeInteger(value) ? value : null;
}

function isMappableField(
  name: string,
  field: StudioObject["config"]["fields"][string],
) {
  return (
    !field.hidden &&
    !field.readOnly &&
    !reservedRecordFields.has(name) &&
    !field.config?.formula &&
    !field.config?.sensitive &&
    !isSensitiveName(name)
  );
}

function leafName(value: ValuePath) {
  return value.label.split(" · ").at(-1) ?? value.label;
}
function isBundleScalar(
  value: unknown,
): value is string | number | boolean | null {
  return (
    value === null || ["string", "number", "boolean"].includes(typeof value)
  );
}
function extractObjectArrays(result: unknown) {
  const arrays: Array<{
    pointer: string;
    label: string;
    rows: Record<string, unknown>[];
  }> = [];
  const escape = (segment: string) =>
    segment.replace(/~/g, "~0").replace(/\//g, "~1");
  function visit(
    value: unknown,
    pointer: string,
    label: string,
    depth: number,
  ) {
    if (
      depth > 20 ||
      arrays.length >= 50 ||
      !value ||
      typeof value !== "object"
    )
      return;
    if (Array.isArray(value)) {
      if (
        value.length > 0 &&
        value.length <= 1000 &&
        value.every(
          (item) => item && typeof item === "object" && !Array.isArray(item),
        )
      ) {
        arrays.push({
          pointer: pointer || "/",
          label: label || "Respuesta",
          rows: value as Record<string, unknown>[],
        });
      }
      value
        .slice(0, 100)
        .forEach((item, index) =>
          visit(
            item,
            `${pointer}/${index}`,
            `${label} · ${index + 1}`,
            depth + 1,
          ),
        );
      return;
    }
    for (const [key, child] of Object.entries(value))
      visit(
        child,
        `${pointer}/${escape(key)}`,
        label ? `${label} · ${key}` : key,
        depth + 1,
      );
  }
  visit(result, "", "", 0);
  return arrays;
}
function previewText(value: unknown) {
  return Array.isArray(value)
    ? value.length + " elementos"
    : value === null
      ? "null"
      : String(value).slice(0, 80);
}
function readableError(cause: unknown, fallback: string) {
  if (cause instanceof Error && cause.message.trim()) return cause.message;
  return fallback;
}
