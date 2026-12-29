-- Only a matching pair of server-published schema versions may preserve the
-- access revision. Unversioned edits and older publishers still invalidate it.
DROP TRIGGER access_object_changed;
--> statement-breakpoint
CREATE TRIGGER access_object_changed AFTER UPDATE OF config ON studio_objects
WHEN NOT EXISTS (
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
    AND json_type(published.definition, '$.presentationOnly') = 'true'
    AND json_extract(published.definition, '$.created_at') = NEW.created_at
    AND json_extract(published.definition, '$.name') = NEW.name
    AND json_extract(published.definition, '$.version') = NEW.version
    AND json_extract(published.definition, '$.config') = json(NEW.config)
    AND json_extract(previous.definition, '$.config') = json(OLD.config)
)
BEGIN
  UPDATE access_revisions SET revision = revision + 1 WHERE scope = NEW.tenant_id;
END;
