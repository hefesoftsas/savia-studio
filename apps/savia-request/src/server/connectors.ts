import { dialectFor } from "@savia/db/dialect";
import { Hono } from "hono";
import type { Env } from "./env";
import type { Flow } from "./types";
import { tenantFromRequest } from "./tenant";
import { tenantPurgeKey } from "./request-cache";
import { listScopedFlows, getFlow, recordAudit, resolveVersion } from "./store";
import { execute } from "./runner";
import { readMonitoringSnapshot } from "./monitoring";

type Action = {
  flowId: string;
  versionId: string;
  name: string;
  inputs: string[];
};
type SharedButton = {
  name: string;
  collection: string;
  roles: string[];
  members: string[];
  apps: string[];
  connectorId: string;
  connectorRevision: string;
  actionId: string;
  actionVersionId: string;
  mode: "mock" | "live";
  inputMappings: { input: string; field: string }[];
  outputMappings: { path: string; field: string }[];
};
type Connector = {
  buttons?: SharedButton[];
  id: string;
  name: string;
  revision: string;
  actions: Action[];
  readRoles: string[];
  runRoles: string[];
  employees: string[];
  allowLive: boolean;
  allowAutomation?: boolean;
  retryPolicy?: "off" | "reads" | "idempotent";
};
type Identity = {
  tenant: string;
  actor: string;
  admin: boolean;
  roles: string[];
  employee?: string;
};
const identifier = /^[a-z0-9-]{1,80}$/;
function names(input: unknown): input is string[] {
  return (
    Array.isArray(input) &&
    input.length <= 100 &&
    input.every(
      (v) => typeof v === "string" && /^[a-zA-Z0-9_.:-]{1,100}$/.test(v),
    )
  );
}
function grant(item: Connector, user: Identity) {
  const allowed =
    user.admin || item.runRoles.some((role) => user.roles.includes(role));
  if (user.employee)
    return allowed && item.employees.includes(user.employee) ? "execute" : null;
  if (user.admin) return "manage";
  if (allowed) return "execute";
  return item.readRoles.some((role) => user.roles.includes(role))
    ? "read"
    : null;
}
async function load(env: Env, tenant: string, id: string) {
  const row = await env.DB.prepare(
    "SELECT definition FROM savia_request_connectors WHERE tenant_id=? AND id=?",
  )
    .bind(tenant, id)
    .first<{ definition: string }>();
  return row ? (JSON.parse(row.definition) as Connector) : null;
}
export const connectorRoutes = new Hono<{
  Bindings: Env;
  Variables: { requestStartedAt: number; identity: Identity };
}>();
connectorRoutes.use("*", async (c, next) => {
  const tenant = tenantFromRequest(c.req.raw),
    actor = c.req.header("x-savia-actor");
  const roles = JSON.parse(c.req.header("x-savia-connector-roles") ?? "null");
  if (!/^tenant:[1-9]\d*$/.test(tenant) || !actor || !names(roles))
    return c.json(
      { error: "Se requiere una organización y una sesión autorizada." },
      403,
    );
  c.set("identity", {
    tenant,
    actor,
    roles,
    admin: c.req.header("x-savia-connector-admin") === "1",
    employee: c.req.header("x-savia-employee"),
  });
  await next();
});
// The workflow designer only needs public input names and immutable identifiers.
connectorRoutes.get("/catalog", async (c) => {
  const user = c.get("identity");
  if (user.employee)
    return c.json({ error: "Se requiere una sesión de usuario." }, 403);
  const actions = new Map<
    string,
    Action & { live: { id: string; name: string; revision: string }[] }
  >();
  const visible = new Set(
    (await listScopedFlows(c.env, user.tenant)).map((f) => f.id),
  );
  const key = (a: Action) => a.flowId + ":" + a.versionId;
  if (user.admin) {
    const published = await c.env.DB.prepare(
      `SELECT id,flow_id,definition FROM (
 SELECT versions.*,ROW_NUMBER() OVER(PARTITION BY flow_id ORDER BY priority DESC,created_at DESC,id DESC) AS position_in_flow FROM (
 SELECT id,flow_id,definition,created_at,1 AS priority FROM tenant_flow_versions WHERE tenant_id=?
 UNION ALL SELECT id,flow_id,definition,created_at,0 AS priority FROM flow_versions
 ) versions) ranked WHERE position_in_flow=1 ORDER BY flow_id`,
    )
      .bind(user.tenant)
      .all<{ id: string; flow_id: string; definition: string }>();
    for (const row of published.results) {
      if (!visible.has(row.flow_id)) continue;
      const flow = JSON.parse(row.definition) as Flow;
      if (flow.kind === "auth") continue;
      const action = {
        flowId: row.flow_id,
        versionId: row.id,
        name: flow.name,
        inputs: Object.keys(flow.input),
        live: [],
      };
      actions.set(key(action), action);
    }
  }
  const rows = await c.env.DB.prepare(
    "SELECT definition FROM savia_request_connectors WHERE tenant_id=? ORDER BY id",
  )
    .bind(user.tenant)
    .all<{ definition: string }>();
  for (const row of rows.results) {
    const item = JSON.parse(row.definition) as Connector;
    if (!["manage", "execute"].includes(grant(item, user) ?? "")) continue;
    for (const action of item.actions) {
      if (!visible.has(action.flowId)) continue;
      const entry = actions.get(key(action)) ?? {
        ...action,
        live: [] as { id: string; name: string; revision: string }[],
      };
      if (item.allowLive && item.allowAutomation)
        entry.live.push({
          id: item.id,
          name: item.name,
          revision: item.revision,
        });
      actions.set(key(action), entry);
    }
  }
  return c.json({ actions: [...actions.values()] });
});
connectorRoutes.get("/dependencies/:flow", async (c) => {
  const { admin, employee, tenant } = c.get("identity"),
    flow = c.req.param("flow");
  if (!admin || employee)
    return c.json({ error: "Solo administradores." }, 403);
  if (!identifier.test(flow)) return c.json({ error: "Flujo inválido." }, 400);
  const rows = await c.env.DB.prepare(
    "SELECT definition FROM savia_request_connectors WHERE tenant_id=? ORDER BY id",
  )
    .bind(tenant)
    .all<{ definition: string }>();
  const connectors = rows.results.flatMap((row) => {
    const item = JSON.parse(row.definition) as Connector;
    const action = item.actions.find((a) => a.flowId === flow);
    return action
      ? [
          {
            id: item.id,
            name: item.name,
            versionId: action.versionId,
            employees: item.employees,
            buttons: (item.buttons ?? [])
              .filter((b) => b.actionId === flow)
              .map((b) => ({
                name: b.name,
                collection: b.collection,
                apps: b.apps,
              })),
          },
        ]
      : [];
  });
  return c.json({ connectors });
});
connectorRoutes.get("/", async (c) => {
  const user = c.get("identity");
  const rows = await c.env.DB.prepare(
    "SELECT definition FROM savia_request_connectors WHERE tenant_id=? ORDER BY id",
  )
    .bind(user.tenant)
    .all<{ definition: string }>();
  return c.json(
    rows.results.flatMap((row) => {
      const item = JSON.parse(row.definition) as Connector;
      const permission = grant(item, user);
      if (!permission) return [];
      const { readRoles, runRoles, employees, buttons, ...visible } = item;
      const sharedButtons =
        user.employee || permission === "read"
          ? []
          : (buttons ?? [])
              .filter(
                (b) =>
                  b.collection === c.req.query("collection") &&
                  (permission === "manage" ||
                    (b.apps.includes(c.req.query("app") ?? "") &&
                      (b.members.includes(user.actor) ||
                        b.roles.some((role) => user.roles.includes(role))))),
              )
              .map(({ apps, roles, members, collection, ...preset }) => preset);
      return [
        {
          ...visible,
          ...(sharedButtons.length ? { sharedButtons } : {}),
          permission,
          ...(permission === "manage"
            ? { readRoles, runRoles, employees }
            : {}),
        },
      ];
    }),
  );
});
connectorRoutes.put("/:id/buttons", async (c) => {
  const { tenant, admin, actor, employee } = c.get("identity");
  if (!admin || employee)
    return c.json({ error: "Solo administradores." }, 403);
  const id = c.req.param("id"),
    item = await load(c.env, tenant, id);
  const body = await c.req
    .json<Partial<SharedButton> & { remove?: boolean }>()
    .catch(() => null);
  if (
    !item ||
    !body ||
    body.connectorId !== id ||
    item.revision !== body.connectorRevision
  )
    return c.json({ error: "Actualiza la publicación." }, 409);
  const {
    name,
    collection,
    roles,
    members,
    apps,
    inputMappings,
    outputMappings,
    mode,
  } = body;
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 80 ||
    typeof collection !== "string" ||
    !names([collection])
  )
    return c.json({ error: "Nombre o colección inválida." }, 400);
  const buttons = (item.buttons ?? []).filter(
    (b) => b.collection !== collection || b.name !== name,
  );
  if (body.remove !== true) {
    const action = item.actions.find(
      (a) => a.flowId === body.actionId && a.versionId === body.actionVersionId,
    );
    const field = (s: string) =>
      names([s]) &&
      !/^(id|_version)$|password|token|secret|api.?key|credential|authorization/i.test(
        s,
      );
    if (
      !action ||
      !names(roles) ||
      !names(members) ||
      !names(apps) ||
      !apps.length ||
      !(roles.length || members.length) ||
      roles.some((role) => !item.runRoles.includes(role)) ||
      !(mode === "mock" || (mode === "live" && item.allowLive)) ||
      !Array.isArray(inputMappings) ||
      inputMappings.length > 100 ||
      !inputMappings.every(
        (m) => m && action.inputs.includes(m.input) && field(m.field),
      ) ||
      !Array.isArray(outputMappings) ||
      outputMappings.length > 100 ||
      !outputMappings.every((m) => m && names([m.path]) && field(m.field)) ||
      buttons.length >= 50
    )
      return c.json(
        {
          error:
            "Revisa los permisos, aplicaciones, versión y campos del botón.",
        },
        400,
      );
    buttons.push({
      name,
      collection,
      roles,
      members,
      apps,
      connectorId: id,
      connectorRevision: item.revision,
      actionId: action.flowId,
      actionVersionId: action.versionId,
      mode,
      inputMappings: inputMappings.map(({ input, field }) => ({
        input,
        field,
      })),
      outputMappings: outputMappings.map(({ path, field }) => ({
        path,
        field,
      })),
    });
  }
  const next = JSON.stringify({ ...item, buttons });
  if (new TextEncoder().encode(next).length > 256000)
    return c.json({ error: "Demasiados botones." }, 400);
  const changed = await c.env.DB.prepare(
    "UPDATE savia_request_connectors SET definition=? WHERE tenant_id=? AND id=? AND revision=? AND definition=?",
  )
    .bind(next, tenant, id, item.revision, JSON.stringify(item))
    .run();
  if (!changed.meta.changes)
    return c.json(
      { error: "La configuración cambió. Actualiza la lista." },
      409,
    );
  await recordAudit(c.env, {
    tenant,
    actor,
    action: "connector.button",
    detail: { id, collection, removed: body.remove === true },
  });
  return c.json({ ok: true });
});
connectorRoutes.get("/history", async (c) => {
  const { tenant, admin, employee } = c.get("identity");
  if (!admin || employee)
    return c.json({ error: "Solo administradores." }, 403);
  const mode = c.req.query("mode") ?? "",
    cursor = c.req.query("cursor"),
    hours = Number(c.req.query("hours") ?? 0);
  if (
    !["", "live", "mock"].includes(mode) ||
    ![0, 24, 168, 720].includes(hours)
  )
    return c.json({ error: "Filtro inválido." }, 400);
  let time = "",
    key = "";
  if (cursor) {
    try {
      const pair = JSON.parse(decodeURIComponent(atob(cursor)));
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !pair.every((p) => typeof p === "string" && p.length && p.length <= 180)
      )
        throw new Error();
      [time, key] = pair;
    } catch {
      return c.json({ error: "Página inválida." }, 400);
    }
  }
  const since = hours
    ? new Date(Date.now() - hours * 3600000).toISOString()
    : "";
  const rows = await c.env.DB.prepare(
    `SELECT id,created_at,flow_id,mode,status,summary FROM tenant_flow_runs WHERE tenant_id=? AND created_at>=? AND (?='' OR mode=?) AND (?='' OR created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT 21`,
  )
    .bind(tenant, since, mode, mode, time, time, time, key)
    .all<{
      id: string;
      created_at: string;
      flow_id: string;
      mode: string;
      status: string;
      summary: string;
    }>();
  const items = rows.results.slice(0, 20).map(({ summary, ...row }) => {
    const run = JSON.parse(summary);
    return {
      ...row,
      duration:
        run.durationMs ??
        run.steps?.reduce(
          (sum: number, step: { durationMs?: number }) =>
            sum + (step.durationMs ?? 0),
          0,
        ) ??
        null,
      retries: run.retries ?? 0,
    };
  });
  const last = items.at(-1);
  return c.json({
    items,
    nextCursor:
      rows.results.length > 20 && last
        ? btoa(encodeURIComponent(JSON.stringify([last.created_at, last.id])))
        : null,
  });
});
connectorRoutes.get("/metrics", async (c) => {
  const { admin, employee, tenant } = c.get("identity");
  if (!admin || employee)
    return c.json({ error: "Solo administradores." }, 403);
  const hours = Number(c.req.query("hours") ?? 24);
  if (![0, 24, 168, 720].includes(hours))
    return c.json({ error: "Periodo inválido." }, 400);
  const since = hours
    ? new Date(Date.now() - hours * 3600000).toISOString()
    : "";
  const duration =
    dialectFor(c.env.DB).name === "postgres"
      ? `COALESCE((summary::jsonb->>'durationMs')::numeric,
        (SELECT SUM((entry->>'durationMs')::numeric) FROM jsonb_array_elements(summary::jsonb->'steps') AS entry))`
      : `CASE WHEN json_valid(summary) THEN COALESCE(json_extract(summary,'$.durationMs'),
          (SELECT SUM(json_extract(value,'$.durationMs')) FROM json_each(summary,'$.steps'))) END`;
  const groups = await c.env.DB.prepare(
    `WITH runs AS (
      SELECT id, flow_id, mode, status, created_at,
        CASE WHEN status IN ('success','failed') THEN ${duration} END AS duration
      FROM tenant_flow_runs WHERE tenant_id=? AND created_at>=?
    ), ranked AS (
      SELECT *,ROW_NUMBER() OVER(PARTITION BY flow_id,mode,status ORDER BY created_at DESC,id DESC) AS pos FROM runs
    )
    SELECT flow_id AS flow, mode, status, COUNT(*) AS total, MAX(created_at) AS latest,
      AVG(CASE WHEN pos <= 5 THEN duration END) AS recent,
      AVG(CASE WHEN pos BETWEEN 6 AND 10 THEN duration END) AS baseline,
      COUNT(CASE WHEN pos <= 10 THEN duration END) AS samples,
      ROUND(AVG(duration)) AS "averageMs", MAX(duration) AS "peakMs", COUNT(duration) AS timed
    FROM ranked GROUP BY flow_id, mode, status ORDER BY latest DESC`,
  )
    .bind(tenant, since)
    .all();
  const expiring = await c.env.DB.prepare(
    "SELECT id,name,expires_at FROM savia_request_connections WHERE tenant_id=? AND expires_at IS NOT NULL AND expires_at<=? ORDER BY expires_at,id LIMIT 51",
  )
    .bind(tenant, new Date(Date.now() + 7 * 86400000).toISOString())
    .all<{ id: string; name: string; expires_at: string }>();
  return c.json({
    since,
    expiring: expiring.results.slice(0, 50).map((row) => ({
      name: row.name,
      environment: row.id.includes("::") ? row.id.split("::")[0] : "base",
      expiresAt: row.expires_at,
    })),
    moreExpiring: expiring.results.length > 50,
    groups: groups.results.map(({ recent, baseline, samples, ...row }) => ({
      ...row,
      averageMs: row.averageMs == null ? null : Number(row.averageMs),
      peakMs: row.peakMs == null ? null : Number(row.peakMs),
      degraded:
        Number(samples) === 10 &&
        Number(recent) >= Math.max(500, Number(baseline) * 2),
    })),
  });
});
connectorRoutes.get("/monitoring", async (c) => {
  const { admin, employee, tenant } = c.get("identity");
  if (!admin || employee)
    return c.json({ error: "Solo administradores." }, 403);
  return c.json({ snapshot: await readMonitoringSnapshot(c.env, tenant) });
});
connectorRoutes.post("/monitoring/contracts/:flow/review", async (c) => {
  const { admin, employee, tenant } = c.get("identity");
  if (!admin || employee)
    return c.json({ error: "Solo administradores." }, 403);
  const flow = c.req.param("flow");
  if (!identifier.test(flow)) return c.json({ error: "Flujo inválido." }, 400);
  await c.env.DB.prepare(
    "UPDATE savia_request_contract_events SET acknowledged_at=? WHERE tenant_id=? AND flow_id=? AND acknowledged_at IS NULL",
  )
    .bind(new Date().toISOString(), tenant, flow)
    .run();
  return c.json({ ok: true });
});
connectorRoutes.post("/monitoring/providers/:provider/review", async (c) => {
  const { admin, employee, tenant } = c.get("identity");
  if (!admin || employee)
    return c.json({ error: "Solo administradores." }, 403);
  const provider = c.req.param("provider");
  if (!identifier.test(provider))
    return c.json({ error: "Proveedor inválido." }, 400);
  await c.env.DB.prepare(
    "UPDATE savia_request_provider_contract_events SET acknowledged_at=? WHERE tenant_id=? AND provider_id=? AND acknowledged_at IS NULL",
  )
    .bind(new Date().toISOString(), tenant, provider)
    .run();
  return c.json({ ok: true });
});
connectorRoutes.put("/:id", async (c) => {
  const { tenant, actor, admin, employee } = c.get("identity"),
    id = c.req.param("id");
  if (!admin || employee)
    return c.json({ error: "Solo administradores." }, 403);
  const body = await c.req.json().catch(() => null);
  if (
    !identifier.test(id) ||
    (body?.revision !== undefined && typeof body.revision !== "string") ||
    typeof body?.name !== "string" ||
    !body.name.trim() ||
    body.name.length > 120 ||
    !names(body.readRoles) ||
    !names(body.runRoles) ||
    !names(body.employees) ||
    typeof body.allowLive !== "boolean" ||
    (body.allowAutomation !== undefined &&
      typeof body.allowAutomation !== "boolean") ||
    (body.allowAutomation && !body.allowLive) ||
    (body.retryPolicy !== undefined &&
      (!body.allowLive ||
        !["off", "reads", "idempotent"].includes(body.retryPolicy))) ||
    !Array.isArray(body.flowIds) ||
    !body.flowIds.length ||
    body.flowIds.length > 30 ||
    new Set(body.flowIds).size !== body.flowIds.length
  )
    return c.json(
      { error: "Revisa el nombre, los permisos y las acciones (1 a 30)." },
      400,
    );
  const actions: Action[] = [];
  for (const flowId of body.flowIds) {
    if (typeof flowId !== "string" || !identifier.test(flowId))
      return c.json({ error: "Identificador de flow inválido." }, 400);
    const version = await resolveVersion(c.env, flowId, undefined, tenant);
    if (!version?.id || !(await getFlow(c.env, flowId, tenant)))
      return c.json(
        {
          error:
            "Publica una versión disponible de " +
            flowId +
            " antes de continuar.",
        },
        409,
      );
    const flow = JSON.parse(version.definition) as Flow;
    if (flow.kind === "auth")
      return c.json(
        { error: "Los flows de autenticación no se pueden compartir." },
        400,
      );
    if (
      body.allowLive &&
      flow.steps.some((step) => {
        const origin = step.url.match(/^https:\/\/([^/?#]+)/i)?.[1];
        return (
          !origin ||
          origin.includes("{{") ||
          origin.includes("@") ||
          !URL.parse(step.url)
        );
      })
    )
      return c.json(
        {
          error:
            "Las acciones reales requieren un origen HTTPS fijo sin credenciales.",
        },
        400,
      );
    actions.push({
      flowId,
      versionId: version.id,
      name: flow.name,
      inputs: Object.keys(flow.input),
    });
  }
  const item: Connector = {
    id,
    name: body.name.trim(),
    revision: crypto.randomUUID(),
    readRoles: body.readRoles,
    runRoles: body.runRoles,
    employees: body.employees,
    allowLive: body.allowLive,
    allowAutomation: body.allowAutomation === true,
    retryPolicy: body.retryPolicy ?? "off",
    actions,
  };
  const changed = await c.env.DB.prepare(
    `INSERT INTO savia_request_connectors(tenant_id,id,revision,definition)
SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM savia_request_cache WHERE cache_key=? AND created_at>=?)
AND (?='' OR EXISTS(SELECT 1 FROM savia_request_connectors WHERE tenant_id=? AND id=? AND revision=?))
ON CONFLICT(tenant_id,id) DO UPDATE SET revision=excluded.revision,definition=excluded.definition WHERE savia_request_connectors.revision=?`,
  )
    .bind(
      tenant,
      id,
      item.revision,
      JSON.stringify(item),
      tenantPurgeKey(tenant),
      new Date(c.get("requestStartedAt")).toISOString(),
      body.revision ?? "",
      tenant,
      id,
      body.revision ?? "",
      body.revision ?? "",
    )
    .run();
  if (!changed.meta.changes)
    return c.json({ error: "La publicación cambió. Actualiza la lista." }, 409);
  await recordAudit(c.env, {
    tenant,
    actor,
    action: "connector.publish",
    detail: {
      id,
      revision: item.revision,
      flowIds: body.flowIds,
      allowLive: item.allowLive,
      allowAutomation: item.allowAutomation,
    },
  });
  return c.json({ ...item, permission: "manage" });
});
connectorRoutes.delete("/:id", async (c) => {
  const { tenant, actor, admin, employee } = c.get("identity");
  if (!admin || employee)
    return c.json({ error: "Solo administradores." }, 403);
  const id = c.req.param("id"),
    revision = c.req.query("revision") ?? "";
  const result = await c.env.DB.prepare(
    "DELETE FROM savia_request_connectors WHERE tenant_id=? AND id=? AND revision=?",
  )
    .bind(tenant, id, revision)
    .run();
  if (!result.meta.changes)
    return c.json({ error: "Publicación no disponible o modificada." }, 409);
  await recordAudit(c.env, {
    tenant,
    actor,
    action: "connector.remove",
    detail: { id, revision },
  });
  return c.json({ ok: true });
});
connectorRoutes.get("/:id/changes", async (c) => {
  const { tenant, admin, employee } = c.get("identity");
  if (!admin || employee)
    return c.json({ error: "Solo administradores." }, 403);
  const item = await load(c.env, tenant, c.req.param("id"));
  if (!item) return c.json({ error: "Conector no disponible." }, 404);
  const actions = await Promise.all(
    item.actions.map(async (action) => {
      const version = await resolveVersion(
        c.env,
        action.flowId,
        undefined,
        tenant,
      );
      const flow: Flow | null = version ? JSON.parse(version.definition) : null;
      const keys = Object.keys(flow?.input ?? {});
      return {
        flowId: action.flowId,
        versionId: action.versionId,
        latest: version?.id ?? null,
        added: keys.filter((key) => !action.inputs.includes(key)),
        removed: action.inputs.filter((key) => !keys.includes(key)),
      };
    }),
  );
  return c.json({ revision: item.revision, actions });
});
connectorRoutes.get("/:id/openapi.json", async (c) => {
  const user = c.get("identity"),
    item = await load(c.env, user.tenant, c.req.param("id"));
  if (!item || !grant(item, user))
    return c.json({ error: "Conector no disponible." }, 404);
  return c.json({
    openapi: "3.1.0",
    info: { title: item.name, version: item.revision },
    paths: Object.fromEntries(
      item.actions.map((action) => [
        "/v1/savia-request/api/connectors/" +
          item.id +
          "/actions/" +
          action.flowId,
        {
          post: {
            summary: action.name,
            operationId: "run_" + action.flowId,
            parameters: [
              {
                name: "tenant",
                in: "query",
                required: true,
                schema: { type: "string", const: user.tenant },
              },
            ],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["revision", "mode", "input"],
                    properties: {
                      revision: { type: "string", const: item.revision },
                      mode: {
                        type: "string",
                        enum: item.allowLive ? ["mock", "live"] : ["mock"],
                      },
                      input: {
                        type: "object",
                        additionalProperties: false,
                        properties: Object.fromEntries(
                          action.inputs.map((key) => [key, { type: "string" }]),
                        ),
                      },
                    },
                  },
                },
              },
            },
            responses: {
              "200": { description: "Estado y resultado de la ejecución" },
              "403": { description: "Sin permiso de ejecución" },
              "409": { description: "Versión modificada" },
            },
          },
        },
      ]),
    ),
  });
});
connectorRoutes.post("/:id/actions/:flowId", async (c) => {
  const user = c.get("identity"),
    { tenant, actor, employee } = user;
  const item = await load(c.env, tenant, c.req.param("id"));
  if (!item || !["manage", "execute"].includes(grant(item, user) ?? ""))
    return c.json({ error: "Sin permiso de ejecución." }, 403);
  const action = item.actions.find((a) => a.flowId === c.req.param("flowId"));
  const body = await c.req.json().catch(() => null);
  if (!action || body?.revision !== item.revision)
    return c.json({ error: "Actualiza la versión del conector." }, 409);
  const workflowExecution = c.req.header("x-savia-workflow-execution");
  if (
    workflowExecution &&
    (!item.allowAutomation ||
      employee ||
      body.mode !== "live" ||
      body.versionId !== action.versionId)
  )
    return c.json(
      { error: "La automatización no está autorizada para esta versión." },
      403,
    );
  if (body.mode === "live" && !item.allowLive)
    return c.json({ error: "El conector solo admite simulación." }, 403);
  if (
    !["mock", "live"].includes(body.mode) ||
    !body.input ||
    Array.isArray(body.input) ||
    typeof body.input !== "object" ||
    Object.entries(body.input).some(
      ([key, value]) =>
        !action.inputs.includes(key) ||
        typeof value !== "string" ||
        value.length > 100000,
    )
  )
    return c.json({ error: "Revisa el modo y los campos de entrada." }, 400);
  const version = await resolveVersion(
    c.env,
    action.flowId,
    action.versionId,
    tenant,
  );
  if (!version || !(await getFlow(c.env, action.flowId, tenant)))
    return c.json({ error: "La versión ya no está disponible." }, 409);
  const run = await execute(
    c.env,
    JSON.parse(version.definition),
    body.input,
    body.mode,
    action.versionId,
    tenant,
    c.get("requestStartedAt"),
    {
      actor,
      signal: c.req.raw.signal,
      retryPolicy: body.mode === "live" ? item.retryPolicy : "off",
    },
  );
  await recordAudit(c.env, {
    tenant,
    actor,
    action: "connector.execute",
    flowId: action.flowId,
    detail: {
      id: item.id,
      revision: item.revision,
      employee,
      workflowExecution,
      retries: run.retries ?? 0,
      mode: run.mode,
      runId: run.id,
      status: run.status,
    },
  });
  return c.json({
    id: run.id,
    flowId: run.flowId,
    versionId: run.versionId,
    mode: run.mode,
    status: run.status,
    result: run.result,
  });
});
