//! Origin-bound Runner credentials and staged successors in the OS keychain.
use crate::{
    backend::{self, CompanionRequest, Operation},
    credential::{envelope, parse_envelope, SavedCredential},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use keyring::{Entry, Error};
use ring::{
    digest,
    rand::{SecureRandom, SystemRandom},
};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::AppHandle;

const LAST: &str = "last-origin";
const FAILURE: &str = "Runner credential storage unavailable.";
const RENEWAL_FAILURE: &str = "Runner credential renewal failed.";
// Serialize only short keychain operations. Network requests never hold this lock.
static STORAGE: Mutex<()> = Mutex::new(());

fn canonical(origin: &str) -> Result<String, String> {
    if origin.len() > 2048 {
        return Err(FAILURE.into());
    }
    Ok(backend::validate_origin(origin)?
        .origin()
        .ascii_serialization())
}

fn service(app_id: &str) -> String {
    format!("{app_id}.runner")
}

fn entry(service: &str, account: &str) -> Result<Entry, String> {
    Entry::new(service, account).map_err(|_| FAILURE.into())
}

fn read(item: &Entry) -> Result<Option<String>, String> {
    match item.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(Error::NoEntry) => Ok(None),
        Err(_) => Err(FAILURE.into()),
    }
}

fn clear(item: &Entry) -> Result<(), String> {
    match item.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(_) => Err(FAILURE.into()),
    }
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunnerModels {
    agent: String,
    transcription: String,
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct RunnerKey {
    #[serde(flatten)]
    credential: SavedCredential,
    #[serde(default)]
    resume: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    models: Option<RunnerModels>,
}

// This type is never returned to the renderer. The active credential and both
// staged secrets are stored in one keychain item, so promotion is one write.
#[derive(serde::Serialize, serde::Deserialize)]
struct StoredRunnerKey {
    #[serde(flatten)]
    key: RunnerKey,
    #[serde(
        default,
        rename = "renewalSuccessor",
        skip_serializing_if = "Option::is_none"
    )]
    successor: Option<String>,
    #[serde(
        default,
        rename = "renewalFuture",
        skip_serializing_if = "Option::is_none"
    )]
    future: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicRunnerKey {
    #[serde(flatten)]
    key: RunnerKey,
    #[serde(skip_serializing_if = "Option::is_none")]
    renewal_code: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    renewal_pending: bool,
}

fn token_hash(token: &str) -> String {
    digest::digest(&digest::SHA256, token.as_bytes())
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn renewal_code(token: &str) -> String {
    token_hash(token)[..16].to_string()
}

fn generated_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| RENEWAL_FAILURE.to_string())?;
    Ok(format!("savia_runner_{}", URL_SAFE_NO_PAD.encode(bytes)))
}

fn valid_staged(token: &str) -> bool {
    let Some(encoded) = token.strip_prefix("savia_runner_") else {
        return false;
    };
    encoded.len() == 43
        && URL_SAFE_NO_PAD
            .decode(encoded)
            .is_ok_and(|bytes| bytes.len() == 32 && URL_SAFE_NO_PAD.encode(bytes) == encoded)
}

impl StoredRunnerKey {
    fn public(self) -> PublicRunnerKey {
        PublicRunnerKey {
            renewal_code: self.successor.as_deref().map(renewal_code),
            renewal_pending: self.future.is_some(),
            key: self.key,
        }
    }
}

fn bound_secret(origin: &str, secret: &str) -> Result<StoredRunnerKey, String> {
    let saved = parse_envelope(secret)?;
    if saved.origin != origin {
        return Err(FAILURE.into());
    }
    let stored: StoredRunnerKey = serde_json::from_str(secret).map_err(|_| FAILURE.to_string())?;
    if let Some(models) = &stored.key.models {
        if !savia_runner_inference::is_runner_model(&models.agent)
            || !savia_runner_inference::is_transcription_model(&models.transcription)
        {
            return Err(FAILURE.into());
        }
    }
    if stored
        .successor
        .as_deref()
        .is_some_and(|s| !valid_staged(s) || s == saved.token)
        || stored.future.as_deref().is_some_and(|s| {
            !valid_staged(s) || s == saved.token || Some(s) == stored.successor.as_deref()
        })
        || (stored.future.is_some() && stored.successor.is_none())
    {
        return Err(FAILURE.into());
    }
    Ok(stored)
}

fn load_bound(item: &Entry, origin: &str) -> Result<Option<StoredRunnerKey>, String> {
    read(item)?
        .map(|value| bound_secret(origin, &value))
        .transpose()
}

fn write_verified(item: &Entry, origin: &str, key: &StoredRunnerKey) -> Result<(), String> {
    let secret = serde_json::to_string(key).map_err(|_| FAILURE.to_string())?;
    bound_secret(origin, &secret)?;
    item.set_password(&secret)
        .map_err(|_| FAILURE.to_string())?;
    if read(item)?.as_deref() != Some(secret.as_str()) {
        return Err(FAILURE.into());
    }
    Ok(())
}

#[tauri::command]
pub async fn runner_credential_load(
    app: AppHandle,
    origin: Option<String>,
) -> Result<Option<PublicRunnerKey>, String> {
    let service = service(&app.config().identifier);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = STORAGE.lock().map_err(|_| FAILURE.to_string())?;
        let origin = match origin {
            Some(value) => value,
            None => match read(&entry(&service, LAST)?)? {
                Some(value) => value,
                None => return Ok(None),
            },
        };
        let origin = canonical(&origin)?;
        Ok(load_bound(&entry(&service, &origin)?, &origin)?.map(StoredRunnerKey::public))
    })
    .await
    .map_err(|_| FAILURE.to_string())?
}

#[tauri::command]
pub async fn runner_credential_save(
    app: AppHandle,
    origin: String,
    token: String,
    resume: Option<bool>,
    models: Option<RunnerModels>,
    replace: Option<bool>,
) -> Result<(), String> {
    let service = service(&app.config().identifier);
    let origin = canonical(&origin)?;
    let credential = parse_envelope(&envelope(&origin, &token)?)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = STORAGE.lock().map_err(|_| FAILURE.to_string())?;
        let item = entry(&service, &origin)?;
        let last = entry(&service, LAST)?;
        let previous = read(&item)?;
        // A manually supplied replacement may repair a corrupt entry. Only a
        // valid, identical active credential can retain its staging.
        let old = previous
            .as_deref()
            .and_then(|s| bound_secret(&origin, s).ok());
        let (successor, future) = save_staging(old, &token, replace == Some(true))?;
        let key = StoredRunnerKey {
            key: RunnerKey {
                credential,
                resume: resume.unwrap_or(false),
                models,
            },
            successor,
            future,
        };
        write_verified(&item, &origin, &key)?;
        if last.set_password(&origin).is_err() {
            match previous {
                Some(value) => item.set_password(&value).map_err(|_| FAILURE.to_string())?,
                None => clear(&item)?,
            }
            return Err(FAILURE.into());
        }
        Ok(())
    })
    .await
    .map_err(|_| FAILURE.to_string())?
}

fn save_staging(
    old: Option<StoredRunnerKey>,
    token: &str,
    replace: bool,
) -> Result<(Option<String>, Option<String>), String> {
    match old {
        Some(old) if old.key.credential.token == token => Ok((old.successor, old.future)),
        _ if replace => Ok((None, None)),
        _ => Err(FAILURE.into()),
    }
}

#[tauri::command]
pub async fn runner_credential_clear(app: AppHandle, origin: String) -> Result<(), String> {
    let service = service(&app.config().identifier);
    let origin = canonical(&origin)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = STORAGE.lock().map_err(|_| FAILURE.to_string())?;
        clear(&entry(&service, &origin)?)?;
        let last = entry(&service, LAST)?;
        if read(&last)?.as_ref() == Some(&origin) {
            clear(&last)?;
        }
        Ok(())
    })
    .await
    .map_err(|_| FAILURE.to_string())?
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RenewalAction {
    Request,
    Rotate,
    Recover,
}

// Snapshot only the data needed for the operation. Re-read under the lock
// before committing, preserving concurrent changes to resume and models.
struct Staging {
    successor: String,
    future: Option<String>,
}

enum Prepared {
    Staged(Staging),
    Reconciled(PublicRunnerKey),
}

fn can_reconcile(key: &StoredRunnerKey, requested_code: Option<&str>) -> bool {
    requested_code == Some(renewal_code(&key.key.credential.token).as_str())
}

// Returns whether the caller must persist the changed envelope before networking.
fn stage(
    key: &mut StoredRunnerKey,
    action: RenewalAction,
    requested_code: Option<&str>,
) -> Result<bool, String> {
    match action {
        RenewalAction::Request => {
            if key.successor.is_none() {
                key.successor = Some(generated_token()?);
                return Ok(true);
            }
        }
        RenewalAction::Rotate => {
            if key.successor.as_deref().map(renewal_code).as_deref() != requested_code
                || requested_code.is_none()
            {
                return Err(RENEWAL_FAILURE.into());
            }
            if key.future.is_none() {
                key.future = Some(generated_token()?);
                return Ok(true);
            }
        }
        RenewalAction::Recover => {}
    }
    Ok(false)
}

fn prepare(
    service: &str,
    origin: &str,
    token: &str,
    action: RenewalAction,
    requested_code: Option<&str>,
) -> Result<Option<Prepared>, String> {
    let _guard = STORAGE.lock().map_err(|_| FAILURE.to_string())?;
    let item = entry(service, origin)?;
    let Some(mut key) = load_bound(&item, origin)? else {
        return Ok(None);
    };
    if key.key.credential.token != token {
        if matches!(action, RenewalAction::Recover) && can_reconcile(&key, requested_code) {
            return Ok(Some(Prepared::Reconciled(key.public())));
        }
        return Err(RENEWAL_FAILURE.into());
    }
    if matches!(action, RenewalAction::Recover)
        && key.successor.as_deref().map(renewal_code).as_deref() != requested_code
    {
        return Err(RENEWAL_FAILURE.into());
    }
    if stage(&mut key, action, requested_code)? {
        write_verified(&item, origin, &key)?;
    }
    if matches!(action, RenewalAction::Recover) && key.future.is_none() {
        return Ok(None);
    }
    Ok(key.successor.map(|successor| {
        Prepared::Staged(Staging {
            successor,
            future: key.future,
        })
    }))
}

fn finish(
    service: &str,
    origin: &str,
    token: &str,
    staging: &Staging,
    promote: bool,
) -> Result<PublicRunnerKey, String> {
    let _guard = STORAGE.lock().map_err(|_| FAILURE.to_string())?;
    let item = entry(service, origin)?;
    let Some(mut key) = load_bound(&item, origin)? else {
        return Err(RENEWAL_FAILURE.into());
    };
    if commit(&mut key, token, staging, promote)? {
        write_verified(&item, origin, &key)?;
    }
    Ok(key.public())
}

fn commit(
    key: &mut StoredRunnerKey,
    token: &str,
    staging: &Staging,
    promote: bool,
) -> Result<bool, String> {
    if key.key.credential.token != token
        || key.successor.as_deref() != Some(&staging.successor)
        || key.future != staging.future
    {
        return Err(RENEWAL_FAILURE.into());
    }
    if !promote {
        return Ok(false);
    }
    let future = key
        .future
        .take()
        .ok_or_else(|| RENEWAL_FAILURE.to_string())?;
    key.key.credential.token = staging.successor.clone();
    key.successor = Some(future);
    Ok(true)
}

fn valid_expiry(value: Option<&Value>) -> bool {
    value
        .and_then(Value::as_str)
        .is_some_and(|s| s.len() >= 20 && s.len() <= 40 && s.ends_with('Z'))
}

fn valid_inventory(response: &Value) -> bool {
    response.get("data").is_some_and(Value::is_array)
}

#[tauri::command]
pub async fn runner_credential_renewal(
    app: AppHandle,
    origin: String,
    token: String,
    action: RenewalAction,
    code: Option<String>,
) -> Result<Option<PublicRunnerKey>, String> {
    let service = service(&app.config().identifier);
    let origin = canonical(&origin)?;
    let staging = {
        let service = service.clone();
        let origin = origin.clone();
        let token = token.clone();
        tauri::async_runtime::spawn_blocking(move || {
            prepare(&service, &origin, &token, action, code.as_deref())
        })
        .await
        .map_err(|_| FAILURE.to_string())??
    };
    let staging = match staging {
        Some(Prepared::Staged(staging)) => staging,
        Some(Prepared::Reconciled(key)) => return Ok(Some(key)),
        None => return Ok(None),
    };
    let (request_token, operation, body) = match action {
        RenewalAction::Request => (
            &token,
            Operation::Runnercredentialrequest,
            Some(json!({ "tokenHash": token_hash(&staging.successor) })),
        ),
        RenewalAction::Rotate => (
            &staging.successor,
            Operation::Runnercredentialrenew,
            Some(
                json!({ "tokenHash": token_hash(staging.future.as_deref().ok_or_else(|| RENEWAL_FAILURE.to_string())?) }),
            ),
        ),
        RenewalAction::Recover => (&staging.successor, Operation::Runnerjobs, None),
    };
    let result = backend::request(CompanionRequest {
        origin: origin.clone(),
        token: request_token.clone(),
        operation,
        body,
    })
    .await;
    let response = match result {
        Ok(response) => response,
        Err(error)
            if matches!(action, RenewalAction::Recover)
                && error == "RUNNER_CREDENTIAL_REJECTED" =>
        {
            return Ok(None)
        }
        Err(_) => return Err(RENEWAL_FAILURE.into()),
    };
    match action {
        RenewalAction::Request => {
            let renewal = &response["credentialRenewal"];
            if renewal["state"] != "pending"
                || renewal["code"] != renewal_code(&staging.successor)
                || !valid_expiry(renewal.get("expiresAt"))
            {
                return Err(RENEWAL_FAILURE.into());
            }
        }
        RenewalAction::Rotate if !valid_expiry(response.get("expiresAt")) => {
            return Err(RENEWAL_FAILURE.into())
        }
        RenewalAction::Recover if !valid_inventory(&response) => return Err(RENEWAL_FAILURE.into()),
        _ => {}
    }
    let promote = !matches!(action, RenewalAction::Request);
    tauri::async_runtime::spawn_blocking(move || {
        finish(&service, &origin, &token, &staging, promote).map(Some)
    })
    .await
    .map_err(|_| FAILURE.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGIN: &str = "https://example.org";
    const ACTIVE: &str = "test-only";

    fn saved() -> StoredRunnerKey {
        bound_secret(ORIGIN, &envelope(ORIGIN, ACTIVE).unwrap()).unwrap()
    }

    #[test]
    fn origin_and_models_are_validated() {
        assert_ne!(service("savia"), service("savia.plugins"));
        assert_ne!(service("savia"), crate::credential::service());
        assert_eq!(canonical("https://EXAMPLE.org:443/").unwrap(), ORIGIN);
        assert!(canonical("http://example.org").is_err());
        assert!(canonical("https://user@example.org").is_err());
        assert!(canonical("https://example.org/path").is_err());
        assert!(canonical("http://127.0.0.1:15187").is_ok());
        let mut key = saved();
        assert!(!key.key.resume);
        assert!(key.key.models.is_none());
        key.key.resume = true;
        key.key.models = Some(RunnerModels {
            agent: "gpt-6-luna".into(),
            transcription: "gemini-4-argon".into(),
        });
        let value = serde_json::to_string(&key).unwrap();
        assert!(bound_secret(ORIGIN, &value).unwrap().key.resume);
        assert!(bound_secret("https://other.example", &value).is_err());
        assert!(bound_secret(ORIGIN, &value.replace("gpt-6-luna", "unknown")).is_err());
        assert!(bound_secret(ORIGIN, &value.replace("gemini-4-argon", "gpt-6-luna")).is_err());
    }

    #[test]
    fn staged_secrets_never_appear_in_public_output() {
        let mut key = saved();
        assert!(stage(&mut key, RenewalAction::Request, None).unwrap());
        let successor = key.successor.clone().unwrap();
        assert!(valid_staged(&successor));
        assert!(!stage(&mut key, RenewalAction::Request, None).unwrap());
        let public = serde_json::to_value(key.public()).unwrap();
        assert_eq!(public["token"], ACTIVE);
        assert_eq!(public["renewalCode"], renewal_code(&successor));
        assert!(public.get("renewalPending").is_none());
        assert!(!public.to_string().contains(&successor));

        let mut key = saved();
        key.successor = Some(successor.clone());
        assert!(stage(&mut key, RenewalAction::Rotate, Some("wrong")).is_err());
        assert!(key.future.is_none());
        assert!(stage(
            &mut key,
            RenewalAction::Rotate,
            Some(&renewal_code(&successor))
        )
        .unwrap());
        let future = key.future.clone().unwrap();
        assert!(valid_staged(&future));
        assert_ne!(future, successor);
        assert!(!stage(
            &mut key,
            RenewalAction::Rotate,
            Some(&renewal_code(&successor))
        )
        .unwrap());
        assert!(!stage(&mut key, RenewalAction::Request, None).unwrap());
        assert_eq!(key.successor.as_deref(), Some(successor.as_str()));
        assert_eq!(key.future.as_deref(), Some(future.as_str()));
        let stored = serde_json::to_string(&key).unwrap();
        let public = serde_json::to_value(bound_secret(ORIGIN, &stored).unwrap().public()).unwrap();
        assert_eq!(public["renewalPending"], true);
        assert!(!public.to_string().contains(&successor));
        assert!(!public.to_string().contains(&future));
    }

    #[test]
    fn promotion_requires_matching_snapshot_and_preserves_preferences() {
        let mut key = saved();
        key.key.resume = true;
        let successor = generated_token().unwrap();
        let future = generated_token().unwrap();
        key.successor = Some(successor.clone());
        key.future = Some(future.clone());
        let staging = Staging {
            successor: successor.clone(),
            future: Some(future.clone()),
        };
        assert!(commit(&mut key, "replaced", &staging, true).is_err());
        assert_eq!(key.key.credential.token, ACTIVE);
        assert!(!commit(&mut key, ACTIVE, &staging, false).unwrap());
        assert!(commit(&mut key, ACTIVE, &staging, true).unwrap());
        assert_eq!(key.key.credential.token, successor);
        assert_eq!(key.successor.as_deref(), Some(future.as_str()));
        assert!(key.future.is_none());
        assert!(key.key.resume);
        assert!(commit(&mut key, ACTIVE, &staging, true).is_err());
        let public = serde_json::to_value(key.public()).unwrap();
        assert_eq!(public["renewalCode"], renewal_code(&future));
        assert!(public.get("renewalPending").is_none());
    }

    #[test]
    fn corrupt_staging_is_rejected_and_hash_is_sha256() {
        assert_eq!(
            token_hash("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let mut key = saved();
        key.future = Some(generated_token().unwrap());
        let value = serde_json::to_string(&key).unwrap();
        assert!(bound_secret(ORIGIN, &value).is_err());
        key.future = None;
        key.successor = Some("savia_runner_invalid".into());
        assert!(bound_secret(ORIGIN, &serde_json::to_string(&key).unwrap()).is_err());
    }

    #[test]
    fn preference_saves_cannot_create_or_replace_credentials() {
        assert!(save_staging(None, ACTIVE, false).is_err());
        assert!(save_staging(Some(saved()), "old-key", false).is_err());
        assert!(save_staging(None, ACTIVE, true).is_ok());
        let mut key = saved();
        let successor = generated_token().unwrap();
        let future = generated_token().unwrap();
        key.successor = Some(successor.clone());
        key.future = Some(future.clone());
        let (kept_successor, kept_future) = save_staging(Some(key), ACTIVE, false).unwrap();
        assert_eq!(kept_successor.as_deref(), Some(successor.as_str()));
        assert_eq!(kept_future.as_deref(), Some(future.as_str()));
        let (successor, future) = save_staging(Some(saved()), "replacement", true).unwrap();
        assert!(successor.is_none() && future.is_none());
    }

    #[test]
    fn recovery_requires_matching_promoted_code_and_inventory() {
        let mut key = saved();
        let successor = generated_token().unwrap();
        let future = generated_token().unwrap();
        let expected_code = renewal_code(&successor);
        key.successor = Some(successor.clone());
        key.future = Some(future.clone());
        assert!(!can_reconcile(&key, Some(&expected_code)));
        let staging = Staging {
            successor,
            future: Some(future),
        };
        assert!(commit(&mut key, ACTIVE, &staging, true).unwrap());
        assert!(can_reconcile(&key, Some(&expected_code)));
        assert!(!can_reconcile(&key, None));
        assert!(!can_reconcile(&key, Some("0000000000000000")));
        assert!(!can_reconcile(
            &key,
            Some(&renewal_code(&staging.future.unwrap()))
        ));
        assert!(valid_inventory(&json!({ "data": [] })));
        assert!(!valid_inventory(&json!({ "data": null })));
        assert!(!valid_inventory(&json!({ "data": {} })));
        assert!(!valid_inventory(&json!({})));
    }
}
