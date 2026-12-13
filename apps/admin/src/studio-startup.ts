import type { ApiClient } from "./api/api-client";
import { fetchTenantWorkspaces } from "./api/tenant-workspaces-client";
import type { AuthPermissions } from "./auth/auth-session";
import { getSessionReadsPaused } from "./auth/logout-progress";
import { getSessionGeneration } from "./auth/session-generation";
import { parseStudioSearch } from "./features/studio/studio-navigation";
import { canPreloadRoutes } from "./route-preload";

// Only the first online session proof can warm a direct Studio entry.
// The route still decides access and opens the authorized workspace.
export function initialStudioStartup() {
  if (typeof window === "undefined") return;
  const { pathname, hash, search } = window.location;
  if (pathname !== "/" || !/^#\/(studio|crm)\?/.test(hash)) return;
  const params = new URLSearchParams(search);
  if (["code", "state", "error", "resume-share"].some((key) => params.has(key)))
    return;
  const query = hash.slice(hash.indexOf("?") + 1);
  const { tenantId } = parseStudioSearch(query);
  if (!tenantId) return;
  const owner = getSessionGeneration();
  const current = () =>
    owner === getSessionGeneration() &&
    !getSessionReadsPaused() &&
    window.location.pathname === pathname &&
    window.location.hash === hash &&
    window.location.search === search &&
    canPreloadRoutes();
  let attempted = false;
  return (client: ApiClient, permissions: AuthPermissions) => {
    if (attempted) return;
    attempted = true;
    if (!current()) return;
    if (
      !permissions.canManageIdentity &&
      !permissions.memberships.some(
        (member) =>
          (member.tenantId ?? member.agencyId) === tenantId &&
          (member.role === "tenant_admin" || member.role === "agency_admin"),
      )
    )
      return;
    // The sidebar and Studio join this read through the session-scoped
    // catalog. Leave the heavier imports to the route so they do not
    // compete with the shell's availability checks on slow connections.
    void fetchTenantWorkspaces(client).catch(() => undefined);
  };
}
