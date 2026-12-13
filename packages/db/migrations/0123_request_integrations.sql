CREATE TABLE savia_request_private (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (tenant_id, actor_id, record_key)
);
--> statement-breakpoint
CREATE TABLE savia_request_connectors (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  revision TEXT NOT NULL,
  definition TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
