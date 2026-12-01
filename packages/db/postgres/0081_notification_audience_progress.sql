ALTER TABLE savia_core.notification_events ADD COLUMN audience_complete INTEGER NOT NULL DEFAULT 0 CHECK (audience_complete IN (0, 1));
