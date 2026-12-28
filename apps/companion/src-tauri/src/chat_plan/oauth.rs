//! Native, public-client ChatGPT plan authorization. All network destinations
//! are fixed or checked against the production OpenID discovery document.
#[path = "oauth/callback.rs"]
mod callback;
#[path = "oauth/jwt.rs"]
mod jwt;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{redirect::Policy, Client, Response, StatusCode};
use ring::{
    digest,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::net::TcpListener;
use url::Url;
use zeroize::{Zeroize, Zeroizing};

const CANCELLED: &str = "CHAT_PLAN_CANCELLED";
const EXPIRED: &str = "CHAT_PLAN_EXPIRED";
const DENIED: &str = "CHAT_PLAN_DENIED";
const SCOPE: &str = "CHAT_PLAN_SCOPE";
const INVALID: &str = "CHAT_PLAN_INVALID";
const REAUTH: &str = "CHAT_PLAN_REAUTH";
const UNAVAILABLE: &str = "CHAT_PLAN_UNAVAILABLE";
const BROWSER: &str = "CHAT_PLAN_BROWSER";
const CANCEL_REVOKE_UNCONFIRMED: &str = "CHAT_PLAN_CANCEL_REVOKE_UNCONFIRMED";
// Internal signal consumed by the single authorization-code recovery attempt.
const CODE_INVALID_GRANT: &str = "CODE_INVALID_GRANT";

const ISSUER: &str = "https://auth.openai.com";
const DISCOVERY: &str = "https://auth.openai.com/.well-known/openid-configuration";
const AUTHORIZE: &str = "https://auth.openai.com/api/accounts/authorize";
const TOKEN: &str = "https://auth.openai.com/api/accounts/oauth/token";
const JWKS: &str = "https://auth.openai.com/.well-known/jwks.json";
const REVOKE: &str = "https://auth.openai.com/api/accounts/oauth/revoke";
const RESOURCE: &str = "https://api.openai.com/v1";
const REQUEST_SCOPES: &str =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const MAX_BODY: usize = 256 * 1024;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Tokens {
    pub access: String,
    pub refresh: String,
    pub id_token: String,
    pub expires_at: u64,
    #[serde(default)]
    pub earliest_refresh_at: Option<u64>,
    pub scopes: Vec<String>,
}

impl Drop for Tokens {
    fn drop(&mut self) {
        self.access.zeroize();
        self.refresh.zeroize();
        self.id_token.zeroize();
    }
}

pub(super) struct Grant {
    pub client_id: String,
    pub subject: String,
    pub email: Option<String>,
    pub session: Session,
}

// A verified sign-in is distinct from permission to spend a plan allowance.
// An identity-only session has no inference credential, even in the vault.
pub(super) enum Session {
    Plan(Tokens),
    Identity(IdentityOnly),
}

impl Session {
    pub(super) fn refresh_secret(&self) -> Option<&str> {
        match self {
            Self::Plan(tokens) => Some(&tokens.refresh),
            Self::Identity(identity) => identity.refresh.as_deref(),
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct IdentityOnly {
    pub id_token: String,
    pub refresh: Option<String>,
}

impl Drop for IdentityOnly {
    fn drop(&mut self) {
        self.id_token.zeroize();
        self.refresh.zeroize();
    }
}

#[derive(PartialEq)]
pub(super) struct Returning {
    pub client_id: String,
    pub subject: String,
    // Only retained for a verified sign-in awaiting explicit plan consent.
    pub consent_hint: Option<Zeroizing<String>>,
}

#[derive(Deserialize)]
struct Discovery {
    issuer: String,
    authorization_endpoint: String,
    token_endpoint: String,
    jwks_uri: String,
    revocation_endpoint: String,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    id_token: Option<String>,
    token_type: String,
    expires_in: u64,
    scope: Option<String>,
    earliest_refresh_at: Option<serde_json::Value>,
}

impl Drop for TokenResponse {
    fn drop(&mut self) {
        self.access_token.zeroize();
        self.refresh_token.zeroize();
        self.id_token.zeroize();
    }
}

#[derive(Deserialize)]
struct OAuthError {
    error: Option<serde_json::Value>,
}

fn valid_client(id: &str) -> bool {
    (8..=256).contains(&id.len())
        && id.starts_with("oaiapp_")
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn now() -> Result<u64, &'static str> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|v| v.as_secs())
        .map_err(|_| INVALID)
}

fn random_value(bytes: usize) -> Result<Zeroizing<String>, &'static str> {
    let mut value = Zeroizing::new(vec![0; bytes]);
    SystemRandom::new()
        .fill(&mut value)
        .map_err(|_| UNAVAILABLE)?;
    Ok(Zeroizing::new(URL_SAFE_NO_PAD.encode(&*value)))
}

fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(digest::digest(&digest::SHA256, verifier.as_bytes()).as_ref())
}

fn client() -> Result<Client, &'static str> {
    Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| UNAVAILABLE)
}

async fn body(mut response: Response) -> Result<Zeroizing<Vec<u8>>, &'static str> {
    if response
        .content_length()
        .is_some_and(|len| len > MAX_BODY as u64)
    {
        return Err(INVALID);
    }
    let mut bytes = Zeroizing::new(Vec::new());
    while let Some(chunk) = response.chunk().await.map_err(|_| UNAVAILABLE)? {
        if bytes.len() + chunk.len() > MAX_BODY {
            return Err(INVALID);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn valid_discovery(d: &Discovery) -> bool {
    d.issuer == ISSUER
        && d.authorization_endpoint == AUTHORIZE
        && d.token_endpoint == TOKEN
        && d.jwks_uri == JWKS
        && d.revocation_endpoint == REVOKE
}

async fn discover(http: &Client) -> Result<(), &'static str> {
    let response = http.get(DISCOVERY).send().await.map_err(|_| UNAVAILABLE)?;
    if response.status() != StatusCode::OK {
        return Err(UNAVAILABLE);
    }
    let bytes = body(response).await?;
    let d: Discovery = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if !valid_discovery(&d) {
        return Err(INVALID);
    }
    Ok(())
}

async fn keys(http: &Client) -> Result<jwt::Jwks, &'static str> {
    let response = http.get(JWKS).send().await.map_err(|_| UNAVAILABLE)?;
    if response.status() != StatusCode::OK {
        return Err(UNAVAILABLE);
    }
    serde_json::from_slice(&body(response).await?).map_err(|_| INVALID)
}

fn error_code(bytes: &[u8]) -> Option<String> {
    let e: OAuthError = serde_json::from_slice(bytes).ok()?;
    match e.error? {
        serde_json::Value::String(s) => Some(s),
        serde_json::Value::Object(o) => o.get("code").and_then(|c| c.as_str()).map(str::to_owned),
        _ => None,
    }
}

fn unusable_refresh(code: Option<&str>) -> bool {
    matches!(
        code,
        Some(
            "invalid_grant"
                | "invalid_refresh_token"
                | "token_expired"
                | "refresh_token_expired"
                | "refresh_token_invalidated"
                | "refresh_token_reused"
        )
    )
}

fn exchange_error(status: StatusCode, code: Option<&str>, refreshing: bool) -> &'static str {
    // Infrastructure failures never invalidate a locally stored session.
    if status.is_server_error() || status == StatusCode::TOO_MANY_REQUESTS {
        return UNAVAILABLE;
    }
    if matches!(status, StatusCode::BAD_REQUEST | StatusCode::UNAUTHORIZED) {
        if refreshing && unusable_refresh(code) {
            return REAUTH;
        }
        if !refreshing && status == StatusCode::BAD_REQUEST && code == Some("invalid_grant") {
            return CODE_INVALID_GRANT;
        }
    }
    INVALID
}

async fn exchange(
    http: &Client,
    form: &[(&str, &str)],
    refreshing: bool,
) -> Result<TokenResponse, &'static str> {
    let response = http
        .post(TOKEN)
        .form(form)
        .send()
        .await
        .map_err(|_| UNAVAILABLE)?;
    let status = response.status();
    let bytes = body(response).await.map_err(|error| {
        if refreshing && status == StatusCode::OK && error == INVALID {
            REAUTH
        } else {
            error
        }
    })?;
    if status != StatusCode::OK {
        return Err(exchange_error(
            status,
            error_code(&bytes).as_deref(),
            refreshing,
        ));
    }
    // A successful refresh may already have consumed the previous token.
    serde_json::from_slice(&bytes).map_err(|_| if refreshing { REAUTH } else { INVALID })
}

fn scopes(scope: Option<&str>, previous: Option<&[String]>) -> Result<Vec<String>, &'static str> {
    let result: Vec<String> = match scope {
        Some(s) if s.len() <= 4096 => s.split_ascii_whitespace().map(str::to_owned).collect(),
        Some(_) => return Err(INVALID),
        None => previous.ok_or(SCOPE)?.to_vec(),
    };
    if ![
        "openid",
        "offline_access",
        "resource.invoke",
        "chatgpt.tokens.use.direct",
    ]
    .iter()
    .all(|required| result.iter().any(|s| s == required))
    {
        return Err(SCOPE);
    }
    Ok(result)
}

fn valid_secret(value: &str) -> bool {
    !value.is_empty() && value.len() <= 32_768 && value.bytes().all(|b| b.is_ascii_graphic())
}

fn refresh_time(value: Option<&serde_json::Value>) -> Option<u64> {
    match value? {
        serde_json::Value::Number(n) => n.as_u64(),
        serde_json::Value::String(s) if s.len() <= 128 => s.parse::<u64>().ok().or_else(|| {
            time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339)
                .ok()?
                .unix_timestamp()
                .try_into()
                .ok()
        }),
        _ => None,
    }
}

fn token_values(response: &TokenResponse) -> Result<u64, &'static str> {
    if !response.token_type.eq_ignore_ascii_case("bearer")
        || !valid_secret(&response.access_token)
        || response.expires_in == 0
    {
        return Err(INVALID);
    }
    now()?.checked_add(response.expires_in).ok_or(INVALID)
}

fn auth_url(
    host: &str,
    registration: Option<&str>,
    consent_hint: Option<&str>,
    redirect: &str,
    state: &str,
    nonce: &str,
    verifier: &str,
) -> Result<Url, &'static str> {
    if host.is_empty()
        || host.len() > 256
        || !host.bytes().all(|b| b.is_ascii_graphic())
        || registration.is_some_and(|id| !valid_client(id))
        || consent_hint.is_some_and(|hint| registration.is_none() || !valid_secret(hint))
    {
        return Err(INVALID);
    }
    let mut url = Url::parse(AUTHORIZE).map_err(|_| INVALID)?;
    {
        let mut query = url.query_pairs_mut();
        query
            .append_pair("client_id", registration.unwrap_or("dynamic_agent_client"))
            .append_pair("ext_agent_host_id", host)
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", redirect)
            .append_pair("scope", REQUEST_SCOPES)
            .append_pair("resource", RESOURCE)
            .append_pair("state", state)
            .append_pair("nonce", nonce)
            .append_pair("code_challenge_method", "S256")
            .append_pair("code_challenge", &challenge(verifier));
        if registration.is_none() {
            query.append_pair("agent_name_hint", "Savia Companion");
        } else if let Some(hint) = consent_hint {
            query
                .append_pair("id_token_hint", hint)
                .append_pair("prompt", "consent");
        }
    }
    Ok(url)
}

fn retry_code_exchange(error: &str, attempt: usize) -> bool {
    error == CODE_INVALID_GRANT && attempt == 0
}

pub(super) async fn authorize(
    host: &str,
    registration: Option<&Returning>,
    open: impl Fn(&str) -> Result<(), &'static str> + Send + Sync,
    cancelled: Arc<AtomicBool>,
) -> Result<Grant, &'static str> {
    if cancelled.load(Ordering::Acquire) {
        return Err(CANCELLED);
    }
    if registration.is_some_and(|r| !valid_client(&r.client_id) || r.subject.is_empty()) {
        return Err(INVALID);
    }
    // On an expired/consumed code, retain the issued client for exactly one
    // fresh authorization. Never reuse the code, PKCE verifier, state or nonce.
    let mut selected_client = registration.map(|r| r.client_id.clone());
    let consent_hint = registration.and_then(|r| r.consent_hint.as_ref().map(|s| s.as_str()));
    let http = client()?;
    for attempt in 0..2 {
        if cancelled.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|_| UNAVAILABLE)?;
        let address = listener.local_addr().map_err(|_| UNAVAILABLE)?;
        let redirect = format!("http://{address}/auth/callback");
        let state = random_value(32)?;
        let nonce = random_value(32)?;
        let verifier = random_value(64)?;
        let url = auth_url(
            host,
            selected_client.as_deref(),
            consent_hint,
            &redirect,
            &state,
            &nonce,
            &verifier,
        )?;
        if cancelled.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        open(url.as_str()).map_err(|_| BROWSER)?;
        drop(url);
        let callback = callback::wait(
            listener,
            &state,
            selected_client.as_deref(),
            cancelled.clone(),
        )
        .await?;
        let code = Zeroizing::new(callback.code);
        if cancelled.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        discover(&http).await?;
        let jwks = keys(&http).await?;
        if cancelled.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        let result = exchange(
            &http,
            &[
                ("grant_type", "authorization_code"),
                ("client_id", &callback.client_id),
                ("code", &code),
                ("code_verifier", &verifier),
                ("redirect_uri", &redirect),
                ("resource", RESOURCE),
            ],
            false,
        )
        .await;
        let mut response = match result {
            Ok(response) => response,
            Err(error) if retry_code_exchange(error, attempt) => {
                selected_client = Some(callback.client_id);
                continue;
            }
            Err(CODE_INVALID_GRANT) => return Err(INVALID),
            Err(error) => return Err(error),
        };
        // Verify identity before revoking any late grant. Never persist it after cancellation.
        let identity = response
            .id_token
            .as_deref()
            .ok_or(INVALID)
            .and_then(|id_token| {
                jwt::verify(id_token, &jwks, &callback.client_id, Some(&nonce), now()?)
            });
        let identity = match identity {
            Ok(identity) => identity,
            Err(_) if cancelled.load(Ordering::Acquire) => return Err(CANCEL_REVOKE_UNCONFIRMED),
            Err(error) => return Err(error),
        };
        if cancelled.load(Ordering::Acquire) {
            let confirmed = match response.refresh_token.as_deref() {
                Some(refresh) => revoke_refresh(&callback.client_id, refresh).await,
                None => false,
            };
            return Err(if confirmed {
                CANCELLED
            } else {
                CANCEL_REVOKE_UNCONFIRMED
            });
        }
        if registration.is_some_and(|r| r.subject != identity.subject) {
            return Err(INVALID);
        }
        return Ok(Grant {
            client_id: callback.client_id,
            subject: identity.subject,
            email: identity.email,
            session: verified_session(&mut response)?,
        });
    }
    Err(INVALID)
}

// Called only after verifying the ID token, nonce, audience and returning
// subject. A denied browser callback never reaches this point.
fn verified_session(response: &mut TokenResponse) -> Result<Session, &'static str> {
    let expires_at = token_values(response)?;
    let id_token = response
        .id_token
        .as_deref()
        .filter(|id| valid_secret(id))
        .ok_or(INVALID)?;
    if response
        .refresh_token
        .as_deref()
        .is_some_and(|s| !valid_secret(s))
    {
        return Err(INVALID);
    }
    let granted = match scopes(response.scope.as_deref(), None) {
        Ok(granted) => granted,
        Err(SCOPE) => {
            return Ok(Session::Identity(IdentityOnly {
                id_token: id_token.to_owned(),
                refresh: response.refresh_token.take(),
            }));
        }
        Err(other) => return Err(other),
    };
    Ok(Session::Plan(Tokens {
        access: std::mem::take(&mut response.access_token),
        refresh: response.refresh_token.take().ok_or(INVALID)?,
        id_token: response.id_token.take().ok_or(INVALID)?,
        expires_at,
        earliest_refresh_at: refresh_time(response.earliest_refresh_at.as_ref())
            .filter(|at| *at <= expires_at),
        scopes: granted,
    }))
}

pub(super) async fn refresh(
    client_id: &str,
    subject: &str,
    tokens: &Tokens,
) -> Result<Tokens, &'static str> {
    if !valid_client(client_id) || subject.is_empty() || !valid_secret(&tokens.refresh) {
        return Err(INVALID);
    }
    let current_time = now()?;
    if tokens
        .earliest_refresh_at
        .is_some_and(|at| at > current_time)
    {
        return Err(UNAVAILABLE);
    }
    let http = client()?;
    discover(&http).await?;
    let jwks = keys(&http).await?;
    let mut response = exchange(
        &http,
        &[
            ("grant_type", "refresh_token"),
            ("client_id", client_id),
            ("refresh_token", &tokens.refresh),
            ("resource", RESOURCE),
        ],
        true,
    )
    .await?;
    // Any validation failure after a successful refresh means the old token
    // may have been spent. Network and JWKS requests happen before exchange.
    finish_refresh(&mut response, client_id, subject, tokens, &jwks)
}

fn finish_refresh(
    response: &mut TokenResponse,
    client_id: &str,
    subject: &str,
    tokens: &Tokens,
    jwks: &jwt::Jwks,
) -> Result<Tokens, &'static str> {
    validate_refresh(response, client_id, subject, tokens, jwks).map_err(|_| REAUTH)
}

fn validate_refresh(
    response: &mut TokenResponse,
    client_id: &str,
    subject: &str,
    tokens: &Tokens,
    jwks: &jwt::Jwks,
) -> Result<Tokens, &'static str> {
    let expires_at = token_values(response)?;
    let granted = scopes(response.scope.as_deref(), Some(&tokens.scopes))?;
    if let Some(id_token) = response.id_token.as_deref() {
        let identity = jwt::verify(id_token, jwks, client_id, None, now()?)?;
        if identity.subject != subject {
            return Err(INVALID);
        }
    }
    let refresh = response
        .refresh_token
        .take()
        .filter(|s| valid_secret(s))
        .ok_or(INVALID)?;
    let id_token = response
        .id_token
        .take()
        .unwrap_or_else(|| tokens.id_token.clone());
    Ok(Tokens {
        access: std::mem::take(&mut response.access_token),
        refresh,
        id_token,
        expires_at,
        earliest_refresh_at: refresh_time(response.earliest_refresh_at.as_ref())
            .filter(|at| *at <= expires_at),
        scopes: granted,
    })
}

pub(super) async fn revoke(client_id: &str, refresh: Option<&str>) -> bool {
    // An identity-only sign-in may have no renewable grant to revoke.
    match refresh {
        Some(secret) => revoke_refresh(client_id, secret).await,
        None => true,
    }
}

async fn revoke_refresh(client_id: &str, refresh: &str) -> bool {
    if !valid_client(client_id) || !valid_secret(refresh) {
        return false;
    }
    // The deadline includes discovery, requests and all retry delays.
    tokio::time::timeout(Duration::from_secs(16), async {
        let Ok(http) = client() else {
            return false;
        };
        for delay in [0, 300, 900] {
            if delay != 0 {
                tokio::time::sleep(Duration::from_millis(delay)).await;
            }
            if discover(&http).await.is_err() {
                continue;
            }
            let result = http
                .post(REVOKE)
                .form(&[
                    ("token", refresh),
                    ("token_type_hint", "refresh_token"),
                    ("client_id", client_id),
                ])
                .send()
                .await;
            match result {
                Ok(response) if response.status() == StatusCode::OK => return true,
                Ok(response)
                    if !response.status().is_server_error()
                        && response.status() != StatusCode::TOO_MANY_REQUESTS =>
                {
                    return false
                }
                _ => {}
            }
        }
        false
    })
    .await
    .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authorization_request_and_pkce() {
        assert_eq!(
            challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        let nonce = random_value(16).unwrap();
        let url = auth_url(
            "urn:uuid:test",
            None,
            None,
            "http://127.0.0.1:1234/auth/callback",
            "state",
            &nonce,
            "verifier",
        )
        .unwrap();
        let params: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(params["client_id"], "dynamic_agent_client");
        assert_eq!(params["agent_name_hint"], "Savia Companion");
        assert_eq!(params["resource"], RESOURCE);
        assert_eq!(params["code_challenge_method"], "S256");
        assert!(!params.contains_key("code_verifier"));
        let returning = auth_url(
            "urn:uuid:test",
            Some("oaiapp_test"),
            None,
            "http://127.0.0.1:1234/auth/callback",
            "state",
            &nonce,
            "verifier",
        )
        .unwrap();
        assert!(!returning
            .query_pairs()
            .any(|(k, _)| matches!(&*k, "agent_name_hint" | "id_token_hint" | "prompt")));
        let consent = auth_url(
            "urn:uuid:test",
            Some("oaiapp_test"),
            Some("identity-hint"),
            "http://127.0.0.1:1234/auth/callback",
            "state",
            &nonce,
            "verifier",
        )
        .unwrap();
        let consent: std::collections::HashMap<_, _> = consent.query_pairs().into_owned().collect();
        assert_eq!(consent["client_id"], "oaiapp_test");
        assert_eq!(consent["scope"], REQUEST_SCOPES);
        assert_eq!(consent["prompt"], "consent");
        assert_eq!(consent["id_token_hint"], "identity-hint");
        assert!(!consent.contains_key("agent_name_hint"));
        assert!(!consent.contains_key("force_reconsent"));
        assert!(auth_url(
            "urn:uuid:test",
            Some("dynamic_agent_client"),
            None,
            "x",
            "s",
            &nonce,
            "v"
        )
        .is_err());
        assert_ne!(&*random_value(32).unwrap(), &*random_value(32).unwrap());
    }

    #[test]
    fn code_recovery_is_limited_to_one_fresh_authorization() {
        assert!(retry_code_exchange(CODE_INVALID_GRANT, 0));
        assert!(!retry_code_exchange(CODE_INVALID_GRANT, 1));
        assert!(!retry_code_exchange(REAUTH, 0));
        assert!(!retry_code_exchange(UNAVAILABLE, 0));
        let nonce1 = random_value(16).unwrap();
        let nonce2 = random_value(16).unwrap();
        let initial = auth_url(
            "urn:uuid:test",
            None,
            None,
            "http://127.0.0.1:1/auth/callback",
            "s1",
            &nonce1,
            "v1",
        )
        .unwrap();
        let retry = auth_url(
            "urn:uuid:test",
            Some("oaiapp_issued"),
            None,
            "http://127.0.0.1:2/auth/callback",
            "s2",
            &nonce2,
            "v2",
        )
        .unwrap();
        let get = |url: &Url| -> std::collections::HashMap<String, String> {
            url.query_pairs().into_owned().collect()
        };
        let initial = get(&initial);
        let retry = get(&retry);
        assert_eq!(retry["client_id"], "oaiapp_issued");
        assert!(!retry.contains_key("agent_name_hint"));
        for key in ["state", "nonce", "code_challenge", "redirect_uri"] {
            assert_ne!(initial[key], retry[key]);
        }
    }

    #[test]
    fn identity_only_session_never_keeps_the_inference_token() {
        for scope in [
            None,
            Some("openid email"),
            Some("openid offline_access resource.invoke"),
        ] {
            let mut response = TokenResponse {
                access_token: "not-for-inference".into(),
                id_token: Some("verified-id".into()),
                refresh_token: scope.map(|_| "for-revocation-only".into()),
                token_type: "Bearer".into(),
                expires_in: 3600,
                earliest_refresh_at: None,
                scope: scope.map(str::to_owned),
            };
            let Session::Identity(identity) = verified_session(&mut response).unwrap() else {
                panic!("an incomplete scope grant cannot authorize a model")
            };
            assert_eq!(identity.id_token, "verified-id");
            assert_eq!(identity.refresh.is_some(), scope.is_some());
            assert!(!serde_json::to_string(&identity)
                .unwrap()
                .contains("not-for-inference"));
        }
    }

    #[test]
    fn permission_and_error_handling() {
        let all = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
        let granted = scopes(Some(all), None).unwrap();
        assert!(scopes(None, Some(&granted)).is_ok());
        assert!(matches!(
            scopes(Some("openid offline_access resource.invoke"), None),
            Err(SCOPE)
        ));
        assert!(matches!(scopes(None, None), Err(SCOPE)));
        assert!(unusable_refresh(
            error_code(br#"{"error":"invalid_grant"}"#).as_deref()
        ));
        assert!(unusable_refresh(
            error_code(br#"{"error":{"code":"refresh_token_reused"}}"#).as_deref()
        ));
        assert!(!unusable_refresh(
            error_code(br#"{"error":"invalid_client"}"#).as_deref()
        ));
    }

    #[test]
    fn refresh_failure_classification_preserves_transient_sessions() {
        assert_eq!(
            exchange_error(StatusCode::BAD_REQUEST, Some("invalid_grant"), true),
            REAUTH
        );
        assert_eq!(
            exchange_error(StatusCode::UNAUTHORIZED, Some("refresh_token_reused"), true),
            REAUTH
        );
        assert_eq!(
            exchange_error(StatusCode::UNAUTHORIZED, Some("invalid_client"), true),
            INVALID
        );
        for status in [
            StatusCode::TOO_MANY_REQUESTS,
            StatusCode::SERVICE_UNAVAILABLE,
        ] {
            assert_eq!(
                exchange_error(status, Some("invalid_grant"), true),
                UNAVAILABLE
            );
        }
        assert_eq!(
            exchange_error(StatusCode::BAD_REQUEST, Some("invalid_grant"), false),
            CODE_INVALID_GRANT
        );
    }

    #[test]
    fn successful_refresh_must_contain_a_usable_replacement() {
        let scopes = scopes(Some(REQUEST_SCOPES), None).unwrap();
        let old = Tokens {
            access: "old-access".into(),
            refresh: "old-refresh".into(),
            id_token: "old-id".into(),
            expires_at: 100,
            earliest_refresh_at: None,
            scopes,
        };
        let jwks: jwt::Jwks = serde_json::from_value(serde_json::json!({"keys":[]})).unwrap();
        let response = |changes: serde_json::Value| {
            let mut base = serde_json::json!({
                "access_token":"new-access", "refresh_token":"new-refresh",
                "token_type":"Bearer", "expires_in":3600
            });
            for (key, value) in changes.as_object().unwrap() {
                base[key] = value.clone();
            }
            serde_json::from_value::<TokenResponse>(base).unwrap()
        };
        let new = finish_refresh(
            &mut response(serde_json::json!({})),
            "oaiapp_test",
            "subject",
            &old,
            &jwks,
        )
        .unwrap_or_else(|_| panic!());
        assert_eq!(new.refresh, "new-refresh");
        assert_eq!(new.id_token, "old-id");
        assert_eq!(new.scopes, old.scopes);
        for changes in [
            serde_json::json!({"refresh_token":null}),
            serde_json::json!({"refresh_token":"bad token"}),
            serde_json::json!({"access_token":""}),
            serde_json::json!({"expires_in":0}),
            serde_json::json!({"scope":"openid offline_access resource.invoke"}),
            serde_json::json!({"id_token":"invalid"}),
        ] {
            assert!(matches!(
                finish_refresh(
                    &mut response(changes),
                    "oaiapp_test",
                    "subject",
                    &old,
                    &jwks
                ),
                Err(REAUTH)
            ));
        }
    }

    #[tokio::test]
    async fn browser_failure_is_reported_without_network() {
        let result = authorize(
            "urn:uuid:test",
            None,
            |_| Err("launcher failed"),
            Arc::new(AtomicBool::new(false)),
        )
        .await;
        assert!(matches!(result, Err(BROWSER)));
    }

    #[test]
    fn refresh_hints_and_token_bounds() {
        for value in [
            serde_json::json!(1234),
            serde_json::json!("1234"),
            serde_json::json!("1970-01-01T00:20:34Z"),
        ] {
            assert_eq!(refresh_time(Some(&value)), Some(1234));
        }
        for value in [
            serde_json::json!(-1),
            serde_json::json!("unknown"),
            serde_json::json!({"at":1234}),
            serde_json::json!(1.5),
        ] {
            assert_eq!(refresh_time(Some(&value)), None);
        }
        assert_eq!(refresh_time(None), None);
        assert!(valid_secret("opaque-token_123"));
        assert!(!valid_secret("bad token"));
        assert!(!valid_secret(&"x".repeat(32_769)));
    }

    #[test]
    fn discovery_is_pinned() {
        let mut d = Discovery {
            issuer: ISSUER.into(),
            authorization_endpoint: AUTHORIZE.into(),
            token_endpoint: TOKEN.into(),
            jwks_uri: JWKS.into(),
            revocation_endpoint: REVOKE.into(),
        };
        assert!(valid_discovery(&d));
        d.revocation_endpoint = "https://evil.test/revoke".into();
        assert!(!valid_discovery(&d));
    }
}
