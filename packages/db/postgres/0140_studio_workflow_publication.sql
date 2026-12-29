-- A schema publication archives each record under the active schema version
-- before rewriting it. The schema advances in the same transaction, so the
-- archive no longer matches the next ordinary edit. Match Savia Flows here.
CREATE OR REPLACE FUNCTION savia_core.workflow_record_write_fn() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'savia_core', 'pg_catalog'
    AS $$
DECLARE event_kind text := CASE WHEN TG_OP='INSERT' THEN 'created' ELSE 'updated' END;
BEGIN
 IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (OLD.deleted_at IS NOT NULL OR NEW.data=OLD.data) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM workflows w JOIN workflow_versions v ON v.workspace_id=w.workspace_id AND v.id=w.published_version
 WHERE w.workspace_id=NEW.tenant_id AND w.enabled=1 AND v.definition::jsonb #>> '{trigger,type}' IN (event_kind,'created_or_updated') AND v.definition::jsonb #>> '{trigger,collection}'=NEW.object_name) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND EXISTS (
   SELECT 1 FROM savia_core.studio_schema_data archived
   JOIN savia_core.studio_objects active_schema
     ON active_schema.tenant_id=archived.tenant_id
    AND active_schema.name=archived.object_name
   WHERE archived.tenant_id=NEW.tenant_id
     AND archived.object_name=NEW.object_name
     AND archived.record_id=NEW.id
     AND archived.version=active_schema.version
 ) THEN RETURN NEW; END IF;
 INSERT INTO workflow_events(workspace_id,collection,kind,before_state,after_state,depth,cause)
 SELECT NEW.tenant_id,NEW.object_name,event_kind,
 CASE WHEN TG_OP='INSERT' THEN '{}' ELSE (OLD.data::jsonb || jsonb_build_object('id',OLD.id,'_version',OLD.version,'created_at',OLD.created_at,'updated_at',OLD.updated_at))::text END,
 (NEW.data::jsonb || jsonb_build_object('id',NEW.id,'_version',NEW.version,'created_at',NEW.created_at,'updated_at',NEW.updated_at))::text,
 COALESCE(c.depth,0),c.cause FROM (SELECT 1) dummy LEFT JOIN workflow_write_context c ON c.workspace_id=NEW.tenant_id AND c.record_id=NEW.id;
 RETURN NEW;
END $$;
