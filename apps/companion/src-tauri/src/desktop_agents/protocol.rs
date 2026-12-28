//! Typed boundary between a desktop runtime's private wire protocol and Companion.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub id: String,
    pub label: String,
    pub description: String,
}
#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub agents: Vec<Choice>,
    pub models: Vec<Choice>,
    pub skills: Vec<Choice>,
    pub agent: String,
    pub model: String,
}
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Prompt {
    pub text: String,
    pub agent: String,
    pub model: String,
    pub skills: Vec<String>,
}
#[derive(Debug, PartialEq)]
pub(super) enum Action {
    Send(Value),
    Ready(Catalog),
    Catalog(Catalog),
    // Stable public item id, kind, status, short human title and detail. Each
    // event replaces the same item. Do not expose raw arguments or outputs.
    Activity {
        id: String,
        actor: Option<usize>,
        kind: &'static str,
        status: &'static str,
        title: String,
        detail: String,
    },
    // Opaque request key, type of operation and the full action for review.
    Permission {
        key: String,
        kind: &'static str,
        detail: String,
        delegated: bool,
    },
    Dismiss(String),
    Text(String),
    Done,
    // The foreground response ended while a native child was dispatched.
    // Keep listening on the same private connection between prompts.
    Watching,
    Failed(&'static str),
}
pub(super) trait Adapter {
    fn start(&mut self) -> Vec<Action>;
    fn receive(&mut self, message: Value) -> Vec<Action>;
    fn prompt(&mut self, prompt: Prompt) -> Vec<Action>;
    fn decide(&mut self, key: &str, allow: bool) -> Vec<Action>;
    fn interrupt(&mut self) -> Vec<Action>;
}
