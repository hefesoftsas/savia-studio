ALTER TABLE savia_core.plugin_authoring_projects ADD COLUMN provider TEXT
  CHECK (provider IS NULL OR provider IN ('openrouter','companion-runner'));
--> statement-breakpoint
CREATE TABLE savia_core.plugin_project_revisions (
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  version BIGINT NOT NULL CHECK (version > 0),
  created_at TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('initial','edit','visual','runner','assistant','import','restore')),
  restored_from BIGINT CHECK (restored_from IS NULL OR restored_from > 0),
  changed_files TEXT NOT NULL CHECK (savia_core.savia_json_valid(changed_files)),
  kind TEXT NOT NULL CHECK (kind IN ('base','diff')),
  parent_version BIGINT,
  depth BIGINT NOT NULL CHECK (depth BETWEEN 0 AND 20),
  target_hash TEXT NOT NULL,
  payload TEXT NOT NULL,
  bytes BIGINT NOT NULL CHECK (bytes > 0),
  PRIMARY KEY (tenant_id,principal_id,project_id,version),
  FOREIGN KEY (tenant_id,principal_id,project_id)
    REFERENCES savia_core.plugin_authoring_projects(tenant_id,principal_id,id) ON DELETE CASCADE,
  CHECK ((kind='base' AND parent_version IS NULL AND depth=0)
    OR (kind='diff' AND parent_version IS NOT NULL AND parent_version < version AND depth>0))
);
--> statement-breakpoint
CREATE TABLE savia_core.plugin_project_proposals (
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (tenant_id,principal_id,project_id),
  FOREIGN KEY (tenant_id,principal_id,project_id)
    REFERENCES savia_core.plugin_authoring_projects(tenant_id,principal_id,id) ON DELETE CASCADE
);
