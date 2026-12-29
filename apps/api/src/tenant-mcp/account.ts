import { z, type OpenAPIHono } from "@hono/zod-openapi";
import { activeMcpServer } from "./endpoint";
import { needsWorkspaceMember } from "./scope";

const input = z
  .object({
    address: z.string().min(1).max(100),
    subject: z.string().min(1).max(512),
  })
  .strict();

// Only Auth supplies the signed-in subject. This endpoint supplies consent
// copy, never a principal to impersonate or an authorization for a tool.
export function registerMcpAccountRoute(
  app: OpenAPIHono,
  db: D1Database,
  bridgeKey?: string,
) {
  app.post("/_internal/oauth/mcp-account", async (c) => {
    c.header("cache-control", "no-store");
    if (!bridgeKey?.trim() || c.req.header("x-savia-bridge-key") !== bridgeKey)
      return c.json({ error: "Forbidden" }, 401);
    const body = input.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Invalid request" }, 400);
    const row = await activeMcpServer(db, body.data.address);
    if (!row || row.access_mode !== "oauth")
      return c.json({ error: "Unavailable" }, 404);
    const account = await db
      .prepare(
        `SELECT t.name AS workspace,
           EXISTS (SELECT 1 FROM identity_tenant_membership m
             WHERE m.principal_id=p.id AND m.tenant_id=t.id AND m.is_active=1) AS member,
           EXISTS (SELECT 1 FROM identity_global_role r
             WHERE r.principal_id=p.id AND r.role='platform_admin') AS platform
         FROM identity_principal p JOIN tenants t ON t.id=?
         WHERE p.issuer='savia:better-auth' AND p.subject=? AND p.is_active=1`,
      )
      .bind(row.tenant_id, body.data.subject)
      .first<{ workspace: string; member: number; platform: number }>();
    if (!account || (!account.member && !account.platform))
      return c.json({ status: "switch" });
    const operations: string[] = JSON.parse(row.operations);
    const personal = operations.filter((id) =>
      needsWorkspaceMember(row.tenant_id, id),
    );
    const status =
      account.member || !personal.length
        ? "ready"
        : personal.length < operations.length
          ? "limited"
          : "switch";
    if (status === "switch") return c.json({ status });
    return c.json({
      status,
      workspace: account.workspace,
      server: row.name,
      personal: personal.length > 0,
      writeAccess: Boolean(row.write_access),
    });
  });
}
