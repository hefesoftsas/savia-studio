import { isStudioLocation } from "./studio-route";
import { isSaviaRequestPath } from "@/features/savia-request/savia-request-route";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import {
  getSessionReadsPaused,
  useSessionReadsPaused,
} from "@/auth/logout-progress";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { useAppLocale } from "@/i18n/core";
import { localizedExtensionObjectLabel } from "@/features/studio-engine/extension-object-labels";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getOnlineStatus,
  subscribeOnlineStatus,
} from "@/offline/connectivity-status";
import { useLocation } from "react-router-dom";
import { useAppServices } from "@/features/assistant/assistant-context";
import { isReadAccessDenied } from "@/queries/read-state";
import {
  STUDIO_TENANTS_CHANGED,
  listStudioTenants,
  operationalStudioTenants,
  selectStudioTenant,
  type StudioTenant,
} from "./studio-tenants";
import {
  createStudioSidebarCatalog,
  isStudioNavigationMessage,
  parseStudioSearch,
  summarizeStudioObject,
  type StudioNavigationObject,
  type StudioSidebarChild,
} from "./studio-navigation";
import type { PluginSidebarNavigation } from "@savia/studio-shared/sidebar-preset";

export function useStudioSidebarNavigation(enabled: boolean): {
  tenantId?: number;
  children: StudioSidebarChild[];
  pluginNavigation?: PluginSidebarNavigation;
  loadFailure?: {
    resource: "workspaces" | "screens";
    retrying: boolean;
    retry: () => void;
  };
} {
  const services = useAppServices();
  const readsPaused = useSessionReadsPaused();
  const sessionGeneration = useSessionGeneration();
  const canLoad = enabled && !readsPaused;
  const locale = useAppLocale();
  const location = useLocation();
  const { object: activeObject, tenantId: requestedTenantId } =
    parseStudioSearch(location.search);
  const catalogScope = useMemo(
    () => (canLoad ? { services, sessionGeneration } : undefined),
    [canLoad, services, sessionGeneration],
  );
  const [catalog, setCatalog] = useState<{
    scope: NonNullable<typeof catalogScope>;
    tenants: StudioTenant[];
    revision: number;
    failure?: "failed" | "retrying";
  }>();
  const currentCatalog = catalog?.scope === catalogScope ? catalog : undefined;
  const tenants = currentCatalog?.tenants ?? [];
  const catalogRevision = currentCatalog?.revision ?? 0;
  const tenant = selectStudioTenant(tenants, requestedTenantId);
  const tenantId = tenant?.tenantId;
  const apiBasePath = tenant?.apiBasePath;
  const tenantScope = useMemo(
    () =>
      catalogScope && tenantId !== undefined && apiBasePath
        ? { ...catalogScope, tenantId, apiBasePath }
        : undefined,
    [catalogScope, tenantId, apiBasePath],
  );
  const [catalogVersion, setCatalogVersion] = useState(0);
  type TenantScope = NonNullable<typeof tenantScope>;
  const [metadata, setMetadata] = useState<{
    scope: TenantScope;
    snapshot?:
      | {
          status: "ready";
          objects: StudioNavigationObject[];
          objectsUpdatedAt: number;
          hubspotCount?: { name: string; total: number };
          pluginNavigation?: PluginSidebarNavigation;
        }
      | { status: "denied" };
    failure?: { requestStartedAt: number; retrying: boolean };
  }>();
  const currentMetadata =
    metadata?.scope === tenantScope ? metadata : undefined;
  const snapshot = currentMetadata?.snapshot;
  const metadataRead = useRef<{
    scope: TenantScope;
    controller: AbortController;
  }>(undefined);
  const retryCatalog = useCallback(() => {
    setCatalogVersion((value) => value + 1);
  }, []);
  useEffect(() => {
    window.addEventListener(STUDIO_TENANTS_CHANGED, retryCatalog);
    const unsubscribe = subscribeOnlineStatus(() => {
      if (getOnlineStatus()) retryCatalog();
    });
    return () => {
      unsubscribe();
      window.removeEventListener(STUDIO_TENANTS_CHANGED, retryCatalog);
    };
  }, [retryCatalog]);
  useEffect(() => {
    if (!catalogScope || !getOnlineStatus()) return;
    let active = true;
    const isCurrent = () =>
      active &&
      !getSessionReadsPaused() &&
      catalogScope.sessionGeneration === getSessionGeneration();
    setCatalog((previous) =>
      previous?.scope === catalogScope && previous.failure === "failed"
        ? { ...previous, failure: "retrying" }
        : previous,
    );
    void listStudioTenants(catalogScope.services).then(
      (result) => {
        if (isCurrent())
          setCatalog((previous) => ({
            scope: catalogScope,
            tenants: operationalStudioTenants(result),
            revision:
              previous?.scope === catalogScope ? previous.revision + 1 : 0,
          }));
      },
      (error: unknown) => {
        if (!isCurrent()) return;
        if (isReadAccessDenied(error)) {
          setCatalog({ scope: catalogScope, tenants: [], revision: 0 });
          return;
        }
        setCatalog((previous) => ({
          ...(previous?.scope === catalogScope
            ? previous
            : { scope: catalogScope, tenants: [], revision: 0 }),
          failure: "failed",
        }));
      },
    );
    return () => {
      active = false;
    };
  }, [catalogScope, catalogVersion]);
  const [refresh, setRefresh] = useState<{
    scope: TenantScope;
    revision: number;
  }>();
  const refreshRevision =
    refresh?.scope === tenantScope ? (refresh?.revision ?? 0) : 0;
  const retryMetadata = () => {
    if (!tenantScope) return;
    setRefresh((previous) => ({
      scope: tenantScope,
      revision: previous?.scope === tenantScope ? previous.revision + 1 : 1,
    }));
  };
  useRealtimeRefresh({
    topics: ["studio", "records"],
    tenantId,
    enabled: Boolean(tenantScope),
    refreshScope: tenantScope,
    waitForRoute:
      isStudioLocation(location.pathname) ||
      isSaviaRequestPath(location.pathname),
    refreshOnInitialConnect: Boolean(services.localData),
    refresh: retryMetadata,
  });
  useEffect(() => {
    if (!tenantScope) return;
    const { services, apiBasePath } = tenantScope;
    const controller = new AbortController();
    const { signal } = controller;
    const metadataCache =
      refreshRevision === 0 && catalogRevision === 0
        ? services.localData
        : undefined;
    // Use the start time so a slow read cannot supersede a newer Studio update.
    // A cached read has no known server timestamp.
    const requestStartedAt = Date.now();
    const objectsUpdatedAt = metadataCache ? 0 : requestStartedAt;
    const request = { scope: tenantScope, controller };
    metadataRead.current = request;
    setMetadata((previous) =>
      previous?.scope === tenantScope && previous.failure
        ? { ...previous, failure: { ...previous.failure, retrying: true } }
        : previous,
    );
    const load = (requestSignal = signal) =>
      services.apiClient.get<{
        data: unknown[];
        pluginNavigation?: PluginSidebarNavigation;
      }>(`${apiBasePath}/api/objects`, { signal: requestSignal });
    void (
      metadataCache
        ? metadataCache.cachedMetadata(apiBasePath, load, signal)
        : load()
    )
      .then((response) => {
        if (signal.aborted) return;
        const collectionIcons = new Map(
          Object.entries(response.pluginNavigation?.collectionIcons ?? {}),
        );
        const objects = response.data
          .map((row) =>
            summarizeStudioObject(
              (row ?? {}) as Parameters<typeof summarizeStudioObject>[0],
            ),
          )
          .filter((row): row is StudioNavigationObject => Boolean(row))
          .map((object) => {
            const icon = collectionIcons.get(object.name);
            return icon && !object.iconCandidate
              ? { ...object, iconCandidate: icon }
              : object;
          });
        setMetadata((previous) => {
          const current =
            previous?.scope === tenantScope ? previous.snapshot : undefined;
          const ready = current?.status === "ready" ? current : undefined;
          if (ready && ready.objectsUpdatedAt > objectsUpdatedAt)
            return { scope: tenantScope, snapshot: ready };
          return {
            scope: tenantScope,
            snapshot: {
              status: "ready",
              objects,
              objectsUpdatedAt,
              hubspotCount: ready?.hubspotCount,
              pluginNavigation: response.pluginNavigation,
            },
          };
        });
      })
      .catch((error: unknown) => {
        if (
          signal.aborted ||
          (error instanceof DOMException && error.name === "AbortError")
        )
          return;
        if (isReadAccessDenied(error)) {
          setMetadata({ scope: tenantScope, snapshot: { status: "denied" } });
        } else {
          setMetadata((previous) => {
            const current =
              previous?.scope === tenantScope ? previous.snapshot : undefined;
            if (
              current?.status === "ready" &&
              current.objectsUpdatedAt > requestStartedAt
            )
              return { scope: tenantScope, snapshot: current };
            return {
              scope: tenantScope,
              snapshot: current,
              failure: { requestStartedAt, retrying: false },
            };
          });
        }
      });
    return () => {
      controller.abort();
      if (metadataRead.current === request) metadataRead.current = undefined;
    };
  }, [tenantScope, refreshRevision, catalogRevision]);
  useEffect(() => {
    if (!tenantScope) return;
    const scope = tenantScope;
    function onMessage(event: MessageEvent) {
      if (
        event.origin !== window.location.origin ||
        !isStudioNavigationMessage(event.data) ||
        getSessionReadsPaused() ||
        getSessionGeneration() !== scope.sessionGeneration ||
        event.data.sessionGeneration !== scope.sessionGeneration ||
        event.data.tenantId !== scope.tenantId
      )
        return;
      if (event.data.accessDenied === true) {
        if (metadataRead.current?.scope === scope)
          metadataRead.current.controller.abort(
            Object.assign(new Error("Studio access denied."), { status: 403 }),
          );
        setMetadata({ scope, snapshot: { status: "denied" } });
        return;
      }
      const objects = event.data.objects
        .map((row) => summarizeStudioObject(row))
        .filter((row): row is StudioNavigationObject => Boolean(row));
      const count = event.data.hubspotCount;
      const hubspotCount =
        count &&
        typeof count.name === "string" &&
        Number.isSafeInteger(count.total) &&
        count.total >= 0
          ? count
          : undefined;
      const hasPluginNavigation = "pluginNavigation" in event.data;
      const messagePluginNavigation = hasPluginNavigation
        ? (event.data.pluginNavigation ?? undefined)
        : undefined;
      const updatedAt = event.data.objectsUpdatedAt ?? 0;
      const objectsUpdatedAt = Number.isFinite(updatedAt) ? updatedAt : 0;
      setMetadata((previous) => {
        const current = previous?.scope === scope ? previous : undefined;
        const snapshot = current?.snapshot;
        if (snapshot?.status === "denied") return current;
        if (
          current &&
          snapshot &&
          objectsUpdatedAt < snapshot.objectsUpdatedAt
        ) {
          return hubspotCount
            ? { ...current, snapshot: { ...snapshot, hubspotCount } }
            : current;
        }
        const failure = current?.failure;
        return {
          scope,
          snapshot: {
            status: "ready",
            objects,
            objectsUpdatedAt,
            hubspotCount,
            pluginNavigation: hasPluginNavigation
              ? messagePluginNavigation
              : snapshot?.pluginNavigation,
          },
          failure:
            failure && objectsUpdatedAt <= failure.requestStartedAt
              ? failure
              : undefined,
        };
      });
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [tenantScope]);
  // Show authorized links immediately. Only visible custom icons need the
  // full allowlist, and the validator never captures a tenant or its data.
  const [icons, setIcons] =
    useState<typeof import("@savia/studio-shared/screen-navigation-icons")>();
  useEffect(() => {
    if (
      icons ||
      !canLoad ||
      snapshot?.status !== "ready" ||
      !snapshot.objects.some((object) => !object.hidden && object.iconCandidate)
    )
      return;
    void import("@savia/studio-shared/screen-navigation-icons")
      .then(setIcons)
      .catch(() => {
        // Keep the default icon if the optional chunk is unavailable.
      });
  }, [canLoad, snapshot, icons]);
  const buildChildren = useMemo(() => {
    if (!canLoad) return;
    const objects = snapshot?.status === "ready" ? snapshot.objects : [];
    const hubspotCount =
      snapshot?.status === "ready" ? snapshot.hubspotCount : undefined;
    return createStudioSidebarCatalog(
      objects.map((object) => ({
        ...object,
        ...(object.hubspot && hubspotCount?.name === object.name
          ? { count: hubspotCount.total }
          : {}),
        label: localizedExtensionObjectLabel(object.name, object.label, locale),
      })),
      tenantId,
      icons?.isScreenNavigationIcon,
    );
  }, [canLoad, snapshot, tenantId, locale, icons]);
  const children = useMemo(
    () =>
      buildChildren?.(
        tenantScope && snapshot?.status !== "denied" ? activeObject : undefined,
        locale === "en" ? "Manage" : "Administrar",
      ) ?? [],
    [buildChildren, tenantScope, snapshot?.status, activeObject, locale],
  );
  const currentSnapshot =
    canLoad && snapshot?.status === "ready" ? snapshot : undefined;
  const currentFailure = currentMetadata?.failure;
  return {
    tenantId,
    children,
    pluginNavigation: currentSnapshot?.pluginNavigation,
    loadFailure: currentCatalog?.failure
      ? {
          resource: "workspaces",
          retrying: currentCatalog.failure === "retrying",
          retry: retryCatalog,
        }
      : currentFailure && {
          resource: "screens",
          retrying: currentFailure.retrying,
          retry: retryMetadata,
        },
  };
}
