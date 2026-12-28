CREATE TABLE savia_request_monitor_snapshots (
  tenant_id TEXT PRIMARY KEY,
  checked_at TEXT NOT NULL,
  snapshot TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE savia_request_contract_state (
  tenant_id TEXT NOT NULL,
  flow_id TEXT NOT NULL,
  version_id TEXT,
  contract TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, flow_id)
);
--> statement-breakpoint
CREATE TABLE savia_request_contract_events (
  tenant_id TEXT NOT NULL,
  flow_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  change_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  acknowledged_at TEXT,
  PRIMARY KEY (tenant_id, flow_id, version_id)
);
--> statement-breakpoint
CREATE TABLE savia_request_provider_contract_state (
  tenant_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  contract TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, provider_id)
);
--> statement-breakpoint
CREATE TABLE savia_request_provider_contract_events (
  tenant_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  change_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  acknowledged_at TEXT,
  PRIMARY KEY (tenant_id, provider_id, created_at)
);
