import { isLocalStudioEnvironment } from "./local-studio-environment";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { dialectFor } from "@savia/db/dialect";
import { AccessControlError, denyAccess } from "../auth/access-registry";
import { actorFromContext } from "../auth/middleware";
import type { AppActor } from "../auth/types";
import {
  publishRealtime,
  type RealtimeHubClient,
} from "../realtime/hub-client";
import { tenantRoom } from "../realtime/protocol";

const optionIds = ["bookings", "pages", "companion-recordings"] as const;
const optionIdSchema = z.enum(optionIds);
const tenantIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);
const ruleSchema = z
  .object({
    enabled: z.boolean(),
    roleIds: z.array(z.string().min(1)).nullable(),
  })
  .strict();
const putRuleSchema = ruleSchema
  .extend({ expectedRule: ruleSchema.optional() })
  .strict();
const rulesSchema = z.object({
  bookings: ruleSchema,
  pages: ruleSchema,
  "companion-recordings": ruleSchema,
});
const roleSchema = z.object({
  id: z.string(),
  label: z.string(),
  systemRole: z.string().nullable(),
});
const settingsSchema = z.object({
  rules: rulesSchema,
  roles: z.array(roleSchema),
});
const availabilitySchema = z.object({
  bookingTenantIds: z.array(z.number().int()),
  "my-day": z.boolean().optional(),
  moduleVersions: z.record(z.string(), z.string()).optional(),
  bookingModuleVersions: z.record(z.string(), z.string()).optional(),
  pages: z.boolean(),
  "companion-recordings": z.boolean(),
});

type OptionId = z.infer<typeof optionIdSchema>;
type Rule = z.infer<typeof ruleSchema>;
type Role = z.infer<typeof roleSchema>;
type StoredRule = {
  option_id: OptionId;
  enabled: number;
  role_ids: string | null;
};
const defaultRule: Rule = { enabled: true, roleIds: null };
const readRule = (row: StoredRule): Rule => ({
  enabled: row.enabled === 1,
  roleIds: row.role_ids === null ? null : JSON.parse(row.role_ids),
});
function sameRule(left: Rule, right: Rule) {
  if (left.enabled !== right.enabled) return false;
  if (left.roleIds === null || right.roleIds === null)
    return left.roleIds === right.roleIds;
  const savedIds = new Set(left.roleIds);
  return (
    savedIds.size === new Set(right.roleIds).size &&
    right.roleIds.every((id) => savedIds.has(id))
  );
}

function workspaceOptionConflict() {
  return new AccessControlError(
    409,
    "WORKSPACE_OPTION_CONFLICT",
    "This workspace option changed. Reload it and try again.",
  );
}
const roleScope = (id: number) => `tenant:${id}`;
const platformRoleId = (id: number) => `builtin:tenant:${id}:platform_admin`;

function roleIdsSql(db: D1Database) {
  return dialectFor(db).name === "postgres"
    ? "SELECT value FROM jsonb_array_elements_text(?::jsonb) AS selected_role(value)"
    : "SELECT value FROM json_each(?)";
}

function validRoleSelectionSql(db: D1Database) {
  return `NOT EXISTS (
    SELECT 1 FROM (${roleIdsSql(db)}) AS selected_role
    WHERE selected_role.value<>?
      AND NOT EXISTS (
        SELECT 1 FROM access_roles r
        WHERE r.scope=? AND r.id=selected_role.value AND r.enabled=1
      )
  )`;
}

async function hasActiveRoleSelection(
  db: D1Database,
  tenantId: number,
  roleIds: string[],
) {
  const row = await db
    .prepare(`SELECT ${validRoleSelectionSql(db)} AS valid`)
    .bind(
      JSON.stringify(roleIds),
      platformRoleId(tenantId),
      roleScope(tenantId),
    )
    .first<{ valid: number | boolean }>();
  return row?.valid === 1 || row?.valid === true;
}

const managementScope = `FROM tenants t
  JOIN identity_principal p ON p.id=? AND p.is_active=1
  WHERE t.id=? AND t.kind='commercial' AND t.is_active=1
    AND ((?=1 AND EXISTS (
      SELECT 1 FROM identity_global_role g WHERE g.principal_id=p.id AND g.role='platform_admin'
    )) OR EXISTS (
      SELECT 1 FROM identity_tenant_membership m
      WHERE m.tenant_id=t.id AND m.principal_id=p.id AND m.is_active=1
        AND m.role IN ('tenant_admin', 'agency_admin')
    ))`;

function managementParameters(actor: AppActor, tenantId: number) {
  return [
    actor.principal.id,
    tenantId,
    Number(actor.globalRoles.includes("platform_admin")),
  ] as const;
}

async function configurableRoles(
  db: D1Database,
  tenantId: number,
): Promise<Role[]> {
  const { results } = await db
    .prepare(
      'SELECT id,label,legacy_role AS "systemRole" FROM access_roles WHERE scope=? AND enabled=1 ORDER BY protected DESC,label,id',
    )
    .bind(roleScope(tenantId))
    .all<Role>();
  return [
    {
      id: platformRoleId(tenantId),
      label: "Platform administrator",
      systemRole: "platform_admin",
    },
    ...results,
  ];
}

async function readSettings(db: D1Database, actor: AppActor, tenantId: number) {
  const access = await db
    .prepare(`SELECT t.id ${managementScope}`)
    .bind(...managementParameters(actor, tenantId))
    .first();
  if (!access) return denyAccess();
  const [roles, stored] = await Promise.all([
    configurableRoles(db, tenantId),
    db
      .prepare(
        "SELECT option_id,enabled,role_ids FROM workspace_options WHERE tenant_id=?",
      )
      .bind(tenantId)
      .all<StoredRule>(),
  ]);
  const rules: z.infer<typeof rulesSchema> = {
    bookings: defaultRule,
    pages: defaultRule,
    "companion-recordings": defaultRule,
  };
  for (const row of stored.results) rules[row.option_id] = readRule(row);
  return { roles, rules };
}

async function saveRule(
  db: D1Database,
  actor: AppActor,
  tenantId: number,
  optionId: OptionId,
  rule: z.infer<typeof putRuleSchema>,
): Promise<Rule> {
  const access = await db
    .prepare(`SELECT t.id ${managementScope}`)
    .bind(...managementParameters(actor, tenantId))
    .first();
  if (!access) return denyAccess();
  const { expectedRule, ...nextRule } = rule;
  const roleIds =
    nextRule.roleIds === null ? null : [...new Set(nextRule.roleIds)];
  if (roleIds) {
    const available = new Set(
      (await configurableRoles(db, tenantId)).map(({ id }) => id),
    );
    if (roleIds.some((id) => !available.has(id)))
      throw new AccessControlError(
        422,
        "INVALID_WORKSPACE_OPTION_ROLE",
        "Select active roles in this tenant.",
      );
  }
  const nextRoleIds = roleIds === null ? null : JSON.stringify(roleIds);
  const validRoleSelection =
    nextRoleIds === null ? "1=1" : validRoleSelectionSql(db);
  const roleSelectionBindings =
    nextRoleIds === null
      ? []
      : [nextRoleIds, platformRoleId(tenantId), roleScope(tenantId)];
  let row: StoredRule | null;
  if (expectedRule === undefined) {
    row = await db
      .prepare(
        `INSERT INTO workspace_options(tenant_id,option_id,enabled,role_ids)
       SELECT t.id,?,?,? ${managementScope} AND ${validRoleSelection}
       ON CONFLICT(tenant_id,option_id) DO UPDATE SET enabled=excluded.enabled,role_ids=excluded.role_ids
       RETURNING option_id,enabled,role_ids`,
      )
      .bind(
        optionId,
        Number(nextRule.enabled),
        nextRoleIds,
        ...managementParameters(actor, tenantId),
        ...roleSelectionBindings,
      )
      .first<StoredRule>();
  } else {
    const existing = await db
      .prepare(
        "SELECT option_id,enabled,role_ids FROM workspace_options WHERE tenant_id=? AND option_id=?",
      )
      .bind(tenantId, optionId)
      .first<StoredRule>();
    const currentRule = existing ? readRule(existing) : defaultRule;
    if (!sameRule(currentRule, expectedRule)) throw workspaceOptionConflict();
    if (existing) {
      row = await db
        .prepare(
          `UPDATE workspace_options SET enabled=?,role_ids=?
         WHERE tenant_id=? AND option_id=? AND enabled=?
           AND (role_ids=? OR (role_ids IS NULL AND CAST(? AS TEXT) IS NULL))
           AND EXISTS (SELECT t.id ${managementScope})
           AND ${validRoleSelection}
         RETURNING option_id,enabled,role_ids`,
        )
        .bind(
          Number(nextRule.enabled),
          nextRoleIds,
          tenantId,
          optionId,
          existing.enabled,
          existing.role_ids,
          existing.role_ids,
          ...managementParameters(actor, tenantId),
          ...roleSelectionBindings,
        )
        .first<StoredRule>();
    } else {
      row = await db
        .prepare(
          `INSERT INTO workspace_options(tenant_id,option_id,enabled,role_ids)
         SELECT t.id,?,?,? ${managementScope} AND ${validRoleSelection}
         ON CONFLICT(tenant_id,option_id) DO UPDATE SET enabled=excluded.enabled,role_ids=excluded.role_ids
         WHERE workspace_options.enabled=1 AND workspace_options.role_ids IS NULL
           AND EXISTS (SELECT t.id ${managementScope})
         RETURNING option_id,enabled,role_ids`,
        )
        .bind(
          optionId,
          Number(nextRule.enabled),
          nextRoleIds,
          ...managementParameters(actor, tenantId),
          ...roleSelectionBindings,
          ...managementParameters(actor, tenantId),
        )
        .first<StoredRule>();
    }
  }
  if (!row) {
    const stillAuthorized = await db
      .prepare(`SELECT t.id ${managementScope}`)
      .bind(...managementParameters(actor, tenantId))
      .first();
    if (!stillAuthorized) return denyAccess();
    if (
      roleIds !== null &&
      !(await hasActiveRoleSelection(db, tenantId, roleIds))
    )
      throw new AccessControlError(
        422,
        "INVALID_WORKSPACE_OPTION_ROLE",
        "Select active roles in this tenant.",
      );
    if (expectedRule === undefined) return denyAccess();
    throw workspaceOptionConflict();
  }
  return readRule(row);
}

export async function readAvailability(
  db: D1Database,
  actor: AppActor,
  tenantId?: number,
  requireWorkspace = false,
  localStudio = false,
) {
  const principalId = actor.principal.id;
  // Runner keys never inherit global privileges. Only use the verified owner
  // role when resolving the section list for a specific workspace.
  const platform =
    actor.globalRoles.includes("platform_admin") ||
    (actor.credential?.kind === "companion-runner" &&
      tenantId !== undefined &&
      Boolean(
        await db
          .prepare(
            "SELECT 1 FROM identity_global_role WHERE principal_id=? AND role='platform_admin'",
          )
          .bind(principalId)
          .first(),
      ));
  type PersonalPlugin = OptionId | "my-day" | "office-suite";
  type TenantOptionRow = {
    plugin: PersonalPlugin | null;
    plugin_version: string | null;
    tenant_id: number;
    is_member: number;
    option_id: OptionId | null;
    enabled: number | null;
    role_ids: string | null;
  };
  type AssignedRoleRow = { tenant_id: number; role_id: string };
  // Keep the membership and tenant lookups indexable. Only platform
  // administrators can see commercial tenants without a membership.
  const membershipJoin = platform ? "LEFT JOIN" : "JOIN";
  const tenantFilter = tenantId === undefined ? "" : "AND t.id=?";
  const [options, assigned] = await db.batch<TenantOptionRow | AssignedRoleRow>(
    [
      db
        .prepare(
          `SELECT t.id AS tenant_id, CASE WHEN m.principal_id IS NULL THEN 0 ELSE 1 END AS is_member,
              o.option_id,o.enabled,o.role_ids,a.version AS plugin_version,${dialectFor(db).jsonText("a.store_json", "$.personalScreen")} AS plugin
       FROM tenants t
       JOIN identity_principal p ON p.id=? AND p.is_active=1
       ${membershipJoin} identity_tenant_membership m ON m.tenant_id=t.id AND m.principal_id=p.id AND m.is_active=1
       LEFT JOIN studio_extension_installations i ON i.tenant_id='tenant:'||t.id
         AND i.enabled=1 AND i.id LIKE 'custom.personal-%'
       LEFT JOIN plugin_store_artifacts a ON a.tenant_id=i.tenant_id AND a.id=i.id AND a.version=i.version
         AND i.id='custom.personal-'||${dialectFor(db).jsonText("a.store_json", "$.personalScreen")}
       LEFT JOIN workspace_options o ON o.tenant_id=t.id AND i.id='custom.personal-'||o.option_id
       WHERE (t.kind='commercial' OR (t.id=0 AND t.kind='platform' AND ?=1)) AND t.is_active=1 ${tenantFilter}
         AND (m.principal_id IS NOT NULL OR ?=1)
       ORDER BY t.id`,
        )
        .bind(
          principalId,
          Number(localStudio && platform),
          ...(tenantId === undefined ? [] : [tenantId]),
          Number(platform),
        ),
      db
        .prepare(
          `SELECT m.tenant_id,r.id AS role_id
       FROM identity_tenant_membership m
       JOIN access_assignments a ON a.scope='tenant:'||m.tenant_id AND a.principal_id=m.principal_id
       JOIN access_roles r ON r.scope=a.scope AND r.id=a.role_id AND r.enabled=1
       WHERE m.principal_id=? AND m.is_active=1
         AND (r.protected=0 OR r.legacy_role=m.role)`,
        )
        .bind(principalId),
    ],
  );
  const releases = new Map<number, Map<PersonalPlugin, string>>();
  const tenants = new Map<
    number,
    { member: boolean; rules: Map<PersonalPlugin, Rule> }
  >();
  for (const row of options.results as TenantOptionRow[]) {
    const id = Number(row.tenant_id);
    const tenant = tenants.get(id) ?? {
      member: row.is_member === 1,
      rules: new Map<PersonalPlugin, Rule>(),
    };
    if (row.plugin) {
      if (row.plugin_version && row.plugin_version !== "1.0.0") {
        const versions = releases.get(id) ?? new Map<PersonalPlugin, string>();
        versions.set(row.plugin, row.plugin_version);
        releases.set(id, versions);
      }
      tenant.rules.set(
        row.plugin,
        row.option_id !== null && row.enabled !== null
          ? readRule({ ...row, option_id: row.option_id, enabled: row.enabled })
          : defaultRule,
      );
    }
    tenants.set(id, tenant);
  }
  const allowed = (id: number, optionId: PersonalPlugin) => {
    const rule = tenants.get(id)?.rules.get(optionId);
    if (!rule) return false;
    const { enabled, roleIds } = rule;
    if (!enabled || roleIds === null) return enabled;
    return (
      (platform && roleIds.includes(platformRoleId(id))) ||
      (assigned.results as AssignedRoleRow[]).some(
        (row) => Number(row.tenant_id) === id && roleIds.includes(row.role_id),
      )
    );
  };
  const memberTenantId = [...tenants].find(([, tenant]) => tenant.member)?.[0];
  const current =
    tenantId ??
    memberTenantId ??
    (localStudio && platform && tenants.has(0) ? 0 : undefined);
  const versions = current === undefined ? undefined : releases.get(current);
  const moduleVersions =
    versions && current !== undefined
      ? Object.fromEntries(
          [...versions].filter(([plugin]) => allowed(current, plugin)),
        )
      : undefined;
  const bookingTenantIds = [...tenants.keys()].filter((id) =>
    allowed(id, "bookings"),
  );
  // A shared host can open a different workspace from the first membership.
  // Dedicated hosts always use the scoped installation, regardless of query parameters.
  const bookingModuleVersions = Object.fromEntries(
    bookingTenantIds.flatMap((id) => {
      const version = releases.get(id)?.get("bookings");
      return version ? [[id, version] as const] : [];
    }),
  );
  return {
    ...(tenantId === undefined && bookingTenantIds.length
      ? { bookingModuleVersions }
      : {}),
    ...(moduleVersions && Object.keys(moduleVersions).length
      ? { moduleVersions }
      : {}),
    bookingTenantIds,
    "my-day":
      current === undefined ? !requireWorkspace : allowed(current, "my-day"),
    pages:
      current === undefined ? !requireWorkspace : allowed(current, "pages"),
    "companion-recordings":
      current === undefined
        ? platform && !requireWorkspace
        : allowed(current, "companion-recordings"),
  };
}

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const response = <T extends z.ZodType>(schema: T) => ({
  200: {
    description: "Workspace options",
    content: json(z.object({ data: schema })),
  },
  400: { description: "Invalid request" },
  403: { description: "Access denied" },
  422: { description: "Invalid role selection" },
});
const currentRoute = createRoute({
  method: "get",
  path: "/v1/workspace-options",
  tags: ["Workspace options"],
  summary: "Get available options for the signed-in workspace",
  security: [{ oauth2: ["savia.api.read"] }],
  request: { query: z.object({ tenantId: tenantIdSchema.optional() }) },
  responses: response(availabilitySchema),
});
const getRoute = createRoute({
  method: "get",
  path: "/v1/tenants/{tenantId}/workspace-options",
  tags: ["Workspace options"],
  summary: "Get a tenant’s option rules",
  security: [{ oauth2: ["savia.api.read"] }],
  request: { params: z.object({ tenantId: tenantIdSchema }) },
  responses: response(settingsSchema),
});
const putRoute = createRoute({
  method: "put",
  path: "/v1/tenants/{tenantId}/workspace-options/{optionId}",
  tags: ["Workspace options"],
  summary: "Replace the tenant and role rule for one workspace option",
  security: [{ oauth2: ["savia.api.write"] }],
  request: {
    params: z.object({ tenantId: tenantIdSchema, optionId: optionIdSchema }),
    body: { required: true, content: json(putRuleSchema) },
  },
  responses: {
    ...response(ruleSchema),
    409: { description: "Workspace option changed" },
  },
});

export function registerWorkspaceOptionRoutes(
  app: OpenAPIHono,
  db: D1Database,
  realtime?: RealtimeHubClient,
) {
  app.openapi(currentRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    const { tenantId } = c.req.valid("query");
    const actor = actorFromContext(c);
    return c.json(
      {
        data: await readAvailability(
          db,
          actor,
          tenantId ?? actor.workspaceTenantId,
          false,
          isLocalStudioEnvironment(c.env),
        ),
      },
      200,
    );
  });
  app.openapi(getRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    const { tenantId } = c.req.valid("param");
    return c.json(
      { data: await readSettings(db, actorFromContext(c), tenantId) },
      200,
    );
  });
  app.openapi(putRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    const { tenantId, optionId } = c.req.valid("param");
    const data = await saveRule(
      db,
      actorFromContext(c),
      tenantId,
      optionId,
      c.req.valid("json"),
    );
    const event = {
      topic: "settings" as const,
      type: "updated" as const,
      collection: "workspace-options",
    };
    publishRealtime(realtime, tenantRoom(tenantId), event);
    publishRealtime(realtime, tenantRoom(0), event);
    return c.json({ data }, 200);
  });
}
