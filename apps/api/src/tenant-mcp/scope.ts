import type { AppActor } from "../auth/types";
import { denyAccess } from "../auth/access-registry";

// Only in-process dispatch can supply the server workspace. Never accept a
// tenant override from a model, client header or cookie.
export const tenantMcpRequests = new WeakMap<Request, number>();
export function scopeMcpActor(request: Request, actor: AppActor) {
  const tenantId = tenantMcpRequests.get(request);
  return tenantId === undefined ? actor : mcpWorkspaceActor(actor, tenantId);
}

export function mcpWorkspaceActor(actor: AppActor, tenantId: number) {
  if (
    actor.workspaceTenantId !== undefined &&
    actor.workspaceTenantId !== tenantId
  )
    return denyAccess();
  if (actor.credential?.kind !== "oauth") return denyAccess();
  const memberships = actor.memberships.filter(
    (m) => m.isActive && (m.tenantId ?? m.agencyId) === tenantId,
  );
  const platform = actor.globalRoles.includes("platform_admin");
  if (!actor.principal.isActive || (!platform && !memberships.length))
    return denyAccess();
  return {
    ...actor,
    memberships,
    ...(platform && tenantId > 0 ? { workspaceTenantId: tenantId } : {}),
  };
}
