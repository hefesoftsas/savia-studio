import { PluginButton } from "./button";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type {
  PluginApi,
  PluginCollectionListOptions,
} from "@savia/studio-shared/plugin-api";
import type { PluginLookup } from "@savia/studio-shared/plugin-field-lookups";
import type { WorkbenchTranslator } from "./localization";
import { useWorkbenchMessages } from "./localization";
import type { WorkRecord } from "./data";
type LookupPage = (
  savia: PluginApi,
  query: string,
  page: number,
  pageSize: number,
) => Promise<{ data: WorkRecord[]; total: number }>;

type LookupListOptions = PluginCollectionListOptions & {
  searchFields: string[];
};

type InternalRecordPickerProps = {
  savia: PluginApi;
  mapping: PluginLookup;
  fieldKey: string;
  label: string;
  placeholder?: string;
  snapshot: string;
  referenceId: string;
  disabled?: boolean;
  required?: boolean;
  maxLength?: number;
  t: WorkbenchTranslator;
  onSelect: (id: string, label: string) => void;
  onSelectRecord?: (record: WorkRecord) => void;
  optionDetail?: (record: WorkRecord) => string | undefined;
  onClear: () => void;
  relationMode?: boolean;
  dynamicFilters?: readonly { field: string; value: unknown }[];
  filtersPending?: boolean;
  allowManual?: boolean;
  loadPage?: LookupPage;
  preferServerReads?: boolean;
  onManualValueChange?: (value: string) => void;
};

export type RecordPickerProps = Omit<InternalRecordPickerProps, "t">;

/** Queries stay separate from saved values unless manual entry is enabled. */
export function RecordLookup({
  savia,
  mapping,
  fieldKey,
  label,
  placeholder,
  snapshot,
  referenceId,
  disabled = false,
  required,
  maxLength,
  t,
  onSelect,
  onSelectRecord,
  optionDetail,
  onClear,
  relationMode = false,
  dynamicFilters = [],
  filtersPending = false,
  allowManual = false,
  preferServerReads = false,
  loadPage,
  onManualValueChange,
}: InternalRecordPickerProps) {
  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const sequence = useRef(0);
  const [query, setQuery] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<false | "forbidden" | "failed">(false);
  const [options, setOptions] = useState<WorkRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [active, setActive] = useState(-1);
  const [resolved, setResolved] = useState<{ id: string; label: string }>();
  const filterKey = JSON.stringify(dynamicFilters);

  useEffect(() => {
    if (!relationMode || !referenceId) return;
    let active = true;
    const collection = (
      preferServerReads
        ? savia.collections
        : (savia.localRecords ?? savia.collections)
    ).collection<WorkRecord>(mapping.collection);
    void collection
      .describe()
      .then(async (definition) => {
        const fields = definition?.config?.fields ?? {};
        const studio = definition?.config?.studio as
          | {
              collection?: { capabilities?: { read?: boolean } };
              capabilities?: { read?: boolean };
            }
          | undefined;
        const capabilities =
          studio?.collection?.capabilities ?? studio?.capabilities;
        if (
          !definition ||
          fields[mapping.labelField]?.hidden === true ||
          (capabilities && capabilities.read !== true)
        )
          return;
        return collection.get(referenceId);
      })
      .then((record) => {
        if (!record) return;
        const value = record[mapping.labelField];
        if (active && ["string", "number", "boolean"].includes(typeof value))
          setResolved({ id: referenceId, label: String(value) });
      })
      .catch(() => {
        // Keep the existing reference when its display label is unavailable.
      });
    return () => {
      active = false;
    };
  }, [
    savia,
    mapping.collection,
    mapping.labelField,
    referenceId,
    relationMode,
    preferServerReads,
  ]);

  useEffect(() => {
    if (!open) return;
    const consumePickerEscape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        !(event.target instanceof Node) ||
        !rootRef.current?.contains(event.target)
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      setActive(-1);
    };
    // Window capture runs before the drawer's document capture handler, so one
    // Escape closes the suggestion list without closing the surrounding panel.
    window.addEventListener("keydown", consumePickerEscape, true);
    return () =>
      window.removeEventListener("keydown", consumePickerEscape, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (filtersPending) {
      sequence.current += 1;
      setLoading(false);
      setError(false);
      setOptions([]);
      setTotal(0);
      return;
    }
    const requestId = ++sequence.current;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(false);
      const readCollectionPage = async () => {
        const collection = (
          preferServerReads
            ? savia.collections
            : (savia.localRecords ?? savia.collections)
        ).collection<WorkRecord>(mapping.collection);
        const definition = await collection.describe();
        if (!definition) throw new Error("missing");
        if (sequence.current !== requestId) return { data: [], total: 0 };
        const fields = definition.config?.fields ?? {};
        const studio = definition.config?.studio as
          | {
              collection?: {
                capabilities?: { list?: boolean; read?: boolean };
              };
              capabilities?: { list?: boolean; read?: boolean };
            }
          | undefined;
        const capabilities =
          studio?.collection?.capabilities ?? studio?.capabilities;
        if (
          capabilities &&
          (capabilities.list !== true || capabilities.read !== true)
        ) {
          throw Object.assign(
            new Error("Reference collection access is not available."),
            { status: 403 },
          );
        }
        if (
          !fields[mapping.labelField] ||
          fields[mapping.labelField].hidden === true ||
          mapping.searchFields.some(
            (field) => !fields[field] || fields[field].hidden === true,
          ) ||
          (mapping.filter && !fields[mapping.filter.field]) ||
          dynamicFilters.some((filter) => !fields[filter.field])
        )
          throw new Error("stale mapping");
        return (
          collection.list as (
            options: LookupListOptions,
          ) => Promise<{ data: WorkRecord[]; total: number }>
        )({
          q: query?.trim() || undefined,
          searchFields: [...mapping.searchFields],
          page,
          perPage: 20,
          sort: mapping.labelField,
          order: "ASC",
          filters:
            mapping.filter || dynamicFilters.length
              ? {
                  conditions: [
                    ...(mapping.filter
                      ? [
                          {
                            field: mapping.filter.field,
                            op: "eq" as const,
                            value: mapping.filter.value,
                          },
                        ]
                      : []),
                    ...dynamicFilters.map((filter) => ({
                      field: filter.field,
                      op: "eq" as const,
                      value: filter.value,
                    })),
                  ],
                }
              : undefined,
        });
      };
      void (async () => {
        try {
          const result = loadPage
            ? await loadPage(savia, query?.trim() ?? "", page, 20)
            : await readCollectionPage();
          if (sequence.current !== requestId) return;
          setOptions(
            result.data.filter(
              (record, index, all) =>
                all.findIndex((item) =>
                  allowManual && mapping.idField === fieldKey
                    ? String(item[mapping.labelField] ?? "") ===
                      String(record[mapping.labelField] ?? "")
                    : item.id === record.id,
                ) === index,
            ),
          );
          setTotal(result.total);
          setActive(-1);
        } catch (cause) {
          if (sequence.current !== requestId) return;
          setOptions([]);
          setTotal(0);
          const issue = cause as {
            status?: unknown;
            statusCode?: unknown;
            code?: unknown;
          };
          setError(
            issue.status === 403 ||
              issue.statusCode === 403 ||
              issue.code === "forbidden" ||
              issue.code === "access_denied"
              ? "forbidden"
              : "failed",
          );
        } finally {
          if (sequence.current === requestId) setLoading(false);
        }
      })();
    }, 250);
    return () => {
      window.clearTimeout(timer);
      sequence.current += 1;
    };
  }, [
    savia,
    mapping,
    open,
    query,
    page,
    retry,
    filterKey,
    filtersPending,
    loadPage,
    allowManual,
    fieldKey,
    preferServerReads,
  ]);

  function choose(record: WorkRecord) {
    const id = record.id == null ? "" : String(record.id);
    const value = record[mapping.labelField];
    if (!id || !["string", "number", "boolean"].includes(typeof value)) return;
    if (relationMode) setResolved({ id, label: String(value) });
    onSelect(id, String(value));
    onSelectRecord?.(record);
    setQuery(null);
    setOpen(false);
    setPage(1);
    setActive(-1);
  }

  function keyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openOptions();
      setActive((current) =>
        Math.min(current + 1, Math.max(options.length - 1, 0)),
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (open && options[active]) choose(options[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActive(-1);
    }
  }

  const hasSnapshot = snapshot.length > 0 || referenceId.length > 0;
  const selectedLabel =
    relationMode && referenceId
      ? resolved?.id === referenceId
        ? resolved.label
        : snapshot || t("ID sin etiqueta")
      : snapshot;
  function openOptions() {
    if (open) return;
    setQuery(null);
    setPage(1);
    setOptions([]);
    setActive(-1);
    setLoading(true);
    setError(false);
    setOpen(true);
  }
  const nextPage = page * 20 < total;
  return (
    <div
      ref={rootRef}
      className="iw-record-lookup"
      data-iw-lookup-picker
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setOpen(false);
      }}
    >
      <div className="iw-record-lookup-control">
        <input
          id={`iw-field-${fieldKey}`}
          type="text"
          role="combobox"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-haspopup="listbox"
          aria-activedescendant={
            active >= 0 && options[active]
              ? `${listboxId}-option-${active}`
              : undefined
          }
          required={required}
          maxLength={maxLength}
          autoComplete="off"
          disabled={disabled}
          placeholder={
            placeholder ??
            t("Buscar por %{field}", { field: label.toLowerCase() })
          }
          value={open && query !== null ? query : selectedLabel}
          onFocus={(event) => {
            openOptions();
            event.currentTarget.select();
          }}
          onClick={openOptions}
          onChange={(event) => {
            setOptions([]);
            setActive(-1);
            setLoading(true);
            setError(false);
            setQuery(event.target.value);
            if (allowManual) onManualValueChange?.(event.target.value);
            setPage(1);
            setOpen(true);
          }}
          onKeyDown={keyDown}
        />
        {hasSnapshot && (
          <PluginButton
            action="cancel"
            type="button"
            className="iw-record-lookup-clear"
            data-savia-plugin-button-inline=""
            aria-label={t("Quitar referencia")}
            title={t("Quitar referencia")}
            disabled={disabled}
            onClick={() => {
              setQuery(null);
              onClear();
              rootRef.current?.querySelector("input")?.focus();
            }}
          />
        )}
      </div>
      {open && (
        <div className="iw-record-lookup-results">
          {filtersPending && (
            <p role="status">
              {t("Selecciona primero los campos relacionados.")}
            </p>
          )}
          {loading ? <p role="status">{t("Buscando referencias…")}</p> : null}
          {error && (
            <div role="alert" className="iw-record-lookup-error">
              <span>
                {error === "forbidden"
                  ? t("No tienes permiso para consultar esta colección.")
                  : t(
                      "No se pudieron cargar las opciones. Revisa el acceso y vuelve a intentarlo.",
                    )}
              </span>
              <PluginButton
                action="refresh"
                type="button"
                disabled={disabled || loading}
                onClick={() => setRetry((value) => value + 1)}
              >
                {t("Reintentar")}
              </PluginButton>
            </div>
          )}
          {!filtersPending && !loading && !error && options.length === 0 && (
            <p role="status">{t("No hay referencias que coincidan.")}</p>
          )}
          {options.length > 0 && (
            <>
              <ul
                id={listboxId}
                role="listbox"
                aria-label={t("Opciones de %{field}", { field: label })}
              >
                {options.map((record, index) => {
                  const value = record[mapping.labelField];
                  const optionLabel = value == null ? "" : String(value);
                  const detail = optionDetail?.(record);
                  return (
                    <li key={record.id}>
                      <button
                        id={`${listboxId}-option-${index}`}
                        type="button"
                        role="option"
                        aria-selected={active === index}
                        disabled={disabled}
                        onMouseEnter={() => setActive(index)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => choose(record)}
                      >
                        <span>{optionLabel || t("Sin etiqueta")}</span>
                        {detail && <small>{detail}</small>}
                        {String(record.id) === referenceId && (
                          <small>{t("Referencia actual")}</small>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div
                className="iw-record-lookup-pagination"
                aria-label={t("Paginación de referencias")}
              >
                <PluginButton
                  action="previous"
                  type="button"
                  disabled={disabled || page <= 1 || loading}
                  onClick={() => {
                    setOptions([]);
                    setActive(-1);
                    setLoading(true);
                    setPage((value) => value - 1);
                  }}
                >
                  {t("Página anterior")}
                </PluginButton>
                <span>{t("Página %{page}", { page })}</span>
                <PluginButton
                  action="next"
                  type="button"
                  disabled={disabled || !nextPage || loading}
                  onClick={() => {
                    setOptions([]);
                    setActive(-1);
                    setLoading(true);
                    setPage((value) => value + 1);
                  }}
                >
                  {t("Página siguiente")}
                </PluginButton>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Public lookup control with the package's standard localized messages. */
export function RecordPicker(props: RecordPickerProps) {
  const t = useWorkbenchMessages();
  return <RecordLookup {...props} t={t} />;
}
