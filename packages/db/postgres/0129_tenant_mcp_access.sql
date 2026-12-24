ALTER TABLE tenant_mcp_servers ADD COLUMN access_mode TEXT NOT NULL DEFAULT 'oauth' CHECK (access_mode IN ('oauth', 'public'));
--> statement-breakpoint
ALTER TABLE tenant_mcp_servers ADD COLUMN handle TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE tenant_mcp_servers ADD COLUMN write_access BIGINT NOT NULL DEFAULT 0 CHECK (write_access IN (0, 1));
--> statement-breakpoint
ALTER TABLE tenant_mcp_servers ADD COLUMN revision BIGINT NOT NULL DEFAULT 1;
