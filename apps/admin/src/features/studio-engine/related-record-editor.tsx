import { useMessages } from "@/i18n/core";
import { recordsMessages } from "@/i18n/locales/records";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import isEqual from "lodash/isEqual";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { IFieldProps } from "@form-eng/core";
import {
  fieldEntries,
  R2_ATTACHMENT_TYPE,
  type StudioObject,
} from "@savia/studio-shared/metadata";
import type { RelatedRecordChanges } from "@savia/studio-shared/related-records";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RelatedRecordSubform } from "./related-record-subform";
import DynamicForm from "./dynamic-form";
import {
  CollectionRelationPicker,
  isRelationReadUnavailable,
  readAvailableRelationRecord,
  readRelationRecord,
} from "./collection-relation-picker";
import { relationRecordLabel } from "./relation-record-label";
import { getStudioRuntime } from "./runtime";
import { api } from "./api";

type Row = RelatedRecordChanges["rows"][number];
const PAGE_SIZE = 10;
export function relatedRows(value: unknown, clean = true): Row[] {
  return Array.isArray(value)
    ? value.map((row) =>
        typeof row === "string"
          ? { id: row }
          : clean
            ? (Object.fromEntries(
                Object.entries(row as object).filter(
                  ([key]) => key !== "__errors",
                ),
              ) as Row)
            : (row as Row),
      )
    : value
      ? [{ id: String(value) }]
      : [];
}
/** All mutations here are form values; only the parent's save may persist them. */
export function RelatedRecordEditor(props: IFieldProps) {
  const t = useMessages(recordsMessages);

  const inputPrefix = useId();
  const runtime = getStudioRuntime();
  const client = useQueryClient();
  const target = String(props.config?.collectionRelationTarget ?? "");
  const multiple = !!props.config?.multiple;
  const allowCreate =
    !props.readOnly && props.config?.relationAllowCreate !== false;
  const allowEdit =
    !props.readOnly && props.config?.relationAllowEdit !== false;
  const allowLink =
    !props.readOnly && props.config?.relationAllowLink !== false;
  const allowUnlink =
    !props.readOnly && props.config?.relationAllowUnlink !== false;
  const rows = relatedRows(props.value, false);
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(1);
  const editingSequence = useRef(0);
  const [editing, setEditing] = useState<{
    key: number;
    row: string | number | null;
    values: Record<string, unknown>;
    rowData?: Record<string, unknown>;
  } | null>(null);
  const [error, setError] = useState("");
  const [pendingEdit, setPendingEdit] = useState<{
    id: string;
    controller: AbortController;
  } | null>(null);
  const latestRows = useRef(rows);
  // The parent can replace draft rows with IDs after a successful bundle save.
  const editingDraftIndex =
    typeof editing?.row === "number" ? editing.row : undefined;
  const editingDraftRow =
    editingDraftIndex === undefined ? undefined : rows[editingDraftIndex];
  const editingDraftReplaced =
    editingDraftIndex !== undefined &&
    (!editingDraftRow ||
      !!editingDraftRow.id ||
      !isEqual(editingDraftRow.data ?? {}, editing?.rowData ?? {}));
  useLayoutEffect(() => {
    latestRows.current = rows;
    if (editingDraftReplaced) setEditing(null);
  }, [rows, editingDraftReplaced]);
  useLayoutEffect(
    () => () => pendingEdit?.controller.abort(),
    [
      pendingEdit,
      allowEdit,
      props.fieldName,
      runtime.apiBasePath,
      runtime.tenantId,
      target,
    ],
  );
  const activePage = Math.min(
    page,
    Math.max(1, Math.ceil(rows.length / PAGE_SIZE)),
  );
  const visibleRows = rows.slice(
    (activePage - 1) * PAGE_SIZE,
    activePage * PAGE_SIZE,
  );
  const schema = useQuery({
    queryKey: ["related-object", runtime.apiBasePath, runtime.tenantId, target],
    enabled: expanded && !!target,
    queryFn: () =>
      api<{ data: StudioObject }>(`/objects/${encodeURIComponent(target)}`),
  });
  const editingId = typeof editing?.row === "string" ? editing.row : undefined;
  const visibleIds = expanded
    ? visibleRows.flatMap(({ id }) => (id ? [id] : []))
    : [];
  const ids = [...new Set(editingId ? [...visibleIds, editingId] : visibleIds)];
  const detailScope = [
    "related-record",
    runtime.apiBasePath,
    runtime.tenantId,
    target,
  ] as const;
  const details = useQueries({
    queries: ids.map((id) => ({
      queryKey: [...detailScope, id],
      enabled: !!target,
      queryFn: ({ signal }) => readAvailableRelationRecord(target, id, signal),
    })),
  });
  const records = new Map(ids.map((id, index) => [id, details[index].data]));
  const editingUnavailable =
    editingId !== undefined && records.get(editingId) === null;
  const failedDetails = details.filter(
    ({ error, data }) => error || data === null,
  );
  const detailError = failedDetails.find(({ error }) => error)?.error;
  function retryReads() {
    if (schema.error) void schema.refetch();
    for (const result of failedDetails) void result.refetch();
    setError("");
  }
  const childObject = useMemo(() => {
    if (!schema.data) return undefined;
    const source = schema.data.data;
    const configured = props.config?.relationFields as string[] | undefined;
    // Retain schema values for dependencies; hide optional unselected fields and
    // exclude them from patches while keeping required fields available.
    const order = [
      ...(configured ?? []),
      ...fieldEntries(source).map(([name]) => name),
    ].filter(
      (name, index, all) =>
        all.indexOf(name) === index && source.config.fields[name],
    );
    return {
      ...source,
      config: {
        ...source.config,
        fieldOrder: order,
        studio: {
          ...source.config.studio,
          wizard: undefined,
          collection: undefined,
          business: undefined,
        },
        fields: Object.fromEntries(
          Object.entries(source.config.fields).map(([name, originalField]) => {
            const field: typeof originalField = {
              ...originalField,
              config: {
                ...originalField.config,
                inputId: `${inputPrefix}-${name}`,
              },
            };
            const unsupported =
              field.type === R2_ATTACHMENT_TYPE ||
              !!field.config?.relation ||
              !!field.config?.collectionRelation;
            return [
              name,
              unsupported
                ? {
                    ...field,
                    hidden: true,
                    readOnly: true,
                    config: {
                      ...field.config,
                      relationPresentation: undefined,
                      collectionRelationTarget: undefined,
                    },
                  }
                : configured &&
                    !configured.includes(name) &&
                    !field.required &&
                    !field.config?.requiredWhen
                  ? { ...field, hidden: true, readOnly: true }
                  : field,
            ];
          }),
        ),
      },
    } as StudioObject;
  }, [schema.data, props.config?.relationFields, inputPrefix]);
  function change(next: Row[]) {
    if (props.readOnly) return;
    if (next.length > 100 || (!multiple && next.length > 1)) {
      setError(
        multiple
          ? t("Máximo 100 registros relacionados por formulario.")
          : t(
              "Esta relación admite un solo registro. Desvincula el actual para reemplazarlo.",
            ),
      );
      return;
    }
    setError("");
    props.setFieldValue?.(props.fieldName!, next);
  }
  function openEditor(
    row: Row,
    selection: string | number,
    original: Record<string, unknown> = {},
  ) {
    setEditing({
      key: ++editingSequence.current,
      row: selection,
      values: {
        ...original,
        ...row.data,
        ...(row.id
          ? { id: row.id, _version: row.version ?? original._version }
          : {}),
      },
      ...(!row.id && { rowData: row.data ?? {} }),
    });
  }
  async function edit(index: number) {
    const row = rows[index];
    if (
      !row ||
      (row.id ? !allowEdit || records.get(row.id) === null : !allowCreate)
    )
      return;
    setError("");
    if (!row.id) {
      openEditor(row, index);
      return;
    }
    const { id } = row;
    const controller = new AbortController();
    const pending = { id, controller };
    const { signal } = controller;
    setPendingEdit(pending);
    try {
      const original = await readRelationRecord(target, id, signal);
      if (signal.aborted) return;
      const current = latestRows.current.find(
        (candidate) => candidate.id === id,
      );
      // Retain the version associated with staged edits so concurrent changes conflict.
      if (current) openEditor(current, id, original);
    } catch (cause) {
      if (signal.aborted) return;
      if (isRelationReadUnavailable(cause)) {
        const queryKey = [...detailScope, id];
        await client.cancelQueries({ queryKey, exact: true });
        if (signal.aborted) return;
        client.setQueryData(queryKey, null);
      }
      setError((cause as Error).message);
    } finally {
      setPendingEdit((current) => (current === pending ? null : current));
    }
  }
  function stage(data: Record<string, unknown>, errors?: string[]) {
    if (!editing || !childObject || editingUnavailable || editingDraftReplaced)
      return;
    const selection = editing.row;
    const index =
      typeof selection === "string"
        ? rows.findIndex(({ id }) => id === selection)
        : selection;
    if (index === -1 || !(editingId ? allowEdit : allowCreate)) return;
    const writable = Object.fromEntries(
      Object.entries(data).filter(([name]) => {
        const field = childObject.config.fields[name];
        return (
          field &&
          !field.readOnly &&
          !field.config?.formula &&
          field.type !== R2_ATTACHMENT_TYPE &&
          !field.config?.relation &&
          !field.config?.collectionRelation
        );
      }),
    );
    const row: Row & { __errors?: string[] } = editingId
      ? {
          id: editingId,
          version: Number(editing.values._version),
          data: writable,
        }
      : { data: writable };
    if (errors?.length) row.__errors = errors;
    if (index === null) {
      change([...rows, row]);
      setEditing({ ...editing, row: rows.length, rowData: writable });
    } else {
      change(
        rows.map((current, position) => (position === index ? row : current)),
      );
      if (!editingId) setEditing({ ...editing, rowData: writable });
    }
  }
  const columns = childObject
    ? (
        (props.config?.relationFields as string[] | undefined) ??
        fieldEntries(childObject)
          .filter(([, field]) => !field.hidden)
          .map(([name]) => name)
      )
        .filter(
          (name) =>
            childObject.config.fields[name] &&
            !childObject.config.fields[name].hidden,
        )
        .slice(0, 6)
    : [];
  const isSubform = props.config?.relationPresentation === "subform";
  const editor = editing && childObject && (
    <>
      {editingUnavailable && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span>{t("Registro no disponible")}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={retryReads}
          >
            {t("Reintentar")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setEditing(null)}
          >
            {t("Cerrar")}
          </Button>
        </div>
      )}
      <div hidden={editingUnavailable} inert={editingUnavailable || undefined}>
        {isSubform ? (
          <RelatedRecordSubform
            key={editing.key}
            object={childObject}
            values={editing.values}
            onChange={stage}
            onClose={() => setEditing(null)}
          />
        ) : (
          <DynamicForm
            key={editing.key}
            object={childObject}
            values={editing.values}
            submitLabel="Aplicar al formulario"
            onCancel={() => setEditing(null)}
            onSave={async (data) => {
              if (editingUnavailable) return;
              stage(data);
              setEditing(null);
            }}
          />
        )}
      </div>
    </>
  );
  return (
    <div className="min-w-0 space-y-3">
      <Button
        type="button"
        variant="outline"
        aria-expanded={expanded}
        aria-controls={`${props.fieldName}-related`}
        className="w-full justify-between"
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? t("Ocultar registros") : t("Mostrar registros")}
        <span>{rows.length}</span>
      </Button>
      {expanded && (
        <div id={`${props.fieldName}-related`} className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t(
              "Los cambios se guardan con el formulario principal. Desvincular conserva el registro original.",
            )}
          </p>
          {schema.isPending && <p role="status">{t("Cargando campos…")}</p>}
          {(schema.error || failedDetails.length > 0 || error) && (
            <p role="alert" className="text-sm text-destructive">
              {schema.error?.message ??
                detailError?.message ??
                (error || t("No se pudo cargar el registro. Reintenta."))}{" "}
              <Button type="button" variant="ghost" onClick={retryReads}>
                {t("Reintentar")}
              </Button>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={
                !allowCreate ||
                !!editing ||
                !!pendingEdit ||
                !childObject ||
                rows.length >= 100 ||
                (!multiple && rows.length > 0)
              }
              onClick={() =>
                setEditing({
                  key: ++editingSequence.current,
                  row: null,
                  values: {},
                })
              }
            >
              {t("Crear relacionado")}
            </Button>
          </div>
          <span
            id={`${props.fieldName}-link_label`}
            className="block text-sm font-medium"
          >
            {t("Vincular existente")}
          </span>
          <CollectionRelationPicker
            {...props}
            fieldName={`${props.fieldName}-link`}
            config={{ ...props.config, multiple: true }}
            readOnly={!allowLink || (!multiple && rows.length > 0)}
            value={[]}
            setFieldValue={(_field, value) => {
              const ids = (Array.isArray(value) ? value : []).map(String);
              // The picker only links. Unlinking is an explicit action on each row below.
              change([
                ...rows,
                ...ids
                  .filter((id) => !rows.some((row) => row.id === id))
                  .map((id) => ({ id })),
              ]);
            }}
          />
          {!rows.length && (
            <p className="py-3 text-sm text-muted-foreground">
              {t(
                "Sin registros relacionados. Crea uno o vincula uno existente.",
              )}
            </p>
          )}
          {!!rows.length && (
            <div className="max-w-full overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">
                  {t("Registros relacionados")}
                </caption>
                <thead>
                  <tr className="border-b">
                    <th scope="col" className="px-2 py-2 text-left">
                      {t("Registro")}
                    </th>
                    {props.config?.relationPresentation === "table" &&
                      columns.map((name) => (
                        <th
                          key={name}
                          scope="col"
                          className="px-2 py-2 text-left"
                        >
                          {childObject!.config.fields[name].label}
                        </th>
                      ))}
                    <th scope="col" className="px-2 py-2 text-right">
                      {t("Acciones")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row, offset) => {
                    const index = (activePage - 1) * PAGE_SIZE + offset;
                    const record = row.id ? records.get(row.id) : undefined;
                    const unavailable = record === null;
                    const data = unavailable
                      ? {}
                      : {
                          ...record,
                          ...row.data,
                        };
                    const name = unavailable
                      ? `${t("Registro no disponible")} (${row.id})`
                      : relationRecordLabel(
                          {
                            ...data,
                            id: row.id ?? t("Nuevo %{p0}", { p0: index + 1 }),
                          },
                          props.config?.relationDisplayField as
                            string | undefined,
                        );
                    return (
                      <tr key={row.id ?? `new-${index}`} className="border-b">
                        <th
                          scope="row"
                          className="px-2 py-2 text-left font-normal"
                        >
                          {name}
                          {row.data && (
                            <span className="block text-xs text-muted-foreground">
                              {row.id
                                ? t("Editado · sin guardar")
                                : t("Nuevo · sin guardar")}
                            </span>
                          )}
                        </th>
                        {props.config?.relationPresentation === "table" &&
                          columns.map((field) => (
                            <td
                              key={field}
                              className="max-w-48 truncate px-2 py-2"
                            >
                              {String(data[field] ?? "—")}
                            </td>
                          ))}
                        <td className="px-2 py-2">
                          <div className="flex justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={
                                !(row.id ? allowEdit : allowCreate) ||
                                unavailable ||
                                !!pendingEdit ||
                                !childObject
                              }
                              aria-label={t("Editar %{p0}", { p0: name })}
                              onClick={() => void edit(index)}
                            >
                              {t("Editar")}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={!allowUnlink}
                              aria-label={t("Desvincular %{p0}", { p0: name })}
                              onClick={() => {
                                if (pendingEdit && pendingEdit.id === row.id) {
                                  pendingEdit.controller.abort();
                                  setPendingEdit(null);
                                }
                                setEditing(null);
                                change(
                                  rows.filter(
                                    (_, position) => position !== index,
                                  ),
                                );
                              }}
                            >
                              {t("Desvincular")}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > PAGE_SIZE && (
            <nav
              aria-label={t("Páginas de registros relacionados")}
              className="flex items-center justify-between"
            >
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={activePage === 1}
                onClick={() => setPage(activePage - 1)}
              >
                {t("Anterior")}
              </Button>
              <span className="text-sm">
                {t("Página")} {activePage} {t("de")}{" "}
                {Math.ceil(rows.length / PAGE_SIZE)}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={activePage * PAGE_SIZE >= rows.length}
                onClick={() => setPage(activePage + 1)}
              >
                {t("Siguiente")}
              </Button>
            </nav>
          )}
        </div>
      )}
      {isSubform && editor}
      <Dialog
        open={!!editing && !isSubform}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <DialogContent
          className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl"
          onClick={(event) => event.stopPropagation()}
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {editing?.row === null
                ? t("Crear relacionado")
                : t("Editar relacionado")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "Aplica los cambios y guarda el formulario principal para confirmarlos. Las relaciones anidadas y los archivos se editan desde el registro original.",
              )}
            </DialogDescription>
          </DialogHeader>
          {!isSubform && editor}
        </DialogContent>
      </Dialog>
    </div>
  );
}
