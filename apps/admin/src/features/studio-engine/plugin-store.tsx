import {
  personalPluginPath,
  type PersonalScreen,
} from "@/features/personal-plugins/screens";
import { PwaSplash } from "@/pwa/pwa-splash";
import {
  PluginInventoryRefreshNotice,
  PluginRegistry,
} from "./plugin-registry";
import { resolveLocalizedContent } from "@savia/studio-shared/plugin-localization";
import {
  pluginCategoryId,
  type PluginCategory,
} from "@savia/studio-shared/plugin-categories";
import type { PluginStoreManifest } from "@savia/studio-shared/plugin-store";
import type { AppLocale } from "@/i18n/app-locale";
import {
  compareStoreCategories,
  normalizePluginSearch,
  storeCategories,
  storeCategoryLabel,
  type StoreCategory,
} from "./plugin-store-categories";
import { PLUGIN_STORE_MAX_BULK_PLUGINS } from "@savia/studio-shared/plugin-store-limits";
import { compareSolutionVersions } from "@savia/studio-shared/solution-version";
import { useAppLocale, useMessages } from "@/i18n/core";
import { automationMessages } from "@/i18n/locales/automation";
import {
  startTransition,
  useEffect,
  useId,
  useMemo,
  useOptimistic,
  useRef,
  useState,
} from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { pluginIdeMessages } from "./plugin-ide-messages";
import { pluginStoreMessages } from "./plugin-store-messages";
import {
  CalendarDays,
  CalendarClock,
  Files,
  AudioLines,
  Copy,
  History,
  Pencil,
  BriefcaseBusiness,
  Puzzle,
  Power,
  Eye,
  EyeOff,
  ChevronDown,
  Download,
  ArrowUpCircle,
  PackageOpen,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Check,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetTrigger,
  SheetClose,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { api } from "./api";
import { getStudioRuntime } from "./runtime";
import {
  RemoteChangesNotice,
  useRealtimeRefresh,
} from "@/realtime/use-realtime-refresh";
import { CustomPluginFrame } from "./custom-plugin-frame";
import {
  StoreConnections,
  type StoreConnectorDeclaration,
} from "./store-connections";
import { StudioHelpTooltip } from "./studio-help-tooltip";
import { isReadAccessDenied } from "@/queries/read-state";
import { PluginVscodeGuide } from "./plugin-vscode-guide";

const pluginIcons = new Map([
  ["custom.personal-office-suite", Files],
  ["custom.personal-my-day", CalendarDays],
  ["custom.personal-pages", Files],
  ["custom.personal-bookings", CalendarClock],
  ["custom.personal-companion-recordings", AudioLines],
  ["procurement.licitaciones", BriefcaseBusiness],
]);

const filterMessages = {
  title: ["Filtros", "Filters", "Filtros"],
  categories: ["Categorías", "Categories", "Categorias"],
  removeCategory: [
    "Quitar categoría %{label}",
    "Remove category %{label}",
    "Remover categoria %{label}",
  ],
  clear: ["Limpiar filtros", "Clear filters", "Limpar filtros"],
  results: ["Ver resultados", "View results", "Ver resultados"],
} as const;

const workspaceModuleMessages = {
  details: [
    "Detalles de %{label}",
    "Details for %{label}",
    "Detalhes de %{label}",
  ],
  session: [
    "Se abre en Savia con tu sesión y los permisos de este espacio.",
    "Opens in Savia using your session and this workspace’s permissions.",
    "Abre no Savia com sua sessão e as permissões deste espaço.",
  ],
} as const;

const deletionMessages = {
  version: ["Eliminar versión", "Delete version", "Excluir versão"],
  title: [
    "Eliminar versión %{version}",
    "Delete version %{version}",
    "Excluir versão %{version}",
  ],
  description: [
    "Se eliminará %{label} %{version} y su código fuente de este espacio. No podrás deshacerlo.",
    "This removes %{label} %{version} and its source code from this workspace. This cannot be undone.",
    "Isso exclui %{label} %{version} e seu código-fonte deste espaço. Não pode ser desfeito.",
  ],
  registry: [
    "Eliminar también del catálogo compartido (R2)",
    "Also delete from the shared catalog (R2)",
    "Excluir também do catálogo compartilhado (R2)",
  ],
  registryWarning: [
    "El ZIP dejará de estar disponible para descargarlo o importarlo en otros espacios. Las copias ya instaladas en otros espacios se conservan.",
    "The ZIP will no longer be available for download or import in other workspaces. Copies already installed elsewhere are preserved.",
    "O ZIP não estará mais disponível para download ou importação em outros espaços. As cópias já instaladas em outros espaços são preservadas.",
  ],
  active: [
    "Desactiva esta versión antes de eliminarla.",
    "Disable this version before deleting it.",
    "Desative esta versão antes de excluí-la.",
  ],
} as const;

const bulkMessages = {
  selectAll: ["Seleccionar todos", "Select all", "Selecionar todos"],
  selectVisible: [
    "Seleccionar visibles",
    "Select visible",
    "Selecionar visíveis",
  ],
  selectionLimit: [
    "Filtra la lista o elige hasta %{count} plugins por operación.",
    "Filter the list or choose up to %{count} plugins per operation.",
    "Filtre a lista ou escolha até %{count} plugins por operação.",
  ],
  selectedCount: [
    "%{count} seleccionados",
    "%{count} selected",
    "%{count} selecionados",
  ],
  clearSelection: ["Limpiar selección", "Clear selection", "Limpar seleção"],
  disableSelected: [
    "Desactivar seleccionados",
    "Disable selected",
    "Desativar selecionados",
  ],
  deleteSelected: [
    "Eliminar del espacio",
    "Delete from workspace",
    "Excluir do espaço",
  ],
  deleteAll: ["Eliminar todos", "Delete all", "Excluir todos"],
  selectPlugin: [
    "Seleccionar %{label}",
    "Select %{label}",
    "Selecionar %{label}",
  ],
  bulkDeleteTitle: [
    "Eliminar %{count} plugins del espacio",
    "Delete %{count} plugins from workspace",
    "Excluir %{count} plugins do espaço",
  ],
  bulkDeleteSingleTitle: [
    "Eliminar %{label} del espacio",
    "Delete %{label} from workspace",
    "Excluir %{label} do espaço",
  ],
  bulkDeleteDescription: [
    "Se desactivarán si están activos y se eliminarán de este espacio %{count} plugins, junto con sus pantallas y colecciones propias del menú lateral. El catálogo compartido (R2) se conserva salvo que marques la opción inferior. Esta acción no se puede deshacer.",
    "This deactivates any active selections and permanently removes %{count} plugins from this workspace, along with their owned screens and collections from the sidebar. The shared catalog (R2) stays intact unless checked below. This cannot be undone.",
    "Isso desativará os selecionados ativos e excluirá permanentemente %{count} plugins deste espaço, junto com suas telas e coleções próprias do menu lateral. O catálogo compartilhado (R2) é preservado salvo se você marcar a opção abaixo. Esta ação não pode ser desfeita.",
  ],
  bulkDeleteConfirm: [
    "Eliminar del espacio",
    "Delete from workspace",
    "Excluir do espaço",
  ],
} as const;

type AdminOption = {
  key: string;
  label: string;
  initial: string;
  choices: { value: string; label: string }[];
};
type StoreItem = {
  manifest: PluginStoreManifest;
  version: string;
  sha256: string;
  sizeBytes: number;
  createdAt: string;
  declarations?: {
    personalScreen?: PersonalScreen;
    navigationSections?: PluginCategory[];
    actions: Array<{ id: string; kind: string }>;
    connectors: StoreConnectorDeclaration[];
    hasSettings: boolean;
    adminOptions?: AdminOption[];
  };
  installed: { version: string; enabled: boolean } | null;
};

type PluginInventory = {
  items: StoreItem[];
  bundled: ReadonlySet<string>;
  canDeleteFromRegistry: boolean;
};

const emptyInventory: PluginInventory = {
  items: [],
  bundled: new Set(),
  canDeleteFromRegistry: false,
};

type StatusFilter = "all" | "active" | "inactive" | "available" | "updates";

type GroupedPlugin = {
  id: string;
  latest: StoreItem;
  versions: StoreItem[];
  label: string;
  description: string;
  categories: StoreCategory[];
};

function isActive(item: StoreItem) {
  return item.installed?.enabled === true;
}

function hasUpdate(item: StoreItem) {
  return (
    item.installed !== null &&
    compareSolutionVersions(item.version, item.installed.version) > 0
  );
}

function statusOf(item: StoreItem): "active" | "inactive" | "available" {
  if (item.installed?.enabled === true) return "active";
  if (item.installed) return "inactive";
  return "available";
}

function formatBytes(sizeBytes: number) {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) return "—";
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  const kb = sizeBytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb < 10 ? 2 : 1)} MB`;
}

/**
 * El backend devuelve un artefacto por versión subida; la UI agrupa por
 * id y muestra solo la última versión para no repetir la misma tarjeta.
 */
function groupById(items: StoreItem[], locale: AppLocale): GroupedPlugin[] {
  const byId = new Map<string, StoreItem[]>();
  for (const item of items) {
    const list = byId.get(item.manifest.id);
    if (list) list.push(item);
    else byId.set(item.manifest.id, [item]);
  }
  return [...byId.entries()].map(([id, versions]) => {
    let latest = versions[0];
    for (const candidate of versions) {
      if (compareSolutionVersions(candidate.version, latest.version) > 0)
        latest = candidate;
    }
    const { manifest, declarations } = latest;
    return {
      id,
      latest,
      label: resolveLocalizedContent(manifest.label, manifest.labels, locale),
      description: resolveLocalizedContent(
        manifest.description,
        manifest.descriptions,
        locale,
      ),
      categories: storeCategories(manifest, declarations, locale),
      versions: [...versions].sort((a, b) =>
        compareSolutionVersions(b.version, a.version),
      ),
    };
  });
}

type PluginStoreProps = {
  onChanged: () => void | Promise<unknown>;
  hideBundledPlugins?: boolean;
};

export default function PluginStoreManager(props: PluginStoreProps) {
  const t = useMessages(automationMessages);
  const { search } = useLocation();
  if (new URLSearchParams(search).get("help") !== "vscode")
    return <PluginCatalog key={getStudioRuntime().tenantId} {...props} />;

  const tenantId = getStudioRuntime().tenantId;
  return (
    <div className="space-y-3">
      <Button asChild size="sm" variant="ghost">
        <Link to={`/plugins?tenantId=${tenantId ?? 0}`}>
          <span aria-hidden="true">←</span>
          {t("Mis plugins")}
        </Link>
      </Button>
      <PluginVscodeGuide tenantId={tenantId} />
    </div>
  );
}

function AdminOptions({
  item,
  fields,
  done,
  close,
}: {
  item: StoreItem;
  fields: AdminOption[];
  done: () => Promise<void>;
  close: () => void;
}) {
  const t = useMessages(automationMessages);
  const settingsT = useMessages(pluginStoreMessages);
  const installing = !item.installed;
  const path = "/extensions/" + item.manifest.id;
  const [snapshot, setSnapshot] = useState<{
    version: number;
    value: Record<string, unknown>;
  } | null>(installing ? { version: 0, value: {} } : null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"load" | "save" | null>(null);
  useEffect(() => {
    if (installing) return;
    let current = true;
    void api<{ data: { version: number; value: Record<string, unknown> } }>(
      path + "/settings",
    )
      .then((r) => {
        if (current) setSnapshot(r.data);
      })
      .catch(() => {
        if (current) setError("load");
      });
    return () => {
      current = false;
    };
  }, [installing, path]);
  async function save() {
    if (!snapshot || saving) return;
    setSaving(true);
    setError(null);
    const value = { ...snapshot.value };
    for (const f of fields) value[f.key] ??= f.initial;
    try {
      if (installing)
        await api(path + "/install", "POST", {
          adminOptions: value,
          sha256: item.sha256,
          version: item.version,
        });
      else
        await api(path + "/settings", "PUT", {
          value,
          version: snapshot.version,
        });
      close();
      await done();
    } catch {
      setError("save");
      setSaving(false);
    }
  }
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <SheetContent className="flex flex-col">
        <SheetHeader>
          <SheetTitle>
            {installing ? t("Instalar") : t("Configurar")} {item.manifest.label}
          </SheetTitle>
          <SheetDescription>
            {settingsT(
              "Estos ajustes se aplican a todos los usuarios de este espacio. Solo los administradores pueden modificarlos.",
            )}
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto px-4">
          {!snapshot && !error && (
            <p role="status">{settingsT("Cargando ajustes…")}</p>
          )}
          {snapshot &&
            fields.map((f) => (
              <label key={f.key} className="grid gap-2 text-sm font-medium">
                {f.label}
                <select
                  className="h-10 w-full rounded-md border bg-background px-3"
                  disabled={saving}
                  value={String(snapshot.value[f.key] ?? f.initial)}
                  onChange={(e) =>
                    setSnapshot({
                      ...snapshot,
                      value: { ...snapshot.value, [f.key]: e.target.value },
                    })
                  }
                >
                  {f.choices.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                {f.key === "aiProvider" && (
                  <span className="text-xs font-normal text-muted-foreground">
                    {(snapshot.value[f.key] ?? f.initial) === "workspace"
                      ? settingsT(
                          "Usa la configuración de OpenRouter de este espacio.",
                        )
                      : settingsT(
                          "Cada usuario debe conectar su propio Companion Runner.",
                        )}
                  </span>
                )}
              </label>
            ))}
          {error && (
            <p role="alert">
              {error === "load"
                ? settingsT("No se pudieron cargar los ajustes.")
                : settingsT(
                    "No se guardaron los ajustes. Vuelve a abrir el panel para comprobar la versión actual.",
                  )}
            </p>
          )}
        </div>
        <SheetFooter>
          <Button variant="outline" disabled={saving} onClick={close}>
            {t("Cancelar")}
          </Button>
          <Button disabled={saving || !snapshot} onClick={() => void save()}>
            {installing ? t("Instalar") : settingsT("Guardar ajustes")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function PluginCatalog({
  onChanged,
  hideBundledPlugins = false,
}: PluginStoreProps) {
  const t = useMessages(automationMessages);
  const filterT = useMessages(filterMessages);
  const moduleT = useMessages(workspaceModuleMessages);
  const deleteT = useMessages(deletionMessages);
  const bulkT = useMessages(bulkMessages);
  const ideT = useMessages(pluginIdeMessages);
  const settingsT = useMessages(pluginStoreMessages);
  const selectionLimitId = useId();
  const categoryCountId = useId();
  const navigate = useNavigate();
  const locale = useAppLocale();
  const fileRef = useRef<HTMLInputElement>(null);
  const listGeneration = useRef(0);
  const mutationInFlight = useRef(false);
  const needsInventoryRefreshRef = useRef(false);

  const [optionsItem, setOptionsItem] = useState<StoreItem | null>(null);
  const [inventory, setInventory] = useState(emptyInventory);
  const latestWorkspaceVersions = useRef(emptyInventory.items);
  const { items, bundled, canDeleteFromRegistry } = inventory;
  const [loading, setLoading] = useState(true);
  const [inventoryReady, setInventoryReady] = useState(false);
  const [mutation, setMutation] = useState<
    "change" | "upload" | "refresh" | null
  >(null);
  const [needsInventoryRefresh, setNeedsInventoryRefresh] = useState(false);
  const mutationPending = mutation !== null;
  const writesBlocked = mutationPending || needsInventoryRefresh;
  const uploading = mutation === "upload";
  const [error, setError] = useState("");
  const [openPluginId, setOpenPluginId] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const urlCategories = useMemo(
    () =>
      new Set(params.getAll("category").map(pluginCategoryId).filter(Boolean)),
    [params],
  );
  // Router navigation may still be rendering a long list when the next
  // checkbox is pressed. Apply each selection immediately to the open sheet.
  const [selectedCategories, showCategories] = useOptimistic(urlCategories);
  const hasCategoryFilter = selectedCategories.size > 0;
  function changeCategories(selected: Set<string>) {
    const next = new URLSearchParams(params);
    next.delete("category");
    for (const category of selected) next.append("category", category);
    startTransition(() => {
      showCategories(selected);
      setParams(next, { replace: true });
    });
  }
  function toggleCategory(id: string) {
    const selected = new Set(selectedCategories);
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    changeCategories(selected);
  }
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [deleteTarget, setDeleteTarget] = useState<{
    group: GroupedPlugin;
    version?: string;
  } | null>(null);
  const [deleteFromRegistry, setDeleteFromRegistry] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDeleteGroups, setBulkDeleteGroups] = useState<
    GroupedPlugin[] | null
  >(null);
  const [bulkDeleteFromRegistry, setBulkDeleteFromRegistry] = useState(false);

  function confirmDeletion(group: GroupedPlugin, version?: string) {
    setDeleteFromRegistry(canDeleteFromRegistry);
    setDeleteTarget({ group, version });
  }

  function confirmBulkDeletion(groups: GroupedPlugin[]) {
    if (!groups.length || groups.length > PLUGIN_STORE_MAX_BULK_PLUGINS) return;
    setBulkDeleteFromRegistry(false);
    setBulkDeleteGroups(groups);
  }

  const message = (reason: unknown) =>
    reason instanceof Error
      ? reason.message
      : t("No se pudo actualizar el plugin. Intenta de nuevo.");

  async function loadItems() {
    const [response, solutions] = await Promise.all([
      api<{ data: StoreItem[]; canDeleteFromRegistry?: boolean }>(
        "/plugin-store",
      ),
      hideBundledPlugins
        ? api<{ data: { manifest: { requires: string[] } }[] }>("/solutions")
        : Promise.resolve({ data: [] }),
    ]);
    const bundled = new Set(
      solutions.data.flatMap(({ manifest }) => manifest.requires),
    );
    return {
      items: response.data,
      bundled,
      canDeleteFromRegistry: response.canDeleteFromRegistry === true,
    };
  }

  function updateInventory(next: PluginInventory) {
    latestWorkspaceVersions.current = next.items;
    setInventory(next);
  }

  async function reload() {
    const generation = ++listGeneration.current;
    try {
      const response = await loadItems();
      if (generation === listGeneration.current) {
        updateInventory(response);
        setInventoryReady(true);
        setError("");
        return true;
      }
      return false;
    } catch (reason) {
      if (generation === listGeneration.current && isReadAccessDenied(reason)) {
        updateInventory(emptyInventory);
        setInventoryReady(false);
        setOpenPluginId(null);
        setDeleteTarget(null);
        setBulkDeleteGroups(null);
        setError(message(reason));
      }
      throw reason;
    }
  }

  async function reloadRemoteChanges() {
    if (needsInventoryRefreshRef.current) {
      await runMutation(reconcileInventory, "refresh");
      return;
    }
    if (await reload()) {
      setOpenPluginId(null);
      setDeleteTarget(null);
      setBulkDeleteGroups(null);
    }
  }

  const remoteChanges = useRealtimeRefresh({
    topics: ["studio"],
    tenantId: getStudioRuntime().tenantId,
    blocked:
      mutationPending ||
      openPluginId !== null ||
      deleteTarget !== null ||
      bulkDeleteGroups !== null,
    refresh: reloadRemoteChanges,
    accepts: (event) => event.collection === "objects",
  });

  async function fetchInitial() {
    setLoading(true);
    setError("");
    try {
      await reload();
    } catch (reason) {
      setError(message(reason));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    const generation = ++listGeneration.current;
    loadItems()
      .then((response) => {
        if (active && generation === listGeneration.current) {
          updateInventory(response);
          setInventoryReady(true);
        }
      })
      .catch((reason) => {
        if (active && generation === listGeneration.current) {
          if (isReadAccessDenied(reason)) updateInventory(emptyInventory);
          setError(message(reason));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (generation === listGeneration.current) listGeneration.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function runMutation(
    operation: () => Promise<void>,
    kind: "change" | "upload" | "refresh" = "change",
  ) {
    if (
      mutationInFlight.current ||
      (needsInventoryRefreshRef.current && kind !== "refresh")
    )
      return;
    mutationInFlight.current = true;
    setMutation(kind);
    try {
      await operation();
    } finally {
      mutationInFlight.current = false;
      setMutation(null);
    }
  }

  async function reconcileInventory() {
    let refreshed = false;
    try {
      if (await reload()) {
        await onChanged();
        refreshed = true;
      }
    } catch {
      // The write was confirmed. Keep recovery on the read path.
    }
    needsInventoryRefreshRef.current = !refreshed;
    setNeedsInventoryRefresh(!refreshed);
  }

  function run(operation: () => Promise<unknown>, kind?: "upload") {
    return runMutation(async () => {
      setError("");
      try {
        await operation();
      } catch (reason) {
        setError(message(reason));
        return;
      }
      await reconcileInventory();
    }, kind);
  }

  async function upload(file: File) {
    try {
      await run(async () => {
        if (!/\.zip$/i.test(file.name))
          throw new Error(t("El archivo debe ser un .zip válido."));
        const form = new FormData();
        form.set("file", file);
        await api("/plugin-store/upload", "POST", form);
      }, "upload");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const grouped = useMemo(
    () =>
      groupById(items, locale).filter(
        ({ id, latest }) =>
          !bundled.has(id) || (isActive(latest) && hasUpdate(latest)),
      ),
    [items, bundled, locale],
  );

  // Applications own the lifecycle of their dependencies. Expose a pinned
  // update for an active installation, never independent or bulk management.
  const standalone = useMemo(
    () => grouped.filter(({ id }) => !bundled.has(id)),
    [grouped, bundled],
  );

  const matching = useMemo(() => {
    const normalized = normalizePluginSearch(query);
    return grouped.filter(
      ({ latest: item, label, description, categories }) => {
        if (statusFilter === "updates") {
          if (!hasUpdate(item)) return false;
        } else if (statusFilter !== "all" && statusOf(item) !== statusFilter) {
          return false;
        }
        if (!normalized) return true;
        const terms = [
          item.manifest.id,
          label,
          description,
          item.version,
          ...categories.flatMap((category) => [category.id, category.label]),
        ];
        return normalizePluginSearch(terms.join(" ")).includes(normalized);
      },
    );
  }, [grouped, query, statusFilter]);

  // Count each latest plugin once per category, before applying the category
  // selection so other choices remain discoverable while narrowing the list.
  const categoryOptions = useMemo(() => {
    const options = new Map<string, StoreCategory & { count: number }>();
    for (const group of grouped)
      for (const category of group.categories)
        if (!options.has(category.id))
          options.set(category.id, { ...category, count: 0 });
    for (const group of matching)
      for (const category of group.categories)
        options.get(category.id)!.count++;
    return [...options.values()].sort((a, b) =>
      compareStoreCategories(a, b, locale),
    );
  }, [grouped, matching, locale]);

  const filtered = useMemo(
    () =>
      matching
        .filter(
          ({ categories }) =>
            !selectedCategories.size ||
            categories.some(({ id }) => selectedCategories.has(id)),
        )
        .sort((a, b) => a.label.localeCompare(b.label, locale)),
    [matching, selectedCategories, locale],
  );

  const isFiltering =
    hasCategoryFilter || query.trim() !== "" || statusFilter !== "all";

  const groupIds = useMemo(
    () => new Set(standalone.map((group) => group.id)),
    [standalone],
  );
  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => groupIds.has(id)),
    [selectedIds, groupIds],
  );
  const selectedSet = useMemo(
    () => new Set(validSelectedIds),
    [validSelectedIds],
  );
  const filteredIds = useMemo(
    () => filtered.map((group) => group.id).filter((id) => groupIds.has(id)),
    [filtered, groupIds],
  );
  const unselectedFilteredIds = filteredIds.filter(
    (id) => !selectedSet.has(id),
  );
  const allFilteredSelected =
    filteredIds.length > 0 && unselectedFilteredIds.length === 0;
  const someFilteredSelected =
    unselectedFilteredIds.length < filteredIds.length;
  const exceedsBulkLimit = standalone.length > PLUGIN_STORE_MAX_BULK_PLUGINS;
  const selectionAtLimit =
    validSelectedIds.length >= PLUGIN_STORE_MAX_BULK_PLUGINS;
  const canSelectFiltered =
    validSelectedIds.length + unselectedFilteredIds.length <=
    PLUGIN_STORE_MAX_BULK_PLUGINS;
  const selectedGroups = useMemo(
    () => standalone.filter((group) => selectedSet.has(group.id)),
    [standalone, selectedSet],
  );
  const selectedActiveIds = useMemo(
    () =>
      selectedGroups
        .filter((group) => isActive(group.latest))
        .map((group) => group.id),
    [selectedGroups],
  );

  function togglePluginSelection(id: string, checked: boolean) {
    setSelectedIds((prev) => {
      const next = prev.filter(
        (itemId) => groupIds.has(itemId) && itemId !== id,
      );
      if (checked && next.length >= PLUGIN_STORE_MAX_BULK_PLUGINS) return prev;
      if (checked) next.push(id);
      return next;
    });
  }

  function toggleSelectAllFiltered() {
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredIds);
      setSelectedIds(validSelectedIds.filter((id) => !filteredSet.has(id)));
      return;
    }
    if (canSelectFiltered)
      setSelectedIds([...validSelectedIds, ...unselectedFilteredIds]);
  }

  const updateCount = grouped.filter(({ latest }) => hasUpdate(latest)).length;
  const updatesComplete =
    statusFilter === "updates" &&
    updateCount === 0 &&
    !query.trim() &&
    !hasCategoryFilter &&
    !needsInventoryRefresh &&
    !error;
  const EmptyIcon = updatesComplete ? Check : Search;
  const filterCount = selectedCategories.size + Number(statusFilter !== "all");

  function resetFilters() {
    if (hasCategoryFilter) changeCategories(new Set());
    setStatusFilter("all");
  }

  function clearFilters() {
    resetFilters();
    setQuery("");
  }

  const bulkDeleteSingleLabel =
    bulkDeleteGroups?.length === 1 ? bulkDeleteGroups[0].label : "";
  const deleteLabel = deleteTarget?.group.label ?? "";

  const filters: Array<{ value: StatusFilter; label: string }> = [
    { value: "all", label: t("Todos") },
    { value: "active", label: t("Activos") },
    { value: "inactive", label: t("Inactivos") },
    { value: "available", label: t("Disponibles") },
    { value: "updates", label: t("Con actualización") },
  ];

  function openPluginStudio(source?: { id: string; version: string }) {
    const params = new URLSearchParams();
    params.set("tenantId", String(getStudioRuntime().tenantId ?? 0));
    if (source) {
      params.set("source", source.id);
      params.set("version", source.version);
    }
    navigate(`/plugin-studio?${params.toString()}`);
  }

  return (
    <section aria-label={t("Mis plugins")} className="space-y-5">
      {optionsItem?.declarations?.adminOptions && (
        <AdminOptions
          item={optionsItem}
          fields={optionsItem.declarations.adminOptions}
          close={() => setOptionsItem(null)}
          done={reconcileInventory}
        />
      )}
      <RemoteChangesNotice
        {...remoteChanges}
        changed={remoteChanges.changed && !needsInventoryRefresh}
        disabled={mutationPending}
      />
      {needsInventoryRefresh ? (
        <div className="savia-surface-card">
          <PluginInventoryRefreshNotice
            disabled={mutationPending}
            onRetry={() => void runMutation(reconcileInventory, "refresh")}
          />
        </div>
      ) : null}

      <div className="savia-surface-card @container overflow-hidden">
        <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            {t("Mis plugins")}
          </h2>
          <StudioHelpTooltip
            label={t("Cómo funcionan los plugins del store")}
            side="bottom"
          >
            {t(
              "Sube un .zip con savia-extension.json y dist/plugin.js compilado. Solo es visible en este espacio.",
            )}
          </StudioHelpTooltip>
          <span className="ms-auto flex flex-wrap gap-2 @max-[32rem]:grid @max-[32rem]:w-full @max-[32rem]:grid-cols-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => openPluginStudio()}
            >
              {ideT("title")}
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".zip"
              className="hidden"
              aria-label={t("Subir plugin")}
              disabled={writesBlocked}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload(file);
              }}
            />
            <Button
              size="sm"
              disabled={writesBlocked}
              onClick={() => fileRef.current?.click()}
            >
              <Upload aria-hidden="true" />
              {uploading ? t("Subiendo…") : t("Subir plugin")}
            </Button>
          </span>
        </header>

        <div className="@container flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <div className="relative min-w-0 flex-1 basis-36">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              className={`min-h-11 ps-9 [&::-webkit-search-cancel-button]:hidden ${query ? "pe-11" : "pe-3"}`}
              aria-label={t("Buscar plugins")}
              placeholder={t("Buscar plugins")}
              title={t("Buscar por nombre, categoría, descripción o ID…")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && query) {
                  event.preventDefault();
                  setQuery("");
                }
              }}
            />
            {query ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="absolute top-1/2 end-0 size-11 -translate-y-1/2 p-0"
                aria-label={t("Limpiar búsqueda")}
                onClick={() => setQuery("")}
              >
                <X aria-hidden="true" />
              </Button>
            ) : null}
          </div>
          <Sheet>
            <SheetTrigger asChild>
              <Button
                aria-label={
                  filterCount
                    ? `${filterT("title")} (${filterCount})`
                    : filterT("title")
                }
                variant={filterCount ? "secondary" : "outline"}
                className="min-h-11 min-w-11 shrink-0 gap-2"
              >
                <SlidersHorizontal aria-hidden="true" />
                <span className="@max-[17rem]:sr-only">{filterT("title")}</span>
                {filterCount > 0 && (
                  <span className="grid size-5 place-items-center rounded-full bg-primary text-xs text-primary-foreground">
                    {filterCount}
                  </span>
                )}
              </Button>
            </SheetTrigger>
            <SheetContent className="w-[min(22rem,100vw)] gap-0">
              <SheetHeader className="border-b pe-10">
                <SheetTitle>{filterT("title")}</SheetTitle>
                <SheetDescription aria-live="polite">
                  {t("Mostrando %{value0} de %{value1} plugins", {
                    value0: filtered.length,
                    value1: grouped.length,
                  })}
                </SheetDescription>
              </SheetHeader>
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
                <fieldset className="min-w-0">
                  <legend className="mb-2 text-sm font-semibold">
                    {t("Filtrar por estado")}
                  </legend>
                  <div className="flex flex-wrap gap-1">
                    {filters.map((filter) => (
                      <Button
                        key={filter.value}
                        type="button"
                        size="sm"
                        variant={
                          statusFilter === filter.value ? "secondary" : "ghost"
                        }
                        aria-pressed={statusFilter === filter.value}
                        onClick={() => setStatusFilter(filter.value)}
                      >
                        {filter.label}
                        {statusFilter === filter.value && (
                          <Check aria-hidden="true" />
                        )}
                      </Button>
                    ))}
                  </div>
                </fieldset>
                {categoryOptions.length > 0 && (
                  <fieldset className="min-w-0">
                    <legend className="mb-2 w-full border-t pt-4 text-sm font-semibold">
                      {filterT("categories")}
                    </legend>
                    {categoryOptions.map(({ id, label, count }, index) => (
                      <Label
                        key={id}
                        className="min-h-11 cursor-pointer gap-3 rounded-md px-3 py-2 leading-snug hover:bg-muted"
                      >
                        <Checkbox
                          aria-label={label}
                          aria-describedby={`${categoryCountId}-${index}`}
                          checked={selectedCategories.has(id)}
                          onCheckedChange={() => toggleCategory(id)}
                        />
                        <span className="min-w-0 flex-1 wrap-anywhere">
                          {label}
                        </span>
                        <span
                          id={`${categoryCountId}-${index}`}
                          className="text-xs font-normal text-muted-foreground tabular-nums"
                        >
                          {count}
                        </span>
                      </Label>
                    ))}
                  </fieldset>
                )}
              </div>
              <SheetFooter className="border-t">
                <SheetClose asChild>
                  <Button>{filterT("results")}</Button>
                </SheetClose>
                <Button
                  variant="ghost"
                  disabled={!filterCount}
                  onClick={resetFilters}
                >
                  {filterT("clear")}
                </Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
          {!loading &&
            (statusFilter === "updates" ||
              (updateCount > 0 && !query.trim() && !hasCategoryFilter)) && (
              <Button
                type="button"
                variant={statusFilter === "updates" ? "secondary" : "outline"}
                className="min-h-11 gap-2 @max-[32rem]:w-full"
                aria-pressed={statusFilter === "updates"}
                onClick={() =>
                  setStatusFilter(
                    statusFilter === "updates" ? "all" : "updates",
                  )
                }
              >
                <ArrowUpCircle aria-hidden="true" />
                {settingsT("Actualizaciones")} ({updateCount})
              </Button>
            )}
          {hasCategoryFilter && !loading && (
            <div className="flex min-w-0 basis-full flex-wrap gap-1.5">
              {[...selectedCategories].map((id) => {
                const label =
                  categoryOptions.find((category) => category.id === id)
                    ?.label ?? storeCategoryLabel(id, locale);
                return (
                  <Button
                    key={id}
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="min-w-0 max-w-full"
                    aria-label={filterT("removeCategory", { label })}
                    onClick={() => toggleCategory(id)}
                  >
                    <span className="truncate">{label}</span>
                    <X aria-hidden="true" />
                  </Button>
                );
              })}
            </div>
          )}
        </div>

        {!loading && standalone.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/20 px-4 py-2 @min-[32rem]:px-6 @min-[32rem]:py-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="select-all-plugins"
                  checked={
                    allFilteredSelected
                      ? true
                      : someFilteredSelected
                        ? "indeterminate"
                        : false
                  }
                  disabled={
                    writesBlocked ||
                    filteredIds.length === 0 ||
                    !canSelectFiltered
                  }
                  aria-describedby={
                    !canSelectFiltered ? selectionLimitId : undefined
                  }
                  onCheckedChange={toggleSelectAllFiltered}
                />
                <Label
                  htmlFor="select-all-plugins"
                  className="cursor-pointer text-xs font-medium"
                >
                  {isFiltering ? bulkT("selectVisible") : bulkT("selectAll")}
                </Label>
              </div>
              <span
                aria-live="polite"
                className="text-xs text-muted-foreground"
              >
                {t("Mostrando %{value0} de %{value1} plugins", {
                  value0: filtered.length,
                  value1: grouped.length,
                })}
              </span>
              {validSelectedIds.length > 0 ? (
                <div className="flex items-center gap-1.5">
                  <Badge variant="secondary">
                    {bulkT("selectedCount", {
                      count: validSelectedIds.length,
                    })}
                  </Badge>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    disabled={writesBlocked}
                    onClick={() => setSelectedIds([])}
                  >
                    {bulkT("clearSelection")}
                  </Button>
                </div>
              ) : null}
            </div>
            {validSelectedIds.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={writesBlocked || selectedActiveIds.length === 0}
                  onClick={() =>
                    void run(async () => {
                      await api("/plugin-store/bulk", "POST", {
                        action: "disable",
                        ids: selectedActiveIds,
                      });
                      setSelectedIds([]);
                    })
                  }
                >
                  {bulkT("disableSelected")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={writesBlocked}
                  onClick={() => confirmBulkDeletion(selectedGroups)}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  {bulkT("deleteSelected")}
                </Button>
              </div>
            ) : null}
            {exceedsBulkLimit ? (
              <p
                id={selectionLimitId}
                className="basis-full text-xs text-muted-foreground"
              >
                {bulkT("selectionLimit", {
                  count: PLUGIN_STORE_MAX_BULK_PLUGINS,
                })}
              </p>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="mx-6 mt-5 flex flex-wrap items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm"
          >
            <p className="min-w-0 flex-1 text-destructive">{error}</p>
            {needsInventoryRefresh ? null : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={mutationPending}
                onClick={() => void fetchInitial()}
              >
                {t("Reintentar")}
              </Button>
            )}
          </div>
        ) : null}

        {loading ? (
          <div className="h-64">
            <PwaSplash contained message={t("Cargando…")} />
          </div>
        ) : grouped.length === 0 &&
          needsInventoryRefresh ? null : grouped.length === 0 &&
          !updatesComplete ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <span className="flex size-11 items-center justify-center rounded-full bg-muted">
              <PackageOpen
                aria-hidden="true"
                className="size-5 text-muted-foreground"
              />
            </span>
            <p className="text-sm font-medium text-foreground">
              {t("Aún no subiste plugins a este espacio.")}
            </p>
            <p className="max-w-sm text-sm text-muted-foreground">
              {t(
                "Sube tu primer plugin para ampliar las capacidades de este espacio.",
              )}
            </p>
            <Button
              type="button"
              size="sm"
              className="mt-2"
              disabled={writesBlocked}
              onClick={() => fileRef.current?.click()}
            >
              <Upload aria-hidden="true" />
              {uploading ? t("Subiendo…") : t("Subir plugin")}
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <span className="flex size-11 items-center justify-center rounded-full bg-muted">
              <EmptyIcon
                aria-hidden="true"
                className="size-5 text-muted-foreground"
              />
            </span>
            <p className="text-sm font-medium text-foreground" role="status">
              {updatesComplete
                ? settingsT("No hay actualizaciones pendientes.")
                : t("No hay coincidencias para esta búsqueda.")}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-2"
              onClick={clearFilters}
            >
              {updatesComplete
                ? settingsT("Ver todos los plugins")
                : t("Limpiar búsqueda y filtros")}
            </Button>
          </div>
        ) : (
          <div className="@container divide-y border-t" role="list">
            {filtered.map((group) => {
              const { latest: item, label, description, categories } = group;
              if (bundled.has(group.id)) {
                if (!item.installed?.enabled || !hasUpdate(item)) return null;
                return (
                  <div
                    key={group.id}
                    role="listitem"
                    className="flex min-h-16 flex-wrap items-center justify-between gap-3 px-4 py-2"
                  >
                    <div className="min-w-0 flex-1 basis-44 wrap-anywhere">
                      <h3 className="text-sm font-semibold">{label}</h3>
                      <p className="text-xs text-muted-foreground">
                        {settingsT("Incluido en una aplicación")} · v
                        {item.installed.version} → v{item.version}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-11 @max-[24rem]:w-full"
                      disabled={writesBlocked}
                      aria-label={settingsT(
                        "Actualizar %{label} a %{version}",
                        {
                          label,
                          version: item.version,
                        },
                      )}
                      onClick={() =>
                        void run(() =>
                          api(
                            `/extensions/${encodeURIComponent(group.id)}/install?update=enabled`,
                            "POST",
                            { version: item.version, sha256: item.sha256 },
                          ),
                        )
                      }
                    >
                      <ArrowUpCircle aria-hidden="true" />
                      {settingsT("Actualizar")}
                    </Button>
                  </div>
                );
              }
              const categoryNames = categories
                .filter(({ id }) => id !== "uncategorized")
                .map(({ label }) => label)
                .join(", ");
              const active = isActive(item);
              const updateAvailable = hasUpdate(item);
              const updateLabel = active
                ? settingsT("Actualizar")
                : settingsT("Actualizar y activar");
              const installed = group.versions.find(
                (version) => version.version === item.installed?.version,
              );
              const configurable =
                active && !!installed?.declarations?.adminOptions?.length;
              const hostPath = personalPluginPath(
                group.id,
                installed?.declarations?.personalScreen,
              );
              const workspaceModule =
                hostPath ??
                personalPluginPath(group.id, item.declarations?.personalScreen);
              const open = !hostPath && openPluginId === item.manifest.id;
              const compactActions =
                item.installed && !configurable && !updateAvailable;
              const selected = selectedSet.has(group.id);
              const Icon = pluginIcons.get(group.id) ?? Puzzle;
              return (
                <article
                  key={group.id}
                  role="listitem"
                  className={`relative grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 px-3 @min-[48rem]:grid-cols-[auto_minmax(0,1fr)_auto] ${selected ? "bg-secondary/40" : ""}`}
                >
                  <div className="flex h-16 items-center">
                    <Checkbox
                      className="shrink-0"
                      checked={selected}
                      disabled={
                        writesBlocked || (!selected && selectionAtLimit)
                      }
                      aria-label={bulkT("selectPlugin", { label })}
                      onCheckedChange={(value) =>
                        togglePluginSelection(group.id, value === true)
                      }
                    />
                  </div>
                  <div className="min-w-0">
                    <details className="group/row">
                      <summary
                        aria-label={moduleT("details", { label })}
                        className={`flex min-h-16 cursor-pointer list-none items-center gap-2 rounded-md py-3 text-start outline-offset-2 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden ${compactActions ? (active ? "@max-[48rem]:pe-24" : "@max-[48rem]:pe-12") : ""}`}
                      >
                        <ChevronDown
                          aria-hidden="true"
                          className="size-4 shrink-0 -rotate-90 text-muted-foreground group-open/row:rotate-0"
                        />
                        <span className="flex size-9 @max-[24rem]:hidden shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                          <Icon aria-hidden="true" className="size-5" />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 @min-[48rem]:grid @min-[48rem]:grid-cols-[minmax(0,1fr)_auto]">
                          <span
                            className="min-w-0 wrap-anywhere text-sm font-semibold"
                            role="heading"
                            aria-level={3}
                            title={label}
                          >
                            {label}
                          </span>
                          <span className="@container/meta order-last block w-full min-w-0 wrap-anywhere text-xs text-muted-foreground">
                            <span
                              className={
                                updateAvailable
                                  ? undefined
                                  : "block truncate group-open/row:whitespace-normal"
                              }
                            >
                              v
                              <span>
                                {item.installed?.version ?? item.version}
                              </span>{" "}
                              ·{" "}
                              {updateAvailable
                                ? t("Actualización disponible")
                                : formatBytes(item.sizeBytes)}
                              {categoryNames && (
                                <span
                                  className={`hidden group-open/row:inline ${updateAvailable ? "" : "@min-[12rem]/meta:inline"}`}
                                  title={categoryNames}
                                >
                                  {" "}
                                  · {categoryNames}
                                </span>
                              )}
                            </span>
                          </span>
                          <Badge
                            className="gap-1.5 @max-[48rem]:border-0 @max-[48rem]:bg-transparent @max-[48rem]:p-0 @max-[48rem]:text-muted-foreground @min-[48rem]:row-span-2"
                            variant={active ? "secondary" : "outline"}
                          >
                            <span
                              aria-hidden="true"
                              className={
                                active
                                  ? "size-1.5 rounded-full bg-primary"
                                  : "size-1.5 rounded-full bg-muted-foreground"
                              }
                            />
                            {active
                              ? t("Activa")
                              : item.installed
                                ? t("Inactiva")
                                : t("Disponible")}
                          </Badge>
                        </span>
                      </summary>
                      <div className="mb-3 rounded-lg bg-muted/35 px-3 py-3 @min-[32rem]:ms-6 @min-[32rem]:px-4">
                        <p
                          className="break-words text-sm text-muted-foreground"
                          title={description}
                        >
                          {description}
                        </p>
                        {updateAvailable && (
                          <p className="mt-1 text-xs font-medium text-primary">
                            {t("Versión")} {item.version} ·{" "}
                            {formatBytes(item.sizeBytes)}
                          </p>
                        )}
                        {item.manifest.requires.length > 0 && (
                          <p className="mt-1 wrap-anywhere text-xs text-muted-foreground">
                            {t(" · Requiere: %{value0}", {
                              value0: item.manifest.requires.join(", "),
                            })}
                          </p>
                        )}
                        <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
                          <ShieldCheck
                            aria-hidden="true"
                            className="mt-0.5 size-3.5 shrink-0"
                          />
                          <span>
                            {workspaceModule
                              ? moduleT("session")
                              : t(
                                  "Se ejecuta aislado: sin acceso a tus credenciales ni a otros espacios.",
                                )}
                          </span>
                        </p>
                        <div className="pt-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                openPluginStudio({
                                  id: item.manifest.id,
                                  version: item.version,
                                })
                              }
                            >
                              <Pencil aria-hidden="true" />
                              {ideT("editLatest")}
                            </Button>
                            <Button
                              size="icon"
                              className="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              variant="ghost"
                              disabled={
                                writesBlocked ||
                                (active &&
                                  item.installed?.version === item.version)
                              }
                              title={
                                active &&
                                item.installed?.version === item.version
                                  ? deleteT("active")
                                  : deleteT("version")
                              }
                              aria-label={`${deleteT("version")} ${label} ${item.version}`}
                              onClick={() =>
                                confirmDeletion(group, item.version)
                              }
                            >
                              <Trash2 aria-hidden="true" className="size-4" />
                            </Button>
                            {!active ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={writesBlocked}
                                onClick={() => confirmDeletion(group)}
                                aria-label={t("Eliminar %{value0}", {
                                  value0: label,
                                })}
                              >
                                {t("Eliminar")}
                              </Button>
                            ) : null}
                          </div>
                          {group.versions.length > 1 ? (
                            <details className="group/history mt-3 border-t text-sm">
                              <summary className="flex cursor-pointer list-none items-center gap-2 pt-3 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                                <History
                                  aria-hidden="true"
                                  className="size-4"
                                />
                                <span>
                                  {ideT("olderVersions", {
                                    count: group.versions.length - 1,
                                  })}
                                </span>
                                <ChevronDown
                                  aria-hidden="true"
                                  className="ms-auto size-4 group-open/history:rotate-180"
                                />
                              </summary>
                              <div className="mt-2 max-h-52 divide-y overflow-y-auto rounded-md border bg-background">
                                {group.versions.slice(1).map((version) => (
                                  <div
                                    key={version.version}
                                    className="flex items-center gap-2 ps-3 pe-1 py-1 hover:bg-muted/40"
                                  >
                                    <span className="min-w-0 flex-1 wrap-anywhere font-mono text-xs">
                                      {version.version}
                                    </span>
                                    <div className="flex shrink-0 items-center gap-1">
                                      <Button
                                        size="sm"
                                        title={ideT("useAsBase")}
                                        className="h-8 text-xs text-primary @max-[24rem]:w-8 @max-[24rem]:px-0"
                                        variant="ghost"
                                        onClick={() =>
                                          openPluginStudio({
                                            id: version.manifest.id,
                                            version: version.version,
                                          })
                                        }
                                      >
                                        <Copy aria-hidden="true" />
                                        <span className="@max-[24rem]:sr-only">
                                          {ideT("useAsBase")}
                                        </span>
                                      </Button>
                                      <Button
                                        size="icon"
                                        className="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                        variant="ghost"
                                        disabled={
                                          writesBlocked ||
                                          (active &&
                                            item.installed?.version ===
                                              version.version)
                                        }
                                        title={
                                          active &&
                                          item.installed?.version ===
                                            version.version
                                            ? deleteT("active")
                                            : deleteT("version")
                                        }
                                        aria-label={`${deleteT("version")} ${label} ${version.version}`}
                                        onClick={() =>
                                          confirmDeletion(
                                            group,
                                            version.version,
                                          )
                                        }
                                      >
                                        <Trash2
                                          aria-hidden="true"
                                          className="size-4"
                                        />
                                      </Button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </details>
                          ) : null}
                        </div>
                        {active &&
                        (item.declarations?.connectors.length ?? 0) > 0 ? (
                          <StoreConnections
                            extensionId={item.manifest.id}
                            connectors={item.declarations!.connectors}
                            mutationPending={writesBlocked}
                            runMutation={runMutation}
                          />
                        ) : null}
                      </div>
                    </details>
                  </div>
                  <div
                    className={`col-span-full flex min-w-0 flex-wrap items-center gap-1.5 pb-3 @min-[48rem]:col-span-1 @min-[48rem]:max-w-[30rem] @min-[48rem]:justify-end @min-[48rem]:pt-2.5 ${compactActions ? "@max-[48rem]:absolute @max-[48rem]:end-3 @max-[48rem]:top-2.5 @max-[48rem]:gap-0 @max-[48rem]:pb-0 @max-[48rem]:[&>button]:w-11" : ""}`}
                  >
                    {configurable && installed ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="min-h-11 max-w-full flex-auto whitespace-normal @min-[48rem]:flex-none"
                        title={settingsT("Ajustes del plugin")}
                        aria-label={settingsT("Configurar %{label}", { label })}
                        disabled={writesBlocked}
                        onClick={() => setOptionsItem(installed)}
                      >
                        <SlidersHorizontal aria-hidden="true" />
                        {t("Configurar")}
                      </Button>
                    ) : null}
                    {!item.installed ? (
                      <Button
                        size="sm"
                        className="min-h-11 max-w-full flex-auto whitespace-normal @min-[48rem]:flex-none"
                        disabled={writesBlocked}
                        onClick={() =>
                          item.declarations?.adminOptions?.length
                            ? setOptionsItem(item)
                            : void run(() =>
                                api(
                                  `/extensions/${item.manifest.id}/install`,
                                  "POST",
                                ),
                              )
                        }
                        title={t("Instalar")}
                        aria-label={t("Instalar %{value0}", {
                          value0: label,
                        })}
                      >
                        <Download aria-hidden="true" />
                        {t("Instalar")}
                      </Button>
                    ) : (
                      <>
                        {updateAvailable ? (
                          <Button
                            size="sm"
                            className="min-h-11 max-w-full flex-auto whitespace-normal @min-[48rem]:flex-none"
                            disabled={writesBlocked}
                            onClick={() =>
                              void run(() =>
                                api(
                                  `/extensions/${item.manifest.id}/install`,
                                  "POST",
                                ),
                              )
                            }
                            title={updateLabel}
                            aria-label={`${updateLabel} ${label}`}
                          >
                            <ArrowUpCircle aria-hidden="true" />
                            {updateLabel}
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          className="min-h-11 max-w-full flex-auto whitespace-normal @min-[48rem]:flex-none"
                          variant="ghost"
                          disabled={writesBlocked}
                          onClick={() =>
                            void run(() =>
                              api(`/extensions/${item.manifest.id}`, "PATCH", {
                                enabled: !item.installed!.enabled,
                              }),
                            )
                          }
                          title={
                            item.installed.enabled
                              ? t("Desactivar")
                              : t("Activar")
                          }
                          aria-label={`${item.installed.enabled ? t("Desactivar") : t("Activar")} ${label}`}
                        >
                          <Power
                            aria-hidden="true"
                            className={
                              item.installed.enabled
                                ? "text-primary"
                                : "text-muted-foreground"
                            }
                          />
                          <span
                            className={
                              compactActions
                                ? "@max-[48rem]:sr-only"
                                : undefined
                            }
                          >
                            {item.installed.enabled
                              ? t("Desactivar")
                              : t("Activar")}
                          </span>
                        </Button>
                      </>
                    )}
                    {active ? (
                      <Button
                        size="sm"
                        className="min-h-11 max-w-full flex-auto whitespace-normal @min-[48rem]:flex-none"
                        variant="ghost"
                        onClick={() =>
                          hostPath
                            ? navigate(hostPath)
                            : setOpenPluginId(open ? null : item.manifest.id)
                        }
                        disabled={Boolean(hostPath) && writesBlocked}
                        title={open ? t("Ocultar") : t("Ver")}
                        aria-label={t("Ver plugin %{value0}", {
                          value0: label,
                        })}
                        aria-expanded={hostPath ? undefined : open}
                      >
                        {open ? (
                          <EyeOff aria-hidden="true" />
                        ) : (
                          <Eye aria-hidden="true" />
                        )}
                        <span
                          className={
                            compactActions ? "@max-[48rem]:sr-only" : undefined
                          }
                        >
                          {open ? t("Ocultar") : t("Ver")}
                        </span>
                      </Button>
                    ) : null}
                  </div>
                  {active && open ? (
                    <div className="col-span-full min-w-0 pb-3">
                      <CustomPluginFrame
                        pluginId={item.manifest.id}
                        installationVersion={item.installed?.version}
                        title={label}
                      />
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
        {!loading &&
        standalone.length > 0 &&
        !isFiltering &&
        validSelectedIds.length === 0 ? (
          <div className="flex justify-end border-t px-3 py-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11 text-destructive hover:text-destructive"
              disabled={writesBlocked || exceedsBulkLimit}
              aria-describedby={exceedsBulkLimit ? selectionLimitId : undefined}
              onClick={() => confirmBulkDeletion(standalone)}
            >
              <Trash2 aria-hidden="true" className="size-4" />
              {bulkT("deleteAll")}
            </Button>
          </div>
        ) : null}
      </div>

      <PluginRegistry
        key={getStudioRuntime().tenantId}
        configureInstall={(release) => {
          const releaseItem = items.find(
            (i) =>
              i.manifest.id === release.id &&
              i.version === release.version &&
              i.sha256 === release.sha256,
          );
          if (
            !releaseItem ||
            releaseItem.installed ||
            !releaseItem.declarations?.adminOptions?.length
          )
            return false;
          setOptionsItem(releaseItem);
          return true;
        }}
        workspaceVersions={items}
        getLatestWorkspaceVersions={() => latestWorkspaceVersions.current}
        mutationPending={writesBlocked || !inventoryReady}
        runMutation={runMutation}
        onImported={reconcileInventory}
      />
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {deleteTarget?.version
                ? deleteT("title", { version: deleteTarget.version })
                : t("Eliminar plugin")}
            </DialogTitle>
            <DialogDescription>
              {deleteTarget?.version
                ? deleteT("description", {
                    label: deleteLabel,
                    version: deleteTarget.version,
                  })
                : t(
                    "Esta acción eliminará %{value0} de este espacio. No podrás deshacerla.",
                    { value0: deleteLabel || deleteTarget?.group.id || "" },
                  )}
              {!deleteTarget?.version &&
              (deleteTarget?.group.versions.length ?? 0) > 1 ? (
                <>
                  <br />
                  {t("Se eliminarán %{value0} versiones.", {
                    value0: deleteTarget?.group.versions.length ?? 0,
                  })}
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          {canDeleteFromRegistry ? (
            <div className="space-y-2">
              <div className="flex items-start gap-2">
                <Checkbox
                  id="delete-plugin-registry"
                  checked={deleteFromRegistry}
                  onCheckedChange={(value) =>
                    setDeleteFromRegistry(value === true)
                  }
                />
                <Label htmlFor="delete-plugin-registry">
                  {deleteT("registry")}
                </Label>
              </div>
              {deleteFromRegistry ? (
                <p className="text-sm text-muted-foreground">
                  {deleteT("registryWarning")}
                </p>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteTarget(null)}
            >
              {t("Cancelar")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!deleteTarget || writesBlocked}
              onClick={() => {
                const target = deleteTarget;
                if (!target) return;
                const params = new URLSearchParams();
                if (target.version) params.set("version", target.version);
                if (deleteFromRegistry) params.set("registry", "true");
                const suffix = params.size ? `?${params}` : "";
                void run(() => {
                  setDeleteTarget(null);
                  return api(
                    `/plugin-store/${encodeURIComponent(target.group.id)}${suffix}`,
                    "DELETE",
                  );
                });
              }}
            >
              {t("Eliminar definitivamente")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={bulkDeleteGroups !== null}
        onOpenChange={(open) => {
          if (!open) setBulkDeleteGroups(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {bulkDeleteGroups?.length === 1
                ? bulkT("bulkDeleteSingleTitle", {
                    label: bulkDeleteSingleLabel || bulkDeleteGroups[0].id,
                  })
                : bulkT("bulkDeleteTitle", {
                    count: bulkDeleteGroups?.length ?? 0,
                  })}
            </DialogTitle>
            <DialogDescription>
              {bulkT("bulkDeleteDescription", {
                count: bulkDeleteGroups?.length ?? 0,
              })}
            </DialogDescription>
          </DialogHeader>
          {canDeleteFromRegistry ? (
            <div className="space-y-2">
              <div className="flex items-start gap-2">
                <Checkbox
                  id="bulk-delete-plugin-registry"
                  checked={bulkDeleteFromRegistry}
                  onCheckedChange={(value) =>
                    setBulkDeleteFromRegistry(value === true)
                  }
                />
                <Label htmlFor="bulk-delete-plugin-registry">
                  {deleteT("registry")}
                </Label>
              </div>
              {bulkDeleteFromRegistry ? (
                <p className="text-sm text-muted-foreground">
                  {deleteT("registryWarning")}
                </p>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setBulkDeleteGroups(null)}
            >
              {t("Cancelar")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!bulkDeleteGroups?.length || writesBlocked}
              onClick={() => {
                const targets = bulkDeleteGroups;
                if (!targets?.length) return;
                setBulkDeleteGroups(null);
                void run(async () => {
                  await api("/plugin-store/bulk", "POST", {
                    action: "delete",
                    ids: targets.map((group) => group.id),
                    ...(bulkDeleteFromRegistry
                      ? { deleteFromRegistry: true }
                      : {}),
                  });
                  setSelectedIds((prev) =>
                    prev.filter(
                      (id) => !targets.some((target) => target.id === id),
                    ),
                  );
                  if (
                    openPluginId &&
                    targets.some((target) => target.id === openPluginId)
                  ) {
                    setOpenPluginId(null);
                  }
                });
              }}
            >
              {bulkT("bulkDeleteConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
