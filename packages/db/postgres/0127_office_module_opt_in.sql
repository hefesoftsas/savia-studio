CREATE VIEW savia_core.office_module_release(id, version, manifest, store_json, entry_js, sha256, size_bytes) AS
SELECT 'custom.personal-office-suite','2.0.0','{"format":"savia.extension","formatVersion":1,"id":"custom.personal-office-suite","version":"2.0.0","label":"Suite de ofimática","description":"Crea y administra documentos, hojas de cálculo y presentaciones.","labels":{"es":"Suite de ofimática","en":"Office suite","pt":"Suíte de escritório"},"descriptions":{"es":"Crea y administra documentos, hojas de cálculo y presentaciones.","en":"Create and manage documents, spreadsheets and presentations.","pt":"Crie e gerencie documentos, planilhas e apresentações."},"requires":[],"apiVersion":1}','{"format":"savia.store","formatVersion":1,"personalScreen":"office-suite"}','export function render(root){root.textContent="Suite de ofimática";}' || chr(10),'37132bd634325637aa05aef8af3411b9c7d2d2948f22caaf5f5eba873d386767',135813;
--> statement-breakpoint
CREATE OR REPLACE VIEW savia_core.personal_screen_defaults(id, version, manifest, store_json, entry_js, sha256, size_bytes) AS
SELECT * FROM savia_core.workspace_module_release_v2 UNION ALL SELECT * FROM savia_core.office_module_release;
--> statement-breakpoint
INSERT INTO savia_core.plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes)
SELECT 'tenant:' || t.id,p.id,p.version,p.manifest,p.store_json,p.entry_js,p.sha256,p.size_bytes
FROM savia_core.tenants t CROSS JOIN savia_core.office_module_release p WHERE t.kind='commercial' AND t.purge_token IS NULL
ON CONFLICT (tenant_id,id,version) DO NOTHING;
--> statement-breakpoint
INSERT INTO savia_core.studio_extension_installations(tenant_id,id,version,manifest,enabled)
SELECT 'tenant:' || t.id,p.id,p.version,p.manifest,0
FROM savia_core.tenants t CROSS JOIN savia_core.office_module_release p WHERE t.kind='commercial' AND t.purge_token IS NULL
  AND EXISTS (SELECT 1 FROM savia_core.plugin_store_artifacts a
    WHERE a.tenant_id='tenant:' || t.id AND a.id=p.id AND a.version=p.version AND a.sha256=p.sha256)
ON CONFLICT (tenant_id,id) DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION savia_core.install_personal_screens() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO savia_core.plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes)
  SELECT 'tenant:' || NEW.id,p.id,p.version,p.manifest,p.store_json,p.entry_js,p.sha256,p.size_bytes
  FROM savia_core.personal_screen_defaults p WHERE TRUE
  ON CONFLICT (tenant_id,id,version) DO NOTHING;
  INSERT INTO savia_core.studio_extension_installations(tenant_id,id,version,manifest,enabled)
  SELECT 'tenant:' || NEW.id,p.id,p.version,p.manifest,0
  FROM savia_core.personal_screen_defaults p WHERE TRUE
    AND EXISTS (SELECT 1 FROM savia_core.plugin_store_artifacts a
      WHERE a.tenant_id='tenant:' || NEW.id AND a.id=p.id AND a.version=p.version AND a.sha256=p.sha256)
  ON CONFLICT (tenant_id,id) DO NOTHING;
  RETURN NEW;
END;
$$;
