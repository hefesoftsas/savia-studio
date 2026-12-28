use savia_runner_inference::ChatCancellation;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[path = "chat_runs.rs"]
mod chat_runs;
pub use chat_runs::AgentStep;

const MAX_ACTIVE: usize = 32;
const MAX_PENDING: usize = 256;
const PENDING_TTL: Duration = Duration::from_secs(60);

struct Entry {
    #[cfg(feature = "personal-chatgpt")]
    provider: Option<String>,
    cancellation: ChatCancellation,
    pending: bool,
    created: Instant,
}

#[derive(Clone, Default)]
pub struct ChatRegistry(Arc<Mutex<HashMap<String, Entry>>>, chat_runs::Runs);

pub struct ChatGuard {
    registry: ChatRegistry,
    id: String,
}

fn valid_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
}

impl ChatRegistry {
    pub(super) fn agent_round(
        &self,
        step: AgentStep,
        request_id: &str,
        session: &str,
        provider: &str,
        model: &str,
        request: &serde_json::Value,
    ) -> Result<(savia_runner_inference::AgentRound, chat_runs::RoundGuard), &'static str> {
        self.1
            .begin(step, request_id, session, provider, model, request)
    }

    pub(super) fn end_agent(&self, id: &str) {
        self.1.end(id);
    }

    pub fn start(&self, id: &str) -> Result<(ChatGuard, ChatCancellation), &'static str> {
        if !valid_id(id) {
            return Err("RUNNER_AI_INVALID_REQUEST");
        }
        let id = id.to_ascii_lowercase();
        let mut entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
        entries.retain(|_, entry| !entry.pending || entry.created.elapsed() < PENDING_TTL);
        if let Some(entry) = entries.get(&id) {
            if entry.pending {
                entries.remove(&id);
                return Err("CHAT_CANCELLED");
            }
            return Err("RUNNER_AI_INVALID_REQUEST");
        }
        if entries.values().filter(|entry| !entry.pending).count() >= MAX_ACTIVE {
            return Err("RUNNER_AI_UNAVAILABLE");
        }
        let cancellation = ChatCancellation::default();
        entries.insert(
            id.clone(),
            Entry {
                #[cfg(feature = "personal-chatgpt")]
                provider: None,
                cancellation: cancellation.clone(),
                pending: false,
                created: Instant::now(),
            },
        );
        Ok((
            ChatGuard {
                registry: self.clone(),
                id,
            },
            cancellation,
        ))
    }

    #[cfg(feature = "personal-chatgpt")]
    pub fn bind_plan(&self, id: &str, provider: &str) {
        if let Some(entry) = self
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get_mut(&id.to_ascii_lowercase())
        {
            entry.provider = Some(provider.to_owned());
        }
    }

    #[cfg(feature = "personal-chatgpt")]
    pub fn stop_plan(&self, provider: &str) {
        self.1.forget(provider);
        let entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
        for entry in entries
            .values()
            .filter(|e| e.provider.as_deref() == Some(provider))
        {
            entry.cancellation.cancel();
        }
    }

    pub fn cancel(&self, id: &str) -> bool {
        if !valid_id(id) {
            return false;
        }
        let id = id.to_ascii_lowercase();
        let mut entries = self.0.lock().unwrap_or_else(|e| e.into_inner());
        entries.retain(|_, entry| !entry.pending || entry.created.elapsed() < PENDING_TTL);
        if let Some(entry) = entries.get(&id) {
            return entry.cancellation.cancel();
        }
        // IPC cancellation can arrive before the generate command is scheduled.
        if entries.values().filter(|entry| entry.pending).count() >= MAX_PENDING {
            return false;
        }
        let cancellation = ChatCancellation::default();
        cancellation.cancel();
        entries.insert(
            id,
            Entry {
                #[cfg(feature = "personal-chatgpt")]
                provider: None,
                cancellation,
                pending: true,
                created: Instant::now(),
            },
        );
        true
    }
}

impl Drop for ChatGuard {
    fn drop(&mut self) {
        if let Some(entry) = self
            .registry
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.id)
        {
            entry.cancellation.cancel();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "00000000-0000-4000-8000-000000000001";

    #[test]
    fn cancellation_before_start_and_duplicate_start() {
        let registry = ChatRegistry::default();
        assert!(!registry.cancel("invalid"));
        assert!(registry.cancel(ID));
        assert!(!registry.cancel(ID));
        assert!(matches!(registry.start(ID), Err("CHAT_CANCELLED")));
        let (guard, cancellation) = registry.start(ID).unwrap();
        assert!(matches!(
            registry.start(ID),
            Err("RUNNER_AI_INVALID_REQUEST")
        ));
        assert!(registry.cancel(ID));
        assert!(!cancellation.cancel());
        drop(guard);
        assert!(registry.start(ID).is_ok());
    }

    #[test]
    fn dropping_guard_cancels_detached_work() {
        let registry = ChatRegistry::default();
        let (guard, cancellation) = registry.start(ID).unwrap();
        drop(guard);
        assert!(cancellation.is_cancelled());
        assert!(registry.start(ID).is_ok());
    }

    #[cfg(feature = "personal-chatgpt")]
    #[test]
    fn stopping_an_account_leaves_other_providers_running() {
        let registry = ChatRegistry::default();
        let other = "00000000-0000-4000-8000-000000000002";
        let (_one, first) = registry.start(ID).unwrap();
        let (_two, second) = registry.start(other).unwrap();
        registry.bind_plan(ID, "chatgpt-a");
        registry.bind_plan(other, "chatgpt-b");
        registry.stop_plan("chatgpt-a");
        assert!(first.is_cancelled() && !second.is_cancelled());
    }

    #[test]
    fn guard_releases_capacity() {
        let registry = ChatRegistry::default();
        let mut guards = Vec::new();
        for index in 0..MAX_ACTIVE {
            guards.push(
                registry
                    .start(&format!("00000000-0000-4000-8000-{index:012x}"))
                    .unwrap()
                    .0,
            );
        }
        assert!(matches!(
            registry.start(ID),
            Err("RUNNER_AI_INVALID_REQUEST")
        ));
        assert!(matches!(
            registry.start("00000000-0000-4000-8000-ffffffffffff"),
            Err("RUNNER_AI_UNAVAILABLE")
        ));
        guards.pop();
        assert!(registry
            .start("00000000-0000-4000-8000-ffffffffffff")
            .is_ok());
    }
}
