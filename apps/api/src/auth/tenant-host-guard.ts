import { resolveTenantSlug } from "../tenant-slugs";
import type { MiddlewareHandler } from "hono";
import {
  buildTenantHostname,
  cookieDomainForHost,
  DEFAULT_CANONICAL_HOST,
  normalizeCanonicalHost,
  normalizeTenantSlug,
  parseTenantSlugFromHostname,
  tenantDomainForHost,
  TENANT_SLUG_HEADER,
} from "@savia/tenant-host/tenant-host";
import { tenantMcpRequests } from "../tenant-mcp/scope";
import { actorFromContext } from "./middleware";
import { tenantHostMismatch, workspaceHome } from "./workspace-host";
import type { AppActor } from "./types";
import { assertWorkspaceTenant } from "./workspace-scope";

export { TENANT_HOST_MISMATCH } from "./workspace-host";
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
    return tenantDomainForHost(host) ?? host;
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

/** Apply the same effective identity to every private browser request,
 * including the main domain. Machine credentials keep their own scopes. */
export function tenantHostGuard(
  db: D1Database,
  canonicalHost: string = DEFAULT_CANONICAL_HOST,
): MiddlewareHandler {
  const canonical = normalizeCanonicalHost(canonicalHost);
  return async (context, next) => {
    const request = context.req.raw;
    const url = new URL(context.req.url);
    const actor = actorFromContext(context);
    const header = request.headers.get(TENANT_SLUG_HEADER);
    const headerSlug = normalizeTenantSlug(header);
    const hostSlug = parseTenantSlugFromHostname(url.hostname, canonical);
    if (
      (header !== null && !headerSlug) ||
      (headerSlug && hostSlug && headerSlug !== hostSlug)
    )
      return tenantHostMismatch();
    const slug = headerSlug ?? hostSlug;
    const domain = tenantDomainForHost(url.hostname, canonical);
    if (!domain) {
      // Malformed and reserved labels under a configured wildcard are not
      // single-origin installations. They must not bypass the host check.
      const parent = cookieDomainForHost(url.hostname, canonical)?.slice(1);
      if (parent && tenantDomainForHost(parent, canonical))
        return tenantHostMismatch();
    }
    const credential = actor.credential;
    const delegated =
      tenantMcpRequests.has(request) ||
      credential?.kind === "personal-api-key" ||
      credential?.kind === "companion-runner" ||
      (credential?.kind === "oauth" &&
        !credential.scopes.includes("savia.api.read") &&
        !credential.scopes.includes("savia.api.write") &&
        credential.scopes.some((scope) => scope.startsWith("recordings:")));
    if (domain && (!delegated || actor.impersonation)) {
      const home = await workspaceHome(db, actor, domain);
      if (!home) return tenantHostMismatch();
      const origin = request.headers.get("origin");
      const browserHost =
        origin && URL.canParse(origin) ? new URL(origin).hostname : undefined;
      const browserOnDeployment =
        browserHost && tenantDomainForHost(browserHost, domain) === domain;
      if (
        browserHost &&
        !browserOnDeployment &&
        (cookieDomainForHost(browserHost, domain) ||
          tenantDomainForHost(browserHost))
      )
        return tenantHostMismatch();
      // A gateway can forward the original slug on the canonical API host.
      // A browser using a separate API origin must still be on its own site.
      const requestedHost = slug
        ? buildTenantHostname(slug, domain)
        : browserOnDeployment
          ? browserHost
          : domain;
      if (
        requestedHost !== home.hostname ||
        (browserOnDeployment && browserHost !== home.hostname)
      )
        return tenantHostMismatch(home.hostname, domain);
      if (home.tenantId !== undefined) {
        assertWorkspaceRequest(
          { ...actor, workspaceTenantId: home.tenantId },
          url,
          context.req.path,
          request.method,
        );
        context.set(RESOLVED_TENANT_HOST_ID, home.tenantId);
      }
      await next();
      return;
    }
    if (!slug) {
      await next();
      return;
    }
    if (actor.credential?.kind === "personal-api-key") {
      const tenant = await resolveTenantSlug(db, slug);
      if (!tenant || tenant.id !== actor.credential.tenantId)
        return tenantHostMismatch();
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
        return tenantHostMismatch();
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
    return tenantHostMismatch(
      ownSlug ? buildTenantHostname(ownSlug, canonical) : undefined,
    );
  };
}
