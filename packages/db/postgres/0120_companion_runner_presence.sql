CREATE TABLE savia_core.companion_runner_presence (
  principal_id TEXT NOT NULL REFERENCES savia_core.identity_principal(id) ON DELETE CASCADE,
  capability TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (principal_id, capability)
);
