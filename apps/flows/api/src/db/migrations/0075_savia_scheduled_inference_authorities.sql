CREATE TABLE savia_scheduled_inference_authorities (
  workflow_id TEXT PRIMARY KEY REFERENCES workflows(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL,
  principal_id TEXT NOT NULL CHECK (length(principal_id) > 0),
  workflow_fingerprint TEXT NOT NULL CHECK (length(workflow_fingerprint) = 64)
);
