-- Match the guarded presentation publication in the SQLite migration.
CREATE OR REPLACE FUNCTION savia_core.access_object_changed_fn() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'savia_core', 'pg_catalog'
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM studio_schema_versions previous
    JOIN studio_schema_versions published
      ON published.tenant_id = previous.tenant_id
     AND published.object_name = previous.object_name
     AND published.version = previous.version + 1
    WHERE previous.tenant_id = OLD.tenant_id AND previous.object_name = OLD.name
      AND previous.version = OLD.version
      AND published.tenant_id = NEW.tenant_id AND published.object_name = NEW.name
      AND published.version = NEW.version AND NEW.created_at = OLD.created_at
      AND published.definition::jsonb -> 'presentationOnly' = 'true'::jsonb
      AND published.definition::jsonb ->> 'created_at' = NEW.created_at
      AND published.definition::jsonb ->> 'name' = NEW.name
      AND published.definition::jsonb -> 'version' = to_jsonb(NEW.version)
      AND published.definition::jsonb -> 'config' = NEW.config::jsonb
      AND previous.definition::jsonb -> 'config' = OLD.config::jsonb
  ) THEN
    UPDATE access_revisions SET revision = revision + 1 WHERE scope = NEW.tenant_id;
  END IF;
  RETURN NEW;
END $$;
