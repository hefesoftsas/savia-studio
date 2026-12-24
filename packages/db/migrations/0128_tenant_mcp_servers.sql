CREATE TABLE tenant_mcp_servers (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  operations TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX tenant_mcp_servers_tenant ON tenant_mcp_servers(tenant_id);
