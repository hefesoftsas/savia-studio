//! The keychain holds both the last selected origin and individual, origin-bound
//! secrets. A recording credential can never be selected as a Runner credential.
use crate::{
    backend,
    credential::{envelope, parse_envelope, SavedCredential},
};
use keyring::{Entry, Error};
use tauri::AppHandle;

const LAST: &str = "last-origin";
const FAILURE: &str = "Runner credential storage unavailable.";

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

#[derive(serde::Serialize, serde::Deserialize)]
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
    // Older saved connections use the original native model for both tasks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    models: Option<RunnerModels>,
}

fn bound_secret(origin: &str, secret: &str) -> Result<RunnerKey, String> {
    let saved = parse_envelope(secret)?;
    if saved.origin != origin {
        return Err(FAILURE.into());
    }
    let key: RunnerKey = serde_json::from_str(secret).map_err(|_| FAILURE.to_string())?;
    if let Some(models) = &key.models {
        if !savia_runner_inference::is_runner_model(&models.agent)
            || !savia_runner_inference::is_transcription_model(&models.transcription)
        {
            return Err(FAILURE.into());
        }
    }
    Ok(key)
}

#[tauri::command]
pub async fn runner_credential_load(
    app: AppHandle,
    origin: Option<String>,
) -> Result<Option<RunnerKey>, String> {
    let service = service(&app.config().identifier);
    tauri::async_runtime::spawn_blocking(move || {
        let origin = match origin {
            Some(value) => value,
            None => match read(&entry(&service, LAST)?)? {
                Some(value) => value,
                None => return Ok(None),
            },
        };
        let origin = canonical(&origin)?;
        read(&entry(&service, &origin)?)?
            .map(|value| bound_secret(&origin, &value))
            .transpose()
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
) -> Result<(), String> {
    let service = service(&app.config().identifier);
    let origin = canonical(&origin)?;
    let key = RunnerKey {
        credential: parse_envelope(&envelope(&origin, &token)?)?,
        resume: resume.unwrap_or(false),
        models,
    };
    let secret = serde_json::to_string(&key).map_err(|_| FAILURE.to_string())?;
    bound_secret(&origin, &secret)?;
    tauri::async_runtime::spawn_blocking(move || {
        let item = entry(&service, &origin)?;
        let last = entry(&service, LAST)?;
        let previous = read(&item)?;
        item.set_password(&secret)
            .map_err(|_| FAILURE.to_string())?;
        if read(&item).ok().flatten().as_ref() != Some(&secret)
            || last.set_password(&origin).is_err()
        {
            // Roll back a partial save, preserving any working key for this origin.
            match previous {
                Some(value) => item.set_password(&value).map_err(|_| FAILURE.to_string())?,
                None => clear(&item)?,
            }
            return Err(FAILURE.to_string());
        }
        Ok(())
    })
    .await
    .map_err(|_| FAILURE.to_string())?
}

#[tauri::command]
pub async fn runner_credential_clear(app: AppHandle, origin: String) -> Result<(), String> {
    let service = service(&app.config().identifier);
    let origin = canonical(&origin)?;
    tauri::async_runtime::spawn_blocking(move || {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runner_keys_are_bound_to_the_app_and_exact_server_origin() {
        assert_ne!(service("savia"), service("savia.plugins"));
        assert_ne!(service("savia"), crate::credential::service());
        let origin = canonical("https://EXAMPLE.org:443/").unwrap();
        assert_eq!(origin, "https://example.org");
        let value = envelope(&origin, "test-only").unwrap();
        let mut key = bound_secret(&origin, &value).unwrap();
        assert!(!key.resume);
        assert!(key.models.is_none());
        key.resume = true;
        assert!(
            bound_secret(&origin, &serde_json::to_string(&key).unwrap())
                .unwrap()
                .resume
        );
        assert!(bound_secret("https://example.org:8080", &value).is_err());
        assert!(bound_secret("https://other.example.org", &value).is_err());
        assert!(canonical("http://example.org").is_err());
        assert!(canonical("https://user@example.org").is_err());
        assert!(canonical("https://example.org/path").is_err());
        assert!(canonical("http://127.0.0.1:15187").is_ok());
    }

    #[test]
    fn model_choices_are_origin_bound_and_checked_by_task() {
        let origin = "https://example.org";
        let mut key = bound_secret(origin, &envelope(origin, "test-only").unwrap()).unwrap();
        key.models = Some(RunnerModels {
            agent: "gpt-6-luna".into(),
            transcription: "gemini-4-argon".into(),
        });
        let value = serde_json::to_string(&key).unwrap();
        let models = bound_secret(origin, &value).unwrap().models.unwrap();
        assert_eq!(models.agent, "gpt-6-luna");
        assert_eq!(models.transcription, "gemini-4-argon");
        assert!(bound_secret("https://other.example", &value).is_err());
        assert!(bound_secret(origin, &value.replace("gpt-6-luna", "unknown")).is_err());
        assert!(bound_secret(origin, &value.replace("gemini-4-argon", "gpt-6-luna")).is_err());
    }
}
