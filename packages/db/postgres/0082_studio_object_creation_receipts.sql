ALTER TABLE savia_core.studio_objects ADD COLUMN creation_id TEXT;

CREATE TABLE savia_core.studio_object_creation_receipts (
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  object_name TEXT NOT NULL,
  object_creation_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, principal_id, request_key)
);
