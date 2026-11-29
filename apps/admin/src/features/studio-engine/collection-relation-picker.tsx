import { useMessages } from "@/i18n/core";
import { recordsMessages } from "@/i18n/locales/records";
import { useEffect, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { IFieldProps } from "@form-eng/core";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { api } from "./api";
import { getStudioRuntime } from "./runtime";
import { relationRecordLabel } from "./relation-record-label";
import { isHubspotConnectionUnavailable } from "./crm-provider";
import { isReadAccessDenied, isReadMissing } from "@/queries/read-state";
import type { StudioRecord } from "@savia/studio-shared/metadata";

const pageSize = 20;

export function isRelationReadUnavailable(error: unknown) {
  return (
    isReadAccessDenied(error) ||
    isReadMissing(error) ||
    isHubspotConnectionUnavailable(error)
  );
}

export async function readRelationRecord(
  target: string,
  id: string,
  signal?: AbortSignal,
) {
  const result = await api<{ data: StudioRecord }>(
    `/records/${encodeURIComponent(target)}/${encodeURIComponent(id)}`,
    "GET",
    undefined,
    { signal },
  );
  if (result.data?.id != null && String(result.data.id) !== id)
    throw new Error("The related record response returned a different ID.");
  return result.data;
}

export async function readAvailableRelationRecord(
  target: string,
  id: string,
  signal: AbortSignal,
) {
  try {
    return await readRelationRecord(target, id, signal);
  } catch (error) {
    // A definitive loss of access replaces any previously verified data.
    if (!signal.aborted && isRelationReadUnavailable(error)) return null;
    throw error;
  }
}

export function useRelationOptions({
  target,
  search,
  page,
  enabled,
}: {
  target: string;
  search: string;
  page: number;
  enabled: boolean;
}) {
  const { apiBasePath, tenantId } = getStudioRuntime();
  const client = useQueryClient();
  const { data, error, isPending, isFetching, refetch } = useQuery({
    queryKey: ["relation-options", apiBasePath, tenantId, target, search, page],
    enabled: enabled && !!target,
    queryFn: ({ signal }) =>
      api<{
        data: Record<string, unknown>[];
        total?: number;
        pageInfo?: { hasNextPage?: boolean };
      }>(
        `/records/${encodeURIComponent(target)}?${new URLSearchParams({ q: search, page: String(page), perPage: String(pageSize) })}`,
        "GET",
        undefined,
        { signal },
      ),
    meta: {
      discardOnNotFound: true,
      discardOnError: isHubspotConnectionUnavailable,
    },
  });
  const unavailable = isRelationReadUnavailable(error);
  useEffect(() => {
    if (!unavailable) return;
    const queryKey = ["relation-options", apiBasePath, tenantId, target];
    client.removeQueries({ queryKey, type: "inactive" });
    if (!error || !isHubspotConnectionUnavailable(error)) return;

    // A disconnected source invalidates every active search for this target.
    for (const query of client
      .getQueryCache()
      .findAll({ queryKey, type: "active" })) {
      if (
        query.state.data === undefined &&
        query.state.fetchStatus === "idle" &&
        isHubspotConnectionUnavailable(query.state.error)
      )
        continue;
      void query.cancel({ revert: true });
      query.setState({
        data: undefined,
        dataUpdatedAt: 0,
        error,
        errorUpdateCount: query.state.errorUpdateCount + 1,
        errorUpdatedAt: Date.now(),
        fetchStatus: "idle",
        status: "error",
      });
    }
  }, [apiBasePath, client, error, target, tenantId, unavailable]);
  return {
    data: unavailable ? undefined : data,
    error,
    isPending,
    isFetching,
    refetch,
  };
}

export function useRelationLabels(
  target: string,
  displayField: string | undefined,
  selected: string[],
) {
  const t = useMessages(recordsMessages);
  const { apiBasePath, tenantId } = getStudioRuntime();
  const client = useQueryClient();
  const scope = [
    "relation-selected",
    apiBasePath,
    tenantId,
    target,
    displayField,
  ] as const;
  const ids = [...new Set(selected)];
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: [...scope, id],
      enabled: !!target,
      staleTime: 0,
      queryFn: async ({ signal }): Promise<string | null> => {
        const record = await readAvailableRelationRecord(target, id, signal);
        return record === null
          ? null
          : relationRecordLabel({ ...record, id }, displayField);
      },
    })),
  });
  const labels = new Map(ids.map((id, index) => [id, results[index].data]));
  return {
    labelFor(id: string, fallback = id) {
      const label = labels.get(id);
      return label === null
        ? `${t("Registro no disponible")} (${id})`
        : (label ?? fallback);
    },
    rememberLabel(id: string, label: string) {
      client.setQueryData<string | null>([...scope, id], (current) =>
        current === undefined ? label : current,
      );
    },
    isPending: results.some((result) => result.isPending),
  };
}

export function CollectionRelationPicker(props: IFieldProps) {
  const t = useMessages(recordsMessages);

  const [open, setOpen] = useState(false);
  const pickerOpen = open && !props.readOnly;
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const target = String(props.config?.collectionRelationTarget ?? "");
  const displayField = props.config?.relationDisplayField
    ? String(props.config.relationDisplayField)
    : undefined;
  const multiple = !!props.config?.multiple;
  const selected = (
    multiple
      ? Array.isArray(props.value)
        ? props.value
        : []
      : props.value
        ? [props.value]
        : []
  ).map(String);
  useEffect(() => {
    if (props.readOnly) setOpen(false);
  }, [props.readOnly]);
  useEffect(() => {
    if (query === search) return;
    const timer = setTimeout(() => {
      setSearch(query);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [query, search]);
  const options = useRelationOptions({
    target,
    search,
    page,
    enabled: pickerOpen,
  });
  const hasNextPage =
    options.data?.pageInfo?.hasNextPage ??
    (options.data?.total != null
      ? page * pageSize < options.data.total
      : (options.data?.data.length ?? 0) >= pageSize);
  const { labelFor, rememberLabel } = useRelationLabels(
    target,
    displayField,
    selected,
  );
  function choose(id: string, label: string) {
    if (props.readOnly) return;
    if (!selected.includes(id)) rememberLabel(id, label);
    props.setFieldValue?.(
      props.fieldName!,
      multiple
        ? selected.includes(id)
          ? selected.filter((value) => value !== id)
          : [...selected, id]
        : id,
    );
    if (!multiple) setOpen(false);
  }
  return (
    <div className="relative space-y-2">
      <Popover open={pickerOpen} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            id={props.fieldName}
            aria-labelledby={`${props.fieldName}_label`}
            aria-expanded={pickerOpen}
            aria-controls={`${props.fieldName}-options`}
            disabled={props.readOnly}
            className="w-full justify-between font-normal"
          >
            <span className="truncate">
              {selected.length
                ? multiple
                  ? t("%{p0} seleccionados", { p0: selected.length })
                  : labelFor(selected[0])
                : multiple
                  ? t("Seleccionar registros…")
                  : t("Seleccionar registro…")}
            </span>
            <ChevronsUpDown className="size-4 shrink-0" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[var(--radix-popover-trigger-width)] space-y-2 p-2"
        >
          <Input
            aria-label={t("Buscar registros relacionados")}
            placeholder={t("Buscar…")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {options.isPending && (
            <p role="status" className="p-2 text-sm">
              {t("Buscando registros…")}
            </p>
          )}
          {options.error && (
            <p role="alert">
              {options.error.message}{" "}
              <Button
                type="button"
                variant="ghost"
                onClick={() => options.refetch()}
              >
                {t("Reintentar")}
              </Button>
            </p>
          )}
          <div
            id={`${props.fieldName}-options`}
            role="listbox"
            aria-label={t("Registros disponibles")}
            aria-multiselectable={multiple}
            className="max-h-56 overflow-y-auto"
            onKeyDown={(event) => {
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
                return;
              const items = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  '[role="option"]',
                ),
              );
              const index = items.indexOf(event.target as HTMLButtonElement);
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? items.length - 1
                    : (index +
                        (event.key === "ArrowDown" ? 1 : -1) +
                        items.length) %
                      items.length;
              event.preventDefault();
              items[next]?.focus();
            }}
          >
            {options.data?.data.map((record) => {
              const id = String(record.id);
              const label = relationRecordLabel(record, displayField);
              return (
                <button
                  key={id}
                  type="button"
                  role="option"
                  aria-selected={selected.includes(id)}
                  className="flex w-full items-center justify-between gap-2 rounded-sm px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent"
                  onClick={() => choose(id, label)}
                >
                  {label}
                  {selected.includes(id) && (
                    <Check className="size-4 shrink-0" />
                  )}
                </button>
              );
            })}
            {options.data && !options.data.data.length && (
              <p className="p-2 text-sm text-muted-foreground">
                {t("No hay coincidencias.")}
              </p>
            )}
          </div>
          <div className="flex items-center justify-between">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={page === 1 || options.isFetching}
              onClick={() => setPage(page - 1)}
            >
              {t("Anterior")}
            </Button>
            <span className="text-xs">
              {t("Página")} {page}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={options.isFetching || !hasNextPage}
              onClick={() => setPage(page + 1)}
            >
              {t("Siguiente")}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {!multiple && selected.length > 0 && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="absolute end-8 top-0 h-9 w-7"
          disabled={props.readOnly}
          aria-label={t("Quitar %{p0}", { p0: labelFor(selected[0]) })}
          onClick={() => props.setFieldValue?.(props.fieldName!, "")}
        >
          <X className="size-3" />
        </Button>
      )}
      {multiple && selected.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {selected.map((id) => (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              key={id}
              disabled={props.readOnly}
              aria-label={t("Quitar %{p0}", { p0: labelFor(id) })}
              onClick={() =>
                props.setFieldValue?.(
                  props.fieldName!,
                  multiple ? selected.filter((value) => value !== id) : "",
                )
              }
            >
              {labelFor(id)}
              <X className="size-3" />
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
