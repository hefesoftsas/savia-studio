import { parseTenantSlugFromHostname } from "@savia/tenant-host";
import { useSearchParams } from "react-router-dom";

export type WorkspaceRoute = {
  requestedTenantId: string | undefined;
  selectTenant: (id: string) => void;
};

/** Keep the selector, the sidebar and agent tools on the same workspace.
 * The page still has to match the request to its own authorized choices. */
export function useWorkspaceRoute(): WorkspaceRoute | undefined {
  const [params, setParams] = useSearchParams();
  if (parseTenantSlugFromHostname(window.location.hostname)) return undefined;
  const requested = params.getAll("tenantId");
  return {
    // Distinguish an ambiguous request from a visit with no preference.
    requestedTenantId: requested.length > 1 ? "" : requested[0],
    selectTenant(id) {
      const next = new URLSearchParams(params);
      next.set("tenantId", id);
      setParams(next, { replace: true });
    },
  };
}
