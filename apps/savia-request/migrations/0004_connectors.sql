CREATE TABLE savia_request_connectors (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  revision TEXT NOT NULL,
  definition TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
