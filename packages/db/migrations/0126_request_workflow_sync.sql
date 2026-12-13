CREATE TABLE workflow_request_sync_checkpoints (
 workspace_id TEXT NOT NULL,
 workflow_id TEXT NOT NULL,
 node_id TEXT NOT NULL,
 config_hash TEXT NOT NULL DEFAULT '',
 cursor TEXT NOT NULL DEFAULT '',
 row_offset INTEGER NOT NULL DEFAULT 0 CHECK(row_offset >= 0),
 lease_owner TEXT,
 lease_until INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(workspace_id,workflow_id,node_id)
);
--> statement-breakpoint
CREATE INDEX workflow_request_sync_lease ON workflow_request_sync_checkpoints(lease_until);
--> statement-breakpoint
CREATE TABLE workflow_request_sync_pages (
 workspace_id TEXT NOT NULL,
 execution_id TEXT NOT NULL,
 node_id TEXT NOT NULL,
 response TEXT NOT NULL CHECK(json_valid(response)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(workspace_id,execution_id,node_id),
 FOREIGN KEY(workspace_id,execution_id) REFERENCES workflow_executions(workspace_id,id)
);
