//! In-flight agent continuations live only in the native host. A follow-up must
//! match the original destination, model, context and allowed tools exactly.
use super::valid_id;
use ring::digest::{digest, SHA256};
use savia_runner_inference::{AgentMemory, AgentRound};
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const INVALID: &str = "CHAT_AGENT_INVALID";
const TTL: Duration = Duration::from_secs(120);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentStep {
    run_id: String,
    tools: Vec<String>,
    results: Vec<Value>,
}

struct Pending {
    #[cfg(feature = "personal-chatgpt")]
    provider: String,
    binding: Vec<u8>,
    memory: AgentMemory,
    busy: bool,
    last: Instant,
    marker: Arc<()>,
}

#[derive(Clone, Default)]
pub(super) struct Runs(Arc<Mutex<HashMap<String, Pending>>>);

pub(crate) struct RoundGuard {
    runs: Runs,
    id: String,
    marker: Arc<()>,
    keep: bool,
}

impl Runs {
    pub(super) fn begin(
        &self,
        step: AgentStep,
        request_id: &str,
        session: &str,
        provider: &str,
        model: &str,
        request: &Value,
    ) -> Result<(AgentRound, RoundGuard), &'static str> {
        let AgentStep {
            run_id,
            tools,
            results,
        } = step;
        if !valid_id(&run_id)
            || (run_id == request_id) != results.is_empty()
            || tools.len() > 5
            || tools.iter().any(|name| name.len() > 32)
        {
            return Err(INVALID);
        }
        let bytes = serde_json::to_vec(&(session, provider, model, request, &tools))
            .map_err(|_| INVALID)?;
        let binding = digest(&SHA256, &bytes).as_ref().to_vec();
        let mut runs = self.0.lock().map_err(|_| INVALID)?;
        runs.retain(|_, item| item.busy || item.last.elapsed() < TTL);
        if results.is_empty() {
            if runs.contains_key(&run_id) || runs.len() >= super::MAX_ACTIVE {
                return Err(INVALID);
            }
            runs.insert(
                run_id.clone(),
                Pending {
                    #[cfg(feature = "personal-chatgpt")]
                    provider: provider.to_owned(),
                    binding: binding.clone(),
                    memory: AgentMemory::default(),
                    busy: false,
                    last: Instant::now(),
                    marker: Arc::new(()),
                },
            );
        }
        let current = runs.get_mut(&run_id).ok_or(INVALID)?;
        if current.busy || current.binding != binding {
            return Err(INVALID);
        }
        current.busy = true;
        let guard = RoundGuard {
            runs: self.clone(),
            id: run_id,
            marker: current.marker.clone(),
            keep: false,
        };
        let memory = current.memory.clone();
        drop(runs);
        Ok((AgentRound::new(memory, &tools, results)?, guard))
    }

    pub(super) fn end(&self, id: &str) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    }

    #[cfg(feature = "personal-chatgpt")]
    pub(super) fn forget(&self, provider: &str) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|_, r| r.provider != provider);
    }
}

impl RoundGuard {
    pub(crate) fn wait_for_results(&mut self) {
        self.keep = true;
    }
}

impl Drop for RoundGuard {
    fn drop(&mut self) {
        let mut runs = self.runs.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(current) = runs.get_mut(&self.id) {
            if !Arc::ptr_eq(&current.marker, &self.marker) {
                return;
            }
            if self.keep {
                current.busy = false;
                current.last = Instant::now();
            } else {
                runs.remove(&self.id);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const ID: &str = "00000000-0000-4000-8000-000000000011";
    const NEXT: &str = "00000000-0000-4000-8000-000000000012";

    fn step(next: bool) -> AgentStep {
        AgentStep {
            run_id: ID.into(),
            tools: vec!["calculator".into()],
            results: if next {
                vec![json!({"id":"a", "text":"2","isError":false})]
            } else {
                vec![]
            },
        }
    }

    #[test]
    fn requires_a_native_call_and_preserves_scope() {
        let runs = Runs::default();
        let request = json!({"messages":[]});
        let start = || runs.begin(step(false), ID, "a", "p", "m", &request);
        assert!(runs
            .begin(step(true), NEXT, "a", "p", "m", &request)
            .is_err());
        let (_, mut guard) = start().unwrap();
        assert!(start().is_err());
        assert!(runs
            .begin(step(true), NEXT, "a", "p", "m", &request)
            .is_err());
        guard.wait_for_results();
        drop(guard);
        for (session, provider, model) in [("b", "p", "m"), ("a", "other", "m"), ("a", "p", "new")]
        {
            assert!(runs
                .begin(step(true), NEXT, session, provider, model, &request)
                .is_err());
            assert_eq!(runs.0.lock().unwrap().len(), 1);
        }
        assert!(runs
            .begin(step(true), NEXT, "a", "p", "m", &json!({}))
            .is_err());
        assert_eq!(runs.0.lock().unwrap().len(), 1);
        // A syntactically valid result cannot manufacture an outstanding model call.
        assert!(runs
            .begin(step(true), NEXT, "a", "p", "m", &request)
            .is_err());
        assert!(runs.0.lock().unwrap().is_empty());
    }

    #[test]
    fn stale_guards_cannot_restore_or_remove_a_reused_run() {
        let runs = Runs::default();
        let start = || runs.begin(step(false), ID, "a", "p", "m", &Value::Null);
        let (_, old) = start().unwrap();
        runs.end(ID);
        let (_, mut current) = start().unwrap();
        drop(old);
        assert!(start().is_err());
        current.wait_for_results();
        drop(current);
        runs.0.lock().unwrap().get_mut(ID).unwrap().last = Instant::now() - TTL;
        assert!(start().is_ok());
        assert!(runs.0.lock().unwrap().is_empty());
    }
}
