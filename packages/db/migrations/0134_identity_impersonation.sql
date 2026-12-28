CREATE TABLE identity_impersonation_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  actor_principal_id TEXT NOT NULL REFERENCES identity_principal(id) ON DELETE CASCADE,
  target_principal_id TEXT NOT NULL REFERENCES identity_principal(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reason TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT
);
--> statement-breakpoint
CREATE INDEX identity_impersonation_sessions_actor_active ON identity_impersonation_sessions(actor_principal_id, expires_at) WHERE ended_at IS NULL;
--> statement-breakpoint
CREATE INDEX identity_impersonation_sessions_target_active ON identity_impersonation_sessions(target_principal_id, expires_at) WHERE ended_at IS NULL;
