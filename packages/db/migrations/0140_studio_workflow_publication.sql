-- A schema publication archives each record under the active schema version
-- before rewriting it. The schema advances in the same transaction, so the
-- archive no longer matches the next ordinary edit. Match Savia Flows here.
DROP TRIGGER workflow_record_updated;
--> statement-breakpoint
CREATE TRIGGER workflow_record_updated AFTER UPDATE OF data ON "studio_records"
 WHEN NEW.deleted_at IS NULL AND OLD.deleted_at IS NULL AND NEW.data<>OLD.data AND EXISTS (
 SELECT 1 FROM workflows w JOIN workflow_versions v ON v.workspace_id=w.workspace_id AND v.id=w.published_version
 WHERE w.workspace_id=NEW.tenant_id AND w.enabled=1 AND json_extract(v.definition,'$.trigger.type') IN ('updated','created_or_updated')
 AND json_extract(v.definition,'$.trigger.collection')=NEW.object_name)
 AND NOT EXISTS (
   SELECT 1 FROM studio_schema_data archived
   JOIN studio_objects active_schema
     ON active_schema.tenant_id=archived.tenant_id
    AND active_schema.name=archived.object_name
   WHERE archived.tenant_id=NEW.tenant_id
     AND archived.object_name=NEW.object_name
     AND archived.record_id=NEW.id
     AND archived.version=active_schema.version
 )
 BEGIN
 INSERT INTO workflow_events(workspace_id,collection,kind,before_state,after_state,depth,cause)
 SELECT NEW.tenant_id,NEW.object_name,'updated',
 json_set(OLD.data,'$.id',OLD.id,'$._version',OLD.version,'$.created_at',OLD.created_at,'$.updated_at',OLD.updated_at),
 json_set(NEW.data,'$.id',NEW.id,'$._version',NEW.version,'$.created_at',NEW.created_at,'$.updated_at',NEW.updated_at),
 COALESCE(c.depth,0),c.cause FROM (SELECT 1) LEFT JOIN workflow_write_context c ON c.workspace_id=NEW.tenant_id AND c.record_id=NEW.id;
END;
