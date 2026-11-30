import { AuthenticationError, type AppActor } from "./types";

export function workspaceTenantMatches(
  actor: AppActor,
  target: number | string | null | undefined,
): boolean {
  const tenantId = actor.workspaceTenantId;
  return (
    tenantId === undefined ||
    target === tenantId ||
    target === String(tenantId) ||
    target === `tenant:${tenantId}` ||
    target === `agency:${tenantId}`
  );
}

export function assertWorkspaceTenant(
  actor: AppActor,
  target: number | string | null | undefined,
): void {
  if (workspaceTenantMatches(actor, target)) return;
  throw new AuthenticationError(
    "AUTHORIZATION_FORBIDDEN",
    "This operation must use the active tenant workspace.",
  );
}
