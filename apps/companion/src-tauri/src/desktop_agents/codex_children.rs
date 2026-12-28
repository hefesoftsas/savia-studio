//! Track only the children this private Codex connection has observed.
//! The installed CLI can announce a child in a completed spawn call without
//! a separate thread/started notification. Never parse an assistant message
//! or a tool's human-readable result to establish a relationship.
use serde_json::Value;
use std::collections::HashMap;

#[derive(Default)]
pub(super) struct Children(HashMap<String, Child>);

struct Child {
    number: usize,
    turn: Option<String>,
    active: bool,
}

impl Children {
    pub fn register(&mut self, thread: &str, root: &str) {
        if thread == root
            || thread.is_empty()
            || thread.len() > 128
            || self.0.len() >= 256
            || !thread
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return;
        }
        let number = self.0.len() + 1;
        self.0.entry(thread.to_owned()).or_insert(Child {
            number,
            active: true,
            turn: None,
        });
    }

    pub fn observe(&mut self, item: &Value, source: &str, root: &str) {
        if source != root && !self.0.contains_key(source) {
            return;
        }
        match item["type"].as_str() {
            Some("collabAgentToolCall")
                if item["senderThreadId"] == source && item["status"] == "completed" =>
            {
                let Some(receivers) = item["receiverThreadIds"].as_array() else {
                    return;
                };
                for id in receivers.iter().take(256).filter_map(Value::as_str) {
                    if item["tool"] == "spawnAgent" {
                        self.register(id, root);
                    }
                    if let Some(child) = self.0.get_mut(id) {
                        match item["agentsStates"][id]["status"].as_str() {
                            Some(
                                "completed" | "errored" | "interrupted" | "shutdown" | "notFound",
                            ) => child.active = false,
                            Some("pendingInit" | "running") => child.active = true,
                            _ => {}
                        }
                    }
                }
            }
            Some("subAgentActivity") if item["kind"] == "started" => {
                if let Some(id) = item["agentThreadId"].as_str() {
                    self.register(id, root);
                }
            }
            Some("subAgentActivity")
                if matches!(item["kind"].as_str(), Some("completed" | "interrupted")) =>
            {
                if let Some(child) = item["agentThreadId"]
                    .as_str()
                    .and_then(|id| self.0.get_mut(id))
                {
                    child.active = false;
                }
            }
            _ => {}
        }
    }

    pub fn start(&mut self, id: &str, turn: &str) {
        if !turn.is_empty() && turn.len() <= 256 {
            if let Some(child) = self.0.get_mut(id) {
                child.turn = Some(turn.to_owned());
                child.active = true;
            }
        }
    }

    pub fn finish(&mut self, id: &str, turn: &str) -> bool {
        let Some(child) = self.0.get_mut(id) else {
            return false;
        };
        if child.turn.as_deref() != Some(turn) {
            return false;
        }
        child.active = false;
        child.turn = None;
        true
    }

    pub fn owner(&self, p: &Value) -> Option<usize> {
        let child = self.0.get(p["threadId"].as_str()?)?;
        let turn = p["turnId"].as_str()?;
        (child.active && child.turn.as_deref() == Some(turn)).then_some(child.number)
    }

    pub fn active(&self) -> bool {
        self.0.values().any(|child| child.active)
    }

    pub fn clear(&mut self) {
        self.0.clear()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_verified_spawns_and_current_child_turns_are_active() {
        let mut family = Children::default();
        let item = json!({"type":"collabAgentToolCall","tool":"spawnAgent","senderThreadId":"root","receiverThreadIds":["child"],"status":"completed"});
        let params = json!({"threadId":"child","turnId":"t"});
        family.observe(&item, "wrong", "root");
        family.start("child", "t");
        assert_eq!(family.owner(&params), None);
        family.observe(&item, "root", "root");
        assert!(family.active());
        family.start("child", "t");
        assert_eq!(family.owner(&params), Some(1));
        assert!(!family.finish("child", "old"));
        assert_eq!(
            family.owner(&json!({"threadId":"child","turnId":"old"})),
            None
        );
        assert!(family.finish("child", "t"));
        assert!(!family.active());
        assert_eq!(family.owner(&params), None);
    }
}
