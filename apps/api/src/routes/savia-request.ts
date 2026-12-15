import { isLocalPublicOrigin } from "../public-forms/captcha";
import { streamingRequest } from "../lib/streaming-request";
import type { OpenAPIHono } from "@hono/zod-openapi";
import {
  actorFromContext,
  requirePlatformAdministrator,
} from "../auth/middleware";
import type { AppActor } from "../auth/types";
import { assertWorkspaceTenant } from "../auth/workspace-scope";

export type SaviaRequestService = {
  fetch(request: Request): Promise<Response> | Response;
};

const TENANT_PATTERN = /^tenant:[1-9][0-9]*$/;
const PROXY_PATH = "/v1/savia-request";
const EDITOR_ROLES = new Set([
  "agency_admin",
  "tenant_admin",
  "admin",
  "owner",
]);

function parseTenant(source: URL, localWorkspace: boolean): string {
  const tenant = source.searchParams.get("tenant")?.trim() ?? "";
  if (!tenant) return "";
  if (localWorkspace && tenant === "tenant:0") return tenant;
  if (
    !TENANT_PATTERN.test(tenant) ||
    !Number.isSafeInteger(Number(tenant.slice(7)))
  )
    throw Response.json(
      { error: { code: "INVALID_TENANT", message: "Tenant inválido." } },
      { status: 400 },
    );
  return tenant;
}

function tenantMatchesMembership(actor: AppActor, tenant: string): boolean {
  const numeric = Number(
    tenant.includes(":") ? tenant.split(":").pop() : tenant,
  );
  return actor.memberships.some(
    (membership) =>
      membership.isActive &&
      (membership.agencyId === numeric || membership.tenantId === numeric),
  );
}

function tenantCanEdit(actor: AppActor, tenant: string): boolean {
  if (actor.globalRoles.includes("platform_admin")) return true;
  const numeric = Number(
    tenant.includes(":") ? tenant.split(":").pop() : tenant,
  );
  return actor.memberships.some(
    (membership) =>
      membership.isActive &&
      (membership.agencyId === numeric || membership.tenantId === numeric) &&
      EDITOR_ROLES.has(membership.role),
  );
}

function isExecutionRequest(method: string, path: string): boolean {
  if (method === "GET") return true;
  if (
    method === "PUT" &&
    /^\/api\/workspace\/buttons(?:%3A|:)[a-zA-Z0-9._-]{1,180}$/i.test(path)
  )
    return true;
  return (
    method === "POST" &&
    (/^\/api\/connectors\/[a-z0-9-]+\/actions\/[a-z0-9-]+$/.test(path) ||
      /^\/api\/flows\/[^/]+\/runs$/.test(path) ||
      /^\/v1\/flows\/[^/]+\/runs$/.test(path))
  );
}

export function saviaRequestHeaders(
  actor: AppActor,
  tenant: string | undefined,
  startedAt: number,
): Headers {
  const headers = new Headers({
    "content-type": "application/json",
    "x-savia-actor": actor.principal.id,
  });
  if (tenant) {
    headers.set("x-savia-tenant", tenant);
    headers.set("x-savia-request-started-at", String(startedAt));
  }
  return headers;
}

export function connectorHeaders(
  actor: AppActor,
  tenant: string,
  startedAt: number,
) {
  const headers = saviaRequestHeaders(actor, tenant, startedAt);
  const roles = actor.memberships
    .filter(
      (m) => m.isActive && "tenant:" + (m.tenantId ?? m.agencyId) === tenant,
    )
    .map((m) => m.role)
    .filter((role) => /^[a-zA-Z0-9_.:-]{1,100}$/.test(role));
  headers.set("x-savia-connector-roles", JSON.stringify(roles));
  if (tenantCanEdit(actor, tenant)) headers.set("x-savia-connector-admin", "1");
  return headers;
}

export function registerSaviaRequestRoutes(
  app: OpenAPIHono,
  db: D1Database,
  service?: SaviaRequestService,
) {
  app.all(`${PROXY_PATH}/*`, async (c) => {
    const actor = actorFromContext(c);
    const source = new URL(c.req.url);
    const path = source.pathname.slice(PROXY_PATH.length);
    let tenant = "";
    try {
      const env = c.env as
        | { SAVIA_API_RESOURCE?: string; SAVIA_OAUTH_ISSUER?: string }
        | undefined;
      tenant = parseTenant(
        source,
        isLocalPublicOrigin(env?.SAVIA_API_RESOURCE) &&
          isLocalPublicOrigin(env?.SAVIA_OAUTH_ISSUER),
      );
    } catch (response) {
      return response as Response;
    }
    const maintenance = /^\/api\/admin(?:\/|$)/.test(
      c.req.path.slice(PROXY_PATH.length),
    );
    if (actor.workspaceTenantId !== undefined) {
      tenant ||= `tenant:${actor.workspaceTenantId}`;
      assertWorkspaceTenant(actor, maintenance ? undefined : tenant);
    }
    // Hono routes on the decoded path, including the worker's admin routes.
    if (!tenant || maintenance || tenant === "tenant:0") {
      requirePlatformAdministrator(actor);
    } else if (isExecutionRequest(c.req.method, path)) {
      if (
        !actor.globalRoles.includes("platform_admin") &&
        !tenantMatchesMembership(actor, tenant)
      ) {
        return c.json(
          {
            error: {
              code: "AUTHORIZATION_FORBIDDEN",
              message: "A platform administrator role is required",
            },
          },
          403,
        );
      }
    } else if (!tenantCanEdit(actor, tenant)) {
      return c.json(
        {
          error: {
            code: "AUTHORIZATION_FORBIDDEN",
            message: "A platform administrator role is required",
          },
        },
        403,
      );
    }
    if (!service)
      return c.json(
        {
          error: {
            code: "SAVIA_REQUEST_UNAVAILABLE",
            message: "Savia request no está disponible.",
          },
        },
        503,
      );
    if (!/^\/(api|v1)\//.test(path))
      return c.json(
        { error: { code: "NOT_FOUND", message: "Ruta no encontrada." } },
        404,
      );
    const method = c.req.method;
    if (
      !["GET", "HEAD"].includes(method) &&
      !c.req.header("content-type")?.startsWith("application/json")
    ) {
      return c.json(
        {
          error: {
            code: "UNSUPPORTED_MEDIA_TYPE",
            message: "Usa application/json.",
          },
        },
        415,
      );
    }
    // Forward only the request payload; auth cookies and OAuth tokens stay in Savia.
    // Tenant scope travels as an opaque header the private worker enforces.
    // The principal id travels along for audit attribution (not auth).
    const startedAt = Date.now();
    if (tenant) {
      // Start the clock before checking activity so a purge during the handoff
      // can be detected even if the private worker receives the request later.
      const active = await db
        .prepare(
          "SELECT id FROM tenants WHERE id=? AND kind=? AND is_active=1 AND purge_token IS NULL",
        )
        .bind(
          Number(tenant.slice(7)),
          tenant === "tenant:0" ? "platform" : "commercial",
        )
        .first();
      if (!active)
        return c.json(
          {
            error: {
              code: "TENANT_NOT_FOUND",
              message: "El tenant no existe o está inactivo.",
            },
          },
          404,
        );
    }
    if (path === "/api/connectors/access-options" && method === "GET") {
      if (!tenant || !tenantCanEdit(actor, tenant))
        return c.json(
          {
            error: {
              code: "AUTHORIZATION_FORBIDDEN",
              message: "Se requiere administración de la organización.",
            },
          },
          403,
        );
      const numeric = Number(tenant.slice(7));
      const [roles, employees] = await Promise.all([
        db
          .prepare(
            "SELECT DISTINCT role FROM identity_tenant_membership WHERE tenant_id=? AND is_active=1 ORDER BY role",
          )
          .bind(numeric)
          .all<{ role: string }>(),
        db
          .prepare(
            "SELECT id,name,handle FROM assistant_virtual_employees WHERE agency_id=? AND status='active' AND allowed_collections<>'[]' ORDER BY name",
          )
          .bind(numeric)
          .all<{ id: string; name: string; handle: string }>(),
      ]);
      c.header("Cache-Control", "no-store");
      return c.json({
        roles: roles.results
          .map((r) => r.role)
          .filter((role) => !EDITOR_ROLES.has(role)),
        employees: employees.results,
      });
    }
    const response = await service.fetch(
      streamingRequest(
        "https://savia-request.internal" + path + source.search,
        {
          method,
          headers:
            path.startsWith("/api/connectors") ||
            /^\/api\/connections(?:\/|$)/.test(path)
              ? connectorHeaders(actor, tenant, startedAt)
              : saviaRequestHeaders(actor, tenant, startedAt),
          signal:
            method === "POST" && isExecutionRequest(method, path)
              ? c.req.raw.signal
              : undefined,
          body: ["GET", "HEAD"].includes(method) ? undefined : c.req.raw.body,
          redirect: "manual",
        },
      ),
    );
    if (!response.ok) {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === "string")
        return new Response(
          JSON.stringify({
            error: { code: "SAVIA_REQUEST_ERROR", message: body.error },
          }),
          {
            status: response.status,
            headers: {
              "content-type": "application/json",
              "cache-control": "no-store",
            },
          },
        );
      return new Response(JSON.stringify(body), {
        status: response.status,
        headers: {
          "content-type": "application/json",
          "cache-control": "no-store",
        },
      });
    }
    const dependencies = /^\/api\/connectors\/dependencies\/([a-z0-9-]+)$/.exec(
      path,
    );
    if (
      dependencies &&
      method === "GET" &&
      tenant &&
      tenantCanEdit(actor, tenant)
    ) {
      const flowId = dependencies[1];
      const report = (await response.json()) as { connectors: unknown[] };
      const [flows, objects] = await Promise.all([
        db
          .prepare(
            `SELECT w.id,w.name,w.definition AS draft,v.definition AS published
        FROM workflows w LEFT JOIN workflow_versions v ON w.workspace_id=v.workspace_id AND w.id=v.workflow_id AND w.published_version=v.id
        WHERE w.workspace_id=? AND (w.definition LIKE ? OR v.definition LIKE ?) ORDER BY w.id LIMIT 201`,
          )
          .bind(tenant, "%" + flowId + "%", "%" + flowId + "%")
          .all<{
            id: string;
            name: string;
            draft: string;
            published: string | null;
          }>(),
        db
          .prepare(
            "SELECT name,config FROM studio_objects WHERE tenant_id=? AND config LIKE ? ORDER BY name LIMIT 201",
          )
          .bind(tenant, "%execute_" + flowId + "%")
          .all<{ name: string; config: string }>(),
      ]);
      const references = (definition: string | null) =>
        definition
          ? (JSON.parse(definition)?.nodes ?? []).some(
              (node: { type: string; flowId?: string }) =>
                (node.type === "savia_request" ||
                  node.type === "savia_request_sync") &&
                node.flowId === flowId,
            )
          : false;
      const workflows = flows.results.slice(0, 200).flatMap((row) => {
        const draft = references(row.draft),
          published = references(row.published);
        return draft || published
          ? [{ id: row.id, name: row.name, draft, published }]
          : [];
      });
      const forms = objects.results
        .slice(0, 200)
        .filter((o) =>
          JSON.parse(o.config)?.studio?.requestPage?.actions?.some(
            (a: { operationId: string }) =>
              a.operationId === "execute_" + flowId,
          ),
        )
        .map((o) => o.name);
      c.header("Cache-Control", "no-store");
      return c.json({
        ...report,
        workflows,
        forms,
        truncated: flows.results.length > 200 || objects.results.length > 200,
      });
    }
    const changes = /^\/api\/connectors\/([a-z0-9-]+)\/changes$/.exec(path);
    if (changes && method === "GET" && tenant && tenantCanEdit(actor, tenant)) {
      const report = (await response.json()) as {
        revision: string;
        actions: { flowId: string }[];
      };
      const ids = new Set(report.actions.map((a) => "execute_" + a.flowId));
      const [versions, objects] = await Promise.all([
        db
          .prepare(
            "SELECT w.name,v.definition FROM workflows w JOIN workflow_versions v ON w.workspace_id=v.workspace_id AND w.published_version=v.id AND w.id=v.workflow_id WHERE w.workspace_id=? AND v.definition LIKE '%liveConnector%' ORDER BY w.id LIMIT 201",
          )
          .bind(tenant)
          .all<{ name: string; definition: string }>(),
        db
          .prepare(
            "SELECT name,config FROM studio_objects WHERE tenant_id=? AND config LIKE '%requestPage%' ORDER BY name LIMIT 201",
          )
          .bind(tenant)
          .all<{ name: string; config: string }>(),
      ]);
      const workflows = versions.results
        .slice(0, 200)
        .filter((v) => {
          const nodes = JSON.parse(v.definition).nodes;
          return (
            Array.isArray(nodes) &&
            nodes.some(
              (n) =>
                (n?.type === "savia_request" ||
                  n?.type === "savia_request_sync") &&
                n.liveConnector?.id === changes[1] &&
                n.liveConnector.revision === report.revision,
            )
          );
        })
        .map((v) => v.name);
      const forms = objects.results
        .slice(0, 200)
        .filter((o) => {
          const actions = JSON.parse(o.config)?.studio?.requestPage?.actions;
          return (
            Array.isArray(actions) &&
            actions.some((a) => ids.has(a?.operationId))
          );
        })
        .map((o) => o.name);
      c.header("Cache-Control", "no-store");
      return c.json({
        ...report,
        workflows,
        forms,
        truncated:
          versions.results.length > 200 || objects.results.length > 200,
      });
    }
    const headersOut = new Headers({
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    return new Response(response.body, {
      status: response.status,
      headers: headersOut,
    });
  });
}
