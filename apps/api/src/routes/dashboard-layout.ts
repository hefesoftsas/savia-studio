import { dashboardLayoutSchema } from "@savia/studio-shared/dashboard-layout";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { actorFromContext } from "../auth/middleware";
import type { AppActor } from "../auth/types";
import {
  createDashboardLayoutRepository,
  DashboardLayoutConflict,
} from "../user-preferences/dashboard-layout";

const tenantParams = z.object({
  tenantId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
const responseSchema = z.object({
  data: dashboardLayoutSchema,
  revision: z.number().int().nonnegative(),
});

async function authorizeTenant(
  db: D1Database,
  actor: AppActor,
  tenantId: number,
) {
  if (!actor.principal.isActive)
    throw new HTTPException(403, { message: "Tenant membership is required." });
  const tenant = await db
    .prepare(
      "SELECT 1 AS active FROM tenants WHERE id=? AND kind='commercial' AND is_active=1",
    )
    .bind(tenantId)
    .first<{ active: number }>();
  if (!tenant) throw new HTTPException(404, { message: "Tenant unavailable." });
  const platformAdmin = actor.globalRoles.includes("platform_admin");
  const principal = await db
    .prepare(
      "SELECT 1 AS active FROM identity_principal WHERE id=? AND is_active=1",
    )
    .bind(actor.principal.id)
    .first<{ active: number }>();
  if (!principal)
    throw new HTTPException(403, { message: "An active account is required." });
  const membership = await db
    .prepare(
      "SELECT 1 AS active FROM identity_principal p JOIN identity_tenant_membership m ON m.principal_id=p.id AND m.tenant_id=? AND m.is_active=1 WHERE p.id=? AND p.is_active=1 LIMIT 1",
    )
    .bind(tenantId, actor.principal.id)
    .first<{ active: number }>();
  if (!membership && !platformAdmin)
    throw new HTTPException(403, {
      message: "Active tenant membership is required.",
    });
}

const getRoute = createRoute({
  method: "get",
  path: "/v1/tenants/{tenantId}/user-preferences/dashboard-layout",
  tags: ["User preferences"],
  summary: "Read the caller's dashboard layout for a tenant",
  security: [{ oauth2: ["savia.api.read"] }],
  request: { params: tenantParams },
  responses: {
    200: {
      description: "Dashboard layout",
      content: { "application/json": { schema: responseSchema } },
    },
  },
});

const putRoute = createRoute({
  method: "put",
  path: "/v1/tenants/{tenantId}/user-preferences/dashboard-layout",
  tags: ["User preferences"],
  summary: "Save the caller's dashboard layout for a tenant",
  security: [{ oauth2: ["savia.api.write"] }],
  request: {
    params: tenantParams,
    body: {
      required: true,
      content: { "application/json": { schema: z.unknown() } },
    },
  },
  responses: {
    200: {
      description: "Saved dashboard layout",
      content: { "application/json": { schema: responseSchema } },
    },
    400: { description: "Invalid dashboard layout" },
    412: { description: "Dashboard layout revision is stale" },
  },
});

export function registerDashboardLayoutRoutes(
  app: OpenAPIHono,
  db: D1Database,
) {
  const layouts = createDashboardLayoutRepository(db);
  app.use(
    "/v1/tenants/:tenantId/user-preferences/dashboard-layout",
    bodyLimit({ maxSize: 65536 }),
  );

  app.openapi(getRoute, async (context) => {
    const tenantId = context.req.valid("param").tenantId;
    const actor = actorFromContext(context);
    await authorizeTenant(db, actor, tenantId);
    const principalId = actor.principal.id;
    const saved = await layouts.get(principalId, tenantId);
    const revision = saved?.revision ?? 0;
    context.header("Cache-Control", "no-store");
    context.header("ETag", `"${revision}"`);
    return context.json(
      { data: saved?.data ?? { version: 1 as const, boards: [] }, revision },
      200,
    );
  });

  app.openapi(putRoute, async (context) => {
    const tenantId = context.req.valid("param").tenantId;
    const actor = actorFromContext(context);
    await authorizeTenant(db, actor, tenantId);
    const principalId = actor.principal.id;
    const ifMatch = context.req.header("If-Match");
    let expectedRevision: number | undefined;
    if (ifMatch !== undefined) {
      const matched = /^"(0|[1-9][0-9]*)"$/.exec(ifMatch);
      if (!matched)
        throw new HTTPException(400, {
          message: "If-Match must contain a dashboard ETag.",
        });
      expectedRevision = Number(matched[1]);
    }
    try {
      const saved = await layouts.save(
        principalId,
        tenantId,
        context.req.valid("json"),
        expectedRevision,
      );
      context.header("Cache-Control", "no-store");
      context.header("ETag", `"${saved.revision}"`);
      return context.json({ data: saved.data, revision: saved.revision }, 200);
    } catch (error) {
      if (error instanceof DashboardLayoutConflict)
        throw new HTTPException(412, {
          message: "Dashboard layout changed. Reload before saving.",
        });
      if (error instanceof z.ZodError)
        throw new HTTPException(400, {
          message: "Dashboard layout is invalid.",
        });
      throw error;
    }
  });
}
