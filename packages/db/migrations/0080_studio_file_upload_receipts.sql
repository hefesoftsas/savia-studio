CREATE TABLE studio_file_upload_receipts (
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  file_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, principal_id, request_key)
);
--> statement-breakpoint
CREATE INDEX studio_file_upload_receipts_expiry ON studio_file_upload_receipts(expires_at);
