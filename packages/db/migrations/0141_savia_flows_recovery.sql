-- Keep delivered history out of tenant-scoped diagnostics and cursor scans.
CREATE INDEX savia_flows_collection_events_diagnostics
  ON savia_flows_collection_event_outbox(tenant_id, status, created_at, id)
  WHERE status='pending' OR status='failed';
--> statement-breakpoint
-- A separate audit survives normal cleanup of delivered events. The primary
-- key makes the operator claim permanent even when the bridge response is lost.
CREATE TABLE savia_flows_collection_recoveries (
  event_id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  operator_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 12 AND 500),
  outcome TEXT NOT NULL CHECK (outcome IN ('started','blocked','unconfirmed','delivered')),
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
