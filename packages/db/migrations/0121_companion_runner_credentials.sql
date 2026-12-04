CREATE TABLE companion_runner_credentials (
  principal_id TEXT PRIMARY KEY NOT NULL REFERENCES identity_principal(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
