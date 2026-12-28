//! Optional, local ChatGPT plan access for personal builds. The public OAuth
//! client and every renewable credential stay in this native process.
mod accounts;
use crate::chat_browser as browser;
mod oauth;
mod storage;

use crate::{
    chat_catalog::{fetch_catalog, CatalogSource},
    chat_providers::{validate_model, validate_tools, ChatProviders},
    companion_inference::ChatRegistry,
};
pub use accounts::PlanInfo;
use accounts::{Accounts, Catalog, INELIGIBLE, LIMIT};
use savia_runner_inference::ChatTarget;
use serde::Deserialize;
use serde_json::Value;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use storage::{Location, Vault};
use tauri::{AppHandle, State};
use uuid::Uuid;

const STORAGE: &str = "CHAT_PLAN_STORAGE";
const INVALID: &str = "CHAT_PLAN_INVALID";
const CHANGED: &str = "CHAT_PROVIDER_CHANGED";
const REAUTH: &str = "CHAT_PLAN_REAUTH";
const UNAVAILABLE: &str = "CHAT_PLAN_UNAVAILABLE";
const CANCELLED: &str = "CHAT_PLAN_CANCELLED";

#[derive(Default, Clone)]
pub(crate) struct Plan(Arc<Inner>);

#[derive(Default)]
struct Inner {
    location: OnceLock<Location>,
    catalog: tokio::sync::Mutex<Catalog>,
    login: Mutex<LoginState>,
}

#[derive(Default)]
struct LoginState {
    active: Option<(Uuid, Arc<AtomicBool>)>,
    // A Cancel IPC can arrive before the associated login future is polled.
    cancelled_before_start: Option<Uuid>,
    committing: bool,
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Login,
    Select,
    Logout,
    Forget,
    Refresh,
}

struct Attempt<'a> {
    state: &'a Inner,
    cancelled: Arc<AtomicBool>,
}
impl Attempt<'_> {
    fn commit(&self) -> Result<(), &'static str> {
        let mut login = self.state.login.lock().map_err(|_| STORAGE)?;
        if self.cancelled.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        login.committing = true;
        Ok(())
    }
}

impl Drop for Attempt<'_> {
    fn drop(&mut self) {
        let mut login = self.state.login.lock().unwrap_or_else(|e| e.into_inner());
        login.active = None;
        login.committing = false;
    }
}

impl Plan {
    fn location(&self, app: &AppHandle) -> Result<&Location, &'static str> {
        if let Some(location) = self.0.location.get() {
            return Ok(location);
        }
        let location = Location::from_app(app)?;
        Ok(self.0.location.get_or_init(|| location))
    }
    fn begin(&self, attempt: &str) -> Result<Attempt<'_>, &'static str> {
        let id = Uuid::parse_str(attempt).map_err(|_| INVALID)?;
        let mut login = self.0.login.lock().map_err(|_| STORAGE)?;
        if login.cancelled_before_start == Some(id) {
            login.cancelled_before_start = None;
            return Err(CANCELLED);
        }
        if login.active.is_some() {
            return Err("CHAT_PLAN_BUSY");
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        login.active = Some((id, cancelled.clone()));
        Ok(Attempt {
            state: &self.0,
            cancelled,
        })
    }
    fn cancel(&self, attempt: &str) -> bool {
        let Ok(id) = Uuid::parse_str(attempt) else {
            return false;
        };
        let mut login = self.0.login.lock().unwrap_or_else(|e| e.into_inner());
        match &login.active {
            Some((current, flag)) if *current == id && !login.committing => {
                !flag.swap(true, Ordering::AcqRel)
            }
            Some(_) => false,
            None => login.cancelled_before_start.replace(id) != Some(id),
        }
    }
    pub(crate) async fn list(&self, app: &AppHandle) -> PlanInfo {
        let Ok(location) = self.location(app) else {
            return PlanInfo::empty(true);
        };
        let catalog = self.0.catalog.lock().await;
        match location.open(false).await {
            Ok(Some(vault)) => vault.accounts.info(&catalog),
            Ok(None) => PlanInfo::empty(false),
            Err(_) => PlanInfo::empty(true),
        }
    }
    async fn login(
        &self,
        location: &Location,
        account: Option<&str>,
        attempt: &str,
    ) -> Result<PlanInfo, &'static str> {
        let guard = self.begin(attempt)?;
        // Persist host identity before registering. Never hold an account file
        // lock while the user is choosing a workspace in their browser.
        let (host, registration) = {
            let vault = location.open(true).await?.ok_or(STORAGE)?;
            let registration = vault.accounts.sign_in_target(account)?;
            (vault.accounts.host, registration)
        };
        let grant = oauth::authorize(
            &host,
            registration.as_ref(),
            browser::authorize,
            guard.cancelled.clone(),
        )
        .await?;
        // If the local selection or vault changed while the browser was
        // open, revoke this newly issued grant without touching any old one.
        let issued = grant.client_id.clone();
        let refresh = grant
            .session
            .refresh_secret()
            .map(|s| zeroize::Zeroizing::new(s.to_owned()));
        let enabled = matches!(&grant.session, oauth::Session::Plan(_));
        let result = async {
            let mut catalog = self.0.catalog.lock().await;
            let mut vault = location.open(false).await?.ok_or(STORAGE)?;
            if vault.accounts.host != host
                || vault.accounts.sign_in_target(account)? != registration
            {
                return Err(CHANGED);
            }
            let welcome = vault.accounts.install(account, grant)?;
            guard.commit()?;
            let vault = vault.save().await?;
            if enabled {
                *catalog = Catalog::default();
            }
            let mut info = vault.accounts.info(&catalog);
            info.welcome = welcome;
            Ok(info)
        }
        .await;
        if let Err(error) = result {
            if !oauth::revoke(&issued, refresh.as_ref().map(|s| s.as_str())).await {
                return Err(if error == CANCELLED {
                    "CHAT_PLAN_CANCEL_REVOKE_UNCONFIRMED"
                } else {
                    "CHAT_PLAN_SAVE_REVOKE_UNCONFIRMED"
                });
            }
        }
        result
    }

    async fn manage(
        &self,
        location: &Location,
        registry: &ChatRegistry,
        action: Action,
        id: &str,
    ) -> Result<PlanInfo, &'static str> {
        let mut catalog = self.0.catalog.lock().await;
        let mut vault = location.open(false).await?.ok_or(CHANGED)?;
        let mut revocation_unconfirmed = false;
        match action {
            Action::Login => return Err(INVALID),
            Action::Logout => {
                let profile = vault.accounts.profile(id)?;
                let refresh = match (&profile.tokens, &profile.identity) {
                    (Some(tokens), None) => Some(tokens.refresh.as_str()),
                    (None, Some(identity)) => identity.refresh.as_deref(),
                    _ => return Err(CHANGED),
                };
                registry.stop_plan(id);
                revocation_unconfirmed = !oauth::revoke(&profile.client_id, refresh).await;
                vault.accounts.clear(id)?;
                if catalog.id == id {
                    *catalog = Catalog::default();
                }
            }
            Action::Forget => vault.accounts.forget(id)?,
            Action::Select => {
                vault.accounts.select(id)?;
                *catalog = Catalog::default();
            }
            Action::Refresh => {
                vault.accounts.selected(id)?;
                vault = match refresh_if_needed(vault, id).await {
                    Ok(vault) => vault,
                    Err(REAUTH) => {
                        *catalog = Catalog::default();
                        let mut info = location
                            .open(false)
                            .await?
                            .ok_or(STORAGE)?
                            .accounts
                            .info(&catalog);
                        info.issue = Some(REAUTH);
                        return Ok(info);
                    }
                    Err(other) => return Err(other),
                };
                match populate(&vault, id, &mut catalog).await {
                    Ok(()) => {
                        if !vault.accounts.selected(id)?.limited {
                            return Ok(vault.accounts.info(&catalog));
                        }
                        vault.accounts.profile_mut(id)?.limited = false;
                    }
                    Err(error) => {
                        let mut info = vault.accounts.info(&catalog);
                        info.issue = Some(error);
                        return Ok(info);
                    }
                }
            }
        }
        let vault = vault.save().await?;
        let mut info = vault.accounts.info(&catalog);
        info.revocation_unconfirmed = revocation_unconfirmed;
        Ok(info)
    }

    pub(crate) async fn target(
        &self,
        id: &str,
        model: &str,
        request: &Value,
        tools: bool,
    ) -> Result<ChatTarget, &'static str> {
        let location = self.0.location.get().ok_or(CHANGED)?;
        let mut catalog = self.0.catalog.lock().await;
        let vault = location.open(false).await?.ok_or(CHANGED)?;
        let selected = vault.accounts.selected(id)?;
        if selected.limited {
            return Err(LIMIT);
        }
        if catalog.id != id {
            return Err(CHANGED);
        }
        if let Some(issue) = catalog.issue {
            return Err(issue);
        }
        validate_request(&catalog, model, request)?;
        validate_tools(&catalog.models, model, tools)?;
        let vault = refresh_if_needed(vault, id).await?;
        let tokens = vault.accounts.selected(id)?.tokens.as_ref().ok_or(REAUTH)?;
        if catalog.credential.as_ref() != Some(&fingerprint(&tokens.access)) {
            populate(&vault, id, &mut catalog).await?;
            validate_request(&catalog, model, request)?;
            validate_tools(&catalog.models, model, tools)?;
        }
        Ok(ChatTarget::ChatGptPlan(tokens.access.clone()))
    }

    pub(crate) async fn on_error(&self, id: &str, error: &str) {
        let issue = match error {
            LIMIT => LIMIT,
            INELIGIBLE => INELIGIBLE,
            REAUTH => REAUTH,
            _ => return,
        };
        let mut catalog = self.0.catalog.lock().await;
        if catalog.id == id {
            catalog.issue = Some(issue);
        }
        // A confirmed plan limit survives restarts. Only a user-triggered
        // check can resume sending. Ordinary rate limits don't change sessions.
        if issue == LIMIT {
            let Some(location) = self.0.location.get() else {
                return;
            };
            if let Ok(Some(mut vault)) = location.open(false).await {
                if let Ok(profile) = vault.accounts.profile_mut(id) {
                    profile.limited = true;
                    let _ = vault.save().await;
                }
            }
        }
    }
}

fn validate_request(catalog: &Catalog, model: &str, request: &Value) -> Result<(), &'static str> {
    if request.get("max_tokens").is_some() {
        return Err("CHAT_OPTIONS_REJECTED");
    }
    validate_model(&catalog.models, model, request, false)
}

fn fingerprint(access: &str) -> [u8; 32] {
    use ring::digest::{digest, SHA256};
    let mut bytes = [0; 32];
    bytes.copy_from_slice(digest(&SHA256, access.as_bytes()).as_ref());
    bytes
}

async fn populate(vault: &Vault, id: &str, catalog: &mut Catalog) -> Result<(), &'static str> {
    let tokens = vault.accounts.selected(id)?.tokens.as_ref().ok_or(REAUTH)?;
    let models = fetch_catalog(CatalogSource::ChatGpt(&tokens.access)).await;
    *catalog = Catalog {
        id: id.into(),
        credential: Some(fingerprint(&tokens.access)),
        ..Default::default()
    };
    match models {
        Ok(models) => {
            catalog.models = models;
            Ok(())
        }
        Err(error) => {
            catalog.issue = Some(error);
            Err(error)
        }
    }
}

fn due(tokens: &oauth::Tokens, now: u64) -> Result<bool, &'static str> {
    if now.saturating_add(120) < tokens.expires_at {
        return Ok(false);
    }
    if tokens
        .earliest_refresh_at
        .is_some_and(|earliest| earliest > now)
    {
        return if tokens.expires_at > now {
            Ok(false)
        } else {
            Err(UNAVAILABLE)
        };
    }
    Ok(true)
}

async fn refresh_if_needed(mut vault: Vault, id: &str) -> Result<Vault, &'static str> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| INVALID)?
        .as_secs();
    let profile = vault.accounts.selected(id)?;
    let tokens = profile.tokens.as_ref().ok_or(REAUTH)?;
    if !due(tokens, now)? {
        return Ok(vault);
    }
    match oauth::refresh(&profile.client_id, &profile.subject, tokens).await {
        Ok(tokens) => {
            vault.accounts.profile_mut(id)?.tokens = Some(tokens);
            vault.save().await
        }
        Err(REAUTH) => {
            vault.accounts.clear(id)?;
            vault.save().await?;
            Err(REAUTH)
        }
        Err(error) => Err(error),
    }
}

#[tauri::command]
pub async fn chat_plan_manage(
    app: AppHandle,
    state: State<'_, ChatProviders>,
    registry: State<'_, ChatRegistry>,
    action: Action,
    account: Option<String>,
    attempt: Option<String>,
) -> Result<PlanInfo, String> {
    let plan = &state.plan;
    let location = plan.location(&app)?;
    let result = if action == Action::Login {
        plan.login(
            location,
            account.as_deref(),
            attempt.as_deref().ok_or(INVALID)?,
        )
        .await
    } else {
        plan.manage(
            location,
            &registry,
            action,
            account.as_deref().ok_or(INVALID)?,
        )
        .await
    };
    result.map_err(str::to_owned)
}

#[tauri::command]
pub fn chat_plan_cancel(state: State<'_, ChatProviders>, attempt: String) -> bool {
    state.plan.cancel(&attempt)
}

#[tauri::command]
pub async fn chat_plan_usage() -> Result<(), String> {
    browser::usage().map_err(str::to_owned)
}

#[cfg(test)]
mod tests;
