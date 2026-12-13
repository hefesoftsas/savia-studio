CREATE TABLE savia_core.companion_runner_linux_credentials (
  id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL REFERENCES savia_core.identity_principal(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (principal_id, name)
);

CREATE INDEX IF NOT EXISTS companion_runner_linux_credentials_owner
  ON savia_core.companion_runner_linux_credentials(principal_id, created_at DESC);
