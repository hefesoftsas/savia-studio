import { useMessages } from "@/i18n/core";
import { automationMessages } from "@/i18n/locales/automation";
import { useEffect, useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ChevronDown,
  List,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "./api";
import {
  executeRequestPageAction,
  requestCrudCatalog,
  requestPageApi,
} from "./request-page-api";
import {
  generateRequestPage,
  importRequestCrudFields,
  requestCrudRoles,
  requestCrudRows,
  requestFieldName,
  requestOperations,
  type RequestCrudConfig,
  type RequestOperation,
} from "@savia/studio-shared/request-page";
import type { StudioObject } from "@savia/studio-shared/metadata";
import { reservedRecordFields } from "@savia/studio-shared/record-runtime";
export default function RequestPageGenerator({
  onCreated,
  embedded = false,
  existing,
  onCancel,
}: {
  onCreated: (object: StudioObject) => Promise<void>;
  embedded?: boolean;
  existing?: StudioObject;
  onCancel?: () => void;
}) {
  const t = useMessages(automationMessages);
  const advancedId = useId();
  const sampleId = useId();
  const [advanced, setAdvanced] = useState(false);
  const [showSample, setShowSample] = useState(false);

  const existingCrud = existing?.config.studio?.requestPage?.crud;
  const [mode, setMode] = useState<"form" | "crud">(
    existing ? "crud" : embedded ? "crud" : "form",
  );
  const [document, setDocument] = useState<unknown>();
  const [crudDocument, setCrudDocument] = useState<unknown>();
  const [crudLoading, setCrudLoading] = useState(false);
  const [operations, setOperations] = useState<RequestOperation[]>([]);
  const [crud, setCrud] = useState<RequestCrudConfig>(
    existingCrud ?? {
      list: "",
      create: "",
      update: "",
      delete: "",
      idField: "record_id",
      rowIdKey: "id",
      rowsPointer: "",
    },
  );
  const [responseSample, setResponseSample] = useState("");
  const [detected, setDetected] = useState<{
    source: string;
    rows: Record<string, unknown>[];
  }>();
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<string[]>([]),
    [lookups, setLookups] = useState<string[]>([]);
  const [label, setLabel] = useState(existing?.label ?? t("Cotizador")),
    [name, setName] = useState(existing?.name ?? "cotizador");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (mode !== "form") return;
    let active = true;
    requestPageApi("/openapi.json").then(
      (doc) => {
        if (!active) return;
        setDocument(doc);
        setOperations(requestOperations(doc));
      },
      (e) => active && setError(e.message),
    );
    return () => {
      active = false;
    };
  }, [mode]);
  useEffect(() => {
    if (mode !== "crud" || crudDocument) return;
    let active = true;
    setCrudLoading(true);
    requestCrudCatalog().then(
      (doc) => {
        if (!active) return;
        setCrudDocument(doc);
        setCrudLoading(false);
      },
      (e) => {
        if (!active) return;
        setError(e.message);
        setCrudLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [mode, crudDocument]);
  const submitOperations = operations.filter(
    (operation) =>
      operation.kind !== "lookup" &&
      operation.kind !== "vehicle_lookup" &&
      operation.kind !== "auth",
  );
  const lookupOperations = operations.filter(
    (operation) =>
      operation.kind === "lookup" &&
      Object.values(operation.input).some(
        (schema) => schema["x-savia-field"]?.output,
      ),
  );
  const selectedFields = new Set(
    selected.flatMap((id) => {
      const operation = submitOperations.find(
        (candidate) => candidate.id === id,
      );
      return operation
        ? Object.keys(operation.input).map(requestFieldName)
        : [];
    }),
  );
  const lookupOptions = lookupOperations.map((operation) => ({
    operation,
    missingFields: Object.entries(operation.input)
      .map(([key, schema]) =>
        requestFieldName(schema["x-savia-field"]?.bind ?? key),
      )
      .filter((field) => !selectedFields.has(field)),
  }));
  const availableLookupIds = lookupOptions
    .filter(({ missingFields }) => !missingFields.length)
    .map(({ operation }) => operation.id);
  const availableLookupIdKey = availableLookupIds.join("|");
  useEffect(() => {
    setLookups((current) => {
      const next = current.filter((id) => availableLookupIds.includes(id));
      return next.length === current.length ? current : next;
    });
  }, [availableLookupIdKey]);
  const selectedLabel =
    selected.length === 1
      ? t("1 operación seleccionada")
      : t("%{value0} operaciones seleccionadas", { value0: selected.length });
  const crudOperations = crudDocument
    ? requestOperations(crudDocument).filter(
        (operation) => operation.kind !== "auth",
      )
    : [];
  const operationLabels = new Map<string, number>();
  for (const { label } of crudOperations)
    operationLabels.set(label, (operationLabels.get(label) ?? 0) + 1);
  const operationIds = new Set(crudOperations.map(({ id }) => id));
  const connectedActions = requestCrudRoles.filter((role) =>
    operationIds.has(crud[role]),
  ).length;
  const crudReady = connectedActions === requestCrudRoles.length;
  const listSource = JSON.stringify([
    crud.list,
    crud.rowsPointer,
    crud.rowIdKey,
    crud.idField,
  ]);
  const sameListSource =
    existingCrud &&
    [crud.list, crud.rowsPointer, crud.rowIdKey, crud.idField].every(
      (value, index) =>
        value ===
        [
          existingCrud.list,
          existingCrud.rowsPointer,
          existingCrud.rowIdKey,
          existingCrud.idField,
        ][index],
    );
  const savedList = sameListSource
    ? existing?.config.studio?.requestPage?.actions.find(
        (action) => action.id === crud.list,
      )
    : undefined;
  const responseRows =
    detected?.source === listSource ? detected.rows : undefined;

  const canReadList = Boolean(
    savedList && Object.keys(savedList.input).length === 0,
  );
  const storedLabels = new Map(
    Object.entries(sameListSource ? (crud.responseFields ?? {}) : {}).map(
      ([field, key]) => [key, existing?.config.fields[field]?.label ?? key],
    ),
  );
  const responseKeys = responseRows
    ? [
        ...new Set([
          ...storedLabels.keys(),
          ...responseRows.flatMap(Object.keys),
        ]),
      ]
    : [...storedLabels.keys()];

  async function detectFields(source: "live" | "sample") {
    setError("");
    setNotice("");
    setDetected(undefined);
    setReading(true);
    try {
      let rows: Record<string, unknown>[];
      if (source === "sample") {
        rows = requestCrudRows(JSON.parse(responseSample), crud);
      } else if (existing && savedList) {
        const result = await executeRequestPageAction(
          existing.name,
          savedList,
          {},
          "live",
        );
        if (
          result.status !== "complete" ||
          result.result?.status !== "success"
        ) {
          throw new Error(
            result.error ||
              result.result?.errors?.[0]?.message ||
              t("No se pudo completar la operación. Intenta de nuevo."),
          );
        }
        rows = requestCrudRows(result.result.data, {
          ...crud,
          rowsPointer: "",
        });
      } else {
        return;
      }
      if (!rows.length) {
        setNotice(
          t(
            "Listar devolvió una lista vacía. Usa una respuesta con al menos un registro.",
          ),
        );
        return;
      }
      setDetected({ source: listSource, rows });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setReading(false);
    }
  }

  return (
    <section
      className="mx-auto max-w-4xl space-y-6"
      aria-label={t("Generar página desde Savia request")}
    >
      {!embedded ? (
        <header>
          <h1 className="text-2xl font-semibold">
            {t("Página desde Savia request")}
          </h1>
          <p className="mt-2 text-muted-foreground">
            {t(
              "Selecciona los requests. Sus contratos OpenAPI generan el formulario y las acciones de la página.",
            )}
          </p>
        </header>
      ) : null}
      <form
        className={
          embedded
            ? "space-y-5"
            : "space-y-6 rounded-xl border bg-card p-4 sm:p-6"
        }
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || reading || (mode === "crud" && !crudReady)) return;
          if (
            mode === "crud" &&
            (!crud.idField.trim() || !crud.rowIdKey.trim())
          ) {
            setAdvanced(true);
            setError(
              t("Completa los dos identificadores en Ajustes avanzados."),
            );
            return;
          }
          if (
            mode === "crud" &&
            reservedRecordFields.has(crud.idField.trim())
          ) {
            setAdvanced(true);
            setError(t("El campo ID de Savia está reservado."));
            return;
          }
          setBusy(true);
          setError("");
          try {
            const object = generateRequestPage(
              mode === "crud" ? crudDocument : document,
              {
                name,
                label,
                operationIds: mode === "crud" ? [] : selected,
                lookupIds:
                  mode === "crud"
                    ? []
                    : lookups.filter((id) => availableLookupIds.includes(id)),
                ...(mode === "crud"
                  ? {
                      crud: {
                        ...crud,
                        responseFields: sameListSource
                          ? crud.responseFields
                          : undefined,
                      },
                    }
                  : {}),
              },
            );
            const merged = existing
              ? mergeRequestPage(existing, object)
              : object;
            const payload =
              mode === "crud" && responseRows
                ? importRequestCrudFields(merged, responseRows)
                : merged;
            const saved = await api<{ data: StudioObject }>(
              existing
                ? `/objects/${encodeURIComponent(existing.name)}`
                : "/objects",
              existing ? "PUT" : "POST",
              payload,
            );
            window.dispatchEvent(new Event("savia-studio-objects-changed"));
            await onCreated(saved.data);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {!existing ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2">
              {t("Nombre de la página")}
              <Input
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <label className="grid gap-2">
              {t("Identificador")}
              <Input
                required
                pattern="[a-z][a-z0-9_]{0,47}"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          </div>
        ) : null}
        {!existing ? (
          <fieldset className="space-y-3">
            <legend className="font-semibold">{t("Tipo de página")}</legend>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="request-page-mode"
                  value="form"
                  checked={mode === "form"}
                  onChange={() => {
                    setMode("form");
                    setError("");
                  }}
                />
                {t("Formulario")}
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="request-page-mode"
                  value="crud"
                  checked={mode === "crud"}
                  onChange={() => {
                    setMode("crud");
                    setError("");
                  }}
                />
                {t("CRUD")}
              </label>
            </div>
          </fieldset>
        ) : null}
        {mode === "crud" ? (
          <>
            <fieldset className="min-w-0">
              <legend className="mb-2 font-semibold">
                {t("Acciones de la pantalla")}
              </legend>
              <div className="grid gap-x-4 gap-y-3 rounded-xl border bg-muted/35 p-3 sm:grid-cols-2 sm:p-4">
                {(
                  [
                    ["list", "Listar registros", List],
                    ["create", "Crear registro", Plus],
                    ["update", "Actualizar registro", Pencil],
                    ["delete", "Eliminar registro", Trash2],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <label key={key} className="grid min-w-0 gap-1.5">
                    <span className="flex items-center gap-2 text-sm font-medium">
                      <Icon
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      {t(label)}
                    </span>
                    <select
                      className="min-h-11 w-full min-w-0 truncate rounded-md border border-input bg-background px-2.5 text-base focus-visible:outline-2 focus-visible:outline-ring sm:text-sm"
                      title={
                        crudOperations.find(
                          (operation) => operation.id === crud[key],
                        )?.label
                      }
                      disabled={crudLoading || busy || reading}
                      value={crud[key]}
                      onChange={(event) => {
                        setCrud((current) => ({
                          ...current,
                          [key]: event.target.value,
                        }));
                      }}
                    >
                      <option value="">{t("Selecciona un flujo")}</option>
                      {crud[key] && !operationIds.has(crud[key]) ? (
                        <option value={crud[key]} disabled>
                          {crudLoading
                            ? t("Cargando…")
                            : t("Flujo no disponible")}
                        </option>
                      ) : null}
                      {crudOperations.map((operation) => (
                        <option
                          key={operation.id}
                          value={operation.id}
                          disabled={requestCrudRoles.some(
                            (other) =>
                              other !== key && crud[other] === operation.id,
                          )}
                        >
                          {operationLabels.get(operation.label) === 1
                            ? operation.label
                            : `${operation.label} (${operation.id})`}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="min-w-0 space-y-2">
              <legend className="mb-1 font-semibold">
                {t("Campos que se muestran")}
              </legend>
              {responseKeys.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {responseKeys.map((key) => (
                    <li key={key} className="min-w-0">
                      <Badge
                        variant="secondary"
                        className="h-auto max-w-full whitespace-normal break-all px-2 py-1 font-medium"
                        title={key}
                      >
                        {storedLabels.get(key) ?? key}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t(
                    "Puedes agregar los campos que devuelve Listar como columnas.",
                  )}
                </p>
              )}
              {responseRows ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {t("Campos detectados. Guarda la pantalla para agregarlos.")}
                </p>
              ) : null}
              {notice ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {notice}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                {canReadList ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={busy || reading}
                    onClick={() => void detectFields("live")}
                  >
                    {reading ? t("Cargando…") : t("Detectar campos de Listar")}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 px-2"
                  aria-expanded={showSample}
                  aria-controls={showSample ? sampleId : undefined}
                  onClick={() => setShowSample((open) => !open)}
                >
                  {t("Usar una respuesta JSON")}
                </Button>
              </div>
              {showSample ? (
                <div id={sampleId} className="space-y-2">
                  <Textarea
                    aria-label={t("Usar una respuesta JSON")}
                    rows={3}
                    value={responseSample}
                    placeholder={t("Ejemplo de respuesta JSON")}
                    onChange={(event) => {
                      setResponseSample(event.target.value);
                      setDetected(undefined);
                      setNotice("");
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={
                      busy || reading || !crud.list || !responseSample.trim()
                    }
                    onClick={() => void detectFields("sample")}
                  >
                    {t("Detectar desde el JSON")}
                  </Button>
                </div>
              ) : null}
            </fieldset>
            <div className="border-t pt-2">
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-2 rounded-md px-1 text-left text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                aria-expanded={advanced}
                aria-controls={advanced ? advancedId : undefined}
                onClick={() => setAdvanced((open) => !open)}
              >
                <SlidersHorizontal
                  className="size-4 shrink-0"
                  aria-hidden="true"
                />
                {t("Ajustes avanzados")}
                <ChevronDown
                  className={
                    advanced ? "ml-auto size-4 rotate-180" : "ml-auto size-4"
                  }
                  aria-hidden="true"
                />
              </button>
              {advanced ? (
                <div id={advancedId} className="mt-3 grid gap-3 sm:grid-cols-3">
                  <label className="grid gap-2">
                    {t("Campo ID de Savia")}
                    <Input
                      value={crud.idField}
                      onChange={(event) =>
                        setCrud((current) => ({
                          ...current,
                          idField: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className="grid gap-2">
                    {t("Propiedad ID en la fila")}
                    <Input
                      value={crud.rowIdKey}
                      onChange={(event) =>
                        setCrud((current) => ({
                          ...current,
                          rowIdKey: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className="grid gap-2">
                    {t("Ruta de filas JSON Pointer")}
                    <Input
                      value={crud.rowsPointer}
                      placeholder={t("Ejemplo de ruta JSON Pointer")}
                      onChange={(event) =>
                        setCrud((current) => ({
                          ...current,
                          rowsPointer: event.target.value,
                        }))
                      }
                    />
                  </label>
                </div>
              ) : null}
            </div>
            {crudLoading ? (
              <p role="status" className="text-sm text-muted-foreground">
                {t("Cargando flujos CRUD…")}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <fieldset className="space-y-3">
              <legend className="mb-3 font-semibold">
                {t("Operaciones al enviar el formulario")}
              </legend>
              <div className="grid max-h-52 gap-3 overflow-y-auto pr-1 md:max-h-[min(42dvh,30rem)] md:grid-cols-2">
                {submitOperations.map((o) => (
                  <label
                    key={o.id}
                    className="flex items-center gap-3 rounded-md border p-3"
                  >
                    <input
                      type="checkbox"
                      checked={selected.includes(o.id)}
                      onChange={(e) => {
                        setError("");
                        setSelected((v) =>
                          e.target.checked
                            ? [...v, o.id]
                            : v.filter((id) => id !== o.id),
                        );
                      }}
                    />
                    <span>
                      {o.label}
                      <small className="block text-muted-foreground">
                        {Object.keys(o.input).length} {t("campos de entrada")}
                      </small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="space-y-3">
              <legend className="mb-3 font-semibold">
                {t("Consultas para completar campos")}
              </legend>
              <div className="grid max-h-56 gap-3 overflow-y-auto pr-1 md:grid-cols-2">
                {lookupOptions.map(({ operation, missingFields }) => (
                  <label
                    key={operation.id}
                    className={
                      "flex items-center gap-3 rounded-md border p-3 " +
                      (missingFields.length
                        ? "cursor-not-allowed opacity-60"
                        : "")
                    }
                  >
                    <input
                      type="checkbox"
                      disabled={Boolean(missingFields.length)}
                      checked={lookups.includes(operation.id)}
                      onChange={(e) => {
                        setError("");
                        setLookups((v) =>
                          e.target.checked
                            ? [...v, operation.id]
                            : v.filter((id) => id !== operation.id),
                        );
                      }}
                    />
                    <span>
                      {operation.label}
                      {missingFields.length ? (
                        <small className="block text-muted-foreground">
                          {t(
                            "Selecciona una cotización compatible para activarla.",
                          )}
                        </small>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <p
            role="status"
            aria-live="polite"
            className="text-sm text-muted-foreground"
          >
            {mode === "crud"
              ? !crudLoading && !crudReady
                ? t("%{value0} de %{value1} acciones conectadas", {
                    value0: connectedActions,
                    value1: requestCrudRoles.length,
                  })
                : null
              : selectedLabel}
          </p>
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            {onCancel ? (
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={onCancel}
                disabled={busy}
              >
                {t("Cancelar")}
              </Button>
            ) : null}
            <Button
              className="min-h-11"
              disabled={
                (mode === "crud"
                  ? !crudReady
                  : !document || !selected.length) ||
                busy ||
                reading
              }
              type="submit"
            >
              {busy
                ? existing
                  ? t("Guardando…")
                  : t("Generando…")
                : existing
                  ? t("Guardar cambios")
                  : t("Generar página")}
            </Button>
          </div>
        </div>
      </form>
    </section>
  );
}

function mergeRequestPage(
  existing: StudioObject,
  generated: StudioObject,
): StudioObject {
  const previousFields = existing.config.fields;
  const nextFields = { ...previousFields };
  for (const [name, field] of Object.entries(generated.config.fields)) {
    const previous = previousFields[name];
    if (previous && previous.type !== field.type)
      throw new Error(
        `El campo “${name}” ya existe con tipo ${previous.type}; el nuevo flujo requiere ${field.type}. Resuelve la colisión antes de guardar.`,
      );
    if (!previous) nextFields[name] = field;
  }
  const previousFieldOrder = existing.config.fieldOrder ?? [];
  const generatedFieldOrder = generated.config.fieldOrder ?? [];
  const fieldOrder = [
    ...previousFieldOrder,
    ...generatedFieldOrder.filter((name) => !previousFieldOrder.includes(name)),
  ];
  const previousStudio = existing.config.studio ?? {};
  const generatedStudio = generated.config.studio ?? {};
  const nextPage = generatedStudio.requestPage;
  if (!nextPage) return existing;
  const sections = [
    ...(previousStudio.sections ?? []),
    ...(generatedStudio.sections ?? []).filter(
      (section) =>
        !(previousStudio.sections ?? []).some((item) => item.id === section.id),
    ),
  ];
  return {
    ...existing,
    label: existing.label,
    description: existing.description,
    version: existing.version ?? 1,
    config: {
      ...existing.config,
      ...generated.config,
      requestResponseColumnsKnown:
        generated.config.requestResponseColumnsKnown ??
        (nextPage.crud?.responseFields
          ? existing.config.requestResponseColumnsKnown
          : undefined),
      fields: nextFields,
      fieldOrder,
      studio: {
        ...previousStudio,
        ...generatedStudio,
        columns: previousStudio.columns ?? generatedStudio.columns,
        sections,
        screen: previousStudio.screen,
        requestPage: {
          ...nextPage,
          ...previousStudio.requestPage,
          actions: nextPage.actions,
          crud: nextPage.crud,
        },
      },
    },
  };
}
