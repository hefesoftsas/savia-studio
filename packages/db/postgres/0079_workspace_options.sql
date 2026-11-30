CREATE TABLE savia_core.workspace_options (
  tenant_id BIGINT NOT NULL REFERENCES savia_core.tenants(id) ON DELETE CASCADE,
  option_id TEXT NOT NULL CHECK (option_id IN ('bookings', 'pages', 'companion-recordings')),
  enabled BIGINT NOT NULL CHECK (enabled IN (0, 1)),
  role_ids TEXT CHECK (role_ids IS NULL OR savia_core.savia_json_valid(role_ids)),
  PRIMARY KEY (tenant_id, option_id)
);
