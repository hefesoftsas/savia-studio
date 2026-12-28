//! Ephemeral, native-only state for one model's tool loop. The UI can provide
//! local tool results, but cannot invent prior model calls or replay items.
use super::{agent, WireProtocol};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

const INVALID: &str = "CHAT_AGENT_INVALID";
const MAX_STATE: usize = 1024 * 1024;

#[derive(Default)]
struct History {
    steps: Vec<Value>,
    replays: Vec<Value>,
    outstanding: Option<Value>,
}

#[derive(Default, Clone)]
pub struct AgentMemory(Arc<Mutex<History>>);

pub struct AgentRound {
    memory: AgentMemory,
    input: Value,
}

impl AgentRound {
    pub fn new(
        memory: AgentMemory,
        tools: &[String],
        results: Vec<Value>,
    ) -> Result<Self, &'static str> {
        if tools.is_empty()
            || tools.len() > 5
            || results.len() > 4
            || serde_json::to_vec(&results).map_err(|_| INVALID)?.len() > 140 * 1024
        {
            return Err(INVALID);
        }
        let input = {
            let mut previous = memory.0.lock().map_err(|_| INVALID)?;
            match previous.outstanding.take() {
                Some(calls) if !results.is_empty() => {
                    if previous.steps.len() >= 5 {
                        return Err("CHAT_AGENT_LIMIT");
                    }
                    previous
                        .steps
                        .push(json!({"calls":calls,"results": results}));
                }
                None if results.is_empty() && previous.steps.is_empty() => (),
                _ => return Err(INVALID),
            }
            json!({"tools":tools,"steps":previous.steps})
        };
        Ok(Self { input, memory })
    }

    pub(super) fn prepare(
        self,
        request: &mut Value,
        protocol: WireProtocol,
    ) -> Result<ToolResponse, &'static str> {
        {
            let state = self.memory.0.lock().map_err(|_| INVALID)?;
            agent::prepare(request, protocol, &self.input, &state.replays)?;
        }
        if serde_json::to_vec(request).map_err(|_| INVALID)?.len() > crate::MAX_REQUEST_BYTES {
            return Err("RUNNER_AI_REQUEST_TOO_LARGE");
        }
        Ok(ToolResponse {
            parser: agent::ToolStream::new(protocol, &self.input)?,
            responses: protocol == WireProtocol::Responses,
            state: self.memory,
        })
    }
}

pub(super) struct ToolResponse {
    parser: agent::ToolStream,
    responses: bool,
    state: AgentMemory,
}

impl ToolResponse {
    // A completed response is public data only. Encrypted continuation items
    // stay in this process and are tied to the original model and account.
    pub(super) fn feed(&mut self, data: &[u8]) -> Result<(bool, Option<Value>), &'static str> {
        if !self.parser.event(data)? {
            return Ok((false, None));
        }
        let Some(result) = self.parser.output()? else {
            return Ok((true, None));
        };
        let mut state = self.state.0.lock().map_err(|_| INVALID)?;
        if state.steps.len() >= 5 {
            return Err("CHAT_AGENT_LIMIT");
        }
        if self.responses {
            state.replays.push(self.parser.replay());
            if serde_json::to_vec(&state.replays)
                .map_err(|_| INVALID)?
                .len()
                > MAX_STATE
            {
                return Err("RUNNER_AI_REQUEST_TOO_LARGE");
            }
        }
        state.outstanding = Some(result.get("calls").ok_or(INVALID)?.clone());
        Ok((true, Some(result)))
    }
}
