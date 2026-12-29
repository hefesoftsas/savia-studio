import {
  buildTenantHostname,
  normalizeTenantSlug,
} from "@savia/tenant-host/tenant-host";
import type { AppActor } from "./types";

export const TENANT_HOST_MISMATCH = "TENANT_HOST_MISMATCH";

export type WorkspaceHome = {
  hostname: string;
  tenantId?: number;
};

/**
 * The identity directory assigns a principal to one tenant. Never let the
 * initiating URL, a previous alias, or a requested tenant choose that identity.
 * An impersonated actor has already been reduced to the target membership.
 */
export async function workspaceHome(
  db: D1Database,
  actor: AppActor,
  domain: string,
): Promise<WorkspaceHome | null> {
  if (!actor.impersonation && actor.globalRoles.includes("platform_admin"))
    return { hostname: domain };

  const active = actor.memberships.filter(
    (entry) => entry.isActive && (entry.tenantId ?? entry.agencyId) > 0,
  );
  // Unassigned accounts can still manage their account on the main site.
  if (!active.length && !actor.impersonation) return { hostname: domain };
  if (active.length !== 1) return null;
  const membership = active[0];
  const tenantId = membership.tenantId ?? membership.agencyId;
  if (
    !Number.isSafeInteger(tenantId) ||
    (actor.impersonation && actor.impersonation.tenantId !== tenantId)
  )
    return null;
  // loadActor joins the current tenant on every authentication. Other
  // authenticators can supply just the membership ID.
  const slug = normalizeTenantSlug(
    membership.tenantSlug ??
      (await db
        .prepare(
          "SELECT id_slug FROM tenants WHERE id=? AND kind='commercial' AND is_active=1 AND purge_token IS NULL",
        )
        .bind(tenantId)
        .first<string>("id_slug")),
  );
  return slug
    ? { hostname: buildTenantHostname(slug, domain), tenantId }
    : null;
}

export function tenantHostMismatch(
  expectedHost?: string,
  domain?: string,
  headers = new Headers(),
): Response {
  headers.set("cache-control", "no-store");
  return Response.json(
    {
      error: {
        code: TENANT_HOST_MISMATCH,
        message: "Open your assigned workspace to continue.",
      },
      ...(expectedHost ? { expectedHost, canonicalHost: domain } : {}),
    },
    { status: 403, headers },
  );
}
