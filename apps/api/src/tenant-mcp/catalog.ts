import { sanitizeAssistantCopy } from "@savia/studio-shared/plugin-store";
import { catalogSources } from "./selection";
import {
  canDiscoverOperation,
  executeSolutionOperation,
  solutionMcp,
} from "./solutions";
import { readAvailability } from "../routes/workspace-options";
import { toolName } from "./tool-name";
import { publicCatalog } from "./public";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppActor } from "../auth/types";
import { loadAccessPolicy } from "../auth/access-repository";
import { dynamicOpenApi } from "../studio/dynamic-openapi";
import { loadPluginMcpCatalog } from "../studio/plugin-mcp-catalog";
import { requiredOAuthScope, SAVIA_WRITE_SCOPE } from "../auth/oauth-resource";

type Json = Record<string, unknown>;
type Schema = {
  type: "object";
  properties: Json;
  required?: string[];
  additionalProperties: boolean;
};
type Operation = {
  summary?: string;
  tags?: string[];
  operationId?: string;
  parameters?: {
    name: string;
    in: string;
    required?: boolean;
    schema?: Json;
  }[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: Json }>;
  };
  responses?: Record<string, { content?: Record<string, unknown> }>;
};
export type Tool = {
  id: string;
  name: string;
  description: string;
  group: string;
  plugin?: string;
  write: boolean;
  inputSchema: Schema;
  method: string;
  path: string;
  wrap?: "plugin" | "employee";
  clientDraft?: boolean;
  maxStringLength?: number;
  public?: true;
  execute?: (input: Json) => Promise<unknown>;
  fixedQuery?: Json;
  fixedBody?: Json;
};
const object = (properties: Json = {}, required: string[] = []): Schema => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
// OpenAPI references are local to the generated document. MCP clients receive
// a self-contained schema, with recursive edges delegated to API validation.
function expand(value: unknown, schemas: Json, seen: string[] = []): unknown {
  if (Array.isArray(value)) return value.map((v) => expand(v, schemas, seen));
  if (!value || typeof value !== "object") return value;
  const node = value as Json;
  if (typeof node.$ref === "string") {
    const key = node.$ref.replace(/^#\/components\/schemas\//, "");
    return seen.includes(key) || !Object.hasOwn(schemas, key)
      ? {}
      : expand(schemas[key], schemas, [...seen, key]);
  }
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key]) => key !== "$schema" && !key.startsWith("x-"))
      .map(([key, v]) => [key, expand(v, schemas, seen)]),
  );
}

function apiTool(
  path: string,
  method: string,
  op: Operation,
  schemas: Json,
  fixedQuery: Json = {},
  fixedBody: Json = {},
): Tool | undefined {
  const media = op.requestBody?.content?.["application/json"];
  if (op.requestBody && !media) return;
  const success = Object.entries(op.responses ?? {}).filter(([status]) =>
    status.startsWith("2"),
  );
  if (
    success.length &&
    success.every(([, v]) => v.content && !v.content["application/json"])
  )
    return;
  const properties: Json = {},
    required: string[] = [];
  const params = op.parameters ?? [];
  const idempotency = params.find(
    (p) => p.in === "header" && p.name.toLowerCase() === "idempotency-key",
  );
  if (idempotency) {
    properties.idempotencyKey = {
      type: "string",
      minLength: 1,
      maxLength: 200,
      pattern: "^[A-Za-z0-9_.:-]+$",
      description: "Use the same key only when retrying the same operation.",
    };
    if (idempotency.required) required.push("idempotencyKey");
  }
  const names = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  if (names.length) {
    properties.path = object(
      Object.fromEntries(
        names.map((name) => [
          name,
          {
            type: "string",
            minLength: 1,
            maxLength: 200,
            pattern: "^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$",
          },
        ]),
      ),
      names,
    );
    required.push("path");
  }
  const query = params.filter(
    (p) => p.in === "query" && !Object.hasOwn(fixedQuery, p.name),
  );
  if (query.length) {
    const needed = query.filter((p) => p.required).map((p) => p.name);
    properties.query = object(
      Object.fromEntries(
        query.map((p) => [
          p.name,
          expand(p.schema ?? { type: "string" }, schemas),
        ]),
      ),
      needed,
    );
    if (needed.length) required.push("query");
  }
  if (media) {
    const body = expand(media.schema ?? { type: "object" }, schemas) as Json;
    for (const key of Object.keys(fixedBody)) {
      if (body.properties) delete (body.properties as Json)[key];
      if (Array.isArray(body.required))
        body.required = body.required.filter((v) => v !== key);
    }
    properties.body = body;
    if (op.requestBody?.required) required.push("body");
  }
  const id = method + " " + path;
  const label =
    op.operationId ??
    method +
      "_" +
      path.replace(/^\/v1\/(studio\/\d+\/api\/|tenants\/\d+\/)?/, "");
  return {
    id,
    name: toolName(label, id),
    description: (op.summary ?? label) + " (" + id + ")",
    group: op.tags?.[0] ?? "Savia API",
    write: method !== "GET",
    method,
    path,
    inputSchema: object(properties, required),
    fixedQuery,
    fixedBody,
  };
}

async function aiChannelEnabled(
  db: D1Database,
  tenant: string,
  plugin: string,
) {
  const settings = await db
    .prepare(
      "SELECT value FROM extension_settings WHERE tenant_id=? AND extension_id=?",
    )
    .bind(tenant, plugin)
    .first<{ value: string }>();
  const flag = settings
    ? JSON.parse(settings.value).aiChannelEnabled
    : undefined;
  return flag === undefined || flag === true;
}

export async function operationCatalog(
  app: OpenAPIHono,
  db: D1Database,
  tenantId: number,
  actor: AppActor,
  manager: boolean,
  origin: string,
  allowed?: ReadonlySet<string>,
) {
  const sources = catalogSources(allowed);
  const scope = `tenant:${tenantId}` as const;
  const policy = manager ? undefined : await loadAccessPolicy(db, actor, scope);
  const [
    studio,
    { servers: plugins, installed },
    employees,
    availability,
    office,
  ] = await Promise.all([
    sources.studio ? dynamicOpenApi(db, tenantId) : undefined,
    loadPluginMcpCatalog(db, scope, policy, sources.plugins),
    sources.employees
      ? db
          .prepare(
            "SELECT id,name,handle FROM assistant_virtual_employees WHERE agency_id=? AND status='active' ORDER BY id",
          )
          .bind(tenantId)
          .all<{ id: string; name: string; handle: string }>()
      : { results: [] },
    sources.core ? readAvailability(db, actor, tenantId, true) : undefined,
    sources.core
      ? db
          .prepare(
            "SELECT 1 FROM studio_extension_installations i WHERE tenant_id=? AND id='custom.personal-office-suite' AND enabled=1 AND NOT EXISTS (SELECT 1 FROM office_settings WHERE tenant_id=? AND (platform_allowed=0 OR tenant_enabled=0))",
          )
          .bind(scope, tenantId)
          .first()
      : null,
  ]);
  const tools: Tool[] = [];
  const presets: { name: string; plugin: string; operations: string[] }[] = [];
  const prefix = `/v1/studio/${tenantId}/api`;
  if (studio)
    for (const [route, verbs] of Object.entries(studio.paths)) {
      // No generic action dispatcher, credentials, plugin development or secret material.
      if (
        !/^\/(published|record-bundles|objects|collection-relations|record-links|collection-catalog|collection-bindings|workflow-bundles|workflows|workflow-executions|workflow-receipts|workflow-inbox|notifications|crm-workspace|file)(\/|$)/.test(
          route,
        ) ||
        /\/(webhook|secret|install|office|download)(\/|$)/.test(route)
      )
        continue;
      const collection = /^\/published\/([a-z][a-z0-9_]*)/.exec(route)?.[1];
      for (const [verb, op] of Object.entries(verbs)) {
        const action = (
          {
            get: "read",
            post: "create",
            patch: "update",
            delete: "delete",
            put: "update",
          } as Record<string, string>
        )[verb];
        if (!action) continue;
        if (
          policy &&
          (!collection ||
            !policy.grants.some(
              (g) =>
                g.resource === "collection:" + collection &&
                g.action === action,
            ))
        )
          continue;
        const tool = apiTool(
          prefix + route.replace(/^\/published\//, "/records/"),
          verb.toUpperCase(),
          op as Operation,
          studio.components.schemas,
        );
        if (!tool) continue;
        if (policy && collection) {
          // Do not advertise field names that have no matching grant.
          const grants = policy.grants.filter(
            (g) =>
              g.resource === "collection:" + collection && g.action === action,
          );
          const fields = new Set(grants.flatMap((g) => g.fields));
          const body = tool.inputSchema.properties.body as Schema | undefined;
          if (body?.properties) {
            if (body.required?.some((k) => k !== "_version" && !fields.has(k)))
              continue;
            for (const key of Object.keys(body.properties))
              if (key !== "_version" && !fields.has(key))
                delete body.properties[key];
          }
          const query = tool.inputSchema.properties.query as Schema | undefined;
          const sort = query?.properties.sort as
            { enum?: string[] } | undefined;
          if (sort?.enum)
            sort.enum = sort.enum.filter(
              (key) =>
                ["id", "created_at", "updated_at"].includes(key) ||
                grants.every((g) => g.fields.includes(key)),
            );
        }
        tools.push(tool);
      }
    }
  if (availability) {
    const core = app.getOpenAPI31Document({
      openapi: "3.1.0",
      info: { title: "Savia", version: "1" },
    });
    for (const [route, verbs] of Object.entries(core.paths ?? {})) {
      const tenantPath =
        /^\/v1\/(tenants|tenant-workspaces)\/\{tenantId\}(?:\/(?:workspace-options|user-preferences|pages-search-settings|office-settings|branding|user-capacity|my-day-widget-capabilities)(?:\/|$)|$)/.test(
          route,
        );
      const forms = route === "/v1/public-forms";
      const crm =
        tenantId > 0 &&
        /^\/v1\/crm\/(contacts(?:\/\{contactId\})?|companies|deals|providers)$/.test(
          route,
        );
      const booking =
        availability.bookingTenantIds.includes(tenantId) &&
        route.startsWith("/v1/tenants/{tenantId}/booking");
      const quotes =
        manager &&
        tenantId > 0 &&
        route.startsWith("/api/tenants/{tenantId}/quote-links");
      const pages =
        availability.pages &&
        /^\/v1\/pages(?:$|\/(members|\{id\})(?:$|\/))/.test(route);
      const documents =
        office &&
        /^\/v1\/office-documents(?:$|\/(members|\{id\})(?:$|\/))/.test(route);
      if (
        !booking &&
        !quotes &&
        !pages &&
        !documents &&
        !crm &&
        !(manager && (tenantPath || forms))
      )
        continue;
      for (const [verb, definition] of Object.entries(verbs ?? {})) {
        if (
          !["get", "post", "patch", "put", "delete"].includes(verb) ||
          (route === "/v1/tenants/{tenantId}" && verb !== "get")
        )
          continue;
        const op = definition as Operation;
        if (
          crm &&
          verb === "get" &&
          !op.parameters?.some((p) => p.name === "agencyId")
        )
          continue;
        if (crm && verb !== "get" && !op.requestBody) continue;
        const binding = forms
          ? { tenantId }
          : crm
            ? { agencyId: tenantId }
            : {};
        const tool = apiTool(
          route.replace("{tenantId}", String(tenantId)),
          verb.toUpperCase(),
          op,
          core.components?.schemas ?? {},
          verb === "get" ? binding : {},
          verb === "get" ? {} : binding,
        );
        if (tool) tools.push(tool);
      }
    }
  }
  if (manager && sources.forms) {
    const forms = await db
      .prepare(
        "SELECT id,title FROM public_forms WHERE tenant_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)",
      )
      .bind(scope, new Date().toISOString())
      .all<{ id: string; title: string }>();
    for (const form of forms.results) {
      for (const [method, suffix, label] of [
        ["DELETE", "", "Revoke"],
        ["POST", "/short-url", "Shorten"],
      ] as const) {
        const path = "/v1/public-forms/" + encodeURIComponent(form.id) + suffix,
          id = method + " " + path;
        tools.push({
          id,
          name: toolName(label + "_form", id),
          description:
            label +
            " form link for " +
            (sanitizeAssistantCopy(form.title, 120) || "published form"),
          group: "Public forms",
          write: true,
          method,
          path,
          inputSchema: object(),
        });
      }
    }
  }
  if (employees.results.length)
    tools.push({
      id: "GET /api/assistant/mcp/employees",
      name: "savia_list_tenant_employees",
      description:
        "List public profiles of active AI employees in this tenant.",
      group: "AI employees",
      write: false,
      method: "GET",
      path: "/api/assistant/mcp/employees",
      inputSchema: object(),
    });
  for (const employee of employees.results) {
    const id = "employee:" + employee.id;
    tools.push({
      id,
      name: toolName("ask_" + employee.handle, id),
      description:
        "Ask " +
        (sanitizeAssistantCopy(employee.name, 100) || "the selected employee") +
        " for a text response without delegated tools.",
      group: "AI employees",
      write: false,
      method: "POST",
      path:
        "/api/assistant/mcp/employees/" +
        encodeURIComponent(employee.id) +
        "/invoke",
      wrap: "employee",
      inputSchema: object(
        { message: { type: "string", minLength: 1, maxLength: 12000 } },
        ["message"],
      ),
    });
  }
  const context = {
    db,
    tenant: scope,
    principal: actor.principal.id,
    manager,
    policy,
  };
  if (sources.solutions)
    for (const [plugin, version] of installed) {
      const solution = await solutionMcp(plugin, version);
      if (!solution) continue;
      const grouped = new Map<string, string[]>();
      const aiEnabled =
        solution.operations.some((op) => op.clientDraft) &&
        (await aiChannelEnabled(db, scope, plugin));
      for (const op of solution.operations) {
        if (
          !canDiscoverOperation(context, op) ||
          (op.clientDraft && (!op.write || !aiEnabled))
        )
          continue;
        const group = op.group ?? solution.group;
        const operations = grouped.get(group) ?? [];
        grouped.set(group, operations);
        const id = [
          "solution",
          plugin,
          version,
          op.id,
          op.write ? "write" : "read",
        ].join(":");
        tools.push({
          id,
          plugin,
          name: toolName(op.id, id),
          description: op.description,
          group,
          clientDraft: op.clientDraft,
          write: op.write,
          method: "POST",
          path: "",
          wrap: "plugin",
          inputSchema: op.inputSchema,
          execute: async (input) => {
            const current =
              manager && op.write
                ? {
                    ...context,
                    policy: await loadAccessPolicy(db, actor, scope),
                  }
                : context;
            if (op.clientDraft && input.consent !== true)
              throw Object.assign(new Error("Access denied"), { status: 403 });
            return executeSolutionOperation(current, op, input);
          },
        });
        operations.push(id);
      }
      for (const [name, operations] of grouped)
        presets.push({ name, plugin, operations });
    }
  for (const server of plugins) {
    const preset = {
      name: server.label,
      plugin: server.plugin,
      operations: [] as string[],
    };
    for (const tool of server.tools) {
      if (policy && !tool.path.includes("/record-reads/")) continue;
      const path = "/v1/studio/" + tenantId + tool.path;
      const id = [
        "plugin",
        server.id,
        server.version,
        tool.name,
        tool.actionId,
        tool.write ? "write" : "read",
      ].join(":");
      const write =
        tool.write ||
        requiredOAuthScope(
          new Request("https://savia.internal" + path, { method: tool.method }),
        ) === SAVIA_WRITE_SCOPE;
      tools.push({
        ...tool,
        id,
        name: toolName(tool.name, id),
        description: (tool.label || tool.name) + " — " + tool.description,
        group: server.label,
        plugin: server.plugin,
        path,
        write,
        wrap: "plugin",
      });
      preset.operations.push(id);
    }
    presets.push(preset);
  }
  if (!sources.anonymous) return { tools, presets };
  const anonymous = await publicCatalog(
    db,
    scope,
    origin,
    {
      installed,
      servers: plugins,
    },
    allowed,
  );
  return {
    tools: [...tools, ...anonymous.tools],
    presets: [...presets, ...anonymous.presets],
  };
}
