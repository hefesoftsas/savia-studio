import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { dialectFor } from "@savia/db/dialect";
import { hasCustomAccess } from "../auth/access-context";
import { loadAccessPolicy } from "../auth/access-repository";
import { actorFromContext } from "../auth/middleware";
import { workspaceTenantMatches } from "../auth/workspace-scope";
import {
  canAccessSharedCrm,
  canManageSharedCrm,
} from "../external-crm/hubspot-access";

const workspaceSchema = z.object({
  id: z.string(),
  tenantId: z.number(),
  label: z.string(),
  kind: z.enum(["platform", "tenant"]),
  apiBasePath: z.string(),
});

const listRoute = createRoute({
  method: "get",
  path: "/v1/tenant-workspaces",
  tags: ["Tenants"],
  summary: "List authorized tenant workspaces",
  responses: {
    200: {
      description: "Authorized tenant workspaces",
      content: {
        "application/json": {
          schema: z.object({ data: z.array(workspaceSchema) }),
        },
      },
    },
  },
});

const widgetCatalogCapabilitiesRoute = createRoute({
  method: "get",
  path: "/v1/tenant-workspaces/{tenantId}/my-day-widget-capabilities",
  tags: ["Tenants"],
  summary: "Read My Day widget catalog capabilities for one tenant",
  request: {
    params: z.object({ tenantId: z.coerce.number().int().nonnegative() }),
  },
  responses: {
    200: {
      description: "Catalog capabilities in the requested tenant workspace",
      content: {
        "application/json": {
          schema: z.object({
            canReadWidgetCollections: z.boolean(),
            canReadWidgetExtensions: z.boolean(),
          }),
        },
      },
    },
    404: {
      description: "Workspace is not available to the current principal",
      content: {
        "application/json": {
          schema: z.object({ error: z.object({ code: z.string() }) }),
        },
      },
    },
  },
});

async function widgetCatalogCapabilities(
  db: D1Database,
  actor: ReturnType<typeof actorFromContext>,
  tenantId: number,
) {
  const scope = `tenant:${tenantId}` as const;
  const manager = canManageSharedCrm(actor, scope);
  const customAccess =
    !manager && (await hasCustomAccess(db, actor.principal.id, scope));
  let canReadWidgetCollections = manager;
  if (customAccess) {
    const policy = await loadAccessPolicy(db, actor, scope);
    const readableCollections = new Set(
      policy.grants
        .filter(
          (grant) =>
            grant.resource.startsWith("collection:") && grant.action === "read",
        )
        .map((grant) => grant.resource.slice("collection:".length)),
    );
    const readablePages = new Set(
      policy.grants
        .filter(
          (grant) =>
            grant.resource.startsWith("page:") && grant.action === "read",
        )
        .map((grant) => grant.resource.slice("page:".length)),
    );
    canReadWidgetCollections = [...readableCollections].some((name) =>
      readablePages.has(name),
    );
  } else if (!manager && canAccessSharedCrm(actor, scope)) {
    const shared = await db
      .prepare(
        "SELECT 1 FROM crm_collection_bindings WHERE tenant_id=? AND " +
          dialectFor(db).jsonValue("config", "$.kind") +
          "='crm' AND " +
          dialectFor(db).jsonValue("config", "$.provider") +
          " IN ('hubspot','salesforce','zoho','pipedrive') AND " +
          dialectFor(db).jsonValue("config", "$.accessScope") +
          "='tenant' LIMIT 1",
      )
      .bind(scope)
      .first();
    canReadWidgetCollections = Boolean(shared);
  }
  return {
    canReadWidgetCollections,
    canReadWidgetExtensions: manager,
  };
}

export function registerTenantWorkspaceRoutes(
  app: OpenAPIHono,
  db: D1Database,
) {
  app.openapi(listRoute, async (c) => {
    const actor = actorFromContext(c);
    const workspace = actor.workspaceTenantId;
    const platform =
      workspace === undefined && actor.globalRoles.includes("platform_admin");
    const membershipIds =
      workspace === undefined
        ? actor.memberships
            .filter((membership) => membership.isActive)
            .map((membership) => membership.tenantId ?? membership.agencyId)
        : [workspace];
    const rows = platform
      ? await db
          .prepare(
            "SELECT id,name,kind FROM tenants WHERE is_active=1 ORDER BY CASE WHEN kind='platform' THEN 0 ELSE 1 END,name,id",
          )
          .all<{ id: number; name: string; kind: string }>()
      : membershipIds.length
        ? await db
            .prepare(
              `SELECT id,name,kind FROM tenants WHERE is_active=1 AND kind='commercial' AND id IN (${membershipIds.map(() => "?").join(",")}) ORDER BY name,id`,
            )
            .bind(...membershipIds)
            .all<{ id: number; name: string; kind: string }>()
        : { results: [] as Array<{ id: number; name: string; kind: string }> };
    c.header("cache-control", "no-store");
    return c.json(
      {
        data: rows.results.map((row) => ({
          id: `tenant:${row.id}`,
          tenantId: row.id,
          label: row.name,
          kind:
            row.kind === "platform"
              ? ("platform" as const)
              : ("tenant" as const),
          apiBasePath: `/v1/studio/${row.id}`,
        })),
      },
      200,
    );
  });

  app.openapi(widgetCatalogCapabilitiesRoute, async (c) => {
    const actor = actorFromContext(c);
    const tenantId = c.req.valid("param").tenantId;
    const scope = `tenant:${tenantId}` as const;
    const workspace = await db
      .prepare("SELECT kind FROM tenants WHERE id=? AND is_active=1")
      .bind(tenantId)
      .first<{ kind: string }>();
    const hasMembership = actor.memberships.some(
      (membership) =>
        membership.isActive &&
        (membership.tenantId ?? membership.agencyId) === tenantId,
    );
    const isPlatformAdmin = actor.globalRoles.includes("platform_admin");
    if (
      !workspace ||
      !workspaceTenantMatches(actor, scope) ||
      (tenantId === 0 && (!isPlatformAdmin || workspace.kind !== "platform")) ||
      (tenantId !== 0 && workspace.kind !== "commercial") ||
      (!isPlatformAdmin && !hasMembership)
    )
      return c.json({ error: { code: "TENANT_NOT_FOUND" } }, 404);
    c.header("cache-control", "no-store");
    return c.json(await widgetCatalogCapabilities(db, actor, tenantId), 200);
  });
}
