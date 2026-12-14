import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  DataProviderContext,
  type DataProvider,
  type GetListParams,
} from "ra-core";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import { automationMessages } from "@/i18n/locales/automation";
import { recordsMessages } from "@/i18n/locales/records";
import {
  fieldEntries,
  isDrawerSurface,
  recordSurface,
  type StudioObject,
  type StudioRecord,
} from "@savia/studio-shared/metadata";
import {
  requestCrudRows,
  type RequestAction,
  type RequestCrudConfig,
  type RequestPageConfig,
} from "@savia/studio-shared/request-page";
import { evaluateCondition, type Condition } from "@savia/studio-shared/rules";
import { dataProvider } from "./api";
import DynamicForm from "./dynamic-form";
import { Modal } from "./record-editor-surface";
import Records from "./records";
import type { RecordsFilters } from "./records-filters-panel";
import { executeRequestPageAction } from "./request-page-api";
import { getStudioRuntime } from "./runtime";

type ResponseRow = Record<string, unknown>;

export default function RequestCrudPage({
  object,
  config,
  onOpenRecord,
}: {
  object: StudioObject;
  config: RequestPageConfig & { crud: RequestCrudConfig };
  onOpenRecord?: (record: StudioRecord) => void;
}) {
  const t = useMessages(automationMessages);
  const tr = useMessages(recordsMessages);
  const locale = intlLocale(useAppLocale());
  const client = useQueryClient();
  const { actions, crud } = config;
  const runtime = getStudioRuntime();
  const tenantId = runtime.tenantId;
  const sessionGeneration = runtime.sessionGeneration;
  const listAction = actions.find((action) => action.id === crud.list);
  const createAction = actions.find((action) => action.id === crud.create);
  const updateAction = actions.find((action) => action.id === crud.update);
  const deleteAction = actions.find((action) => action.id === crud.delete);
  const [editor, setEditor] = useState<
    | { record: StudioRecord; values: ResponseRow }
    | { record?: undefined; values: ResponseRow }
    | null
  >(null);
  const [listDraft, setListDraft] = useState<ResponseRow>({});
  const [listInputs, setListInputs] = useState<ResponseRow>({});
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const writeAction = editor?.record ? updateAction : createAction;
  const listFields = Object.entries(listAction?.input ?? {}).filter(
    ([, field]) =>
      field !== crud.idField && Object.hasOwn(object.config.fields, field),
  );
  const listObject = useMemo(() => {
    const fields = fieldEntries(object).filter(
      ([name, field]) =>
        field.config?.requestListHidden !== true &&
        (object.config.requestResponseColumnsKnown !== true ||
          Object.hasOwn(crud.responseFields ?? {}, name)),
    );
    return {
      ...object,
      config: {
        ...object.config,
        fields: Object.fromEntries(fields),
        fieldOrder: fields.map(([name]) => name),
      },
    };
  }, [object, crud.responseFields]);

  const formObject = useMemo(() => {
    const writable = new Set(Object.values(writeAction?.input ?? {}));
    writable.delete(crud.idField);
    const fields = fieldEntries(object).filter(([name]) => writable.has(name));
    return {
      ...object,
      config: {
        ...object.config,
        fields: Object.fromEntries(fields),
        fieldOrder: fields.map(([name]) => name),
      },
    };
  }, [object, writeAction, crud.idField]);

  const sourcePrefix = ["request-crud-source", tenantId, object.name];
  const sourceKey = [
    ...sourcePrefix,
    listAction,
    crud.rowIdKey,
    crud.rowsPointer,
    listInputs,
  ];
  const cacheKey = JSON.stringify(sourceKey);

  async function run(action: RequestAction, values: ResponseRow) {
    const currentRuntime = getStudioRuntime();
    if (
      currentRuntime.tenantId !== tenantId ||
      currentRuntime.sessionGeneration !== sessionGeneration
    )
      throw new Error(t("El espacio activo cambió."));
    const result = await executeRequestPageAction(
      object.name,
      action,
      values,
      "live",
    );
    if (result.status !== "complete" || result.result?.status !== "success") {
      const details = [
        result.error,
        ...(result.result?.errors ?? []).map((item) => item.message),
      ]
        .filter(Boolean)
        .join("\n");
      throw new Error(
        details || t("No se pudo completar la operación. Intenta de nuevo."),
      );
    }
    return result.result.data;
  }

  function loadRows() {
    return client.fetchQuery({
      queryKey: sourceKey,
      staleTime: 30_000,
      retry: false,
      queryFn: async () => {
        if (!listAction)
          throw new Error(t("La lista no devolvió registros válidos."));
        const raw = await run(listAction, mapValues(listAction, listInputs));
        // The request endpoint already extracts the configured array.
        return requestCrudRows(raw, { ...crud, rowsPointer: "" });
      },
    });
  }

  const fieldKeys = new Map(
    [listAction, deleteAction, createAction, updateAction].flatMap((action) =>
      Object.entries(action?.input ?? {}).map(
        ([key, field]) => [field, key] as const,
      ),
    ),
  );
  function responseValue(row: ResponseRow, field: string, fallback?: string) {
    const key = crud.responseFields?.[field];
    if (typeof key === "string")
      return Object.hasOwn(row, key) ? row[key] : undefined;
    if (Object.hasOwn(row, field)) return row[field];
    return fallback !== undefined && Object.hasOwn(row, fallback)
      ? row[fallback]
      : undefined;
  }

  async function getRequestList(_resource: string, params: GetListParams) {
    const source = await loadRows();
    const fields = fieldEntries(listObject);
    const records = source.map((row): StudioRecord => ({
      ...Object.fromEntries(
        fields.map(([name]) => [
          name,
          responseValue(row, name, fieldKeys.get(name)),
        ]),
      ),
      id: String(row[crud.rowIdKey]),
      created_at: typeof row.created_at === "string" ? row.created_at : "",
      updated_at: typeof row.updated_at === "string" ? row.updated_at : "",
    }));
    const result = applyRecordQuery(
      records,
      params,
      fields.map(([name]) => name),
      locale,
    );
    const { page, perPage } = params.pagination ?? { page: 1, perPage: 25 };
    const start = (page - 1) * perPage;
    return { data: result.slice(start, start + perPage), total: result.length };
  }

  const provider: DataProvider = {
    ...dataProvider,
    getList: ((resource: string, params: GetListParams) =>
      resource === object.name
        ? getRequestList(resource, params)
        : dataProvider.getList(resource, params)) as DataProvider["getList"],
  };
  // Use the same provider row for the editor and delete, even when its raw ID is numeric.
  async function openEdit(record: StudioRecord) {
    if (!updateAction || writing.current) return;
    try {
      const rows = await loadRows();
      const row = rows.find(
        (entry) => String(entry[crud.rowIdKey]) === record.id,
      );
      if (!row)
        throw new Error(
          t("Selecciona un registro con un identificador válido."),
        );
      const values = Object.fromEntries(
        Object.entries(updateAction.input)
          .filter(([, field]) => field !== crud.idField)
          .map(([key, field]) => [field, responseValue(row, field, key)]),
      );
      values[crud.idField] = row[crud.rowIdKey];
      setEditor({ record, values });
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function write(action: RequestAction, values: ResponseRow) {
    if (writing.current) throw new Error(t("Guardando…"));
    writing.current = true;
    setBusy(true);
    try {
      await run(action, values);
      await client.invalidateQueries({
        queryKey: sourcePrefix,
        refetchType: "none",
      });
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  async function save(data: ResponseRow) {
    if (!editor || !writeAction || writing.current) return;
    const values = mapValues(writeAction, data);
    if (editor.record) values[crud.idField] = editor.values[crud.idField];
    await write(writeAction, values);
    const currentRuntime = getStudioRuntime();
    if (
      currentRuntime.tenantId !== tenantId ||
      currentRuntime.sessionGeneration !== sessionGeneration
    )
      return;
    setEditor(null);
    toast.success(
      editor.record ? t("Cambios guardados") : t("Registro creado"),
    );
    await client.invalidateQueries({ queryKey: [object.name, "getList"] });
  }

  async function deleteRecord(record: StudioRecord) {
    if (!deleteAction) return;
    const rows = await loadRows();
    const row = rows.find(
      (entry) => String(entry[crud.rowIdKey]) === record.id,
    );
    if (!row)
      throw new Error(t("Selecciona un registro con un identificador válido."));
    const values = Object.fromEntries(
      Object.entries(deleteAction.input).map(([key, field]) => [
        field,
        field === crud.idField
          ? row[crud.rowIdKey]
          : responseValue(row, field, key),
      ]),
    );
    await write(deleteAction, values);
    // The standard delete confirmation refetches the active list.
    await client.invalidateQueries({
      queryKey: [object.name, "getList"],
      refetchType: "none",
    });
  }

  const surface = recordSurface(object, editor?.record ? "edit" : "create");
  const closeEditor = () => {
    if (!writing.current) setEditor(null);
  };
  const editorView = editor && (
    <Modal
      page={surface === "page"}
      drawer={isDrawerSurface(surface)}
      drawerLong={surface === "drawer-long"}
      saving={busy}
      conversational={Boolean(
        formObject.config.studio?.wizard?.enabled &&
        formObject.config.studio.wizard.presentation !== "steps",
      )}
      title={`${editor.record ? t("Editar registro") : t("Nuevo registro")} · ${object.label}`}
      description={
        editor.record
          ? t("Edita los datos y guarda tus cambios.")
          : t("Completa los datos. Los campos con * son obligatorios.")
      }
      onClose={closeEditor}
    >
      <DynamicForm
        key={editor.record?.id ?? "new"}
        object={formObject}
        values={editor.values}
        onSave={save}
        onCancel={surface === "page" ? undefined : closeEditor}
      />
    </Modal>
  );
  if (editor && surface === "page") return editorView;

  return (
    <DataProviderContext.Provider value={provider}>
      <div className="page-heading">
        <div>
          <h1>{object.label}</h1>
          {object.description && <p>{object.description}</p>}
        </div>
        <div className="heading-actions">
          <Button
            type="button"
            onClick={() => setEditor({ values: {} })}
            disabled={busy || !createAction}
          >
            <Plus size={17} aria-hidden="true" />
            {t("Nuevo")}
          </Button>
        </div>
      </div>
      {listFields.length > 0 && (
        <form
          className="mb-3 flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (JSON.stringify(listDraft) !== JSON.stringify(listInputs)) {
              setListInputs(listDraft);
            } else {
              void client
                .invalidateQueries({ queryKey: sourceKey, refetchType: "none" })
                .then(() =>
                  client.invalidateQueries({
                    queryKey: [object.name, "getList"],
                  }),
                );
            }
          }}
        >
          {listFields.map(([key, field]) => (
            <label className="grid min-w-0 gap-1 text-sm" key={key}>
              {object.config.fields[field]?.label ?? field}
              <Input
                value={String(listDraft[field] ?? "")}
                onChange={(event) =>
                  setListDraft((previous) => ({
                    ...previous,
                    [field]: event.target.value,
                  }))
                }
              />
            </label>
          ))}
          <Button type="submit" variant="outline" disabled={busy}>
            {tr("Buscar…")}
          </Button>
        </form>
      )}
      <Records
        object={listObject}
        onOpen={onOpenRecord ?? openEdit}
        requestSource={{ cacheKey, editRecord: openEdit, deleteRecord }}
      />
      {editorView}
    </DataProviderContext.Provider>
  );
}

function applyRecordQuery(
  records: StudioRecord[],
  params: GetListParams,
  fields: string[],
  locale: string,
) {
  const filter = params.filter ?? {};
  const filters: RecordsFilters =
    typeof filter.filters === "string"
      ? JSON.parse(filter.filters)
      : { logic: "and", conditions: [] };
  const query = String(filter.q ?? "")
    .trim()
    .toLocaleLowerCase(locale);
  const searchFields = fields.includes(filter.searchField)
    ? [filter.searchField as string]
    : fields;
  const text = (value: unknown) =>
    String(value ?? "").toLocaleLowerCase(locale);
  const filtered = records.filter((row) => {
    if (
      query &&
      !searchFields.some((field) => text(row[field]).includes(query))
    )
      return false;
    if (!filters.conditions.length) return true;
    const matches = (condition: RecordsFilters["conditions"][number]) => {
      if (!fields.includes(condition.field)) return false;
      if (condition.op === "startsWith")
        return text(row[condition.field]).startsWith(text(condition.value));
      if (condition.op === "endsWith")
        return text(row[condition.field]).endsWith(text(condition.value));
      return evaluateCondition(condition as Condition, row);
    };
    return filters.logic === "or"
      ? filters.conditions.some(matches)
      : filters.conditions.every(matches);
  });
  const { field, order } = params.sort ?? { field: "id", order: "ASC" };
  const collator = new Intl.Collator(locale, {
    numeric: true,
    sensitivity: "base",
  });
  return filtered.sort((left, right) => {
    const compared = collator.compare(
      String(left[field] ?? ""),
      String(right[field] ?? ""),
    );
    return (
      (order === "DESC" ? -compared : compared) ||
      collator.compare(left.id, right.id)
    );
  });
}

function mapValues(action: RequestAction, fields: ResponseRow) {
  return Object.fromEntries(
    Object.values(action.input).map((field) => [field, fields[field]]),
  );
}
