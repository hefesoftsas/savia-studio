import {
  FormColumnPicker,
  FormLabelsEditor,
  CollectionOptionsEditor,
  prepareSourceFormControls,
} from "./source-form-controls";
import { previewCell, type RecordSavePreview } from "./record-save-preview";
import { resolveFieldLabel } from "@savia/studio-shared/field-label-values";
import {
  CRM_INTEGRATION_COLUMN_KEY,
  hasCrmIntegrationColumn,
  orderRecordTableColumns as orderColumns,
} from "@savia/studio-shared/record-table-columns";
import { intlLocale, useAppLocale } from "@/i18n/core";
import { useMessages } from "@/i18n/core";
import { recordListMessages } from "@/i18n/locales/record-list";
import { currencyFormat } from "./field-value";
import { LocalizedFieldValue } from "./field-value-display";
import RecordHistorySettingsButton from "./record-history-settings";
import { supportsRecordHistory } from "./record-history-client";
import { useDebouncedSearch } from "./use-debounced-search";
import {
  RetainedListResults,
  type RecordListTotal,
} from "./retained-list-results";
import { RecordOriginLinks } from "./record-origin-links";
import { RecordActionButtons } from "./record-actions";
import {
  collectionCapabilities,
  supportsLocalRecordTools,
} from "./collection-capabilities";
import React, {
  Suspense,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
  useCallback,
  useMemo,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ListBase,
  ListContextProvider,
  removeEmpty,
  useListContext,
  useRecordContext,
  type ListBaseProps,
} from "ra-core";
import { SelectionToolbar } from "@/components/admin/selection-toolbar";
import {
  DataTableGrid as DataTable,
  prepareTableRows,
} from "@/components/admin/data-table-grid";
import { TableSkeleton } from "@/components/admin/table-skeleton";
import { Confirm } from "@/components/admin/confirm";
import {
  getListRecordOffset,
  ListPagination,
} from "@/components/admin/list-pagination";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRecordsPane } from "./use-records-pane";
import { MobileRecordList } from "./mobile-record-list";
import {
  StudioDrawer,
  prepareStudioDrawer,
  prepareTouchDrawer,
} from "./studio-drawer";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { toast } from "@/components/admin/toast";
import {
  ArchiveRestore,
  Search,
  Plus,
  Pencil,
  SlidersHorizontal,
  Trash2,
  Save,
  Table2,
  Columns3,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  X,
} from "lucide-react";
import {
  api,
  createStudioRequest,
  downloadCrm,
  listRecordIds,
  readCollectionSummary,
} from "./api";
import { formatRetryTime, retryDeadlineFromError } from "@/api/retry-after";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { getSessionGeneration } from "@/auth/session-scope";
import {
  retryIsBlocked,
  useRetryBlocked,
  useRetryDeadline,
} from "@/hooks/use-retry-blocked";
import { isReadAccessDenied, isReadMissing } from "@/queries/read-state";
import { recordDeletionPath, recordPath } from "./record-path";
import { writeMayHaveCommitted } from "./write-outcome";
import { getListObjectsQueryKey } from "./generated/studio";
import { getStudioRuntime } from "./runtime";
import { invalidateStudioRealtimeEvent } from "./studio-realtime";
import {
  fieldEntries,
  getPipeline,
  MAX_BULK_RECORDS,
  R2_ATTACHMENT_TYPE,
  usesNativeRecordStorage,
  type StudioObject,
  type StudioRecord,
} from "@savia/studio-shared/record-runtime";
import {
  formatMapLocationSummary,
  parseMapLocation,
} from "@savia/studio-shared/map-location-value";
import { recordsCsvFilename } from "@savia/studio-shared/records-csv-filename";
import { canonicalJson } from "@savia/studio-shared/canonical-json";
import { getScrollParent, syncScrollButtonPosition } from "./table-scroll";
import { resetRecordListViewport } from "./record-list-context";
import "./records.css";
import { RecordsCommandToolbar } from "./records-command-toolbar";
import {
  crmProviderLabel,
  isHubspotArchive,
  isHubspotConnectionUnavailable,
} from "./crm-provider";
type Condition = { field: string; op: string; value?: unknown };
type Settings = {
  q: string;
  searchField: string;
  stage: string;
  filters: { logic: "and" | "or"; conditions: Condition[] };
  columns: string[];
  columnOrder: string[];
  columnAliases: Record<string, string>;
  sort: { field: string; order: "ASC" | "DESC" };
  group: string;
  mode: "table" | "pipeline";
  perPage: number;
};
type TablePreferences = Pick<
  Settings,
  "columns" | "columnOrder" | "columnAliases"
>;
type ConfigTab = "table" | "form";
type SavedView = { id: string; name: string; config: Partial<Settings> };
type ViewsResponse = {
  data: SavedView[];
  default: { config?: Partial<TablePreferences> } | null;
  defaultRevision?: string;
};
const CRM_INTEGRATION_COLUMN_LABEL = "CRM";
const EMPTY_RECORDS: StudioRecord[] = [];
function recordLabel(record: StudioRecord) {
  for (const key of ["name", "displayName", "title", "subject"]) {
    const value = record[key];
    if (value !== null && value !== undefined && String(value).trim())
      return String(value);
  }
  return String(record.id);
}
const display = (v: unknown, locale = "es-CO") => {
  const location = parseMapLocation(v);
  if (location) return formatMapLocationSummary(location);
  return v === null || v === undefined || v === ""
    ? "—"
    : typeof v === "boolean"
      ? v
        ? locale.startsWith("en")
          ? "Yes"
          : locale.startsWith("pt")
            ? "Sim"
            : "Sí"
        : locale.startsWith("pt")
          ? "Não"
          : "No"
      : Array.isArray(v)
        ? v.join(", ")
        : String(v);
};
function displayCustomerEmail(value: unknown) {
  if (typeof value === "string" && value.trim().startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (
        Array.isArray(parsed) &&
        parsed.every((entry) => typeof entry === "string")
      )
        return parsed.join(", ");
    } catch {
      /* Preserve the source value if it is not JSON. */
    }
  }
  return display(value);
}
const money = (
  v: unknown,
  currency = "COP",
  decimals = 2,
  locale = "es-CO",
) => {
  const code = currency || "COP";
  try {
    return currencyFormat(locale, code, decimals).format(Number(v) || 0);
  } catch {
    return String(v ?? "");
  }
};

type HorizontalScrollState = {
  hasOverflow: boolean;
  canScrollLeft: boolean;
  canScrollRight: boolean;
};

function useHorizontalTableScroll(
  columns: string[],
  dataLength: number,
  enabled: boolean,
) {
  const shellRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<HorizontalScrollState>({
    hasOverflow: false,
    canScrollLeft: false,
    canScrollRight: false,
  });
  const signature = `${columns.join("|")}:${dataLength}`;

  useEffect(() => {
    const shell = shellRef.current;
    const viewport = shell?.querySelector(
      '[data-slot="table-container"]',
    ) as HTMLDivElement | null;
    if (!viewport) return;

    let rafId: number | null = null;
    let scrollContainer: HTMLElement | null = null;

    let lastLeft: number | undefined;
    let hasOverflow = false;
    const syncHorizontal = (left: number) => {
      lastLeft = left;
      const maxScrollLeft = Math.max(
        0,
        viewport.scrollWidth - viewport.clientWidth,
      );
      hasOverflow = maxScrollLeft > 1;
      const canScrollLeft = hasOverflow && left > 1;
      const canScrollRight = hasOverflow && left < maxScrollLeft - 1;
      setState((previous) =>
        previous.hasOverflow === hasOverflow &&
        previous.canScrollLeft === canScrollLeft &&
        previous.canScrollRight === canScrollRight
          ? previous
          : { hasOverflow, canScrollLeft, canScrollRight },
      );
    };

    // Vertical row scrolling leaves the horizontal controls unchanged.
    // Resize notifications still recompute overflow at the same offset.
    const onViewportScroll = () => {
      const left = viewport.scrollLeft;
      if (left !== lastLeft) syncHorizontal(left);
    };

    const syncVertical = () => {
      if (hasOverflow) syncScrollButtonPosition(shell, scrollContainer);
    };

    const onVerticalScroll = () => {
      if (!hasOverflow || rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncVertical();
      });
    };

    const syncAll = () => {
      const parent = getScrollParent(shell);
      if (parent !== scrollContainer) {
        scrollContainer?.removeEventListener("scroll", onVerticalScroll);
        scrollContainer = parent;
        parent?.addEventListener("scroll", onVerticalScroll, { passive: true });
      }
      syncHorizontal(viewport.scrollLeft);
      syncVertical();
    };

    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(syncAll);

    // ResizeObserver reports initial geometry after layout. Avoid forcing
    // synchronous style calculation while the first rows are mounting.
    if (!resizeObserver) syncAll();
    viewport.addEventListener("scroll", onViewportScroll, { passive: true });
    window.addEventListener("resize", syncAll);
    window.addEventListener("scroll", onVerticalScroll, { passive: true });
    resizeObserver?.observe(viewport);
    const table = viewport.querySelector("table");
    if (table) resizeObserver?.observe(table);
    if (shell) resizeObserver?.observe(shell);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      viewport.removeEventListener("scroll", onViewportScroll);
      window.removeEventListener("resize", syncAll);
      window.removeEventListener("scroll", onVerticalScroll);
      scrollContainer?.removeEventListener("scroll", onVerticalScroll);
      resizeObserver?.disconnect();
    };
  }, [signature, enabled]);

  function scrollByPage(direction: "left" | "right") {
    const viewport = shellRef.current?.querySelector(
      '[data-slot="table-container"]',
    ) as HTMLDivElement | null;
    if (!viewport) return;
    const amount = Math.max(240, Math.floor(viewport.clientWidth * 0.8));
    const reduceMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    viewport.scrollBy({
      left: direction === "left" ? -amount : amount,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }

  return { ...state, scrollByPage, shellRef };
}

function params(s: Settings, trash = false) {
  return {
    q: s.q,
    ...(s.searchField ? { searchField: s.searchField } : {}),
    stage: s.stage,
    filters: JSON.stringify(s.filters),
    trash: String(trash),
  };
}
function moveColumn(order: string[], source: string, target: string) {
  if (source === target) return order;
  const next = order.filter((key) => key !== source);
  const targetIndex = next.indexOf(target);
  if (targetIndex === -1) return order;
  next.splice(targetIndex, 0, source);
  return next;
}
function tablePreferences(settings: Settings): TablePreferences {
  return {
    columns: [...settings.columns],
    columnOrder: [...settings.columnOrder],
    columnAliases: { ...settings.columnAliases },
  };
}
function isTablePreferences(
  value: unknown,
): value is Partial<TablePreferences> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { columns, columnOrder, columnAliases } =
    value as Partial<TablePreferences>;
  const isColumnList = (list: unknown) =>
    list === undefined ||
    (Array.isArray(list) && list.every((key) => typeof key === "string"));
  return (
    isColumnList(columns) &&
    isColumnList(columnOrder) &&
    (columnAliases === undefined ||
      (columnAliases !== null &&
        typeof columnAliases === "object" &&
        !Array.isArray(columnAliases) &&
        Object.values(columnAliases).every(
          (alias) => typeof alias === "string",
        )))
  );
}
function normalizeTablePreferences(
  preferences: Partial<TablePreferences> | undefined,
  defaults: Settings,
  available: string[],
): TablePreferences {
  const availableSet = new Set(available);
  const hasCrmColumn = availableSet.has(CRM_INTEGRATION_COLUMN_KEY);
  const hasExplicitCrmVisibility =
    preferences?.columns?.includes(CRM_INTEGRATION_COLUMN_KEY) === true ||
    preferences?.columnOrder?.includes(CRM_INTEGRATION_COLUMN_KEY) === true;
  const columns = (preferences?.columns ?? defaults.columns).filter((key) =>
    availableSet.has(key),
  );
  const normalizedColumns =
    hasCrmColumn && !hasExplicitCrmVisibility
      ? [
          CRM_INTEGRATION_COLUMN_KEY,
          ...columns.filter((key) => key !== CRM_INTEGRATION_COLUMN_KEY),
        ]
      : columns;
  const orderedColumns = orderColumns(
    preferences?.columnOrder ?? preferences?.columns ?? defaults.columnOrder,
    available,
  );
  return {
    columns: hasCrmColumn
      ? [
          ...(normalizedColumns.includes(CRM_INTEGRATION_COLUMN_KEY)
            ? [CRM_INTEGRATION_COLUMN_KEY]
            : []),
          ...normalizedColumns.filter(
            (key) => key !== CRM_INTEGRATION_COLUMN_KEY,
          ),
        ]
      : normalizedColumns,
    columnOrder: hasCrmColumn
      ? [
          CRM_INTEGRATION_COLUMN_KEY,
          ...orderedColumns.filter((key) => key !== CRM_INTEGRATION_COLUMN_KEY),
        ]
      : orderedColumns,
    columnAliases: Object.fromEntries(
      Object.entries(preferences?.columnAliases ?? {}).filter(([key]) =>
        availableSet.has(key),
      ),
    ),
  };
}
function hasSameTablePreferences(
  left: TablePreferences,
  right: TablePreferences,
) {
  const sameList = (a: string[], b: string[]) =>
    a.length === b.length && a.every((value, index) => value === b[index]);
  const leftAliases = Object.keys(left.columnAliases);
  const rightAliases = Object.keys(right.columnAliases);
  return (
    sameList(left.columns, right.columns) &&
    sameList(left.columnOrder, right.columnOrder) &&
    leftAliases.length === rightAliases.length &&
    leftAliases.every(
      (key) => left.columnAliases[key] === right.columnAliases[key],
    )
  );
}
// Shell and editor updates need not redraw unchanged rows. List, locale and
// query subscriptions still update their consumers independently.
export default React.memo(Records);

function Records({
  object,
  preview,
  onOpen,
  initialConfigTab,
  onCollectionTotal,
  requestSource,
}: {
  object: StudioObject;
  onOpen: (record: StudioRecord) => void;
  initialConfigTab?: ConfigTab;
  preview?: RecordSavePreview;
  onCollectionTotal?: (result: RecordListTotal, unfiltered: boolean) => void;
  requestSource?: {
    cacheKey: string;
    editRecord: (record: StudioRecord) => Promise<void>;
    deleteRecord: (record: StudioRecord) => Promise<void>;
  };
}) {
  const labelLocale = useAppLocale();
  const phone = useIsMobile();
  const pane = useRecordsPane();
  const mobile = phone || pane.size === "compact";
  const showControlLabels = mobile || pane.size === "labeled";
  const compactTabs = showControlLabels;
  const uiLocale = intlLocale(labelLocale);

  const t = useMessages(recordListMessages);

  const capabilities = collectionCapabilities(object);
  const showTrash =
    !requestSource &&
    usesNativeRecordStorage(object) &&
    capabilities.read &&
    capabilities.restore === true;
  const source = object.config.studio?.collection;
  const isLinkedCollection = Boolean(source);
  const canConfigureSourceForm =
    !capabilities.schema && !capabilities.customFields;
  const managedCustomer = object.config.studio?.business === "managed-customer";
  const managedObject = ["managed-customer", "managed-agency"].includes(
    object.config.studio?.business ?? "",
  );
  const crmIntegrationColumnAvailable = hasCrmIntegrationColumn(object);
  const { availableFields, availableColumnKeys } = useMemo(() => {
    const availableFields = fieldEntries(object).filter(
      ([, field]) => field.type !== R2_ATTACHMENT_TYPE,
    );
    const fieldColumnKeys = availableFields.map(([key]) => key);
    return {
      availableFields,
      availableColumnKeys: crmIntegrationColumnAvailable
        ? [CRM_INTEGRATION_COLUMN_KEY, ...fieldColumnKeys]
        : fieldColumnKeys,
    };
  }, [object, crmIntegrationColumnAvailable]);
  const defaults = useMemo<Settings>(() => {
    const defaultFieldColumns = managedCustomer
      ? [
          "name",
          "agency_name",
          "person_type",
          "id_number",
          "email",
          "phone",
          "source",
        ].filter((name) => Boolean(object.config.fields[name]))
      : availableFields
          .filter(([, f]) => !f.hidden && f.type !== "Textarea")
          .map(([k]) => k);
    return {
      q: "",
      searchField: "",
      stage: "",
      filters: { logic: "and", conditions: [] },
      columns: crmIntegrationColumnAvailable
        ? [CRM_INTEGRATION_COLUMN_KEY, ...defaultFieldColumns]
        : defaultFieldColumns,
      columnOrder: availableColumnKeys,
      columnAliases: {},
      sort: {
        field:
          !supportsLocalRecordTools(object) && !managedCustomer
            ? (availableFields[0]?.[0] ?? "id")
            : "updated_at",
        order: "DESC",
      },
      group: "",
      mode: "table",
      perPage: 25,
    };
  }, [
    availableColumnKeys,
    availableFields,
    crmIntegrationColumnAvailable,
    managedCustomer,
    object,
  ]);
  const workspace = useRef(getStudioRuntime()).current;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const isCurrentWorkspace = () =>
    mounted.current &&
    workspace === getStudioRuntime() &&
    !getSessionReadsPaused() &&
    (workspace.sessionGeneration === undefined ||
      workspace.sessionGeneration === getSessionGeneration());
  const request = createStudioRequest(workspace);
  const [exportingCsv, setExportingCsv] = useState(false);
  const exportInProgress = useRef(false);
  const exportRetry = useRetryDeadline();
  const client = useQueryClient();
  const pipeline =
    requestSource || isLinkedCollection ? undefined : getPipeline(object);
  const views = useQuery({
    queryKey: ["views", object.name],
    queryFn: () => request<ViewsResponse>(`/views/${object.name}`),
    staleTime: 60_000,
    enabled: !requestSource,
  });
  const openFormSettings =
    initialConfigTab === "form" && canConfigureSourceForm;
  // Reuse the authorized view on the first render. Applying it after mount
  // briefly showed default columns and rebuilt the grid on every return.
  const [s, setS] = useState<Settings>(() =>
      views.data
        ? {
            ...defaults,
            ...normalizeTablePreferences(
              views.data.default?.config,
              defaults,
              availableColumnKeys,
            ),
          }
        : defaults,
    ),
    [config, setConfig] = useState(openFormSettings),
    [configTab, setConfigTab] = useState<ConfigTab>(
      openFormSettings ? "form" : "table",
    ),
    [columnQuery, setColumnQuery] = useState(""),
    [draggedColumn, setDraggedColumn] = useState<string | null>(null),
    [dropColumn, setDropColumn] = useState<string | null>(null),
    [name, setName] = useState(""),
    [trashOpen, setTrash] = useState(false),
    [viewId, setViewId] = useState(""),
    [pendingViewDeletion, setPendingViewDeletion] = useState<SavedView | null>(
      null,
    ),
    [savedTablePreferences, setSavedTablePreferences] =
      useState<TablePreferences>(() => tablePreferences(s)),
    [savingTablePreferences, setSavingTablePreferences] = useState(false),
    [formColumns, setFormColumns] = useState<1 | 2 | 3>(
      object.config.studio?.columns ?? 1,
    ),
    [savedFormColumns, setSavedFormColumns] = useState<1 | 2 | 3>(
      object.config.studio?.columns ?? 1,
    ),
    [savingFormColumns, setSavingFormColumns] = useState(false);
  const appliedDefaultFor = useRef<{
    objectName: string;
    revision?: string;
  } | null>(
    views.data
      ? {
          objectName: object.name,
          revision:
            typeof views.data.defaultRevision === "string"
              ? views.data.defaultRevision
              : undefined,
        }
      : null,
  );
  const mode = pipeline ? s.mode : "table";
  const stage = isLinkedCollection ? "" : s.stage;
  const savedViews = Array.isArray(views.data?.data)
    ? (views.data.data as SavedView[])
    : [];
  useEffect(() => {
    if (!views.data || appliedDefaultFor.current?.objectName === object.name)
      return;
    const preferences = normalizeTablePreferences(
      views.data.default?.config,
      defaults,
      availableColumnKeys,
    );
    setS((previous) =>
      hasSameTablePreferences(previous, preferences)
        ? previous
        : { ...previous, ...preferences },
    );
    setSavedTablePreferences((previous) =>
      hasSameTablePreferences(previous, preferences) ? previous : preferences,
    );
    appliedDefaultFor.current = {
      objectName: object.name,
      revision:
        typeof views.data.defaultRevision === "string"
          ? views.data.defaultRevision
          : undefined,
    };
  }, [availableColumnKeys, defaults, object.name, views.data]);
  useEffect(() => {
    if (!openFormSettings) return;
    setConfigTab("form");
    setConfig(true);
  }, [openFormSettings]);
  const trash = showTrash && trashOpen;
  useEffect(() => {
    if (!showTrash) setTrash(false);
  }, [showTrash]);
  const patch = (value: Partial<Settings>) => {
    setS((prev) => ({ ...prev, ...value }));
    setViewId("");
  };
  const applyDefaultView = () => {
    const preferences = normalizeTablePreferences(
      views.data?.default?.config,
      defaults,
      availableColumnKeys,
    );
    setS({ ...defaults, ...preferences });
    setSavedTablePreferences(preferences);
    appliedDefaultFor.current = {
      objectName: object.name,
      revision:
        typeof views.data?.defaultRevision === "string"
          ? views.data.defaultRevision
          : undefined,
    };
    setTrash(false);
    setViewId("");
  };
  const applySavedView = (view: SavedView) => {
    setS({
      ...defaults,
      ...view.config,
      ...normalizeTablePreferences(view.config, defaults, availableColumnKeys),
    });
    setTrash(false);
    setViewId(view.id);
  };
  const deleteSavedView = async () => {
    if (!pendingViewDeletion) return;
    const deleting = pendingViewDeletion;
    try {
      await api(`/views/${object.name}/${deleting.id}`, "DELETE");
      if (viewId === deleting.id) applyDefaultView();
      setPendingViewDeletion(null);
      await views.refetch();
      toast.success(t("Vista eliminada"));
    } catch (error) {
      toast.error((error as Error).message);
    }
  };
  const querySearch = useDebouncedSearch(s.q);
  const querySettings = {
    ...s,
    q: capabilities.search === false ? "" : querySearch,
    searchField:
      source?.kind === "crm" || capabilities.search === false
        ? ""
        : s.searchField,
    filters: capabilities.filter === false ? defaults.filters : s.filters,
    stage: capabilities.filter === false ? "" : stage,
  };
  const listFilter = removeEmpty({
    ...params(querySettings, trash),
    __collectionSearch: capabilities.search,
    __collectionFilter: capabilities.filter,
    __collectionSort: capabilities.sort,
  });
  // RecordsList supplies exactly this initial filter to ListBase with route
  // and store synchronization disabled. Subsequent edits still wait for
  // the controller to acknowledge the new filter before enabling export.
  const listFilterKey = JSON.stringify(listFilter);
  const [appliedListFilter, setAppliedListFilter] = useState(listFilterKey);
  const csvSearchPending =
    (capabilities.search !== false && s.q !== querySearch) ||
    (mode === "table" && appliedListFilter !== listFilterKey);
  const unfiltered =
    !trash &&
    (capabilities.search === false || !querySearch) &&
    (capabilities.filter === false ||
      (!stage && s.filters?.conditions?.length === 0));
  const reportListTotal = useCallback(
    (result: RecordListTotal) => {
      onCollectionTotal?.(result, unfiltered);
    },
    [onCollectionTotal, unfiltered],
  );
  const summaryGroup = s.group || pipeline?.field;
  const summaryParams = new URLSearchParams({
    ...params(querySettings, trash),
    group: summaryGroup ?? "",
  });
  const summaryScope = useMemo(
    () => ["summary", object.name, "grouped"] as const,
    [object.name],
  );
  const summary = useQuery({
    queryKey: [...summaryScope, summaryParams.toString()],
    queryFn: ({ signal }) =>
      readCollectionSummary(object.name, signal, summaryParams),
    enabled: !!summaryGroup,
    meta: {
      discardOnNotFound: true,
      discardOnError: isHubspotConnectionUnavailable,
    },
  });
  useEffect(() => {
    if (
      isReadAccessDenied(summary.error) ||
      isReadMissing(summary.error) ||
      isHubspotConnectionUnavailable(summary.error)
    )
      client.removeQueries({ queryKey: summaryScope, type: "inactive" });
  }, [client, summary.error, summaryScope]);
  const orderedColumnKeys = useMemo(
    () => orderColumns(s.columnOrder, availableColumnKeys),
    [s.columnOrder, availableColumnKeys],
  );
  const selectedColumns = useMemo(() => new Set(s.columns), [s.columns]);
  const visibleColumnKeys = useMemo(
    () => orderedColumnKeys.filter((key) => selectedColumns.has(key)),
    [orderedColumnKeys, selectedColumns],
  );
  const editingTable = config && configTab === "table";
  const normalizedColumnQuery = columnQuery.trim().toLocaleLowerCase(uiLocale);
  const showCrmIntegrationColumn =
    crmIntegrationColumnAvailable &&
    (!normalizedColumnQuery ||
      [
        CRM_INTEGRATION_COLUMN_LABEL,
        crmProviderLabel(object.config.studio?.collection?.sourceId ?? "CRM"),
      ].some((value) =>
        value.toLocaleLowerCase(uiLocale).includes(normalizedColumnQuery),
      ));
  const tableFields = editingTable
    ? orderedColumnKeys
        .map((key) => [key, object.config.fields[key]] as const)
        .filter((entry): entry is [string, NonNullable<(typeof entry)[1]>] =>
          Boolean(entry[1]),
        )
        .filter(([key, field]) => {
          if (!normalizedColumnQuery) return true;
          return [
            key,
            resolveFieldLabel(field, labelLocale),
            s.columnAliases[key] ?? "",
          ].some((value) =>
            value.toLocaleLowerCase(uiLocale).includes(normalizedColumnQuery),
          );
        })
    : [];
  const canExportCsv =
    !requestSource &&
    capabilities.list &&
    object.exportFields?.length !== 0 &&
    (!source ||
      source.kind === "domain" ||
      (source.kind === "crm" && source.sourceId === "hubspot"));
  const tablePreferencesDirty =
    editingTable && !hasSameTablePreferences(s, savedTablePreferences);
  const columnLabel = (key: string) =>
    key === CRM_INTEGRATION_COLUMN_KEY
      ? CRM_INTEGRATION_COLUMN_LABEL
      : s.columnAliases[key]?.trim() ||
        (object.config.fields[key]
          ? resolveFieldLabel(object.config.fields[key], labelLocale)
          : key);
  const reorderColumn = (source: string, target: string) =>
    patch({
      columnOrder: moveColumn(orderedColumnKeys, source, target),
    });
  const moveColumnBy = (key: string, offset: -1 | 1) => {
    if (columnQuery) return;
    const currentIndex = tableFields.findIndex(([name]) => name === key);
    const target = tableFields[currentIndex + offset]?.[0];
    if (currentIndex < 0 || !target) return;
    // Drag-and-drop inserts before a target. To move down by one, put the
    // next field first. Only user fields may move past each other.
    if (offset === 1) reorderColumn(target, key);
    else reorderColumn(key, target);
  };
  const exportCsv = async () => {
    if (
      exportInProgress.current ||
      csvSearchPending ||
      exportRetry.isBlockedNow()
    )
      return;
    const exportableColumnKeys = visibleColumnKeys.filter(
      (key) =>
        key !== CRM_INTEGRATION_COLUMN_KEY &&
        (object.exportFields?.includes(key) ?? true),
    );
    if (!exportableColumnKeys.length) {
      toast.error(t("Muestra al menos una columna antes de exportar."));
      return;
    }
    const query = new URLSearchParams({
      columns: JSON.stringify(exportableColumnKeys),
      headers: JSON.stringify(exportableColumnKeys.map(columnLabel)),
      trash: String(trash),
      ...(capabilities.filter === false
        ? {}
        : {
            filters: JSON.stringify(s.filters),
            ...(stage ? { stage } : {}),
          }),
      ...(capabilities.sort === false
        ? {}
        : { sort: s.sort.field, order: s.sort.order }),
      ...(capabilities.search === false
        ? {}
        : {
            q: querySettings.q,
            ...(querySettings.searchField
              ? { searchField: querySettings.searchField }
              : {}),
          }),
    });
    exportInProgress.current = true;
    setExportingCsv(true);
    try {
      const downloaded = await downloadCrm(
        `/api/export/${encodeURIComponent(object.name)}?${query}`,
        recordsCsvFilename(object.name),
        "text/csv",
      );
      if (downloaded) toast.success(t("CSV descargado"));
    } catch (error) {
      exportRetry.remember(retryDeadlineFromError(error));
      const retryTime = formatRetryTime(error, uiLocale);
      toast.error(
        (error as Error).message,
        retryTime
          ? {
              description: t("Puedes reintentar a partir de %{p0}.", {
                p0: retryTime,
              }),
            }
          : undefined,
      );
    } finally {
      exportInProgress.current = false;
      setExportingCsv(false);
    }
  };
  const saveTablePreferences = async () => {
    if (savingTablePreferences || !isCurrentWorkspace()) return;
    const preferences = tablePreferences(s);
    const baseline = appliedDefaultFor.current;
    const queryKey = ["views", object.name] as const;
    const refreshViews = async () => {
      const current = await request<
        ViewsResponse & { defaultRevision: string }
      >(`/views/${encodeURIComponent(object.name)}`, "GET", undefined, {
        cache: "no-store",
      });
      if (
        !isCurrentWorkspace() ||
        !current ||
        !Array.isArray(current.data) ||
        (current.default !== null &&
          !isTablePreferences(current.default?.config)) ||
        typeof current.defaultRevision !== "string" ||
        current.defaultRevision.length === 0
      )
        throw new Error(t("No se pudo confirmar el estado de la vista."));
      return current;
    };
    const showSavedPreferences = async (
      saved: TablePreferences,
      revision: string,
      options: { preserveDraft?: boolean; catalog?: ViewsResponse } = {},
    ) => {
      await client.cancelQueries({ queryKey, exact: true });
      if (!isCurrentWorkspace()) return false;
      appliedDefaultFor.current = { objectName: object.name, revision };
      setS((previous) =>
        options.preserveDraft && !hasSameTablePreferences(previous, preferences)
          ? previous
          : { ...previous, ...saved },
      );
      setSavedTablePreferences(saved);
      client.setQueryData<ViewsResponse>(
        queryKey,
        (previous) =>
          options.catalog ?? {
            data: previous?.data ?? [],
            default: { config: saved },
            defaultRevision: revision,
          },
      );
      return true;
    };
    setSavingTablePreferences(true);
    try {
      if (baseline?.objectName !== object.name || !baseline.revision) {
        const current = await refreshViews();
        const saved = normalizeTablePreferences(
          current.default?.config,
          defaults,
          availableColumnKeys,
        );
        if (
          !(await showSavedPreferences(saved, current.defaultRevision, {
            catalog: current,
          }))
        )
          return;
        toast.message(
          t(
            "Revisa las preferencias actuales y realiza un cambio antes de guardar.",
          ),
        );
        return;
      }

      try {
        const result = await request<{
          data?: { config?: Partial<TablePreferences>; revision?: string };
        }>(`/views/${encodeURIComponent(object.name)}/default`, "PUT", {
          config: preferences,
          expectedRevision: baseline.revision,
        });
        if (
          !result?.data ||
          !isTablePreferences(result.data.config) ||
          typeof result.data.revision !== "string" ||
          !result.data.revision
        )
          throw new Error(t("No se pudo confirmar el estado de la vista."));
        const saved = normalizeTablePreferences(
          result.data.config,
          defaults,
          availableColumnKeys,
        );
        if (
          await showSavedPreferences(saved, result.data.revision, {
            preserveDraft: true,
          })
        )
          toast.success(t("Cambios de tabla guardados"));
        return;
      } catch (error) {
        if (!isCurrentWorkspace()) return;
        const conflict = (error as { status?: unknown })?.status === 409;
        if (!conflict && !writeMayHaveCommitted(error)) throw error;
        let current: Awaited<ReturnType<typeof refreshViews>>;
        try {
          current = await refreshViews();
        } catch {
          if (isCurrentWorkspace())
            toast.error(
              t(
                "No se pudo confirmar el guardado ni cargar las preferencias actuales. Tus cambios siguen en pantalla; revisa antes de volver a guardar.",
              ),
            );
          return;
        }
        if (!isCurrentWorkspace()) return;
        const authoritative = normalizeTablePreferences(
          current.default?.config,
          defaults,
          availableColumnKeys,
        );
        const confirmed =
          !conflict &&
          current.default !== null &&
          hasSameTablePreferences(authoritative, preferences);
        if (
          !(await showSavedPreferences(authoritative, current.defaultRevision, {
            catalog: current,
            preserveDraft: confirmed,
          }))
        )
          return;
        if (confirmed) {
          toast.success(t("Cambios de tabla guardados"));
          return;
        }
        toast.error(
          t(
            conflict
              ? "La configuración de tabla cambió en el servidor. Revisa las preferencias actuales antes de guardar."
              : "No se pudo confirmar el guardado. Se muestran las preferencias actuales del servidor; revisa y vuelve a aplicar tus cambios.",
          ),
        );
        return;
      }
    } catch (error) {
      if (isCurrentWorkspace()) toast.error((error as Error).message);
    } finally {
      setSavingTablePreferences(false);
    }
  };
  const [formFields, setFormFields] = useState(object.config.fields);
  const [savedFormFields, setSavedFormFields] = useState(object.config.fields);
  const formDraftBaseline = useRef(object);
  const formFieldsDirty = useMemo(
    () =>
      formFields !== savedFormFields &&
      JSON.stringify(formFields) !== JSON.stringify(savedFormFields),
    [formFields, savedFormFields],
  );
  const formColumnsDirty = formColumns !== savedFormColumns || formFieldsDirty;
  const resetFormDraft = (source: StudioObject) => {
    formDraftBaseline.current = source;
    setFormFields(source.config.fields);
    setSavedFormFields(source.config.fields);
    const columns = source.config.studio?.columns ?? 1;
    setFormColumns(columns);
    setSavedFormColumns(columns);
  };
  useEffect(() => {
    const baseline = formDraftBaseline.current;
    const baselineCreatedAt = (
      baseline as StudioObject & { created_at?: string }
    ).created_at;
    const objectCreatedAt = (object as StudioObject & { created_at?: string })
      .created_at;
    const replaced =
      baseline.name !== object.name ||
      (baselineCreatedAt !== undefined &&
        objectCreatedAt !== undefined &&
        baselineCreatedAt !== objectCreatedAt);
    const advanced = (object.version ?? 1) > (baseline.version ?? 1);
    if (!savingFormColumns && (replaced || (!formColumnsDirty && advanced)))
      resetFormDraft(object);
  }, [
    formColumnsDirty,
    object,
    object.name,
    object.version,
    savingFormColumns,
  ]);
  const saveFormColumns = async () => {
    if (savingFormColumns || !isCurrentWorkspace()) return;
    const catalogKey = getListObjectsQueryKey();
    const baseline = formDraftBaseline.current;
    const baselineCreatedAt = (
      baseline as StudioObject & { created_at?: string }
    ).created_at;
    const cachedObjects = client.getQueryData<{ data?: StudioObject[] }>(
      catalogKey,
    )?.data;
    const cachedObject = cachedObjects?.find(
      (entry) => entry.name === object.name,
    );
    const currentObject =
      cachedObject && (cachedObject.version ?? 1) > (object.version ?? 1)
        ? cachedObject
        : object;
    const objectCreatedAt = (
      currentObject as StudioObject & { created_at?: string }
    ).created_at;
    const baselineVersion = baseline.version ?? 1;
    if (
      baseline.name !== currentObject.name ||
      baselineVersion !== (currentObject.version ?? 1) ||
      (baselineCreatedAt !== undefined &&
        objectCreatedAt !== undefined &&
        baselineCreatedAt !== objectCreatedAt)
    ) {
      resetFormDraft(currentObject);
      toast.error(
        t(
          "La estructura cambió. Revisa la configuración actual antes de guardar.",
        ),
      );
      return;
    }
    const submittedFields = formFields;
    const submittedColumns = formColumns;
    const hasSameCreationIdentity = (current: StudioObject) => {
      const currentCreatedAt = (
        current as StudioObject & { created_at?: string }
      ).created_at;
      return (
        typeof baselineCreatedAt === "string" &&
        currentCreatedAt === baselineCreatedAt
      );
    };
    const submittedMetadataMatches = (current: StudioObject) =>
      current.name === baseline.name &&
      canonicalJson([current.config.fields]) ===
        canonicalJson([submittedFields]) &&
      (current.config.studio?.columns ?? 1) === submittedColumns;
    type FormCatalog = {
      data: StudioObject[];
      [key: string]: unknown;
    };
    const updateCatalog = async (
      next: FormCatalog | ((previous: FormCatalog | undefined) => FormCatalog),
    ) => {
      await client.cancelQueries({ queryKey: catalogKey, exact: true });
      if (!isCurrentWorkspace()) return false;
      client.setQueryData<FormCatalog>(catalogKey, next);
      return true;
    };
    const refreshCatalog = async () => {
      const catalog = await request<FormCatalog>("/objects", "GET", undefined, {
        cache: "no-store",
      });
      if (!catalog || !Array.isArray(catalog.data) || !isCurrentWorkspace())
        throw new Error(t("No se pudo confirmar la estructura actual."));
      return catalog;
    };
    const acceptSavedForm = async (
      saved: StudioObject,
      catalog?: FormCatalog,
    ) => {
      const accepted = { ...baseline, ...saved };
      const updated = await updateCatalog(
        catalog ??
          ((previous) =>
            previous
              ? {
                  ...previous,
                  data: previous.data.map((entry) =>
                    entry.name === accepted.name ? accepted : entry,
                  ),
                }
              : { data: [accepted] }),
      );
      if (!updated) return false;
      formDraftBaseline.current = accepted;
      setSavedFormFields(accepted.config.fields);
      setSavedFormColumns(accepted.config.studio?.columns ?? 1);
      setFormFields((previous) =>
        canonicalJson([previous]) === canonicalJson([submittedFields])
          ? accepted.config.fields
          : previous,
      );
      setFormColumns((previous) =>
        previous === submittedColumns
          ? (accepted.config.studio?.columns ?? 1)
          : previous,
      );
      toast.success(t("Distribución del formulario guardada"));
      return true;
    };
    setSavingFormColumns(true);
    try {
      const payload: StudioObject = {
        ...baseline,
        version: baselineVersion,
        config: {
          ...baseline.config,
          fields: submittedFields,
          studio: { ...baseline.config.studio, columns: submittedColumns },
        },
      };
      try {
        const updated = await request<{ data?: StudioObject }>(
          `/objects/${encodeURIComponent(object.name)}`,
          "PUT",
          payload,
        );
        const receipt = updated?.data;
        const receiptCreatedAt = (
          receipt as (StudioObject & { created_at?: string }) | undefined
        )?.created_at;
        if (
          !receipt ||
          receipt.name !== baseline.name ||
          !Number.isSafeInteger(receipt.version) ||
          (receipt.version ?? 0) <= baselineVersion ||
          (receiptCreatedAt !== undefined &&
            baselineCreatedAt !== undefined &&
            receiptCreatedAt !== baselineCreatedAt)
        )
          throw new Error(t("No se pudo confirmar la estructura actual."));
        await acceptSavedForm(receipt);
        return;
      } catch (error) {
        if (!isCurrentWorkspace()) return;
        const conflict = (error as { status?: unknown })?.status === 409;
        if (!conflict && !writeMayHaveCommitted(error)) throw error;
        let catalog: FormCatalog;
        try {
          catalog = await refreshCatalog();
        } catch {
          if (isCurrentWorkspace())
            toast.error(
              t(
                "No se pudo confirmar el guardado. Tus cambios siguen en pantalla; revisa antes de volver a guardar.",
              ),
            );
          return;
        }
        if (!isCurrentWorkspace()) return;
        const current = catalog.data.find(
          (entry) => entry.name === baseline.name,
        );
        if (
          !conflict &&
          current &&
          hasSameCreationIdentity(current) &&
          (current.version ?? 1) > baselineVersion &&
          submittedMetadataMatches(current)
        ) {
          await acceptSavedForm(current, catalog);
          return;
        }
        const currentVersion = current?.version ?? 1;
        const currentCreatedAt = (
          current as (StudioObject & { created_at?: string }) | undefined
        )?.created_at;
        const replaced = Boolean(
          current &&
          baselineCreatedAt !== undefined &&
          currentCreatedAt !== baselineCreatedAt,
        );
        const advanced = Boolean(current && currentVersion > baselineVersion);
        if (!(await updateCatalog(catalog))) return;
        if ((advanced || replaced) && current) {
          resetFormDraft(current);
          toast.error(
            t(
              "La estructura cambió. Revisa la configuración actual antes de guardar.",
            ),
          );
          return;
        }
        if (conflict && current) {
          toast.error((error as Error).message);
          return;
        }
        toast.error(
          t(
            current
              ? "No se pudo confirmar el guardado. Tus cambios siguen en pantalla; revisa antes de volver a guardar."
              : "La pantalla ya no está disponible. Recarga la lista para continuar.",
          ),
        );
      }
    } catch (error) {
      if (isCurrentWorkspace()) toast.error((error as Error).message);
    } finally {
      setSavingFormColumns(false);
    }
  };
  return (
    <>
      <div
        ref={pane.ref}
        className="records-panel"
        data-compact-pane={mobile || undefined}
        data-narrow-pane={(pane.size === "compact" && !phone) || undefined}
        data-labeled-controls={showControlLabels || undefined}
      >
        <div className="records-panel-toolbar">
          <div className="view-tabs">
            {compactTabs && savedViews.length > 0 && (
              <select
                className="select-input"
                aria-label={t("Mis vistas")}
                value={viewId}
                onChange={(event) => {
                  const selected = savedViews.find(
                    (view) => view.id === event.target.value,
                  );
                  if (selected) applySavedView(selected);
                }}
              >
                <option value="" disabled>
                  {t("Mis vistas")}
                </option>
                {savedViews.map((view) => (
                  <option key={view.id} value={view.id}>
                    {view.name}
                  </option>
                ))}
              </select>
            )}
            <button
              className={!viewId ? "selected" : ""}
              onClick={applyDefaultView}
            >
              {t("Todos los registros")}
            </button>
            {!compactTabs &&
              savedViews.map((view) => (
                <span className="view-tab" key={view.id}>
                  <button
                    className={viewId === view.id ? "selected" : ""}
                    onClick={() => applySavedView(view)}
                  >
                    {view.name}
                  </button>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("Eliminar vista %{p0}", {
                          p0: view.name,
                        })}
                        onClick={() => setPendingViewDeletion(view)}
                      >
                        <Trash2 size={13} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      {t("Eliminar vista")}
                    </TooltipContent>
                  </Tooltip>
                </span>
              ))}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="save-view-trigger"
                  aria-label={t("Configurar vista")}
                  aria-expanded={config}
                  onPointerEnter={prepareStudioDrawer}
                  onFocus={prepareStudioDrawer}
                  onClick={() => {
                    setColumnQuery("");
                    setConfigTab("table");
                    setConfig(true);
                  }}
                >
                  <SlidersHorizontal size={14} />
                  {showControlLabels && (
                    <span className="mobile-command-label">
                      {t("Configurar vista")}
                    </span>
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {t("Configurar vista")}
              </TooltipContent>
            </Tooltip>
          </div>
          {!mobile && !requestSource && (
            <div className="records-history-action">
              <RecordHistorySettingsButton object={object} />
            </div>
          )}
          <RecordsCommandToolbar
            object={object}
            compact={mobile}
            showControlLabels={showControlLabels}
            capabilities={capabilities}
            searchField={s.searchField}
            searchQuery={s.q}
            onSearchFieldChange={(searchField) => patch({ searchField })}
            onSearchQueryChange={(q) => patch({ q })}
            searchOptions={visibleColumnKeys.map((key) => ({
              key,
              label: columnLabel(key),
            }))}
            filters={s.filters}
            onFiltersChange={(filters) => patch({ filters })}
            canImportCsv={
              !requestSource &&
              capabilities.create &&
              supportsLocalRecordTools(object)
            }
            canExportCsv={canExportCsv}
            csvExportBlocked={csvSearchPending || exportRetry.blocked}
            exportingCsv={exportingCsv}
            onExportCsv={() => void exportCsv()}
            trash={trash}
            onTrashToggle={() => {
              setTrash(!trash);
              patch({ mode: "table" });
            }}
            showPipelineToggle={Boolean(pipeline)}
            mode={mode}
            onModeChange={(mode) => patch({ mode })}
            stage={stage}
            onStageChange={(stage) => patch({ stage })}
            pipelineFieldLabel={
              pipeline?.field
                ? object.config.fields[pipeline.field]
                  ? resolveFieldLabel(
                      object.config.fields[pipeline.field],
                      labelLocale,
                    )
                  : undefined
                : undefined
            }
            stageOptions={
              pipeline?.field
                ? (object.config.fields[pipeline.field].options ?? []).map(
                    (option) => ({
                      value: String(option.value),
                      label: option.label,
                    }),
                  )
                : []
            }
            showTrash={showTrash}
            secondaryActions={
              mobile &&
              !requestSource &&
              capabilities.schema &&
              supportsRecordHistory(object) ? (
                <RecordHistorySettingsButton object={object} />
              ) : undefined
            }
          />
        </div>
        <div className="records-panel-body">
          {summary.error && (
            <CollectionReadError
              error={summary.error}
              fetching={summary.isFetching}
              onRetry={() => void summary.refetch()}
              retryLabel={t("Reintentar resumen")}
            />
          )}
          {summary.data && (
            <div className="summary-strip">
              {summary.data.data.map((g) => (
                <div key={String(g.value)}>
                  <span>{display(g.value, uiLocale)}</span>
                  <strong>
                    {g.count} {t("registros")}
                  </strong>
                  {pipeline?.amountField && (
                    <small>
                      {money(
                        g.amount,
                        String(
                          object.config.fields[pipeline.amountField]?.config
                            ?.currency || "COP",
                        ),
                        typeof object.config.fields[pipeline.amountField]
                          ?.config?.decimals === "number"
                          ? Number(
                              object.config.fields[pipeline.amountField]?.config
                                ?.decimals,
                            )
                          : object.config.fields[pipeline.amountField]?.config
                                ?.integer
                            ? 0
                            : 2,
                        uiLocale,
                      )}
                    </small>
                  )}
                </div>
              ))}
            </div>
          )}
          {mode === "pipeline" && pipeline && !trash ? (
            <div className="kanban">
              {(object.config.fields[pipeline.field].options ?? [])
                .filter((o) => !stage || o.value === stage)
                .map((o) => (
                  <PipelineColumn
                    key={String(o.value)}
                    object={object}
                    settings={querySettings}
                    stage={String(o.value)}
                    label={o.label}
                    onOpen={onOpen}
                  />
                ))}
              {!stage && (
                <PipelineColumn
                  object={object}
                  settings={querySettings}
                  stage=""
                  label={t("Sin etapa")}
                  onOpen={onOpen}
                />
              )}
            </div>
          ) : (
            <RecordsList
              key={`${object.name}:${trash}`}
              resource={object.name}
              perPage={s.perPage}
              sort={s.sort}
              filter={listFilter}
              onFilterApplied={setAppliedListFilter}
              queryOptions={
                requestSource
                  ? {
                      meta: { requestSource: requestSource.cacheKey },
                      retry: false,
                    }
                  : undefined
              }
              disableSyncWithLocation
              storeKey={false}
            >
              <RetainedListResults
                scope={`${workspace.localWorkspace?.scope ?? workspace.apiBasePath}:${object.name}:${trash}`}
                onListTotal={onCollectionTotal ? reportListTotal : undefined}
              >
                <RecordTable
                  mobile={mobile}
                  showControlLabels={showControlLabels}
                  preview={preview}
                  object={object}
                  columnAliases={s.columnAliases}
                  columns={visibleColumnKeys}
                  trash={trash}
                  editRecord={requestSource?.editRecord}
                  deleteRecord={requestSource?.deleteRecord}
                  onOpen={onOpen}
                  desiredSort={s.sort}
                  desiredPerPage={s.perPage}
                  onPerPage={(perPage) =>
                    setS((prev) => ({ ...prev, perPage }))
                  }
                  onSort={(sort) => setS((prev) => ({ ...prev, sort }))}
                  onConfigureColumns={() => {
                    setConfigTab("table");
                    setConfig(true);
                  }}
                />
              </RetainedListResults>
            </RecordsList>
          )}
        </div>
      </div>
      {config && (
        <StudioDrawer
          title={t("Configurar vista")}
          className={
            "view-config-drawer" +
            (showControlLabels && !phone ? " view-config-drawer-touch" : "")
          }
          onClose={() => {
            setConfig(false);
            setColumnQuery("");
          }}
          header={({ DrawerHeader, DrawerTitle, DrawerDescription }) => (
            <DrawerHeader className="view-config-header">
              <div className="view-config-title-row">
                <div>
                  <DrawerTitle>{t("Configurar vista")}</DrawerTitle>
                  <DrawerDescription>
                    {configTab === "form"
                      ? t(
                          "Define cómo se distribuyen los campos al crear y editar.",
                        )
                      : showControlLabels
                        ? t(
                            "Elige qué campos ver y usa las flechas para ordenarlos.",
                          )
                        : t(
                            "Ajusta los nombres, la visibilidad y el orden de esta tabla.",
                          )}
                  </DrawerDescription>
                </div>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("Cerrar configuración")}
                      onClick={() => setConfig(false)}
                    >
                      <X size={17} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    {t("Cerrar configuración")}
                  </TooltipContent>
                </Tooltip>
              </div>
              {configTab === "table" && (
                <p className="view-config-count" role="status">
                  {visibleColumnKeys.length} {t("de")}{" "}
                  {availableColumnKeys.length} {t("columnas visibles")}
                </p>
              )}
              {canConfigureSourceForm && (
                <div
                  className="view-config-tabs"
                  role="tablist"
                  aria-label={t("Área a configurar")}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={configTab === "table"}
                    onClick={() => setConfigTab("table")}
                  >
                    {t("Tabla")}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={configTab === "form"}
                    onFocus={prepareSourceFormControls}
                    onPointerEnter={prepareSourceFormControls}
                    onClick={() => setConfigTab("form")}
                  >
                    {t("Formulario")}
                  </button>
                </div>
              )}
            </DrawerHeader>
          )}
        >
          <div className="view-config">
            {canConfigureSourceForm && configTab === "form" && (
              <Suspense
                fallback={<p role="status">{t("Cargando configuración…")}</p>}
              >
                <section
                  className="view-config-form"
                  aria-label={t("Formulario")}
                >
                  <h3>{t("Distribución del formulario")}</h3>
                  <FormColumnPicker
                    className="form-column-picker--compact"
                    name="view-form-columns"
                    value={formColumns}
                    onChange={setFormColumns}
                  />
                  <FormLabelsEditor
                    fields={formFields}
                    onChange={setFormFields}
                  />
                  <CollectionOptionsEditor
                    object={object}
                    fields={formFields}
                    onChange={setFormFields}
                  />
                </section>
              </Suspense>
            )}
            {editingTable && (
              <>
                <section
                  className="view-config-columns"
                  aria-label={t("Columnas de la tabla")}
                >
                  <div className="view-config-search">
                    <Search size={16} aria-hidden="true" />
                    <label
                      className="view-config-sr-only"
                      htmlFor="column-search"
                    >
                      {t("Buscar columna")}
                    </label>
                    <Input
                      id="column-search"
                      type="search"
                      aria-label={t("Buscar columna")}
                      placeholder={t("Buscar columna")}
                      value={columnQuery}
                      onChange={(event) => setColumnQuery(event.target.value)}
                    />
                  </div>
                  <div className="view-config-actions">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t("Mostrar todas las columnas")}
                      onClick={() => patch({ columns: availableColumnKeys })}
                    >
                      {t("Mostrar todas")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t("Ocultar todas las columnas")}
                      onClick={() => patch({ columns: [] })}
                    >
                      {t("Ocultar todas")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t("Restablecer columnas")}
                      onClick={() =>
                        patch({
                          columns: defaults.columns,
                          columnOrder: defaults.columnOrder,
                          columnAliases: defaults.columnAliases,
                        })
                      }
                    >
                      {t("Restablecer")}
                    </Button>
                  </div>
                  {columnQuery && (
                    <p className="view-config-search-hint">
                      {t("Borra la búsqueda para reordenar columnas.")}
                    </p>
                  )}
                  {showCrmIntegrationColumn || tableFields.length ? (
                    <ol
                      className="view-column-list"
                      aria-label={t("Columnas de la tabla")}
                    >
                      {showCrmIntegrationColumn && (
                        <li
                          aria-label={t("Columna %{p0}", {
                            p0: CRM_INTEGRATION_COLUMN_LABEL,
                          })}
                          className="view-column-item view-column-item--system"
                        >
                          {!showControlLabels && (
                            <button
                              aria-label={t("Reordenar CRM (columna fija)")}
                              className="view-column-grip"
                              disabled
                              title={t("La columna CRM permanece al inicio")}
                              type="button"
                            >
                              <GripVertical aria-hidden="true" size={17} />
                            </button>
                          )}
                          <div className="view-column-details">
                            <strong className="view-column-system-label">
                              {CRM_INTEGRATION_COLUMN_LABEL}
                            </strong>
                            <span className="view-column-source">
                              {t("Integración del registro")}
                            </span>
                          </div>
                          <label className="view-column-visibility">
                            <Switch
                              aria-label={t("Visible %{p0}", {
                                p0: CRM_INTEGRATION_COLUMN_LABEL,
                              })}
                              checked={selectedColumns.has(
                                CRM_INTEGRATION_COLUMN_KEY,
                              )}
                              onCheckedChange={(checked) =>
                                patch({
                                  columns: checked
                                    ? [
                                        CRM_INTEGRATION_COLUMN_KEY,
                                        ...s.columns.filter(
                                          (column) =>
                                            column !==
                                            CRM_INTEGRATION_COLUMN_KEY,
                                        ),
                                      ]
                                    : s.columns.filter(
                                        (column) =>
                                          column !== CRM_INTEGRATION_COLUMN_KEY,
                                      ),
                                })
                              }
                            />
                            <span>
                              {selectedColumns.has(CRM_INTEGRATION_COLUMN_KEY)
                                ? t("Visible")
                                : t("Oculta")}
                            </span>
                          </label>
                        </li>
                      )}
                      {tableFields.map(([key, field], index) => (
                        <li
                          aria-label={t("Campo %{p0}", {
                            p0: resolveFieldLabel(field, labelLocale),
                          })}
                          className={`view-column-item${
                            draggedColumn === key ? " is-dragging" : ""
                          }${dropColumn === key ? " is-drop-target" : ""}`}
                          key={key}
                          onDragOver={(event) => {
                            if (!draggedColumn || columnQuery) return;
                            event.preventDefault();
                            setDropColumn(key);
                          }}
                          onDrop={(event) => {
                            event.preventDefault();
                            if (draggedColumn && !columnQuery)
                              reorderColumn(draggedColumn, key);
                            setDraggedColumn(null);
                            setDropColumn(null);
                          }}
                        >
                          {!showControlLabels && (
                            <button
                              aria-label={t(
                                "Reordenar %{p0} con Alt y las flechas",
                                {
                                  p0: columnLabel(key),
                                },
                              )}
                              className="view-column-grip"
                              disabled={Boolean(columnQuery)}
                              draggable={!columnQuery}
                              onDragEnd={() => {
                                setDraggedColumn(null);
                                setDropColumn(null);
                              }}
                              onDragStart={(event) => {
                                if (columnQuery) return;
                                if (event.dataTransfer)
                                  event.dataTransfer.effectAllowed = "move";
                                setDraggedColumn(key);
                              }}
                              onKeyDown={(event) => {
                                if (!event.altKey) return;
                                if (event.key === "ArrowUp") {
                                  event.preventDefault();
                                  moveColumnBy(key, -1);
                                }
                                if (event.key === "ArrowDown") {
                                  event.preventDefault();
                                  moveColumnBy(key, 1);
                                }
                              }}
                              type="button"
                              title={t("Arrastra para reordenar")}
                            >
                              <GripVertical aria-hidden="true" size={17} />
                            </button>
                          )}
                          <div className="view-column-details">
                            <label
                              className="view-column-alias"
                              htmlFor={`column-alias-${key}`}
                            >
                              <span className="view-config-sr-only">
                                {t("Alias de")}{" "}
                                {resolveFieldLabel(field, labelLocale)}
                              </span>
                              <Input
                                id={`column-alias-${key}`}
                                aria-label={t("Alias de %{p0}", {
                                  p0: resolveFieldLabel(field, labelLocale),
                                })}
                                maxLength={100}
                                value={
                                  s.columnAliases[key] ??
                                  resolveFieldLabel(field, labelLocale)
                                }
                                onChange={(event) =>
                                  patch({
                                    columnAliases: {
                                      ...s.columnAliases,
                                      [key]: event.target.value,
                                    },
                                  })
                                }
                              />
                            </label>
                            {(!mobile ||
                              columnLabel(key) !==
                                resolveFieldLabel(field, labelLocale)) && (
                              <span className="view-column-source">
                                {t("Campo de origen:")}{" "}
                                {mobile
                                  ? resolveFieldLabel(field, labelLocale)
                                  : key}
                              </span>
                            )}
                          </div>
                          <label className="view-column-visibility">
                            <Switch
                              aria-label={t("Visible %{p0}", {
                                p0: resolveFieldLabel(field, labelLocale),
                              })}
                              checked={selectedColumns.has(key)}
                              onCheckedChange={(checked) =>
                                patch({
                                  columns: checked
                                    ? [...s.columns, key]
                                    : s.columns.filter(
                                        (column) => column !== key,
                                      ),
                                })
                              }
                            />
                            <span>
                              {selectedColumns.has(key)
                                ? t("Visible")
                                : t("Oculta")}
                            </span>
                          </label>
                          {showControlLabels && (
                            <div className="view-column-moves">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                aria-label={t("Subir %{p0}", {
                                  p0: columnLabel(key),
                                })}
                                disabled={Boolean(columnQuery) || index === 0}
                                onClick={() => moveColumnBy(key, -1)}
                              >
                                <ArrowUp aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                aria-label={t("Bajar %{p0}", {
                                  p0: columnLabel(key),
                                })}
                                disabled={
                                  Boolean(columnQuery) ||
                                  index === tableFields.length - 1
                                }
                                onClick={() => moveColumnBy(key, 1)}
                              >
                                <ArrowDown aria-hidden="true" />
                              </Button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="view-config-empty">
                      {t("No encontramos columnas con ese nombre.")}
                    </p>
                  )}
                </section>
                {(capabilities.sort !== false ||
                  supportsLocalRecordTools(object)) && (
                  <section
                    className="view-config-advanced"
                    aria-label={t("Orden y agrupación")}
                  >
                    <h3>{t("Orden y agrupación")}</h3>
                    {capabilities.sort !== false && (
                      <>
                        <label>
                          {t("Ordenar por")}
                          <select
                            className="select-input"
                            value={s.sort.field}
                            onChange={(e) =>
                              patch({
                                sort: { ...s.sort, field: e.target.value },
                              })
                            }
                          >
                            {supportsLocalRecordTools(object) && (
                              <option value="updated_at">
                                {t("Última actualización")}
                              </option>
                            )}
                            {availableFields.map(([key, f]) => (
                              <option key={key} value={key}>
                                {f.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <select
                          aria-label={t("Dirección del orden")}
                          className="select-input"
                          value={s.sort.order}
                          onChange={(e) =>
                            patch({
                              sort: {
                                ...s.sort,
                                order: e.target.value as "ASC" | "DESC",
                              },
                            })
                          }
                        >
                          <option value="ASC">{t("Ascendente")}</option>
                          <option value="DESC">{t("Descendente")}</option>
                        </select>
                      </>
                    )}
                    {supportsLocalRecordTools(object) && (
                      <label>
                        {t("Agrupar resumen por")}
                        <select
                          className="select-input"
                          value={s.group}
                          onChange={(e) => patch({ group: e.target.value })}
                        >
                          <option value="">
                            {pipeline
                              ? t("Etapa del pipeline")
                              : t("Sin agrupación")}
                          </option>
                          {availableFields
                            .filter(([, f]) => !f.config?.multiple)
                            .map(([key, f]) => (
                              <option key={key} value={key}>
                                {f.label}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                  </section>
                )}
                <section
                  className="view-config-advanced view-config-saved"
                  aria-label={t("Guardar vista")}
                >
                  <h3>{t("Guardar vista")}</h3>
                  <form
                    className="save-view-row"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await api(`/views/${object.name}`, "POST", {
                          name,
                          config: s,
                        });
                        setName("");
                        await views.refetch();
                        toast.success(t("Vista guardada"));
                      } catch (e) {
                        toast.error((e as Error).message);
                      }
                    }}
                  >
                    <Input
                      required
                      maxLength={80}
                      aria-label={t("Nombre de vista")}
                      placeholder={t("Nombre de esta vista")}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                    <Button type="submit">
                      <Save size={15} />
                      {t("Guardar vista")}
                    </Button>
                  </form>
                  {savedViews.length > 0 && (
                    <section
                      className="view-saved-list"
                      aria-label={t("Mis vistas")}
                    >
                      <h4>{t("Mis vistas")}</h4>
                      <ul>
                        {savedViews.map((view) => (
                          <li key={view.id}>
                            <button
                              className={viewId === view.id ? "selected" : ""}
                              type="button"
                              onClick={() => applySavedView(view)}
                            >
                              {view.name}
                            </button>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={t("Eliminar vista %{p0}", {
                                    p0: view.name,
                                  })}
                                  onClick={() => setPendingViewDeletion(view)}
                                >
                                  <Trash2 size={14} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent side="bottom" sideOffset={6}>
                                {t("Eliminar vista")}
                              </TooltipContent>
                            </Tooltip>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </section>
              </>
            )}
          </div>
          <footer className="view-config-footer">
            {configTab === "form" ? (
              <>
                <p className="view-config-save-status" role="status">
                  {savingFormColumns
                    ? t("Guardando cambios…")
                    : formColumnsDirty
                      ? t("Cambios sin guardar")
                      : t("Cambios guardados")}
                </p>
                <Button
                  type="button"
                  disabled={!formColumnsDirty || savingFormColumns}
                  onClick={() => void saveFormColumns()}
                >
                  <Save size={15} />
                  {savingFormColumns ? t("Guardando…") : t("Guardar cambios")}
                </Button>
              </>
            ) : (
              <>
                <p className="view-config-save-status" role="status">
                  {savingTablePreferences
                    ? t("Guardando cambios…")
                    : tablePreferencesDirty
                      ? t("Cambios sin guardar")
                      : t("Cambios guardados")}
                </p>
                <Button
                  type="button"
                  disabled={!tablePreferencesDirty || savingTablePreferences}
                  onClick={() => void saveTablePreferences()}
                >
                  <Save size={15} />
                  {savingTablePreferences
                    ? t("Guardando…")
                    : t("Guardar cambios")}
                </Button>
              </>
            )}
          </footer>
        </StudioDrawer>
      )}
      <Confirm
        isOpen={Boolean(pendingViewDeletion)}
        title={t("Eliminar vista %{p0}", {
          p0: pendingViewDeletion?.name ?? "",
        })}
        content={t(
          "Se eliminará la vista “%{p0}”. Esta acción no se puede deshacer.",
          { p0: pendingViewDeletion?.name ?? "" },
        )}
        confirm="Eliminar"
        confirmColor="warning"
        onClose={() => setPendingViewDeletion(null)}
        onConfirm={() => void deleteSavedView()}
      />
    </>
  );
}
function RecordsList({
  children,
  filter,
  onFilterApplied,
  queryOptions,
  ...props
}: ListBaseProps & {
  filter: Record<string, unknown>;
  onFilterApplied: (key: string) => void;
  queryOptions?: ListBaseProps["queryOptions"];
}) {
  const initialFilter = useRef(filter);
  return (
    <ListBase
      {...props}
      queryOptions={queryOptions}
      filterDefaultValues={initialFilter.current}
    >
      <RecordsListContent filter={filter} onFilterApplied={onFilterApplied}>
        {children}
      </RecordsListContent>
    </ListBase>
  );
}

function RecordsListContent({
  children,
  filter,
  onFilterApplied,
}: {
  children: React.ReactNode;
  filter: Record<string, unknown>;
  onFilterApplied: (key: string) => void;
}) {
  const context = useListContext();
  const { setFilters, filterValues } = context;
  const filterKey = JSON.stringify(filter);
  const appliedKey = JSON.stringify(filterValues);
  const requestedFilter = useRef(filterKey);
  useLayoutEffect(() => {
    if (requestedFilter.current === filterKey) return;
    requestedFilter.current = filterKey;
    // setFilters updates the filter and the first page in one controller action.
    setFilters(filter);
  }, [filter, filterKey, setFilters]);
  useLayoutEffect(() => {
    onFilterApplied(appliedKey);
  }, [appliedKey, onFilterApplied]);
  return (
    <ListContextProvider
      value={
        appliedKey === filterKey
          ? context
          : { ...context, isPlaceholderData: true }
      }
    >
      {children}
    </ListContextProvider>
  );
}

function RecordTable({
  mobile,
  showControlLabels,
  object,
  preview,
  columns,
  columnAliases,
  trash,
  editRecord,
  deleteRecord,
  onOpen,
  onSort,
  desiredSort,
  desiredPerPage,
  onPerPage,
  onConfigureColumns,
}: {
  mobile: boolean;
  showControlLabels: boolean;
  object: StudioObject;
  columns: string[];
  columnAliases: Record<string, string>;
  preview?: RecordSavePreview;
  trash: boolean;
  editRecord?: (record: StudioRecord) => Promise<void>;
  deleteRecord?: (record: StudioRecord) => Promise<void>;
  onOpen: (r: StudioRecord) => void;
  onSort: (sort: Settings["sort"]) => void;
  desiredSort: Settings["sort"];
  desiredPerPage: number;
  onPerPage: (n: number) => void;
  onConfigureColumns: () => void;
}) {
  const t = useMessages(recordListMessages);
  const labelLocale = useAppLocale();

  const {
    refetch,
    data = EMPTY_RECORDS,
    total,
    isPending,
    error,
    sort,
    setSort,
    page,
    perPage,
    filter,
    filterValues,
    meta,
    hasNextPage,
    setPerPage,
    selectedIds = [],
    onToggleItem,
  } = useListContext<StudioRecord>();
  useEffect(() => prepareTableRows(perPage), [perPage]);
  const listContextKey = JSON.stringify([
    filter,
    filterValues,
    sort,
    page,
    perPage,
  ]);
  const resultsRef = useRef<HTMLElement>(null);
  const previousListContext = useRef(listContextKey);
  const { canScrollLeft, canScrollRight, hasOverflow, scrollByPage, shellRef } =
    useHorizontalTableScroll(columns, data.length, !mobile);
  useLayoutEffect(() => {
    const previousContext = previousListContext.current;
    if (previousContext === listContextKey) return;
    previousListContext.current = listContextKey;
    const viewport = shellRef.current?.querySelector(
      '[data-slot="table-container"]',
    ) as HTMLDivElement | null;
    resetRecordListViewport(previousContext, listContextKey, viewport);
  }, [listContextKey, shellRef]);
  useEffect(() => {
    if (sort.field !== desiredSort.field || sort.order !== desiredSort.order)
      setSort(desiredSort);
  }, [desiredSort.field, desiredSort.order]);
  useEffect(() => {
    if (perPage !== desiredPerPage) setPerPage(desiredPerPage);
  }, [desiredPerPage]);
  useEffect(() => {
    if (perPage !== desiredPerPage) onPerPage(perPage);
  }, [perPage]);
  useEffect(() => {
    if (sort.field !== desiredSort.field || sort.order !== desiredSort.order)
      onSort(sort);
  }, [sort.field, sort.order]);
  const primaryColumnKey = columns.find(
    (key) => key !== CRM_INTEGRATION_COLUMN_KEY,
  );
  const canBulkDelete =
    columns.length > 0 &&
    !trash &&
    !deleteRecord &&
    usesNativeRecordStorage(object) &&
    collectionCapabilities(object).delete;
  const rowOffset = getListRecordOffset(page ?? 1, perPage, meta?.recordOffset);
  const showGrid =
    !error && !isPending && columns.length > 0 && data.length > 0;
  const columnLabel = useCallback(
    (key: string) => {
      if (key === CRM_INTEGRATION_COLUMN_KEY)
        return CRM_INTEGRATION_COLUMN_LABEL;
      if (key === "updated_at") return t("Última actualización");
      const field = object.config.fields[key];
      return (
        columnAliases[key]?.trim() ||
        (field ? resolveFieldLabel(field, labelLocale) : key)
      );
    },
    [object, columnAliases, labelLocale, t],
  );
  const renderValue = useCallback(
    (r: StudioRecord, key: string) => {
      if (key === CRM_INTEGRATION_COLUMN_KEY)
        return <RecordOriginLinks record={r} iconOnly />;
      const field = object.config.fields[key];
      if (!field) return null;
      return field.config?.relation ? (
        <RelatedValue
          objectName={String(field.config.relation)}
          value={r[key]}
        />
      ) : object.config.studio?.business === "managed-customer" &&
        key === "email" ? (
        displayCustomerEmail(r[key])
      ) : (
        <LocalizedFieldValue
          locale={labelLocale}
          value={previewCell(r, key, preview)}
          field={field}
        />
      );
    },
    [object, labelLocale, preview],
  );
  useEffect(() => {
    if (showGrid) return prepareTouchDrawer();
  }, [showGrid]);
  // DataTableBase subscribes to records, sorting and selection directly. Keep
  // column elements stable when the list context changes only its selection.
  const grid = useMemo(() => {
    if (!showGrid || mobile) return null;
    const capabilities = collectionCapabilities(object);
    // The virtual table reserves 200px per column by default, even for a
    // single action. Keep more room for the record name than short values.
    const hasConnectorActions = Boolean(
      getStudioRuntime().connectorPresetTransport,
    );
    const actionWidth = hasConnectorActions
      ? 200
      : editRecord && !trash
        ? 116
        : 96;
    return (
      <DataTable
        virtualize
        total={total}
        rowOffset={rowOffset}
        className="records-table"
        resource={object.name}
        hasBulkActions={canBulkDelete}
        rowClick={(_id, _resource, record) => {
          if (!trash && capabilities.read) onOpen(record as StudioRecord);
          return false;
        }}
      >
        {columns.map((key) =>
          key === CRM_INTEGRATION_COLUMN_KEY ? (
            <DataTable.Col
              key={key}
              source={CRM_INTEGRATION_COLUMN_KEY}
              width={showControlLabels ? 84 : undefined}
              label={CRM_INTEGRATION_COLUMN_LABEL}
              disableSort
              className="records-table-origin-column"
              headerClassName="records-table-origin-column"
              render={(r) => <RecordOriginLinks record={r} iconOnly />}
            />
          ) : (
            <DataTable.Col
              key={key}
              width={
                showControlLabels
                  ? key === primaryColumnKey
                    ? 148
                    : 136
                  : undefined
              }
              className={
                key === primaryColumnKey
                  ? "records-table-primary-column"
                  : undefined
              }
              disableSort={capabilities.sort === false}
              source={key}
              label={
                columnAliases[key]?.trim() ||
                resolveFieldLabel(object.config.fields[key], labelLocale)
              }
              render={(r) => {
                const field = object.config.fields[key];
                const value = renderValue(r as StudioRecord, key);
                const primary =
                  key === primaryColumnKey && !trash && capabilities.read;
                const richText = field.type === "RichText";
                const cell =
                  key === "name" && (!primary || richText) ? (
                    <div className="record-name">{value}</div>
                  ) : (
                    value
                  );
                if (!primary) return cell;
                const button = (
                  <button
                    type="button"
                    className={
                      key === "name" && !richText
                        ? "record-name underline-offset-4 hover:underline focus-visible:underline"
                        : "text-left text-primary underline-offset-4 hover:underline focus-visible:underline"
                    }
                    aria-label={t("Abrir %{p0}", {
                      p0: String(r[key] ?? r.id),
                    })}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(r as StudioRecord);
                    }}
                  >
                    {richText ? t("Open record") : cell}
                  </button>
                );
                // Only rich text needs a separate preview above the action.
                return richText ? (
                  <div className="grid justify-items-start gap-1">
                    {cell}
                    {button}
                  </div>
                ) : (
                  button
                );
              }}
            />
          ),
        )}
        {(editRecord ||
          deleteRecord ||
          trash ||
          capabilities.delete ||
          hasConnectorActions) && (
          <DataTable.Col
            label={t("Acciones")}
            width={showControlLabels ? actionWidth : undefined}
            disableSort
            className="records-table-actions-column"
            headerClassName="records-table-actions-column"
          >
            <RecordRowAction
              t={t}
              object={object}
              trash={trash}
              refetch={refetch}
              editRecord={editRecord}
              deleteRecord={deleteRecord}
            />
          </DataTable.Col>
        )}
      </DataTable>
    );
  }, [
    showGrid,
    mobile,
    showControlLabels,
    total,
    rowOffset,
    object,
    canBulkDelete,
    trash,
    onOpen,
    columns,
    primaryColumnKey,
    columnAliases,
    labelLocale,
    preview,
    renderValue,
    t,
    refetch,
  ]);
  if (error) return <div role="alert">{error.message}</div>;
  if (isPending)
    return (
      <TableSkeleton
        columns={Math.max(
          columns.filter((k) => k !== CRM_INTEGRATION_COLUMN_KEY).length,
          4,
        )}
        rows={Math.min(perPage || 6, 8)}
        hasCheckbox={canBulkDelete}
        ariaLabel="Cargando registros…"
      />
    );
  return (
    <>
      {trash && (
        <p className="trash-note">
          {t(
            "Papelera · Los registros conservan su historial y archivos. Puedes restaurarlos si cumplen la estructura actual.",
          )}
        </p>
      )}
      {!columns.length ? (
        <section className="records-empty-columns" aria-live="polite">
          <Columns3 aria-hidden="true" size={22} />
          <div>
            <strong>{t("No hay columnas visibles")}</strong>
            <p>
              {t(
                "Abre Configurar vista para mostrar las columnas que necesites.",
              )}
            </p>
            <Button
              size="sm"
              type="button"
              variant="outline"
              onPointerEnter={prepareStudioDrawer}
              onFocus={prepareStudioDrawer}
              onClick={onConfigureColumns}
            >
              {t("Configurar columnas")}
            </Button>
          </div>
        </section>
      ) : data.length ? (
        <section
          ref={resultsRef}
          tabIndex={mobile ? -1 : undefined}
          className="records-list"
          aria-label={t("Registros de %{p0}", { p0: object.label })}
        >
          {mobile ? (
            <MobileRecordList
              records={data}
              columns={columns}
              primaryColumn={primaryColumnKey}
              columnLabel={columnLabel}
              recordTitle={(record) => {
                const field = primaryColumnKey
                  ? object.config.fields[primaryColumnKey]
                  : undefined;
                const value = primaryColumnKey
                  ? previewCell(record, primaryColumnKey, preview)
                  : undefined;
                return field?.type !== "RichText" &&
                  (typeof value === "string" || typeof value === "number") &&
                  String(value).trim()
                  ? String(value)
                  : recordLabel(record);
              }}
              renderValue={renderValue}
              renderActions={
                editRecord ||
                deleteRecord ||
                trash ||
                collectionCapabilities(object).delete ||
                getStudioRuntime().connectorPresetTransport
                  ? () => (
                      <RecordRowAction
                        t={t}
                        object={object}
                        trash={trash}
                        refetch={refetch}
                        editRecord={editRecord}
                        deleteRecord={deleteRecord}
                        mobile
                      />
                    )
                  : undefined
              }
              onOpen={
                !trash && collectionCapabilities(object).read
                  ? onOpen
                  : undefined
              }
              selectable={canBulkDelete}
              selectedIds={selectedIds}
              onToggleItem={onToggleItem}
              sort={sort}
              onSort={setSort}
              sortable={collectionCapabilities(object).sort !== false}
            />
          ) : (
            <div
              ref={shellRef}
              className="records-table-shell"
              data-horizontal-overflow={hasOverflow || undefined}
              data-scroll-left={canScrollLeft || undefined}
              data-scroll-right={canScrollRight || undefined}
            >
              {grid}
              {hasOverflow && (
                <div className="records-table-scroll-controls">
                  {canScrollLeft && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={t("Ver columnas a la izquierda")}
                          className="records-table-scroll-control records-table-scroll-control-left"
                          onClick={() => scrollByPage("left")}
                          size="icon"
                          type="button"
                          variant="secondary"
                        >
                          <ChevronLeft aria-hidden="true" size={18} />
                          {showControlLabels && (
                            <span>{t("Ver columnas a la izquierda")}</span>
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom" sideOffset={6}>
                        {t("Ver columnas a la izquierda")}
                      </TooltipContent>
                    </Tooltip>
                  )}
                  {canScrollRight && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          aria-label={t("Ver columnas a la derecha")}
                          className="records-table-scroll-control records-table-scroll-control-right"
                          onClick={() => scrollByPage("right")}
                          size="icon"
                          type="button"
                          variant="secondary"
                        >
                          <ChevronRight aria-hidden="true" size={18} />
                          {showControlLabels && (
                            <span>{t("Ver columnas a la derecha")}</span>
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom" sideOffset={6}>
                        {t("Ver columnas a la derecha")}
                      </TooltipContent>
                    </Tooltip>
                  )}
                </div>
              )}
            </div>
          )}
          <RecordsFooter
            resultsRef={resultsRef}
            dataLength={data.length}
            object={object}
            total={total}
          />
        </section>
      ) : (
        <div className="empty-state">
          <Search size={28} />
          <h2>
            {hasNextPage || meta?.pageLimitReached === true
              ? t("No hay registros en esta página.")
              : t("No hay registros para mostrar")}
          </h2>
          {hasNextPage ? (
            <p>{t("Ve a la página siguiente para ver más registros.")}</p>
          ) : meta?.pageLimitReached !== true ? (
            <p>{t("Prueba otros filtros o crea un registro.")}</p>
          ) : null}
        </div>
      )}
      {!data.length && (
        <RecordsFooter dataLength={data.length} object={object} total={total} />
      )}
      {canBulkDelete && <RecordsBulkActionsToolbar object={object} />}
    </>
  );
}

async function recordVersionsForBulkDelete(
  request: typeof api,
  objectName: string,
  ids: Array<string | number>,
  records: StudioRecord[],
  isCurrent: () => boolean,
  ambiguouslySubmitted: ReadonlySet<string>,
) {
  const versions = new Map<string, number>();
  const absent = new Set<string>();
  const visible = new Map(
    records.map((record) => [record.id, record._version]),
  );
  const missing: string[] = [];
  for (const id of ids) {
    const recordId = String(id);
    const version = visible.get(recordId);
    if (!ambiguouslySubmitted.has(recordId) && validRecordVersion(version))
      versions.set(recordId, version);
    else missing.push(recordId);
  }
  const concurrentVersionReads = 10;
  for (
    let offset = 0;
    offset < missing.length && isCurrent();
    offset += concurrentVersionReads
  ) {
    const group = missing.slice(offset, offset + concurrentVersionReads);
    await Promise.all(
      group.map(async (id) => {
        try {
          const { data } = await request<{ data: StudioRecord }>(
            recordPath(objectName, id),
          );
          if (data?.id === id && validRecordVersion(data._version))
            versions.set(id, data._version);
        } catch (error) {
          if (
            isReadAccessDenied(error) ||
            (error as Error)?.name === "AbortError"
          )
            throw error;
          if (ambiguouslySubmitted.has(id) && isReadMissing(error))
            absent.add(id);
        }
      }),
    );
  }
  return { versions, absent };
}

function validRecordVersion(version: unknown): version is number {
  return (
    typeof version === "number" && Number.isSafeInteger(version) && version > 0
  );
}

function RecordsBulkActionsToolbar({ object }: { object: StudioObject }) {
  const t = useMessages(recordListMessages);

  const {
    selectedIds,
    data,
    onSelect,
    onUnselectItems,
    refetch,
    sort,
    filter,
    filterValues,
  } = useListContext<StudioRecord>();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const workspace = useRef(getStudioRuntime()).current;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const isCurrent = () => mounted.current && workspace === getStudioRuntime();
  const activeFilter = { ...filterValues, ...filter };
  const selectionScope = JSON.stringify([sort, activeFilter]);
  const pendingSelection = useRef<AbortController | null>(null);
  const ambiguouslySubmitted = useRef(new Set<string>());
  useEffect(() => {
    if (!ambiguouslySubmitted.current.size) return;
    const selected = new Set((selectedIds ?? []).map(String));
    for (const id of ambiguouslySubmitted.current)
      if (!selected.has(id)) ambiguouslySubmitted.current.delete(id);
  }, [selectedIds]);
  useLayoutEffect(
    () => () => pendingSelection.current?.abort(),
    [selectionScope, selectedIds],
  );
  const selectAll = async () => {
    if (pendingSelection.current || !isCurrent()) return;
    const controller = new AbortController();
    pendingSelection.current = controller;
    setSelecting(true);
    try {
      const ids = await listRecordIds(
        object.name,
        { sort, filter: activeFilter, signal: controller.signal },
        workspace,
      );
      if (!ids) throw new Error("Incomplete record selection");
      if (isCurrent() && !controller.signal.aborted) onSelect(ids);
    } catch (error) {
      if (
        isCurrent() &&
        !controller.signal.aborted &&
        (error as Error)?.name !== "AbortError"
      )
        toast.error(
          t("No se pudieron seleccionar todos los registros. Reintenta."),
        );
    } finally {
      pendingSelection.current = null;
      setSelecting(false);
    }
  };
  const count = selectedIds?.length ?? 0;
  const runDelete = async () => {
    if (!selectedIds?.length || !isCurrent()) return;
    const pendingIds = ambiguouslySubmitted.current;
    const request = createStudioRequest(workspace);
    setBusy(true);
    try {
      const { versions, absent } = await recordVersionsForBulkDelete(
        request,
        object.name,
        selectedIds,
        data ?? EMPTY_RECORDS,
        isCurrent,
        pendingIds,
      );
      if (!isCurrent()) return;
      for (const id of absent) pendingIds.delete(id);
      const records = selectedIds.flatMap((id) => {
        const version = versions.get(String(id));
        return version === undefined ? [] : [{ id: String(id), version }];
      });
      const completed = new Set<string>(absent);
      const errors = new Set<string>();
      if (records.length + absent.size !== selectedIds.length)
        errors.add(
          t(
            "No se pudieron obtener las versiones de algunos registros. Recarga e inténtalo de nuevo.",
          ),
        );
      for (
        let offset = 0;
        offset < records.length && isCurrent();
        offset += MAX_BULK_RECORDS
      ) {
        const batch = records.slice(offset, offset + MAX_BULK_RECORDS);
        try {
          const result = await request<{
            data: Array<{ id: string; ok: boolean; error?: string }>;
          }>(`/records/${encodeURIComponent(object.name)}/bulk`, "POST", {
            action: "delete",
            records: batch,
          });
          if (!Array.isArray(result.data))
            throw new Error("Bulk delete returned an incomplete result.");
          const submitted = new Set(batch.map(({ id }) => id));
          const confirmed = new Set<string>();
          for (const row of result.data) {
            if (!submitted.has(row.id)) continue;
            confirmed.add(row.id);
            pendingIds.delete(row.id);
            if (row.ok) completed.add(row.id);
            else if (row.error) errors.add(row.error);
          }
          for (const { id } of batch)
            if (!confirmed.has(id)) pendingIds.add(id);
        } catch (error) {
          if (isCurrent()) for (const { id } of batch) pendingIds.add(id);
          if ((error as Error)?.name === "AbortError") return;
          if (error instanceof Error && error.message)
            errors.add(error.message);
          // Keep earlier confirmations and stop when a batch result is unknown.
          break;
        }
      }
      if (!isCurrent()) return;
      const remaining = selectedIds.filter((id) => !completed.has(String(id)));
      if (remaining.length) {
        const description =
          [...errors].join(" ") ||
          t("No se pudieron eliminar algunos registros.");
        const deleted = selectedIds.length - remaining.length;
        if (deleted)
          toast.warning(
            t("Se completó la eliminación de %{p0} de %{p1} registros.", {
              p0: deleted,
              p1: selectedIds.length,
            }),
            { description },
          );
        else toast.error(description);
        onSelect(remaining);
      } else {
        if (absent.size) {
          toast.success(
            t("Los registros seleccionados ya no están en esta colección."),
          );
        } else {
          toast.success(
            count === 1
              ? t("Registro movido a la papelera")
              : t("%{p0} registros movidos a la papelera", { p0: count }),
          );
        }
        onUnselectItems(true);
      }
      setConfirmOpen(false);
      await refetch();
    } catch (error) {
      if (isCurrent() && (error as Error).name !== "AbortError")
        toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!count && !confirmOpen) return null;
  return (
    <>
      <div className="records-selection-toolbar">
        <SelectionToolbar>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            disabled={busy || selecting}
            onClick={() => void selectAll()}
          >
            {selecting ? t("Seleccionando registros…") : t("Seleccionar todo")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="h-9"
            disabled={busy || selecting}
            aria-label={t("Eliminar seleccionados")}
            onClick={() => setConfirmOpen(true)}
          >
            <Trash2 size={15} />
            {t("Eliminar")}
          </Button>
        </SelectionToolbar>
      </div>
      {confirmOpen && (
        <Confirm
          isOpen
          title={
            count === 1
              ? t("Eliminar registro")
              : t("Eliminar %{p0} registros", { p0: count })
          }
          content={
            count === 1
              ? t("¿Mover este registro a la papelera?")
              : t("¿Mover %{p0} registros a la papelera?", { p0: count })
          }
          confirm={t("Mover a papelera")}
          confirmColor="warning"
          loading={busy}
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => void runDelete()}
        />
      )}
    </>
  );
}

function RecordRowAction({
  t,
  object,
  trash,
  refetch,
  editRecord,
  deleteRecord,
  mobile = false,
}: {
  t: ReturnType<typeof useMessages<typeof recordListMessages>>;
  object: StudioObject;
  trash: boolean;
  refetch: ReturnType<typeof useListContext<StudioRecord>>["refetch"];
  editRecord?: (record: StudioRecord) => Promise<void>;
  deleteRecord?: (record: StudioRecord) => Promise<void>;
  mobile?: boolean;
}) {
  const record = useRecordContext<StudioRecord>();
  const workspace = useRef(getStudioRuntime()).current;
  const [pending, setPending] = useState<{
    action: "delete" | "restore";
    id: string;
    version: number | undefined;
    label: string;
  } | null>(null);
  const [hintSource, setHintSource] = useState<"pointer" | "keyboard">();
  const dismissHint = () => setHintSource(undefined);
  const dismissPointerHint = () =>
    setHintSource((source) => (source === "pointer" ? undefined : source));
  const [busy, setBusy] = useState(false);
  if (!record) return null;
  const hubspotArchive = isHubspotArchive(
    object.config.studio?.collection?.sourceId,
    object.config.studio?.collection?.kind,
  );
  const permanent = Boolean(deleteRecord) || !usesNativeRecordStorage(object);
  const label = recordLabel(record);
  const isCurrent = () =>
    workspace === getStudioRuntime() &&
    !getSessionReadsPaused() &&
    (workspace.sessionGeneration === undefined ||
      workspace.sessionGeneration === getSessionGeneration());
  const confirm = (action: "delete" | "restore") => {
    if (!isCurrent()) return;
    setPending({ action, id: record.id, version: record._version, label });
  };
  const close = () => setPending(null);
  const refreshRecords = async () => {
    try {
      await refetch();
    } catch {
      // Refresh failure does not change the outcome of the record action.
    }
  };
  const run = async () => {
    if (!pending || busy || !isCurrent()) return;
    const { action, id, version } = pending;
    const request = createStudioRequest(workspace);
    setBusy(true);
    try {
      if (action === "restore") {
        const path = recordPath(object.name, id);
        try {
          await request(`${path}/restore`, "POST", { version });
        } catch (error) {
          if (
            !isCurrent() ||
            !writeMayHaveCommitted(error) ||
            !validRecordVersion(version)
          )
            throw error;
          const current = await request<{ data: StudioRecord }>(
            path,
            "GET",
            undefined,
            { cache: "no-store" },
          ).then(
            (response) => response?.data,
            () => undefined,
          );
          if (
            current?.id !== id ||
            current.deleted_at !== null ||
            !validRecordVersion(current._version) ||
            current._version <= version
          )
            throw error;
        }
        if (!isCurrent()) return;
        toast.success(t("Registro restaurado"));
      } else {
        const result = deleteRecord
          ? (await deleteRecord(record), undefined)
          : await request<{ local?: boolean } | undefined>(
              recordDeletionPath(object.name, id, version),
              "DELETE",
            );
        if (!isCurrent()) return;
        toast.success(
          result?.local === true
            ? t(
                "Movido a la papelera en este dispositivo · sincronización pendiente",
              )
            : permanent
              ? t("Registro eliminado")
              : t("Registro movido a la papelera"),
        );
      }
      close();
      await refreshRecords();
    } catch (error) {
      if (!isCurrent() || (error as Error | null)?.name === "AbortError")
        return;
      const { code, status } = (error ?? {}) as {
        code?: string;
        status?: number;
      };
      const localChangesPending = code === "LOCAL_RECORD_CHANGES_PENDING";
      const staleNativeDelete =
        action === "delete" &&
        !permanent &&
        validRecordVersion(version) &&
        status === 409;
      const staleRestore =
        action === "restore" &&
        !localChangesPending &&
        (status === 404 || status === 409);
      if (staleNativeDelete || staleRestore) close();
      toast.error(
        localChangesPending
          ? t(
              "Hay cambios locales pendientes. Sincroniza o resuelve los conflictos antes de restaurar.",
            )
          : (error as Error).message,
      );
      if (staleNativeDelete || staleRestore) await refreshRecords();
    } finally {
      setBusy(false);
    }
  };
  const hint = trash
    ? t("Restaurar")
    : permanent
      ? t("Eliminar")
      : t("Mover a papelera");
  return (
    <div
      className="records-table-row-actions"
      onClick={(event) => event.stopPropagation()}
    >
      {!trash && editRecord && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("Editar %{p0}", { p0: label })}
              disabled={busy}
              onClick={() => void editRecord(record)}
            >
              <Pencil size={15} aria-hidden="true" />
              {mobile && <span>{t("Editar")}</span>}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {t("Editar")}
          </TooltipContent>
        </Tooltip>
      )}
      {!trash && record && (
        <RecordActionButtons
          object={object.name}
          record={record}
          fields={Object.entries(object.config.fields)
            .filter(
              ([, field]) =>
                !field.hidden && !field.readOnly && !field.config?.sensitive,
            )
            .map(([field]) => field)}
        />
      )}
      {(trash || collectionCapabilities(object).delete || deleteRecord) && (
        <span className="relative inline-flex">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={trash ? undefined : "records-table-row-delete"}
            aria-label={
              trash
                ? t("Restaurar %{p0}", { p0: label })
                : t("Eliminar %{p0}", { p0: label })
            }
            aria-description={hint}
            disabled={busy}
            onPointerEnter={(event) => {
              if (event.pointerType !== "touch")
                setHintSource((source) => source ?? "pointer");
            }}
            onPointerLeave={dismissPointerHint}
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible"))
                setHintSource("keyboard");
            }}
            onBlur={dismissHint}
            onKeyDown={(event) => {
              if (event.key === "Escape") dismissHint();
            }}
            onClick={() => {
              dismissHint();
              confirm(trash ? "restore" : "delete");
            }}
          >
            {trash ? <ArchiveRestore size={15} /> : <Trash2 size={15} />}
            {mobile && <span>{hint}</span>}
          </Button>
          {/* Keep the button mounted and focused when the floating hint opens. */}
          {/* Tabbing can scroll the button into view. Only pointer hints
            should close on that scroll. Keyboard hints follow focus. */}
          {hintSource && (
            <Tooltip open onOpenChange={dismissPointerHint}>
              <TooltipTrigger asChild>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                />
              </TooltipTrigger>
              <TooltipContent
                side="left"
                sideOffset={6}
                hideWhenDetached
                onEscapeKeyDown={dismissHint}
                onPointerDownOutside={dismissHint}
              >
                {hint}
              </TooltipContent>
            </Tooltip>
          )}
        </span>
      )}
      {pending?.action === "delete" && (
        <Confirm
          isOpen
          title={t("Eliminar %{p0}", { p0: pending.label })}
          content={
            hubspotArchive
              ? "¿Archivar este registro en HubSpot?"
              : permanent
                ? t(
                    "¿Eliminar permanentemente este registro? Esta acción no se puede deshacer.",
                  )
                : t("¿Mover este registro a la papelera?")
          }
          confirm={
            hubspotArchive
              ? t("Archivar en HubSpot")
              : permanent
                ? t("Eliminar permanentemente")
                : t("Mover a papelera")
          }
          confirmColor="warning"
          loading={busy}
          onClose={close}
          onConfirm={() => void run()}
        />
      )}
      {pending?.action === "restore" && (
        <Confirm
          isOpen
          title={t("Restaurar %{p0}", { p0: pending.label })}
          content={t(
            "El registro volverá a la lista principal si cumple la estructura actual y el servidor confirma la restauración.",
          )}
          confirm={t("Restaurar")}
          loading={busy}
          onClose={close}
          onConfirm={() => void run()}
        />
      )}
    </div>
  );
}

const sourcePageSizes = [10, 25, 50, 100];
const nativePageSizes = [...sourcePageSizes, 200];

function RecordsFooter({
  resultsRef,
  dataLength,
  object,
  total,
}: {
  resultsRef?: RefObject<HTMLElement | null>;
  dataLength: number;
  object: StudioObject;
  total: number | undefined;
}) {
  const t = useMessages(recordListMessages);
  const { meta } = useListContext();

  return (
    <div className="list-footer">
      <span>
        {total === undefined
          ? t("%{p0} registros en esta página", { p0: dataLength })
          : t("%{p0} registros", { p0: total })}
      </span>
      {meta?.pageLimitReached === true && (
        <span>{t("Quedan más registros en el sistema de origen.")}</span>
      )}
      <ListPagination
        resultsRef={resultsRef}
        maxPage={meta?.maxPage}
        rowsPerPageOptions={
          object.config.studio?.collection ? sourcePageSizes : nativePageSizes
        }
      />
    </div>
  );
}
const pipelinePageSize = 20;

function CollectionReadError({
  error,
  fetching,
  onRetry,
  retryLabel,
}: {
  error: Error;
  fetching: boolean;
  onRetry: () => void;
  retryLabel?: string;
}) {
  const t = useMessages(recordListMessages);
  const locale = useAppLocale();
  const retryAt = retryDeadlineFromError(error);
  const retryBlocked = useRetryBlocked(retryAt);
  const retryTime = retryBlocked
    ? formatRetryTime(error, intlLocale(locale))
    : undefined;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 text-sm text-destructive"
    >
      <span>
        {error.message}
        {retryTime && (
          <> {t("Puedes reintentar a partir de %{p0}.", { p0: retryTime })}</>
        )}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={fetching || retryBlocked}
        onClick={() => {
          if (!fetching && !retryIsBlocked(retryAt)) onRetry();
        }}
      >
        {retryLabel ?? t("Reintentar")}
      </Button>
    </div>
  );
}

type PipelineColumnProps = {
  object: StudioObject;
  settings: Settings;
  stage: string;
  label: string;
  onOpen: (r: StudioRecord) => void;
};

export function PipelineColumn({ settings, ...column }: PipelineColumnProps) {
  const requestParams = new URLSearchParams({
    ...params(settings),
    emptyStage: String(!column.stage),
    stage: column.stage,
    perPage: String(pipelinePageSize),
    sort: settings.sort.field,
    order: settings.sort.order,
  }).toString();

  return (
    <PipelineColumnPage
      key={JSON.stringify([column.object.name, requestParams])}
      {...column}
      requestParams={requestParams}
    />
  );
}

function PipelineColumnPage({
  object,
  stage,
  label,
  onOpen,
  requestParams,
}: Omit<PipelineColumnProps, "settings"> & { requestParams: string }) {
  const labelLocale = useAppLocale();
  const uiLocale = intlLocale(labelLocale);

  const t = useMessages(recordListMessages);

  const [page, setPage] = useState(1);
  const pipeline = getPipeline(object)!;
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["pipeline", object.name, requestParams, page],
    queryFn: ({ signal }) =>
      api<{ data: StudioRecord[]; total?: number }>(
        `/records/${object.name}?${requestParams}&page=${page}`,
        "GET",
        undefined,
        { signal },
      ),
    meta: { discardOnNotFound: true },
  });
  useEffect(() => {
    if (isReadAccessDenied(query.error) || isReadMissing(query.error))
      client.removeQueries({
        queryKey: ["pipeline", object.name],
        type: "inactive",
      });
  }, [client, object.name, query.error]);
  const total = query.data?.total;
  const lastPage =
    typeof total === "number"
      ? Math.max(1, Math.ceil(total / pipelinePageSize))
      : undefined;
  useEffect(() => {
    if (
      query.isSuccess &&
      !query.isFetching &&
      lastPage !== undefined &&
      page > lastPage
    )
      setPage((current) => Math.min(current, lastPage));
  }, [lastPage, page, query.isFetching, query.isSuccess]);
  async function move(record: StudioRecord, next: string) {
    const runtime = getStudioRuntime();
    try {
      if (String(record[pipeline.field] ?? "") === next) return;
      await api(recordPath(object.name, record.id), "PATCH", {
        [pipeline.field]: next || null,
        _version: record._version,
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
    await invalidateStudioRealtimeEvent(
      client,
      { topic: "records", collection: object.name, id: record.id },
      runtime,
    );
  }
  return (
    <section
      className="kanban-column"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        try {
          const r = JSON.parse(
            e.dataTransfer.getData("application/x-savia-record"),
          );
          if (r.object === object.name && typeof r.record?.id === "string")
            void move(r.record, stage);
        } catch {}
      }}
    >
      <header>
        <strong>{label}</strong>
        {typeof total === "number" && <span>{total}</span>}
      </header>
      {query.error && (
        <CollectionReadError
          error={query.error}
          fetching={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      )}
      {query.isPending ? (
        <div
          className="space-y-2 py-2"
          role="status"
          aria-label={t("Cargando tarjetas…")}
        >
          <span className="sr-only">{t("Cargando tarjetas…")}</span>
          <div className="rounded-lg border bg-card p-3 space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-3 w-20" />
          </div>
          <div className="rounded-lg border bg-card p-3 space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-36" />
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
      ) : (
        query.data?.data.map((r) => (
          <article
            className="opportunity-card"
            key={r.id}
            draggable
            onDragStart={(e) =>
              e.dataTransfer.setData(
                "application/x-savia-record",
                JSON.stringify({ object: object.name, record: r }),
              )
            }
          >
            <button className="card-title" onClick={() => onOpen(r)}>
              {display(r.name ?? r[object.config.fieldOrder![0]], uiLocale)}
            </button>
            {pipeline.amountField && (
              <strong>
                {money(
                  r[pipeline.amountField],
                  String(
                    object.config.fields[pipeline.amountField]?.config
                      ?.currency || "COP",
                  ),
                  typeof object.config.fields[pipeline.amountField]?.config
                    ?.decimals === "number"
                    ? Number(
                        object.config.fields[pipeline.amountField]?.config
                          ?.decimals,
                      )
                    : object.config.fields[pipeline.amountField]?.config
                          ?.integer
                      ? 0
                      : 2,
                  uiLocale,
                )}
              </strong>
            )}
            {pipeline.ownerField && (
              <p>{display(r[pipeline.ownerField], uiLocale)}</p>
            )}
            <select
              aria-label={t("Etapa de %{p0}", { p0: String(r.name ?? r.id) })}
              value={String(r[pipeline.field] ?? "")}
              onChange={(e) => move(r, e.target.value)}
            >
              <option value="">{t("Sin etapa")}</option>
              {object.config.fields[pipeline.field].options?.map((o) => (
                <option key={String(o.value)} value={String(o.value)}>
                  {o.label}
                </option>
              ))}
            </select>
          </article>
        ))
      )}
      <div className="pipeline-pages">
        <Button
          size="sm"
          variant="ghost"
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          {t("Anterior")}
        </Button>
        <span>{page}</span>
        <Button
          size="sm"
          variant="ghost"
          disabled={query.isFetching || page >= (lastPage ?? 1)}
          onClick={() => setPage(page + 1)}
        >
          {t("Siguiente")}
        </Button>
      </div>
    </section>
  );
}

function RelatedValue({
  objectName,
  value,
}: {
  objectName: string;
  value: unknown;
}) {
  const labelLocale = useAppLocale();
  const uiLocale = intlLocale(labelLocale);

  const ids = (Array.isArray(value) ? value : value ? [value] : []).map(String);
  const query = useQuery({
    queryKey: ["relation-labels", objectName, ids],
    queryFn: async () =>
      Promise.all(
        ids.map((id) =>
          api(`/records/${objectName}/${encodeURIComponent(id)}`)
            .then((r) =>
              display(
                r.data.name ?? r.data.title ?? r.data.subject ?? id,
                uiLocale,
              ),
            )
            .catch(() => id),
        ),
      ),
    enabled: !!ids.length,
    staleTime: 5 * 60_000,
  });
  return <>{query.data?.join(", ") ?? (ids.length ? "…" : "—")}</>;
}
