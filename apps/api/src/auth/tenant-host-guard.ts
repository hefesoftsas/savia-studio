import { resolveTenantSlug } from "../tenant-slugs";
import type { MiddlewareHandler } from "hono";
import {
  buildTenantHostname,
  DEFAULT_CANONICAL_HOST,
  normalizeCanonicalHost,
  normalizeTenantSlug,
  parseTenantSlugFromHostname,
  TENANT_SLUG_HEADER,
} from "@savia/tenant-host/tenant-host";
import { actorFromContext } from "./middleware";
import type { AppActor } from "./types";
import { assertWorkspaceTenant } from "./workspace-scope";

export const TENANT_HOST_MISMATCH = "TENANT_HOST_MISMATCH";
export const RESOLVED_TENANT_HOST_ID = "resolvedTenantHostId";

export function canonicalHostForApi(publicOrigin?: string): string {
  if (!publicOrigin) return DEFAULT_CANONICAL_HOST;
  try {
    const host = normalizeCanonicalHost(new URL(publicOrigin).hostname);
    if (
      host === "127.0.0.1" ||
      host === "localhost" ||
      /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(host)
    ) {
      return DEFAULT_CANONICAL_HOST;
    }
    return host;
  } catch {
    return DEFAULT_CANONICAL_HOST;
  }
}

/** Tenant slug hint for this request: gateway header first, Host second. */
export function tenantSlugFromApiRequest(
  request: Request,
  canonicalHost: string = DEFAULT_CANONICAL_HOST,
): string | null {
  const headerSlug = normalizeTenantSlug(
    request.headers.get(TENANT_SLUG_HEADER),
  );
  if (headerSlug) return headerSlug;
  try {
    return parseTenantSlugFromHostname(
      new URL(request.url).hostname,
      canonicalHost,
    );
  } catch {
    return null;
  }
}

type TenantSlugRow = { id: number; slug: string };

async function commercialSlugsForActor(
  db: D1Database,
  actor: AppActor,
): Promise<Map<number, string>> {
  const ids = [
    ...new Set(
      actor.memberships
        .filter((membership) => membership.isActive)
        .map((membership) => membership.tenantId ?? membership.agencyId)
        .filter((id) => Number.isSafeInteger(id) && (id as number) >= 0),
    ),
  ] as number[];
  const slugs = new Map<number, string>();
  if (!ids.length) return slugs;
  const rows = await db
    .prepare(
      `SELECT id, id_slug AS slug FROM tenants WHERE kind = 'commercial' AND is_active = 1 AND id IN (${ids.map(() => "?").join(",")})`,
    )
    .bind(...ids)
    .all<TenantSlugRow>();
  for (const row of rows.results ?? []) slugs.set(row.id, row.slug);
  return slugs;
}

function mismatchResponse(expectedHost?: string): Response {
  return Response.json(
    {
      error: {
        code: TENANT_HOST_MISMATCH,
        message:
          "Estás en el espacio de otro tenant. Abre tu URL dedicada para continuar.",
      },
      ...(expectedHost ? { expectedHost } : {}),
    },
    { status: 403 },
  );
}

function assertWorkspaceRequest(
  actor: AppActor,
  url: URL,
  path: string,
  method: string,
) {
  // These route families select their workspace in the numeric path segment.
  const target =
    /^\/v1\/(tenants|agencies|studio|dynamic-crm)\/([^/]+)(?:\/|$)/.exec(path);
  if (target && !(target[1] === "tenants" && target[2] === "current"))
    assertWorkspaceTenant(actor, target[2]);
  const quoteTenant = /^\/api\/tenants\/([^/]+)\/quote-links(?:\/|$)/.exec(
    path,
  )?.[1];
  if (quoteTenant !== undefined) assertWorkspaceTenant(actor, quoteTenant);

  for (const field of ["tenantId", "agencyId", "tenant"]) {
    for (const value of url.searchParams.getAll(field))
      assertWorkspaceTenant(actor, value.trim());
  }
  if (path.startsWith("/v1/access-control/")) {
    for (const scope of url.searchParams.getAll("scope"))
      assertWorkspaceTenant(actor, scope);
  }
  if (path === "/v1/realtime/subscribe") {
    for (const room of url.searchParams.getAll("room"))
      if (!room.startsWith("principal:")) assertWorkspaceTenant(actor, room);
  }
  if (
    (path.replace(/\/$/, "") === "/v1/tenants" &&
      method !== "GET" &&
      method !== "HEAD") ||
    /^\/v1\/identity\/oauth-clients(?:\/|$)/.test(path)
  )
    assertWorkspaceTenant(actor, undefined);
}

/**
 * Blocks data access when the public tenant hostname does not match the
 * authenticated actor's tenant. On a dedicated host, platform administrators
 * get a request-local workspace verified against the tenant catalog.
 * Requests without a tenant hint keep their usual platform or account scope.
 */
export function tenantHostGuard(
  db: D1Database,
  canonicalHost: string = DEFAULT_CANONICAL_HOST,
): MiddlewareHandler {
  const canonical = normalizeCanonicalHost(canonicalHost);
  return async (context, next) => {
    const request = context.req.raw;
    const url = new URL(context.req.url);
    const headerSlug = normalizeTenantSlug(
      request.headers.get(TENANT_SLUG_HEADER),
    );
    const hostSlug = parseTenantSlugFromHostname(url.hostname, canonical);
    if (headerSlug && hostSlug && headerSlug !== hostSlug) {
      const actor = actorFromContext(context);
      const recordingScopedOAuth =
        actor.credential?.kind === "oauth" &&
        actor.credential.scopes.some((scope) =>
          scope.startsWith("recordings:"),
        );
      if (recordingScopedOAuth || actor.globalRoles.includes("platform_admin"))
        return mismatchResponse();
    }
    const slug = headerSlug ?? hostSlug;
    if (!slug) {
      await next();
      return;
    }
    const actor = actorFromContext(context);
    if (actor.credential?.kind === "personal-api-key") {
      const hostSlug = parseTenantSlugFromHostname(
        new URL(context.req.url).hostname,
        canonical,
      );
      for (const hint of new Set(
        [slug, hostSlug].filter((value): value is string => Boolean(value)),
      )) {
        const tenant = await resolveTenantSlug(db, hint);
        if (!tenant || tenant.id !== actor.credential.tenantId)
          return mismatchResponse();
      }
      context.set(RESOLVED_TENANT_HOST_ID, actor.credential.tenantId);
      await next();
      return;
    }
    if (actor.globalRoles.includes("platform_admin")) {
      const tenant = await resolveTenantSlug(db, slug);
      if (!tenant)
        return context.json(
          { error: { code: "TENANT_NOT_FOUND", message: "Tenant not found." } },
          404,
          { "cache-control": "no-store" },
        );
      const scopedActor = { ...actor, workspaceTenantId: tenant.id };
      assertWorkspaceRequest(
        scopedActor,
        url,
        context.req.path,
        request.method,
      );
      context.set(RESOLVED_TENANT_HOST_ID, tenant.id);
      context.set("actor", scopedActor);
      await next();
      return;
    }
    // Runner credentials deliberately carry no cached memberships. Verify the
    // requested host against the current membership without extending key scopes.
    if (actor.credential?.kind === "companion-runner") {
      const tenant = await resolveTenantSlug(db, slug);
      if (
        !tenant ||
        !(await db
          .prepare(
            `SELECT 1 FROM identity_tenant_membership WHERE tenant_id=? AND principal_id=? AND is_active=1
             UNION ALL SELECT 1 FROM identity_global_role WHERE principal_id=? AND role='platform_admin' LIMIT 1`,
          )
          .bind(tenant.id, actor.principal.id, actor.principal.id)
          .first())
      )
        return mismatchResponse();
      context.set(RESOLVED_TENANT_HOST_ID, tenant.id);
      context.set("actor", { ...actor, workspaceTenantId: tenant.id });
      await next();
      return;
    }
    const [slugs, requestedTenant] = await Promise.all([
      commercialSlugsForActor(db, actor),
      resolveTenantSlug(db, slug),
    ]);
    if (requestedTenant && slugs.has(requestedTenant.id)) {
      context.set(RESOLVED_TENANT_HOST_ID, requestedTenant.id);
      await next();
      return;
    }
    const ownSlug = [...slugs.values()].sort()[0];
    context.header("cache-control", "no-store");
    return mismatchResponse(
      ownSlug ? buildTenantHostname(ownSlug, canonical) : undefined,
    );
  };
}
