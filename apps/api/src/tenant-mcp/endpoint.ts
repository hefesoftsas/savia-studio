import { parseMcpAddress } from "@savia/tenant-host/mcp-address";
export type TenantMcpRow = {
  id: string;
  tenant_id: number;
  name: string;
  enabled: number;
  operations: string;
  tool_aliases: string;
  handle: string;
  access_mode: "oauth" | "public";
  write_access: number;
  revision: number;
};

export function serverToolAliases(row: Pick<TenantMcpRow, "tool_aliases">) {
  return JSON.parse(row.tool_aliases) as Record<string, string>;
}

export async function activeMcpServer(db: D1Database, address: string) {
  const endpoint = parseMcpAddress(address);
  if (!endpoint) return null;
  return db
    .prepare(
      `SELECT s.* FROM tenant_mcp_servers s
     JOIN tenants t ON t.id=s.tenant_id
     WHERE s.id=? AND s.handle=? AND s.enabled=1
       AND t.is_active=1 AND t.purge_token IS NULL
       AND (t.kind='commercial' OR (s.access_mode='oauth' AND t.kind='platform' AND t.id=0))`,
    )
    .bind(endpoint.id, endpoint.handle)
    .first<TenantMcpRow>();
}
