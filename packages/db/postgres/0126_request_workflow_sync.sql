CREATE TABLE savia_core.workflow_request_sync_checkpoints (
 workspace_id text NOT NULL,
 workflow_id text NOT NULL,
 node_id text NOT NULL,
 config_hash text NOT NULL DEFAULT '',
 cursor text NOT NULL DEFAULT '',
 row_offset integer NOT NULL DEFAULT 0 CHECK(row_offset >= 0),
 lease_owner text,
 lease_until bigint NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(workspace_id,workflow_id,node_id)
);
CREATE INDEX workflow_request_sync_lease ON savia_core.workflow_request_sync_checkpoints(lease_until);
CREATE TABLE savia_core.workflow_request_sync_pages (
 workspace_id text NOT NULL,
 execution_id text NOT NULL,
 node_id text NOT NULL,
 response text NOT NULL CHECK (savia_core.savia_json_valid(response)),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(workspace_id,execution_id,node_id),
 FOREIGN KEY(workspace_id,execution_id) REFERENCES savia_core.workflow_executions(workspace_id,id)
);
