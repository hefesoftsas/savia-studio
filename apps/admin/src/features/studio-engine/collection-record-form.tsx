import { useMessages } from "@/i18n/core";
import { recordsMessages } from "@/i18n/locales/records";
import { isDatabaseKind } from "@savia/studio-shared/database-sources";
import { usesNativeRecordStorage } from "@savia/studio-shared/record-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { StudioRecord } from "@savia/studio-shared/metadata";
import type {
  RelationDefinition,
  RecordRelationGroup,
} from "@savia/studio-shared/relations";
import DynamicForm, { type DynamicFormProps } from "./dynamic-form";
import { api } from "./api";
import { getStudioRuntime } from "./runtime";
import type {
  RelatedRecordBundleReceipt,
  RelatedRecordChanges,
} from "@savia/studio-shared/related-records";
import { relatedRows } from "./related-record-editor";
import { createRelatedRecordDraft } from "./related-record-drafts";
import { Button } from "@/components/ui/button";
import { isTenantApiBasePath } from "@/features/studio/studio-navigation";
import { UnconfirmedBundleSaveError } from "./save-related-records";

type Selections = Record<string, string[]>;
type DraftSnapshot = {
  values: Record<string, unknown>;
  previous?: StudioRecord;
  previousIds: Selections;
  idempotencyKey: string;
};
type PendingBundleReceipt = {
  controller: AbortController;
  receive: (receipt: RelatedRecordBundleReceipt) => void;
  lookup?: () => Promise<RelatedRecordBundleReceipt>;
  unconfirmedInput?: string;
};
const enc = encodeURIComponent;

export default function CollectionRecordForm(props: DynamicFormProps) {
  const runtime = getStudioRuntime();
  if (isDatabaseKind(props.object.config.studio?.collection?.kind))
    return <DatabaseRecordForm {...props} />;
  // Only explicitly bound fields consume the server's relation definitions.
  // A plain native form must also open on its first visit while offline.
  if (
    !isTenantApiBasePath(runtime.apiBasePath) ||
    (usesNativeRecordStorage(props.object) &&
      !props.object.config.studio?.requestPage &&
      !Object.values(props.object.config.fields).some(
        (field) => field.config?.collectionRelation,
      ))
  )
    return <DynamicForm {...props} />;
  return (
    <ManualRelationsForm
      key={`${runtime.localWorkspace?.scope ?? ""}:${runtime.apiBasePath}:${props.object.name}:${props.values?.id ?? "new"}`}
      {...props}
    />
  );
}

function DatabaseRecordForm(props: DynamicFormProps) {
  const t = useMessages(recordsMessages);

  const binding = props.object.config.studio!.collection!;
  const metadata = binding.databaseMetadata;
  const editing = Boolean(props.values?.id);
  const values = Object.fromEntries(
    Object.entries(props.values ?? {}).map(([name, value]) => [
      name,
      metadata?.fields.find((f) => f.name === name)?.valueType === "json" &&
      value != null
        ? JSON.stringify(value)
        : value,
    ]),
  );
  const optionalBoolean = (name: string) =>
    !editing &&
    metadata?.fields.some(
      (f) =>
        f.name === name &&
        f.valueType === "boolean" &&
        (f.nullable || f.hasDefault),
    );
  const object = {
    ...props.object,
    config: {
      ...props.object.config,
      fields: Object.fromEntries(
        Object.entries(props.object.config.fields).map(([name, field]) => [
          name,
          {
            ...field,
            ...(optionalBoolean(name)
              ? {
                  type: "Dropdown",
                  defaultValue: "",
                  options: [
                    { value: "true", label: t("Sí") },
                    { value: "false", label: t("No") },
                  ],
                  description: t(
                    "Deja sin seleccionar para usar el valor predeterminado de la base de datos.",
                  ),
                }
              : {}),
            readOnly: field.readOnly || (editing && name === binding.idColumn),
          },
        ]),
      ),
    },
  };
  return (
    <DynamicForm
      {...props}
      object={object}
      values={values}
      onSave={async (data, previous) => {
        const filtered = Object.fromEntries(
          Object.entries(data).filter(([name, value]) => {
            const native = metadata?.fields.find((f) => f.name === name);
            if (
              !object.config.fields[name] ||
              object.config.fields[name].readOnly ||
              native?.generated ||
              (native && !native.writable)
            )
              return false;
            if (editing) {
              const original = values[name] ?? "";
              return JSON.stringify(value ?? "") !== JSON.stringify(original);
            }
            if (optionalBoolean(name) && value == null) return false;
            return (
              value !== undefined &&
              !(
                value === "" &&
                (!native || native.nullable || native.hasDefault)
              )
            );
          }),
        );
        if (editing && !Object.keys(filtered).length) return;
        return props.onSave(
          Object.fromEntries(
            Object.entries(filtered).map(([name, value]) => [
              name,
              optionalBoolean(name) && (value === "true" || value === "false")
                ? value === "true"
                : value,
            ]),
          ),
          previous,
        );
      }}
    />
  );
}

function ManualRelationsForm(props: DynamicFormProps) {
  const t = useMessages(recordsMessages);

  const runtime = getStudioRuntime();
  const client = useQueryClient();
  const object = props.object.name;
  const recordId = String(props.values?.id ?? "");
  const [initialValues, setInitialValues] = useState<Record<string, unknown>>(
    {},
  );
  const [initialized, setInitialized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState("");
  const [restored, setRestored] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [relationEditingLocked, setRelationEditingLocked] = useState(false);
  const [formGeneration, setFormGeneration] = useState(0);
  const draft = useRef<
    ReturnType<typeof createRelatedRecordDraft<DraftSnapshot>> | undefined
  >(undefined);
  const snapshot = useRef<DraftSnapshot | undefined>(undefined);
  const fresh = useRef<DraftSnapshot | undefined>(undefined);
  const initialSnapshot = useRef<DraftSnapshot | undefined>(undefined);
  const initialObservedValues = useRef<string | undefined>(undefined);
  const restoredDraft = useRef(false);
  const saveAttempted = useRef(false);
  const confirmed = useRef(false);
  const pendingReceipt = useRef<PendingBundleReceipt | undefined>(undefined);
  const recoveredWrite = useRef<
    { record: StudioRecord; parent: string } | undefined
  >(undefined);
  const initializedRef = useRef(false);
  useEffect(
    () => () => {
      pendingReceipt.current?.controller.abort();
      void draft.current?.close();
    },
    [],
  );
  const persisted = useRef<Selections>({});
  const savedRecord = useRef<StudioRecord | undefined>(undefined);
  const definitions = useQuery({
    queryKey: ["collection-relations", runtime.apiBasePath, runtime.tenantId],
    queryFn: () => api<{ data: RelationDefinition[] }>("/collection-relations"),
  });
  const bindings = useMemo(
    () =>
      Object.entries(props.object.config.fields).flatMap(
        ([field, definition]) => {
          const relation = definitions.data?.data.find(
            (r) =>
              r.id === definition.config?.collectionRelation &&
              r.storage === "local" &&
              (r.sourceObject === object || r.targetObject === object),
          );
          if (!relation) return [];
          const outgoing = relation.sourceObject === object;
          return [
            {
              field,
              relation,
              other: outgoing ? relation.targetObject : relation.sourceObject,
              multiple:
                relation.cardinality === "many-to-many" ||
                (outgoing && relation.cardinality === "one-to-many"),
              displayField: outgoing
                ? relation.targetDisplayField
                : relation.sourceDisplayField,
            },
          ];
        },
      ),
    [props.object, definitions.data, object],
  );
  const relations = bindings.map((binding) => binding.relation);
  const bundled = bindings.some((binding) =>
    ["subform", "table"].includes(
      String(
        props.object.config.fields[binding.field].config?.relationPresentation,
      ),
    ),
  );
  const formObject = useMemo(
    () => ({
      ...props.object,
      config: {
        ...props.object.config,
        fields: Object.fromEntries(
          Object.entries(props.object.config.fields).map(
            ([field, definition]) => {
              const binding = bindings.find(
                (binding) => binding.field === field,
              );
              return [
                field,
                binding
                  ? {
                      ...definition,
                      type: "Textbox",
                      config: {
                        ...definition.config,
                        multiple: binding.multiple,
                        collectionRelationTarget: binding.other,
                        relationDisplayField: binding.displayField,
                      },
                    }
                  : definition,
              ];
            },
          ),
        ),
      },
    }),
    [props.object, bindings],
  );
  const existing = useQuery({
    queryKey: ["record-link-form", runtime.apiBasePath, object, recordId],
    enabled: !!recordId && definitions.isSuccess && relations.length > 0,
    queryFn: async () => {
      const result: Selections = {};
      for (let page = 1; ; page++) {
        const response = await api<{ data: RecordRelationGroup[] }>(
          `/record-links/${enc(object)}/${enc(recordId)}?page=${page}&perPage=100`,
        );
        const groups = response.data.filter(
          (group) => group.definition.storage === "local",
        );
        if (
          bundled &&
          groups.some(
            (group) =>
              bindings.some(
                (binding) => binding.relation.id === group.definition.id,
              ) && group.total > 100,
          )
        )
          throw new Error(
            t(
              "Esta relación supera el límite de 100 registros. Edita sus vínculos desde la colección.",
            ),
          );
        if (page > 100)
          throw new Error(
            t(
              "No se pudieron cargar todos los vínculos. Reintenta antes de guardar.",
            ),
          );
        for (const group of groups)
          result[group.definition.id] = [
            ...(result[group.definition.id] ?? []),
            ...group.records.map((record) => record.id),
          ];
        if (!groups.some((group) => group.total > page * 100)) break;
      }
      return result;
    },
  });
  const ready =
    definitions.isSuccess &&
    (!recordId || !relations.length || existing.isSuccess);
  useEffect(() => {
    if (!definitions.isSuccess || initializedRef.current) return;
    let cancelled = false;
    const initial = recordId ? (existing.data ?? {}) : {};
    const values = {
      ...props.values,
      ...Object.fromEntries(
        bindings.map((binding) => [
          binding.field,
          ["subform", "table"].includes(
            String(
              props.object.config.fields[binding.field].config
                ?.relationPresentation,
            ),
          )
            ? (initial[binding.relation.id] ?? []).map((id) => ({ id }))
            : binding.multiple
              ? (initial[binding.relation.id] ?? [])
              : (initial[binding.relation.id]?.[0] ?? ""),
        ]),
      ),
    };
    const baseline: DraftSnapshot = {
      values,
      previous: recordId ? (props.values as StudioRecord) : undefined,
      previousIds: initial,
      idempotencyKey: crypto.randomUUID(),
    };
    fresh.current = baseline;
    let handle:
      ReturnType<typeof createRelatedRecordDraft<DraftSnapshot>> | undefined;
    if (bundled && runtime.localWorkspace?.scope && !props.ephemeralDraft) {
      try {
        handle = createRelatedRecordDraft<DraftSnapshot>(
          {
            workspaceScope: runtime.localWorkspace.scope,
            object,
            recordId: recordId || undefined,
          },
          setWarning,
        );
      } catch {
        setWarning(
          t(
            "No se pudo abrir el borrador local. Mantén el formulario abierto para conservar los cambios.",
          ),
        );
      }
    }
    draft.current = handle;
    void (async () => {
      const stored = await handle?.read();
      if (cancelled || (!stored && !ready)) return;
      const next = stored?.value ?? baseline;
      snapshot.current = next;
      // Snapshot the mounted values independently: `save` mutates snapshot.current
      // and the fresh baseline may intentionally be incomplete during restoration.
      initialSnapshot.current = structuredClone(next);
      restoredDraft.current = !!stored;
      persisted.current = next.previousIds;
      setInitialValues(next.values);
      setRestored(!!stored);
      initializedRef.current = true;
      setInitialized(true);
    })();
    return () => {
      cancelled = true;
      if (!initializedRef.current) void handle?.close();
    };
    // Capture the baseline once on readiness. Refetches must not rebase staged versions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, definitions.isSuccess]);
  function observeValues(values: Record<string, unknown>) {
    props.onValuesChange?.(values);
    if (!bundled || !snapshot.current || confirmed.current) return;
    const serialized = JSON.stringify(values);
    if (initialObservedValues.current === undefined) {
      initialObservedValues.current = serialized;
      return;
    }
    if (JSON.stringify(snapshot.current.values) === serialized) return;
    if (
      initialObservedValues.current === serialized &&
      !saveAttempted.current
    ) {
      const initial = initialSnapshot.current;
      if (initial) snapshot.current = structuredClone(initial);
      setDirty(false);
      if (restoredDraft.current) draft.current?.schedule(snapshot.current);
      else void draft.current?.clear();
      return;
    }
    setDirty(true);
    snapshot.current = { ...snapshot.current, values };
    draft.current?.schedule(snapshot.current);
  }
  async function discardDraft() {
    setBusy(true);
    try {
      let next = { ...fresh.current!, idempotencyKey: crypto.randomUUID() };
      if (recordId) {
        await runtime.localWorkspace?.syncNow();
        const response = await api<{ data: StudioRecord }>(
          `/records/${enc(object)}/${enc(recordId)}`,
        );
        const links = await existing.refetch();
        if (links.error) throw links.error;
        if (!response.data?.id)
          throw new Error(t("No se pudo recargar el registro."));
        const previousIds = links.data ?? {};
        next = {
          ...next,
          previous: response.data,
          previousIds,
          values: {
            ...response.data,
            ...Object.fromEntries(
              bindings.map((binding) => [
                binding.field,
                ["subform", "table"].includes(
                  String(
                    props.object.config.fields[binding.field].config
                      ?.relationPresentation,
                  ),
                )
                  ? (previousIds[binding.relation.id] ?? []).map((id) => ({
                      id,
                    }))
                  : binding.multiple
                    ? (previousIds[binding.relation.id] ?? [])
                    : (previousIds[binding.relation.id]?.[0] ?? ""),
              ]),
            ),
          },
        };
      }
      await draft.current?.clear();
      fresh.current = next;
      snapshot.current = next;
      initialSnapshot.current = structuredClone(next);
      initialObservedValues.current = undefined;
      restoredDraft.current = false;
      saveAttempted.current = false;
      persisted.current = next.previousIds;
      confirmed.current = false;
      setInitialValues(next.values);
      setRestored(false);
      setDirty(false);
      setWarning("");
      setFormGeneration((value) => value + 1);
    } catch (error) {
      setWarning(
        error instanceof Error
          ? error.message
          : t("No se pudo recargar el registro. Se conserva el borrador."),
      );
    } finally {
      setBusy(false);
    }
  }
  const error = definitions.error ?? existing.error;
  function refreshRelationQueries() {
    // Persisting the record and its links is the user's save operation. Query
    // refreshes are follow-up work and should not keep the form locked or turn
    // a successful write into an apparent failure.
    void client
      .invalidateQueries({ queryKey: ["record-links"] })
      .catch(() => undefined);
    void client
      .invalidateQueries({ queryKey: ["record-link-form"] })
      .catch(() => undefined);
  }
  const uploadTemporary = props.onUploadTemporaryAttachment;
  async function confirmPendingReceipt(allowUnconfirmedRetry = false) {
    const pending = pendingReceipt.current;
    if (!pending) return false;
    try {
      await runtime.localWorkspace?.syncNow(object, true);
    } catch (error) {
      if (pendingReceipt.current === pending) throw error;
    }
    if (pendingReceipt.current === pending && pending.lookup) {
      try {
        const receipt = await pending.lookup();
        if (pendingReceipt.current === pending) pending.receive(receipt);
      } catch (error) {
        if (
          pendingReceipt.current === pending &&
          pending.unconfirmedInput !== undefined &&
          allowUnconfirmedRetry &&
          (error as { status?: number })?.status === 404
        )
          return false;
        throw error;
      }
    }
    if (pendingReceipt.current)
      throw new Error(
        t(
          "Espera la confirmación de los vínculos antes de guardar los cambios.",
        ),
      );
    return true;
  }
  async function reloadSavedRelations() {
    setBusy(true);
    setWarning("");
    try {
      await confirmPendingReceipt();
    } catch (error) {
      setWarning(
        error instanceof Error
          ? error.message
          : t("No se pudieron guardar las relaciones."),
      );
    } finally {
      setBusy(false);
    }
  }
  const save: DynamicFormProps["onSave"] = async (
    data,
    previous,
    _relations,
    options,
  ) => {
    if (!initialized)
      throw new Error(
        t("Espera a que se carguen las relaciones antes de guardar."),
      );
    setBusy(true);
    let receiptRequest: PendingBundleReceipt | undefined;
    let submittedInput: string | undefined;
    try {
      if (bundled) {
        let submitted = data;
        const boundValues = () =>
          Object.fromEntries(
            bindings.map(({ field }) => [
              field,
              snapshot.current!.values[field],
            ]),
          );
        if (pendingReceipt.current && (await confirmPendingReceipt(true))) {
          // While the receipt was pending, relation inputs could not be edited.
          submitted = {
            ...data,
            ...boundValues(),
          };
        }
        const current = snapshot.current!;
        const completeValues = { ...current.values, ...submitted };
        const groups: RelatedRecordChanges[] = bindings.map((binding) => ({
          relationId: binding.relation.id,
          previousIds: persisted.current[binding.relation.id] ?? [],
          rows: relatedRows(completeValues[binding.field]),
        }));
        if (
          groups.length > 10 ||
          groups.reduce((count, group) => count + group.rows.length, 0) > 100
        )
          throw new Error(
            t(
              "El formulario admite hasta 10 relaciones y 100 registros relacionados en total.",
            ),
          );
        const parent = Object.fromEntries(
          Object.entries(completeValues).filter(
            ([name]) =>
              name in props.object.config.fields &&
              !props.object.config.fields[name].readOnly &&
              !bindings.some((binding) => binding.field === name),
          ),
        );
        const pendingWrite = pendingReceipt.current;
        submittedInput = JSON.stringify({
          parent,
          id: current.previous?.id,
          version: current.previous?._version,
          groups,
          key: current.idempotencyKey,
        });
        if (pendingWrite?.unconfirmedInput !== undefined) {
          if (submittedInput !== pendingWrite.unconfirmedInput)
            throw new Error(
              t(
                "El primer guardado sigue sin confirmarse. Reintenta con los mismos datos o vuelve a comprobar el guardado.",
              ),
            );
          // Reuse the exact request and key, even if the first attempt is still running.
          pendingReceipt.current = undefined;
          pendingWrite.controller.abort();
          setRelationEditingLocked(false);
        }
        const recovered = recoveredWrite.current;
        if (
          recovered &&
          recovered.parent === JSON.stringify(parent) &&
          groups.every(
            ({ rows, previousIds }) =>
              rows.every(
                (row, index) =>
                  row.id === previousIds?.[index] && row.data === undefined,
              ) && rows.length === previousIds?.length,
          )
        ) {
          options?.applySavedRelations?.(recovered.record, boundValues());
          return recovered.record;
        }
        const firstSave = !confirmed.current;
        if (firstSave) {
          current.values = completeValues;
          draft.current?.schedule(current);
          await draft.current?.flush();
        }
        saveAttempted.current = true;
        let saved: StudioRecord | void;
        let receipt: RelatedRecordBundleReceipt | undefined;
        const applySavedRelations = options?.applySavedRelations;
        function useReceipt() {
          const recovering = receiptRequest?.unconfirmedInput !== undefined;
          if (
            !receipt ||
            (!saved && !recovering) ||
            !applySavedRelations ||
            !receiptRequest ||
            receiptRequest !== pendingReceipt.current ||
            receiptRequest.controller.signal.aborted ||
            (saved && receipt.data.id !== saved.id) ||
            (current.previous && receipt.data.id !== current.previous.id) ||
            !receipt.data._version
          )
            return;
          const selections: Selections = {};
          const values: Record<string, unknown> = {};
          for (const { relation, field, multiple } of bindings) {
            const committed = receipt.related.find(
              ({ relationId }) => relationId === relation.id,
            );
            if (!committed) return;
            const ids = committed.records.map(({ id }) => id);
            selections[relation.id] = ids;
            values[field] = ["subform", "table"].includes(
              String(
                formObject.config.fields[field].config?.relationPresentation,
              ),
            )
              ? ids.map((id) => ({ id }))
              : multiple
                ? ids
                : (ids[0] ?? "");
          }
          snapshot.current = {
            values: { ...completeValues, ...values },
            previous: receipt.data,
            previousIds: selections,
            idempotencyKey: crypto.randomUUID(),
          };
          persisted.current = selections;
          recoveredWrite.current = recovering
            ? { record: receipt.data, parent: JSON.stringify(parent) }
            : undefined;
          if (recovering) {
            confirmed.current = true;
            setRestored(false);
            setDirty(false);
          }
          pendingReceipt.current = undefined;
          receiptRequest.controller.abort();
          applySavedRelations(receipt.data, values);
          setRelationEditingLocked(false);
        }
        const keepsEditing =
          options?.hasTemporaryAttachments || props.onPersistAttachments;
        if (applySavedRelations && (!runtime.localWorkspace || keepsEditing)) {
          receiptRequest = {
            controller: new AbortController(),
            receive: (result) => {
              receipt = result;
              useReceipt();
            },
          };
          pendingReceipt.current = receiptRequest;
        }
        const pending = receiptRequest;
        saved = await props.onSave(parent, current.previous, groups, {
          idempotencyKey: current.idempotencyKey,
          ...(options?.hasTemporaryAttachments && {
            hasTemporaryAttachments: true,
          }),
          ...(pending && {
            bundleCommit: {
              signal: pending.controller.signal,
              receive: pending.receive,
              setRecovery: (lookup) => {
                pending.lookup = lookup;
              },
            },
          }),
        });
        if (!saved)
          throw new Error(
            t(
              "No se recibió confirmación del guardado. El borrador se conserva para reintentar.",
            ),
          );
        confirmed.current = true;
        useReceipt();
        if (
          !keepsEditing &&
          pendingReceipt.current === receiptRequest &&
          receiptRequest
        ) {
          receiptRequest.controller.abort();
          pendingReceipt.current = undefined;
        }
        setRelationEditingLocked(!!pendingReceipt.current);
        if (firstSave) await draft.current?.clear();
        setRestored(false);
        setDirty(false);
        refreshRelationQueries();
        return saved;
      }
      const target = savedRecord.current ?? previous;
      const saved = options
        ? await props.onSave(data, target, undefined, options)
        : await props.onSave(data, target);
      if (saved) savedRecord.current = saved;
      for (const relation of relations) {
        const binding = bindings.find(
          (binding) => binding.relation.id === relation.id,
        )!;
        const value = data[binding.field];
        const wanted = (
          Array.isArray(value) ? value : value ? [value] : []
        ).map(String);
        const current = persisted.current[relation.id] ?? [];
        if (!saved) {
          if (wanted.length || current.length)
            throw new Error(
              t(
                "No se recibió el identificador del registro para guardar sus relaciones.",
              ),
            );
          continue;
        }
        const path = `/record-links/${enc(object)}/${enc(saved.id)}/${enc(relation.id)}`;
        // Remove before adding so replacing the single side respects cardinality.
        for (const id of current.filter((id) => !wanted.includes(id))) {
          await api(path, "DELETE", { targetId: id });
          persisted.current = {
            ...persisted.current,
            [relation.id]: (persisted.current[relation.id] ?? []).filter(
              (value) => value !== id,
            ),
          };
        }
        for (const id of wanted.filter((id) => !current.includes(id))) {
          await api(path, "POST", { targetId: id });
          persisted.current = {
            ...persisted.current,
            [relation.id]: [...(persisted.current[relation.id] ?? []), id],
          };
        }
      }
      refreshRelationQueries();
      return saved;
    } catch (error) {
      if (receiptRequest && pendingReceipt.current === receiptRequest) {
        if (
          error instanceof UnconfirmedBundleSaveError &&
          receiptRequest.lookup
        ) {
          receiptRequest.unconfirmedInput = submittedInput;
          setRelationEditingLocked(true);
        } else {
          receiptRequest.controller.abort();
          pendingReceipt.current = undefined;
        }
      }
      if (savedRecord.current)
        throw new Error(
          t(
            "El registro está guardado, pero falta completar la operación. %{p0} Puedes reintentar sin crear otro registro.",
            {
              p0:
                error instanceof Error
                  ? error.message
                  : t("No se pudieron guardar las relaciones."),
            },
          ),
        );
      throw error;
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5">
      {!initialized && !error && (
        <p role="status">{t("Cargando relaciones…")}</p>
      )}
      {error && (
        <p role="alert">
          {error.message}{" "}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void definitions.refetch();
              if (recordId) void existing.refetch();
            }}
          >
            {t("Reintentar")}
          </Button>
        </p>
      )}
      {warning && <p role="alert">{warning}</p>}
      {relationEditingLocked && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status">
            {t(
              "Espera la confirmación de los vínculos antes de guardar los cambios.",
            )}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void reloadSavedRelations()}
          >
            {t("Cargar vínculos guardados")}
          </Button>
        </div>
      )}
      {initialized &&
        bundled &&
        (restored || dirty) &&
        !pendingReceipt.current?.unconfirmedInput && (
          <div className="flex items-center gap-3">
            {restored && (
              <p role="status">
                {t(
                  "Borrador recuperado. Se conservan las versiones originales.",
                )}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void discardDraft()}
            >
              {t("Descartar borrador y recargar")}
            </Button>
          </div>
        )}
      <fieldset disabled={!initialized || busy} className="min-w-0">
        {initialized && (
          <DynamicForm
            key={formGeneration}
            {...props}
            object={formObject}
            values={initialValues}
            temporaryUploadCreateRequestKey={
              bundled
                ? snapshot.current?.idempotencyKey
                : props.temporaryUploadCreateRequestKey
            }
            relationEditingLocked={relationEditingLocked}
            hasPendingBundleReceipt={() => Boolean(pendingReceipt.current)}
            onSave={save}
            onUploadTemporaryAttachment={
              bundled && uploadTemporary
                ? (
                    field,
                    file,
                    recordId,
                    _createRequestKey,
                    idempotencyKey,
                  ) => {
                    const current = snapshot.current;
                    const targetId = recordId ?? current?.previous?.id;
                    return uploadTemporary(
                      field,
                      file,
                      targetId,
                      targetId ? undefined : current?.idempotencyKey,
                      idempotencyKey,
                    );
                  }
                : uploadTemporary
            }
            onValuesChange={observeValues}
          />
        )}
      </fieldset>
    </div>
  );
}
