DO $migration$
DECLARE
  function_definition text;
BEGIN
  SELECT pg_get_functiondef(
    'savia_core.savia_flows_capture_collection_event()'::regprocedure
  ) INTO function_definition;
  IF function_definition ~ 'studio_objects current_schema[[:space:]]' THEN
    function_definition := replace(function_definition, 'current_schema', 'active_schema');
  ELSIF function_definition !~ 'studio_objects (active_schema|object_schema)[[:space:]]' THEN
    RAISE EXCEPTION 'Unexpected Savia Flows collection trigger definition.';
  END IF;
  EXECUTE function_definition;
END;
$migration$;
