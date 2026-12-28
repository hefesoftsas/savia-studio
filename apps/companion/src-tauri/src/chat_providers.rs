//! Desktop Chat connections are independent from Runner, workspace and capture
//! credentials. The webview receives catalogs and connection metadata only.
//! A conversation references the provider and model ID, never the credential.
mod endpoint;

use crate::chat_catalog::{
    fetch_catalog, go_snapshot, valid_model_id, CatalogModel, CatalogSource,
};
use savia_runner_inference::ChatTarget;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, State};
use zeroize::Zeroizing;

const STORAGE: &str = "CHAT_PROVIDER_STORAGE";
const CHANGED: &str = "CHAT_PROVIDER_CHANGED";
const INVALID: &str = "CHAT_PROVIDER_INVALID";
const MISSING: &str = "CHAT_PROVIDER_MISSING";
const MODEL: &str = "CHAT_MODEL_UNAVAILABLE";
const OPTIONS: &str = "CHAT_OPTIONS_REJECTED";
const TRAINING: &str = "CHAT_TRAINING_CONFIRMATION";
const GO: &str = "opencode-go";

#[derive(Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ProviderKind {
    #[serde(rename = "opencode-go")]
    Go,
    #[serde(rename = "openai")]
    OpenAi,
    #[serde(rename = "anthropic")]
    Anthropic,
    #[serde(rename = "openrouter")]
    OpenRouter,
    #[serde(rename = "compatible")]
    Compatible,
}
const KINDS: [ProviderKind; 5] = [
    ProviderKind::Go,
    ProviderKind::OpenAi,
    ProviderKind::Anthropic,
    ProviderKind::OpenRouter,
    ProviderKind::Compatible,
];

impl ProviderKind {
    fn id(self) -> &'static str {
        match self {
            Self::Go => GO,
            Self::OpenAi => "openai",
            Self::Anthropic => "anthropic",
            Self::OpenRouter => "openrouter",
            Self::Compatible => "compatible",
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct SavedConnection {
    kind: ProviderKind,
    base: Option<String>,
    key: String,
}

impl Drop for SavedConnection {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.key.zeroize();
    }
}

impl SavedConnection {
    fn check(&self, expected: ProviderKind) -> Result<(), &'static str> {
        if self.kind != expected
            || self.kind == ProviderKind::Go
            || !(4..=2000).contains(&self.key.len())
            || !self.key.bytes().all(|b| b.is_ascii_graphic())
        {
            return Err(INVALID);
        }
        match (&self.base, self.kind) {
            (Some(url), ProviderKind::Compatible)
                if !url.contains(&self.key) && endpoint::canonical_base(url)? == *url =>
            {
                Ok(())
            }
            (_, ProviderKind::Compatible) | (Some(_), _) => Err(endpoint::INVALID),
            (None, _) => Ok(()),
        }
    }
    fn id(&self) -> String {
        self.base
            .as_deref()
            .map(endpoint::identity)
            .unwrap_or_else(|| self.kind.id().into())
    }
    async fn catalog(&self) -> Result<Vec<CatalogModel>, &'static str> {
        let (url, addresses);
        let source = match self.kind {
            ProviderKind::Go => return Err(INVALID),
            ProviderKind::OpenAi => CatalogSource::OpenAi(&self.key),
            ProviderKind::OpenRouter => CatalogSource::OpenRouter(&self.key),
            ProviderKind::Anthropic => CatalogSource::Anthropic(&self.key),
            ProviderKind::Compatible => {
                let base = self.base.as_deref().ok_or(endpoint::INVALID)?;
                addresses = endpoint::resolve(base).await?;
                url = format!("{base}/models");
                CatalogSource::Compatible {
                    key: &self.key,
                    url: &url,
                    addresses: &addresses,
                }
            }
        };
        fetch_catalog(source).await
    }
}

trait Vault {
    fn load(&self, kind: ProviderKind) -> Result<Option<SavedConnection>, &'static str>;
    fn remember(&self, value: &SavedConnection) -> Result<(), &'static str>;
    fn forget(&self, kind: ProviderKind) -> Result<(), &'static str>;
}

struct NativeVault(String);

impl NativeVault {
    fn from_app(app: &AppHandle) -> Self {
        Self(format!("{}.chat-providers-v1", app.config().identifier))
    }
    fn item(&self, kind: ProviderKind) -> Result<keyring::Entry, &'static str> {
        if kind == ProviderKind::Go {
            return Err(INVALID);
        }
        keyring::Entry::new(&self.0, kind.id()).map_err(|_| STORAGE)
    }
}

fn decode(saved: &str, kind: ProviderKind) -> Result<SavedConnection, &'static str> {
    let connection: SavedConnection = serde_json::from_str(saved).map_err(|_| STORAGE)?;
    connection.check(kind).map_err(|_| STORAGE)?;
    Ok(connection)
}

impl Vault for NativeVault {
    fn load(&self, kind: ProviderKind) -> Result<Option<SavedConnection>, &'static str> {
        let encoded = match self.item(kind)?.get_password() {
            Ok(encoded) => Zeroizing::new(encoded),
            Err(keyring::Error::NoEntry) => return Ok(None),
            Err(_) => return Err(STORAGE),
        };
        decode(&encoded, kind).map(Some)
    }
    fn remember(&self, value: &SavedConnection) -> Result<(), &'static str> {
        let encoded = Zeroizing::new(serde_json::to_string(value).map_err(|_| STORAGE)?);
        self.item(value.kind)?
            .set_password(&encoded)
            .map_err(|_| STORAGE)
    }
    fn forget(&self, kind: ProviderKind) -> Result<(), &'static str> {
        match self.item(kind)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(STORAGE),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInfo {
    kind: ProviderKind,
    id: String,
    connected: bool,
    remembered: bool,
    locked: bool,
    live: bool,
    endpoint: Option<String>,
    models: Vec<CatalogModel>,
}

#[derive(Default)]
struct Slot {
    epoch: u64,
    session: Option<Arc<SavedConnection>>,
    remembered: bool,
    live: bool,
    models: Vec<CatalogModel>,
}
impl Slot {
    fn id(&self, kind: ProviderKind) -> String {
        self.session
            .as_ref()
            .map(|s| s.id())
            .unwrap_or_else(|| kind.id().into())
    }
    fn info(&self, kind: ProviderKind, go_ready: bool) -> ProviderInfo {
        ProviderInfo {
            kind,
            id: self.id(kind),
            connected: if kind == ProviderKind::Go {
                go_ready
            } else {
                self.session.is_some()
            },
            remembered: self.remembered,
            locked: false,
            live: self.live,
            endpoint: self.session.as_ref().and_then(|s| s.base.clone()),
            models: self.models.clone(),
        }
    }
    fn restore(kind: ProviderKind, vault: &impl Vault) -> Result<Self, &'static str> {
        if kind == ProviderKind::Go {
            return Ok(Self {
                models: go_snapshot(),
                ..Self::default()
            });
        }
        let session = vault.load(kind)?.map(Arc::new);
        Ok(Self {
            remembered: session.is_some(),
            session,
            ..Self::default()
        })
    }
    fn install(
        &mut self,
        session: Arc<SavedConnection>,
        models: Vec<CatalogModel>,
        remember: bool,
        expected: u64,
        vault: &impl Vault,
    ) -> Result<ProviderInfo, &'static str> {
        let kind = session.kind;
        if self.epoch != expected || self.session.is_some() {
            return Err(CHANGED);
        }
        if models.is_empty() {
            return Err("CHAT_CATALOG_EMPTY");
        }
        if remember {
            vault.remember(&session)?;
        }
        self.epoch += 1;
        self.session = Some(session);
        self.models = models;
        self.live = true;
        self.remembered = remember;
        Ok(self.info(kind, false))
    }
    fn disconnect(
        &mut self,
        kind: ProviderKind,
        id: &str,
        vault: &impl Vault,
    ) -> Result<ProviderInfo, &'static str> {
        if kind == ProviderKind::Go || self.id(kind) != id || self.session.is_none() {
            return Err(CHANGED);
        }
        if self.remembered {
            vault.forget(kind)?;
        }
        *self = Self {
            epoch: self.epoch + 1,
            ..Self::default()
        };
        Ok(self.info(kind, false))
    }
    fn update(
        &mut self,
        epoch: u64,
        result: Result<Vec<CatalogModel>, &'static str>,
    ) -> Result<(), &'static str> {
        if self.epoch != epoch {
            return Err(CHANGED);
        }
        let models = result.and_then(|models| {
            if models.is_empty() {
                Err("CHAT_CATALOG_EMPTY")
            } else {
                Ok(models)
            }
        });
        // A transient outage can use the previous catalog. Loss of access or
        // an empty account catalog invalidates the external allowlist.
        if self.session.is_some()
            && matches!(models, Err("CHAT_ACCESS_DENIED" | "CHAT_CATALOG_EMPTY"))
        {
            self.models.clear();
            self.live = false;
            self.epoch += 1;
        }
        let models = models?;
        self.models = models;
        self.live = true;
        self.epoch += 1;
        Ok(())
    }
}

#[derive(Clone, Default)]
pub struct ChatProviders {
    slots: Arc<Mutex<HashMap<ProviderKind, Slot>>>,
    #[cfg(feature = "personal-chatgpt")]
    pub(crate) plan: crate::chat_plan::Plan,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Listing {
    Api(ProviderInfo),
    #[cfg(feature = "personal-chatgpt")]
    Plan(crate::chat_plan::PlanInfo),
}

fn slot<'a>(
    all: &'a mut HashMap<ProviderKind, Slot>,
    kind: ProviderKind,
    vault: &impl Vault,
) -> Result<&'a mut Slot, &'static str> {
    use std::collections::hash_map::Entry;
    Ok(match all.entry(kind) {
        Entry::Occupied(existing) => existing.into_mut(),
        Entry::Vacant(empty) => empty.insert(Slot::restore(kind, vault)?),
    })
}

impl ChatProviders {
    async fn with_vault<T: Send + 'static>(
        &self,
        app: &AppHandle,
        action: impl FnOnce(&mut HashMap<ProviderKind, Slot>, &NativeVault) -> Result<T, &'static str>
            + Send
            + 'static,
    ) -> Result<T, &'static str> {
        let state = self.slots.clone();
        let vault = NativeVault::from_app(app);
        tauri::async_runtime::spawn_blocking(move || {
            let mut guard = state.lock().map_err(|_| STORAGE)?;
            action(&mut guard, &vault)
        })
        .await
        .map_err(|_| STORAGE)?
    }
    fn find(
        &self,
        id: &str,
    ) -> Result<(ProviderKind, u64, Option<Arc<SavedConnection>>), &'static str> {
        let state = self.slots.lock().map_err(|_| STORAGE)?;
        state
            .iter()
            .find(|(kind, s)| s.id(**kind) == id)
            .map(|(kind, s)| (*kind, s.epoch, s.session.clone()))
            .ok_or(MISSING)
    }
}

#[tauri::command]
pub async fn chat_provider_list(
    app: AppHandle,
    state: State<'_, ChatProviders>,
) -> Result<Vec<Listing>, String> {
    let providers = state
        .with_vault(&app, move |all, vault| {
            let go_ready = savia_runner_inference::runner_ai_ready();
            Ok(KINDS
                .iter()
                .copied()
                .map(|kind| match slot(all, kind, vault) {
                    Ok(s) => s.info(kind, go_ready),
                    Err(_) => ProviderInfo {
                        locked: true,
                        ..Slot::default().info(kind, false)
                    },
                })
                .map(Listing::Api)
                .collect::<Vec<_>>())
        })
        .await?;
    #[cfg(feature = "personal-chatgpt")]
    let providers = {
        let mut items = providers;
        items.insert(1, Listing::Plan(state.plan.list(&app).await));
        items
    };
    Ok(providers)
}

#[tauri::command]
pub async fn chat_provider_connect(
    app: AppHandle,
    state: State<'_, ChatProviders>,
    kind: ProviderKind,
    api_key: String,
    base_url: Option<String>,
    remember: bool,
) -> Result<ProviderInfo, String> {
    let mut attempted = SavedConnection {
        kind,
        key: api_key,
        base: base_url,
    };
    if let Some(ref base) = attempted.base {
        attempted.base = Some(endpoint::canonical_base(base)?);
    }
    attempted.check(kind)?;
    let attempted = Arc::new(attempted);
    let epoch = state
        .with_vault(&app, move |all, vault| {
            let current = slot(all, kind, vault)?;
            if current.session.is_some() {
                return Err(CHANGED);
            }
            Ok(current.epoch)
        })
        .await?;
    // Do not record a key until its own catalog accepts it. A catalog request
    // never contains chat data and never spends generation tokens.
    let models = attempted.catalog().await?;
    state
        .with_vault(&app, move |all, vault| {
            slot(all, kind, vault)?.install(attempted, models, remember, epoch, vault)
        })
        .await
        .map_err(str::to_owned)
}

#[tauri::command]
pub async fn chat_provider_disconnect(
    app: AppHandle,
    state: State<'_, ChatProviders>,
    kind: ProviderKind,
    provider: String,
) -> Result<ProviderInfo, String> {
    state
        .with_vault(&app, move |all, vault| {
            slot(all, kind, vault)?.disconnect(kind, &provider, vault)
        })
        .await
        .map_err(str::to_owned)
}

#[tauri::command]
pub async fn chat_provider_refresh(
    state: State<'_, ChatProviders>,
    provider: String,
) -> Result<ProviderInfo, String> {
    let (kind, epoch, connection) = state.find(&provider)?;
    let models = match kind {
        ProviderKind::Go => fetch_catalog(CatalogSource::OpenCodeGo).await,
        _ => connection.ok_or(MISSING)?.catalog().await,
    };
    let go_ready = kind == ProviderKind::Go && savia_runner_inference::runner_ai_ready();
    let mut all = state.slots.lock().map_err(|_| STORAGE)?;
    let current = all.get_mut(&kind).ok_or(CHANGED)?;
    current.update(epoch, models)?;
    Ok(current.info(kind, go_ready))
}

pub(crate) fn validate_tools(
    models: &[CatalogModel],
    id: &str,
    enabled: bool,
) -> Result<(), &'static str> {
    if enabled && models.iter().any(|m| m.id == id && m.tools == Some(false)) {
        return Err("CHAT_AGENT_UNSUPPORTED");
    }
    Ok(())
}

pub(crate) fn validate_model(
    models: &[CatalogModel],
    id: &str,
    request: &Value,
    agreed: bool,
) -> Result<(), &'static str> {
    if !valid_model_id(id) {
        return Err(MODEL);
    }
    let model = models.iter().find(|m| m.id == id).ok_or(MODEL)?;
    if model.training && !agreed {
        return Err(TRAINING);
    }
    if (!model.temperature && request.get("temperature").is_some())
        || (!model.top_p && request.get("top_p").is_some())
        || (!model.stop && request.get("stop").is_some())
        || request
            .get("reasoning_effort")
            .is_some_and(|e| !model.efforts.iter().any(|v| Some(v.as_str()) == e.as_str()))
        || model
            .output
            .zip(request.get("max_tokens").and_then(Value::as_u64))
            .is_some_and(|(max, n)| n > max)
    {
        return Err(OPTIONS);
    }
    if !model.images
        && request["messages"].as_array().is_some_and(|messages| {
            messages.iter().any(|m| {
                m["content"]
                    .as_array()
                    .is_some_and(|content| content.iter().any(|p| p["type"] == "image_url"))
            })
        })
    {
        return Err("CHAT_IMAGE_UNSUPPORTED");
    }
    Ok(())
}

impl ChatProviders {
    pub async fn target(
        &self,
        provider: &str,
        model: &str,
        request: &Value,
        training_confirmed: bool,
        tools: bool,
    ) -> Result<ChatTarget, &'static str> {
        #[cfg(feature = "personal-chatgpt")]
        if provider.starts_with("chatgpt-") {
            return self.plan.target(provider, model, request, tools).await;
        }
        let (kind, epoch, session) = {
            let mut all = self.slots.lock().map_err(|_| STORAGE)?;
            if provider == GO {
                all.entry(ProviderKind::Go).or_insert_with(|| Slot {
                    models: go_snapshot(),
                    ..Slot::default()
                });
            }
            let (kind, slot) = all
                .iter()
                .find(|(kind, s)| s.id(**kind) == provider)
                .ok_or(MISSING)?;
            if *kind != ProviderKind::Go && slot.session.is_none() {
                return Err(MISSING);
            }
            validate_model(&slot.models, model, request, training_confirmed)?;
            validate_tools(&slot.models, model, tools)?;
            (*kind, slot.epoch, slot.session.clone())
        };
        if kind == ProviderKind::Go {
            return Ok(ChatTarget::OpenCodeGo);
        }
        let session = session.ok_or(MISSING)?;
        match kind {
            ProviderKind::OpenAi => Ok(ChatTarget::OpenAi(session.key.clone())),
            ProviderKind::Anthropic => Ok(ChatTarget::Anthropic(session.key.clone())),
            ProviderKind::OpenRouter => Ok(ChatTarget::OpenRouter(session.key.clone())),
            ProviderKind::Compatible => {
                let base = session.base.as_deref().ok_or(MISSING)?;
                let addresses = endpoint::resolve(base).await?;
                // A disconnect or rebind during DNS resolution invalidates this send.
                if self.find(provider)?.1 != epoch {
                    return Err(CHANGED);
                }
                Ok(ChatTarget::Compatible {
                    key: session.key.clone(),
                    url: format!("{base}/chat/completions"),
                    addresses,
                })
            }
            ProviderKind::Go => Err(INVALID),
        }
    }
}

#[cfg(test)]
mod tests;
