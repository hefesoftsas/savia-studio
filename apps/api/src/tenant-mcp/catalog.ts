import { canReadCollectionPage } from "@savia/studio-server/access-authorization";
import { configurationTools } from "./configuration-tools";
import { companionTools } from "./companion-tools";
import { packageTools } from "./package-tools";
import { collectionOptionTools, sourceDirectory } from "./source-tools";
import { studioTools } from "./studio-tools";
import { canEditMyDayWidgets, personalTools } from "./personal-tools";
import { collectionTools } from "./record-tools";
import { object, pathId, recordId, type Json, type Schema } from "./tool-input";
import { sanitizeAssistantCopy } from "@savia/studio-shared/plugin-store";
import { dashboardLayoutSchema } from "@savia/studio-shared/dashboard-layout";
import { z } from "@hono/zod-openapi";
import {
  agentCatalogSources,
  needsPluginRecords,
  pluginRecords,
  type AgentFocus,
} from "./agent-screens";
import { catalogSources } from "./selection";
import { tenantPluginTools, type TenantMcpFeatures } from "./plugin-tools";
import {
  bindSolutionAction,
  bindSolutionTargets,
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
import {
  loadPluginMcpCatalog,
  type PluginMcpProfile,
} from "../studio/plugin-mcp-catalog";
import { requiredOAuthScope, SAVIA_WRITE_SCOPE } from "../auth/oauth-resource";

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
  label?: string;
  description: string;
  group: string;
  plugin?: string;
  coreOperationId?: string;
  pluginRecord?: true;
  collection?: string;
  write: boolean;
  requestWriteScope?: true;
  inputSchema: Schema;
  method: string;
  path: string;
  wrap?: "plugin" | "employee";
  clientDraft?: boolean;
  maxStringLength?: number;
  public?: true;
  execute?: (input: Json) => Promise<unknown>;
  project?: (data: unknown) => unknown;
  fixedQuery?: Json;
  fixedBody?: Json;
};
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
      Object.fromEntries(names.map((name) => [name, pathId])),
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

// The registered core routes are static for the lifetime of a Hono app.
// Never cache a principal, tenant, generated Studio schema or grant decision.
const coreDocuments = new WeakMap<
  OpenAPIHono,
  ReturnType<OpenAPIHono["getOpenAPI31Document"]>
>();
function coreDocument(app: OpenAPIHono) {
  const cached = coreDocuments.get(app);
  if (cached) return cached;
  const document = app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: { title: "Savia", version: "1" },
  });
  coreDocuments.set(app, document);
  return document;
}

export async function operationCatalog(
  app: OpenAPIHono,
  db: D1Database,
  tenantId: number,
  actor: AppActor,
  manager: boolean,
  origin: string,
  allowed?: ReadonlySet<string>,
  agent?: AgentFocus,
  features: TenantMcpFeatures = {},
) {
  const sources = agent ? agentCatalogSources(agent) : catalogSources(allowed);
  const profiles = agent ? undefined : new Map<string, PluginMcpProfile>();
  const screenObjects = (
    agent ? needsPluginRecords(agent) : sources.pluginRecords
  )
    ? new Map<string, Set<string>>()
    : undefined;
  const scope = `tenant:${tenantId}` as const;
  const policy = manager ? undefined : await loadAccessPolicy(db, actor, scope);
  const [
    studio,
    { servers: plugins, installed },
    employees,
    availability,
    office,
    canEditWidgets,
  ] = await Promise.all([
    sources.studio ? dynamicOpenApi(db, tenantId) : undefined,
    loadPluginMcpCatalog(
      db,
      scope,
      policy,
      sources.plugins,
      screenObjects,
      profiles,
    ),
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
    sources.core &&
    (agent
      ? (!agent.screen || agent.screen === "my-day") &&
        (!agent.name || agent.name === "savia_save_my_day_widgets")
      : !sources.plugins || sources.plugins.has("custom.personal-my-day"))
      ? canEditMyDayWidgets(db, actor.principal.id, tenantId)
      : false,
  ]);
  const tools: Tool[] = [];
  const presets: { name: string; plugin: string; operations: string[] }[] = [];
  const prefix = `/v1/studio/${tenantId}/api`;
  if (studio && agent && !agent.plugin && !agent.collection) {
    tools.push(...packageTools(prefix, manager, agent.screen));
    if (
      manager &&
      actor.globalRoles.includes("platform_admin") &&
      studio.paths["/sources"]?.get &&
      (!agent.screen || agent.screen === "domain-sources")
    )
      tools.push(sourceDirectory(prefix));
  }
  if (
    studio &&
    agent &&
    !agent.collection &&
    !agent.plugin &&
    (manager ||
      policy?.grants.some(
        ({ resource, action }) =>
          action === "read" &&
          resource.startsWith("page:") &&
          canReadCollectionPage(policy, resource.slice(5)),
      ))
  )
    tools.push(
      ...studioTools(
        prefix,
        manager,
        agent.screen === "studio" ? "page-administrator" : agent.screen,
      ),
    );
  if (studio)
    for (const [route, verbs] of Object.entries(studio.paths)) {
      // Do not expose webhook credentials or document delivery confirmations.
      if (
        !/^\/(published|record-bundles|objects|collection-relations|record-links|collection-catalog|collection-bindings|workflow-bundles|workflows|workflow-executions|workflow-receipts|workflow-inbox|notifications|crm-workspace|file)(\/|$)/.test(
          route,
        ) ||
        /\/(webhook|secret|install|office|download)(\/|$)/.test(route) ||
        (agent !== undefined &&
          (/\/delivery(?:\/|$)/.test(route) ||
            route === "/record-links/{object}/{id}"))
      )
        continue;
      const notification = agent && /^\/notifications(?:\/|$)/.test(route);
      const collection = /^\/published\/([a-z][a-z0-9_]*)/.exec(route)?.[1];
      const boundCollection =
        collection ?? /^\/record-bundles\/([a-z][a-z0-9_]*)$/.exec(route)?.[1];
      if (agent?.collection && boundCollection !== agent.collection) continue;
      if (
        agent?.plugin &&
        (!boundCollection ||
          !screenObjects?.get(agent.plugin)?.has(boundCollection))
      )
        continue;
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
          !notification &&
          (!collection ||
            !policy.grants.some(
              (g) =>
                g.resource === "collection:" + collection &&
                g.action === action,
            ))
        )
          continue;
        const tool = apiTool(
          notification
            ? "/api" + route
            : prefix + route.replace(/^\/published\//, "/records/"),
          verb.toUpperCase(),
          notification && route === "/notifications/read-all"
            ? {
                ...(op as Operation),
                summary: "Mark the current workspace inbox as read",
              }
            : (op as Operation),
          studio.components.schemas,
        );
        if (!tool) continue;
        if (boundCollection) tool.collection = boundCollection;
        if (!agent && boundCollection && !collection) {
          tool.group = "Record bundles";
          tool.description = boundCollection + " · " + tool.description;
        }
        if (agent && (collection || route.startsWith("/record-links/"))) {
          const path = tool.inputSchema.properties.path as Schema | undefined;
          if (path?.properties.id) path.properties.id = recordId;
        }
        if (
          agent &&
          collection &&
          verb === "get" &&
          route === `/published/${collection}` &&
          studio.paths[`/record-bundles/${collection}`]
        ) {
          const query = tool.inputSchema.properties.query as Schema | undefined;
          if (query) {
            query.properties.cursor = {
              type: "string",
              description:
                "The nextCursor from the previous page of this query.",
            };
            query.properties.trash = {
              type: "boolean",
              description:
                "List soft-deleted records instead of active records.",
            };
          }
        }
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
  if (studio && agent && !agent.screen)
    for (const route of Object.keys(studio.paths)) {
      const collection = /^\/published\/([a-z][a-z0-9_]{0,47})$/.exec(
        route,
      )?.[1];
      if (
        !collection ||
        (agent?.collection && collection !== agent.collection) ||
        (agent.plugin && !screenObjects?.get(agent.plugin)?.has(collection))
      )
        continue;
      const record = studio.components.schemas[`${collection}_Record`] as
        Schema | undefined;
      if (agent.externalCollections && manager && record?.properties)
        tools.push(
          ...collectionOptionTools(prefix, collection, record.properties),
        );
      const local = Boolean(studio.paths[`/record-bundles/${collection}`]);
      if (
        !local &&
        !(
          manager &&
          studio.paths["/record-links/{object}/{id}"]?.get &&
          studio.paths[`/published/${collection}/{id}`]?.get
        )
      )
        continue;
      tools.push(
        ...collectionTools(
          prefix,
          collection,
          expand(record?.properties ?? {}, studio.components.schemas) as Json,
          policy,
          local,
        ),
      );
    }
  if (agent && screenObjects?.size)
    tools.push(...pluginRecords(tools, installed, screenObjects));
  if (availability) {
    if (agent)
      tools.push(
        ...configurationTools(
          prefix,
          tenantId,
          manager,
          Boolean(agent.assistantConfiguration),
          agent.screen,
        ),
      );
    if (agent?.companion)
      tools.push(
        ...companionTools(availability["companion-recordings"], agent.screen),
      );
    if (agent)
      tools.push(
        ...personalTools(
          tenantId,
          Boolean(office),
          agent.screen,
          canEditWidgets,
          availability["my-day"],
        ),
      );
    const core = coreDocument(app);
    for (const [route, verbs] of Object.entries(core.paths ?? {})) {
      const tenantPath =
        /^\/v1\/(tenants|tenant-workspaces)\/\{tenantId\}(?:\/(?:workspace-options|user-preferences|pages-search-settings|office-settings|branding|user-capacity|my-day-widget-capabilities)(?:\/|$)|$)/.test(
          route,
        );
      const forms = route === "/v1/public-forms";
      // These reads resolve the explicit tenant and check active membership.
      const memberWorkspace =
        agent &&
        (route === "/v1/tenants/{tenantId}" ||
          /^\/v1\/tenants\/\{tenantId\}\/(?:branding|office-settings|user-preferences\/dashboard-layout)$/.test(
            route,
          ) ||
          route ===
            "/v1/tenant-workspaces/{tenantId}/my-day-widget-capabilities");
      const workspaceAvailability = agent && route === "/v1/workspace-options";
      const platform = actor.globalRoles.includes("platform_admin");
      // These extra operations belong to the signed-in surface only. They
      // cannot be granted to a public or curated endpoint through this path.
      const accessRoute =
        agent &&
        (route === "/v1/access-control/effective" ||
          (manager &&
            /^\/v1\/access-control\/(?:roles(?:\/\{id\})?|members|catalog|assignments\/\{principalId\}|audit(?:\/\{id\})?)$/.test(
              route,
            )));
      const requestPage =
        agent && manager && route === "/v1/request-pages/runs";
      const requestResult =
        agent &&
        platform &&
        tenantId > 0 &&
        /^\/v1\/request-results\/flows\/\{flowId\}\/runs(?:\/\{runId\})?$/.test(
          route,
        );
      const pageSearch =
        agent &&
        availability.pages &&
        (route === "/v1/pages/search" || route === "/v1/pages/search/status");
      const crm =
        tenantId > 0 &&
        /^\/v1\/crm\/(contacts(?:\/\{contactId\})?|companies|deals|providers)$/.test(
          route,
        );
      const booking =
        availability.bookingTenantIds.includes(tenantId) &&
        (agent !== undefined
          ? /^\/v1\/tenants\/\{tenantId\}\/booking(?:\/availability|\/reservations(?:\/\{id\}\/cancel)?)?$/.test(
              route,
            )
          : route.startsWith("/v1/tenants/{tenantId}/booking"));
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
        !accessRoute &&
        !requestPage &&
        !requestResult &&
        !pageSearch &&
        !booking &&
        !quotes &&
        !pages &&
        !documents &&
        !crm &&
        !memberWorkspace &&
        !workspaceAvailability &&
        !(manager && (tenantPath || forms))
      )
        continue;
      for (const [verb, definition] of Object.entries(verbs ?? {})) {
        if (
          !["get", "post", "patch", "put", "delete"].includes(verb) ||
          (route === "/v1/tenants/{tenantId}" && verb !== "get") ||
          (accessRoute &&
            verb !== "get" &&
            (!manager ||
              !(
                (route === "/v1/access-control/roles" && verb === "post") ||
                (route === "/v1/access-control/roles/{id}" &&
                  ["patch", "delete"].includes(verb)) ||
                (route === "/v1/access-control/assignments/{principalId}" &&
                  verb === "put")
              ))) ||
          (requestPage && verb === "get" && !platform) ||
          (memberWorkspace &&
            !manager &&
            verb !== "get" &&
            !route.endsWith("/dashboard-layout")) ||
          (route.endsWith("/my-day-widget-capabilities") && verb !== "get")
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
        let binding: Json = {};
        if (workspaceAvailability || forms || requestPage)
          binding = { tenantId };
        if (crm) binding = { agencyId: tenantId };
        if (accessRoute) {
          binding = { scope };
          if (!manager) binding.principalId = actor.principal.id;
        }
        if (requestResult) binding = { tenant: scope };
        const bindQuery =
          verb === "get" || requestResult || (accessRoute && verb === "delete");
        const tool = apiTool(
          route.replace("{tenantId}", String(tenantId)),
          verb.toUpperCase(),
          op,
          core.components?.schemas ?? {},
          bindQuery ? binding : {},
          bindQuery ? {} : binding,
        );
        if (tool && accessRoute && verb !== "get") {
          const action = {
            post: "Create a custom role",
            patch: "Update a custom role",
            delete: "Delete a custom role",
            put: "Replace a member's custom role assignments",
          }[verb];
          tool.description = `${action} in this workspace using the current access revision. (${tool.id})`;
          const body = tool.inputSchema.properties.body as Schema | undefined;
          if (body) body.additionalProperties = false;
        }
        if (
          tool &&
          route.endsWith("/user-preferences/dashboard-layout") &&
          verb === "put"
        )
          tool.inputSchema.properties.body = z.toJSONSchema(
            dashboardLayoutSchema,
            { io: "input" },
          );
        // Tenant administrators cannot change platform grants. Keep the
        // writable schema aligned with the actor's actual authority.
        if (tool && !actor.globalRoles.includes("platform_admin")) {
          const body = tool.inputSchema.properties.body as Schema | undefined;
          const key = route.endsWith("/office-settings")
            ? "platformAllowed"
            : route.endsWith("/pages-search-settings")
              ? "allowed"
              : undefined;
          if (key && body?.properties) delete body.properties[key];
          if (route.endsWith("/user-capacity") && verb !== "get") continue;
        }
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
      const availableOperations = new Set<string>();
      const pendingWriteConsent = new Set<string>();
      const aiEnabled =
        solution.operations.some((op) => op.clientDraft) &&
        (await aiChannelEnabled(db, scope, plugin));
      for (const op of solution.operations) {
        const executeAction = bindSolutionAction(
          context,
          plugin,
          op,
          features.releaseAction,
        );
        if (
          (op.externalAction && !executeAction) ||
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
        const missingWriteScope =
          op.write &&
          actor.credential?.kind === "oauth" &&
          !actor.credential.scopes.includes(SAVIA_WRITE_SCOPE);
        if (!allowed || allowed.has(id)) {
          if (!missingWriteScope) availableOperations.add(op.id);
          else if (op.requestWriteScope === true)
            pendingWriteConsent.add(op.id);
        }
        tools.push({
          id,
          plugin,
          collection: op.record?.collection,
          name: toolName(op.id, id),
          description: op.description,
          group,
          clientDraft: op.clientDraft,
          write: op.write,
          requestWriteScope: op.write ? op.requestWriteScope : undefined,
          method: "POST",
          path: "",
          wrap: "plugin",
          inputSchema: op.inputSchema,
          execute: async (input) => {
            // Discovery must never turn into authority, including a call
            // outside the MCP transport through a shared catalog consumer.
            if (missingWriteScope)
              throw Object.assign(new Error("Write scope required."), {
                status: 403,
              });
            const current =
              manager && op.write
                ? {
                    ...context,
                    policy: await loadAccessPolicy(db, actor, scope),
                  }
                : context;
            if (op.clientDraft && input.consent !== true)
              throw Object.assign(new Error("Access denied"), { status: 403 });
            return executeSolutionOperation(
              {
                ...current,
                availableOperations,
                pendingWriteConsent,
                availableTargets: bindSolutionTargets(
                  current,
                  solution,
                  availableOperations,
                  features.releaseAction,
                ),
                executeAction,
                waitUntil: executeAction ? features.waitUntil : undefined,
              },
              op,
              input,
            );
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
  if (profiles?.size) {
    const generated = tenantPluginTools(tools, {
      db,
      tenantId,
      principalId: actor.principal.id,
      manager,
      features,
      availability,
      office: Boolean(office),
      canEditWidgets,
      installed,
      profiles,
      screenObjects,
      includeInfo: sources.pluginInfo,
    });
    tools.push(...generated.tools);
    presets.push(...generated.presets);
  }
  if (agent !== undefined || !sources.anonymous) return { tools, presets };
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
