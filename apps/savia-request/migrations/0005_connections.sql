CREATE TABLE savia_request_connections (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  allowed_hosts TEXT NOT NULL,
  credentials TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
--> statement-breakpoint
CREATE INDEX savia_request_connections_tenant_updated_idx
  ON savia_request_connections(tenant_id, updated_at DESC);
