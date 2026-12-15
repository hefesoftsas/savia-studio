import { localStudioWorkspaceEnabled } from "@/features/tenants/local-studio-workspace";
import type { AppServices } from "@/app-services";
import {
  fetchTenantWorkspaces,
  type TenantWorkspace,
} from "@/api/tenant-workspaces-client";

export type StudioTenant = TenantWorkspace;
export { STUDIO_TENANTS_CHANGED } from "@/api/tenant-workspaces-client";

export function listStudioTenants(
  services: AppServices,
): Promise<StudioTenant[]> {
  return fetchTenantWorkspaces(services.apiClient);
}

export function selectStudioTenant(
  tenants: StudioTenant[],
  tenantId?: number | null,
): StudioTenant | undefined {
  if (tenantId !== undefined && tenantId !== null) {
    return tenants.find((item) => item.tenantId === tenantId);
  }
  return tenants.length === 1 ? tenants[0] : undefined;
}

/** Tenants that can be opened as operational Studio workspaces. */
export function operationalStudioTenants(
  tenants: StudioTenant[],
): StudioTenant[] {
  if (localStudioWorkspaceEnabled()) return tenants;
  return tenants.filter(
    (tenant) => tenant.tenantId !== 0 && tenant.kind !== "platform",
  );
}
