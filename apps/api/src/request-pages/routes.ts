import { dialectFor } from "@savia/db/dialect";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  actorFromContext,
  requirePlatformAdministrator,
} from "../auth/middleware";
import { assertWorkspaceTenant } from "../auth/workspace-scope";
import {
  saviaRequestHeaders,
  type SaviaRequestService,
} from "../routes/savia-request";
import {
  requestPageSchema,
  requestOperations,
  requestCrudRows,
  requestCrudRoles,
} from "@savia/studio-shared/request-page";
import {
  configSchema,
  validateRecord,
  type StudioObject,
} from "@savia/studio-shared/metadata";
import {
  normalizeResult,
  type FlowDescriptor,
  type RunResult,
} from "../request-results/normalize";
import { requestResultSchema } from "../request-results/contracts";
import type { ResultNormalizer } from "../request-results/normalize";
import { validateJsonSchema } from "@savia/studio-shared/json-schema";
import type { RealtimeHubClient } from "../realtime/hub-client";
import { dispatchRealtimeOutbox } from "../realtime/outbox";
const tenantId = z.coerce.number().int().nonnegative().safe();
const pageName = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/);
const formValues = z.record(
  z.string().max(48),
  z.union([z.string().max(100000), z.number().finite(), z.boolean(), z.null()]),
);
const runSchema = z.object({
  id: z.string(),
  tenantId: z.number().int().nonnegative().safe(),
  pageName: z.string(),
  actionId: z.string(),
  label: z.string(),
  mode: z.enum(["mock", "live"]),
  status: z.enum(["running", "complete", "failed"]),
  values: formValues,
  result: requestResultSchema.nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
});
const response = {
  description: "Ejecución guardada",
  content: { "application/json": { schema: runSchema } },
};
const errorResponse = {
  description: "Solicitud rechazada",
  content: {
    "application/json": {
      schema: z.object({
        error: z.object({ code: z.string(), message: z.string() }),
      }),
    },
  },
};
function isTenantEditor(
  actor: ReturnType<typeof actorFromContext>,
  tenantId: number,
) {
  return (
    actor.globalRoles.includes("platform_admin") ||
    actor.memberships.some(
      (membership) =>
        membership.isActive &&
        (membership.tenantId ?? membership.agencyId) === tenantId &&
        ["agency_admin", "tenant_admin", "admin", "owner"].includes(
          membership.role,
        ),
    )
  );
}
const executeRoute = createRoute({
  method: "post",
  path: "/v1/request-pages/runs",
  tags: ["Generated request pages"],
  summary: "Ejecutar una acción configurada en una página generada",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z
            .object({
              id: z.string().uuid(),
              tenantId,
              pageName,
              actionId: z.string().regex(/^[a-z0-9-]{1,80}$/),
              mode: z.enum(["mock", "live"]),
              values: formValues,
            })
            .strict(),
        },
      },
    },
  },
  responses: {
    200: response,
    400: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
    503: errorResponse,
  },
});
const listRoute = createRoute({
  method: "get",
  path: "/v1/request-pages/runs",
  tags: ["Generated request pages"],
  summary:
    "Recuperar las ejecuciones propias de una página sin llamar al proveedor",
  request: { query: z.object({ tenantId, pageName }) },
  responses: {
    200: {
      description: "Historial",
      content: {
        "application/json": { schema: z.object({ data: z.array(runSchema) }) },
      },
    },
  },
});
type Row = {
  id: string;
  tenant_id: string;
  page_name: string;
  action_id: string;
  action_label: string;
  mode: "mock" | "live";
  status: "running" | "complete" | "failed";
  form_values: string;
  result: string | null;
  error: string | null;
  created_at: string;
};
function publicRun(row: Row) {
  return {
    id: row.id,
    tenantId: Number(row.tenant_id.slice("tenant:".length)),
    pageName: row.page_name,
    actionId: row.action_id,
    label: row.action_label,
    mode: row.mode,
    status: row.status,
    values: JSON.parse(row.form_values),
    result: row.result ? JSON.parse(row.result) : null,
    error: row.error,
    createdAt: row.created_at,
  };
}
function sameFormValues(saved: string, values: z.infer<typeof formValues>) {
  let previous: unknown;
  try {
    previous = JSON.parse(saved);
  } catch {
    return false;
  }
  if (!previous || typeof previous !== "object" || Array.isArray(previous))
    return false;
  const fields = previous as Record<string, unknown>;
  const entries = Object.entries(values);
  return (
    Object.keys(fields).length === entries.length &&
    entries.every(
      ([key, value]) => Object.hasOwn(fields, key) && fields[key] === value,
    )
  );
}
async function privateJson(
  service: SaviaRequestService,
  path: string,
  headers: Headers,
  body?: unknown,
): Promise<any> {
  const response = await service.fetch(
    new Request("https://savia-request.internal" + path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    }),
  );
  if (!response.ok)
    throw new Error(
      "Savia request no pudo completar la operación. Revisa su configuración.",
    );
  return response.json();
}
export function registerRequestPageRoutes(
  app: OpenAPIHono,
  db: D1Database,
  service?: SaviaRequestService,
  realtime?: RealtimeHubClient,
  normalizersForTenant: (
    tenantId: string,
  ) => Promise<readonly ResultNormalizer[]> = async () => [],
) {
  app.use("/v1/request-pages/*", async (c, next) => {
    const actor = actorFromContext(c);
    // The catalog and execution routes enforce the selected tenant below.
    // Run history remains a platform administration endpoint.
    if (
      !actor.globalRoles.includes("platform_admin") &&
      !(c.req.method === "POST" && c.req.path === "/v1/request-pages/runs") &&
      !(
        c.req.method === "GET" &&
        c.req.path === "/v1/request-pages/openapi.json"
      )
    )
      requirePlatformAdministrator(actor);
    c.header("cache-control", "no-store");
    await next();
  });
  app.get("/v1/request-pages/openapi.json", async (c) => {
    const startedAt = Date.now();
    const actor = actorFromContext(c);
    const requested = tenantId.optional().safeParse(c.req.query("tenantId"));
    if (!requested.success)
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid tenantId." } },
        400,
      );
    if (requested.data !== undefined)
      assertWorkspaceTenant(actor, requested.data);
    const activeTenant = actor.workspaceTenantId ?? requested.data;
    if (
      activeTenant === undefined &&
      !actor.globalRoles.includes("platform_admin")
    )
      return c.json(
        {
          error: {
            code: "AUTHORIZATION_FORBIDDEN",
            message: "Tenant administration access is required.",
          },
        },
        403,
      );
    if (activeTenant !== undefined && !isTenantEditor(actor, activeTenant))
      return c.json(
        {
          error: {
            code: "AUTHORIZATION_FORBIDDEN",
            message: "Tenant administration access is required.",
          },
        },
        403,
      );
    if (
      activeTenant &&
      !(await db
        .prepare(
          "SELECT id FROM tenants WHERE id=? AND kind='commercial' AND is_active=1 AND purge_token IS NULL",
        )
        .bind(activeTenant)
        .first())
    )
      return c.json(
        { error: { code: "TENANT_NOT_FOUND", message: "Tenant not found." } },
        404,
      );
    if (!service)
      return c.json(
        {
          error: {
            code: "UNAVAILABLE",
            message: "Savia request no está disponible.",
          },
        },
        503,
      );
    const headers = saviaRequestHeaders(
      actor,
      activeTenant ? `tenant:${activeTenant}` : undefined,
      startedAt,
    );
    return c.json(await privateJson(service, "/api/openapi.json", headers));
  });
  app.openapi(listRoute, async (c) => {
    requirePlatformAdministrator(actorFromContext(c));
    const query = c.req.valid("query");
    const rows = await db
      .prepare(
        "SELECT * FROM request_page_runs WHERE principal_id=? AND tenant_id=? AND page_name=? ORDER BY created_at DESC LIMIT 100",
      )
      .bind(
        actorFromContext(c).principal.id,
        `tenant:${query.tenantId}`,
        query.pageName,
      )
      .all<Row>();
    return c.json({ data: rows.results.map(publicRun) }, 200);
  });
  app.openapi(executeRoute, async (c) => {
    const body = c.req.valid("json");
    const actor = actorFromContext(c);
    assertWorkspaceTenant(actor, body.tenantId);
    const owner = actor.principal.id;
    const tenant = `tenant:${body.tenantId}`;
    const platformAdmin = actor.globalRoles.includes("platform_admin");
    const headers = saviaRequestHeaders(
      actor,
      body.tenantId > 0 ? tenant : undefined,
      Date.now(),
    );
    const error = (
      message: string,
      status: 400 | 403 | 404 | 409 | 503 = 400,
    ) => c.json({ error: { code: "REQUEST_PAGE_ERROR", message } }, status);
    const replay = (row: Row) => {
      if (
        row.tenant_id !== tenant ||
        row.page_name !== body.pageName ||
        row.action_id !== body.actionId ||
        row.mode !== body.mode ||
        !sameFormValues(row.form_values, body.values)
      )
        return error("Ese identificador corresponde a otra ejecución.", 409);
      return c.json(publicRun(row), 200);
    };
    const savedRun = await db
      .prepare("SELECT * FROM request_page_runs WHERE id=? AND principal_id=?")
      .bind(body.id, owner)
      .first<Row>();
    if (savedRun && actor.globalRoles.includes("platform_admin"))
      return replay(savedRun);
    if (!platformAdmin && !isTenantEditor(actor, body.tenantId))
      return error(
        "Solo los administradores del tenant pueden ejecutar estas acciones.",
        403,
      );
    if (
      (!platformAdmin || body.tenantId !== 0) &&
      !(await db
        .prepare(
          "SELECT id FROM tenants WHERE id=? AND kind='commercial' AND is_active=1 AND purge_token IS NULL",
        )
        .bind(body.tenantId)
        .first())
    )
      return error("Tenant not found.", 404);
    const stored = await db
      .prepare(
        "SELECT name,label,description,config FROM studio_objects WHERE tenant_id=? AND name=?",
      )
      .bind(tenant, body.pageName)
      .first<{
        name: string;
        label: string;
        description: string;
        config: string;
      }>();
    if (!stored) return error("Página no encontrada.", 404);
    const object: StudioObject = {
      ...stored,
      config: configSchema.parse(
        JSON.parse(stored.config),
      ) as StudioObject["config"],
    };
    const config = requestPageSchema.parse(object.config.studio?.requestPage);
    const action = config.actions.find((a) => a.id === body.actionId);
    if (!action || object.config.studio?.screen?.hidden)
      return error("La acción no está disponible en esta página.", 404);
    const crudRole = requestCrudRoles.find(
      (role) => config.crud?.[role] === body.actionId,
    );
    if (!platformAdmin && !crudRole)
      return error("Solo se pueden ejecutar acciones CRUD configuradas.", 403);
    const executionHeaders =
      crudRole && body.tenantId > 0
        ? saviaRequestHeaders(actor, tenant, Date.now())
        : headers;
    if (savedRun) return replay(savedRun);
    if (!service) return error("Savia request no está disponible.", 503);
    const document = await privateJson(
      service,
      "/api/openapi.json",
      executionHeaders,
    );
    const catalog = requestOperations(document);
    const operation = catalog.find(
      (o) => o.id === action.id && o.operationId === action.operationId,
    );
    if (!operation)
      return error(
        "El request ya no está disponible. Actualiza la página.",
        409,
      );
    if (
      Object.keys(operation.input).some((key) => !action.input[key]) ||
      Object.keys(action.input).some(
        (key) => !Object.hasOwn(operation.input, key),
      )
    )
      return error(
        "Cambió el contrato del request. Vuelve a generar la página.",
        409,
      );
    if (action.kind === "submit" && !crudRole) {
      const validation = validateRecord(object, body.values);
      if (Object.keys(validation.errors).length)
        return error(Object.values(validation.errors).join(" "));
    }
    const input: Record<string, string> = {};
    for (const [key, field] of Object.entries(action.input)) {
      if (!object.config.fields[field])
        return error("La acción referencia un campo que ya no existe.", 409);
      const value = String(body.values[field] ?? "").trim();
      if (
        !value &&
        (action.kind === "lookup" || object.config.fields[field].required)
      )
        return error("Completa " + object.config.fields[field].label + ".");
      input[key] =
        object.config.fields[field].config?.requestTransform === "uppercase"
          ? value.toUpperCase()
          : value;
    }
    for (const [key, value] of Object.entries(input)) {
      const schema = operation.input[key];
      let errors = validateJsonSchema(document, schema, value);
      if (schema.contentSchema) {
        try {
          errors = errors.concat(
            validateJsonSchema(
              document,
              schema.contentSchema,
              JSON.parse(value),
            ),
          );
        } catch {
          errors.push("JSON inválido");
        }
      }
      if (errors.length)
        return error(
          "Los datos no cumplen el contrato vigente de " +
            key +
            ": " +
            errors.join(" ") +
            ". Revisa el request o vuelve a generar la página.",
        );
    }
    const now = new Date().toISOString();
    const inserted = await db
      .prepare(
        dialectFor(db).name === "postgres"
          ? "INSERT INTO request_page_runs(id,principal_id,tenant_id,page_name,action_id,action_label,mode,status,form_values,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'running',?,?,?) ON CONFLICT (id) DO NOTHING"
          : "INSERT OR IGNORE INTO request_page_runs(id,principal_id,tenant_id,page_name,action_id,action_label,mode,status,form_values,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'running',?,?,?)",
      )
      .bind(
        body.id,
        owner,
        tenant,
        body.pageName,
        action.id,
        action.label,
        body.mode,
        JSON.stringify(body.values),
        now,
        now,
      )
      .run();
    if (!inserted.meta.changes) {
      const concurrent = await db
        .prepare(
          "SELECT * FROM request_page_runs WHERE id=? AND principal_id=?",
        )
        .bind(body.id, owner)
        .first<Row>();
      if (!concurrent)
        return error("Identificador de ejecución no disponible.", 409);
      return replay(concurrent);
    }
    try {
      const flow = (await privateJson(
        service,
        "/api/flows/" + action.id,
        executionHeaders,
      )) as FlowDescriptor;
      const run = (await privateJson(
        service,
        "/api/flows/" + action.id + "/runs",
        executionHeaders,
        { mode: body.mode, input },
      )) as RunResult;
      if (run.flowId !== action.id)
        throw new Error("El proveedor devolvió una ejecución inesperada.");
      const result = normalizeResult(
        flow,
        run,
        await normalizersForTenant(tenant),
      );
      if (crudRole === "list" && config.crud) {
        const raw =
          result.data && typeof result.data === "object"
            ? (result.data as { result?: unknown }).result
            : undefined;
        const rows = requestCrudRows(raw, config.crud);
        const responseKeys = new Set([
          config.crud.rowIdKey,
          ...Object.keys(object.config.fields).map(
            (field) => config.crud!.responseFields?.[field] ?? field,
          ),
        ]);
        result.data = rows.map((row) =>
          Object.fromEntries(
            Object.entries(row).filter(([key]) => responseKeys.has(key)),
          ),
        );
      }
      const configurationError = (run as RunResult & { error?: string }).error;
      if (
        typeof configurationError === "string" &&
        /^Completa las variables: [a-zA-Z0-9_., -]+$/.test(configurationError)
      ) {
        result.errors = [
          {
            code: "REQUEST_CONFIGURATION_MISSING",
            message: configurationError + ". Configúralas en Savia request.",
            field: null,
          },
        ];
      }
      await db
        .prepare(
          "UPDATE request_page_runs SET status='complete',result=?,updated_at=? WHERE id=? AND principal_id=?",
        )
        .bind(JSON.stringify(result), new Date().toISOString(), body.id, owner)
        .run();
    } catch {
      await db
        .prepare(
          "UPDATE request_page_runs SET status='failed',error=?,updated_at=? WHERE id=? AND principal_id=?",
        )
        .bind(
          "No se pudo completar la ejecución. Consulta el historial antes de reintentar: el proveedor podría haber recibido la solicitud.",
          new Date().toISOString(),
          body.id,
          owner,
        )
        .run();
    }
    const saved = await db
      .prepare("SELECT * FROM request_page_runs WHERE id=? AND principal_id=?")
      .bind(body.id, owner)
      .first<Row>();
    try {
      await dispatchRealtimeOutbox(db, realtime, {
        principalId: owner,
        topic: "request-pages",
        resourceId: body.id,
      });
    } catch (error) {
      console.error("REALTIME_OUTBOX_IMMEDIATE_DISPATCH_FAILED", error);
    }
    return c.json(publicRun(saved!), 200);
  });
}
