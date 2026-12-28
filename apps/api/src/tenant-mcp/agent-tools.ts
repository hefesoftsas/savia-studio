import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  agentOperationBody,
  agentOperationPage,
  agentOperationQuery,
  agentScreenPage,
  agentScreenQuery,
  agentValidationResult,
  type SaviaAgentScreen,
} from "@savia/release-catalog/agent-tools";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type {
  ClientErrorStatusCode,
  ServerErrorStatusCode,
} from "hono/utils/http-status";
import { accessAuthority } from "../auth/access-context";
import { denyAccess } from "../auth/access-registry";
import { actorFromContext } from "../auth/middleware";
import { SAVIA_READ_SCOPE, SAVIA_WRITE_SCOPE } from "../auth/oauth-resource";
import { RESOLVED_TENANT_HOST_ID } from "../auth/tenant-host-guard";
import {
  operationScreen,
  pluginIndex,
  pluginIndexName,
  screenInventory,
  type AgentFocus,
} from "./agent-screens";
import { operationCatalog, type Tool } from "./catalog";
import { flowsTools } from "./flows-tools";
import { invokeOperation } from "./invoke";
import { prepareOperation } from "./prepare-operation";
import { mcpWorkspaceActor } from "./scope";

const path = "/v1/tenants/{tenantId}/agent-tools";
const params = z.object({
  tenantId: z
    .string()
    .regex(/^(0|[1-9]\d*)$/)
    .refine((id) => Number.isSafeInteger(Number(id))),
});
const query = agentOperationQuery.extend({
  limit: z.coerce.number().int().min(1).max(25).default(10),
  offset: z.coerce.number().int().nonnegative().default(0),
});
const tags = ["Agent operations"];
const failureResponse = {
  description:
    "The request was not authorized, was invalid, or could not be completed",
  content: {
    "application/json": {
      schema: z.object({
        error: z.object({ code: z.string(), message: z.string() }),
      }),
    },
  },
};
const list = createRoute({
  method: "get",
  path,
  tags,
  summary: "Find authorized workspace operations and their input schemas",
  security: [{ oauth2: [SAVIA_READ_SCOPE] }],
  request: { params, query },
  responses: {
    default: failureResponse,
    200: {
      description: "A page of operations available to this caller",
      content: {
        "application/json": { schema: z.object({ data: agentOperationPage }) },
      },
    },
  },
});

function normalize(text: string) {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

function search(tools: Tool[], filters: z.infer<typeof query>) {
  const terms = normalize(filters.q ?? "")
    .split(/\s+/)
    .filter(Boolean);
  return tools
    .filter((tool) => {
      if (filters.plugin && filters.plugin !== tool.plugin) return false;
      if (filters.collection && filters.collection !== tool.collection)
        return false;
      if (
        filters.screen &&
        filters.screen !== operationScreen(tool, filters.screen)
      )
        return false;
      if (filters.name && filters.name !== tool.name) return false;
      if (filters.effect && (filters.effect === "write") !== tool.write)
        return false;
      if (!terms.length) return true;
      const text = normalize(
        [
          tool.name,
          tool.group,
          tool.plugin,
          tool.collection,
          tool.description,
        ].join(" "),
      );
      return terms.every((term) => text.includes(term));
    })
    .sort(
      (left, right) =>
        Number(Boolean(left.pluginRecord)) -
          Number(Boolean(right.pluginRecord)) ||
        left.name.localeCompare(right.name),
    );
}

function describeTool(tool: Tool, screen?: SaviaAgentScreen) {
  return {
    name: tool.name,
    description: tool.description,
    group: tool.group,
    plugin: tool.plugin,
    collection: tool.collection,
    screen: operationScreen(tool, screen),
    write: tool.write,
    inputSchema: tool.inputSchema,
  };
}

/** This is the general, user-delegated surface. A curated tenant MCP endpoint
 * continues to use its own audience, fixed workspace and explicit grants. */
export function registerAgentToolRoutes(
  app: OpenAPIHono,
  db: D1Database,
  origin: string,
  features: {
    flows: boolean;
    companion: boolean;
    assistantConfiguration: boolean;
    externalCollections: boolean;
  },
) {
  async function available(
    c: Context,
    tenantId: number,
    write = false,
    focus: AgentFocus = {},
  ) {
    c.header("cache-control", "no-store");
    const actor = actorFromContext(c);
    const credential = actor.credential;
    const hostTenant: number | undefined = c.get(RESOLVED_TENANT_HOST_ID);
    if (
      (hostTenant !== undefined && hostTenant !== tenantId) ||
      credential?.kind !== "oauth" ||
      !credential.scopes.includes(SAVIA_READ_SCOPE) ||
      !c.req.header("authorization")?.startsWith("Bearer ")
    )
      return denyAccess();
    const canWrite = credential.scopes.includes(SAVIA_WRITE_SCOPE);
    if (write && !canWrite) return denyAccess();
    const scoped = mcpWorkspaceActor(actor, tenantId);
    const { manager } = await accessAuthority(db, scoped, `tenant:${tenantId}`);
    const { tools } = await operationCatalog(
      app,
      db,
      tenantId,
      scoped,
      manager,
      origin,
      undefined,
      { ...focus, ...features },
    );
    if (
      features.flows &&
      (!focus.name || focus.name.startsWith("savia_flows_")) &&
      !focus.plugin &&
      !focus.collection &&
      (!focus.screen || focus.screen === "savia-flows")
    )
      tools.push(...flowsTools(tenantId, manager));
    const visible = tools.filter(
      (tool) => !tool.public && (!tool.write || canWrite),
    );
    if (
      (!focus.name || focus.name === pluginIndexName) &&
      !focus.plugin &&
      !focus.collection &&
      (!focus.screen || focus.screen === "plugin-studio")
    )
      visible.push(pluginIndex(visible));
    return visible;
  }

  app.openapi(
    createRoute({
      method: "get",
      path: path + "/screens",
      tags,
      summary: "List authorized workspace areas, collections and plugins",
      security: [{ oauth2: [SAVIA_READ_SCOPE] }],
      request: {
        params,
        query: agentScreenQuery.extend({
          limit: z.coerce.number().int().min(1).max(100).default(30),
          offset: z.coerce.number().int().nonnegative().default(0),
        }),
      },
      responses: {
        default: failureResponse,
        200: {
          description: "Authorized screen filters and operation counts",
          content: {
            "application/json": { schema: z.object({ data: agentScreenPage }) },
          },
        },
      },
    }),
    async (c) => {
      const tenantId = Number(c.req.valid("param").tenantId);
      const { q, offset, limit } = c.req.valid("query");
      const visible = await available(c, tenantId, false, {
        includePluginRecords: true,
      });
      const term = normalize(q?.trim() ?? "");
      const entries = screenInventory(visible).filter(({ id }) =>
        normalize(id).includes(term),
      );
      const total = entries.length;
      return c.json(
        {
          data: {
            tenantId,
            total,
            nextOffset: offset + limit < total ? offset + limit : null,
            screens: entries.slice(offset, offset + limit),
          },
        },
        200,
      );
    },
  );

  app.openapi(list, async (c) => {
    const tenantId = Number(c.req.valid("param").tenantId);
    const filters = c.req.valid("query");
    const matches = search(
      await available(c, tenantId, false, filters),
      filters,
    );
    const { offset, limit } = filters;
    const operations = matches
      .slice(offset, offset + limit)
      .map((tool) => describeTool(tool, filters.screen));
    return c.json(
      {
        data: {
          tenantId,
          operations,
          total: matches.length,
          nextOffset: offset + limit < matches.length ? offset + limit : null,
        },
      },
      200,
    );
  });

  app.use(
    "/v1/tenants/:tenantId/agent-tools/*",
    bodyLimit({
      maxSize: 1_048_576,
      onError: (c) =>
        c.json(
          {
            error: {
              code: "PAYLOAD_TOO_LARGE",
              message: "The operation exceeds 1 MiB.",
            },
          },
          413,
        ),
    }),
  );
  for (const effect of ["read", "write", "validate"] as const) {
    const validate = effect === "validate";
    const write = effect === "write";
    const invoke = createRoute({
      method: "post",
      path: `${path}/${effect}`,
      tags,
      summary: validate
        ? "Check operation arguments without executing them"
        : write
          ? "Apply an authorized workspace change"
          : "Run an authorized workspace read",
      security: [
        { oauth2: [SAVIA_READ_SCOPE, ...(write ? [SAVIA_WRITE_SCOPE] : [])] },
      ],
      request: {
        params,
        body: {
          required: true,
          content: { "application/json": { schema: agentOperationBody } },
        },
      },
      responses: {
        default: failureResponse,
        200: {
          description: validate
            ? "Current operation and schema validation issues"
            : "The selected operation's JSON result",
          content: {
            "application/json": {
              schema: z.object({
                data: validate ? agentValidationResult : z.unknown(),
              }),
            },
          },
        },
      },
    });
    app.openapi(invoke, async (c) => {
      const tenantId = Number(c.req.valid("param").tenantId);
      const { name, arguments: args } = c.req.valid("json");
      // Look it up again on every request. A previously shown schema cannot
      // keep a disabled plugin, an old version or a revoked grant alive.
      const matches = (await available(c, tenantId, write, { name })).filter(
        (tool) => tool.name === name,
      );
      if (matches.length !== 1 || (!validate && matches[0].write !== write))
        return c.json(
          {
            error: {
              code: "OPERATION_UNAVAILABLE",
              message: "Find the operation again and check its write flag.",
            },
          },
          404,
        );
      if (validate) {
        try {
          const prepared = prepareOperation(matches[0], args);
          return c.json(
            {
              data: {
                tenantId,
                operation: describeTool(matches[0]),
                valid: prepared.ok,
                issues: prepared.ok ? [] : prepared.issues,
              },
            },
            200,
          );
        } catch {
          return c.json(
            {
              error: {
                code: "VALIDATION_UNAVAILABLE",
                message:
                  "Savia could not verify this operation's input schema.",
              },
            },
            502,
          );
        }
      }
      const result = await invokeOperation(
        matches[0],
        args,
        tenantId,
        c.req.raw,
        async (request) => app.fetch(request, c.env),
      );
      if (!result.ok)
        return c.json(
          { error: { code: "OPERATION_FAILED", message: result.message } },
          result.status as ClientErrorStatusCode | ServerErrorStatusCode,
        );
      try {
        const data: unknown =
          result.text === null ? null : JSON.parse(result.text);
        return c.json({ data }, 200);
      } catch {
        return c.json(
          {
            error: {
              code: "UNEXPECTED_RESPONSE",
              message:
                "Could not verify the result. Check for changes before retrying.",
            },
          },
          502,
        );
      }
    });
  }
}
