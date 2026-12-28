import type { AuthPermissions } from "@/auth/auth-session";
import type { CurrentTenantInfo } from "@/features/tenants/use-current-tenant";

/** The tenant host and Studio's authorized catalog take precedence. Modules
 * with their own navigation can resolve a URL only through a membership. */
export function resolveWorkspace(
  host: Pick<CurrentTenantInfo, "isDedicated" | "isPlatformAdmin" | "id">,
  studioTenantId: number | undefined,
  memberships: AuthPermissions["memberships"],
  search: string,
) {
  const requested = new URLSearchParams(search).getAll("tenantId");
  const ids = memberships.map((m) => m.tenantId ?? m.agencyId);
  const memberTenant =
    requested.length === 1
      ? ids.find((id) => String(id) === requested[0])
      : !host.isPlatformAdmin && ids.length === 1
        ? ids[0]
        : undefined;
  const tenantId = host.isDedicated
    ? (host.id ?? undefined)
    : (studioTenantId ?? memberTenant);
  const mismatch =
    requested.length > 1 ||
    (requested.length === 1 &&
      (tenantId === undefined || requested[0] !== String(tenantId))) ||
    (host.isDedicated &&
      (host.id === null ||
        (studioTenantId !== undefined && studioTenantId !== host.id)));
  return { tenantId, mismatch };
}
