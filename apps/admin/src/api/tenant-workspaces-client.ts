import type { ApiClient } from "./api-client";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { getSessionGeneration } from "@/auth/session-scope";

export type TenantWorkspace = {
  id: string;
  tenantId: number;
  label: string;
  kind: "platform" | "tenant";
  apiBasePath: string;
};

export type WidgetCatalogCapabilities = {
  canReadWidgetCollections: boolean;
  canReadWidgetExtensions: boolean;
};

export function readWidgetCatalogCapabilities(
  client: ApiClient,
  tenantId: number,
  signal?: AbortSignal,
): Promise<WidgetCatalogCapabilities> {
  return client.get<WidgetCatalogCapabilities>(
    `/v1/tenant-workspaces/${tenantId}/my-day-widget-capabilities`,
    signal ? { signal } : undefined,
  );
}

type WorkspaceCatalog = {
  generation: number;
  pending?: Promise<TenantWorkspace[]>;
  cached?: { data: TenantWorkspace[]; timestamp: number };
};

let catalogs = new WeakMap<ApiClient, WorkspaceCatalog>();

export const STUDIO_TENANTS_CHANGED = "savia-studio-tenants-changed";

export function notifyStudioTenantsChanged(): void {
  window.dispatchEvent(new Event(STUDIO_TENANTS_CHANGED));
}

export function invalidateTenantWorkspaces(): void {
  catalogs = new WeakMap();
}

if (typeof window !== "undefined") {
  window.addEventListener(STUDIO_TENANTS_CHANGED, invalidateTenantWorkspaces);
}

/** Synchronous access uses exactly the same freshness and principal rules as fetch. */
export function cachedTenantWorkspaces(client: ApiClient) {
  const catalog = catalogs.get(client);
  if (
    !getSessionReadsPaused() &&
    catalog?.generation === getSessionGeneration() &&
    catalog.cached &&
    Date.now() - catalog.cached.timestamp < 30_000
  ) {
    return catalog.cached.data;
  }
}

export async function fetchTenantWorkspaces(
  client: ApiClient,
): Promise<TenantWorkspace[]> {
  if (getSessionReadsPaused())
    throw new DOMException("Workspace reads are paused.", "AbortError");
  const generation = getSessionGeneration();
  const previous = catalogs.get(client);
  const catalog =
    previous?.generation === generation ? previous : { generation };
  catalogs.set(client, catalog);
  const cached = cachedTenantWorkspaces(client);
  if (cached) return cached;
  if (catalog.pending) return catalog.pending;

  catalog.pending = client
    .get<{ data: TenantWorkspace[] }>("/v1/tenant-workspaces")
    .then(({ data }) => {
      if (
        getSessionReadsPaused() ||
        getSessionGeneration() !== generation ||
        catalogs.get(client) !== catalog
      )
        throw new DOMException("The workspace catalog changed.", "AbortError");
      catalog.cached = { data, timestamp: Date.now() };
      return data;
    })
    .finally(() => {
      catalog.pending = undefined;
    });
  return catalog.pending;
}
