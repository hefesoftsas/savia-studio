CREATE TABLE savia_core.user_dashboard_layouts (
  principal_id TEXT NOT NULL,
  tenant_id BIGINT NOT NULL,
  layout TEXT NOT NULL,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (principal_id, tenant_id),
  FOREIGN KEY (principal_id) REFERENCES savia_core.identity_principal(id)
    ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (tenant_id) REFERENCES savia_core.tenants(id)
    ON UPDATE no action ON DELETE restrict
);
