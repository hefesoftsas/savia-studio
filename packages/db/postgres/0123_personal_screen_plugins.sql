-- Snapshot of the four v1 Store ZIPs. Only provisioning reads this view.
-- Explicit disable and deletion remain authoritative after the initial install.
CREATE VIEW savia_core.personal_screen_defaults(id, version, manifest, store_json, entry_js, sha256, size_bytes) AS
  SELECT 'custom.personal-bookings', '1.0.0', '{"format":"savia.extension","formatVersion":1,"id":"custom.personal-bookings","version":"1.0.0","label":"Mis citas","description":"Acceso personal a Mis citas, gestionado por Savia.","labels":{"es":"Mis citas","en":"My bookings","pt":"Minhas reservas"},"descriptions":{"es":"Acceso personal a Mis citas, gestionado por Savia.","en":"Personal access to My bookings, managed by Savia.","pt":"Acesso pessoal às minhas reservas, gerenciado pelo Savia."},"requires":[],"apiVersion":1}', '{"format":"savia.store","formatVersion":1,"personalScreen":"bookings"}', 'function t(e){e.textContent="My bookings are provided by the Savia host."}export{t as render};' || chr(10), '8a8f9b346dba65a8859a57e46df6c14650792415076bc7a7ef14b1140950d65e', 1031
  UNION ALL
  SELECT 'custom.personal-companion-recordings', '1.0.0', '{"format":"savia.extension","formatVersion":1,"id":"custom.personal-companion-recordings","version":"1.0.0","label":"Grabaciones","description":"Acceso personal a Grabaciones, gestionado por Savia.","labels":{"es":"Grabaciones","en":"Recordings","pt":"Gravações"},"descriptions":{"es":"Acceso personal a Grabaciones, gestionado por Savia.","en":"Personal access to Recordings, managed by Savia.","pt":"Acesso pessoal às gravações, gerenciado pelo Savia."},"requires":[],"apiVersion":1}', '{"format":"savia.store","formatVersion":1,"personalScreen":"companion-recordings"}', 'function t(e){e.textContent="Recordings are provided by the Savia host."}export{t as render};' || chr(10), '77aa0d3344d4af07881e9fd0ea7da58f32c1b931d45c0efc3240b66c13b6b2cf', 1052
  UNION ALL
  SELECT 'custom.personal-my-day', '1.0.0', '{"format":"savia.extension","formatVersion":1,"id":"custom.personal-my-day","version":"1.0.0","label":"Mi día","description":"Acceso personal a Mi día, gestionado por Savia.","labels":{"es":"Mi día","en":"My Day","pt":"Meu dia"},"descriptions":{"es":"Acceso personal a Mi día, gestionado por Savia.","en":"Personal access to My Day, managed by Savia.","pt":"Acesso pessoal ao Meu dia, gerenciado pelo Savia."},"requires":[],"apiVersion":1}', '{"format":"savia.store","formatVersion":1,"personalScreen":"my-day"}', 'function e(t){t.textContent="My Day is provided by the Savia host."}export{e as render};' || chr(10), 'db6bd6de8b3d4fd4b9a8b682d12701d958ce29894258eb2072addacb2801ce44', 986
  UNION ALL
  SELECT 'custom.personal-pages', '1.0.0', '{"format":"savia.extension","formatVersion":1,"id":"custom.personal-pages","version":"1.0.0","label":"Mis páginas","description":"Acceso personal a Mis páginas, gestionado por Savia.","labels":{"es":"Mis páginas","en":"My pages","pt":"Minhas páginas"},"descriptions":{"es":"Acceso personal a Mis páginas, gestionado por Savia.","en":"Personal access to My pages, managed by Savia.","pt":"Acesso pessoal às minhas páginas, gerenciado pelo Savia."},"requires":[],"apiVersion":1}', '{"format":"savia.store","formatVersion":1,"personalScreen":"pages"}', 'function t(e){e.textContent="My pages are provided by the Savia host."}export{t as render};' || chr(10), '9b86c2251319306f294be0a452fc4455a80ee541878a2f98d7e61fbf4e9568b7', 1028;

INSERT INTO savia_core.plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes)
SELECT 'tenant:' || t.id,p.id,p.version,p.manifest,p.store_json,p.entry_js,p.sha256,p.size_bytes
FROM savia_core.tenants t CROSS JOIN savia_core.personal_screen_defaults p WHERE t.kind='commercial' AND t.purge_token IS NULL
ON CONFLICT (tenant_id,id,version) DO NOTHING;

INSERT INTO savia_core.studio_extension_installations(tenant_id,id,version,manifest,enabled)
SELECT 'tenant:' || t.id,p.id,p.version,p.manifest,1
FROM savia_core.tenants t CROSS JOIN savia_core.personal_screen_defaults p WHERE t.kind='commercial' AND t.purge_token IS NULL
  AND EXISTS (SELECT 1 FROM savia_core.plugin_store_artifacts a
    WHERE a.tenant_id='tenant:' || t.id AND a.id=p.id AND a.version=p.version AND a.sha256=p.sha256)
ON CONFLICT (tenant_id,id) DO NOTHING;

CREATE FUNCTION savia_core.install_personal_screens() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO savia_core.plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes)
  SELECT 'tenant:' || NEW.id,p.id,p.version,p.manifest,p.store_json,p.entry_js,p.sha256,p.size_bytes
  FROM savia_core.personal_screen_defaults p WHERE TRUE
  ON CONFLICT (tenant_id,id,version) DO NOTHING;
  INSERT INTO savia_core.studio_extension_installations(tenant_id,id,version,manifest,enabled)
  SELECT 'tenant:' || NEW.id,p.id,p.version,p.manifest,1
  FROM savia_core.personal_screen_defaults p WHERE TRUE
    AND EXISTS (SELECT 1 FROM savia_core.plugin_store_artifacts a
      WHERE a.tenant_id='tenant:' || NEW.id AND a.id=p.id AND a.version=p.version AND a.sha256=p.sha256)
  ON CONFLICT (tenant_id,id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER install_personal_screens AFTER INSERT ON savia_core.tenants
FOR EACH ROW WHEN (NEW.kind='commercial') EXECUTE FUNCTION savia_core.install_personal_screens();

CREATE FUNCTION savia_core.remove_personal_screen_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM savia_core.studio_extension_installations
    WHERE tenant_id='tenant:' || OLD.id AND (id,version,manifest) IN
      (SELECT id,version,manifest FROM savia_core.personal_screen_defaults);
  DELETE FROM savia_core.plugin_store_artifacts
    WHERE tenant_id='tenant:' || OLD.id AND (id,version,sha256) IN
      (SELECT id,version,sha256 FROM savia_core.personal_screen_defaults);
  RETURN OLD;
END;
$$;

CREATE TRIGGER remove_personal_screen_defaults AFTER DELETE ON savia_core.tenants
FOR EACH ROW WHEN (OLD.kind='commercial') EXECUTE FUNCTION savia_core.remove_personal_screen_defaults();
