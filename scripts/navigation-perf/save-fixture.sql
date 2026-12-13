-- Only for a disposable local D1 database with test tenant 18.
INSERT INTO studio_objects(tenant_id, name, label, config)
VALUES ('tenant:18', 'aa_perf_save', 'Performance save probe',
  '{"version":2,"fields":{"name":{"type":"Textbox","label":"Probe name"}},"fieldOrder":["name"]}');
INSERT INTO studio_records(id,tenant_id,object_name,data,created_at,updated_at)
VALUES ('perf-save-row','tenant:18','aa_perf_save','{"name":"Performance probe 0"}',datetime('now'),datetime('now'));
