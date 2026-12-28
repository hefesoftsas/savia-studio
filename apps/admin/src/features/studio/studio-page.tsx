import { OfficeAvailabilityProvider } from "@/features/office-settings/office-availability";
import { useMessages } from "@/i18n/core";
import { studioWorkspaceMessages } from "@/i18n/locales/studio-workspace";
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useCanAccess } from "ra-core";
import { useWorkspaceOptionAvailability } from "@/features/workspace-options/workspace-option-availability";
import { RefreshCw } from "lucide-react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { parseStudioPluginPath } from "@savia/studio-shared/plugin-screens";
import type { AppServices } from "@/app-services";
import { createEmbeddedTransport } from "@/api/embedded-transport";
import {
  cachedTenantWorkspaces,
  invalidateTenantWorkspaces,
  notifyStudioTenantsChanged,
} from "@/api/tenant-workspaces-client";
import {
  getSessionReadsPaused,
  useSessionReadsPaused,
} from "@/auth/logout-progress";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { RouteLoading } from "@/components/admin/route-loading";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  parseStudioSearch,
  studioTenantSearch,
  studioItems,
} from "./studio-navigation";
import {
  STUDIO_TENANTS_CHANGED,
  listStudioTenants,
  operationalStudioTenants,
  selectStudioTenant,
  type StudioTenant,
} from "./studio-tenants";
import {
  setStudioRuntime,
  STUDIO_TOPICS,
} from "@/features/studio-engine/runtime";
import {
  getStudioQueryClient,
  clearStudioQueryCache,
  clearStudioTenant,
  pruneStudioQueryCache,
  setStudioQueryOwner,
  studioCacheOwner,
} from "@/features/studio-engine/studio-query-cache";
import { isReadAccessDenied } from "@/queries/read-state";
import { isOfflineError } from "@/offline/offline-error";
import {
  getOnlineStatus,
  subscribeOnlineStatus,
} from "@/offline/connectivity-status";
import { useOfflineRecordsAccess } from "./use-offline-records-access";
import type { QueryClient } from "@tanstack/react-query";
import { LocalSyncStatus } from "@/local-data/sync-status";
import type {
  LocalWorkspace,
  OfflineRecordsAccess,
} from "@/local-data/workspaces";
import { useRealtimeTopics } from "@/realtime/use-realtime";
import { StudioRoot } from "@/route-pages";
import "./embedded.css";

const StudioEngine = StudioRoot.withPlaceholder(() => (
  <RouteLoading variant="screens" />
));
const DashboardBuilder = lazy(
  () => import("../studio-engine/dashboard-builder"),
);
const PluginStoreManager = lazy(
  () => import("@/features/studio-engine/plugin-store"),
);
const PluginProjectWorkspace = lazy(
  () => import("@/features/studio-engine/plugin-project-workspace"),
);

let unverifiedMount = 0;

export function StudioPage({
  services,
  pluginStudio = false,
}: {
  services: AppServices;
  pluginStudio?: boolean;
}) {
  const t = useMessages(studioWorkspaceMessages);
  const isMobile = useIsMobile();
  const location = useLocation();
  const { canAccess, isPending } = useCanAccess({
    resource: "studio",
    action: "list",
  });
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const availability = useWorkspaceOptionAvailability();
  const hasDay =
    (availability?.data ?? availability?.lastConfirmedData)?.["my-day"] !==
    false;
  const onDay = location.pathname === "/my-day";
  const oldTool = !pluginStudio && params.get("view") === "operations";
  const legacyTab = oldTool ? (params.get("tab") ?? "tasks") : null;

  const pluginScreenRoute = parseStudioPluginPath(location.pathname);
  const isPluginScreenPath = location.pathname.startsWith("/studio/plugins/");
  const sessionGeneration = useSessionGeneration();
  const readsPaused = useSessionReadsPaused();
  const scope = useMemo(
    () =>
      canAccess && !isPending && !readsPaused
        ? { services, sessionGeneration }
        : undefined,
    [canAccess, isPending, readsPaused, services, sessionGeneration],
  );
  const [catalog, setCatalog] = useState<
    | {
        scope: NonNullable<typeof scope>;
        tenants: StudioTenant[];
        error?: string;
        disconnected?: boolean;
        source?: StudioTenant[];
      }
    | undefined
  >(() => {
    if (!scope) return;
    const cached = cachedTenantWorkspaces(scope.services.apiClient);
    if (cached)
      return {
        scope,
        tenants: operationalStudioTenants(cached),
        source: cached,
      };
  });
  const [refreshingScope, setRefreshingScope] = useState<typeof scope>();
  const current = catalog?.scope === scope ? catalog : undefined;
  const tenants = current?.tenants ?? [];
  const {
    tenantId: requestedTenantId,
    object,
    view,
  } = parseStudioSearch(params.toString());
  const offline = useOfflineRecordsAccess(
    services,
    sessionGeneration,
    !!current?.disconnected &&
      !tenants.length &&
      !pluginStudio &&
      location.pathname === "/studio" &&
      (view === "records" ||
        view === "create" ||
        (view === "edit" && !!params.get("record"))),
    requestedTenantId,
    object,
  );
  const loading = !current || offline.pending;
  const error = offline.pending
    ? undefined
    : current?.disconnected && !getOnlineStatus()
      ? offline.access
        ? undefined
        : t("Conecta para verificar tu acceso al espacio de trabajo.")
      : current?.error;
  const refreshing = scope !== undefined && refreshingScope === scope;

  useEffect(() => {
    if (!scope) return;
    const { services, sessionGeneration } = scope;
    let active = true;
    let knownTenantKeys = current
      ? new Set(current.tenants.map((tenant) => tenant.id))
      : undefined;
    const isCurrent = () =>
      active &&
      !getSessionReadsPaused() &&
      sessionGeneration === getSessionGeneration();
    let request = 0;
    const refresh = () => {
      if (!isCurrent()) return;
      const revision = ++request;
      if (request > 1 || knownTenantKeys) setRefreshingScope(scope);
      void listStudioTenants(services)
        .then((result) => {
          if (!isCurrent() || revision !== request) return;
          const operationalTenants = operationalStudioTenants(result);
          setCatalog({ scope, tenants: operationalTenants });
          const keys = new Set(operationalTenants.map((tenant) => tenant.id));
          if (knownTenantKeys) pruneStudioQueryCache(keys);
          knownTenantKeys = keys;
        })
        .catch((cause) => {
          if (!isCurrent() || revision !== request) return;
          const denied = isReadAccessDenied(cause);
          if (denied) {
            knownTenantKeys = undefined;
            clearStudioQueryCache();
            invalidateTenantWorkspaces();
          }
          const error =
            cause instanceof Error
              ? cause.message
              : t("No se pudieron cargar los tenants.");
          setCatalog((previous) => ({
            scope,
            tenants:
              !denied && previous?.scope === scope ? previous.tenants : [],
            // Only a transport failure can start recovery. An intermittent
            // outage on reconnect must leave an already open editor mounted.
            disconnected:
              !denied &&
              isOfflineError(cause) &&
              ((!cause?.status && navigator.onLine === false) ||
                (previous?.scope === scope && previous.disconnected)),
            error,
          }));
        })
        .finally(() => {
          if (isCurrent() && revision === request)
            setRefreshingScope(undefined);
        });
    };
    if (
      !current?.source ||
      current.source !== cachedTenantWorkspaces(services.apiClient)
    )
      refresh();
    window.addEventListener(STUDIO_TENANTS_CHANGED, refresh);
    const unsubscribe = subscribeOnlineStatus(() => {
      if (getOnlineStatus()) refresh();
    });
    return () => {
      active = false;
      window.removeEventListener(STUDIO_TENANTS_CHANGED, refresh);
      unsubscribe();
    };
  }, [scope]);

  const recordLink = !pluginStudio && !!params.get("record");
  const selected: StudioTenant | undefined = offline.access
    ? {
        id: `tenant:${offline.access.tenantId}`,
        tenantId: offline.access.tenantId,
        kind: "tenant",
        label: t("Studio"),
        apiBasePath: offline.access.apiBasePath,
      }
    : (recordLink || isPluginScreenPath) && requestedTenantId === undefined
      ? undefined
      : selectStudioTenant(tenants, requestedTenantId);
  useEffect(() => {
    if (!selected || params.get("tenantId") === String(selected.tenantId))
      return;
    const next = new URLSearchParams(params);
    next.set("tenantId", String(selected.tenantId));
    next.delete("domain");
    next.delete("agencyId");
    setParams(next, { replace: true });
  }, [selected?.tenantId, params, setParams]);

  useEffect(() => {
    if (!legacyTab || legacyTab === "import" || !selected) return;
    const next = new URLSearchParams(params);
    const task = legacyTab === "tasks";
    next.set(
      "view",
      task
        ? "day-tasks"
        : legacyTab === "reports"
          ? "dashboards"
          : "automations",
    );
    next.set("tenantId", String(selected.tenantId));
    if (task) next.delete("tab");
    navigate((task && hasDay ? "/my-day?" : "/studio?") + next, {
      replace: true,
    });
  }, [legacyTab, hasDay, params, navigate, selected?.tenantId]);
  const requestedTool = studioItems.find(
    (item) => item.view === params.get("view"),
  );
  if (isPending || readsPaused) return <RouteLoading variant="screens" />;
  if (!canAccess)
    return (
      <p role="alert">
        {t(
          "Studio está disponible para administradores de organización y plataforma.",
        )}
      </p>
    );
  const headerActions =
    typeof document === "undefined"
      ? null
      : document.getElementById("header-actions");
  const dashboards = !pluginStudio && params.get("view") === "dashboards";
  const reports = dashboards && params.get("tab") === "reports";
  const tenantSelector =
    selected && tenants.length > 1 ? (
      <label className="flex min-w-0 max-w-full items-center gap-2">
        <span className="sr-only">{t("Tenant")}</span>
        <select
          aria-label={t("Tenant")}
          className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm max-sm:h-11 sm:max-w-64"
          value={String(selected.tenantId)}
          onChange={(event) => selectTenant(Number(event.target.value))}
        >
          {tenants.map((tenant) => (
            <option key={tenant.id} value={tenant.tenantId}>
              {tenant.label}
            </option>
          ))}
        </select>
      </label>
    ) : null;

  const inlineActions =
    isMobile &&
    selected &&
    headerActions &&
    !loading &&
    !dashboards &&
    !pluginStudio &&
    params.get("view") !== "audit";
  const tenantContext = (
    <div className="flex flex-wrap items-center gap-2">
      {tenantSelector}
      {selected && !onDay && !hasDay && !pluginStudio && (
        <Button variant="outline" size="sm" asChild>
          <Link
            to={"/studio?tenantId=" + selected.tenantId + "&view=day-tasks"}
          >
            {t("Tareas")}
          </Link>
        </Button>
      )}
      {selected && !pluginStudio && (
        <Button asChild variant="outline" size="sm">
          <Link
            to={
              "/studio?tenantId=" +
              selected.tenantId +
              (dashboards ? "" : "&view=dashboards")
            }
          >
            {dashboards ? "Volver a Studio" : t("Tableros")}
          </Link>
        </Button>
      )}
    </div>
  );
  return (
    <section
      className={
        pluginStudio
          ? "@container flex min-h-0 min-w-0 w-full flex-1 flex-col"
          : "@container min-w-0 w-full"
      }
    >
      {!inlineActions &&
      selected &&
      headerActions &&
      params.get("view") !== "audit" ? (
        isMobile ? (
          <div className="mb-3 flex min-w-0 justify-end">{tenantContext}</div>
        ) : (
          createPortal(tenantContext, headerActions)
        )
      ) : null}
      {!selected && (
        <header className="mb-2 grid max-w-md gap-1.5">
          <h1 className="sr-only">{t("Studio")}</h1>
          {tenants.length > 1 && (
            <>
              <Label htmlFor="studio-tenant">{t("Tenant")}</Label>
              <select
                id="studio-tenant"
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                value=""
                disabled={loading || !tenants.length}
                onChange={(event) => selectTenant(Number(event.target.value))}
              >
                <option value="">{t("Selecciona un tenant")}</option>
                {tenants.map((tenant) => (
                  <option value={tenant.tenantId} key={tenant.id}>
                    {tenant.label}
                  </option>
                ))}
              </select>
            </>
          )}
          {tenants.length === 1 && (
            <button
              type="button"
              className="text-left text-sm text-primary underline"
              onClick={() => selectTenant(tenants[0].tenantId)}
            >
              {tenants[0].label}
            </button>
          )}
          {!loading && !error && !tenants.length && (
            <p className="text-sm text-muted-foreground">
              {t(
                "No tienes tenants disponibles. Solicita acceso a un administrador.",
              )}
            </p>
          )}
        </header>
      )}
      {error ? (
        <Alert className="mb-3" aria-label={error}>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={notifyStudioTenantsChanged}
              disabled={refreshing}
            >
              <RefreshCw
                className={refreshing ? "size-3.5 animate-spin" : "size-3.5"}
                aria-hidden="true"
              />
              {t("Reintentar")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {selected && dashboards && (
        <nav aria-label={t("Tableros")} className="flex gap-1 pb-3">
          <Button size="sm" variant={!reports ? "secondary" : "ghost"} asChild>
            <Link
              aria-current={!reports ? "page" : undefined}
              to={"/studio?tenantId=" + selected.tenantId + "&view=dashboards"}
            >
              {t("Tableros")}
            </Link>
          </Button>
          <Button size="sm" variant={reports ? "secondary" : "ghost"} asChild>
            <Link
              aria-current={reports ? "page" : undefined}
              to={
                "/studio?tenantId=" +
                selected.tenantId +
                "&view=dashboards&tab=reports"
              }
            >
              {t("Reportes")}
            </Link>
          </Button>
        </nav>
      )}
      {loading ? (
        <RouteLoading variant="screens" />
      ) : selected && dashboards && !reports ? (
        <Suspense fallback={<RouteLoading variant="screens" />}>
          <DashboardBuilder
            key={sessionGeneration + ":" + selected.id}
            client={services.apiClient}
            tenant={selected}
          />
        </Suspense>
      ) : selected ? (
        <StudioWorkspace
          offline={offline.access}
          mobileActions={inlineActions ? tenantContext : null}
          key={`${sessionGeneration}:${selected.id}`}
          services={services}
          tenant={selected}
          sessionGeneration={sessionGeneration}
          pluginStudio={pluginStudio}
          pluginSource={
            pluginStudio && params.get("source") && params.get("version")
              ? { id: params.get("source")!, version: params.get("version")! }
              : undefined
          }
          onExitPluginStudio={() =>
            navigate(`/plugins?tenantId=${selected.tenantId}`)
          }
          onPluginSourceOpened={() => {
            const next = new URLSearchParams(params);
            next.delete("source");
            next.delete("version");
            setParams(next, { replace: true });
          }}
          query={(() => {
            const next = new URLSearchParams(params);
            next.set("tenantId", String(selected.tenantId));
            next.delete("domain");
            next.delete("agencyId");
            if (isPluginScreenPath) {
              next.set("view", "plugin-screen");
              next.set("plugin", pluginScreenRoute?.pluginId ?? "");
              next.set("screenPath", pluginScreenRoute?.path ?? "");
              next.delete("object");
            }
            return next.toString();
          })()}
          onNavigate={(query, replace) => {
            const next = new URLSearchParams(query);
            next.set("tenantId", String(selected.tenantId));
            next.delete("domain");
            next.delete("agencyId");
            if (isPluginScreenPath || onDay)
              navigate(`/studio?${next.toString()}`, { replace });
            else setParams(next, { replace });
          }}
        />
      ) : error ? null : isPluginScreenPath ? (
        <div className="py-8 text-muted-foreground">
          <h2 className="mb-2 text-lg font-semibold text-foreground">
            {t("Pantallas")}
          </h2>
          <p role="alert">
            {t("La pantalla del plugin no está disponible para este tenant.")}
          </p>
          <Button type="button" variant="outline" className="mt-3" asChild>
            <Link to="/studio">{t("Abrir Studio")}</Link>
          </Button>
        </div>
      ) : (
        <div className="py-8 text-muted-foreground">
          <h2 className="mb-2 text-lg font-semibold text-foreground">
            {requestedTool?.label ?? t("Pantallas")}
          </h2>
          {recordLink ? (
            <p role="alert">
              {t("El espacio de trabajo del enlace no está disponible.")}
            </p>
          ) : (
            <p>
              {t(
                "Selecciona un tenant para administrar sus pantallas y plugins.",
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );

  function selectTenant(tenantId: number) {
    const next = studioTenantSearch(params, tenantId);
    if (isPluginScreenPath) navigate(`/studio?${next.toString()}`);
    else setParams(next);
  }
}

/** Reuses Studio's tenant authorization and runtime, with a standalone editor surface. */
export function PluginStudioPage({ services }: { services: AppServices }) {
  return <StudioPage services={services} pluginStudio />;
}

// The authorized workspace outlives both the replica and engine loaders.
// Keep its topics stable across those commits. The engine bridge owns
// catch-up and invalidation once the query client is ready.
function StudioRoom({ tenantId }: { tenantId: number }) {
  useRealtimeTopics({
    topics: STUDIO_TOPICS,
    waitForRoute: true,
    tenantId,
    enabled: tenantId > 0,
  });
  return null;
}

function StudioWorkspace({
  offline,
  mobileActions,
  services,
  tenant,
  sessionGeneration,
  query,
  pluginStudio = false,
  pluginSource,
  onExitPluginStudio,
  onPluginSourceOpened,
  onNavigate,
}: {
  services: AppServices;
  tenant: StudioTenant;
  offline?: OfflineRecordsAccess;
  sessionGeneration: number;
  query: string;
  mobileActions?: import("react").ReactNode;
  pluginStudio?: boolean;
  pluginSource?: { id: string; version: string };
  onExitPluginStudio?: () => void;
  onPluginSourceOpened?: () => void;
  onNavigate: (query: string, replace?: boolean) => void;
}) {
  const t = useMessages(studioWorkspaceMessages);

  const pluginsPage = useLocation().pathname === "/plugins";
  const navigate = useRef(onNavigate);
  navigate.current = onNavigate;
  const transport = useMemo(
    () => createEmbeddedTransport(services.apiClient, tenant.apiBasePath),
    [tenant.apiBasePath, services.apiClient],
  );
  const [ready, setReady] = useState<{
    transport: typeof transport;
    workspace?: LocalWorkspace;
    access?: OfflineRecordsAccess;
  }>();
  // Reopen a still-pending offline request when the live catalog arrives.
  // Once installed, keep the editor and its unsaved input across reconnects.
  const openingAccess = ready?.transport === transport ? ready.access : offline;
  const [startupError, setStartupError] = useState<string>();
  const [studioClient, setStudioClient] = useState<QueryClient | null>(null);
  useLayoutEffect(() => {
    setStartupError(undefined);
    let active = true;
    const isCurrent = () =>
      active &&
      !getSessionReadsPaused() &&
      sessionGeneration === getSessionGeneration();
    let opened: LocalWorkspace | undefined;
    const selectClient = (
      id: string | number | undefined,
      local?: LocalWorkspace,
    ) => {
      if (!isCurrent()) return;
      const key =
        id != null
          ? studioCacheOwner(window.location.origin, String(id))
          : `unverified:${sessionGeneration}:${++unverifiedMount}`;
      setStudioQueryOwner(key);
      if (local?.authorizationErrorOnOpen) clearStudioTenant(tenant.id, key);
      setStudioClient(getStudioQueryClient(tenant.id, key, local?.scope));
    };
    const install = (local?: LocalWorkspace) => {
      if (!isCurrent()) {
        local?.close();
        return;
      }
      // Use the identity that authorized this exact replica. Standalone
      // transports have no replica and must verify the owner separately.
      if (local?.principalId != null) selectClient(local.principalId, local);
      else
        void (async () => {
          try {
            return (
              await services.authSession?.getIdentity?.({
                waitForAvatar: false,
              })
            )?.id;
          } catch {
            return undefined;
          }
        })().then(selectClient);
      opened = local;
      setStudioRuntime({
        embedded: true,
        tenantId: tenant.tenantId,
        sessionGeneration,
        businessSetupEnabled: tenant.tenantId !== 0,
        apiBasePath: tenant.apiBasePath,
        transport: local?.transport ?? transport,
        pluginTransport: transport,
        localWorkspace: local,
        publicFormTransport: (path, init) =>
          services.apiClient.requestResponse(path, init),
        connectorPresetTransport: (path, init) =>
          services.apiClient.requestResponse(
            "/v1/savia-request/api" + path,
            init,
          ),
        connectorApp: pluginStudio ? "plugins" : "studio",
        connectorTransport: (path, init) =>
          services.apiClient.requestResponse(
            "/v1/savia-request/api/connectors" + path,
            init,
          ),
        requestTransport: (path, init) =>
          services.apiClient.requestResponse("/v1/request-pages" + path, init),
        navigate: (query, replace) => navigate.current(query, replace),
      });
      setReady({ transport, workspace: local, access: openingAccess });
    };
    if (pluginStudio) install();
    else if (services.localData) {
      const opening = openingAccess
        ? services.localData.open(tenant.apiBasePath, openingAccess)
        : services.localData.open(tenant.apiBasePath);
      void opening.then(install).catch((error) => {
        if (isCurrent())
          setStartupError(
            openingAccess &&
              error instanceof Error &&
              error.message ===
                "Conecta para verificar tu acceso al espacio de trabajo."
              ? t("Conecta para verificar tu acceso al espacio de trabajo.")
              : error instanceof Error
                ? error.message
                : t("No se pudo abrir el espacio local."),
          );
      });
    } else install();
    return () => {
      active = false;
      // Al salir de Studio se cierra LocalWorkspace y sus suscripciones;
      // el cliente de consultas conservado no deja sincronizadores activos.
      opened?.close();
      setStudioRuntime({ embedded: false });
    };
  }, [
    transport,
    pluginStudio,
    sessionGeneration,
    services,
    tenant.id,
    openingAccess,
  ]);
  if (startupError)
    return (
      <div role="alert" className="p-4 text-sm text-destructive">
        {startupError}{" "}
        {t("Recarga para reintentar. No se guardaron cambios localmente.")}
      </div>
    );
  return (
    <>
      {!pluginStudio && <StudioRoom tenantId={tenant.tenantId} />}
      {ready?.transport !== transport || !studioClient ? (
        <RouteLoading variant="screens" />
      ) : (
        <div
          className={
            pluginStudio && !pluginsPage
              ? "-mx-3 -mb-6 flex min-h-0 min-w-0 flex-1 flex-col sm:-mx-4"
              : "min-w-0 w-full"
          }
          title={pluginStudio ? undefined : t("Studio")}
        >
          <LocalSyncStatus workspace={ready.workspace} actions={mobileActions}>
            {pluginsPage ? (
              <Suspense fallback={<RouteLoading variant="screens" />}>
                <PluginStoreManager
                  key={tenant.tenantId}
                  hideBundledPlugins
                  onChanged={() => studioClient.invalidateQueries()}
                />
              </Suspense>
            ) : pluginStudio ? (
              <Suspense fallback={<RouteLoading variant="screens" />}>
                <PluginProjectWorkspace
                  tenantId={tenant.tenantId}
                  source={pluginSource}
                  onSourceOpened={onPluginSourceOpened}
                  onClose={onExitPluginStudio ?? (() => {})}
                  onPublished={() => {}}
                />
              </Suspense>
            ) : (
              <Suspense fallback={<RouteLoading variant="screens" />}>
                <OfficeAvailabilityProvider
                  apiClient={services.apiClient}
                  tenantId={tenant.tenantId}
                >
                  <StudioEngine
                    embedded
                    search={query}
                    queryClient={studioClient}
                  />
                </OfficeAvailabilityProvider>
              </Suspense>
            )}
          </LocalSyncStatus>
        </div>
      )}
    </>
  );
}
