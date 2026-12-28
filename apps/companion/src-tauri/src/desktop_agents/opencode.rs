//! OpenCode ACP 1 client state. The caller owns the process and line transport.
use super::protocol::{Action, Adapter, Catalog, Choice, Prompt};
use serde_json::{json, Value};
use std::collections::HashMap;

enum Request {
    Initialize,
    New,
    Set(&'static str, String),
    Turn,
}

pub(super) struct OpenCode {
    cwd: String,
    session: Option<String>,
    next: u64,
    requests: HashMap<u64, Request>,
    permissions: HashMap<String, (Value, String, String, bool)>,
    catalog: Catalog,
    ready: bool,
    active: bool,
    cancelling: bool,
    kinds: HashMap<String, (&'static str, String)>,
    children: HashMap<String, (String, usize)>,
    background: bool,
    message: Option<String>,
    queued: Option<Prompt>,
}

fn string(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

fn bounded(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && !s.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
}

fn valid_child(child: &str, parent: &str) -> bool {
    child.starts_with("ses_")
        && child != parent
        && child.len() > 4
        && child.len() <= 128
        && child
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_')
}

// Permission previews must contain the complete operation. Refuse suspicious
// values rather than showing a truncated or potentially sensitive preview.
fn safe_preview(s: &str) -> bool {
    if !bounded(s, 4096) {
        return false;
    }
    let lower = s.to_ascii_lowercase();
    ![
        "token=",
        "password",
        "secret",
        "api_key",
        "apikey",
        "authorization",
        "bearer ",
        "-----begin",
        "credential",
        ".env",
        "private_key",
    ]
    .iter()
    .any(|x| lower.contains(x))
}

impl OpenCode {
    pub(super) fn new(cwd: String) -> Self {
        Self {
            cwd,
            session: None,
            next: 1,
            requests: HashMap::new(),
            permissions: HashMap::new(),
            catalog: Catalog::default(),
            ready: false,
            active: false,
            cancelling: false,
            kinds: HashMap::new(),
            children: HashMap::new(),
            background: false,
            message: None,
            queued: None,
        }
    }

    fn request(&mut self, method: &str, params: Value, kind: Request) -> Action {
        let id = self.next;
        self.next += 1;
        self.requests.insert(id, kind);
        Action::Send(json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))
    }

    fn response(id: Value, result: Value) -> Action {
        Action::Send(json!({"jsonrpc":"2.0","id":id,"result":result}))
    }

    fn reject(id: Value) -> Action {
        Self::response(id, json!({"outcome":{"outcome":"cancelled"}}))
    }

    fn options(&mut self, opts: &Value) {
        let Some(options) = opts.as_array() else {
            return;
        };
        for opt in options {
            let id = string(&opt["id"]);
            if id != "model" && id != "mode" {
                continue;
            }
            let Some(values) = opt["options"].as_array() else {
                continue;
            };
            let choices = values
                .iter()
                .filter_map(|v| {
                    let value = string(&v["value"]);
                    if !bounded(value, 256) {
                        return None;
                    }
                    let label = string(&v["name"]);
                    let description = string(&v["description"]);
                    Some(Choice {
                        id: value.to_owned(),
                        label: if bounded(label, 256) {
                            label.to_owned()
                        } else {
                            value.to_owned()
                        },
                        description: if bounded(description, 1024) {
                            description.to_owned()
                        } else {
                            String::new()
                        },
                    })
                })
                .take(4096)
                .collect();
            if id == "model" {
                self.catalog.models = choices;
                self.catalog.model = string(&opt["currentValue"]).to_owned();
            } else {
                self.catalog.agents = choices;
                self.catalog.agent = string(&opt["currentValue"]).to_owned();
            }
        }
    }

    fn commands(&mut self, update: &Value) {
        if let Some(commands) = update["availableCommands"].as_array() {
            // ACP exposes commands and skills in the same list without a
            // discriminator. Both are native slash-invocable capabilities.
            self.catalog.skills = commands
                .iter()
                .filter_map(|v| {
                    let name = string(&v["name"]);
                    if !bounded(name, 128)
                        || !name
                            .chars()
                            .all(|c| c.is_alphanumeric() || "-_:/.".contains(c))
                    {
                        return None;
                    }
                    let desc = string(&v["description"]);
                    Some(Choice {
                        id: name.to_owned(),
                        label: format!("/{name}"),
                        description: if bounded(desc, 1024) {
                            desc.to_owned()
                        } else {
                            String::new()
                        },
                    })
                })
                .take(2048)
                .collect();
        }
    }

    fn continue_prompt(&mut self) -> Vec<Action> {
        let Some(p) = self.queued.as_ref() else {
            return vec![];
        };
        let Some(session) = self.session.clone() else {
            return vec![Action::Failed("protocol")];
        };
        // Set one option at a time and wait for its acknowledgment.
        let change = if p.agent != self.catalog.agent && !p.agent.is_empty() {
            Some(("mode", p.agent.clone()))
        } else if p.model != self.catalog.model && !p.model.is_empty() {
            Some(("model", p.model.clone()))
        } else {
            None
        };
        if let Some((id, value)) = change {
            return vec![self.request(
                "session/set_config_option",
                json!({"sessionId":session,"configId":id,"value":value}),
                Request::Set(id, value),
            )];
        }
        let p = self.queued.take().unwrap();
        let mut prompt = p.text;
        if let Some(skill) = p.skills.first() {
            prompt = format!("/{skill} {prompt}");
        }
        self.cancelling = false;
        if !self.background {
            self.children.clear();
        }
        self.kinds.clear();
        self.message = None;
        self.active = true;
        vec![self.request(
            "session/prompt",
            json!({"sessionId":session,"prompt":[{"type":"text","text":prompt}]}),
            Request::Turn,
        )]
    }

    fn activity(&mut self, u: &Value) -> Vec<Action> {
        let update = string(&u["sessionUpdate"]);
        let actor = self
            .children
            .get(string(&u["_meta"]["opencode/child-session"]["id"]))
            .map(|entry| entry.1);
        if update == "agent_message_chunk" {
            if u["content"]["type"] == "text" {
                if let Some(t) = u["content"]["text"].as_str() {
                    if t.len() <= 1024 * 1024 {
                        let next = string(&u["messageId"]);
                        let mut text = t.to_owned();
                        if bounded(next, 256) {
                            if self
                                .message
                                .as_deref()
                                .is_some_and(|previous| previous != next)
                            {
                                text.insert_str(0, "\n\n");
                            }
                            self.message = Some(next.to_owned());
                        }
                        return vec![Action::Text(text)];
                    }
                }
            }
            return vec![];
        }
        if update == "plan" {
            return u["entries"]
                .as_array()
                .into_iter()
                .flatten()
                .take(100)
                .enumerate()
                .map(|(i, e)| {
                    let status = match string(&e["status"]) {
                        "completed" => "done",
                        "in_progress" => "running",
                        _ => "pending",
                    };
                    // Plan content is public by ACP definition.
                    let content = string(&e["content"]);
                    Action::Activity {
                        id: format!("plan-{}-{i}", actor.unwrap_or_default()),
                        actor,
                        kind: "plan",
                        status,
                        title: "Plan".into(),
                        detail: if safe_preview(content) {
                            content.into()
                        } else {
                            String::new()
                        },
                    }
                })
                .collect();
        }
        if update != "tool_call" && update != "tool_call_update" {
            return vec![];
        }
        let id = string(&u["toolCallId"]);
        if !bounded(id, 256) {
            return vec![];
        }
        let kind = if update == "tool_call_update" {
            self.kinds.get(id).map(|x| x.0).unwrap_or("tool")
        } else {
            let title = string(&u["title"]).to_ascii_lowercase();
            let kind = if title.starts_with("skill ") || title == "skill" {
                "skill"
            } else if title == "subagent"
                || title.starts_with("task ")
                || title.starts_with("agent ")
            {
                "agent"
            } else {
                match string(&u["kind"]) {
                    "execute" => "command",
                    "read" | "edit" | "delete" | "move" => "file",
                    "search" | "fetch" => "search",
                    "think" => return vec![],
                    _ => "tool",
                }
            };
            if self.kinds.len() >= 4096 {
                return vec![];
            }
            let public_title = string(&u["title"]);
            let public_title = if public_title.eq_ignore_ascii_case("subagent") {
                "Subagent dispatch".to_owned()
            } else if public_title.eq_ignore_ascii_case("skill") {
                "Load skill".to_owned()
            } else if safe_preview(public_title) && public_title.len() <= 256 {
                public_title.to_owned()
            } else {
                String::new()
            };
            self.kinds.insert(id.into(), (kind, public_title));
            kind
        };
        let status = match string(&u["status"]) {
            "completed" => "done",
            "failed" => "failed",
            "pending" => "pending",
            "in_progress" | "" => "running",
            _ => "blocked",
        };
        // ACP can end the root turn before a child asks for permission. Trust
        // only structured metadata from a previously observed subagent call.
        // The human-readable tool output never establishes a parent link.
        if kind == "agent" && status == "done" {
            let meta = &u["rawOutput"]["metadata"];
            let child = string(&meta["sessionID"]);
            let root = self.session.as_deref().unwrap_or_default();
            let originating_child = string(&u["_meta"]["opencode/child-session"]["id"]);
            let parent = if originating_child.is_empty() {
                root
            } else {
                originating_child
            };
            if self.children.len() < 256
                && meta["status"] == "running"
                && child != root
                && valid_child(child, parent)
                && (parent == root || self.children.contains_key(parent))
                && self.children.get(child).is_none_or(|p| p.0 == parent)
            {
                let next = self.children.len() + 1;
                self.children
                    .entry(child.to_owned())
                    .or_insert_with(|| (parent.to_owned(), next));
                self.background = true;
            }
        }
        let title = match kind {
            "command" => "Command",
            "file" => "File operation",
            "search" => "Search",
            "skill" => "Skill",
            "agent" => "Agent",
            _ => "Tool",
        };
        let title = self
            .kinds
            .get(id)
            .map(|x| x.1.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(title);
        vec![Action::Activity {
            id: id.into(),
            actor,
            kind,
            status,
            title: title.into(),
            detail: String::new(),
        }]
    }

    fn permission(&mut self, msg: &Value) -> Vec<Action> {
        let id = msg["id"].clone();
        let p = &msg["params"];
        let reject = || vec![Self::reject(id.clone())];
        if !(self.active || self.background) || self.cancelling || id.is_null() {
            return reject();
        }
        let sid = string(&p["sessionId"]);
        let tc = &p["toolCall"];
        let child = &tc["_meta"]["opencode/child-session"];
        let child_id = string(&child["id"]);
        let parent_id = string(&child["parentID"]);
        let root = self.session.as_deref().unwrap_or("");
        let root_request = self.active && sid == root && child_id.is_empty();
        // ACP forwards child permission requests on the root session, with
        // the child ID in metadata and as a tool-call ID prefix.
        let call_id = string(&tc["toolCallId"]);
        let child_request = !child_id.is_empty()
            && (sid == root || sid == child_id)
            && call_id
                .strip_prefix(child_id)
                .is_some_and(|s| s.starts_with(':') && s.len() > 1)
            && self
                .children
                .get(child_id)
                .is_some_and(|p| p.0 == parent_id);
        if !root_request && !child_request {
            return reject();
        }
        let reject = || {
            let call = string(&tc["toolCallId"]);
            let kind = match string(&tc["kind"]) {
                "execute" => "command",
                "read" | "edit" | "delete" | "move" => "file",
                "search" | "fetch" => "search",
                _ => "tool",
            };
            let mut out = Vec::new();
            if bounded(call, 256) {
                out.push(Action::Activity {
                    id: call.into(),
                    actor: self.children.get(child_id).map(|entry| entry.1),
                    kind,
                    status: "blocked",
                    title: "Permission request blocked".into(),
                    detail: "The operation could not be safely reviewed.".into(),
                });
            }
            out.push(Self::reject(id.clone()));
            out
        };
        let options = p["options"].as_array();
        let once = options
            .into_iter()
            .flatten()
            .find(|o| o["kind"] == "allow_once")
            .and_then(|o| o["optionId"].as_str());
        let reject_id = options
            .into_iter()
            .flatten()
            .find(|o| o["kind"] == "reject_once")
            .and_then(|o| o["optionId"].as_str());
        let (Some(once), Some(reject_id)) = (once, reject_id) else {
            return reject();
        };
        let raw = &tc["rawInput"];
        let (kind, detail) = match string(&tc["kind"]) {
            "execute" => {
                if !raw.is_object() || string(&raw["command"]).is_empty() {
                    return reject();
                }
                ("command", format!("Run command\n{raw}"))
            }
            "read" | "search" | "fetch" => {
                let valid = match string(&tc["kind"]) {
                    "read" => !string(&raw["path"]).trim().is_empty(),
                    "fetch" => !string(&raw["url"]).trim().is_empty(),
                    _ => ["query", "pattern", "glob", "path"]
                        .iter()
                        .any(|key| !string(&raw[*key]).trim().is_empty()),
                };
                if !valid {
                    return reject();
                }
                let kind = match string(&tc["kind"]) {
                    "read" => "file",
                    _ => "search",
                };
                (
                    kind,
                    format!(
                        "{}\n{raw}",
                        if kind == "file" {
                            "Read file"
                        } else {
                            "Search"
                        }
                    ),
                )
            }
            "other" if string(&tc["title"]).eq_ignore_ascii_case("skill") => {
                if string(&raw["id"]).trim().is_empty() {
                    return reject();
                }
                ("skill", format!("Load skill\n{raw}"))
            }
            "think" | "other" if string(&tc["title"]).eq_ignore_ascii_case("subagent") => {
                if ["agent", "description", "prompt"]
                    .iter()
                    .any(|key| string(&raw[*key]).trim().is_empty())
                {
                    return reject();
                }
                ("agent", format!("Run agent\n{raw}"))
            }
            "edit" => {
                // A complete diff is required for edits. Paths alone cannot
                // describe the operation being approved.
                let Some(diff) = tc["content"]
                    .as_array()
                    .filter(|xs| xs.len() == 1)
                    .and_then(|xs| xs.first())
                    .filter(|x| x["type"] == "diff")
                else {
                    return reject();
                };
                let path = string(&diff["path"]);
                if path.is_empty() || !diff.get("oldText").is_some() {
                    return reject();
                }
                let new_text = diff["newText"].as_str();
                let Some(new_text) = new_text else {
                    return reject();
                };
                (
                    "file",
                    format!(
                        "Edit file: {path}\n--- previous\n{}\n+++ proposed\n{new_text}",
                        string(&diff["oldText"])
                    ),
                )
            }
            _ => return reject(),
        };
        if !safe_preview(&detail) || !bounded(once, 128) || !bounded(reject_id, 128) {
            return reject();
        }
        let key = format!("permission-{}", self.next);
        self.next += 1;
        self.permissions.insert(
            key.clone(),
            (id, once.into(), reject_id.into(), child_request),
        );
        vec![Action::Permission {
            key,
            kind,
            detail,
            delegated: child_request,
        }]
    }
}

impl Adapter for OpenCode {
    fn start(&mut self) -> Vec<Action> {
        vec![self.request(
            "initialize",
            json!({"protocolVersion":1,"clientCapabilities":{}}),
            Request::Initialize,
        )]
    }

    fn receive(&mut self, msg: Value) -> Vec<Action> {
        if msg["jsonrpc"] != "2.0" {
            return vec![Action::Failed("protocol")];
        }
        if let Some(method) = msg["method"].as_str() {
            if msg.get("id").is_some() {
                if method == "session/request_permission" {
                    return self.permission(&msg);
                }
                return vec![Action::Send(json!({"jsonrpc":"2.0","id":msg["id"],
                    "error":{"code":-32601,"message":"Method not supported"}}))];
            }
            if method != "session/update" {
                return vec![];
            }
            let p = &msg["params"];
            if self.session.as_deref() != Some(string(&p["sessionId"])) {
                return vec![];
            }
            let u = &p["update"];
            if self.active
                && !self.cancelling
                && matches!(
                    string(&u["sessionUpdate"]),
                    "tool_call" | "tool_call_update"
                )
            {
                let child = &u["_meta"]["opencode/child-session"];
                let child_id = string(&child["id"]);
                let parent_id = string(&child["parentID"]);
                let root = self.session.as_deref().unwrap_or("");
                let known_parent = parent_id == root || self.children.contains_key(parent_id);
                if valid_child(child_id, parent_id)
                    && child_id != root
                    && known_parent
                    && self.children.len() < 256
                {
                    let next = self.children.len() + 1;
                    self.children
                        .entry(child_id.into())
                        .or_insert_with(|| (parent_id.into(), next));
                }
            }
            match string(&u["sessionUpdate"]) {
                "available_commands_update" => {
                    self.commands(u);
                    if self.ready {
                        vec![Action::Catalog(self.catalog.clone())]
                    } else {
                        vec![]
                    }
                }
                "config_option_update" => {
                    self.options(&u["configOptions"]);
                    if self.ready {
                        vec![Action::Catalog(self.catalog.clone())]
                    } else {
                        vec![]
                    }
                }
                "agent_message_chunk"
                    if u.get("_meta")
                        .and_then(|m| m.get("opencode/child-session"))
                        .is_some() =>
                {
                    vec![]
                }
                _ if self.active || self.background && !self.cancelling => self.activity(u),
                _ => vec![],
            }
        } else {
            let Some(id) = msg["id"].as_u64() else {
                return vec![];
            };
            let Some(req) = self.requests.remove(&id) else {
                return vec![];
            };
            if msg.get("error").is_some() {
                self.queued = None;
                self.active = false;
                let error = &msg["error"];
                let code = if error["code"] == -32000
                    || string(&error["data"]["errorName"])
                        .to_ascii_lowercase()
                        .contains("auth")
                {
                    "auth"
                } else {
                    match req {
                        Request::Set(..) => "selection",
                        Request::Turn => "turn",
                        _ => "protocol",
                    }
                };
                return vec![Action::Failed(code)];
            }
            let result = &msg["result"];
            match req {
                Request::Initialize => {
                    if result["protocolVersion"] != 1 {
                        return vec![Action::Failed("protocol")];
                    }
                    vec![self.request(
                        "session/new",
                        json!({"cwd":self.cwd,"mcpServers":[]}),
                        Request::New,
                    )]
                }
                Request::New => {
                    let sid = string(&result["sessionId"]);
                    if !bounded(sid, 256) {
                        return vec![Action::Failed("protocol")];
                    }
                    self.session = Some(sid.into());
                    self.options(&result["configOptions"]);
                    self.ready = true;
                    vec![Action::Ready(self.catalog.clone())]
                }
                Request::Set(id, value) => {
                    self.options(&result["configOptions"]);
                    let actual = if id == "mode" {
                        &self.catalog.agent
                    } else {
                        &self.catalog.model
                    };
                    if actual != &value {
                        self.queued = None;
                        return vec![Action::Failed("selection")];
                    }
                    self.continue_prompt()
                }
                Request::Turn => {
                    self.active = false;
                    if self.background && result["stopReason"] == "end_turn" {
                        // An outstanding child review can straddle this response.
                        // Root approvals expire with the root turn.
                        let keys = self
                            .permissions
                            .iter()
                            .filter(|(_, (_, _, _, child))| !child)
                            .map(|(key, _)| key.clone())
                            .collect::<Vec<_>>();
                        let mut out = Vec::new();
                        for key in keys {
                            out.extend(self.decide(&key, false));
                        }
                        out.push(Action::Watching);
                        return out;
                    }
                    self.background = false;
                    let mut out = self.clear_permissions();
                    match string(&result["stopReason"]) {
                        "end_turn" => out.push(Action::Done),
                        "cancelled" => out.push(Action::Done),
                        _ => out.push(Action::Failed("turn")),
                    }
                    out
                }
            }
        }
    }

    fn prompt(&mut self, p: Prompt) -> Vec<Action> {
        if !self.ready || self.active || self.queued.is_some() {
            return vec![Action::Failed("turn")];
        }
        let valid = |v: &str, xs: &[Choice]| v.is_empty() || xs.iter().any(|x| x.id == v);
        if !valid(&p.agent, &self.catalog.agents)
            || !valid(&p.model, &self.catalog.models)
            || p.skills
                .iter()
                .any(|s| s.is_empty() || !valid(s, &self.catalog.skills))
            || p.skills.len() > 1
            || p.text.len() > 1024 * 1024
        {
            return vec![Action::Failed("selection")];
        }
        self.queued = Some(p);
        self.continue_prompt()
    }

    fn decide(&mut self, key: &str, allow: bool) -> Vec<Action> {
        let Some((id, once, reject, child)) = self.permissions.remove(key) else {
            return vec![];
        };
        let selected = if allow && (self.active || self.background && child) && !self.cancelling {
            once
        } else {
            reject
        };
        vec![
            Action::Dismiss(key.into()),
            Self::response(
                id,
                json!({"outcome":{"outcome":"selected","optionId":selected}}),
            ),
        ]
    }

    fn interrupt(&mut self) -> Vec<Action> {
        let mut out = self.clear_permissions();
        if self.active || self.background {
            self.cancelling = true;
            if let Some(sid) = self.session.as_ref() {
                out.push(Action::Send(
                    json!({"jsonrpc":"2.0","method":"session/cancel",
                    "params":{"sessionId":sid}}),
                ));
            }
        }
        out
    }
}

impl OpenCode {
    fn clear_permissions(&mut self) -> Vec<Action> {
        let mut out = Vec::new();
        for (key, (id, _, reject, _)) in self.permissions.drain() {
            out.push(Action::Dismiss(key));
            out.push(Self::response(
                id,
                json!({"outcome":{"outcome":"selected","optionId":reject}}),
            ));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ready() -> OpenCode {
        let mut a = OpenCode::new("/workspace".into());
        a.start();
        a.receive(json!({"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}));
        a.receive(
            json!({"jsonrpc":"2.0","id":2,"result":{"sessionId":"root","configOptions":[
                {"id":"model","currentValue":"p/m","options":[{"value":"p/m","name":"Model"}]},
                {"id":"mode","currentValue":"build","options":[{"value":"build","name":"Build"}]}
            ]}}),
        );
        a
    }

    #[test]
    fn selection_and_followup() {
        let mut a = ready();
        let p = || Prompt {
            text: "hello".into(),
            agent: "build".into(),
            model: "p/m".into(),
            skills: vec![],
        };
        let first = a.prompt(p());
        assert!(matches!(&first[0], Action::Send(v) if v["method"] == "session/prompt"));
        assert_eq!(
            a.receive(json!({"jsonrpc":"2.0","id":3,"result":{"stopReason":"end_turn"}})),
            vec![Action::Done]
        );
        assert!(matches!(&a.prompt(p())[0], Action::Send(v) if v["params"]["sessionId"] == "root"));
        let mut b = ready();
        let mut bad = p();
        bad.skills = vec!["one".into(), "two".into()];
        assert_eq!(b.prompt(bad), vec![Action::Failed("selection")]);
    }

    #[test]
    fn permissions_are_root_only_and_one_time() {
        let mut a = ready();
        a.prompt(Prompt {
            text: "hello".into(),
            ..Default::default()
        });
        let request = |sid: &str| {
            json!({"jsonrpc":"2.0","id":90,"method":"session/request_permission","params":{
                "sessionId":sid,"toolCall":{"kind":"execute","rawInput":{"command":"ls"}},
                "options":[{"kind":"allow_once","optionId":"once"},{"kind":"reject_once","optionId":"reject"}]
            }})
        };
        assert!(
            matches!(&a.receive(request("child"))[0], Action::Send(v) if v["result"]["outcome"]["outcome"] == "cancelled")
        );
        let actions = a.receive(request("root"));
        let Action::Permission { key, .. } = &actions[0] else {
            panic!("permission missing")
        };
        assert!(
            matches!(&a.decide(key, true)[1], Action::Send(v) if v["result"]["outcome"]["optionId"] == "once")
        );
        assert!(a.decide(key, true).is_empty());
        a.interrupt();
        assert!(
            matches!(&a.receive(request("root"))[0], Action::Send(v) if v["result"]["outcome"]["outcome"] == "cancelled")
        );
    }

    #[test]
    fn child_permissions_require_observed_parent_and_call_prefix() {
        let mut a = ready();
        a.prompt(Prompt {
            text: "hello".into(),
            ..Default::default()
        });
        let meta = json!({"opencode/child-session":{"id":"ses_child","parentID":"root","depth":1}});
        let request = |call: &str| {
            json!({"jsonrpc":"2.0","id":90,"method":"session/request_permission","params":{
                "sessionId":"root","toolCall":{"toolCallId":call,"kind":"read","_meta":meta,"rawInput":{"path":"fixture.txt"}},
                "options":[{"kind":"allow_once","optionId":"once"},{"kind":"reject_once","optionId":"reject"}]
            }})
        };
        assert!(matches!(
            &a.receive(request("ses_child:call"))[0],
            Action::Send(_)
        ));
        a.receive(
            json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"root","update":{
                "sessionUpdate":"tool_call","toolCallId":"ses_child:call","kind":"read","_meta":meta
            }}}),
        );
        assert!(matches!(
            &a.receive(request("wrong:call"))[0],
            Action::Send(_)
        ));
        assert!(matches!(
            &a.receive(request("ses_child:call"))[0],
            Action::Permission { kind: "file", .. }
        ));
    }

    #[test]
    fn unsafe_preview_and_private_chunks_are_rejected() {
        let mut a = ready();
        a.prompt(Prompt {
            text: "hello".into(),
            ..Default::default()
        });
        let req = json!({"jsonrpc":"2.0","id":90,"method":"session/request_permission","params":{
            "sessionId":"root","toolCall":{"toolCallId":"call-test","kind":"execute","rawInput":{"command":"echo password=abc"}},
            "options":[{"kind":"allow_once","optionId":"once"},{"kind":"reject_once","optionId":"reject"}]
        }});
        let actions = a.receive(req);
        assert!(matches!(
            &actions[0],
            Action::Activity {
                status: "blocked",
                ..
            }
        ));
        assert!(
            matches!(&actions[1], Action::Send(v) if v["result"]["outcome"]["outcome"] == "cancelled")
        );
        let note = json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"root","update":{
            "sessionUpdate":"agent_thought_chunk","content":{"type":"text","text":"private"}
        }}});
        assert!(a.receive(note).is_empty());
    }
    #[test]
    fn dispatched_child_can_request_a_review_after_the_primary_responds() {
        let mut a = ready();
        a.prompt(Prompt {
            text: "ask explore".into(),
            ..Default::default()
        });
        let update = |u: Value| json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"root","update":u}});
        a.receive(update(json!({"sessionUpdate":"tool_call","title":"subagent","kind":"think","toolCallId":"task","status":"pending"})));
        a.receive(update(json!({"sessionUpdate":"tool_call_update","toolCallId":"task","status":"completed","rawOutput":{"metadata":{"sessionID":"ses_verified","status":"running"}}})));
        let text = |msg: &str| {
            update(
                json!({"sessionUpdate":"agent_message_chunk","messageId":msg,"content":{"type":"text","text":"answer"}}),
            )
        };
        assert_eq!(a.receive(text("one")), vec![Action::Text("answer".into())]);
        assert_eq!(
            a.receive(json!({"jsonrpc":"2.0","id":3,"result":{"stopReason":"end_turn"}})),
            vec![Action::Watching]
        );
        let request = |id: &str| {
            json!({"jsonrpc":"2.0","id":41,"method":"session/request_permission","params":{
                "sessionId":"root","toolCall":{"toolCallId":format!("{id}:read"),"kind":"read","_meta":{"opencode/child-session":{"id":id,"parentID":"root"}},"rawInput":{"path":"fixture.txt"}},
                "options":[{"kind":"allow_once","optionId":"once"},{"kind":"reject_once","optionId":"reject"}]
            }})
        };
        assert!(
            matches!(&a.receive(request("ses_unrelated"))[0],Action::Send(v) if v["result"]["outcome"]["outcome"]=="cancelled")
        );
        let pending = a.receive(request("ses_verified"));
        let [Action::Permission {
            key,
            delegated: true,
            ..
        }] = pending.as_slice()
        else {
            panic!("missing child permission")
        };
        assert!(
            matches!(&a.decide(key,true)[1],Action::Send(v) if v["result"]["outcome"]["optionId"]=="once")
        );
        assert!(a.decide(key, true).is_empty());
        assert_eq!(
            a.receive(text("two")),
            vec![Action::Text("\n\nanswer".into())]
        );
        a.interrupt();
        assert!(
            matches!(&a.receive(request("ses_verified"))[0],Action::Send(v) if v["result"]["outcome"]["outcome"]=="cancelled")
        );
    }
}
