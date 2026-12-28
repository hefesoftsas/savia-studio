use super::{
    oauth::{Grant, IdentityOnly, Returning, Session, Tokens},
    CHANGED, INVALID, REAUTH,
};
use crate::chat_catalog::CatalogModel;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;
use zeroize::Zeroizing;

pub(super) const LIMIT: &str = "CHAT_PLAN_LIMIT";
pub(super) const INELIGIBLE: &str = "CHAT_PLAN_INELIGIBLE";
const MAX_PROFILES: usize = 16;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Accounts {
    pub host: String,
    pub active: Option<String>,
    pub registrations: Vec<Registration>,
    welcomed: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Registration {
    // This random profile ID, never a client ID or subject, is the only
    // account identifier allowed in a conversation, preset or IPC response.
    pub id: String,
    pub client_id: String,
    pub subject: String,
    pub tokens: Option<Tokens>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub identity: Option<IdentityOnly>,
    pub limited: bool,
    label: String,
}

#[derive(Default)]
pub(super) struct Catalog {
    pub credential: Option<[u8; 32]>,
    pub id: String,
    pub models: Vec<CatalogModel>,
    pub issue: Option<&'static str>,
}

// No serde flattening of any persisted type. The webview gets only this
// projection, with a masked account label and no issuer credentials.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanInfo {
    kind: &'static str,
    id: String,
    connected: bool,
    remembered: bool,
    locked: bool,
    live: bool,
    endpoint: Option<String>,
    models: Vec<CatalogModel>,
    accounts: Vec<AccountView>,
    pub(super) welcome: bool,
    pub(super) revocation_unconfirmed: bool,
    pub(super) issue: Option<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AccountView {
    id: String,
    label: String,
    connected: bool,
    needs_consent: bool,
}

impl PlanInfo {
    pub(super) fn empty(locked: bool) -> Self {
        Self {
            kind: "chatgpt",
            id: "chatgpt".into(),
            connected: false,
            remembered: false,
            locked,
            live: false,
            endpoint: None,
            models: vec![],
            accounts: vec![],
            welcome: false,
            revocation_unconfirmed: false,
            issue: None,
        }
    }
}

impl Accounts {
    pub(super) fn new() -> Self {
        Self {
            host: Uuid::new_v4().urn().to_string(),
            active: None,
            registrations: vec![],
            welcomed: false,
        }
    }
    pub(super) fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        let mut clients = HashSet::new();
        self.host.starts_with("urn:uuid:")
            && Uuid::parse_str(&self.host).is_ok()
            && self.registrations.len() <= MAX_PROFILES
            && self.registrations.iter().all(|r| {
                r.id.strip_prefix("chatgpt-").is_some_and(|id| {
                    id.len() == 32 && id.bytes().all(|b| matches!(b,b'0'..=b'9'|b'a'..=b'f'))
                }) && ids.insert(&r.id)
                    && clients.insert(&r.client_id)
                    && r.client_id.starts_with("oaiapp_")
                    && !r.subject.is_empty()
                    && r.label.len() <= 140
                    && !r.label.chars().any(char::is_control)
                    && r.identity.as_ref().is_none_or(|i| {
                        r.tokens.is_none()
                            && !i.id_token.is_empty()
                            && i.refresh.as_ref().is_none_or(|s| !s.is_empty())
                    })
                    && r.tokens.as_ref().is_none_or(|t| {
                        !t.access.is_empty()
                            && !t.refresh.is_empty()
                            && !t.id_token.is_empty()
                            && [
                                "resource.invoke",
                                "chatgpt.tokens.use.direct",
                                "offline_access",
                            ]
                            .iter()
                            .all(|scope| t.scopes.iter().any(|s| s == scope))
                    })
            })
            && self.active.as_ref().is_none_or(|id| {
                self.registrations
                    .iter()
                    .any(|r| r.id == *id && r.tokens.is_some())
            })
    }

    pub(super) fn profile(&self, id: &str) -> Result<&Registration, &'static str> {
        self.registrations
            .iter()
            .find(|r| r.id == id)
            .ok_or(CHANGED)
    }
    pub(super) fn profile_mut(&mut self, id: &str) -> Result<&mut Registration, &'static str> {
        self.registrations
            .iter_mut()
            .find(|r| r.id == id)
            .ok_or(CHANGED)
    }
    pub(super) fn selected(&self, id: &str) -> Result<&Registration, &'static str> {
        if self.active.as_deref() != Some(id) {
            return Err(CHANGED);
        }
        let profile = self.profile(id)?;
        profile.tokens.as_ref().ok_or(REAUTH)?;
        Ok(profile)
    }
    pub(super) fn sign_in_target(
        &self,
        id: Option<&str>,
    ) -> Result<Option<Returning>, &'static str> {
        if let Some(id) = id {
            let profile = self.profile(id)?;
            if profile.tokens.is_some() {
                return Err(CHANGED);
            }
            Ok(Some(Returning {
                client_id: profile.client_id.clone(),
                subject: profile.subject.clone(),
                consent_hint: profile
                    .identity
                    .as_ref()
                    .map(|i| Zeroizing::new(i.id_token.clone())),
            }))
        } else if self.registrations.len() >= MAX_PROFILES {
            Err("CHAT_PLAN_CAPACITY")
        } else {
            Ok(None)
        }
    }
    pub(super) fn install(
        &mut self,
        account: Option<&str>,
        grant: Grant,
    ) -> Result<bool, &'static str> {
        let previous = self.sign_in_target(account)?;
        let Grant {
            client_id,
            subject,
            email,
            session,
        } = grant;
        let (tokens, identity) = match session {
            Session::Plan(tokens) => (Some(tokens), None),
            Session::Identity(identity) => (None, Some(identity)),
        };
        let enabled = tokens.is_some();
        let id = if let Some(expected) = previous {
            if expected.client_id != client_id || expected.subject != subject {
                return Err(INVALID);
            }
            let profile = self.profile_mut(account.ok_or(INVALID)?)?;
            profile.tokens = tokens;
            profile.identity = identity;
            profile.id.clone()
        } else {
            if self.registrations.iter().any(|r| r.client_id == client_id) {
                return Err(CHANGED);
            }
            let id = format!("chatgpt-{}", Uuid::new_v4().simple());
            let label = account_label(email.as_deref(), &id);
            self.registrations.push(Registration {
                id: id.clone(),
                client_id,
                subject,
                label,
                tokens,
                identity,
                limited: false,
            });
            id
        };
        // An identity-only grant must not displace a working account or
        // consume the first-use notice before plan access is enabled.
        if !enabled {
            return Ok(false);
        }
        self.active = Some(id);
        let first = !self.welcomed;
        self.welcomed = true;
        Ok(first)
    }
    pub(super) fn select(&mut self, id: &str) -> Result<(), &'static str> {
        self.profile(id)?.tokens.as_ref().ok_or(REAUTH)?;
        self.active = Some(id.to_owned());
        Ok(())
    }
    pub(super) fn clear(&mut self, id: &str) -> Result<(), &'static str> {
        let profile = self.profile_mut(id)?;
        profile.tokens = None;
        profile.identity = None;
        if self.active.as_deref() == Some(id) {
            self.active = None;
        }
        Ok(())
    }
    pub(super) fn forget(&mut self, id: &str) -> Result<(), &'static str> {
        let profile = self.profile(id)?;
        if profile.tokens.is_some() || profile.identity.is_some() {
            return Err(CHANGED);
        }
        self.registrations.retain(|r| r.id != id);
        Ok(())
    }
    pub(super) fn info(&self, catalog: &Catalog) -> PlanInfo {
        let mut info = PlanInfo::empty(false);
        info.accounts = self
            .registrations
            .iter()
            .map(|r| AccountView {
                id: r.id.clone(),
                label: r.label.clone(),
                connected: r.tokens.is_some(),
                needs_consent: r.identity.is_some(),
            })
            .collect();
        if let Some(active) = self.active.as_deref().and_then(|id| self.selected(id).ok()) {
            info.connected = true;
            info.remembered = true;
            info.id = active.id.clone();
            if catalog.id == active.id {
                info.models = catalog.models.clone();
                info.issue = catalog.issue;
                info.live = !info.models.is_empty() && info.issue.is_none();
            }
            if active.limited {
                info.live = false;
                info.issue = Some(LIMIT);
            }
        }
        info
    }
}

fn account_label(email: Option<&str>, id: &str) -> String {
    let suffix = &id[id.len() - 6..];
    if let Some((local, domain)) = email.and_then(|s| s.split_once('@')) {
        if let Some(first) = local.chars().next() {
            let domain: String = domain.chars().take(55).collect();
            return format!("{first}•••@{domain} · {suffix}");
        }
    }
    format!("ChatGPT · {suffix}")
}
