CREATE TABLE savia_core.tenant_transfer_creation_receipts (
  actor_principal_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  created_tenant_id BIGINT NOT NULL,
  PRIMARY KEY (actor_principal_id, request_key)
);
