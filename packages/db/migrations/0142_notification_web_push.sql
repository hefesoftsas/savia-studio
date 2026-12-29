CREATE TABLE web_push_identity (
  id TEXT PRIMARY KEY NOT NULL CHECK (id='installation'),
  public_key TEXT NOT NULL,
  sealed_private_key TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE TABLE web_push_devices (
  id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL REFERENCES identity_principal(id) ON DELETE CASCADE,
  tenant TEXT NOT NULL,
  origin TEXT NOT NULL,
  locale TEXT NOT NULL CHECK (locale IN ('es','en','pt')),
  endpoint_hash TEXT NOT NULL UNIQUE,
  sealed_subscription TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
--> statement-breakpoint
CREATE INDEX web_push_devices_recipient ON web_push_devices(principal_id,tenant);
--> statement-breakpoint
CREATE INDEX web_push_devices_origin ON web_push_devices(principal_id,origin);
--> statement-breakpoint
CREATE INDEX web_push_devices_created ON web_push_devices(created_at);
--> statement-breakpoint
CREATE TABLE web_push_outbox (
  delivery_id TEXT NOT NULL REFERENCES notification_deliveries(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES web_push_devices(id) ON DELETE CASCADE,
  tenant TEXT NOT NULL,
  next_retry BIGINT NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until BIGINT NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (delivery_id,device_id)
);
--> statement-breakpoint
CREATE INDEX web_push_outbox_due ON web_push_outbox(next_retry,lease_until);
--> statement-breakpoint
CREATE INDEX web_push_outbox_device ON web_push_outbox(device_id);
--> statement-breakpoint
CREATE INDEX web_push_outbox_lease ON web_push_outbox(lease_token);
--> statement-breakpoint
CREATE TRIGGER web_push_enqueue AFTER INSERT ON notification_deliveries
BEGIN
  INSERT OR IGNORE INTO web_push_outbox(delivery_id,device_id,tenant)
  SELECT NEW.id,s.id,s.tenant
  FROM web_push_devices s JOIN notification_events e ON e.id=NEW.event_id
  WHERE s.principal_id=NEW.recipient_id
    AND ((NEW.scope_kind='workspace' AND s.tenant=NEW.scope_id AND s.tenant<>'')
      OR (NEW.scope_kind='account' AND NEW.scope_id=NEW.recipient_id))
    AND e.created_at>=s.created_at AND NEW.created_at>=s.created_at
    AND NEW.read_at IS NULL AND NEW.archived_at IS NULL AND NEW.resolved_at IS NULL
    AND (e.expires_at IS NULL OR e.expires_at>NEW.created_at);
END;
--> statement-breakpoint
CREATE TRIGGER web_push_device_rebind AFTER UPDATE OF tenant ON web_push_devices
WHEN OLD.tenant<>NEW.tenant
BEGIN
  DELETE FROM web_push_outbox WHERE device_id=NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER web_push_tenant_cleanup AFTER DELETE ON tenants
BEGIN
  DELETE FROM web_push_devices WHERE tenant='tenant:'||OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER web_push_device_refresh AFTER UPDATE OF sealed_subscription ON web_push_devices
WHEN OLD.sealed_subscription<>NEW.sealed_subscription AND OLD.tenant=NEW.tenant
BEGIN
  UPDATE web_push_outbox SET lease_token=NULL,lease_until=0 WHERE device_id=NEW.id;
END;
