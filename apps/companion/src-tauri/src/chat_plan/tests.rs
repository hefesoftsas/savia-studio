use super::*;
use serde_json::json;

pub(super) fn grant(name: &str) -> oauth::Grant {
    oauth::Grant {
        client_id: format!("oaiapp_{name}"),
        subject: format!("user-{name}"),
        email: Some(format!("{name}@example.com")),
        session: oauth::Session::Plan(oauth::Tokens {
            access: "fake-access".into(),
            refresh: "fake-refresh".into(),
            id_token: "fake-id-token".into(),
            expires_at: 1000,
            earliest_refresh_at: None,
            scopes: [
                "openid",
                "offline_access",
                "resource.invoke",
                "chatgpt.tokens.use.direct",
            ]
            .map(str::to_owned)
            .to_vec(),
        }),
    }
}

#[test]
fn identity_and_catalog_are_bound_to_the_selected_registration() {
    let mut accounts = Accounts::new();
    let host = accounts.host.clone();
    assert!(accounts.install(None, grant("alice")).unwrap());
    let first = accounts.active.clone().unwrap();
    let catalog = Catalog {
        id: first.clone(),
        models: crate::chat_catalog::go_snapshot(),
        ..Default::default()
    };
    let first_info = serde_json::to_value(accounts.info(&catalog)).unwrap();
    let exposed = first_info.to_string();
    for secret in [
        "fake-",
        "oaiapp_",
        "alice",
        "user-alice",
        "access",
        "id_token",
        "refresh_token",
        &host,
    ] {
        assert!(
            !exposed.contains(secret),
            "private identity material crossed IPC"
        );
    }
    assert_eq!(first_info["accounts"][0]["id"], first);
    assert!(first_info["live"].as_bool().unwrap());
    assert!(!accounts.install(None, grant("bob")).unwrap());
    let second = accounts.active.clone().unwrap();
    assert_ne!(first, second);
    assert!(accounts.valid());
    let second_info = serde_json::to_value(accounts.info(&catalog)).unwrap();
    assert_eq!(second_info["id"], second);
    assert_eq!(second_info["models"], json!([]));
    assert!(accounts.selected(&first).is_err());
    assert!(accounts.forget(&first).is_err());
    accounts.select(&first).unwrap();
    accounts.profile_mut(&first).unwrap().limited = true;
    assert_eq!(accounts.info(&catalog).issue, Some(LIMIT));
    accounts.clear(&first).unwrap();
    assert!(accounts.active.is_none());
    assert!(accounts.profile(&second).unwrap().tokens.is_some());
    assert!(accounts.select(&first).is_err());
    let target = accounts.sign_in_target(Some(&first)).unwrap().unwrap();
    assert_eq!(target.client_id, "oaiapp_alice");
    assert_eq!(target.subject, "user-alice");
    assert!(target.consent_hint.is_none());
    assert!(accounts.install(Some(&first), grant("bob")).is_err());
    let mut impostor = grant("alice");
    impostor.subject = "other".into();
    assert!(accounts.install(Some(&first), impostor).is_err());
    assert!(!accounts.install(Some(&first), grant("alice")).unwrap());
    assert_eq!(accounts.active.as_deref(), Some(first.as_str()));
    assert_eq!(accounts.info(&catalog).issue, Some(LIMIT));
    assert_eq!(accounts.host, host);
    accounts.clear(&second).unwrap();
    accounts.forget(&second).unwrap();
    assert!(accounts.profile(&second).is_err());
    assert!(accounts.valid());
}

#[test]
fn identity_without_consent_cannot_supply_models_or_replace_an_active_plan() {
    fn pending(name: &str) -> oauth::Grant {
        let mut grant = grant(name);
        grant.session = oauth::Session::Identity(oauth::IdentityOnly {
            id_token: "private-identity-hint".into(),
            refresh: Some("private-revocation-secret".into()),
        });
        grant
    }
    let mut accounts = Accounts::new();
    assert!(!accounts.install(None, pending("alice")).unwrap());
    let first = accounts.registrations[0].id.clone();
    assert!(accounts.active.is_none() && accounts.valid());
    assert!(accounts.select(&first).is_err());
    assert!(accounts.selected(&first).is_err());
    assert!(accounts.forget(&first).is_err());
    let info = serde_json::to_value(accounts.info(&Catalog::default())).unwrap();
    assert_eq!(info["accounts"][0]["needsConsent"], true);
    assert_eq!(info["accounts"][0]["connected"], false);
    assert_eq!(info["models"], json!([]));
    assert!(!info.to_string().contains("private-"));
    let retry = accounts.sign_in_target(Some(&first)).unwrap().unwrap();
    assert_eq!(retry.client_id, "oaiapp_alice");
    assert_eq!(*retry.consent_hint.unwrap(), "private-identity-hint");
    assert!(accounts.install(Some(&first), grant("alice")).unwrap());
    assert!(accounts.selected(&first).unwrap().identity.is_none());
    assert!(!accounts.install(None, pending("bob")).unwrap());
    assert_eq!(accounts.active.as_deref(), Some(first.as_str()));
    let second = accounts.registrations[1].id.clone();
    assert!(accounts.select(&second).is_err());
    assert!(accounts.valid());
    accounts.clear(&second).unwrap();
    assert!(accounts
        .sign_in_target(Some(&second))
        .unwrap()
        .unwrap()
        .consent_hint
        .is_none());
    accounts.forget(&second).unwrap();
    assert!(accounts.selected(&first).is_ok());
}

#[test]
fn login_cancellation_only_applies_to_the_current_attempt() {
    let plan = Plan::default();
    let first = Uuid::new_v4().to_string();
    let second = Uuid::new_v4().to_string();
    assert!(plan.begin("bad").is_err());
    let guard = plan.begin(&first).unwrap();
    assert!(plan.begin(&second).is_err());
    assert!(!plan.cancel(&second));
    assert!(plan.cancel(&first));
    assert!(!plan.cancel(&first));
    assert!(guard.cancelled.load(Ordering::Acquire));
    drop(guard);
    let next = plan.begin(&second).unwrap();
    assert!(!plan.cancel(&first));
    next.commit().unwrap();
    assert!(!plan.cancel(&second));
    drop(next);
    let third = Uuid::new_v4().to_string();
    assert!(plan.cancel(&third));
    assert!(matches!(plan.begin(&third), Err(CANCELLED)));
    assert!(plan.begin(&Uuid::new_v4().to_string()).is_ok());
}

#[test]
fn renewal_obeys_issuer_schedule_and_plan_options_fail_closed() {
    let oauth::Session::Plan(mut tokens) = grant("test").session else {
        unreachable!()
    };
    assert_eq!(due(&tokens, 879), Ok(false));
    assert_eq!(due(&tokens, 880), Ok(true));
    tokens.earliest_refresh_at = Some(980);
    assert_eq!(due(&tokens, 971), Ok(false));
    assert_eq!(due(&tokens, 980), Ok(true));
    let catalog=Catalog{models:vec![serde_json::from_value(json!({
        "id":"model", "name":"Model", "efforts":["high"], "images":false, "context":null, "output":null,
        "temperature":false, "topP":false,"stop":false,"training":false,
    })).unwrap()],..Default::default()};
    assert!(validate_request(&catalog, "model", &json!({"reasoning_effort":"high"})).is_ok());
    for key in [
        "max_tokens",
        "temperature",
        "top_p",
        "stop",
        "reasoning_effort",
    ] {
        assert_eq!(
            validate_request(&catalog, "model", &json!({(key):1})),
            Err("CHAT_OPTIONS_REJECTED")
        );
    }
    assert_eq!(
        validate_request(&catalog, "other", &json!({})),
        Err("CHAT_MODEL_UNAVAILABLE")
    );
}
