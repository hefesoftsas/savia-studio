-- Upgrade matched first-party snapshots without changing activation or user data.
CREATE VIEW savia_core.workspace_module_release_v2(id, version, manifest, store_json, entry_js, sha256, size_bytes) AS
  SELECT 'custom.personal-bookings', '2.0.0', '{"format":"savia.extension","formatVersion":1,"id":"custom.personal-bookings","version":"2.0.0","label":"Mis citas","description":"Acceso personal a Mis citas, gestionado por Savia.","labels":{"es":"Mis citas","en":"My bookings","pt":"Minhas reservas"},"descriptions":{"es":"Acceso personal a Mis citas, gestionado por Savia.","en":"Personal access to My bookings, managed by Savia.","pt":"Acesso pessoal às minhas reservas, gerenciado pelo Savia."},"requires":[],"apiVersion":1}', '{"format":"savia.store","formatVersion":1,"personalScreen":"bookings"}', 'export function render(root){root.textContent="Mis citas";}' || chr(10), 'e630774d5bfe0f9453dbc507e49b471002e284db6da220c8315fe3f79330b6aa', 290078
  UNION ALL
  SELECT 'custom.personal-companion-recordings', '2.0.0', '{"format":"savia.extension","formatVersion":1,"id":"custom.personal-companion-recordings","version":"2.0.0","label":"Grabaciones","description":"Acceso personal a Grabaciones, gestionado por Savia.","labels":{"es":"Grabaciones","en":"Recordings","pt":"Gravações"},"descriptions":{"es":"Acceso personal a Grabaciones, gestionado por Savia.","en":"Personal access to Recordings, managed by Savia.","pt":"Acesso pessoal às gravações, gerenciado pelo Savia."},"requires":[],"apiVersion":1}', '{"format":"savia.store","formatVersion":1,"personalScreen":"companion-recordings"}', 'export function render(root){root.textContent="Grabaciones";}' || chr(10), '023255d8f6e629297bbea9769578944708b3596050c58f0e81b0670c6b0a425b', 185778
  UNION ALL
  SELECT 'custom.personal-my-day', '2.0.0', '{"format":"savia.extension","formatVersion":1,"id":"custom.personal-my-day","version":"2.0.0","label":"Mi día","description":"Acceso personal a Mi día, gestionado por Savia.","labels":{"es":"Mi día","en":"My Day","pt":"Meu dia"},"descriptions":{"es":"Acceso personal a Mi día, gestionado por Savia.","en":"Personal access to My Day, managed by Savia.","pt":"Acesso pessoal ao Meu dia, gerenciado pelo Savia."},"requires":[],"apiVersion":1}', '{"format":"savia.store","formatVersion":1,"personalScreen":"my-day"}', 'export function render(root){root.textContent="Mi día";}' || chr(10), '4a3e55620b8dd3a1e6fc09bcbe50b620de85202672737d1b19de68193cb3dceb', 984466
  UNION ALL
  SELECT 'custom.personal-pages', '2.0.0', '{"format":"savia.extension","formatVersion":1,"id":"custom.personal-pages","version":"2.0.0","label":"Mis páginas","description":"Acceso personal a Mis páginas, gestionado por Savia.","labels":{"es":"Mis páginas","en":"My pages","pt":"Minhas páginas"},"descriptions":{"es":"Acceso personal a Mis páginas, gestionado por Savia.","en":"Personal access to My pages, managed by Savia.","pt":"Acesso pessoal às minhas páginas, gerenciado pelo Savia."},"requires":[],"apiVersion":1}', '{"format":"savia.store","formatVersion":1,"personalScreen":"pages"}', 'export function render(root){root.textContent="Mis páginas";}' || chr(10), '07db24d462879129991fe84ff36c9274a9ca67d62a05e83a41e4310bc9d819f4', 1645663;

CREATE VIEW savia_core.workspace_module_upgrades AS
SELECT i.tenant_id,i.id,v.version,v.manifest,v.entry_js,v.store_json,v.sha256,v.size_bytes
FROM savia_core.studio_extension_installations i
JOIN savia_core.personal_screen_defaults p ON p.id=i.id AND p.version=i.version AND p.manifest=i.manifest
JOIN savia_core.plugin_store_artifacts a ON a.tenant_id=i.tenant_id AND a.id=i.id AND a.version=i.version AND a.sha256=p.sha256
JOIN savia_core.workspace_module_release_v2 v ON v.id=i.id
JOIN savia_core.tenants t ON 'tenant:' || t.id=i.tenant_id AND t.kind='commercial' AND t.purge_token IS NULL
WHERE NOT EXISTS (SELECT 1 FROM savia_core.plugin_store_artifacts other
 WHERE other.tenant_id=i.tenant_id AND other.id=i.id AND other.version=v.version);

INSERT INTO savia_core.plugin_store_artifacts(tenant_id,id,version,manifest,entry_js,store_json,sha256,size_bytes)
SELECT tenant_id,id,version,manifest,entry_js,store_json,sha256,size_bytes FROM savia_core.workspace_module_upgrades;

DROP VIEW savia_core.workspace_module_upgrades;

UPDATE savia_core.studio_extension_installations AS i
SET version=v.version,manifest=v.manifest
FROM savia_core.workspace_module_release_v2 v, savia_core.personal_screen_defaults p
WHERE i.id=v.id AND i.id=p.id AND i.version=p.version AND i.manifest=p.manifest
 AND EXISTS (SELECT 1 FROM savia_core.tenants t WHERE 'tenant:'||t.id=i.tenant_id AND t.kind='commercial' AND t.purge_token IS NULL)
 AND EXISTS (SELECT 1 FROM savia_core.plugin_store_artifacts a WHERE a.tenant_id=i.tenant_id AND a.id=i.id AND a.version=p.version AND a.sha256=p.sha256)
 AND EXISTS (SELECT 1 FROM savia_core.plugin_store_artifacts a WHERE a.tenant_id=i.tenant_id AND a.id=i.id AND a.version=v.version AND a.sha256=v.sha256);

DELETE FROM savia_core.plugin_store_artifacts AS a WHERE EXISTS (
 SELECT 1 FROM savia_core.personal_screen_defaults p JOIN savia_core.workspace_module_release_v2 v ON v.id=p.id
 JOIN savia_core.studio_extension_installations i ON i.tenant_id=a.tenant_id AND i.id=v.id AND i.version=v.version AND i.manifest=v.manifest
 WHERE p.id=a.id AND p.version=a.version AND p.sha256=a.sha256
 AND EXISTS (SELECT 1 FROM savia_core.plugin_store_artifacts b WHERE b.tenant_id=i.tenant_id AND b.id=i.id AND b.version=v.version AND b.sha256=v.sha256)
);

CREATE OR REPLACE VIEW savia_core.personal_screen_defaults(id, version, manifest, store_json, entry_js, sha256, size_bytes) AS SELECT * FROM savia_core.workspace_module_release_v2;
