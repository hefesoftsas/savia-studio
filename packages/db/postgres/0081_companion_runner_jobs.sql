CREATE TABLE savia_core.companion_runner_jobs (
  id TEXT NOT NULL PRIMARY KEY,
  principal_id TEXT NOT NULL REFERENCES savia_core.identity_principal(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  capability TEXT NOT NULL,
  scope TEXT NOT NULL,
  scope_context_json TEXT CHECK (scope_context_json IS NULL OR savia_core.savia_json_valid(scope_context_json)),
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'succeeded', 'interrupted')),
  created_at TEXT NOT NULL,
  lease_hash TEXT,
  lease_expires_at TEXT,
  input_json TEXT CHECK (input_json IS NULL OR savia_core.savia_json_valid(input_json)),
  progress_json TEXT CHECK (progress_json IS NULL OR savia_core.savia_json_valid(progress_json)),
  result_json TEXT CHECK (result_json IS NULL OR savia_core.savia_json_valid(result_json)),
  failure_json TEXT CHECK (failure_json IS NULL OR savia_core.savia_json_valid(failure_json))
);

CREATE UNIQUE INDEX companion_runner_jobs_active
  ON savia_core.companion_runner_jobs(principal_id) WHERE state IN ('queued', 'running');

CREATE INDEX companion_runner_jobs_recent
  ON savia_core.companion_runner_jobs(principal_id, created_at DESC, id DESC);
