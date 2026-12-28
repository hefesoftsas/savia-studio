use super::*;
use serde_json::json;
use std::cell::RefCell;

#[derive(Default)]
struct FakeVault {
    saved: RefCell<HashMap<ProviderKind, String>>,
    fails: bool,
}
impl Vault for FakeVault {
    fn load(&self, kind: ProviderKind) -> Result<Option<SavedConnection>, &'static str> {
        if self.fails {
            return Err(STORAGE);
        }
        self.saved
            .borrow()
            .get(&kind)
            .map(|value| decode(value, kind))
            .transpose()
    }
    fn remember(&self, value: &SavedConnection) -> Result<(), &'static str> {
        if self.fails {
            return Err(STORAGE);
        }
        self.saved
            .borrow_mut()
            .insert(value.kind, serde_json::to_string(value).unwrap());
        Ok(())
    }
    fn forget(&self, kind: ProviderKind) -> Result<(), &'static str> {
        if self.fails {
            return Err(STORAGE);
        }
        self.saved.borrow_mut().remove(&kind);
        Ok(())
    }
}

fn credential(kind: ProviderKind) -> Arc<SavedConnection> {
    Arc::new(SavedConnection {
        kind,
        key: "synthetic-token".into(),
        base: if kind == ProviderKind::Compatible {
            Some("https://chat.example.org/api/v1".into())
        } else {
            None
        },
    })
}

#[test]
fn never_reuses_credentials_for_another_service_or_redirects_fixed_endpoints() {
    for kind in KINDS {
        let saved = credential(kind);
        let value = serde_json::to_string(&*saved).unwrap();
        for other in KINDS {
            assert_eq!(
                decode(&value, other).is_ok(),
                kind == other && kind != ProviderKind::Go
            );
        }
    }
    for key in ["", "fake\nheader", "indirect token", "paste token", "   "] {
        let saved = SavedConnection {
            kind: ProviderKind::OpenAi,
            key: key.to_owned(),
            base: None,
        };
        assert_eq!(saved.check(saved.kind), Err(INVALID));
    }
    let malformed =
        json!({"kind":"openai","base":"https://wrong.example.org/v1","key":"synthetic"});
    assert!(decode(&malformed.to_string(), ProviderKind::OpenAi).is_err());
}

#[test]
fn session_connection_never_writes_the_vault_or_serializes_its_key() {
    let kind = ProviderKind::OpenRouter;
    let vault = FakeVault::default();
    let mut slot = Slot::restore(kind, &vault).unwrap();
    assert!(slot
        .install(credential(kind), vec![], true, 0, &vault)
        .is_err());
    assert!(slot.session.is_none());
    let data = slot
        .install(credential(kind), go_snapshot(), false, 0, &vault)
        .unwrap();
    assert!(data.connected && data.live && !data.remembered);
    let encoded = serde_json::to_string(&data).unwrap();
    assert!(!encoded.contains("synthetic-token"));
    assert!(vault.saved.borrow().is_empty());
    assert!(slot.disconnect(kind, "another", &vault).is_err());
    assert!(slot.session.is_some());
    assert!(
        !slot
            .disconnect(kind, "openrouter", &vault)
            .unwrap()
            .connected
    );
    assert!(vault.saved.borrow().is_empty());
}

#[test]
fn remembered_connections_restore_only_the_key_and_revalidate_the_catalog() {
    let vault = FakeVault::default();
    let kind = ProviderKind::Compatible;
    let mut before = Slot::default();
    let info = before
        .install(credential(kind), go_snapshot(), true, 0, &vault)
        .unwrap();
    assert!(info.remembered && info.connected && info.id.starts_with("compatible-"));
    let mut restored = Slot::restore(kind, &vault).unwrap();
    assert_eq!(restored.id(kind), info.id);
    assert!(restored.models.is_empty() && !restored.live && restored.remembered);
    assert!(Slot::restore(ProviderKind::OpenAi, &vault)
        .unwrap()
        .session
        .is_none());
    assert!(restored.disconnect(kind, &info.id, &vault).is_ok());
    assert!(vault.saved.borrow().is_empty());
    assert_eq!(restored.update(0, Ok(go_snapshot())), Err(CHANGED));
    assert!(restored.models.is_empty() && restored.session.is_none());
}

#[test]
fn outages_preserve_the_catalog_but_revocation_and_empty_lists_invalidate_it() {
    let kind = ProviderKind::OpenRouter;
    let mut slot = Slot::default();
    slot.install(
        credential(kind),
        go_snapshot(),
        false,
        0,
        &FakeVault::default(),
    )
    .unwrap();
    let epoch = slot.epoch;
    assert_eq!(
        slot.update(epoch, Err("CHAT_CATALOG_UNAVAILABLE")),
        Err("CHAT_CATALOG_UNAVAILABLE")
    );
    assert!(!slot.models.is_empty());
    assert_eq!(
        slot.update(epoch, Err("CHAT_ACCESS_DENIED")),
        Err("CHAT_ACCESS_DENIED")
    );
    assert!(slot.models.is_empty() && !slot.live && slot.session.is_some());
    assert_eq!(slot.update(epoch, Ok(go_snapshot())), Err(CHANGED));
    slot.update(slot.epoch, Ok(go_snapshot())).unwrap();
    assert!(slot.live);
    assert_eq!(
        slot.update(slot.epoch, Ok(vec![])),
        Err("CHAT_CATALOG_EMPTY")
    );
    assert!(slot.models.is_empty() && !slot.live);
}

#[test]
fn stale_connections_and_storage_failures_cannot_silently_replace_a_key() {
    let vault = FakeVault::default();
    let failed = FakeVault {
        fails: true,
        ..FakeVault::default()
    };
    let kind = ProviderKind::Anthropic;
    let mut slot = Slot::default();
    assert!(slot
        .install(credential(kind), go_snapshot(), true, 0, &failed)
        .is_err());
    assert!(slot.session.is_none() && slot.epoch == 0);
    slot.install(credential(kind), go_snapshot(), true, 0, &vault)
        .unwrap();
    assert!(slot
        .install(credential(kind), go_snapshot(), false, 0, &vault)
        .is_err());
    assert!(slot.disconnect(kind, kind.id(), &failed).is_err());
    assert!(slot.session.is_some() && slot.remembered);
    assert!(slot.disconnect(kind, kind.id(), &vault).is_ok());
    assert!(slot
        .install(credential(kind), go_snapshot(), false, 0, &vault)
        .is_err());
    assert!(slot.session.is_none());
    let go = Slot::restore(ProviderKind::Go, &failed).unwrap();
    assert!(!go.models.is_empty() && go.info(ProviderKind::Go, true).connected);
}

#[test]
fn catalog_filter_rejects_unknown_models_training_without_consent_and_wrong_modalities() {
    let data = go_snapshot();
    let normal = json!({"messages":[{"role":"user","content":"hi"}]});
    assert_eq!(
        validate_model(&data, "nonexistent", &normal, true),
        Err(MODEL)
    );
    let trainer = data.iter().find(|m| m.training).unwrap();
    assert_eq!(
        validate_model(&data, &trainer.id, &normal, false),
        Err(TRAINING)
    );
    assert!(validate_model(&data, &trainer.id, &normal, true).is_ok());
    let plain = data.iter().find(|m| !m.images && !m.training).unwrap();
    let image = json!({"messages":[{"role":"user","content":[{"type":"image_url"}]}]});
    assert_eq!(
        validate_model(&data, &plain.id, &image, false),
        Err("CHAT_IMAGE_UNSUPPORTED")
    );
    let no_temp = data.iter().find(|m| !m.temperature && !m.training).unwrap();
    assert_eq!(
        validate_model(&data, &no_temp.id, &json!({"temperature":0.2}), false),
        Err(OPTIONS)
    );
    assert_eq!(
        validate_model(
            &data,
            &plain.id,
            &json!({"reasoning_effort":"invented"}),
            false
        ),
        Err(OPTIONS)
    );
    assert!(validate_model(
        &data,
        "muse-ember-1.1",
        &json!({"reasoning_effort":"minimal"}),
        false
    )
    .is_ok());
}

#[test]
fn native_routing_is_bound_to_the_provider_catalog_not_just_model_name() {
    let state = ChatProviders::default();
    let kind = ProviderKind::OpenAi;
    let mut slot = Slot::default();
    let mut models = go_snapshot();
    models[0].id = "some-external-model".into();
    slot.install(credential(kind), models, false, 0, &FakeVault::default())
        .unwrap();
    state.slots.lock().unwrap().insert(kind, slot);
    tauri::async_runtime::block_on(async {
        let r = json!({});
        assert!(matches!(
            state
                .target("openai", "some-external-model", &r, false, false)
                .await,
            Ok(ChatTarget::OpenAi(_))
        ));
        assert!(matches!(
            state
                .target(GO, "some-external-model", &r, false, false)
                .await,
            Err(MODEL)
        ));
        assert!(matches!(
            state
                .target("anthropic", "some-external-model", &r, false, false)
                .await,
            Err(MISSING)
        ));
        assert!(matches!(
            state.target(GO, "gpt-6-luna", &r, false, false).await,
            Ok(ChatTarget::OpenCodeGo)
        ));
    });
}

#[test]
fn tool_capability_is_enforced_when_explicitly_unavailable() {
    let mut models = go_snapshot();
    let id = models[0].id.clone();
    models[0].tools = Some(false);
    assert_eq!(
        validate_tools(&models, &id, true),
        Err("CHAT_AGENT_UNSUPPORTED")
    );
    assert!(validate_tools(&models, &id, false).is_ok());
    models[0].tools = None;
    assert!(validate_tools(&models, &id, true).is_ok());
}
