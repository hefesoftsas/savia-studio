import {
  sidebarPresetAnchorScreens,
  sidebarPresetSections,
} from "@savia/release-catalog/sidebar-presets";
import { workspaceSidebarSlot } from "@/features/personal-plugins/route-registry";
import { useWorkspaceHome } from "@/features/personal-plugins/use-workspace-home";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import { useAppLocale, useMessages } from "@/i18n/core";
import { shellUiMessages } from "@/i18n/locales/shell-ui";
import { screens } from "@/features/personal-plugins/screens";
import { useWorkspaceViewport } from "@/hooks/use-workspace-viewport";
import { adminShellMessages } from "@/i18n/locales/admin-shell";
import { useTenantBranding } from "@/features/tenant-branding/tenant-branding-provider";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  Fragment,
  type ComponentProps,
  createContext,
  useContext,
  type ReactNode,
} from "react";
import type {
  DragCancelEvent,
  DragEndEvent,
  DragOverEvent,
  DragStartEvent,
} from "@dnd-kit/core";
import type { DragBindings, FrameProps } from "./sidebar-drag";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  EyeOff,
  GripVertical,
  ListTree,
  LoaderCircle,
  Menu,
  Plus,
  RotateCcw,
  Search,
  FileText,
  Trash2,
  User,
  X,
} from "lucide-react";
import { LinkBase, useNotify, useTranslate } from "ra-core";
import { useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { TruncatedWithTooltip } from "@/components/ui/truncated-with-tooltip";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  canLoadStudioSidebarNavigation,
  isStudioChildActive,
  isStudioPluginScreenActive,
  parseStudioSearch,
} from "@/features/studio/studio-navigation";
import { isStudioLocation } from "@/features/studio/studio-route";
import { useStudioSidebarNavigation } from "@/features/studio/use-studio-sidebar-navigation";
import { LucideLookupIcon } from "@/features/studio-engine/lucide-lookup-icon";
import { UserMenu } from "@/components/admin/user-menu";
import { SidebarFlowsSkeleton } from "@/components/admin/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { ReadRefreshStatus } from "@/components/admin/read-refresh-status";
import { isReadAccessDenied } from "@/queries/read-state";
import { useOnlineStatus } from "@/offline/use-online-status";
import { useAppServices } from "@/features/assistant/assistant-context";
import { WebMcpBridge } from "@/features/webmcp/bridge";
import { SaviaRequestWorkspaceContext } from "@/features/savia-request/savia-request-context";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import {
  platformConsoleHome,
  usePlatformConsole,
} from "@/features/tenants/platform-console";
import {
  pluginScreenKey,
  studioPluginHref,
} from "@savia/studio-shared/plugin-screens";
import { resolveLocalizedContent } from "@savia/studio-shared/plugin-localization";

const SaviaRequestSidebar = lazy(async () => {
  const module = await import("@/features/savia-request/savia-request-sidebar");
  return { default: module.SaviaRequestSidebar };
});
import {
  addCustomSidebarSection,
  blockKey,
  blockItems,
  isNavigationItemHidden,
  moveNavigationItem,
  moveSidebarSection,
  navigationBlockForItem,
  parseSidebarBlockSortableId,
  removeCustomSidebarSection,
  renameCustomSidebarSection,
  resolveSectionDropTarget,
  resolveSidebarDropTarget,
  sidebarBlockSortableId,
  toggleNavigationItemVisibility,
  upgradeSidebarNavigationPreset,
} from "./sidebar-navigation-layout";
import {
  defaultSidebarNavigationLayout,
  reconcileSidebarNavigation,
  sidebarNavigationSections,
  useVisibleSidebarNavigation,
  navigationDefinitions,
  type SidebarNavigationItem,
  type SidebarNavigationItemId,
  type SidebarNavigationLayout,
} from "./sidebar-navigation";
import {
  applySidebarPreset,
  isSidebarPresetBlock,
  mergeSidebarPresetSections,
  resolvePluginAutoSubmenus,
  resolveSidebarPreset,
} from "./sidebar-release-preset";

const navigationSaveErrorKey = "savia.sidebar.saveOrderError";
const navigationDismissSaveErrorKey = "savia.sidebar.dismissSaveError";
const SAVE_ERROR_AUTO_DISMISS_MS = 6000;
const sidebarSectionLabelClassName =
  "px-2 text-[0.68rem] font-semibold tracking-[0.08em] text-muted-foreground/80 uppercase";

function retainUnavailableNavigationItems(
  savedLayout: SidebarNavigationLayout,
  reorderedLayout: SidebarNavigationLayout,
): SidebarNavigationLayout {
  const displayedItems = new Set(reorderedLayout.blocks.flatMap(blockItems));
  const savedItemsByBlock = new Map(
    savedLayout.blocks.map((block) => [blockKey(block), blockItems(block)]),
  );
  return {
    ...reorderedLayout,
    blocks: reorderedLayout.blocks.map((block) => {
      const savedItems = savedItemsByBlock.get(blockKey(block));
      if (!savedItems) return block;
      const items = [...blockItems(block)];
      // Reordering is based on visible indices. Reinsert the unavailable entries
      // at their saved positions in each group before persisting the layout.
      for (const [index, item] of savedItems.entries()) {
        if (!displayedItems.has(item)) items.splice(index, 0, item);
      }
      return { ...block, items };
    }),
  };
}

type DragTools = typeof import("./sidebar-drag");
const DragContext = createContext<DragTools | null>(null);
let dragRequest: Promise<DragTools> | undefined;
function loadDragTools() {
  return (dragRequest ??= import("./sidebar-drag").catch((error: unknown) => {
    dragRequest = undefined;
    throw error;
  }));
}

function OrganizationFrame({
  tools,
  children,
  ...props
}: FrameProps & { tools?: DragTools | null }) {
  if (!tools) return children;
  return (
    <DragContext.Provider value={tools}>
      <tools.Frame {...props}>{children}</tools.Frame>
    </DragContext.Provider>
  );
}

function SidebarItemIcon({
  icon,
  className,
}: {
  icon: SidebarNavigationItem["icon"];
  className?: string;
}) {
  if (typeof icon === "string")
    return (
      <LucideLookupIcon
        name={icon}
        className={className}
        fallback={<FileText aria-hidden="true" className={className} />}
      />
    );
  const Icon = icon;
  return <Icon aria-hidden="true" className={className} />;
}

function SidebarDropIndicator() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none mx-2 h-0.5 rounded-full bg-primary shadow-[0_0_0_1px_color-mix(in_oklab,var(--primary)_35%,transparent)]"
    />
  );
}

function SidebarSectionLabel({
  title,
  collapsed,
  toggleDisabled,
  editable,
  reorderable,
  saving,
  dragHandleProps,
  onRename,
  onRemove,
}: {
  title: string;
  collapsed: boolean;
  toggleDisabled?: boolean;
  editable?: boolean;
  reorderable?: boolean;
  saving?: boolean;
  dragHandleProps?: ComponentProps<"button">;
  onRename?: (label: string) => void;
  onRemove?: () => void;
}) {
  const translate = useTranslate();
  const [draft, setDraft] = useState(title);
  useEffect(() => {
    setDraft(title);
  }, [title]);

  const commit = () => {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === title) {
      setDraft(title);
      return;
    }
    onRename?.(trimmed);
  };

  const dragHandle =
    reorderable && dragHandleProps ? (
      <button
        aria-label={translate("savia.sidebar.reorderSection", {
          section: title,
        })}
        className="rounded p-1 text-muted-foreground hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        disabled={saving}
        type="button"
        {...dragHandleProps}
      >
        <GripVertical className="size-3.5" />
      </button>
    ) : null;

  const toggleLabel = translate(
    collapsed ? "savia.sidebar.expandSection" : "savia.sidebar.collapseSection",
    { section: title },
  );
  const sectionChevron = (
    <ChevronRight
      aria-hidden="true"
      className={`size-3.5 shrink-0 transition-transform duration-200 ${
        collapsed ? "" : "rotate-90"
      }`}
    />
  );
  const sectionToggle = (
    <CollapsibleTrigger asChild>
      <Button
        aria-label={toggleLabel}
        className="size-7 shrink-0 text-muted-foreground group-data-[collapsible=icon]:hidden"
        disabled={toggleDisabled}
        title={toggleLabel}
        type="button"
        variant="ghost"
      >
        {sectionChevron}
      </Button>
    </CollapsibleTrigger>
  );
  const sectionHeadingToggle = (
    <CollapsibleTrigger asChild>
      <button
        aria-label={toggleLabel}
        className="flex min-h-8 min-w-0 flex-1 items-center gap-1 rounded-md px-2 text-left max-md:min-h-11 max-md:text-xs text-[0.68rem] font-semibold tracking-[0.08em] text-muted-foreground/80 uppercase outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 group-data-[collapsible=icon]:hidden"
        disabled={toggleDisabled}
        title={toggleLabel}
        type="button"
      >
        {sectionChevron}
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </button>
    </CollapsibleTrigger>
  );

  if (!editable) {
    if (!reorderable) {
      return (
        <div className="flex items-center gap-1 pr-1">
          {sectionHeadingToggle}
        </div>
      );
    }
    return (
      <div className="flex items-center gap-1 pr-1">
        {sectionHeadingToggle}
        {dragHandle}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1 pr-1">
      {sectionToggle}
      {dragHandle}
      <SidebarGroupLabel
        className={`${sidebarSectionLabelClassName} h-auto min-h-8 flex-1 py-1`}
      >
        <input
          aria-label={translate("savia.sidebar.sectionName", {
            section: title,
          })}
          className="w-full min-w-0 border-0 bg-transparent p-0 text-inherit font-inherit tracking-[0.08em] uppercase text-muted-foreground/80 outline-none focus-visible:outline-none"
          disabled={saving}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      </SidebarGroupLabel>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 text-muted-foreground"
        disabled={saving}
        aria-label={translate("savia.sidebar.removeSection", {
          section: title,
        })}
        onClick={onRemove}
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}

function matchesNavigationSearch(search: string, label: string) {
  const normalizedSearch = normalizeNavigationText(search);
  return (
    normalizedSearch.length === 0 ||
    normalizeNavigationText(label).includes(normalizedSearch)
  );
}

function normalizeNavigationText(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
}

/**
 * Navigation sidebar with a user-scoped, server-persisted ordering for links.
 * Account and appearance controls intentionally remain outside the reorderable area.
 */
export function AppSidebar() {
  const online = useOnlineStatus();
  const notify = useNotify();
  const t = useMessages(adminShellMessages);
  const translate = useTranslate();
  const locale = useAppLocale();
  const currentTenant = useCurrentTenant();
  const platformConsole = usePlatformConsole();
  const home = useWorkspaceHome();
  const { branding } = useTenantBranding();
  const services = useAppServices();
  const preferences = services.userPreferences;
  const { openMobile, setOpenMobile, state } = useSidebar();
  const viewport = useWorkspaceViewport();
  const saviaRequestActive =
    useContext(SaviaRequestWorkspaceContext)?.active ?? false;
  const {
    isLoading,
    layout: defaultLayout,
    itemsById: staticItems,
  } = useVisibleSidebarNavigation();
  const location = useLocation();
  const hasStudioPermission = Boolean(staticItems["studio"]);
  const loadStudioNavigation = canLoadStudioSidebarNavigation({
    hasStudioPermission,
    platformConsole,
    pathname: location.pathname,
    search: location.search,
  });
  const {
    children: studioChildren,
    tenantId,
    pluginNavigation,
    loadFailure: studioLoadFailure,
  } = useStudioSidebarNavigation(loadStudioNavigation);
  const pageAdmin = hasStudioPermission
    ? studioChildren.find((child) => child.id === "studio:admin")
    : undefined;
  const itemsById = useMemo(() => {
    const items = { ...staticItems };
    delete items["studio"];
    const studioRoute = isStudioLocation(location.pathname)
      ? parseStudioSearch(location.search)
      : undefined;
    if (hasStudioPermission && tenantId !== undefined)
      for (const page of studioChildren.filter(
        (child) => child.group === "objects",
      )) {
        const id: SidebarNavigationItemId = `page:${encodeURIComponent(tenantId)}:${page.id.slice("object:".length)}`;
        items[id] = {
          id,
          label: page.label,
          route: page.route,
          section: page.section ?? "operation",
          icon: page.icon ?? FileText,
          count: page.count,
          active: !!studioRoute && isStudioChildActive(page, studioRoute),
        };
      }
    if (tenantId !== undefined) {
      for (const routeScreen of pluginNavigation?.routeScreens ?? []) {
        if (routeScreen.hidden) continue;
        const key = pluginScreenKey(routeScreen.pluginId, routeScreen.id);
        const id =
          `page:${encodeURIComponent(tenantId)}:${key}` as SidebarNavigationItemId;
        items[id] = {
          id,
          label: resolveLocalizedContent(
            routeScreen.label,
            routeScreen.labels,
            locale,
          ),
          route: studioPluginHref(tenantId, routeScreen),
          section: "operation",
          icon: routeScreen.icon ?? FileText,
          active: isStudioPluginScreenActive(
            routeScreen,
            tenantId,
            location.pathname,
            location.search,
          ),
        };
      }
    }
    if (pageAdmin) {
      items["page-administrator"] = {
        id: "page-administrator",
        label: translate("savia.sidebar.items.page-administrator"),
        labelKey: "savia.sidebar.items.page-administrator",
        route: pageAdmin.route,
        section: "productivity",
        icon: ListTree,
        active: !!studioRoute && isStudioChildActive(pageAdmin, studioRoute),
      };
    }
    if (pageAdmin && tenantId !== undefined) {
      const base = new URLSearchParams(pageAdmin.route.split("?")[1]);
      const current = new URLSearchParams(location.search);
      for (const id of [
        "domain-sources",
        "domain-operations",
        "domain-history",
      ] as const) {
        const definition = navigationDefinitions[id];
        const target = new URLSearchParams(definition.route.split("?")[1]);
        const params = new URLSearchParams(base);
        for (const [key, value] of target) params.set(key, value);
        const active =
          isStudioLocation(location.pathname) &&
          current.get("view") === target.get("view") &&
          (target.has("tab") ? current.get("tab") === target.get("tab") : true);
        items[id] = {
          ...definition,
          label: translate(definition.labelKey),
          route: `/studio?${params}`,
          active,
          searchTerms: translate(`savia.sidebar.searchTerms.${id}`),
        };
      }
      if (items["page-administrator"]) {
        items["page-administrator"].active =
          isStudioLocation(location.pathname) &&
          [
            "admin",
            "admin-screen",
            "screens",
            "screen-settings",
            "screen-relations",
            "screen-audit",
            "screen-public-link",
            "designer",
            "new-object",
            "import-spreadsheet",
            "import-request",
          ].includes(current.get("view") ?? "");
      }
    }
    return items;
  }, [
    staticItems,
    hasStudioPermission,
    studioChildren,
    pluginNavigation?.routeScreens,
    tenantId,
    location.pathname,
    location.search,
    locale,
    pageAdmin,
    translate,
  ]);
  const pageDefaultSections = useMemo(() => {
    if (tenantId === undefined) return {};
    return Object.fromEntries(
      studioChildren
        .filter((child) => child.group === "objects")
        .map((child) => [
          `page:${encodeURIComponent(tenantId)}:${child.id.slice("object:".length)}`,
          child.section ?? "operation",
        ]),
    ) as Partial<
      Record<SidebarNavigationItemId, SidebarNavigationItem["section"]>
    >;
  }, [studioChildren, tenantId]);
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // A dismissed drawer should not leave the next visit filtered.
    if (!openMobile) setSearch("");
  }, [openMobile]);
  const [organizing, setOrganizationMode] = useState(false);
  const [dragTools, setDragTools] = useState<DragTools | null>();
  const startOrganizing = () => {
    setOrganizationMode(true);
    if (dragTools) return;
    // Resolve the wrapper before mounting editable fields so a late import
    // cannot remount a label and discard its unsaved draft.
    setDragTools(undefined);
    void loadDragTools().then(setDragTools, () => {
      // Manual move and visibility controls remain available. Retry next time.
      setDragTools(null);
    });
  };
  const [savingOperation, setSavingOperation] = useState<{
    client: typeof preferences;
  }>();
  const saving = Boolean(
    savingOperation && savingOperation.client === preferences,
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [activeDragId, setActiveDragId] =
    useState<SidebarNavigationItemId | null>(null);
  const [activeDragSectionId, setActiveDragSectionId] = useState<string | null>(
    null,
  );
  const [dropTarget, setDropTarget] = useState<{
    blockId: string;
    index: number;
  } | null>(null);
  const [sectionDropTarget, setSectionDropTarget] = useState<{
    beforeBlockId: string | null;
  } | null>(null);
  const [navigation, setNavigation] = useState<{
    client: typeof preferences;
    layout: SidebarNavigationLayout | null;
    confirmed: SidebarNavigationLayout | null;
    failed: boolean;
  }>();
  const currentNavigation =
    navigation?.client === preferences ? navigation : undefined;
  const layout = currentNavigation?.layout ?? null;
  const confirmedLayout = currentNavigation?.confirmed ?? null;
  const preferencesReadFailed = currentNavigation?.failed === true;
  const [readingPreferences, setReadingPreferences] = useState(false);
  const activePreferences = useRef(preferences);
  activePreferences.current = preferences;
  const readRevision = useRef(0);
  const saveInFlight = useRef<typeof savingOperation>(undefined);
  const canPersistLayout =
    !preferences ||
    (online && Boolean(confirmedLayout && !preferencesReadFailed));
  const openingOrganizer =
    organizing && canPersistLayout && dragTools === undefined;
  const organizationMode = organizing && canPersistLayout && !openingOrganizer;
  const visibleItemIds = useMemo(
    () =>
      Object.keys(itemsById).filter((id): id is SidebarNavigationItemId =>
        Boolean(itemsById[id as SidebarNavigationItemId]),
      ),
    [itemsById],
  );
  const fallbackLayout = useMemo<SidebarNavigationLayout>(
    () => defaultLayout,
    [defaultLayout],
  );
  const activeCatalogSections = useMemo(() => {
    if (
      sidebarPresetAnchorScreens.length &&
      (tenantId === undefined ||
        !sidebarPresetAnchorScreens.some((name) =>
          visibleItemIds.includes(
            `page:${encodeURIComponent(tenantId)}:${name}`,
          ),
        ))
    ) {
      return [];
    }
    return sidebarPresetSections;
  }, [tenantId, visibleItemIds]);
  const releasePreset = useMemo(
    () =>
      resolveSidebarPreset(
        mergeSidebarPresetSections(
          activeCatalogSections,
          pluginNavigation?.sections ?? [],
        ),
        tenantId,
        visibleItemIds,
        locale,
      ),
    [
      activeCatalogSections,
      pluginNavigation?.sections,
      tenantId,
      visibleItemIds,
      locale,
    ],
  );
  const presetByBlock = useMemo(
    () => new Map(releasePreset.map((section) => [section.id, section])),
    [releasePreset],
  );
  const presetAssignedIds = useMemo(
    () =>
      new Set<SidebarNavigationItemId>(
        releasePreset.flatMap((section) => [
          ...section.items,
          ...section.submenus.flatMap((submenu) => submenu.items),
        ]),
      ),
    [releasePreset],
  );
  const operationPluginSubmenus = useMemo(
    () =>
      resolvePluginAutoSubmenus(
        pluginNavigation?.pluginGroups ?? [],
        tenantId,
        visibleItemIds,
        presetAssignedIds,
        locale,
      ),
    [
      pluginNavigation?.pluginGroups,
      tenantId,
      visibleItemIds,
      presetAssignedIds,
      locale,
    ],
  );
  const presetSearchTerms = useMemo(() => {
    const terms = new Map<SidebarNavigationItemId, string>();
    for (const section of releasePreset) {
      for (const item of section.items) terms.set(item, section.label);
      for (const submenu of section.submenus) {
        for (const item of submenu.items) {
          terms.set(item, `${section.label} ${submenu.label}`);
        }
      }
    }
    for (const submenu of operationPluginSubmenus) {
      for (const item of submenu.items) {
        if (!terms.has(item)) terms.set(item, submenu.label);
      }
    }
    return terms;
  }, [releasePreset, operationPluginSubmenus]);
  const matchesItemSearch = (item: SidebarNavigationItem) =>
    matchesNavigationSearch(
      search,
      `${item.label} ${item.searchTerms ?? ""} ${presetSearchTerms.get(item.id) ?? ""}`,
    );
  const sourceLayout = layout ?? fallbackLayout;
  const displayedLayout = useMemo(() => {
    const reconciled = reconcileSidebarNavigation(
      applySidebarPreset(sourceLayout, releasePreset),
      visibleItemIds,
      pageDefaultSections,
    );
    return {
      ...reconciled,
      blocks: reconciled.blocks.filter(
        (block) =>
          !(
            block.kind === "custom" &&
            isSidebarPresetBlock(block.id) &&
            block.items.length === 0
          ),
      ),
    };
  }, [sourceLayout, releasePreset, visibleItemIds, pageDefaultSections]);
  const layoutForSave = () =>
    applySidebarPreset(
      layout ?? confirmedLayout ?? displayedLayout,
      releasePreset,
    );
  const blockSortableIds = useMemo(
    () =>
      displayedLayout.blocks.map((block) =>
        sidebarBlockSortableId(blockKey(block)),
      ),
    [displayedLayout.blocks],
  );
  const searching = search.trim().length > 0;
  const canOrganize =
    !isLoading &&
    state === "expanded" &&
    !searching &&
    !saving &&
    !readingPreferences &&
    canPersistLayout;
  const activeDragSectionTitle = useMemo(() => {
    if (!activeDragSectionId) return null;
    const block = displayedLayout.blocks.find(
      (candidate) => blockKey(candidate) === activeDragSectionId,
    );
    if (!block) return activeDragSectionId;
    if (block.kind === "builtin") {
      return translate(
        sidebarNavigationSections.find((section) => section.id === block.id)!
          .labelKey,
      );
    }
    return block.label;
  }, [activeDragSectionId, displayedLayout.blocks, translate]);

  const reloadPreferences = useCallback(async () => {
    if (!preferences || saveInFlight.current?.client === preferences) return;
    const request = ++readRevision.current;
    const isCurrent = () =>
      request === readRevision.current &&
      activePreferences.current === preferences;
    setReadingPreferences(true);
    try {
      const saved = await preferences.getSidebarNavigation();
      if (!isCurrent()) return;
      const upgraded = upgradeSidebarNavigationPreset(saved);
      setNavigation({
        client: preferences,
        layout: upgraded,
        confirmed: upgraded,
        failed: false,
      });
    } catch (error) {
      if (!isCurrent()) return;
      const denied = isReadAccessDenied(error);
      setNavigation((previous) => {
        const retained =
          !denied && previous?.client === preferences ? previous : undefined;
        return {
          client: preferences,
          layout: retained?.layout ?? null,
          confirmed: retained?.confirmed ?? null,
          failed: true,
        };
      });
      setOrganizationMode(false);
    } finally {
      if (isCurrent()) setReadingPreferences(false);
    }
  }, [preferences]);

  useEffect(() => {
    if (!preferences || !online) setReadingPreferences(false);
    else if (!isLoading) void reloadPreferences();
    return () => {
      readRevision.current += 1;
    };
  }, [isLoading, preferences, reloadPreferences, online]);

  useEffect(() => {
    setOrganizationMode(false);
    return () => {
      saveInFlight.current = undefined;
    };
  }, [preferences]);

  useRealtimeRefresh({
    topics: ["account"],
    enabled: online && !isLoading && Boolean(preferences),
    blocked: saving || organizationMode,
    refresh: reloadPreferences,
  });

  const closeMobileSidebar = () => {
    if (openMobile) setOpenMobile(false);
  };
  // Mientras las preferencias no llegan se muestra un esqueleto de altura
  // fija en lugar del layout fallback: así el paso a fallback→guardado no
  // reordena ítems visibles (CLS 0.07 en el trace) sino esqueleto→final.
  const preferencesLoading =
    online &&
    Boolean(preferences) &&
    !confirmedLayout &&
    !preferencesReadFailed;

  const persistLayout = async (nextLayout: SidebarNavigationLayout) => {
    if (
      !canPersistLayout ||
      activePreferences.current !== preferences ||
      (saveInFlight.current && saveInFlight.current.client === preferences)
    )
      return;
    const lastConfirmed = confirmedLayout ?? displayedLayout;
    const preservedItems = lastConfirmed.blocks.flatMap((block) =>
      blockItems(block).filter(
        (id) =>
          id.startsWith("page:") &&
          !visibleItemIds.includes(id) &&
          !nextLayout.blocks.some((candidate) =>
            blockItems(candidate).includes(id),
          ),
      ),
    );
    if (preservedItems.length) {
      const operationBlock = nextLayout.blocks.find(
        (block) => block.kind === "builtin" && block.id === "operation",
      );
      if (operationBlock) {
        nextLayout = {
          ...nextLayout,
          version: 2,
          ...(nextLayout.hiddenItems
            ? { hiddenItems: nextLayout.hiddenItems }
            : {}),
          blocks: nextLayout.blocks.map((block) =>
            blockKey(block) === blockKey(operationBlock)
              ? {
                  ...block,
                  items: [...blockItems(block), ...preservedItems],
                }
              : block,
          ),
        };
      }
    }
    const operation = { client: preferences };
    saveInFlight.current = operation;
    const isCurrent = () =>
      saveInFlight.current === operation &&
      activePreferences.current === preferences;
    readRevision.current += 1;
    setReadingPreferences(false);
    setSaveError(null);
    setNavigation({
      client: preferences,
      layout: nextLayout,
      confirmed: lastConfirmed,
      failed: false,
    });
    setSavingOperation(operation);
    try {
      const saved = preferences
        ? await preferences.saveSidebarNavigation(nextLayout)
        : nextLayout;
      if (!isCurrent()) return;
      setNavigation({
        client: preferences,
        layout: saved,
        confirmed: saved,
        failed: false,
      });
    } catch {
      if (!isCurrent()) return;
      setNavigation({
        client: preferences,
        layout: lastConfirmed,
        confirmed: lastConfirmed,
        failed: false,
      });
      const message = translate(navigationSaveErrorKey);
      setSaveError(message);
      notify(navigationSaveErrorKey, { type: "error" });
    } finally {
      if (saveInFlight.current === operation) {
        saveInFlight.current = undefined;
        setSavingOperation(undefined);
      }
    }
  };

  const toggleSection = (blockId: string, collapsed: boolean) => {
    if (saving || organizationMode || searching) return;
    const savedLayout = layoutForSave();
    const next: SidebarNavigationLayout = {
      ...savedLayout,
      blocks: savedLayout.blocks.map((block) =>
        blockKey(block) === blockId ? { ...block, collapsed } : block,
      ),
    };
    if (canPersistLayout) void persistLayout(next);
    else
      setNavigation({
        client: preferences,
        layout: next,
        confirmed: confirmedLayout,
        failed: preferencesReadFailed,
      });
  };

  const toggleVisibility = (itemId: SidebarNavigationItemId) => {
    if (saving) return;
    void persistLayout(toggleNavigationItemVisibility(layoutForSave(), itemId));
  };

  const moveWithControls = (
    itemId: SidebarNavigationItemId,
    destinationBlockId: string,
    destinationIndex: number,
  ) => {
    if (saving) return;
    const reorderedLayout = moveNavigationItem(
      displayedLayout,
      itemId,
      destinationBlockId,
      destinationIndex,
    );
    void persistLayout(
      retainUnavailableNavigationItems(layoutForSave(), reorderedLayout),
    );
  };

  const handleDragStart = (event: DragStartEvent) => {
    if (!organizationMode || saving) return;
    const activeId = String(event.active.id);
    const sectionBlockId = parseSidebarBlockSortableId(activeId);
    if (sectionBlockId) {
      setActiveDragSectionId(sectionBlockId);
      setActiveDragId(null);
      setDropTarget(null);
      setSectionDropTarget(null);
      return;
    }
    setActiveDragSectionId(null);
    setActiveDragId(activeId as SidebarNavigationItemId);
    setSectionDropTarget(null);
    setDropTarget(null);
  };

  const clearDragState = () => {
    setActiveDragId(null);
    setActiveDragSectionId(null);
    setDropTarget(null);
    setSectionDropTarget(null);
  };

  const handleDragOver = (event: DragOverEvent) => {
    if (!organizationMode || saving || !event.over) {
      setDropTarget(null);
      setSectionDropTarget(null);
      return;
    }
    const activeId = String(event.active.id);
    const overId = String(event.over.id);
    if (activeId === overId) {
      setDropTarget(null);
      setSectionDropTarget(null);
      return;
    }

    const sectionBlockId = parseSidebarBlockSortableId(activeId);
    if (sectionBlockId) {
      setDropTarget(null);
      setSectionDropTarget(
        resolveSectionDropTarget(displayedLayout, sectionBlockId, overId),
      );
      return;
    }

    setSectionDropTarget(null);
    setDropTarget(
      resolveSidebarDropTarget(
        displayedLayout,
        activeId as SidebarNavigationItemId,
        overId,
      ),
    );
  };

  const handleDragCancel = (_event: DragCancelEvent) => {
    clearDragState();
  };

  useEffect(() => {
    if (!organizationMode) {
      setActiveDragId(null);
      setActiveDragSectionId(null);
      setDropTarget(null);
      setSectionDropTarget(null);
    }
  }, [organizationMode]);

  useEffect(() => {
    if (!saveError) return;
    const timeout = window.setTimeout(
      () => setSaveError(null),
      SAVE_ERROR_AUTO_DISMISS_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [saveError]);

  const handleDragEnd = (event: DragEndEvent) => {
    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    const draggingSectionId = parseSidebarBlockSortableId(activeId);
    const resolvedSectionTarget =
      draggingSectionId && overId
        ? resolveSectionDropTarget(displayedLayout, draggingSectionId, overId)
        : sectionDropTarget;
    const resolvedItemTarget =
      !draggingSectionId && overId
        ? resolveSidebarDropTarget(
            displayedLayout,
            activeId as SidebarNavigationItemId,
            overId,
          )
        : dropTarget;

    clearDragState();

    if (saving || !event.over || activeId === overId) return;

    if (draggingSectionId && resolvedSectionTarget) {
      void persistLayout(
        moveSidebarSection(
          layoutForSave(),
          draggingSectionId,
          resolvedSectionTarget.beforeBlockId ?? undefined,
        ),
      );
      return;
    }

    const itemId = activeId as SidebarNavigationItemId;
    if (!itemsById[itemId] || !resolvedItemTarget) return;
    moveWithControls(
      itemId,
      resolvedItemTarget.blockId,
      resolvedItemTarget.index,
    );
  };

  const sidebar = (
    <Sidebar variant="floating" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              className="data-[slot=sidebar-menu-button]:!p-1.5"
            >
              <LinkBase
                to={platformConsole ? platformConsoleHome : home}
                onClick={closeMobileSidebar}
                className="flex items-center gap-2.5 min-w-0"
              >
                {currentTenant.isDedicated || branding ? (
                  <>
                    <div
                      className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground font-semibold text-xs tracking-wider shadow-sm"
                      title={branding?.displayName ?? currentTenant.name}
                      aria-hidden="true"
                    >
                      {branding?.logoUrl ? (
                        <img
                          src={branding.logoUrl}
                          alt=""
                          className="size-7 object-contain"
                        />
                      ) : (
                        (branding?.displayName ?? currentTenant.name).charAt(0)
                      )}
                    </div>
                    <div className="flex flex-col min-w-0 group-data-[collapsible=icon]:hidden leading-tight">
                      <span className="truncate font-semibold text-sm text-foreground">
                        {branding?.displayName ?? currentTenant.name}
                      </span>
                      <span className="text-[10px] text-muted-foreground tracking-tight">
                        {t("Espacio de trabajo · Savia")}
                      </span>
                    </div>
                    <span className="sr-only">
                      {branding?.displayName ?? currentTenant.name}
                    </span>
                  </>
                ) : (
                  <>
                    <picture className="contents">
                      <source
                        srcSet="/savia-logo-large-480.webp"
                        type="image/webp"
                      />
                      <img
                        src="/savia-logo-large.png"
                        alt="Savia"
                        width={480}
                        height={139}
                        fetchPriority="high"
                        decoding="async"
                        className="h-6 w-auto object-contain group-data-[collapsible=icon]:hidden dark:rounded-md dark:bg-white dark:px-1.5 dark:py-0.5"
                      />
                    </picture>
                    <img
                      src="/favicon-32-v3.png"
                      alt="Savia"
                      className="hidden !size-5 rounded-[4px] object-cover group-data-[collapsible=icon]:block dark:bg-white"
                    />
                    <span className="sr-only">Savia</span>
                  </>
                )}
              </LinkBase>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <div className="space-y-1.5 group-data-[collapsible=icon]:hidden">
          <div className="workspace-menu-search group/sidebar-header relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <SidebarInput
              ref={searchInput}
              aria-label={translate("savia.sidebar.searchLabel")}
              className="h-9 pr-10 pl-8 text-sm placeholder:text-muted-foreground/80"
              disabled={organizationMode || openingOrganizer}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={translate("savia.sidebar.searchPlaceholder")}
              type="search"
              value={search}
            />
            {openMobile && search && !organizationMode ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t("Clear search")}
                onClick={() => {
                  setSearch("");
                  searchInput.current?.focus({ preventScroll: true });
                }}
              >
                {t("Clear")}
              </Button>
            ) : !organizationMode ? (
              <Button
                aria-label={translate("savia.sidebar.organizeMenu")}
                className="absolute top-1/2 right-1.5 -translate-y-1/2"
                disabled={!canOrganize || openingOrganizer}
                aria-busy={openingOrganizer}
                onPointerEnter={() =>
                  void loadDragTools().catch(() => undefined)
                }
                onFocus={() => void loadDragTools().catch(() => undefined)}
                onClick={startOrganizing}
                size="icon"
                title={translate("savia.sidebar.organizeMenu")}
                type="button"
                variant="ghost"
              >
                {openingOrganizer ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <ListTree />
                )}
                <span className="sr-only">
                  {translate("savia.sidebar.organizeMenu")}
                </span>
              </Button>
            ) : null}
          </div>
          {organizationMode ? (
            <div
              aria-label={translate("savia.sidebar.organizeMenu")}
              className="rounded-lg border border-sidebar-border/60 bg-sidebar-accent/35 p-1.5"
              role="toolbar"
            >
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  className="h-8 shadow-none"
                  disabled={saving}
                  onClick={() => {
                    if (document.activeElement instanceof HTMLInputElement) {
                      document.activeElement.blur();
                    }
                    setOrganizationMode(false);
                  }}
                  size="sm"
                  type="button"
                  variant="default"
                >
                  {translate("savia.sidebar.done")}
                </Button>
                <Button
                  aria-label={translate("savia.sidebar.addSection")}
                  className="h-8 min-w-0 px-2 shadow-none"
                  disabled={saving}
                  onClick={() =>
                    void persistLayout(
                      addCustomSidebarSection(
                        layoutForSave(),
                        translate("savia.sidebar.newSection"),
                      ),
                    )
                  }
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Plus className="size-3.5 shrink-0" />
                  <TruncatedWithTooltip>
                    {translate("savia.sidebar.addSectionShort")}
                  </TruncatedWithTooltip>
                </Button>
              </div>
              {releasePreset.length ? (
                <Button
                  className="mt-1.5 h-auto min-h-8 w-full whitespace-normal"
                  disabled={saving}
                  onClick={() =>
                    void persistLayout(
                      applySidebarPreset(layoutForSave(), releasePreset, "all"),
                    )
                  }
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <ListTree className="size-3.5 shrink-0" aria-hidden="true" />
                  {translate("savia.sidebar.applyPreset")}
                </Button>
              ) : null}
              <Button
                aria-label={translate("savia.sidebar.resetOrder")}
                className="mt-1.5 h-7 w-full min-w-0 text-xs text-muted-foreground hover:text-foreground"
                disabled={saving}
                onClick={() =>
                  void persistLayout(defaultSidebarNavigationLayout())
                }
                size="sm"
                type="button"
                variant="ghost"
              >
                <RotateCcw className="size-3.5 shrink-0" />
                <TruncatedWithTooltip>
                  {translate("savia.sidebar.resetOrderShort")}
                </TruncatedWithTooltip>
              </Button>
            </div>
          ) : null}
          {online && preferencesReadFailed ? (
            <ReadRefreshStatus
              refreshing={readingPreferences}
              error={translate("savia.sidebar.loadOrderError")}
              onRetry={() => void reloadPreferences()}
            />
          ) : null}
          {online && studioLoadFailure ? (
            <ReadRefreshStatus
              refreshing={studioLoadFailure.retrying}
              error={translate(
                studioLoadFailure.resource === "workspaces"
                  ? "savia.sidebar.loadWorkspacesError"
                  : "savia.sidebar.loadScreensError",
              )}
              onRetry={studioLoadFailure.retry}
            />
          ) : null}
          {saveError ? (
            <div className="flex items-start gap-1.5 px-1" role="alert">
              <p className="min-w-0 flex-1 text-xs text-destructive">
                {saveError}
              </p>
              <Button
                aria-label={translate(navigationDismissSaveErrorKey)}
                className="size-6 shrink-0 text-destructive hover:text-destructive"
                onClick={() => setSaveError(null)}
                size="icon"
                title={translate(navigationDismissSaveErrorKey)}
                type="button"
                variant="ghost"
              >
                <X className="size-3.5" />
              </Button>
            </div>
          ) : null}
        </div>
      </SidebarHeader>
      <SidebarContent className="gap-0">
        {preferencesLoading ? (
          <div
            role="status"
            aria-label={translate("savia.sidebar.loadingNavigation")}
            className="flex flex-col gap-1 px-2 py-2"
          >
            <span className="sr-only">
              {translate("savia.sidebar.loadingNavigation")}
            </span>
            {Array.from({ length: 9 }, (_, index) => (
              <Skeleton key={index} className="h-8 w-full rounded-lg" />
            ))}
          </div>
        ) : (
          <OrganizationFrame
            tools={organizationMode ? dragTools : undefined}
            items={blockSortableIds}
            onDragCancel={handleDragCancel}
            onDragEnd={handleDragEnd}
            onDragOver={handleDragOver}
            onDragStart={handleDragStart}
            endZone={activeDragSectionId ? <SidebarDropIndicator /> : null}
            endActive={sectionDropTarget?.beforeBlockId === null}
            overlay={
              activeDragSectionId && activeDragSectionTitle ? (
                <SidebarSectionDragPreview title={activeDragSectionTitle} />
              ) : activeDragId && itemsById[activeDragId] ? (
                <SidebarDragPreview item={itemsById[activeDragId]} />
              ) : null
            }
          >
            {displayedLayout.blocks.map((block, blockIndex) => {
              const blockId = blockKey(block);
              const itemIds = blockItems(block).filter((id) => {
                const item = itemsById[id];
                if (!item) return false;
                if (
                  !organizationMode &&
                  !searching &&
                  isNavigationItemHidden(displayedLayout, id)
                ) {
                  return false;
                }
                return organizationMode || matchesItemSearch(item);
              });
              const items = itemIds
                .map((id) => itemsById[id])
                .filter((item): item is SidebarNavigationItem => Boolean(item));
              if (
                !organizationMode &&
                items.length === 0 &&
                (searching ||
                  block.kind !== "custom" ||
                  isSidebarPresetBlock(blockId))
              ) {
                return null;
              }

              const title =
                block.kind === "builtin"
                  ? translate(
                      sidebarNavigationSections.find(
                        (section) => section.id === block.id,
                      )!.labelKey,
                    )
                  : block.label;
              const preset =
                block.kind === "custom"
                  ? presetByBlock.get(block.id)
                  : undefined;
              const sectionSubmenus =
                block.kind === "custom"
                  ? preset?.submenus
                  : block.kind === "builtin" &&
                      block.id === "operation" &&
                      operationPluginSubmenus.length
                    ? operationPluginSubmenus
                    : undefined;
              const revealInitialSelection =
                preset &&
                items.some((item) => item.active) &&
                !sourceLayout.blocks.some(
                  (original) => blockKey(original) === blockId,
                );
              const previousBlock = displayedLayout.blocks[blockIndex - 1];
              const nextBlock = displayedLayout.blocks[blockIndex + 1];
              const showSectionDropBefore =
                organizationMode &&
                activeDragSectionId &&
                activeDragSectionId !== blockId &&
                sectionDropTarget?.beforeBlockId === blockId;

              return (
                <Fragment key={blockId}>
                  {showSectionDropBefore ? (
                    <div className="px-2 py-1">
                      <SidebarDropIndicator />
                    </div>
                  ) : null}
                  <NavigationSection
                    activeDragId={activeDragId}
                    activeDragSectionId={activeDragSectionId}
                    block={block}
                    blockId={blockId}
                    blockSortableId={sidebarBlockSortableId(blockId)}
                    collapsed={
                      block.collapsed === true && !revealInitialSelection
                    }
                    displayedLayout={displayedLayout}
                    dropTarget={dropTarget}
                    items={items}
                    nextBlockId={nextBlock ? blockKey(nextBlock) : undefined}
                    onMove={moveWithControls}
                    onNavigate={closeMobileSidebar}
                    onRemove={
                      block.kind === "custom"
                        ? () =>
                            void persistLayout(
                              removeCustomSidebarSection(
                                layoutForSave(),
                                block.id,
                              ),
                            )
                        : undefined
                    }
                    onToggleCollapsed={(collapsed) =>
                      toggleSection(blockId, collapsed)
                    }
                    onToggleVisibility={
                      canPersistLayout ? toggleVisibility : undefined
                    }
                    onRename={
                      block.kind === "custom"
                        ? (label) =>
                            void persistLayout(
                              renameCustomSidebarSection(
                                layoutForSave(),
                                block.id,
                                label,
                              ),
                            )
                        : undefined
                    }
                    organizationMode={organizationMode}
                    submenus={sectionSubmenus}
                    previousBlockId={
                      previousBlock ? blockKey(previousBlock) : undefined
                    }
                    saving={saving}
                    search={search}
                    saviaRequestActive={saviaRequestActive}
                    title={title}
                  />
                </Fragment>
              );
            })}
          </OrganizationFrame>
        )}
        {!organizationMode &&
        !isLoading &&
        searching &&
        displayedLayout.blocks.every((block) =>
          blockItems(block).every((id) => {
            const item = itemsById[id];
            return !item || !matchesItemSearch(item);
          }),
        ) ? (
          <SidebarGroup className="py-2">
            <SidebarGroupContent>
              <p className="px-2 py-3 text-sm leading-5 text-muted-foreground">
                {translate("savia.sidebar.noSearchResults")}
              </p>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : null}
      </SidebarContent>
      <SidebarFooter className="gap-2">
        <SidebarMenu className="rounded-xl bg-sidebar-primary/12 p-1 group-data-[collapsible=icon]:bg-transparent group-data-[collapsible=icon]:p-0">
          <SidebarMenuItem>
            <UserMenu
              accountLink={
                <LinkBase to="/account" onClick={closeMobileSidebar}>
                  <User className="size-4 text-muted-foreground" />
                  <span>{translate("savia.account.myAccount")}</span>
                </LinkBase>
              }
            />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
  const webMcpBridge = !isLoading && !preferencesLoading && (
    <WebMcpBridge
      tenant={currentTenant}
      studioTenantId={tenantId}
      canUseStudio={hasStudioPermission}
      items={itemsById}
      hidden={displayedLayout.hiddenItems}
    />
  );

  if (viewport !== "tablet" || platformConsole)
    return (
      <>
        {sidebar}
        {webMcpBridge}
      </>
    );

  // The full drawer and the shortcuts share permissions, order and visibility.
  const shortcuts =
    preferencesLoading || isLoading
      ? []
      : displayedLayout.blocks.flatMap(blockItems).flatMap((id) => {
          const item = itemsById[id];
          return item &&
            workspaceScreens.has(id) &&
            !isNavigationItemHidden(displayedLayout, id)
            ? [item]
            : [];
        });
  return (
    <>
      <TabletNavigation items={shortcuts} />
      {sidebar}
      {webMcpBridge}
    </>
  );
}

const workspaceScreens = new Set<string>(screens);

function TabletNavigation({ items }: { items: SidebarNavigationItem[] }) {
  const t = useMessages(shellUiMessages);
  const { pathname } = useLocation();
  return (
    <nav
      className="workspace-tablet-rail"
      aria-label={t("Workspace navigation")}
    >
      <SidebarTrigger aria-label={t("Menu")}>
        <Menu aria-hidden="true" />
        {t("Menu")}
      </SidebarTrigger>
      {items.map((item) => (
        <LinkBase
          key={item.id}
          to={item.route}
          aria-current={item.active ? "page" : undefined}
        >
          <SidebarItemIcon icon={item.icon} />
          {item.id === "office-suite"
            ? t("Office")
            : item.id === "bookings"
              ? t("Bookings")
              : item.label}
        </LinkBase>
      ))}
      <LinkBase
        to="/account"
        aria-current={pathname === "/account" ? "page" : undefined}
      >
        <User aria-hidden="true" />
        {t("Account")}
      </LinkBase>
    </nav>
  );
}

type ReleaseSubmenu = ReturnType<
  typeof resolveSidebarPreset
>[number]["submenus"][number];

function SidebarSubmenu({
  active,
  searching,
  label,
  children,
}: {
  active: boolean;
  searching: boolean;
  label: string;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState<boolean>();
  return (
    <SidebarMenuItem>
      <Collapsible
        className="group/submenu"
        open={searching || (expanded ?? active)}
        onOpenChange={(open) => {
          if (!searching) setExpanded(open);
        }}
      >
        <CollapsibleTrigger asChild>
          <SidebarMenuButton type="button" tooltip={label}>
            <ChevronRight
              aria-hidden="true"
              className="transition-transform motion-reduce:transition-none group-data-[state=open]/submenu:rotate-90"
            />
            <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent asChild>
          <SidebarMenu className="ml-2 w-auto border-l border-sidebar-border pl-2 group-data-[collapsible=icon]:ml-0 group-data-[collapsible=icon]:border-0 group-data-[collapsible=icon]:pl-0">
            {children}
          </SidebarMenu>
        </CollapsibleContent>
      </Collapsible>
    </SidebarMenuItem>
  );
}

function NavigationSection({
  block,
  blockId,
  blockSortableId,
  collapsed,
  displayedLayout,
  title,
  items,
  submenus,
  search,
  organizationMode,
  saviaRequestActive,
  saving,
  activeDragId,
  activeDragSectionId,
  dropTarget,
  onNavigate,
  onMove,
  onRename,
  onRemove,
  onToggleCollapsed,
  onToggleVisibility,
  previousBlockId,
  nextBlockId,
}: {
  block: SidebarNavigationLayout["blocks"][number];
  blockId: string;
  blockSortableId: string;
  collapsed: boolean;
  displayedLayout: SidebarNavigationLayout;
  title: string;
  items: SidebarNavigationItem[];
  submenus?: readonly ReleaseSubmenu[];
  organizationMode: boolean;
  saviaRequestActive: boolean;
  saving: boolean;
  activeDragId: SidebarNavigationItemId | null;
  activeDragSectionId: string | null;
  dropTarget: { blockId: string; index: number } | null;
  search: string;
  onNavigate(): void;
  onMove(
    itemId: SidebarNavigationItemId,
    destinationBlockId: string,
    destinationIndex: number,
  ): void;
  onRename?: (label: string) => void;
  onRemove?: () => void;
  onToggleCollapsed(collapsed: boolean): void;
  onToggleVisibility?: (itemId: SidebarNavigationItemId) => void;
  previousBlockId?: string;
  nextBlockId?: string;
}) {
  const translate = useTranslate();
  const drag = useContext(DragContext);
  const sectionDropActive =
    organizationMode &&
    !activeDragSectionId &&
    dropTarget?.blockId === blockId &&
    (items.length === 0 || dropTarget.index === items.length);
  const searching = search.trim().length > 0;
  const sectionOpen = organizationMode || searching || !collapsed;
  const submenuForItem = new Map<SidebarNavigationItemId, ReleaseSubmenu>();
  if (!organizationMode) {
    for (const submenu of submenus ?? []) {
      for (const item of submenu.items) submenuForItem.set(item, submenu);
    }
  }
  const visibleSubmenus = new Map<
    string,
    Array<{ item: SidebarNavigationItem; position: number }>
  >();
  for (const [position, item] of items.entries()) {
    const submenu = submenuForItem.get(item.id);
    if (!submenu) continue;
    const entries = visibleSubmenus.get(submenu.id) ?? [];
    entries.push({ item, position });
    visibleSubmenus.set(submenu.id, entries);
  }
  const renderItem = (item: SidebarNavigationItem, index: number) => (
    <SortableNavigationItem
      activeDragId={activeDragId}
      blockId={blockId}
      dropTarget={dropTarget}
      isHidden={isNavigationItemHidden(displayedLayout, item.id)}
      item={item}
      key={item.id}
      nextBlockId={nextBlockId}
      onMove={onMove}
      onNavigate={onNavigate}
      onToggleVisibility={onToggleVisibility}
      organizationMode={organizationMode}
      position={index}
      previousBlockId={previousBlockId}
      saviaRequestActive={saviaRequestActive}
      saving={saving}
      sectionLength={items.length}
    />
  );

  const renderMenu = (menu: ReactNode) =>
    drag ? (
      <drag.Menu items={items.map((item) => item.id)}>{menu}</drag.Menu>
    ) : (
      menu
    );
  const renderSection = ({
    ref,
    style,
    handle,
    dropRef,
    isOver,
  }: DragBindings) => {
    const sectionHighlighted =
      organizationMode && !activeDragSectionId && (isOver || sectionDropActive);
    return (
      <Collapsible
        className="w-full"
        disabled={organizationMode || searching || saving}
        onOpenChange={(open) => onToggleCollapsed(!open)}
        open={sectionOpen}
      >
        <SidebarGroup
          ref={ref}
          style={style}
          className={`py-1 transition-colors ${
            sectionHighlighted
              ? "rounded-md bg-primary/5 ring-1 ring-primary/30"
              : ""
          }`}
        >
          <SidebarSectionLabel
            collapsed={!sectionOpen}
            dragHandleProps={handle}
            editable={organizationMode && block.kind === "custom"}
            onRemove={onRemove}
            onRename={onRename}
            reorderable={organizationMode}
            saving={saving}
            title={title}
            toggleDisabled={organizationMode || searching || saving}
          />
          <CollapsibleContent>
            <SidebarGroupContent ref={dropRef}>
              {renderMenu(
                <SidebarMenu>
                  {items.map((item, index) => {
                    const submenu = submenuForItem.get(item.id);
                    if (!submenu) return renderItem(item, index);
                    const entries = visibleSubmenus.get(submenu.id)!;
                    if (block.kind === "builtin" && entries.length === 1) {
                      return renderItem(item, index);
                    }
                    if (entries[0].item.id !== item.id) return null;
                    return (
                      <SidebarSubmenu
                        key={submenu.id}
                        label={submenu.label}
                        active={entries.some(({ item }) => item.active)}
                        searching={searching}
                      >
                        {entries.map(({ item, position }) =>
                          renderItem(item, position),
                        )}
                      </SidebarSubmenu>
                    );
                  })}
                  {organizationMode &&
                  dropTarget?.blockId === blockId &&
                  dropTarget.index === items.length &&
                  items.length > 0 ? (
                    <li aria-hidden="true" className="list-none px-1 py-0.5">
                      <SidebarDropIndicator />
                    </li>
                  ) : null}
                  {organizationMode &&
                  items.length === 0 &&
                  sectionDropActive ? (
                    <li
                      aria-hidden="true"
                      className="list-none px-3 py-2 text-xs text-muted-foreground"
                    >
                      {translate("savia.sidebar.dropHere")}
                    </li>
                  ) : null}
                </SidebarMenu>,
              )}
            </SidebarGroupContent>
          </CollapsibleContent>
        </SidebarGroup>
      </Collapsible>
    );
  };
  return drag ? (
    <drag.Section id={blockSortableId} blockId={blockId} saving={saving}>
      {renderSection}
    </drag.Section>
  ) : (
    renderSection({})
  );
}

function SortableNavigationItem({
  item,
  blockId,
  position,
  sectionLength,
  organizationMode,
  saviaRequestActive,
  saving,
  activeDragId,
  dropTarget,
  isHidden,
  onNavigate,
  onMove,
  onToggleVisibility,
  previousBlockId,
  nextBlockId,
}: {
  item: SidebarNavigationItem;
  blockId: string;
  position: number;
  sectionLength: number;
  organizationMode: boolean;
  saviaRequestActive: boolean;
  saving: boolean;
  activeDragId: SidebarNavigationItemId | null;
  dropTarget: { blockId: string; index: number } | null;
  isHidden?: boolean;
  onNavigate(): void;
  onMove(
    itemId: SidebarNavigationItemId,
    destinationBlockId: string,
    destinationIndex: number,
  ): void;
  onToggleVisibility?(itemId: SidebarNavigationItemId): void;
  previousBlockId?: string;
  nextBlockId?: string;
}) {
  const translate = useTranslate();
  const drag = useContext(DragContext);
  const visibilityLabel = organizationMode
    ? translate(
        isHidden ? "savia.sidebar.showItem" : "savia.sidebar.hideItem",
        { item: item.label },
      )
    : undefined;
  const sidebarSlot =
    !organizationMode && workspaceSidebarSlot(item.id, onNavigate);
  const showDropBefore =
    organizationMode &&
    activeDragId &&
    activeDragId !== item.id &&
    dropTarget?.blockId === blockId &&
    dropTarget.index === position;
  const renderItem = ({ ref, style, handle }: DragBindings) => (
    <SidebarMenuItem ref={ref} style={style}>
      {showDropBefore ? (
        <div className="px-1 py-0.5">
          <SidebarDropIndicator />
        </div>
      ) : null}
      {organizationMode ? (
        <div
          className={`flex min-h-8 items-center gap-1 rounded-md px-1 text-sm transition-opacity hover:bg-sidebar-accent ${
            showDropBefore ? "bg-primary/5" : ""
          } ${isHidden ? "opacity-50 text-muted-foreground" : ""}`}
        >
          <button
            aria-label={translate("savia.sidebar.reorder", {
              item: item.label,
            })}
            className="rounded p-1 text-muted-foreground hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            disabled={saving || !handle}
            type="button"
            {...handle}
          >
            <GripVertical className="size-4" />
          </button>
          <LinkBase
            className="flex min-w-0 flex-1 items-center gap-2 py-1"
            onClick={onNavigate}
            to={item.route}
          >
            <SidebarItemIcon icon={item.icon} className="size-4 shrink-0" />
            <span className="truncate">{item.label}</span>
            {isHidden ? (
              <EyeOff
                className="size-3.5 shrink-0 text-muted-foreground/70"
                aria-hidden="true"
              />
            ) : null}
          </LinkBase>
          <div className="flex items-center">
            {drag ? (
              <drag.Switch
                aria-label={visibilityLabel}
                title={visibilityLabel}
                checked={!isHidden}
                className="mr-1 scale-75 origin-center shrink-0 cursor-pointer"
                disabled={saving}
                onCheckedChange={() => onToggleVisibility?.(item.id)}
              />
            ) : (
              <input
                type="checkbox"
                role="switch"
                aria-label={visibilityLabel}
                title={visibilityLabel}
                className="mr-1 size-5"
                checked={!isHidden}
                disabled={saving}
                onChange={() => onToggleVisibility?.(item.id)}
              />
            )}
            <button
              aria-label={translate("savia.sidebar.moveUp", {
                item: item.label,
              })}
              className="rounded p-1 hover:bg-background disabled:opacity-40"
              disabled={saving || position === 0}
              onClick={() => onMove(item.id, blockId, position - 1)}
              type="button"
            >
              <ChevronUp className="size-3.5" />
            </button>
            <button
              aria-label={translate("savia.sidebar.moveDown", {
                item: item.label,
              })}
              className="rounded p-1 hover:bg-background disabled:opacity-40"
              disabled={saving || position === sectionLength - 1}
              onClick={() => onMove(item.id, blockId, position + 1)}
              type="button"
            >
              <ChevronDown className="size-3.5" />
            </button>
            <button
              aria-label={translate("savia.sidebar.moveToPreviousGroup", {
                item: item.label,
              })}
              className="rounded p-1 hover:bg-background disabled:opacity-40"
              disabled={saving || !previousBlockId}
              onClick={() =>
                previousBlockId &&
                onMove(item.id, previousBlockId, Number.MAX_SAFE_INTEGER)
              }
              type="button"
            >
              <ChevronLeft className="size-3.5" />
            </button>
            <button
              aria-label={translate("savia.sidebar.moveToNextGroup", {
                item: item.label,
              })}
              className="rounded p-1 hover:bg-background disabled:opacity-40"
              disabled={saving || !nextBlockId}
              onClick={() =>
                nextBlockId &&
                onMove(item.id, nextBlockId, Number.MAX_SAFE_INTEGER)
              }
              type="button"
            >
              <ChevronRight className="size-3.5" />
            </button>
          </div>
        </div>
      ) : isHidden ? (
        <div className="flex items-center gap-1">
          <SidebarMenuButton
            asChild
            isActive={item.active}
            className="h-auto min-h-10 flex-1"
          >
            <LinkBase to={item.route} onClick={onNavigate}>
              <SidebarItemIcon icon={item.icon} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.label}</span>
                <span className="block text-xs text-muted-foreground">
                  {translate("savia.sidebar.hiddenResult")}
                </span>
              </span>
            </LinkBase>
          </SidebarMenuButton>
          <Button
            size="icon"
            variant="ghost"
            disabled={saving || !onToggleVisibility}
            aria-label={translate("savia.sidebar.showItem", {
              item: item.label,
            })}
            onClick={() => onToggleVisibility?.(item.id)}
          >
            <Plus className="size-4" />
          </Button>
        </div>
      ) : sidebarSlot ? (
        <Suspense
          fallback={
            <LinkBase to={item.route} onClick={onNavigate}>
              {item.label}
            </LinkBase>
          }
        >
          {sidebarSlot}
        </Suspense>
      ) : item.id === "provider-credentials" && saviaRequestActive ? (
        <SaviaRequestCollapsibleMenu item={item} onNavigate={onNavigate} />
      ) : (
        <SidebarMenuButton asChild isActive={item.active}>
          <LinkBase to={item.route} onClick={onNavigate}>
            <SidebarItemIcon icon={item.icon} />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.count != null && (
              <span className="text-muted-foreground ml-auto tabular-nums group-data-[collapsible=icon]:hidden">
                {item.count}
              </span>
            )}
          </LinkBase>
        </SidebarMenuButton>
      )}
    </SidebarMenuItem>
  );
  return drag ? (
    <drag.Item id={item.id} saving={saving}>
      {renderItem}
    </drag.Item>
  ) : (
    renderItem({})
  );
}

function SidebarSectionDragPreview({ title }: { title: string }) {
  return (
    <div className="flex min-h-8 items-center gap-2 rounded-md border border-primary/30 bg-sidebar px-2 py-1 text-sm shadow-md ring-2 ring-primary/20">
      <GripVertical
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span
        className={`truncate font-semibold ${sidebarSectionLabelClassName}`}
      >
        {title}
      </span>
    </div>
  );
}

function SidebarDragPreview({ item }: { item: SidebarNavigationItem }) {
  return (
    <div className="flex min-h-8 items-center gap-2 rounded-md border border-primary/30 bg-sidebar px-2 py-1 text-sm shadow-md ring-2 ring-primary/20">
      <GripVertical
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <SidebarItemIcon icon={item.icon} className="size-4 shrink-0" />
      <span className="truncate font-medium">{item.label}</span>
    </div>
  );
}

function SaviaRequestCollapsibleMenu({
  item,
  onNavigate,
}: {
  item: SidebarNavigationItem;
  onNavigate(): void;
}) {
  const [open, setOpen] = useState(true);

  return (
    <Collapsible
      className="group/collapsible w-full"
      onOpenChange={setOpen}
      open={open}
    >
      <CollapsibleTrigger asChild>
        <SidebarMenuButton isActive={item.active} tooltip={item.label}>
          <SidebarItemIcon icon={item.icon} />
          <span>{item.label}</span>
          <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
        </SidebarMenuButton>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Suspense fallback={<SidebarFlowsSkeleton count={3} />}>
          <SaviaRequestSidebar nested onNavigate={onNavigate} />
        </Suspense>
      </CollapsibleContent>
    </Collapsible>
  );
}
