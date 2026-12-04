CREATE TABLE companion_runner_presence (
  principal_id TEXT NOT NULL REFERENCES identity_principal(id) ON DELETE CASCADE,
  capability TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (principal_id, capability)
);
