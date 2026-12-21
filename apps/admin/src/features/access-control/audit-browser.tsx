import { useMessages, useAppLocale, intlLocale } from "@/i18n/core";
import { accessMessages } from "@/i18n/locales/access";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Eye, RefreshCw, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  SheetDescription,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { ApiClientError } from "@/api/api-client";
import type {
  AccessControlClient,
  AuditFilters,
  AccessAuditDetail,
} from "@/api/access-control-client";
import { isReadAccessDenied, isReadMissing } from "@/queries/read-state";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { useSessionGeneration } from "@/auth/session-scope";

type Client = Pick<AccessControlClient, "listAudit" | "getAudit">;
const messages = {
  ...accessMessages,
  filters: ["Filtros", "Filters", "Filtros"],
  more: ["Cargar más", "Load more", "Carregar mais"],
  filterTip: [
    "Combina los criterios para buscar cambios en el historial.",
    "Combine criteria to find changes in the history.",
    "Combine critérios para encontrar alterações no histórico.",
  ],
  count: [
    "Registros cargados · %{count}",
    "Loaded entries · %{count}",
    "Registros carregados · %{count}",
  ],
  "personal_api_key.create": [
    "Clave de API creada",
    "API key created",
    "Chave de API criada",
  ],
  "personal_api_key.revoke": [
    "Clave de API revocada",
    "API key revoked",
    "Chave de API revogada",
  ],
  "personal_api_key.delete": [
    "Clave de API eliminada",
    "API key deleted",
    "Chave de API excluída",
  ],
  keyName: ["Nombre de la clave", "Key name", "Nome da chave"],
  principalId: ["Titular de la clave", "Key owner", "Titular da chave"],
  scopes: ["Permisos de la clave", "Key permissions", "Permissões da chave"],
  expiresAt: ["Vencimiento", "Expiration", "Vencimento"],
  revokedAt: ["Fecha de revocación", "Revoked at", "Data de revogação"],
  identifiers: [
    "Identificadores del evento",
    "Event identifiers",
    "Identificadores do evento",
  ],
  historySummary: [
    "Consulta cambios en roles, accesos y claves de API del espacio.",
    "Review changes to roles, access and API keys in this workspace.",
    "Consulte alterações em perfis, acessos e chaves de API do espaço.",
  ],
} as const;
const actionLabels = {
  "role.saved": "Role saved",
  "role.deleted": "Role deleted",
  "assignments.saved": "Assignments changed",
} as const;
const initialFilters = {
  action: "",
  actorId: "",
  targetId: "",
  from: "",
  to: "",
};
const dateLabel = (value: string, locale: string) => {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString(locale);
};
function useActionName() {
  const t = useMessages(messages);
  return (action: string) =>
    Object.hasOwn(actionLabels, action)
      ? t(actionLabels[action as keyof typeof actionLabels])
      : action.startsWith("personal_api_key.") &&
          Object.hasOwn(messages, action)
        ? t(action as keyof typeof messages)
        : action;
}
function values(snapshot: unknown): Record<string, unknown> {
  if (snapshot === null || snapshot === undefined) return {};
  if (Array.isArray(snapshot))
    return {
      value: snapshot
        .map((item) =>
          typeof item === "object" && item && "role_id" in item
            ? item.role_id
            : item,
        )
        .sort(),
    };
  return typeof snapshot === "object"
    ? (snapshot as Record<string, unknown>)
    : { value: snapshot };
}
function Value({ value }: { value: unknown }) {
  const t = useMessages(messages);
  const text =
    value === undefined
      ? t("Not recorded")
      : typeof value === "string"
        ? value
        : JSON.stringify(value, null, 2);
  return (
    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3 text-sm [overflow-wrap:anywhere]">
      {text}
    </pre>
  );
}
function AuditDetail({ entry }: { entry: AccessAuditDetail }) {
  const t = useMessages(messages);
  const locale = intlLocale(useAppLocale());
  const isKey = entry.action.startsWith("personal_api_key.");
  const labels: Record<string, keyof typeof messages> = isKey
    ? {
        name: "keyName",
        principalId: "principalId",
        scopes: "scopes",
        expiresAt: "expiresAt",
        revokedAt: "revokedAt",
      }
    : {
        label: "Display name",
        name: "Role name",
        enabled: "Enabled",
        description: "Description",
        grants: "Permissions",
        value: "Assigned roles",
      };
  function display(field: string, value: unknown) {
    if (!isKey) return value;
    if (
      field === "principalId" &&
      value === entry.actor.id &&
      entry.actor.displayName
    )
      return entry.actor.displayName;
    if (
      (field === "expiresAt" || field === "revokedAt") &&
      typeof value === "string"
    )
      return dateLabel(value, locale);
    if (
      field === "scopes" &&
      Array.isArray(value) &&
      value.length &&
      value.every((item) => typeof item === "string")
    )
      return value.join(", ");
    return value;
  }
  const before = values(entry.before),
    after = values(entry.after);
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changed = keys.filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
  return (
    <div className="space-y-5">
      <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t("Actor")}</dt>
          <dd className="break-words">
            {entry.actor.displayName || entry.actor.id}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("Recorded at")}</dt>
          <dd>{dateLabel(entry.createdAt, locale)}</dd>
        </div>
      </dl>
      <details className="rounded-lg border px-3 py-2 text-sm">
        <summary className="cursor-pointer font-medium">
          {t("identifiers")}
        </summary>
        <dl className="mt-3 space-y-2">
          <div>
            <dt className="text-muted-foreground">{t("Actor ID")}</dt>
            <dd className="break-all">{entry.actor.id}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("Target")}</dt>
            <dd className="break-all">{entry.targetId}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("Event ID")}</dt>
            <dd className="break-all">{entry.id}</dd>
          </div>
        </dl>
      </details>
      <p className="text-sm text-muted-foreground">
        {t("Only captured values are shown. Unchanged values are omitted.")}
      </p>
      {changed.length === 0 ? (
        <p>{t("No captured value differences.")}</p>
      ) : (
        changed.map((key) => (
          <section key={key} className="space-y-2">
            <h4 className="font-medium">
              {Object.hasOwn(labels, key) ? t(labels[key]) : key}
            </h4>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="min-w-0">
                <p className="mb-1 text-xs text-muted-foreground">
                  {t("Before")}
                </p>
                <Value value={display(key, before[key])} />
              </div>
              <div className="min-w-0">
                <p className="mb-1 text-xs text-muted-foreground">
                  {t("After")}
                </p>
                <Value value={display(key, after[key])} />
              </div>
            </div>
          </section>
        ))
      )}
    </div>
  );
}
function AuditView({
  scope,
  client,
  generation,
}: {
  scope: string;
  client: Client;
  generation: number;
}) {
  const t = useMessages(messages);
  const locale = intlLocale(useAppLocale());
  const meta = {
    discardGroupOnAccessDenied: `permission-history:${scope}:${generation}`,
  };
  const [draft, setDraft] = useState(initialFilters),
    [filters, setFilters] = useState<AuditFilters>({ limit: 25 });
  const [filterOpen, setFilterOpen] = useState(false);
  const [applied, setApplied] = useState(initialFilters);
  const [revision, setRevision] = useState(0);
  const filterCount = Object.values(applied).filter((value) =>
    value.trim(),
  ).length;
  const sentinel = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<string>(),
    [validation, setValidation] = useState("");
  const sourceButton = useRef<HTMLButtonElement | null>(null);
  const actionName = useActionName();
  const query = useInfiniteQuery({
    queryKey: ["access-control", "audit", scope, filters, revision, generation],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      client.listAudit(scope, {
        ...filters,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    getNextPageParam: (page, _pages, _cursor, used) =>
      page.nextCursor && !used.includes(page.nextCursor)
        ? page.nextCursor
        : undefined,
    retry: false,
    gcTime: 0,
    meta,
  });
  const detail = useQuery({
    queryKey: ["access-control", "audit-detail", scope, selected, generation],
    queryFn: () => client.getAudit(scope, selected!),
    enabled: Boolean(selected) && !isReadAccessDenied(query.error),
    retry: false,
    gcTime: 0,
    meta: { ...meta, discardOnNotFound: true },
  });
  const detailError = selected ? detail.error : null;
  const deniedDetail = isReadAccessDenied(detailError);
  const missingDetail = isReadMissing(detailError);
  const historyError = query.error ?? (deniedDetail ? detailError : null);
  const historyDenied = isReadAccessDenied(query.error) || deniedDetail;
  const rejectedCursor =
    query.isFetchNextPageError &&
    query.error instanceof ApiClientError &&
    query.error.code === "INVALID_AUDIT_CURSOR";
  const rows = [
    ...new Map(
      query.data?.pages.flatMap((page) =>
        page.data.map((row) => [row.id, row] as const),
      ),
    ).values(),
  ];
  const selectedEntry = rows.find((row) => row.id === selected);
  const { fetchNextPage, hasNextPage, isFetching } = query;
  const autoLoad =
    hasNextPage && !isFetching && !historyError && !selected && !filterOpen;
  useEffect(() => {
    const button = sentinel.current;
    if (!autoLoad || !button || typeof IntersectionObserver === "undefined")
      return;
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (active && entries.some((item) => item.isIntersecting)) {
          active = false;
          void fetchNextPage({ cancelRefetch: false });
        }
      },
      { rootMargin: "0px 0px 180px 0px" },
    );
    observer.observe(button);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [autoLoad, fetchNextPage, query.data]);
  function clear() {
    setDraft(initialFilters);
    setRevision((r) => r + 1);
    setApplied(initialFilters);
    setFilters({ limit: 25 });
    setValidation("");
    setFilterOpen(false);
    setSelected(undefined);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const from = draft.from ? new Date(draft.from) : undefined,
      to = draft.to ? new Date(draft.to) : undefined;
    if (
      (from && Number.isNaN(from.valueOf())) ||
      (to && Number.isNaN(to.valueOf()))
    ) {
      setValidation("Enter a valid date and time.");
      return;
    }
    if (from && to && from > to) {
      setValidation("Start must be before end.");
      return;
    }
    setValidation("");
    setSelected(undefined);
    setRevision((r) => r + 1);
    setApplied(draft);
    setFilterOpen(false);
    setFilters({
      limit: 25,
      ...(draft.action
        ? { action: draft.action as AuditFilters["action"] }
        : {}),
      ...(draft.actorId.trim() ? { actorId: draft.actorId.trim() } : {}),
      ...(draft.targetId.trim() ? { targetId: draft.targetId.trim() } : {}),
      ...(from ? { from: from.toISOString() } : {}),
      ...(to ? { to: to.toISOString() } : {}),
    });
  }
  const refresh = () => {
    setSelected(undefined);
    if (rejectedCursor || (query.data?.pages.length ?? 0) > 1)
      setRevision((r) => r + 1);
    else void query.refetch();
  };
  const errorPanel = historyError ? (
    <div role="alert" className="space-y-2">
      <p className="text-sm text-destructive">
        {rejectedCursor
          ? t("This page is no longer available.")
          : historyError.message}
      </p>
      <Button
        variant="outline"
        className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
        disabled={query.isFetching}
        onClick={() => {
          if (rejectedCursor) return refresh();
          if (historyDenied) setSelected(undefined);
          if (query.isFetchNextPageError && !historyDenied)
            void fetchNextPage({ cancelRefetch: false });
          else void query.refetch();
        }}
      >
        <RotateCcw aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">
          {t(rejectedCursor ? "Show first page" : "Retry history")}
        </span>
      </Button>
    </div>
  ) : null;
  return (
    <section
      className="@container min-w-0 space-y-4"
      aria-label={t("Permission history")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t("Permission history")}</h2>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            {t("historySummary")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            title={t("Refresh history")}
            aria-label={t("Refresh history")}
            onClick={refresh}
            disabled={query.isFetching}
          >
            <RefreshCw
              aria-hidden="true"
              className={isFetching ? "motion-safe:animate-spin" : ""}
            />
          </Button>
          <Sheet
            open={filterOpen}
            onOpenChange={(open) => {
              setDraft(applied);
              setValidation("");
              setFilterOpen(open);
            }}
          >
            <SheetTrigger asChild>
              <Button
                data-access-tour="history"
                size="sm"
                variant="outline"
                aria-label={t("filters")}
              >
                <SlidersHorizontal aria-hidden />
                {t("filters")}
                {filterCount > 0 && (
                  <span className="rounded-full bg-primary px-2 text-xs text-primary-foreground">
                    {filterCount}
                  </span>
                )}
              </Button>
            </SheetTrigger>
            <SheetContent className="w-full gap-0 sm:max-w-md">
              <header className="border-b p-5 pr-12">
                <SheetTitle>{t("filters")}</SheetTitle>
                <SheetDescription>{t("filterTip")}</SheetDescription>
              </header>
              <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-5">
                  <label className="grid gap-1.5 text-sm">
                    {t("Action")}
                    <select
                      className="h-9 min-w-0 rounded-md border bg-background px-3"
                      value={draft.action}
                      onChange={(event) =>
                        setDraft({ ...draft, action: event.target.value })
                      }
                    >
                      <option value="">{t("All actions")}</option>
                      {Object.entries(actionLabels).map(([value, label]) => (
                        <option key={value} value={value}>
                          {t(label)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {(["actorId", "targetId", "from", "to"] as const).map(
                    (key) => (
                      <label key={key} className="grid min-w-0 gap-1.5 text-sm">
                        {
                          {
                            actorId: t("Actor ID"),
                            targetId: t("Target ID"),
                            from: t("From"),
                            to: t("To"),
                          }[key]
                        }
                        <Input
                          type={
                            key === "from" || key === "to"
                              ? "datetime-local"
                              : "text"
                          }
                          value={draft[key]}
                          maxLength={200}
                          onChange={(event) =>
                            setDraft({ ...draft, [key]: event.target.value })
                          }
                        />
                      </label>
                    ),
                  )}
                  {validation && (
                    <p role="alert" className="text-sm text-destructive">
                      {t(validation as keyof typeof accessMessages)}
                    </p>
                  )}
                </div>
                <footer className="flex flex-wrap items-center justify-between gap-2 border-t p-4">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={clear}
                  >
                    {t("Clear filters")}
                  </Button>
                  <Button type="submit" size="sm">
                    {t("Apply filters")}
                  </Button>
                </footer>
              </form>
            </SheetContent>
          </Sheet>
        </div>
      </div>
      {filterCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {applied.action && (
            <span className="rounded-md bg-muted px-2 py-1">
              {actionName(applied.action)}
            </span>
          )}
          {(["actorId", "targetId", "from", "to"] as const).map(
            (key) =>
              applied[key].trim() && (
                <span
                  key={key}
                  className="min-w-0 break-all rounded-md bg-muted px-2 py-1"
                >
                  {t(
                    (
                      {
                        actorId: "Actor ID",
                        targetId: "Target ID",
                        from: "From",
                        to: "To",
                      } as const
                    )[key],
                  )}{" "}
                  ·{" "}
                  {key === "from" || key === "to"
                    ? dateLabel(applied[key], locale)
                    : applied[key]}
                </span>
              ),
          )}
          <Button variant="ghost" size="sm" onClick={clear}>
            <X aria-hidden />
            {t("Clear filters")}
          </Button>
        </div>
      )}
      {!query.isFetchNextPageError || historyDenied ? errorPanel : null}
      {query.isPending || (!query.data && !historyError) ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          {t("Loading history…")}
        </p>
      ) : query.data && !historyDenied ? (
        <>
          {rows.length === 0 ? (
            <p className="py-8 text-sm text-muted-foreground">
              {t("No permission changes match these filters.")}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="block w-full text-left text-sm @[52rem]:table">
                <caption className="sr-only">
                  {t("Permission changes, newest first")}
                </caption>
                <thead className="hidden border-b bg-muted/40 @[52rem]:table-header-group">
                  <tr>
                    {[
                      t("Time"),
                      t("Action"),
                      t("Actor"),
                      t("Target"),
                      t("Details"),
                    ].map((label) => (
                      <th
                        key={label}
                        scope="col"
                        className="px-3 py-3 font-medium"
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="block @[52rem]:table-row-group">
                  {rows.map((entry) => (
                    <tr
                      key={entry.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b p-3 last:border-b-0 @[52rem]:table-row @[52rem]:p-0"
                    >
                      <td className="col-start-1 row-start-3 text-xs text-muted-foreground @[52rem]:text-sm @[52rem]:px-3 @[52rem]:py-3">
                        <time dateTime={entry.createdAt}>
                          {dateLabel(entry.createdAt, locale)}
                        </time>
                      </td>
                      <td className="col-start-1 row-start-1 break-words font-semibold @[52rem]:font-normal @[52rem]:px-3 @[52rem]:py-3">
                        {actionName(entry.action)}
                      </td>
                      <td className="col-start-1 row-start-2 min-w-0 break-words @[52rem]:max-w-48 @[52rem]:px-3 @[52rem]:py-3">
                        {entry.actor.displayName || entry.actor.id}
                      </td>
                      <td className="col-span-2 min-w-0 break-all text-xs text-muted-foreground @[52rem]:text-sm @[52rem]:max-w-52 @[52rem]:px-3 @[52rem]:py-3">
                        <span className="text-muted-foreground @[52rem]:hidden">
                          {t("Target:")}{" "}
                        </span>
                        <span title={entry.targetId}>
                          {entry.targetId.length > 24
                            ? entry.targetId.slice(0, 8) +
                              "…" +
                              entry.targetId.slice(-4)
                            : entry.targetId}
                        </span>
                      </td>
                      <td className="col-start-2 row-start-1 row-span-3 @[52rem]:px-3 @[52rem]:py-3">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("View changes to %{target}", {
                            target: entry.targetId,
                          })}
                          aria-haspopup="dialog"
                          aria-expanded={selected === entry.id}
                          className="text-primary"
                          onClick={(event) => {
                            sourceButton.current = event.currentTarget;
                            setSelected(entry.id);
                          }}
                        >
                          <Eye aria-hidden="true" />
                          <span className="sr-only whitespace-nowrap @[28rem]:not-sr-only">
                            {t("View changes")}
                          </span>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {query.isFetchNextPageError ? errorPanel : null}
          {rows.length > 0 && (
            <p
              className="text-center text-xs text-muted-foreground"
              aria-live="polite"
            >
              {t("count", { count: rows.length })}
            </p>
          )}
          {hasNextPage && !historyError && (
            <div className="flex justify-center">
              <Button
                ref={sentinel}
                variant="outline"
                disabled={isFetching}
                onClick={() => void fetchNextPage({ cancelRefetch: false })}
              >
                {query.isFetchingNextPage ? t("Loading history…") : t("more")}
              </Button>
            </div>
          )}
          {selected && (
            <Sheet
              open
              onOpenChange={(open) => {
                if (!open) setSelected(undefined);
              }}
            >
              <SheetContent
                className="w-full min-w-0 gap-0 sm:max-w-xl"
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  sourceButton.current?.focus({ preventScroll: true });
                }}
              >
                <header className="shrink-0 border-b p-5 pr-12">
                  <SheetTitle>{t("Change details")}</SheetTitle>
                  <SheetDescription className="mt-1 font-medium text-primary">
                    {selectedEntry
                      ? actionName(selectedEntry.action)
                      : detail.data && !missingDetail
                        ? actionName(detail.data.action)
                        : null}
                  </SheetDescription>
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
                  {detail.isError ? (
                    <div role="alert" className="space-y-2">
                      <p className="text-sm text-destructive">
                        {missingDetail
                          ? t("This change is no longer available.")
                          : detail.error.message}
                      </p>
                      {!missingDetail && (
                        <Button
                          variant="outline"
                          className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
                          disabled={detail.isFetching}
                          onClick={() => void detail.refetch()}
                        >
                          <RotateCcw aria-hidden="true" />
                          <span className="sr-only sm:not-sr-only">
                            {t("Retry details")}
                          </span>
                        </Button>
                      )}
                    </div>
                  ) : null}
                  {detail.isPending || (!detail.data && !detail.isError) ? (
                    <p role="status">{t("Loading changes…")}</p>
                  ) : detail.data && !missingDetail ? (
                    <AuditDetail entry={detail.data} />
                  ) : null}
                </div>
              </SheetContent>
            </Sheet>
          )}
        </>
      ) : null}
    </section>
  );
}
export default function AuditBrowser(props: { scope: string; client: Client }) {
  const generation = useSessionGeneration();
  if (useSessionReadsPaused()) return null;
  return (
    <AuditView
      key={`${props.scope}:${generation}`}
      {...props}
      generation={generation}
    />
  );
}
