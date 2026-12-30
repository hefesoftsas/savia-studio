import { mcpAddress, mcpHandlePattern } from "@savia/tenant-host/mcp-address";
import {
  activeMcpServer,
  serverToolAliases,
  type TenantMcpRow as Row,
} from "./endpoint";
import {
  mcpToolAliasIssue,
  validMcpToolAlias,
} from "@savia/studio-shared/mcp-tool-alias";
import { publicCatalog } from "./public";
import { accessRevision } from "../auth/access-repository";
import { commitPolicy } from "../auth/access-commit";
import type { Context } from "hono";
import { z, type OpenAPIHono } from "@hono/zod-openapi";
import { isAllowedPublicOrigin } from "@savia/tenant-host/tenant-host";
import { accessAuthority } from "../auth/access-context";
import { RESOLVED_TENANT_HOST_ID } from "../auth/tenant-host-guard";
import { actorFromContext } from "../auth/middleware";
import type { Authenticator } from "../auth/types";
import type { AuthService } from "../auth/better-auth";
import { delegatedMcpServers } from "../mcp-gateway";
import { operationCatalog } from "./catalog";
import type { TenantMcpFeatures } from "./plugin-tools";
import { mcpWorkspaceActor } from "./scope";
import { serveTenantMcp } from "./server";
import { toolDisplayTitle, toolCallName } from "./tool-title";
import { toolDescription } from "./tool-directory";

const aliasSchema = z
  .string()
  .max(64)
  .refine(validMcpToolAlias)
  .transform((value) => value.trim().normalize("NFC"));

const config = z
  .object({
    name: z.string().trim().min(1).max(100),
    enabled: z.boolean(),
    access: z.enum(["oauth", "public"]).optional(),
    handle: z
      .union([z.literal(""), z.string().regex(mcpHandlePattern)])
      .optional(),
    revision: z.number().int().positive().optional(),
    operations: z.array(z.string().min(1).max(600)).max(2000),
    toolAliases: z
      .record(z.string().min(1).max(600), aliasSchema)
      .refine((values) => Object.keys(values).length <= 2000)
      .optional(),
  })
  .strict();
const path = "/v1/tenants/:tenantId/mcp-servers";
const serverPath = path + "/:id";
const listSchema = z.object({
  servers: z.array(
    config.extend({ id: z.string().uuid(), url: z.string().url() }),
  ),
  operations: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      legacyName: z.string().optional(),
      title: z.string(),
      description: z.string(),
      group: z.string(),
      write: z.boolean(),
      public: z.boolean(),
      plugin: z.string().optional(),
      coreOperationId: z.string().optional(),
    }),
  ),
  presets: z.array(
    z.object({
      name: z.string(),
      plugin: z.string(),
      operations: z.array(z.string()),
    }),
  ),
});

export function registerTenantMcpRoutes(
  app: OpenAPIHono,
  db: D1Database,
  authenticator: Authenticator,
  auth: AuthService | undefined,
  origin: string,
  resource?: string,
  features: TenantMcpFeatures = {},
) {
  const base = (resource ?? origin).replace(/\/$/, "");
  for (const method of ["get", "post", "put", "delete"] as const) {
    const single = method === "put" || method === "delete";
    app.openAPIRegistry.registerPath({
      method,
      path: "/v1/tenants/{tenantId}/mcp-servers" + (single ? "/{id}" : ""),
      tags: ["Tenant MCP servers"],
      summary: {
        get: "List servers and available tools",
        post: "Create a server",
        put: "Update a server",
        delete: "Delete a server",
      }[method],
      request: {
        params: z.object({
          tenantId: z.coerce.number().int().nonnegative(),
          ...(single ? { id: z.string().uuid() } : {}),
        }),
        ...(method === "delete"
          ? {
              headers: z.object({
                "if-match": z
                  .string()
                  .regex(/^"[1-9][0-9]*"$/)
                  .optional(),
              }),
            }
          : {}),
        ...(["post", "put"].includes(method)
          ? {
              body: {
                required: true,
                content: { "application/json": { schema: config } },
              },
            }
          : {}),
      },
      responses: {
        200: {
          description: "Tenant MCP configuration",
          content: {
            "application/json": {
              schema: z.object({
                data:
                  method === "get"
                    ? listSchema
                    : z.object({ id: z.string().uuid() }),
              }),
            },
          },
        },
      },
    });
  }
  const configure = async (id: string, method: "PUT" | "DELETE") => {
    if (!auth || !resource) return false;
    const result = await auth.fetch(
      new Request(
        "https://savia-auth.internal/_internal/oauth/mcp-resources/" + id,
        { method },
      ),
    );
    return result.ok;
  };
  app.on(["GET", "POST", "PUT", "DELETE"], [path, serverPath], async (c) => {
    c.header("cache-control", "no-store");
    const actor = actorFromContext(c);
    const method = c.req.method;
    const id = c.req.param("id");
    const tenantId = Number(c.req.param("tenantId"));
    if (
      c.req.param("tenantId") !== String(tenantId) ||
      !Number.isSafeInteger(tenantId) ||
      tenantId < 0 ||
      Boolean(id) !== ["DELETE", "PUT"].includes(method) ||
      (id && !z.string().uuid().safeParse(id).success)
    )
      return c.notFound();
    const hostTenant: number | undefined = (c as Context).get(
      RESOLVED_TENANT_HOST_ID,
    );
    if (hostTenant !== undefined && hostTenant !== tenantId)
      return c.json({ error: "Tenant host mismatch." }, 403);
    if (
      actor.credential &&
      !["interactive", "oauth"].includes(actor.credential.kind)
    )
      return c.json({ error: "Sign in to manage servers." }, 403);
    await accessAuthority(db, actor, `tenant:${tenantId}`, true);
    if (
      method !== "GET" &&
      actor.credential?.kind === "oauth" &&
      !actor.credential.scopes.includes("savia.api.write")
    )
      return c.json({ error: "Write scope required." }, 403);
    if (method !== "GET" && actor.credential?.kind !== "oauth") {
      const from = c.req.header("origin");
      if (
        !from ||
        !(
          from === origin ||
          isAllowedPublicOrigin(from, new URL(origin).hostname)
        )
      )
        return c.json({ error: "Trusted origin required." }, 403);
    }
    const scope = `tenant:${tenantId}` as const;
    const revision = method === "GET" ? 0 : await accessRevision(db, scope);
    const current = id
      ? await db
          .prepare(
            "SELECT * FROM tenant_mcp_servers WHERE id=? AND tenant_id=?",
          )
          .bind(id, tenantId)
          .first<Row>()
      : null;
    if (id && !current) return c.notFound();
    const before = current
      ? {
          name: current.name,
          access: current.access_mode,
          handle: current.handle,
          revision: current.revision,
          enabled: Boolean(current.enabled),
          operations: JSON.parse(current.operations),
          toolAliases: serverToolAliases(current),
        }
      : null;
    if (method === "DELETE" && id && current) {
      const expected = c.req.header("if-match");
      if (expected !== undefined && expected !== '"' + current.revision + '"')
        return c.json(
          { error: "The server changed. Reload before deleting." },
          412,
        );
      await commitPolicy(
        db,
        actor,
        scope,
        revision,
        "mcp.delete",
        id,
        before,
        null,
        [
          db
            .prepare(
              "DELETE FROM tenant_mcp_servers WHERE id=? AND tenant_id=?",
            )
            .bind(id, tenantId),
        ],
      );
      if (current.access_mode === "oauth")
        await configure(mcpAddress(id, current.handle), "DELETE").catch(
          () => false,
        );
      return c.json({ data: { id } });
    }
    if (method === "GET") {
      const { tools, presets } = await operationCatalog(
        app,
        db,
        tenantId,
        actor,
        true,
        origin,
        undefined,
        undefined,
        features,
      );
      const rows = await db
        .prepare(
          "SELECT * FROM tenant_mcp_servers WHERE tenant_id=? ORDER BY name,id",
        )
        .bind(tenantId)
        .all<Row>();
      return c.json({
        data: {
          servers: rows.results.map((row) => ({
            id: row.id,
            name: row.name,
            enabled: Boolean(row.enabled),
            operations: JSON.parse(row.operations),
            toolAliases: serverToolAliases(row),
            access: row.access_mode,
            handle: row.handle,
            revision: row.revision,
            url: base + "/mcp/" + mcpAddress(row.id, row.handle),
          })),
          operations: tools.map((tool) => {
            const {
              id,
              group,
              write,
              plugin,
              coreOperationId,
              public: anonymous,
            } = tool;
            const name = toolCallName(tool);
            return {
              id,
              name,
              ...(name !== tool.name ? { legacyName: tool.name } : {}),
              title: toolDisplayTitle(tool),
              description: toolDescription(tool),
              group,
              write,
              plugin,
              coreOperationId,
              public: anonymous === true,
            };
          }),
          presets,
        },
      });
    }
    const parsed = config.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: "Invalid MCP server configuration." }, 400);
    const { name, enabled } = parsed.data;
    const access = parsed.data.access ?? current?.access_mode ?? "oauth";
    const handle = parsed.data.handle ?? current?.handle ?? "";
    if (access === "public" && tenantId === 0)
      return c.json({ error: "A commercial tenant is required." }, 400);
    if (
      current &&
      (access !== current.access_mode || handle !== current.handle)
    )
      return c.json(
        { error: "Use a new server to change access or URL." },
        400,
      );
    if (
      parsed.data.revision !== undefined &&
      parsed.data.revision !== current?.revision
    )
      return c.json(
        { error: "The server changed. Reload before saving." },
        409,
      );
    let writeAccess = Boolean(current?.write_access);
    const operations = [...new Set(parsed.data.operations)];
    const selected = new Set(operations);
    // An older editor will not send this property. Keep aliases for grants
    // it retained and discard those it removed. An explicit {} resets all.
    const toolAliases =
      parsed.data.toolAliases ??
      Object.fromEntries(
        Object.entries(before?.toolAliases ?? {}).filter(([key]) =>
          selected.has(key),
        ),
      );
    if (enabled && !operations.length)
      return c.json({ error: "Select at least one operation." }, 400);
    if (
      enabled ||
      !current ||
      (parsed.data.toolAliases !== undefined &&
        JSON.stringify(toolAliases) !== current.tool_aliases) ||
      current.operations !== JSON.stringify(operations)
    ) {
      const { tools } =
        access === "public"
          ? await publicCatalog(db, scope, origin)
          : await operationCatalog(
              app,
              db,
              tenantId,
              actor,
              true,
              origin,
              selected,
              undefined,
              features,
            );
      const available = new Map(tools.map((t) => [t.id, t] as const));
      writeAccess = operations.some((key) => available.get(key)?.write);
      if (operations.some((key) => !available.has(key)))
        return c.json(
          { error: "One or more operations are unavailable." },
          400,
        );
      const issue = mcpToolAliasIssue(
        toolAliases,
        operations.map((id) => {
          const tool = available.get(id)!;
          return { id, name: toolCallName(tool), legacyName: tool.name };
        }),
      );
      if (issue)
        return c.json(
          {
            error:
              issue.reason === "conflict"
                ? "Tool name already in use."
                : "Invalid alias for this selection.",
          },
          400,
        );
    }
    const serverId = id ?? crypto.randomUUID();
    const address = mcpAddress(serverId, handle);
    if (
      enabled &&
      access === "oauth" &&
      !(await configure(address, "PUT").catch(() => false))
    )
      return c.json({ error: "MCP OAuth provisioning is unavailable." }, 503);
    const statement = id
      ? db
          .prepare(
            "UPDATE tenant_mcp_servers SET name=?,enabled=?,operations=?,tool_aliases=?,write_access=?,revision=revision+1 WHERE id=? AND tenant_id=?",
          )
          .bind(
            name,
            Number(enabled),
            JSON.stringify(operations),
            JSON.stringify(toolAliases),
            Number(writeAccess),
            id,
            tenantId,
          )
      : db
          .prepare(
            "INSERT INTO tenant_mcp_servers (id,tenant_id,name,enabled,operations,tool_aliases,access_mode,handle,write_access) VALUES (?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            serverId,
            tenantId,
            name,
            Number(enabled),
            JSON.stringify(operations),
            JSON.stringify(toolAliases),
            access,
            handle,
            Number(writeAccess),
          );
    try {
      await commitPolicy(
        db,
        actor,
        scope,
        revision,
        id ? "mcp.update" : "mcp.create",
        serverId,
        before,
        {
          name,
          enabled,
          operations,
          toolAliases,
          access,
          handle,
          revision: (current?.revision ?? 0) + 1,
        },
        [statement],
      );
    } catch (error) {
      if (!id && enabled && access === "oauth")
        await configure(address, "DELETE").catch(() => false);
      throw error;
    }
    return c.json({ data: { id: serverId } });
  });
  app.on(
    ["GET", "POST", "DELETE"],
    ["/mcp/:id", "/mcp/:handle/:id"],
    async (c) => {
      const address = delegatedMcpServers.get(c.req.raw);
      if (!address || c.req.path !== "/mcp/" + address) return c.notFound();
      // Discovery needs read scope. Each concrete operation is authenticated again
      // with its real verb, path, and the same delegated principal.
      const actor = await authenticator.authenticate(
        new Request(c.req.url, {
          headers: { authorization: c.req.header("authorization")! },
        }),
        db,
      );
      if (
        actor.credential?.kind !== "oauth" ||
        !actor.credential.scopes.includes("savia.api.read")
      )
        return c.json({ error: "OAuth required." }, 403);
      const row = await activeMcpServer(db, address);
      if (row?.access_mode !== "oauth") return c.notFound();
      const scoped = mcpWorkspaceActor(actor, row.tenant_id);
      const authority = await accessAuthority(
        db,
        scoped,
        `tenant:${row.tenant_id}`,
      );
      const allowed = new Set<string>(JSON.parse(row.operations));
      // The current server policy also limits previously issued wider tokens.
      const write = !row.write_access
        ? "disabled"
        : actor.credential.scopes.includes("savia.api.write")
          ? "granted"
          : "request";
      const { tools } = await operationCatalog(
        app,
        db,
        row.tenant_id,
        scoped,
        authority.manager,
        origin,
        allowed,
        undefined,
        {
          ...features,
          waitUntil(job) {
            // Non-Worker hosts and request fixtures may lack an execution
            // context. The handler still awaits the same promise in-band.
            try {
              c.executionCtx.waitUntil(job);
            } catch {
              // No background lifetime available on this host.
            }
          },
        },
      );
      return serveTenantMcp(
        c.req.raw,
        row.tenant_id,
        row.name,
        tools.filter((tool) => allowed.has(tool.id)),
        serverToolAliases(row),
        async (request) => app.fetch(request, c.env),
        { workspaceMember: scoped.memberships.length > 0, write },
      );
    },
  );
}
