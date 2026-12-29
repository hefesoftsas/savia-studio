CREATE TABLE savia_core.web_push_identity (
  id TEXT PRIMARY KEY NOT NULL CHECK (id='installation'),
  public_key TEXT NOT NULL,
  sealed_private_key TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE savia_core.web_push_devices (
  id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL REFERENCES savia_core.identity_principal(id) ON DELETE CASCADE,
  tenant TEXT NOT NULL,
  origin TEXT NOT NULL,
  locale TEXT NOT NULL CHECK (locale IN ('es','en','pt')),
  endpoint_hash TEXT NOT NULL UNIQUE,
  sealed_subscription TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX web_push_devices_recipient ON savia_core.web_push_devices(principal_id,tenant);
CREATE INDEX web_push_devices_origin ON savia_core.web_push_devices(principal_id,origin);
CREATE INDEX web_push_devices_created ON savia_core.web_push_devices(created_at);
CREATE TABLE savia_core.web_push_outbox (
  delivery_id TEXT NOT NULL REFERENCES savia_core.notification_deliveries(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES savia_core.web_push_devices(id) ON DELETE CASCADE,
  tenant TEXT NOT NULL,
  next_retry BIGINT NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until BIGINT NOT NULL DEFAULT 0,
  attempts BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (delivery_id,device_id)
);
CREATE INDEX web_push_outbox_due ON savia_core.web_push_outbox(next_retry,lease_until);
CREATE INDEX web_push_outbox_device ON savia_core.web_push_outbox(device_id);
CREATE INDEX web_push_outbox_lease ON savia_core.web_push_outbox(lease_token);
CREATE FUNCTION savia_core.web_push_enqueue_fn() RETURNS trigger
LANGUAGE plpgsql SET search_path = savia_core, pg_temp AS $$
BEGIN
  INSERT INTO web_push_outbox(delivery_id,device_id,tenant)
  SELECT NEW.id,s.id,s.tenant
  FROM web_push_devices s JOIN notification_events e ON e.id=NEW.event_id
  WHERE s.principal_id=NEW.recipient_id
    AND ((NEW.scope_kind='workspace' AND s.tenant=NEW.scope_id AND s.tenant<>'')
      OR (NEW.scope_kind='account' AND NEW.scope_id=NEW.recipient_id))
    AND e.created_at>=s.created_at AND NEW.created_at>=s.created_at
    AND NEW.read_at IS NULL AND NEW.archived_at IS NULL AND NEW.resolved_at IS NULL
    AND (e.expires_at IS NULL OR e.expires_at>NEW.created_at)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER web_push_enqueue AFTER INSERT ON savia_core.notification_deliveries
FOR EACH ROW EXECUTE FUNCTION savia_core.web_push_enqueue_fn();
CREATE FUNCTION savia_core.web_push_device_rebind_fn() RETURNS trigger
LANGUAGE plpgsql SET search_path = savia_core, pg_temp AS $$
BEGIN
  DELETE FROM web_push_outbox WHERE device_id=NEW.id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER web_push_device_rebind AFTER UPDATE OF tenant ON savia_core.web_push_devices
FOR EACH ROW WHEN (OLD.tenant<>NEW.tenant)
EXECUTE FUNCTION savia_core.web_push_device_rebind_fn();
CREATE FUNCTION savia_core.web_push_tenant_cleanup_fn() RETURNS trigger
LANGUAGE plpgsql SET search_path = savia_core, pg_temp AS $$
BEGIN
  DELETE FROM web_push_devices WHERE tenant='tenant:'||OLD.id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER web_push_tenant_cleanup AFTER DELETE ON savia_core.tenants
FOR EACH ROW EXECUTE FUNCTION savia_core.web_push_tenant_cleanup_fn();
CREATE FUNCTION savia_core.web_push_device_refresh_fn() RETURNS trigger
LANGUAGE plpgsql SET search_path = savia_core, pg_temp AS $$
BEGIN
  UPDATE web_push_outbox SET lease_token=NULL,lease_until=0 WHERE device_id=NEW.id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER web_push_device_refresh AFTER UPDATE OF sealed_subscription ON savia_core.web_push_devices
FOR EACH ROW WHEN (OLD.sealed_subscription<>NEW.sealed_subscription AND OLD.tenant=NEW.tenant)
EXECUTE FUNCTION savia_core.web_push_device_refresh_fn();
