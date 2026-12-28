import { StudioRecords } from "@/route-pages";
import { publishSavedRow, type RecordSavePreview } from "./record-save-preview";
import { preloadablePage } from "@/preloadable-page";
import { canPreloadRoutes } from "@/route-preload";
import {
  ExtensionLocaleBridge,
  useAppI18nProvider,
} from "@/i18n/app-locale-provider";
import { useMessages, useAppLocale, intlLocale } from "@/i18n/core";
import { defaultAppLocale, isAppLocale } from "@/i18n/app-locale";
import { studioWorkspaceMessages } from "@/i18n/locales/studio-workspace";
import { recordListMessages } from "@/i18n/locales/record-list";
import { studioScreenActionMessages } from "@/i18n/locales/studio-screen-actions";
import { notifyStudioTenantsChanged } from "@/api/tenant-workspaces-client";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { getSessionGeneration } from "@/auth/session-scope";
import {
  isHubspotCollection,
  isTenantApiBasePath,
  STUDIO_NAVIGATION_MESSAGE,
  studioCollectionCount,
} from "@/features/studio/studio-navigation";
import {
  isReadAccessDenied,
  isReadMissing,
  isReadNotFound,
} from "@/queries/read-state";
import {
  canDuplicateRecord,
  duplicateRecordValues,
} from "./record-duplication";
import { saveRelatedRecords } from "./save-related-records";
import { reconcileLocalQueries } from "./local-query-sync";
import type { RecordListTotal } from "./retained-list-results";
import {
  createStudioQueryClient,
  getStudioQueryOwner,
  isStudioBootstrapped,
  markStudioBootstrapped,
  markStudioBootstrapFailed,
} from "./studio-query-cache";
import { RecordOriginLinks } from "./record-origin-links";
import { PublicQuoteLauncher } from "./public-quote-launcher";
import { RecordActions } from "./record-actions";
import { writeMayHaveCommitted } from "./write-outcome";
import {
  PendingRecordAttachments,
  pendingRecordAttachmentsKey,
} from "./pending-record-attachments";
import {
  supportsLocalRecordTools,
  collectionCapabilities,
} from "./collection-capabilities";
import { pluginScreenKey } from "@savia/studio-shared/plugin-screens";
import { resolveLocalizedContent } from "@savia/studio-shared/plugin-localization";
import {
  isHubspotArchive,
  isHubspotConnectionUnavailable,
} from "./crm-provider";
import React, {
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  CoreAdminContext,
  StoreContextProvider,
  ListBase,
  useListContext,
  useStore,
  memoryStore,
} from "ra-core";
import { ListPagination } from "@/components/admin/list-pagination";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CollectionFollow } from "@/features/notifications/collection-follow";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { prepareSourceFormControls } from "./source-form-controls";
import { prepareStudioDrawer } from "./studio-drawer";
import { Loading, Modal } from "./record-editor-surface";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Toaster, toast } from "@/components/admin/toast";
import {
  ArrowUpRight,
  Plus,
  Search,
  SlidersHorizontal,
  Table2,
  Columns3,
  Building2,
  Users,
  Target,
  CheckSquare,
  Activity,
  Boxes,
  Plug,
  History,
  KeyRound,
  Leaf,
  ChevronDown,
  ChevronRight,
  ArrowDownToLine,
  Save,
  Trash2,
  PanelLeftClose,
  Menu,
  Database,
  GripVertical,
  CalendarDays,
  Check,
  Code2,
  Info,
  X,
  FileSpreadsheet,
} from "lucide-react";
import {
  api,
  createStudioRequest,
  dataProvider,
  pluginApi,
  readCollectionSummary,
} from "./api";
import { recordDeletionPath, recordPath } from "./record-path";
import {
  RecordEditConflictNotice,
  recordDraftPatch,
  recordMatchesDraftPatch,
} from "./record-edit-conflict";
import {
  attachTemporaryR2Attachments,
  deleteTemporaryR2Attachments,
  uploadTemporaryR2Attachment,
} from "./r2-attachment-upload";
import { getStudioRuntime } from "./runtime";
import {
  StudioRealtimeBridge,
  studioRecordLinkQueryKeys,
} from "./studio-realtime";
import { useListObjects, getListObjectsQueryKey } from "./generated/studio";
import type { ScreenDeletionPreview } from "@savia/studio-shared/screen-deletion";
import {
  fieldEntries,
  makeConfig,
  recordSurface,
  isDrawerSurface,
  R2_ATTACHMENT_TYPE,
  usesNativeRecordStorage,
  type StudioObject,
  type StudioRecord,
} from "@savia/studio-shared/record-runtime";
import {
  getMenuBlocks,
  reconcileMenuLayout,
  screenNamesFromLayout,
  type ScreenMenuLayout,
} from "@savia/studio-shared/screen-menu-layout";
import type { PluginSidebarNavigation } from "@savia/studio-shared/sidebar-preset";
import "./style.css";
import { sortScreens, withScreen } from "./screen-metadata";
import {
  ScreenManager,
  ScreenAdministration,
  ScreenMenuReorder,
} from "./lazy-studio-panels";
import {
  extensionApiFor,
  extensionScreenDefaultHidden,
  extensionScreenFor,
  isExtensionScreenEnabled,
  isPluginScreen,
  isStorePluginScreen,
  storeScreenDefaultHidden,
  storeScreenFor,
  pluginLookupFields,
  type StoreScreenInstallation,
} from "./extension-screens";
import { StudioHelpTooltip } from "./studio-help-tooltip";
import "./screen-manager.css";

// Keep the surrounding Suspense boundary for nested content. Each panel
// starts its own data reads as soon as the code is available.
function studioPanel<P extends object>(
  load: () => Promise<{ default: React.ComponentType<P> }>,
) {
  return preloadablePage(load).withLoading(Loading);
}

const PluginCalendarPage = studioPanel(async () => ({
  default: (
    await import("@/features/personal-integrations/plugin-calendar-page")
  ).PluginCalendarPage,
}));
const studioAppMessages = {
  ...studioWorkspaceMessages,
  ...studioScreenActionMessages,
};

type ScreenCatalog = {
  data: StudioObject[];
  menuLayout?: ScreenMenuLayout | null;
  menuLayoutRevision?: string;
  pluginNavigation?: PluginSidebarNavigation | null;
};
const workspaceStudioViews = new Set([
  "audit",
  "collection-sources",
  "import-spreadsheet",
  "integrations",
  "new-object",
  "operations",
  "automations",
  "day-tasks",
  "dashboards",
  "plugin-screen",
  "relations",
  "request-page-generator",
  "screens",
  "service-credentials",
]);

type RecordEditorState = {
  writeKey: string;
  record?: StudioRecord | "new";
  copyValues?: Record<string, unknown>;
};

type VersionedRecordEdit = {
  key: string;
  original: StudioRecord;
  review?: StudioRecord;
  rebased?: boolean;
  confirmedDraft?: Record<string, unknown>;
};

function createRecordEditor(
  record?: RecordEditorState["record"],
  copyValues?: RecordEditorState["copyValues"],
): RecordEditorState {
  return { writeKey: crypto.randomUUID(), record, copyValues };
}

function sameRecordEditorRoute(
  current: URLSearchParams,
  next: URLSearchParams,
): boolean {
  return (
    current.get("object") === next.get("object") &&
    (current.get("view") ?? "records") === (next.get("view") ?? "records") &&
    current.get("record") === next.get("record")
  );
}
const PublicLinkManager = studioPanel(async () => ({
  default: (await import("../public-forms/public-link-manager"))
    .PublicLinkManager,
}));
const CollectionImportWizard = studioPanel(async () => ({
  default: (await import("./collection-import-wizard")).CollectionImportWizard,
}));
// Resolve the validator alongside the form. Saves and optimistic previews
// can then start synchronously without putting validation on the list path.
const DynamicForm = preloadablePage(async () => {
  const [{ default: Form }, { validateRecord }] = await Promise.all([
    import("./collection-record-form"),
    import("@savia/studio-shared/record-validation"),
  ]);
  type Props = React.ComponentProps<typeof Form>;
  type EditorProps = Omit<Props, "onSave"> & {
    onSave: (
      validate: typeof validateRecord,
      ...args: Parameters<Props["onSave"]>
    ) => ReturnType<Props["onSave"]>;
  };
  function Editor({ onSave, ...props }: EditorProps) {
    return (
      <Form {...props} onSave={(...args) => onSave(validateRecord, ...args)} />
    );
  }
  return { default: Editor };
});
const RequestPage = studioPanel(() => import("./request-page"));
const RequestPageGenerator = studioPanel(
  () => import("./request-page-generator"),
);

const CollectionSourcesPanel = studioPanel(
  () => import("./collection-sources-panel"),
);
const ServiceCredentials = studioPanel(() => import("./service-credentials"));
const Audit = studioPanel(() => import("./audit-panel"));
const CustomPluginFrame = studioPanel(async () => ({
  default: (await import("./custom-plugin-frame")).CustomPluginFrame,
}));
const ScreenTransfer = studioPanel(async () => ({
  default: (await import("./records-command-toolbar")).ScreenTransfer,
}));
const DayTasks = studioPanel(async () => ({
  default: (await import("./day-tasks")).DayTasks,
}));
const Operations = studioPanel(() => import("./operations"));
const PluginLookupSettings = studioPanel(
  () => import("./plugin-lookup-settings"),
);
const CollectionRelations = studioPanel(() => import("./collection-relations"));
const RecordDetail = preloadablePage(() => import("./record-detail"));
const Designer = studioPanel(() => import("./designer"));

const icons: Record<string, typeof Boxes> = {
  account: Building2,
  contact: Users,
  opportunity: Target,
  task: CheckSquare,
  activity: Activity,
};
const initials = (value: unknown) =>
  String(value ?? "")
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0])
    .join("");
// Keep only the current collection's list while its full-page editor is
// visible. Direct editor links must not mount or query a hidden list.
function RecordListSurface({
  hidden,
  children,
}: {
  hidden: boolean;
  children: React.ReactNode;
}) {
  const [visited, setVisited] = useState(!hidden);
  if (!visited && !hidden) setVisited(true);
  if (!visited) return null;
  return (
    <React.Activity mode={hidden ? "hidden" : "visible"}>
      {children}
    </React.Activity>
  );
}

function prepareRecordForm(object: StudioObject, action: "create" | "edit") {
  if (!canPreloadRoutes()) return;
  if (isDrawerSurface(recordSurface(object, action))) prepareStudioDrawer();
  void DynamicForm.preload().catch(() => undefined);
}

const Records = StudioRecords.withLoading(Loading);
const RecordEditorForm = DynamicForm.withLoading(Loading);
const DetailPanel = RecordDetail.withPlaceholder(({ onClose }) => (
  <OpeningRecord onClose={onClose} />
));

function OpeningRecord({ onClose }: { onClose: () => void }) {
  const t = useMessages(recordListMessages);
  return (
    <div
      role="status"
      className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg border bg-background px-4 py-2 shadow-md"
    >
      <span
        className="size-2 animate-pulse rounded-full bg-primary"
        aria-hidden="true"
      />
      {t("Cargando registros…")}
      <Button variant="ghost" size="sm" onClick={onClose}>
        {t("Cancelar")}
      </Button>
    </div>
  );
}

function updateLocation(params: URLSearchParams, replace = false) {
  const runtime = getStudioRuntime();
  if (runtime.navigate) {
    runtime.navigate(params.toString(), replace);
    return;
  }
  window.history[replace ? "replaceState" : "pushState"](
    null,
    "",
    "?" + params,
  );
}
function screenManagementTab(params: URLSearchParams): "menu" | "screens" {
  const tab = params.get("tab");
  return tab === "screens" || tab === "table" ? "screens" : "menu";
}
function App({
  embedded = false,
  search,
}: {
  embedded?: boolean;
  search?: string;
}) {
  const t = useMessages(studioAppMessages);
  const recordText = useMessages(recordListMessages);
  const extensionLocale = useAppLocale();
  const extensionLocaleRef = useRef(extensionLocale);
  extensionLocaleRef.current = extensionLocale;

  const activeQueryClient = useQueryClient();
  const runtime = getStudioRuntime();
  const [ready, setReady] = useState(() => {
    const tenantId = getStudioRuntime().tenantId;
    const owner = getStudioQueryOwner();
    return Boolean(
      tenantId !== undefined &&
      owner &&
      isStudioBootstrapped(`tenant:${tenantId}`, owner),
    );
  });
  const [bootError, setBootError] = useState("");
  useEffect(() => {
    let active = true;
    const runtime = getStudioRuntime();
    const tenantId = runtime.tenantId;
    const owner = getStudioQueryOwner();
    const initial = new URLSearchParams(search ?? window.location.search);
    if (
      initial.get("object") &&
      (initial.get("view") ?? "records") === "records" &&
      canPreloadRoutes()
    ) {
      void StudioRecords.preload().catch(() => undefined);
      if (initial.get("configure") === "form" && !initial.has("record")) {
        prepareStudioDrawer();
        prepareSourceFormControls();
      }
    }
    // Keep the existing in-memory startup state on same-session returns.
    if (
      tenantId !== undefined &&
      owner &&
      isStudioBootstrapped(`tenant:${tenantId}`, owner)
    ) {
      setReady(true);
      return () => {
        active = false;
      };
    }
    void (async () => {
      const bootstrap = async (path: string) => {
        if (!runtime.transport) return api(path, "POST");
        const response = await runtime.transport("/api" + path, {
          method: "POST",
        });
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw Object.assign(
            new Error(body?.error ?? t("No se pudo preparar el tenant.")),
            { status: response.status },
          );
        }
      };
      let openedReplica = false;
      try {
        const collection = initial.get("object");
        if (
          collection &&
          (initial.get("view") ?? "records") === "records" &&
          !initial.has("record")
        ) {
          const preparation =
            await runtime.localWorkspace?.prepareCachedRecords?.(collection);
          if (!active) return;
          if (preparation === "invalidated") {
            await activeQueryClient.cancelQueries();
            if (!active) return;
            activeQueryClient.removeQueries();
          }
          openedReplica = preparation === "ready";
          if (openedReplica) setReady(true);
        }
        await bootstrap("/bootstrap");
        // Optional business packages must never gate tenant screen authoring.
        // Install them through their explicit setup flow instead.
        if (active && tenantId !== undefined && owner)
          markStudioBootstrapped(`tenant:${tenantId}`, owner);
        if (active) setReady(true);
      } catch (e) {
        if (active && tenantId !== undefined && owner)
          markStudioBootstrapFailed(`tenant:${tenantId}`, owner);
        if (active && (!openedReplica || isReadAccessDenied(e)))
          setBootError((e as Error).message);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const objectsQuery = useListObjects({
    query: { enabled: ready, staleTime: 5 * 60_000 },
  });
  const objectAccessDenied = isReadAccessDenied(objectsQuery.error);
  const objectsResponse = objectsQuery.data as unknown as
    ScreenCatalog | undefined;
  const objects = objectsResponse?.data ?? [];
  const menuLayout = objectsResponse?.menuLayout ?? null;
  const [{ location, editor }, setNavigation] = useState(() => ({
    location: new URLSearchParams(search ?? window.location.search),
    editor: createRecordEditor(),
  }));
  const setLocation = useCallback(
    (params: URLSearchParams, nextEditor?: RecordEditorState) => {
      const freshEditor = nextEditor ?? createRecordEditor();
      setNavigation((previous) => {
        // Mount and router updates can replay the same router search.
        // Explicit editor transitions still need their own draft key.
        if (!nextEditor && previous.location.toString() === params.toString())
          return previous;
        return {
          location: params,
          editor:
            !nextEditor && sameRecordEditorRoute(previous.location, params)
              ? previous.editor
              : freshEditor,
        };
      });
    },
    [],
  );
  const { writeKey } = editor;
  const collectionName = location.get("object");
  const selected = collectionName ?? (embedded ? "clientes" : "opportunity"),
    view = location.get("view") ?? "records";
  const namedPluginScreen =
    view === "plugin-screen"
      ? objectsResponse?.pluginNavigation?.routeScreens?.find(
          (screen) =>
            screen.pluginId === location.get("plugin") &&
            screen.path === location.get("screenPath"),
        )
      : undefined;
  const [mobile, setMobile] = useState(false),
    [newObjectState, setNewObject] = useState(false);
  const screensTab = screenManagementTab(location);
  useLayoutEffect(() => {
    if (search == null) return;
    setLocation(new URLSearchParams(search));
  }, [search, setLocation]);
  const latestLocation = useRef(location);
  useLayoutEffect(() => {
    latestLocation.current = location;
  }, [location]);
  const extensionsQuery = useQuery({
    queryKey: ["extension-client-screens", getStudioRuntime().tenantId],
    queryFn: () =>
      api<{
        data: Array<
          StoreScreenInstallation & {
            manifest: { id: string };
            builtIn: boolean;
            installed: { enabled: boolean; version?: string } | null;
          }
        >;
      }>("/extensions"),
    enabled: ready,
    staleTime: 60_000,
  });
  // La respuesta puede no ser una lista (mocks, proxies): normalizar.
  const extensionInstallations = Array.isArray(extensionsQuery.data?.data)
    ? extensionsQuery.data.data
    : undefined;
  const isObjectHidden = useCallback(
    (o: StudioObject) => {
      if (o.config.studio?.screen?.hidden !== undefined) {
        return Boolean(o.config.studio?.screen?.hidden);
      }
      if (extensionScreenDefaultHidden(o.name)) return true;
      return storeScreenDefaultHidden(o.name, extensionInstallations);
    },
    [extensionInstallations],
  );
  // Visibility and publishing use the same stable ordering as the designer.
  const designerObjects = useMemo(() => sortScreens(objects), [objects]);
  const visibleObjects = useMemo(
    () => designerObjects.filter((o) => !isObjectHidden(o)),
    [designerObjects, isObjectHidden],
  );
  const publicLink = view === "screen-public-link";
  const publishableScreens = useMemo(() => {
    if (!publicLink) return [];
    return designerObjects.filter((item) => {
      const isQuote = ["cotizador", "cotizador_por_pasos"].includes(item.name);
      return (
        isQuote ||
        (!isPluginScreen(item.name) &&
          !isStorePluginScreen(item.name, extensionInstallations) &&
          !item.config.studio?.collection)
      );
    });
  }, [publicLink, designerObjects, extensionInstallations]);
  const resolvedMenuLayout = useMemo(
    () =>
      reconcileMenuLayout(
        menuLayout,
        visibleObjects.map((object) => object.name),
      ),
    [menuLayout, visibleObjects],
  );
  const menuBlocks = useMemo(() => {
    if (embedded) return [];
    const byName = new Map(
      visibleObjects.map((object) => [object.name, object]),
    );
    return getMenuBlocks(resolvedMenuLayout)
      .map((block) => ({
        ...block,
        objects: block.screens
          .map((name) => byName.get(name))
          .filter((object): object is StudioObject => Boolean(object)),
      }))
      .filter((block) => block.objects.length > 0);
  }, [embedded, resolvedMenuLayout, visibleObjects]);
  const newObject =
    view === "new-object" || view === "import-spreadsheet" || newObjectState;
  const removeScreen =
    view === "remove-screen"
      ? objects.find((item) => item.name === selected)
      : undefined;
  const recordId = location.get("record");
  const requestedObject = objects.find((item) => item.name === selected);
  const recordObject =
    requestedObject ??
    (recordId &&
    embedded &&
    runtime.tenantId === 0 &&
    collectionName === "clientes"
      ? objects.find((item) => item.name === "agency_profiles")
      : undefined);
  const requiresRecord =
    view === "edit" || (view === "records" && location.has("record"));
  const workspaceView =
    workspaceStudioViews.has(view) ||
    (view.startsWith("admin") && view !== "admin-screen");
  const requiresCollection =
    !workspaceView &&
    (collectionName !== null || (view !== "records" && view !== "designer"));
  const linkedObject = collectionName ? recordObject : undefined;
  const linkedCapabilities =
    linkedObject && collectionCapabilities(linkedObject);
  const unavailableRecordLink =
    requiresRecord &&
    (!recordId ||
      !linkedCapabilities?.read ||
      (view === "edit" && !linkedCapabilities.update));
  const unavailableCollectionLink = requiresCollection && !linkedObject;
  const object =
    view === "plugin-screen" ||
    unavailableRecordLink ||
    unavailableCollectionLink
      ? undefined
      : (recordObject ??
        (view === "designer" ? designerObjects[0] : visibleObjects[0]) ??
        objects[0]);
  const resolvedObjectName = object?.name ?? selected;
  const hubspot = isHubspotCollection(object?.config.studio?.collection);
  const canReadHubspotTotal =
    ready &&
    !unavailableRecordLink &&
    !!object &&
    hubspot &&
    collectionCapabilities(object).read;
  const contribution = extensionScreenFor(resolvedObjectName, view);
  const storeScreen = storeScreenFor(
    resolvedObjectName,
    view,
    extensionInstallations,
  );
  const screenInstallation = storeScreen
    ? extensionInstallations?.find(
        (entry) => entry.manifest.id === storeScreen.extensionId,
      )
    : undefined;
  const ExtensionScreen = isExtensionScreenEnabled(
    contribution,
    extensionsQuery.data?.data,
  )
    ? contribution.Screen
    : null;
  const rendersRecordsTable =
    !!object &&
    collectionCapabilities(object).list &&
    !object.config.studio?.requestPage &&
    !storeScreen &&
    !ExtensionScreen;
  const totalScope = JSON.stringify([
    runtime.localWorkspace?.scope,
    runtime.tenantId,
    runtime.apiBasePath,
    resolvedObjectName,
  ]);
  const hubspotSummaryKey = useMemo(
    () => ["summary", resolvedObjectName, "hubspot-total"],
    [resolvedObjectName],
  );
  const [listTotal, setListTotal] = useState<{
    scope: string;
    unfiltered: boolean;
    total: number | undefined;
    minimumTotal: number;
    status: RecordListTotal["status"];
  }>();
  const reportListTotal = useCallback(
    (result: RecordListTotal, unfiltered: boolean) => {
      const verifiesCollectionTotal =
        unfiltered && result.status === "verified";
      if (
        result.status === "revoked" ||
        (verifiesCollectionTotal && result.total !== undefined)
      ) {
        // A complete list supersedes any summary cached before the next search.
        activeQueryClient.removeQueries({
          queryKey: hubspotSummaryKey,
          exact: true,
        });
      }
      setListTotal((previous) => {
        const current = previous?.scope === totalScope ? previous : undefined;
        const minimumTotal =
          result.status === "revoked"
            ? 0
            : (result.minimumTotal ?? current?.minimumTotal ?? 0);
        const candidate = verifiesCollectionTotal
          ? result.total
          : result.status === "revoked"
            ? undefined
            : current?.total;
        const total =
          candidate !== undefined && candidate >= minimumTotal
            ? candidate
            : undefined;
        return current?.status === result.status &&
          current.unfiltered === unfiltered &&
          current.total === total &&
          current.minimumTotal === minimumTotal
          ? current
          : {
              scope: totalScope,
              unfiltered,
              total,
              minimumTotal,
              status: result.status,
            };
      });
    },
    [activeQueryClient, hubspotSummaryKey, totalScope],
  );
  const observedList =
    rendersRecordsTable && listTotal?.scope === totalScope
      ? listTotal
      : undefined;
  const isFiltered = observedList?.unfiltered === false;
  const needsHubspotSummary =
    !rendersRecordsTable ||
    (!!observedList &&
      (isFiltered || observedList.total === undefined) &&
      observedList.status !== "rate-limited" &&
      observedList.status !== "revoked");
  const hubspotSummary = useQuery({
    queryKey: hubspotSummaryKey,
    queryFn: ({ signal }) => readCollectionSummary(resolvedObjectName, signal),
    enabled: canReadHubspotTotal && view === "records" && needsHubspotSummary,
    meta: {
      discardOnNotFound: true,
      discardOnError: isHubspotConnectionUnavailable,
    },
  });
  const summaryUnavailable =
    isReadAccessDenied(hubspotSummary.error) ||
    isReadMissing(hubspotSummary.error) ||
    isHubspotConnectionUnavailable(hubspotSummary.error);
  useEffect(() => {
    if (!isFiltered || !summaryUnavailable) return;
    setListTotal((current) =>
      current?.scope === totalScope &&
      !current.unfiltered &&
      current.total !== undefined
        ? { ...current, total: undefined }
        : current,
    );
  }, [isFiltered, summaryUnavailable, totalScope]);
  const remoteTotal = hubspotSummary.data?.total;
  const summaryTotal =
    (!rendersRecordsTable || observedList !== undefined) &&
    !summaryUnavailable &&
    (isFiltered || !hubspotSummary.isError) &&
    typeof remoteTotal === "number" &&
    Number.isSafeInteger(remoteTotal) &&
    remoteTotal >= (observedList?.minimumTotal ?? 0)
      ? remoteTotal
      : undefined;
  const listFallback =
    isFiltered && summaryUnavailable ? undefined : observedList?.total;
  const total = isFiltered
    ? (summaryTotal ?? listFallback)
    : (listFallback ?? summaryTotal);
  const hubspotTotal =
    canReadHubspotTotal && observedList?.status !== "revoked"
      ? total
      : undefined;
  const objectCount = studioCollectionCount(
    object?.config.studio,
    object?.count,
    hubspotTotal,
  );
  const extensionApi = useMemo(
    () =>
      contribution
        ? extensionApiFor(
            contribution,
            pluginApi,
            () => extensionLocaleRef.current,
          )
        : null,
    [contribution?.extensionId],
  );
  useEffect(() => {
    // My day aggregates multiple collections. Selecting a default object
    // would navigate out of the personal workspace.
    if (view === "day-tasks" || !ready || !object || selected === object.name)
      return;
    const normalized = new URLSearchParams(location);
    normalized.set("object", object.name);
    updateLocation(normalized, true);
    setLocation(normalized);
  }, [location, object, ready, selected, setLocation, view]);
  const canOpenRecord =
    ready &&
    !!recordId &&
    !unavailableRecordLink &&
    !!object &&
    collectionCapabilities(object).read &&
    (view === "records" || view === "edit");
  useEffect(() => {
    if (!canOpenRecord) return;
    // The user has requested this screen. Load its code alongside the
    // authorized read, including from the service worker while offline.
    if (view === "edit" && object) prepareRecordForm(object, "edit");
    else void RecordDetail.preload().catch(() => undefined);
  }, [canOpenRecord, view, object]);
  const detailQuery = useQuery({
    queryKey: ["open-record", recordObject?.name, recordId],
    queryFn: ({ signal }) =>
      api(recordPath(resolvedObjectName, recordId!), "GET", undefined, {
        signal,
      }),
    enabled: canOpenRecord,
    meta: {
      discardOnNotFound: true,
      discardOnError: isHubspotConnectionUnavailable,
    },
  });
  const detailUnavailable =
    isReadAccessDenied(detailQuery.error) ||
    isReadMissing(detailQuery.error) ||
    isHubspotConnectionUnavailable(detailQuery.error);
  const { apiBasePath, tenantId } = runtime;
  useEffect(() => {
    if (!detailUnavailable || !recordId) return;
    const links = studioRecordLinkQueryKeys(
      { apiBasePath, tenantId },
      resolvedObjectName,
      recordId,
    );
    for (const queryKey of [
      ["record-detail", resolvedObjectName, recordId],
      links.metadata,
      links.rows,
    ]) {
      activeQueryClient.removeQueries({ queryKey, type: "inactive" });
    }
  }, [
    activeQueryClient,
    apiBasePath,
    detailUnavailable,
    recordId,
    resolvedObjectName,
    tenantId,
  ]);
  const editing =
    view === "create"
      ? "new"
      : detailUnavailable
        ? undefined
        : view === "edit"
          ? detailQuery.data?.data
          : editor.record;
  const editorAvailable = Boolean(
    ready &&
    editing &&
    object &&
    (editing === "new"
      ? collectionCapabilities(object).create
      : collectionCapabilities(object).update),
  );
  const [versionedEdit, setVersionedEdit] = useState<VersionedRecordEdit>();
  // A background detail refresh must not advance the version of an open draft.
  const versionedRecord =
    editorAvailable &&
    object &&
    editing &&
    editing !== "new" &&
    usesNativeRecordStorage(object) &&
    typeof editing._version === "number"
      ? editing
      : undefined;
  if (
    versionedRecord &&
    (versionedEdit?.key !== writeKey ||
      versionedEdit.original.id !== versionedRecord.id)
  )
    setVersionedEdit({ key: writeKey, original: versionedRecord });
  const currentVersionedEdit =
    versionedRecord && versionedEdit?.key === writeKey
      ? versionedEdit
      : undefined;
  const activeEditor = useRef<string | undefined>(undefined);
  const [savingEditorKey, setSavingEditorKey] = useState<string>();
  const editorSaving = savingEditorKey === writeKey;
  const [preview, setPreview] = useState<{
    key: string;
    row: RecordSavePreview;
  }>();
  const reportEditorSaving = (saving: boolean) => {
    if (!saving)
      setPreview((current) =>
        current?.key === writeKey ? undefined : current,
      );
    setSavingEditorKey((current) =>
      saving ? writeKey : current === writeKey ? undefined : current,
    );
  };
  const attachmentCreateKey = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    activeEditor.current = editorAvailable ? writeKey : undefined;
    return () => {
      activeEditor.current = undefined;
    };
  }, [editorAvailable, writeKey]);
  const sameWorkspace = () =>
    runtime === getStudioRuntime() &&
    !getSessionReadsPaused() &&
    (runtime.sessionGeneration === undefined ||
      runtime.sessionGeneration === getSessionGeneration());
  const currentEditor = () =>
    sameWorkspace() && activeEditor.current === writeKey;
  const openRecord = useCallback(
    (record: Pick<StudioRecord, "id">) => {
      const params = new URLSearchParams({
        object: resolvedObjectName,
        view: "records",
        record: record.id,
      });
      updateLocation(params);
      setLocation(params);
    },
    [resolvedObjectName, setLocation],
  );
  const closeRecord = () => {
    const params = new URLSearchParams({
      object: resolvedObjectName,
      view: "records",
    });
    updateLocation(params);
    setLocation(params);
  };
  const openingRecord = <OpeningRecord onClose={closeRecord} />;
  const navigate = (
    name: string | undefined,
    next = "records",
    extra?: Record<string, string>,
    nextEditor = createRecordEditor(),
  ) => {
    const params = new URLSearchParams({
      ...(name ? { object: name } : {}),
      view: next,
      ...extra,
    });
    updateLocation(params);
    setLocation(params, nextEditor);
    setMobile(false);
  };
  const selectTab = (tab: string) => {
    const params = new URLSearchParams(location);
    params.set("tab", tab);
    updateLocation(params);
    setLocation(params);
  };
  const editRecord = (
    record: StudioRecord | "new",
    copyValues?: Record<string, unknown>,
  ) => {
    if (
      !object ||
      !(record === "new"
        ? collectionCapabilities(object).create
        : collectionCapabilities(object).update)
    )
      return;
    const nextEditor = createRecordEditor(record, copyValues);
    const surface = recordSurface(object, record === "new" ? "create" : "edit");
    // A touch or keyboard activation may have no preceding hover.
    void DynamicForm.preload().catch(() => undefined);
    if (surface === "page") {
      if (record === "new")
        navigate(object.name, "create", undefined, nextEditor);
      else navigate(object.name, "edit", { record: record.id }, nextEditor);
      return;
    }
    setNavigation((previous) => ({ ...previous, editor: nextEditor }));
  };
  const duplicateRecord = (record: StudioRecord) => {
    if (!object || !canDuplicateRecord(object)) return;
    editRecord("new", duplicateRecordValues(object, record));
  };
  useEffect(() => {
    if (embedded) return;
    const pop = () => {
      setLocation(
        new URLSearchParams(window.location.search),
        createRecordEditor(),
      );
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [embedded, setLocation]);
  useEffect(() => {
    if (
      view === "designer" &&
      !unavailableCollectionLink &&
      designerObjects.length &&
      !designerObjects.some((o) => o.name === selected)
    ) {
      const params = new URLSearchParams({
        object: designerObjects[0].name,
        view: "designer",
      });
      updateLocation(params, true);
      setLocation(params);
    }
  }, [view, selected, designerObjects, unavailableCollectionLink, setLocation]);
  useEffect(() => {
    if (!ready || !objectAccessDenied) return;
    window.postMessage(
      {
        type: STUDIO_NAVIGATION_MESSAGE,
        tenantId: runtime.tenantId,
        sessionGeneration: runtime.sessionGeneration,
        accessDenied: true,
        objects: [],
      },
      window.location.origin,
    );
  }, [
    ready,
    objectAccessDenied,
    objectsQuery.errorUpdatedAt,
    runtime.tenantId,
    runtime.sessionGeneration,
  ]);
  useEffect(() => {
    if (!ready || !objectsQuery.isSuccess) return;
    window.postMessage(
      {
        type: STUDIO_NAVIGATION_MESSAGE,
        tenantId: runtime.tenantId,
        sessionGeneration: runtime.sessionGeneration,
        objectsUpdatedAt: objectsQuery.dataUpdatedAt,
        hubspotCount:
          hubspotTotal === undefined
            ? undefined
            : { name: resolvedObjectName, total: hubspotTotal },
        pluginNavigation: objectsResponse?.pluginNavigation ?? null,
        objects: objects.map((item) => {
          const hidden = isObjectHidden(item);
          return {
            name: item.name,
            label: item.label,
            count: item.config.studio?.requestPage ? undefined : item.count,
            hidden,
            config: {
              studio: {
                collection: item.config.studio?.collection,
                screen: {
                  hidden,
                  section: item.config.studio?.screen?.section,
                  icon: item.config.studio?.screen?.icon,
                },
              },
            },
          };
        }),
      },
      window.location.origin,
    );
  }, [
    objects,
    objectsQuery.isSuccess,
    objectsQuery.dataUpdatedAt,
    isObjectHidden,
    objectsResponse?.pluginNavigation,
    ready,
    resolvedObjectName,
    hubspotTotal,
    runtime.tenantId,
    runtime.sessionGeneration,
  ]);
  const refresh = () => activeQueryClient.invalidateQueries();
  const replaceScreenCatalog = async (catalog: ScreenCatalog) => {
    if (!sameWorkspace()) return;
    const queryKey = getListObjectsQueryKey();
    await activeQueryClient.cancelQueries({ queryKey, exact: true });
    if (sameWorkspace()) activeQueryClient.setQueryData(queryKey, catalog);
  };
  const updateScreenVisibility = async (
    target: StudioObject,
    hidden: boolean,
  ) => {
    if (!sameWorkspace()) return;
    const request = createStudioRequest(runtime);
    try {
      const list = await request<ScreenCatalog>("/objects", "GET", undefined, {
        cache: "no-store",
      });
      if (!sameWorkspace()) return;
      const latest = list.data.find((item) => item.name === target.name);
      if (
        !latest ||
        (target.created_at !== undefined &&
          latest.created_at !== target.created_at)
      ) {
        await replaceScreenCatalog(list);
        if (!sameWorkspace()) return;
        toast.error(
          t(
            latest
              ? "La pantalla fue reemplazada. Revisa la nueva pantalla antes de cambiar su visibilidad."
              : "La pantalla ya no está disponible. Recarga la lista para continuar.",
          ),
        );
        return;
      }
      const result = await request<{ data: StudioObject }>(
        `/objects/${encodeURIComponent(target.name)}/screen`,
        "PATCH",
        {
          hidden,
          version: latest.version ?? 1,
          created_at: latest.created_at,
        },
      );
      if (!sameWorkspace()) return;
      const saved = { ...latest, ...result?.data };
      if (result?.data?.name !== latest.name)
        throw new Error(
          t("No se pudo actualizar la visibilidad de la pantalla."),
        );
      if (
        latest.created_at !== undefined &&
        saved.created_at !== latest.created_at
      )
        throw Object.assign(
          new Error(t("La pantalla cambió; recarga antes de guardar.")),
          { status: 409 },
        );
      activeQueryClient.setQueryData(
        getListObjectsQueryKey(),
        (previous: { data: StudioObject[] } | undefined) =>
          previous
            ? {
                ...previous,
                data: previous.data.map((item) =>
                  item.name === saved.name &&
                  (item.created_at === undefined ||
                    item.created_at === saved.created_at)
                    ? saved
                    : item,
                ),
              }
            : previous,
      );
      await refresh();
      if (!sameWorkspace()) return;
      toast.success(
        hidden ? t("Pantalla eliminada del menú") : t("Pantalla recuperada"),
      );
    } catch (error) {
      if (!sameWorkspace()) return;
      const status = (error as { status?: number } | undefined)?.status;
      if (status === 404 || status === 409) {
        const catalog = await request<ScreenCatalog>(
          "/objects",
          "GET",
          undefined,
          {
            cache: "no-store",
          },
        ).catch(() => undefined);
        if (catalog && Array.isArray(catalog.data))
          await replaceScreenCatalog(catalog);
        if (!sameWorkspace()) return;
      }
      toast.error(
        error instanceof Error
          ? error.message
          : t("No se pudo actualizar la visibilidad de la pantalla."),
      );
      throw error;
    }
  };
  const saveMenuLayout = async (layout: ScreenMenuLayout) => {
    if (!sameWorkspace()) return;
    const request = createStudioRequest(runtime);
    const expectedRevision = objectsResponse?.menuLayoutRevision;
    const catalogKey = getListObjectsQueryKey();
    type MenuLayoutReceipt = { data: ScreenMenuLayout; revision: string };
    let receipt: MenuLayoutReceipt | undefined;
    let conflict = false;
    if (expectedRevision) {
      try {
        const result = await request<MenuLayoutReceipt>(
          "/objects/reorder",
          "PUT",
          {
            layout,
            expectedRevision,
          },
        );
        if (result?.data && result.revision) receipt = result;
      } catch (error) {
        if (!sameWorkspace()) return;
        conflict = (error as { status?: unknown } | null)?.status === 409;
        if (!conflict && !writeMayHaveCommitted(error)) {
          toast.error(
            error instanceof Error
              ? error.message
              : t("No se pudo guardar el menú de pantallas."),
          );
          throw error;
        }
      }
    }
    if (!sameWorkspace()) return;
    const latest = await request<ScreenCatalog>("/objects", "GET", undefined, {
      cache: "no-store",
    }).catch(() => undefined);
    if (!sameWorkspace()) return;
    const freshCatalog =
      latest?.menuLayoutRevision && Array.isArray(latest.data)
        ? latest
        : undefined;
    if (freshCatalog || receipt) {
      await activeQueryClient.cancelQueries({
        queryKey: catalogKey,
        exact: true,
      });
      if (!sameWorkspace()) return;
      if (freshCatalog)
        activeQueryClient.setQueryData(catalogKey, freshCatalog);
      else if (receipt) {
        const { data: menuLayout, revision: menuLayoutRevision } = receipt;
        activeQueryClient.setQueryData<ScreenCatalog>(
          catalogKey,
          (previous) =>
            previous && { ...previous, menuLayout, menuLayoutRevision },
        );
      }
    }

    const storedLayout = freshCatalog?.menuLayout;
    // The server may append active screens that the editor does not display.
    const activeNames = storedLayout ? screenNamesFromLayout(storedLayout) : [];
    const matchesStored =
      storedLayout &&
      screenNamesFromLayout(layout).every((name) =>
        activeNames.includes(name),
      ) &&
      JSON.stringify(reconcileMenuLayout(layout, activeNames)) ===
        JSON.stringify(storedLayout);
    if (receipt || (expectedRevision && !conflict && matchesStored)) {
      toast.success(t("Menú de pantallas actualizado"));
      return;
    }

    const message = freshCatalog
      ? conflict
        ? t(
            "El menú cambió mientras lo editabas. Revisa la versión actual y vuelve a aplicar tu cambio.",
          )
        : t(
            "El cambio no se confirmó. Revisa el menú actualizado e inténtalo de nuevo.",
          )
      : t(
          "No se pudo verificar el menú. Recarga la lista antes de volver a intentarlo.",
        );
    toast.error(message);
    throw new Error(message);
  };
  const loadScreenDeletionPreview = useCallback(
    async (target: StudioObject) => {
      const response = await createStudioRequest(runtime)<{
        data: ScreenDeletionPreview;
      }>(
        `/objects/${encodeURIComponent(target.name)}/deletion-preview`,
        "GET",
        undefined,
        { cache: "no-store" },
      );
      return response.data;
    },
    [runtime],
  );
  const deleteScreenPermanently = async (
    target: StudioObject,
    options: {
      deleteRecords?: boolean;
      deleteRelated?: boolean;
      deletionToken?: string;
    } = {},
  ) => {
    if (!sameWorkspace()) return;
    const request = createStudioRequest(runtime);
    const path = `/objects/${encodeURIComponent(target.name)}`;
    const catalogKey = getListObjectsQueryKey();
    type DeleteReceipt = {
      deleted: true;
      deletedRecords: number;
      deletedObjects: string[];
    };
    let receipt: DeleteReceipt | undefined;
    let verifiedCatalog: ScreenCatalog | undefined;
    try {
      const response = await request<{ data: DeleteReceipt }>(path, "DELETE", {
        deleteRecords: Boolean(options.deleteRecords),
        deleteRelated: Boolean(options.deleteRelated),
        deletionToken: options.deletionToken,
      });
      if (
        response?.data?.deleted !== true ||
        !Array.isArray(response.data.deletedObjects) ||
        !response.data.deletedObjects.includes(target.name)
      )
        throw new Error(t("No se pudo eliminar la pantalla."));
      receipt = response.data;
    } catch (error) {
      if (!sameWorkspace()) return;
      if (writeMayHaveCommitted(error) || isReadNotFound(error)) {
        const fresh = { cache: "no-store" as const };
        const catalog = await request<ScreenCatalog>(
          "/objects",
          "GET",
          undefined,
          fresh,
        ).catch(() => undefined);
        // The catalog can omit unavailable screens. Only a missing backend
        // deletion preview confirms that the selected screen is gone.
        if (
          sameWorkspace() &&
          Array.isArray(catalog?.data) &&
          !catalog.data.some((item) => item.name === target.name) &&
          (await request(
            `${path}/deletion-preview`,
            "GET",
            undefined,
            fresh,
          ).then(() => false, isReadNotFound))
        )
          verifiedCatalog = catalog;
      }
      if (!sameWorkspace()) return;
      if (!verifiedCatalog) {
        toast.error(
          error instanceof Error
            ? error.message
            : t("No se pudo eliminar la pantalla."),
        );
        throw error;
      }
    }
    if (!sameWorkspace()) return;
    await activeQueryClient.cancelQueries({
      queryKey: catalogKey,
      exact: true,
    });
    if (!sameWorkspace()) return;
    const previous = activeQueryClient.getQueryData<ScreenCatalog>(catalogKey);
    const before = previous?.data ?? objects;
    const deletedNames = new Set(receipt?.deletedObjects ?? [target.name]);
    const remaining =
      verifiedCatalog?.data ??
      before.filter((item) => !deletedNames.has(item.name));
    activeQueryClient.setQueryData(
      catalogKey,
      verifiedCatalog ?? {
        ...previous,
        data: remaining,
      },
    );
    await refresh().catch(() => undefined);
    if (!sameWorkspace()) return;
    if (
      receipt &&
      (receipt.deletedObjects.length > 1 || options.deleteRelated)
    ) {
      toast.success(
        t("Se eliminaron %{value0} pantallas y %{value1} registros", {
          value0: receipt.deletedObjects.length,
          value1: receipt.deletedRecords,
        }),
      );
    } else if (receipt && receipt.deletedRecords > 0) {
      toast.success(
        t("Se eliminaron %{value0} registros de la pantalla «%{value1}»", {
          value0: receipt.deletedRecords,
          value1: target.label,
        }),
      );
    } else {
      toast.success(
        t("Pantalla «%{value0}» eliminada permanentemente", {
          value0: target.label,
        }),
      );
    }
    const requested = latestLocation.current.get("object");
    if (
      requested &&
      (deletedNames.has(requested) ||
        (before.some((item) => item.name === requested) &&
          !remaining.some((item) => item.name === requested)))
    ) {
      const nextVisible = sortScreens(
        remaining.filter((item) => !isObjectHidden(item)),
      )[0];
      navigate(nextVisible?.name ?? remaining[0]?.name, "admin");
    }
  };
  useEffect(() => {
    if (!embedded) return;
    const refreshObjects = () => {
      void activeQueryClient.invalidateQueries();
    };
    window.addEventListener("savia-studio-objects-changed", refreshObjects);
    return () =>
      window.removeEventListener(
        "savia-studio-objects-changed",
        refreshObjects,
      );
  }, [activeQueryClient, embedded]);
  useEffect(() => {
    if (!object || view !== "designer") return;
    const capabilities = collectionCapabilities(object);
    if (!capabilities.schema && !capabilities.customFields) {
      prepareStudioDrawer();
      prepareSourceFormControls();
      navigate(object.name, "records", { configure: "form" });
    }
  }, [object, view]);
  if (view === "request-page-generator" && ready)
    return (
      <main className="page-content">
        <Suspense fallback={<Loading />}>
          <RequestPageGenerator
            existing={
              object?.config.studio?.requestPage?.crud ? object : undefined
            }
            onCancel={() =>
              object
                ? navigate(object.name, "admin-screen")
                : navigate(selected, "screens")
            }
            onCreated={async (created) => {
              await refresh();
              navigate(created.name, "records");
            }}
          />
        </Suspense>
      </main>
    );
  if (bootError)
    return (
      <div className="fatal">
        <Leaf />
        <h1>{t("No pudimos conectar con Studio")}</h1>
        <p>{bootError}</p>
        <Button onClick={() => window.location.reload()}>
          {t("Reintentar")}
        </Button>
      </div>
    );
  if (ready && objectsQuery.isSuccess && unavailableRecordLink) {
    const returnToList = () => {
      const target = linkedCapabilities?.list
        ? linkedObject
        : visibleObjects.find((item) => collectionCapabilities(item).list);
      if (target) navigate(target.name);
      else navigate(undefined, "screens");
    };
    return (
      <Modal
        title={t("Registro no disponible")}
        description={
          collectionName && recordId && !linkedObject
            ? t("La colección del enlace ya no está disponible.")
            : t("No se pudo abrir el registro de este enlace.")
        }
        onClose={returnToList}
      >
        <Button onClick={returnToList}>{t("Volver a la lista")}</Button>
      </Modal>
    );
  }
  if (ready && objectsQuery.isSuccess && unavailableCollectionLink) {
    const showScreens = () => navigate(undefined, "screens");
    return (
      <Modal
        title={t("Colección no disponible")}
        description={t("La colección del enlace ya no está disponible.")}
        onClose={showScreens}
      >
        <Button onClick={showScreens}>{t("Gestionar pantallas")}</Button>
      </Modal>
    );
  }
  const domainContent =
    view === "integrations" ? (
      <Suspense fallback={<Loading />}>
        <CollectionSourcesPanel
          onBound={async (bound) => {
            await activeQueryClient.invalidateQueries({
              queryKey: getListObjectsQueryKey(),
            });
            navigate(bound.name, "admin-screen");
          }}
          onImported={(name) => {
            refresh();
            navigate(name);
          }}
          initialSection="integrations"
        />
      </Suspense>
    ) : view === "day-tasks" ||
      (view === "operations" &&
        (!location.get("tab") || location.get("tab") === "tasks")) ? (
      <Suspense fallback={<Loading />}>
        <section className="operations-page space-y-5">
          <header className="op-page-title">
            <h1>{t("Tareas")}</h1>
          </header>
          <DayTasks
            objects={visibleObjects.flatMap((item) => {
              const source = storeScreenFor(
                item.name,
                "records",
                extensionInstallations,
              );
              return source && collectionCapabilities(item).read
                ? [{ ...item, pluginId: source.extensionId }]
                : [];
            })}
          />
        </section>
      </Suspense>
    ) : view === "operations" ||
      view === "automations" ||
      view === "dashboards" ? (
      <Suspense fallback={<Loading />}>
        <Operations
          objects={objects}
          tab={
            view === "dashboards"
              ? "reports"
              : view === "automations" && location.get("tab") !== "workflows"
                ? "automations"
                : (location.get("tab") ?? "automations")
          }
          onTabChange={selectTab}
        />
      </Suspense>
    ) : view === "audit" ? (
      <Suspense fallback={<Loading />}>
        <Audit />
      </Suspense>
    ) : null;
  if (view === "plugin-screen") {
    if (!ready || objectsQuery.isPending) return <Loading />;
    if (!namedPluginScreen) {
      return (
        <main className="page-content">
          <Alert>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {t(
                  "La pantalla del plugin no está disponible para este tenant.",
                )}
              </span>
              <Button asChild variant="outline" size="sm">
                <Link to={`/studio?tenantId=${runtime.tenantId ?? ""}`}>
                  {t("Abrir Studio")}
                </Link>
              </Button>
            </AlertDescription>
          </Alert>
        </main>
      );
    }
    const title = resolveLocalizedContent(
      namedPluginScreen.label,
      namedPluginScreen.labels,
      extensionLocale,
    );
    return (
      <Suspense fallback={<Loading />}>
        <PublicQuoteLauncher entry={namedPluginScreen} objects={objects} />
        {namedPluginScreen.nativeView === "calendar" ? (
          <PluginCalendarPage
            key={`${pluginScreenKey(namedPluginScreen.pluginId, namedPluginScreen.id)}:${namedPluginScreen.version}:${runtime.tenantId}`}
            title={title}
            pluginId={namedPluginScreen.pluginId}
            installationVersion={namedPluginScreen.version}
            tenantId={runtime.tenantId}
            screen={{
              kind: "screen",
              id: namedPluginScreen.id,
              path: namedPluginScreen.path,
              ...(namedPluginScreen.object
                ? { object: namedPluginScreen.object }
                : {}),
            }}
          />
        ) : (
          <CustomPluginFrame
            key={`${pluginScreenKey(namedPluginScreen.pluginId, namedPluginScreen.id)}:${namedPluginScreen.version}`}
            pluginId={namedPluginScreen.pluginId}
            installationVersion={namedPluginScreen.version}
            title={title}
            recordWorkspaceOwner={
              namedPluginScreen.object &&
              visibleObjects.some(
                (item) =>
                  item.name === namedPluginScreen.object &&
                  collectionCapabilities(item).read,
              )
                ? storeScreenFor(
                    namedPluginScreen.object,
                    "records",
                    extensionInstallations,
                  )?.extensionId
                : undefined
            }
            screen={{
              kind: "screen",
              id: namedPluginScreen.id,
              path: namedPluginScreen.path,
              hasSettings: extensionInstallations?.find(
                (entry) => entry.manifest.id === namedPluginScreen.pluginId,
              )?.hasSettings,
              ...(namedPluginScreen.object
                ? { object: namedPluginScreen.object }
                : {}),
            }}
          />
        )}
      </Suspense>
    );
  }
  if (!object)
    return objectsQuery.error ? (
      <Alert>
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{(objectsQuery.error as Error).message}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={objectsQuery.isFetching}
            onClick={() => void objectsQuery.refetch()}
          >
            {t("Reintentar")}
          </Button>
        </AlertDescription>
      </Alert>
    ) : !ready || objectsQuery.isPending ? (
      <Loading />
    ) : (
      <main className="page-content">
        {domainContent ??
          (view === "collection-sources" ? (
            <>
              <Suspense fallback={<Loading />}>
                <CollectionSourcesPanel
                  onBound={async (bound) => {
                    await activeQueryClient.invalidateQueries({
                      queryKey: getListObjectsQueryKey(),
                    });
                    navigate(bound.name, "admin-screen");
                  }}
                  onImported={(name) => {
                    refresh();
                    navigate(name);
                  }}
                  initialSection={location.get("tab") ?? undefined}
                />
              </Suspense>
            </>
          ) : (
            <Suspense fallback={<Loading />}>
              <ScreenAdministration
                objects={[]}
                selected={selected}
                detail={false}
                tenantTools={true}
                onNavigate={navigate}
                onVisibilityChange={updateScreenVisibility}
                menuLayout={resolvedMenuLayout}
                onMenuLayoutChange={saveMenuLayout}
                onDeletePermanent={deleteScreenPermanently}
                onLoadDeletionPreview={loadScreenDeletionPreview}
                onSolutionsChanged={refresh}
                extensions={extensionInstallations}
                tab={
                  location.get("tab") === "extensions"
                    ? "extensions"
                    : location.get("tab") === "packages"
                      ? "packages"
                      : "screens"
                }
                onTabChange={selectTab}
              />
            </Suspense>
          ))}
        {newObject && (
          <NewObject
            initialMode={
              view === "import-spreadsheet" ? "spreadsheet" : "blank"
            }
            onClose={() => {
              setNewObject(false);
              navigate(selected, "admin");
            }}
            onCreated={async (name, createdObject) => {
              if (createdObject) {
                activeQueryClient.setQueryData(
                  getListObjectsQueryKey(),
                  (
                    previous:
                      | {
                          data: StudioObject[];
                          menuLayout?: ScreenMenuLayout | null;
                        }
                      | undefined,
                  ) => {
                    const prevList = previous?.data ?? [];
                    return previous
                      ? {
                          ...previous,
                          data: prevList.some(
                            (item) => item.name === createdObject.name,
                          )
                            ? prevList.map((item) =>
                                item.name === createdObject.name
                                  ? createdObject
                                  : item,
                              )
                            : [...prevList, createdObject],
                        }
                      : { data: [createdObject], menuLayout: null };
                  },
                );
              }
              setNewObject(false);
              navigate(name, "designer");
              void activeQueryClient.refetchQueries({
                queryKey: getListObjectsQueryKey(),
              });
            }}
          />
        )}
      </main>
    );
  const capabilities = collectionCapabilities(object);
  const closeEditor = () => {
    if (!currentEditor()) return;
    setVersionedEdit(undefined);
    if (view === "create" || view === "edit") navigate(object.name);
    else setLocation(location, createRecordEditor());
  };
  const editorSurface = recordSurface(
    object,
    editing === "new" || view === "create" ? "create" : "edit",
  );
  const copying = editing === "new" && editor.copyValues !== undefined;
  const attachmentRequest = createStudioRequest(runtime);
  const canResumeAttachments =
    usesNativeRecordStorage(object) &&
    fieldEntries(object).some(([, field]) => field.type === R2_ATTACHMENT_TYPE);
  const recordEditor =
    editing && editorAvailable ? (
      <Modal
        page={editorSurface === "page"}
        drawer={isDrawerSurface(editorSurface)}
        drawerLong={editorSurface === "drawer-long"}
        saving={editorSaving}
        conversational={
          !!object.config.studio?.wizard?.enabled &&
          object.config.studio.wizard.presentation !== "steps"
        }
        title={
          editing === "new"
            ? `${copying ? t("Duplicar registro") : t("Nuevo registro")} · ${object.label}`
            : String(editing.name ?? t("Editar registro"))
        }
        description={
          editing === "new"
            ? copying
              ? t(
                  "Se copiaron los campos simples editables. Se excluyen identificadores, propietarios, fechas de auditoría, campos únicos, ocultos o calculados, archivos y relaciones. Revisa los datos antes de guardar. Al cerrar se descarta esta copia.",
                )
              : t("Completa los datos. Los campos con * son obligatorios.")
            : t("Edita los datos y guarda tus cambios.")
        }
        onClose={closeEditor}
      >
        {editing !== "new" && <RecordOriginLinks record={editing} />}
        {currentVersionedEdit?.review && (
          <RecordEditConflictNotice
            object={object}
            original={currentVersionedEdit.original}
            latest={currentVersionedEdit.review}
          />
        )}
        {canResumeAttachments && !copying && (
          <PendingRecordAttachments
            key={`pending-attachments:${writeKey}`}
            object={object.name}
            recordId={editing === "new" ? undefined : editing.id}
            onOpenRecord={
              editing === "new"
                ? (id) => {
                    if (currentEditor()) openRecord({ id });
                  }
                : undefined
            }
          />
        )}
        <RecordEditorForm
          key={writeKey}
          temporaryUploadCreateRequestKey={writeKey}
          ephemeralDraft={copying}
          retainSubmittedTemporaryAttachments={canResumeAttachments}
          object={object}
          formActions={(tools) => (
            <RecordActions
              object={object.name}
              fields={Object.entries(object.config.fields)
                .filter(
                  ([, field]) =>
                    !field.readOnly &&
                    !field.hidden &&
                    !field.config?.sensitive,
                )
                .map(([name]) => name)}
              version={
                editing === "new"
                  ? undefined
                  : (currentVersionedEdit?.original ?? editing)._version
              }
              tools={tools}
            />
          )}
          values={
            editing === "new"
              ? (editor.copyValues ?? {})
              : (currentVersionedEdit?.original ?? editing)
          }
          submitLabel={
            currentVersionedEdit?.review
              ? recordText("Save my changes")
              : undefined
          }
          onCancel={editorSurface === "page" ? undefined : closeEditor}
          onSave={async (
            validateRecord,
            data,
            previous,
            relations,
            saveOptions,
          ) => {
            if (
              !currentEditor() ||
              (editing !== "new" && previous && previous.id !== editing.id)
            )
              throw new Error(t("El formulario ya no está abierto."));
            if (object.config.studio?.collection)
              data = Object.fromEntries(
                Object.entries(data).filter(
                  ([key]) => !object.config.fields[key]?.readOnly,
                ),
              );
            const target =
              currentVersionedEdit?.review ??
              previous ??
              currentVersionedEdit?.original ??
              (editing === "new" ? undefined : editing);
            const creating = !target;
            const refreshPendingUploadsAfterFailure = (
              error: unknown,
            ): never => {
              if (
                creating &&
                canResumeAttachments &&
                !copying &&
                currentEditor() &&
                saveOptions?.hasTemporaryAttachments
              ) {
                const filters = {
                  queryKey: pendingRecordAttachmentsKey(runtime, object.name),
                  exact: true,
                };
                // The initial read may have started before the save committed.
                void activeQueryClient.cancelQueries(filters).then(() => {
                  if (currentEditor())
                    return activeQueryClient.invalidateQueries(filters);
                });
              }
              throw error;
            };
            if (relations)
              return saveRelatedRecords(
                object.name,
                data,
                target,
                relations,
                saveOptions?.idempotencyKey ?? writeKey,
                saveOptions?.bundleCommit,
              ).catch(refreshPendingUploadsAfterFailure);
            if (
              creating &&
              saveOptions?.hasTemporaryAttachments &&
              runtime.localWorkspace
            )
              attachmentCreateKey.current = writeKey;
            // Keep retries on the same server request if its result was lost.
            const requiresBackend = attachmentCreateKey.current === writeKey;
            if (requiresBackend && !runtime.pluginTransport)
              throw new Error(t("No se pudo conectar con Savia. Reintenta."));
            const request = requiresBackend
              ? createStudioRequest({
                  ...runtime,
                  transport: runtime.pluginTransport,
                })
              : api;
            const path = creating
              ? `/records/${encodeURIComponent(object.name)}`
              : recordPath(object.name, target.id);
            const patch = currentVersionedEdit?.rebased
              ? recordDraftPatch(
                  validateRecord,
                  object,
                  currentVersionedEdit.original,
                  data,
                  currentVersionedEdit.confirmedDraft,
                )
              : data;
            if (
              currentVersionedEdit &&
              target &&
              typeof target._version === "number" &&
              !saveOptions?.hasTemporaryAttachments
            ) {
              setPreview({
                key: writeKey,
                row: {
                  id: target.id,
                  version: target._version,
                  fields: recordDraftPatch(
                    validateRecord,
                    object,
                    target,
                    patch,
                    undefined,
                  ),
                },
              });
            }
            let result: {
              data: StudioRecord;
              local?: boolean;
              mutationId?: string;
            };
            let recovered = false;
            try {
              result = await request(
                path,
                creating ? "POST" : "PATCH",
                creating ? data : { ...patch, _version: target._version },
                creating ? { headers: { "Idempotency-Key": writeKey } } : {},
              );
            } catch (error) {
              const status = (error as { status?: unknown } | null)?.status;
              if (
                !currentVersionedEdit ||
                !target ||
                typeof target._version !== "number" ||
                (status !== 409 && !writeMayHaveCommitted(error)) ||
                !currentEditor()
              )
                return refreshPendingUploadsAfterFailure(error);

              const latest = await attachmentRequest<{ data: StudioRecord }>(
                path,
                "GET",
                undefined,
                { cache: "no-store" },
              ).then(
                (response) => response?.data,
                () => undefined,
              );
              if (
                !currentEditor() ||
                !latest ||
                latest.id !== target.id ||
                typeof latest._version !== "number" ||
                latest._version <= target._version
              )
                return refreshPendingUploadsAfterFailure(error);

              const draftPatch = currentVersionedEdit.rebased
                ? patch
                : recordDraftPatch(
                    validateRecord,
                    object,
                    currentVersionedEdit.original,
                    data,
                    currentVersionedEdit.confirmedDraft,
                  );
              if (!recordMatchesDraftPatch(latest, draftPatch)) {
                setVersionedEdit((current) =>
                  current?.key === writeKey
                    ? { ...current, review: latest, rebased: true }
                    : current,
                );
                return refreshPendingUploadsAfterFailure(error);
              }
              result = { data: latest };
              recovered = true;
            }
            if (
              currentVersionedEdit &&
              target &&
              (!result.local ||
                (runtime.localWorkspace && result.mutationId)) &&
              currentEditor()
            )
              publishSavedRow(
                activeQueryClient,
                object.name,
                target,
                result.data,
                result.local ? "local" : "server",
              );
            if (currentVersionedEdit && currentEditor())
              setVersionedEdit((current) =>
                current?.key === writeKey
                  ? {
                      ...current,
                      review: undefined,
                      rebased: current.rebased || recovered,
                      confirmedDraft: data,
                    }
                  : current,
              );
            if (requiresBackend)
              void runtime.localWorkspace
                ?.syncNow(object.name, true)
                .catch(() => undefined);
            return result.local === true
              ? { ...result.data, _localPending: true }
              : result.data;
          }}
          onDiscardTemporaryAttachments={(attachments) =>
            deleteTemporaryR2Attachments(attachments, attachmentRequest)
          }
          onPersistTemporaryAttachments={async (record, attachments) => {
            const workspace = runtime.localWorkspace;
            if (record._localPending && workspace) {
              const pendingBundle = () =>
                workspace.store.getPendingBundle(object.name, record.id);
              if (await pendingBundle()) {
                await workspace.syncNow(object.name, true);
                const pending = await pendingBundle();
                if (pending)
                  throw new Error(
                    pending.error ??
                      t(
                        "Sincroniza el registro antes de asociar sus archivos.",
                      ),
                  );
              }
            }
            await attachTemporaryR2Attachments(
              record.id,
              attachments,
              attachmentRequest,
            );
          }}
          onUploadTemporaryAttachment={(
            field,
            file,
            recordId,
            creationKey,
            idempotencyKey,
          ) =>
            uploadTemporaryR2Attachment(
              object.name,
              field,
              file,
              recordId
                ? { recordId }
                : { createRequestKey: creationKey ?? writeKey },
              attachmentRequest,
              idempotencyKey,
            )
          }
          onSaved={(saved) => {
            if (!sameWorkspace()) return;
            if (currentEditor()) {
              toast.success(
                saved && saved._localPending
                  ? t("Guardado en este dispositivo · sincronización pendiente")
                  : editing === "new"
                    ? t("Registro creado")
                    : t("Cambios guardados"),
              );
              closeEditor();
            }
            refresh();
            if (
              runtime.tenantId === 0 &&
              (object.name === "agencias" ||
                object.name === "tenants" ||
                object.name === "organizations" ||
                object.name === "organizaciones")
            )
              notifyStudioTenantsChanged();
          }}
          onSavingChange={reportEditorSaving}
        />
        {editing !== "new" && (
          <DeleteRecord
            object={object}
            record={editing}
            onDeleted={() => {
              if (!sameWorkspace()) return;
              if (currentEditor()) {
                closeEditor();
                closeRecord();
              }
              refresh();
            }}
          />
        )}
      </Modal>
    ) : null;
  return (
    <div className="app-shell">
      <StudioRealtimeBridge />
      {!embedded ? (
        <aside className={"sidebar " + (mobile ? "is-open" : "")}>
          <a className="brand" href="?object=opportunity">
            <span className="brand-symbol">
              <Leaf size={25} />
            </span>
            <span>
              {t("savia")}
              <span className="brand-dot">.</span>
            </span>
            <span className="studio-label">{t("Studio")}</span>
          </a>
          <div className="workspace-switch">
            <span className="workspace-icon">S</span>
            <div>
              <strong>{t("Espacio de Savia")}</strong>
              <span>{t("Demostración local")}</span>
            </div>
            <span className="workspace-status" />
          </div>
          <p className="nav-caption">{t("Tu negocio")}</p>
          <nav aria-label={t("Módulos de Studio")}>
            {menuBlocks.map((block) => (
              <Fragment key={block.kind === "section" ? block.id : "ungrouped"}>
                {block.kind === "section" ? (
                  <p className="nav-section-caption">{block.label}</p>
                ) : null}
                {block.objects.map((o) => {
                  const Icon = icons[o.name] ?? Boxes;
                  const count = studioCollectionCount(
                    o.config.studio,
                    o.count,
                    o.name === resolvedObjectName ? hubspotTotal : undefined,
                  );
                  return (
                    <div className="nav-screen" key={o.name}>
                      <button
                        className={
                          "nav-item " +
                          (selected === o.name &&
                          (view === "records" ||
                            view === "create" ||
                            view === "edit")
                            ? "active"
                            : "")
                        }
                        onClick={() => navigate(o.name)}
                      >
                        <Icon size={18} />
                        <span>{o.label}</span>
                        {count !== undefined && (
                          <span className="nav-count">{count}</span>
                        )}
                      </button>
                      <button
                        className="nav-screen-delete"
                        aria-label={t("Eliminar pantalla %{value0}", {
                          value0: o.label,
                        })}
                        title={t("Eliminar pantalla %{value0}", {
                          value0: o.label,
                        })}
                        onClick={() => navigate(o.name, "remove-screen")}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  );
                })}
              </Fragment>
            ))}
          </nav>
          <button
            className="nav-item"
            onClick={() => navigate(selected, "admin")}
          >
            <SlidersHorizontal size={18} /> {t("Administrar")}
          </button>
          <button
            className={
              "nav-item " + (view === "service-credentials" ? "active" : "")
            }
            onClick={() => navigate(selected, "service-credentials")}
          >
            <KeyRound size={18} /> {t("Claves y servicios")}
          </button>
          <div className="sidebar-bottom">
            <div className="storage-note">
              <Database size={15} />
              <span>{t("Datos persistidos en D1")}</span>
              <span className="live-dot" />
            </div>
            <div className="profile">
              <span className="avatar">{t("SV")}</span>
              <div>
                <strong>{t("Equipo Savia")}</strong>
                <span>{t("Sesión de demostración")}</span>
              </div>
              <PanelLeftClose size={17} />
            </div>
          </div>
        </aside>
      ) : null}
      {!embedded && mobile ? (
        <button
          className="sidebar-backdrop"
          aria-label={t("Cerrar menú")}
          onClick={() => setMobile(false)}
        />
      ) : null}
      <main className="main">
        {!embedded ? (
          <header className="topbar">
            <div className="breadcrumb">
              <button
                className="mobile-menu"
                aria-label={t("Abrir menú")}
                onClick={() => setMobile(true)}
              >
                <Menu size={20} />
              </button>
              <span>{t("Espacio de Savia")}</span>
              <ChevronRight size={14} />
              <strong>
                {view === "records" || view === "create" || view === "edit"
                  ? object.label
                  : view === "plugin-screen"
                    ? namedPluginScreen
                      ? resolveLocalizedContent(
                          namedPluginScreen.label,
                          namedPluginScreen.labels,
                          extensionLocale,
                        )
                      : t("Pantallas")
                    : view === "collection-sources"
                      ? t("Fuentes y colecciones")
                      : view === "designer"
                        ? t("Diseñador")
                        : view === "integrations"
                          ? t("Integraciones")
                          : view === "service-credentials"
                            ? t("Claves y servicios")
                            : view === "operations" ||
                                view === "automations" ||
                                view === "day-tasks" ||
                                view === "dashboards"
                              ? t(
                                  view === "day-tasks" ||
                                    location.get("tab") === "tasks"
                                    ? "Tareas"
                                    : view === "dashboards" ||
                                        location.get("tab") === "reports"
                                      ? "Reportes"
                                      : location.get("tab") === "import"
                                        ? "Importar y exportar"
                                        : "Automatizaciones",
                                )
                              : view === "screens" || view === "remove-screen"
                                ? t("Pantallas")
                                : view === "screen-public-link"
                                  ? t("Enlace público")
                                  : view.startsWith("admin")
                                    ? t("Administración")
                                    : t("Historial")}
              </strong>
            </div>
            <span className="demo-label">
              <span className="live-dot" /> {t("Entorno de prueba")}
            </span>
          </header>
        ) : null}
        <div className="page-content">
          {domainContent ? (
            domainContent
          ) : view.startsWith("admin") || view === "new-object" ? (
            <Suspense fallback={<Loading />}>
              <ScreenAdministration
                key={`${view}:${selected}`}
                objects={objects}
                selected={selected}
                detail={view === "admin-screen"}
                tenantTools={true}
                onNavigate={navigate}
                onVisibilityChange={updateScreenVisibility}
                menuLayout={resolvedMenuLayout}
                onMenuLayoutChange={saveMenuLayout}
                onDeletePermanent={deleteScreenPermanently}
                onLoadDeletionPreview={loadScreenDeletionPreview}
                onSolutionsChanged={refresh}
                extensions={extensionInstallations}
                tab={
                  location.get("tab") === "extensions"
                    ? "extensions"
                    : location.get("tab") === "packages"
                      ? "packages"
                      : "screens"
                }
                onTabChange={selectTab}
              />
            </Suspense>
          ) : storeScreen ? (
            <Suspense fallback={<Loading />}>
              <PublicQuoteLauncher
                entry={{
                  pluginId: storeScreen.extensionId,
                  object: storeScreen.object,
                }}
                objects={objects}
              />
              {object &&
                view === "records" &&
                !location.has("record") &&
                collectionCapabilities(object).read &&
                !object.config.studio?.collection &&
                (object.exportFields?.length !== 0 ||
                  (supportsLocalRecordTools(object) &&
                    collectionCapabilities(object).create)) && (
                  <ScreenTransfer key={object.name} object={object} />
                )}
              <CustomPluginFrame
                pluginId={storeScreen.extensionId}
                installationVersion={screenInstallation?.installed?.version}
                title={object?.label ?? storeScreen.object}
                screen={{
                  object: storeScreen.object,
                  view: storeScreen.view,
                  hasSettings: screenInstallation?.hasSettings,
                }}
                siblingScreens={visibleObjects
                  .filter(
                    (item) =>
                      collectionCapabilities(item).read &&
                      storeScreenFor(
                        item.name,
                        "records",
                        extensionInstallations,
                      )?.extensionId === storeScreen.extensionId,
                  )
                  .map((item) => item.name)}
                offlineScreen={storeScreen.offline}
              />
            </Suspense>
          ) : ExtensionScreen ? (
            <>
              {contribution && (
                <PublicQuoteLauncher
                  entry={{
                    pluginId: contribution.extensionId,
                    object: contribution.object,
                  }}
                  objects={objects}
                />
              )}
              <ExtensionScreen savia={extensionApi!} />
            </>
          ) : view === "screens" ||
            view === "remove-screen" ||
            view === "screen-settings" ? (
            <div className="screens-page">
              <div className="page-heading">
                <div>
                  <p className="eyebrow">{t("Tu negocio")}</p>
                  <div className="page-heading-title-row">
                    <h1>
                      {removeScreen
                        ? t("Eliminar pantalla · %{value0}", {
                            value0: removeScreen.label,
                          })
                        : view === "screen-settings"
                          ? t("Presentación")
                          : t("Gestionar pantallas")}
                    </h1>
                    {view !== "screen-settings" ? (
                      <StudioHelpTooltip
                        label={t("Ayuda sobre gestionar pantallas")}
                      >
                        {t(
                          "Reordena el menú de Tu negocio, crea secciones, activa u oculta pantallas y configura cómo se abren sus formularios.",
                        )}
                      </StudioHelpTooltip>
                    ) : null}
                  </div>
                </div>
                {view === "screen-settings" ? (
                  <select
                    aria-label={t("Pantalla a configurar")}
                    className="select-input screen-presentation-picker"
                    disabled={!objects.length}
                    value={selected}
                    onChange={(event) =>
                      navigate(event.target.value, "screen-settings")
                    }
                  >
                    {designerObjects.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.label}
                        {item.config.studio?.screen?.hidden
                          ? t(" · Oculta")
                          : ""}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
              {view === "screens" ? (
                <Tabs
                  value={screensTab}
                  onValueChange={(val) => selectTab(val as "menu" | "screens")}
                  className="w-full space-y-4"
                >
                  <TabsList className="bg-muted/70 p-1 rounded-xl h-10">
                    <TabsTrigger
                      value="menu"
                      className="gap-2 px-3.5 py-1.5 text-xs font-medium rounded-lg data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs transition-all"
                    >
                      <GripVertical className="size-3.5" aria-hidden="true" />
                      {t("Orden del menú")}
                    </TabsTrigger>
                    <TabsTrigger
                      value="screens"
                      className="gap-2 px-3.5 py-1.5 text-xs font-medium rounded-lg data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs transition-all"
                    >
                      <Table2 className="size-3.5" aria-hidden="true" />
                      {t("Pantallas")}
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent
                    value="menu"
                    className="m-0 focus-visible:outline-none"
                  >
                    <Suspense fallback={<Loading />}>
                      <ScreenMenuReorder
                        className="screen-manager-menu-reorder"
                        objects={objects}
                        menuLayout={resolvedMenuLayout}
                        onMenuLayoutChange={saveMenuLayout}
                      />
                    </Suspense>
                  </TabsContent>

                  <TabsContent
                    value="screens"
                    className="m-0 focus-visible:outline-none"
                  >
                    <div className="savia-surface-card screen-manager-shell">
                      <Suspense fallback={<Loading />}>
                        <ScreenManager
                          variant="table"
                          objects={objects}
                          onCatalogRefreshed={replaceScreenCatalog}
                          onCancel={() => navigate(object.name, "screens")}
                          onSaved={async (updated) => {
                            activeQueryClient.setQueryData(
                              getListObjectsQueryKey(),
                              (previous: any) =>
                                previous
                                  ? {
                                      ...previous,
                                      data: previous.data.map(
                                        (o: StudioObject) =>
                                          o.name === updated.name
                                            ? { ...o, ...updated }
                                            : o,
                                      ),
                                    }
                                  : previous,
                            );
                            await refresh();
                            if (
                              updated.config.studio?.screen?.hidden &&
                              selected === updated.name
                            ) {
                              const next = objects.find(
                                (o) =>
                                  o.name !== updated.name &&
                                  !o.config.studio?.screen?.hidden,
                              );
                              navigate(
                                next?.name ?? updated.name,
                                next ? "records" : "designer",
                              );
                            }
                          }}
                        />
                      </Suspense>
                    </div>
                  </TabsContent>
                </Tabs>
              ) : (
                <div className="savia-surface-card screen-manager-shell">
                  <Suspense fallback={<Loading />}>
                    <ScreenManager
                      variant={view === "screen-settings" ? "detail" : "table"}
                      objects={
                        removeScreen
                          ? [
                              objects.find(
                                (item) => item.name === removeScreen.name,
                              ) ?? removeScreen,
                            ]
                          : view === "screen-settings"
                            ? [object]
                            : objects
                      }
                      initialRemoval={removeScreen?.name}
                      onCatalogRefreshed={replaceScreenCatalog}
                      onCancel={() =>
                        navigate(
                          object.name,
                          view === "screen-settings"
                            ? "admin-screen"
                            : "screens",
                          view === "screen-settings"
                            ? undefined
                            : { tab: "screens" },
                        )
                      }
                      onSaved={async (updated) => {
                        activeQueryClient.setQueryData(
                          getListObjectsQueryKey(),
                          (previous: any) =>
                            previous
                              ? {
                                  ...previous,
                                  data: previous.data.map((o: StudioObject) =>
                                    o.name === updated.name
                                      ? { ...o, ...updated }
                                      : o,
                                  ),
                                }
                              : previous,
                        );
                        await refresh();
                        if (
                          updated.config.studio?.screen?.hidden &&
                          selected === updated.name
                        ) {
                          const next = objects.find(
                            (o) =>
                              o.name !== updated.name &&
                              !o.config.studio?.screen?.hidden,
                          );
                          navigate(
                            next?.name ?? updated.name,
                            view === "screen-settings"
                              ? "admin"
                              : next
                                ? "records"
                                : "designer",
                          );
                        } else if (view === "remove-screen") {
                          navigate(object.name, "screens", { tab: "screens" });
                        }
                      }}
                    />
                  </Suspense>
                </div>
              )}
            </div>
          ) : view === "screen-public-link" ? (
            <div className="screens-page mx-auto w-full">
              <div className="page-heading">
                <div>
                  <p className="eyebrow flex items-center gap-1.5">
                    <button
                      type="button"
                      className="hover:underline cursor-pointer"
                      onClick={() => navigate(selected, "admin-screen")}
                    >
                      {object?.label ?? selected}
                    </button>
                    <span>·</span>
                    <span>{t("Configuración")}</span>
                  </p>
                  <div className="page-heading-title-row">
                    <h1>{t("Enlace público")}</h1>
                    <StudioHelpTooltip
                      label={t("Ayuda sobre enlaces públicos")}
                    >
                      {t(
                        "Genera enlaces seguros para que personas externas envíen registros o soliciten cotizaciones sin iniciar sesión.",
                      )}
                    </StudioHelpTooltip>
                  </div>
                </div>
                {publishableScreens.length > 1 && (
                  <select
                    aria-label={t("Pantalla a configurar")}
                    className="select-input screen-presentation-picker"
                    value={selected}
                    onChange={(event) =>
                      navigate(event.target.value, "screen-public-link")
                    }
                  >
                    {publishableScreens.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {runtime.tenantId !== undefined && runtime.publicFormTransport ? (
                <Suspense fallback={<Loading />}>
                  <PublicLinkManager
                    key={`${runtime.tenantId}:${selected}`}
                    tenantId={runtime.tenantId}
                    objectName={selected}
                    kind={
                      ["cotizador", "cotizador_por_pasos"].includes(selected)
                        ? "quote"
                        : "record"
                    }
                    request={runtime.publicFormTransport}
                    screenTitle={object?.label}
                    onBack={() => navigate(selected, "admin-screen")}
                  />
                </Suspense>
              ) : (
                <div className="savia-surface-card p-6 text-sm text-muted-foreground">
                  {t(
                    "No se pueden publicar enlaces todavía: falta configurar la verificación de seguridad. Contacta al administrador.",
                  )}
                </div>
              )}
            </div>
          ) : view === "records" && object.config.studio?.requestPage ? (
            <Suspense fallback={<Loading />}>
              <RequestPage
                key={object.name}
                object={object}
                onOpenRecord={openRecord}
              />
            </Suspense>
          ) : view === "records" ||
            view === "new-object" ||
            view === "edit" ||
            view === "create" ? (
            <>
              <RecordListSurface
                key={object.name}
                hidden={view === "edit" || view === "create"}
              >
                <div className="page-heading">
                  <div>
                    <p className="eyebrow">{t("Relaciones que crecen")}</p>
                    <h1>
                      {object.label}
                      {objectCount !== undefined && (
                        <span className="title-count">{objectCount}</span>
                      )}
                    </h1>
                    {object.description &&
                      !/^(Colección existente:|Recurso JSON:API:)/.test(
                        object.description,
                      ) && <p>{object.description}</p>}
                  </div>
                  <div className="heading-actions">
                    <CollectionFollow
                      collection={object.name}
                      tenantId={runtime.tenantId}
                    />
                    {capabilities.create && (
                      <Button
                        onPointerEnter={() =>
                          prepareRecordForm(object, "create")
                        }
                        onFocus={() => prepareRecordForm(object, "create")}
                        onClick={() => editRecord("new")}
                      >
                        <Plus size={17} />
                        {t("Nuevo")}
                      </Button>
                    )}
                  </div>
                </div>
                <Suspense fallback={<Loading />}>
                  {capabilities.list ? (
                    <Records
                      key={object.name}
                      object={object}
                      onOpen={openRecord}
                      preview={
                        editorAvailable &&
                        editorSaving &&
                        preview?.key === writeKey
                          ? preview.row
                          : undefined
                      }
                      onCollectionTotal={
                        canReadHubspotTotal && view === "records"
                          ? reportListTotal
                          : undefined
                      }
                      initialConfigTab={
                        location.get("configure") === "form"
                          ? "form"
                          : undefined
                      }
                    />
                  ) : (
                    <p role="alert">
                      {t("Esta colección no permite listar registros.")}
                    </p>
                  )}
                </Suspense>
              </RecordListSurface>
              {(view === "edit" || view === "create") &&
                (recordEditor ?? <Loading />)}
            </>
          ) : view === "designer" ? (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">{t("Tu Studio, a tu manera")}</p>
                  <h1>{t("Diseña una vez. Úsalo siempre.")}</h1>
                </div>
                <select
                  aria-label={t("Objeto a diseñar")}
                  className="select-input"
                  disabled={!designerObjects.length}
                  value={
                    designerObjects.find((o) => o.name === selected)?.name ??
                    designerObjects[0]?.name ??
                    ""
                  }
                  onChange={(e) => navigate(e.target.value, "designer")}
                >
                  {designerObjects.map((o) => (
                    <option key={o.name} value={o.name}>
                      {o.label}
                      {o.config.studio?.screen?.hidden ? t(" · Oculta") : ""}
                    </option>
                  ))}
                </select>
              </div>
              <Suspense fallback={<Loading />}>
                {designerObjects.length ? (
                  <Designer
                    object={
                      designerObjects.find((o) => o.name === selected) ??
                      designerObjects[0]
                    }
                    onSaved={refresh}
                  />
                ) : (
                  <div className="empty-screens">
                    <h2>{t("No hay pantallas activas")}</h2>
                    <p>
                      {t(
                        "Crea un objeto o recupera una pantalla para diseñar su formulario.",
                      )}
                    </p>
                    <Button onClick={() => navigate(selected, "screens")}>
                      {t("Gestionar pantallas")}
                    </Button>
                  </div>
                )}
              </Suspense>
            </>
          ) : view === "screen-lookups" &&
            objects.some((o) => o.name === selected) ? (
            <Suspense fallback={<Loading />}>
              <PluginLookupSettings
                object={objects.find((o) => o.name === selected)!}
                objects={objects}
                fields={pluginLookupFields(selected, extensionInstallations)}
                onSaved={refresh}
                onBack={() => navigate(selected, "admin-screen")}
              />
            </Suspense>
          ) : view === "relations" || view === "screen-relations" ? (
            <Suspense fallback={<Loading />}>
              <CollectionRelations
                focusObject={view === "screen-relations" ? selected : undefined}
                objects={objects}
                onOpenCollection={(name: string) => navigate(name)}
              />
            </Suspense>
          ) : view === "collection-sources" &&
            isTenantApiBasePath(getStudioRuntime().apiBasePath) ? (
            <Suspense fallback={<Loading />}>
              <CollectionSourcesPanel
                initialSection={location.get("tab") ?? undefined}
                onBound={async (bound) => {
                  await activeQueryClient.invalidateQueries({
                    queryKey: getListObjectsQueryKey(),
                  });
                  navigate(bound.name);
                }}
              />
            </Suspense>
          ) : view === "service-credentials" ? (
            <Suspense fallback={<Loading />}>
              <ServiceCredentials
                selected={selected}
                tenantTools={true}
                onNavigate={navigate}
              />
            </Suspense>
          ) : (
            <Suspense fallback={<Loading />}>
              <Audit
                objectName={view === "screen-audit" ? selected : undefined}
              />
            </Suspense>
          )}
        </div>
        {!embedded ? (
          <footer className="app-footer">
            <span>{t("Savia Studio")}</span>
            <span>{t("Entorno local · Guardado en el servidor")}</span>
          </footer>
        ) : null}
      </main>
      {newObject && (
        <NewObject
          initialMode={view === "import-spreadsheet" ? "spreadsheet" : "blank"}
          onClose={() => {
            setNewObject(false);
            if (view === "new-object" || view === "import-spreadsheet")
              navigate(object.name);
          }}
          onCreated={async (name, createdObject) => {
            if (createdObject) {
              activeQueryClient.setQueryData(
                getListObjectsQueryKey(),
                (
                  previous:
                    | {
                        data: StudioObject[];
                        menuLayout?: ScreenMenuLayout | null;
                      }
                    | undefined,
                ) => {
                  const prevList = previous?.data ?? [];
                  return previous
                    ? {
                        ...previous,
                        data: prevList.some(
                          (item) => item.name === createdObject.name,
                        )
                          ? prevList.map((item) =>
                              item.name === createdObject.name
                                ? createdObject
                                : item,
                            )
                          : [...prevList, createdObject],
                      }
                    : { data: [createdObject], menuLayout: null };
                },
              );
            }
            setNewObject(false);
            navigate(name, "designer");
            void activeQueryClient.refetchQueries({
              queryKey: getListObjectsQueryKey(),
            });
          }}
        />
      )}
      {canOpenRecord &&
        view === "records" &&
        !editing &&
        detailQuery.isPending &&
        openingRecord}
      {recordId &&
        capabilities.read &&
        !editing &&
        !detailUnavailable &&
        detailQuery.data && (
          <Suspense fallback={openingRecord}>
            <DetailPanel
              key={`${object.name}:${recordId}`}
              object={object}
              record={detailQuery.data.data}
              refreshError={detailQuery.error}
              onRetryRead={() => void detailQuery.refetch()}
              onPrepareEdit={() => prepareRecordForm(object, "edit")}
              onEdit={
                object.config.studio?.requestPage?.crud ? undefined : editRecord
              }
              onDuplicate={
                object.config.studio?.requestPage?.crud
                  ? undefined
                  : duplicateRecord
              }
              onNavigate={(name, id) =>
                navigate(name, "records", { record: id })
              }
              onQuotation={(record) =>
                navigate("cotizaciones", "records", { record: record.id })
              }
              onClose={closeRecord}
              onRefresh={refresh}
            />
          </Suspense>
        )}
      {recordId &&
        !editing &&
        detailQuery.error &&
        (detailUnavailable || !detailQuery.data) && (
          <Modal
            title={t("Registro no disponible")}
            description={detailQuery.error.message}
            onClose={closeRecord}
          >
            <Button onClick={closeRecord}>{t("Volver a la lista")}</Button>
          </Modal>
        )}
      {view !== "create" &&
        view !== "edit" &&
        view !== "screens" &&
        view !== "remove-screen" &&
        recordEditor}
      {!embedded ? <Toaster position="bottom-right" richColors /> : null}
    </div>
  );
}
function DeleteRecord({
  object,
  record,
  onDeleted,
}: {
  object: StudioObject;
  record: StudioRecord;
  onDeleted: () => void;
}) {
  const t = useMessages(studioWorkspaceMessages);

  const hubspotArchive = isHubspotArchive(
    object.config.studio?.collection?.sourceId,
    object.config.studio?.collection?.kind,
  );
  const permanent = !usesNativeRecordStorage(object);
  const [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false);
  if (!collectionCapabilities(object).delete) return null;
  return (
    <div className="delete-section">
      {confirm ? (
        <>
          <span>
            {hubspotArchive
              ? t("¿Archivar este registro en HubSpot?")
              : permanent
                ? t(
                    "¿Eliminar permanentemente este registro? Esta acción no se puede deshacer.",
                  )
                : t("¿Mover este registro a la papelera?")}
          </span>
          <Button variant="ghost" onClick={() => setConfirm(false)}>
            {t("Cancelar")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const result = await api<{ local?: boolean } | undefined>(
                  recordDeletionPath(object.name, record.id, record._version),
                  "DELETE",
                );
                toast.success(
                  result?.local === true
                    ? t(
                        "Movido a la papelera en este dispositivo · sincronización pendiente",
                      )
                    : hubspotArchive
                      ? t("Registro archivado en HubSpot")
                      : permanent
                        ? t("Registro eliminado")
                        : t("Registro movido a la papelera"),
                );
                onDeleted();
              } catch (e) {
                toast.error((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {hubspotArchive
              ? t("Archivar en HubSpot")
              : permanent
                ? t("Eliminar permanentemente")
                : t("Mover a papelera")}
          </Button>
        </>
      ) : (
        <Button
          variant="ghost"
          className="delete-button"
          onClick={() => setConfirm(true)}
        >
          <Trash2 size={15} />
          {hubspotArchive
            ? t("Archivar en HubSpot")
            : permanent
              ? t("Eliminar permanentemente")
              : t("Mover a papelera")}
        </Button>
      )}
    </div>
  );
}
function NewObject({
  onClose,
  onCreated,
  initialMode = "blank",
}: {
  onClose: () => void;
  onCreated: (
    name: string,
    createdObject?: StudioObject,
  ) => void | Promise<void>;
  initialMode?: "spreadsheet" | "blank";
}) {
  const t = useMessages(studioWorkspaceMessages);

  const [mode, setMode] = useState<"spreadsheet" | "blank">(initialMode);
  const [name, setName] = useState(""),
    [label, setLabel] = useState(""),
    [description, setDescription] = useState(""),
    [showInSidebar, setShowInSidebar] = useState(true),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);

  if (mode === "spreadsheet") {
    return (
      <Suspense fallback={<Loading />}>
        <CollectionImportWizard
          onClose={onClose}
          onCreated={onCreated}
          onSwitchToBlank={() => setMode("blank")}
        />
      </Suspense>
    );
  }

  return (
    <Modal
      title={t("Crea un objeto a tu medida")}
      description={t("Define una entidad y dale forma en el diseñador.")}
      onClose={onClose}
      dialogClassName="savia-crm-new-object-dialog"
    >
      <div className="flex items-center justify-between p-2.5 mb-4 bg-emerald-50/70 border border-emerald-200/80 rounded-lg">
        <div className="flex items-center gap-2 text-xs text-emerald-900 font-medium">
          <FileSpreadsheet size={16} className="text-emerald-700 shrink-0" />
          <span>{t("¿Tienes un archivo Excel o CSV?")}</span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="text-xs h-7 gap-1 bg-white hover:bg-emerald-50 text-emerald-800 border-emerald-300 shadow-none font-semibold cursor-pointer"
          onClick={() => setMode("spreadsheet")}
        >
          {t("Crear desde archivo")}
        </Button>
      </div>
      <form
        className="standard-form new-object-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            const baseConfig = makeConfig({
              name: { type: "Textbox", label: t("Nombre"), required: true },
            });
            const finalConfig = showInSidebar
              ? baseConfig
              : {
                  ...baseConfig,
                  studio: {
                    screen: {
                      hidden: true,
                    },
                  },
                };
            const res = await api<{ data: StudioObject }>("/objects", "POST", {
              name,
              label,
              description,
              config: finalConfig,
            });
            const createdObject: StudioObject = res?.data ?? {
              name,
              label,
              description,
              config: finalConfig,
            };
            toast.success(t("Objeto creado"));
            await onCreated(name, createdObject);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="new-object-field">
          <Label htmlFor="object-label">{t("Nombre visible")}</Label>
          <Input
            id="object-label"
            placeholder={t("Nombre del objeto")}
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
              setName(
                e.target.value
                  .normalize("NFD")
                  .replace(/[\u0300-\u036f]/g, "")
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "_"),
              );
            }}
            required
          />
        </div>
        <div className="new-object-field">
          <Label htmlFor="object-name">{t("Identificador")}</Label>
          <Input
            id="object-name"
            placeholder={t("nombre_del_objeto")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            pattern="[a-z][a-z0-9_]{0,47}"
            required
          />
        </div>
        <div className="new-object-field">
          <Label htmlFor="object-description">{t("Descripción")}</Label>
          <Input
            id="object-description"
            placeholder={t("Describe qué gestionarás")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="new-object-field new-object-sidebar-toggle">
          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="space-y-0.5">
              <Label
                htmlFor="object-sidebar-toggle"
                className="text-sm font-medium cursor-pointer"
              >
                {t("Mostrar en la barra lateral")}
              </Label>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Desactívalo si esta pantalla solo se llamará desde otras páginas o flujos.",
                )}
              </p>
            </div>
            <Switch
              id="object-sidebar-toggle"
              checked={showInSidebar}
              onCheckedChange={setShowInSidebar}
              disabled={busy}
              aria-label={t("Mostrar en la barra lateral")}
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="error-message">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy} className="form-submit">
          <Plus size={16} />
          {busy ? t("Creando…") : t("Crear y diseñar")}
        </Button>
      </form>
    </Modal>
  );
}
export type StudioRootProps = {
  embedded?: boolean;
  search?: string;
  queryClient?: QueryClient;
};
export default function Root({
  embedded = false,
  search,
  queryClient: sharedQueryClient,
}: StudioRootProps = {}) {
  const t = useMessages(studioWorkspaceMessages);
  // Read the outer admin store directly: useAppLocale() falls back to the
  // default ra-core I18nContext ("en") when there is no outer provider
  // (unit tests, standalone Root), which would force English incorrectly.
  const [outerLocaleRaw] = useStore<string>("locale", defaultAppLocale);
  const outerLocale = isAppLocale(outerLocaleRaw)
    ? outerLocaleRaw
    : defaultAppLocale;

  // El cliente conservado vive fuera de StudioRoot (por sesión+tenant).
  // Solo se crea uno efímero cuando no se inyecta el compartido
  // (tests, uso standalone). El compartido se reutiliza al volver al
  // mismo dominio y nunca se vacía al desmontar.
  const [ephemeralClient] = useState(() => createStudioQueryClient());
  const queryClient = sharedQueryClient ?? ephemeralClient;
  const isSharedClient = sharedQueryClient != null;
  const [store] = useState(() => memoryStore({ locale: outerLocale }));
  useEffect(() => {
    store.setItem("locale", outerLocale);
  }, [store, outerLocale]);
  const [authorizationError, setAuthorizationError] = useState<
    string | undefined
  >(() => getStudioRuntime().localWorkspace?.authorizationErrorOnOpen);
  useEffect(() => {
    const workspace = getStudioRuntime().localWorkspace;
    if (!workspace) return;
    let previous = new Set<string>();
    let active = true;
    const unsubscribe = workspace.store.subscribeQueryChanges((change) => {
      if (!active) return;
      setAuthorizationError(change.authorizationError);
      const before = previous;
      previous = change.current;
      if (change.authorizationError) {
        void queryClient.cancelQueries();
        queryClient.clear();
        // Perder autorización vacía las consultas conservadas y obliga a
        // preparar el tenant de nuevo en la próxima entrada.
        const tenantId = getStudioRuntime().tenantId;
        const owner = getStudioQueryOwner();
        if (tenantId !== undefined && owner)
          markStudioBootstrapFailed(`tenant:${tenantId}`, owner);
        return;
      }
      void reconcileLocalQueries(
        queryClient,
        before,
        change.current,
        change.changed,
      ).catch(() => undefined);
      if (change.metadataChanged) {
        void queryClient.invalidateQueries({ queryKey: ["/api/objects"] });
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [queryClient]);

  // Conservar el cliente no debe dejar sincronizadores activos: la
  // suscripción a LocalWorkspace siempre se cierra al salir, y el
  // workspace lo cierra StudioWorkspace. Solo el cliente efímero se
  // vacía al desmontar; el compartido se reutiliza al regresar.
  useEffect(() => {
    if (isSharedClient) return;
    return () => {
      void queryClient.cancelQueries();
      queryClient.clear();
    };
  }, [isSharedClient, queryClient]);
  if (authorizationError)
    return (
      <div role="alert">
        {t(
          "Tu acceso a este espacio cambió. Conecta y verifica tu sesión para continuar.",
        )}
      </div>
    );
  return (
    <div className={embedded ? "savia-crm savia-embedded" : "savia-crm"}>
      <StoreContextProvider value={store}>
        <LocalizedStudio
          store={store}
          queryClient={queryClient}
          embedded={embedded}
          search={search}
        />
      </StoreContextProvider>
    </div>
  );
}

// Observe the same store as CoreAdminContext so it never has to replace
// the mounted workspace to catch up with an asynchronous locale change.
function LocalizedStudio({
  store,
  queryClient,
  embedded,
  search,
}: StudioRootProps & {
  store: ReturnType<typeof memoryStore>;
  queryClient: QueryClient;
}) {
  const i18nProvider = useAppI18nProvider();
  return (
    <CoreAdminContext
      dataProvider={dataProvider}
      queryClient={queryClient}
      store={store}
      i18nProvider={i18nProvider}
    >
      <ExtensionLocaleBridge>
        <App embedded={embedded} search={search} />
      </ExtensionLocaleBridge>
    </CoreAdminContext>
  );
}
