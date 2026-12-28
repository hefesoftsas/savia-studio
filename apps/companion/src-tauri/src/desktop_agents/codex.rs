//! Synchronous bridge for the Codex app-server JSON-RPC protocol.
//! The transport owns process lifetime; this module only returns effects.
use super::codex_children::Children;
use super::protocol::{Action, Adapter, Catalog, Choice, Prompt};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

pub(super) struct Codex {
    cwd: String,
    next: u64,
    requests: HashMap<u64, &'static str>,
    catalog: Catalog,
    skills: HashMap<String, (String, String)>,
    thread: Option<String>,
    turn: Option<String>,
    last_turn: Option<String>,
    turn_request: Option<u64>,
    interrupt_rpc: Option<u64>,
    children: Children,
    active: bool,
    cancelling: bool,
    cancel_failure: Option<&'static str>,
    interrupt_sent: bool,
    initialized: bool,
    dead: bool,
    ready: bool,
    pending_catalog: HashSet<&'static str>,
    provider: Option<String>,
    messages: HashMap<String, String>,
    patches: HashMap<String, Value>,
    approvals: HashMap<String, Approval>,
}

struct Approval {
    id: Value,
    patch: Option<String>,
    child: Option<String>,
}

fn scoped_id(actor: Option<usize>, id: String) -> String {
    match actor {
        Some(number) => format!("child-{number}:{id}"),
        None => id,
    }
}

fn string(v: &Value, key: &str) -> Option<String> {
    v.get(key)?
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}
fn safe_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
fn safe_skill_name(s: &str) -> bool {
    s.len() <= 200 && s.split(':').all(safe_name)
}
fn public_filename(path: &str) -> Option<String> {
    let name = Path::new(path).file_name()?.to_str()?;
    if name.len() > 80
        || name.starts_with('.')
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return None;
    }
    let lower = name.to_ascii_lowercase();
    if [
        "secret",
        "token",
        "password",
        "credential",
        "private",
        "auth",
        "key",
        "env",
    ]
    .iter()
    .any(|part| lower.contains(part))
    {
        return None;
    }
    Some(name.to_owned())
}
fn public_command(command: &str) -> Option<String> {
    // Never forward shell arguments, expansions, environment variables or output.
    let mut words = command.split_whitespace();
    let exe = words.next()?;
    let exe = Path::new(exe).file_name()?.to_str()?;
    if matches!(exe, "sh" | "bash" | "zsh") {
        let flag = words.next()?;
        if !matches!(flag, "-c" | "-lc") {
            return None;
        }
        let command = words.next()?.trim_start_matches(['\'', '"']);
        return public_command(command);
    }
    if [
        "git", "rg", "ls", "cat", "pwd", "sed", "head", "tail", "find", "cargo", "pnpm", "node",
        "python", "python3", "npm", "tsc", "rustc", "rustfmt", "go", "make", "pytest", "wc",
        "sort", "diff", "mkdir", "cp", "mv", "rm",
    ]
    .contains(&exe)
    {
        Some(exe.to_owned())
    } else {
        None
    }
}
fn label(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(240).collect()
}
fn choice(id: String, name: String, description: String) -> Choice {
    Choice {
        id,
        label: label(&name),
        description: label(&description),
    }
}
fn fail_code(error: &Value, fallback: &'static str) -> &'static str {
    // Classify locally; server error messages can contain secrets.
    let text = error.to_string().to_ascii_lowercase();
    if [
        "unauthorized",
        "authentication",
        "not logged in",
        "invalid api key",
        "401",
        "403",
    ]
    .iter()
    .any(|s| text.contains(s))
    {
        "auth"
    } else if ["rate limit", "quota", "usage limit", "429"]
        .iter()
        .any(|s| text.contains(s))
    {
        "limit"
    } else {
        fallback
    }
}

impl Codex {
    pub(super) fn new(cwd: String) -> Self {
        Self {
            cwd,
            next: 1,
            requests: HashMap::new(),
            catalog: Catalog::default(),
            skills: HashMap::new(),
            thread: None,
            turn: None,
            last_turn: None,
            turn_request: None,
            interrupt_rpc: None,
            children: Children::default(),
            active: false,
            cancelling: false,
            cancel_failure: None,
            interrupt_sent: false,
            initialized: false,
            dead: false,
            ready: false,
            pending_catalog: HashSet::new(),
            provider: None,
            messages: HashMap::new(),
            patches: HashMap::new(),
            approvals: HashMap::new(),
        }
    }
    fn request(&mut self, method: &'static str, params: Value) -> Action {
        let id = self.next;
        self.next += 1;
        self.requests.insert(id, method);
        Action::Send(json!({"id":id,"method":method,"params":params}))
    }
    fn fail(&mut self, code: &'static str) -> Vec<Action> {
        let mut out = self.clear_turn(false);
        if !self.ready {
            self.dead = true;
        }
        out.push(Action::Failed(code));
        out
    }
    fn clear_turn(&mut self, watch: bool) -> Vec<Action> {
        let mut out = vec![];
        self.approvals.retain(|key, approval| {
            if watch && approval.child.is_some() {
                return true;
            }
            out.push(Action::Dismiss(key.clone()));
            false
        });
        self.active = false;
        self.cancelling = false;
        self.cancel_failure = None;
        self.interrupt_sent = false;
        if let Some(turn) = self.turn.take() {
            self.last_turn = Some(turn);
        }
        self.turn_request = None;
        self.interrupt_rpc = None;
        if !watch {
            self.children.clear();
        }
        self.messages.clear();
        if !watch {
            self.patches.clear();
        }
        out
    }
    fn begin_catalog(&mut self) -> Vec<Action> {
        self.pending_catalog = ["skills/list", "model/list", "config/read"]
            .into_iter()
            .collect();
        vec![
            self.request("skills/list", json!({"cwds":[self.cwd]})),
            self.request("model/list", json!({"modelProvider":self.provider})),
            self.request(
                "config/read",
                json!({"cwd":self.cwd,"includeLayers":false,"excludeOrigins":true}),
            ),
        ]
    }
    fn catalog_done(&mut self, method: &'static str) -> Vec<Action> {
        self.pending_catalog.remove(method);
        if self.pending_catalog.is_empty() {
            if self.ready {
                vec![Action::Catalog(self.catalog.clone())]
            } else {
                self.ready = true;
                vec![Action::Ready(self.catalog.clone())]
            }
        } else {
            vec![]
        }
    }
    fn current(&self, p: &Value) -> bool {
        if self.cancelling {
            return false;
        }
        let Some(thread) = p.get("threadId").and_then(Value::as_str) else {
            return false;
        };
        if self.thread.as_deref() == Some(thread) {
            self.active
                && self
                    .turn
                    .as_deref()
                    .is_some_and(|t| p.get("turnId").and_then(Value::as_str) == Some(t))
        } else {
            self.children.owner(p).is_some()
        }
    }
    fn interrupt_request(&mut self) -> Vec<Action> {
        if self.interrupt_sent {
            return vec![];
        }
        if let (Some(thread), Some(turn)) = (self.thread.clone(), self.turn.clone()) {
            self.interrupt_sent = true;
            self.interrupt_rpc = Some(self.next);
            vec![self.request("turn/interrupt", json!({"threadId":thread,"turnId":turn}))]
        } else {
            vec![]
        }
    }
    fn reply(id: &Value, decision: &str) -> Action {
        Action::Send(json!({"id":id,"result":{"decision":decision}}))
    }
    fn reject(id: &Value) -> Action {
        Action::Send(json!({"id":id,"error":{"code":-32601,"message":"Unsupported request"}}))
    }
    fn blocked(&mut self, kind: &'static str, reply: Action) -> Vec<Action> {
        let id = format!("blocked-approval-{}", self.next);
        self.next += 1;
        vec![
            reply,
            Action::Activity {
                id,
                actor: None,
                kind,
                status: "blocked",
                title: "Approval blocked".into(),
                detail: String::new(),
            },
        ]
    }
    fn approval(&mut self, method: &str, id: &Value, p: &Value) -> Vec<Action> {
        let supported = matches!(
            method,
            "item/commandExecution/requestApproval" | "item/fileChange/requestApproval"
        );
        if !supported {
            return if self.current(p) {
                self.blocked("other", Self::reject(id))
            } else {
                vec![Self::reject(id)]
            };
        }
        if !self.current(p) {
            return vec![Self::reply(id, "decline")];
        }
        let actor = self.children.owner(p);
        let item_id = string(p, "itemId").map(|id| scoped_id(actor, id));
        let op = if method == "item/commandExecution/requestApproval" {
            // A proposed exec policy amendment is optional. Only the one-time
            // "accept" decision is ever sent, so it grants no persistent rule.
            if p.get("kind").and_then(Value::as_str).unwrap_or("command") != "command"
                || !p["networkApprovalContext"].is_null()
                || !p["proposedNetworkPolicyAmendments"].is_null()
                || p.get("availableDecisions").is_some_and(|v| {
                    !v.is_null()
                        && !v
                            .as_array()
                            .is_some_and(|a| a.iter().any(|d| d.as_str() == Some("accept")))
                })
            {
                None
            } else {
                match (string(p, "command"), string(p, "cwd")) {
                    (Some(command), Some(cwd))
                        if command.len() <= 8192
                            && cwd.len() <= 2048
                            && !command.contains('\0')
                            && !cwd.contains('\0') =>
                    {
                        Some(("command", format!("Directory: {cwd}\nCommand: {command}")))
                    }
                    _ => None,
                }
            }
        } else {
            if !p["grantRoot"].is_null() {
                None
            } else {
                let changes = item_id.as_ref().and_then(|i| self.patches.get(i));
                match changes.and_then(Value::as_array) {
                    Some(changes) if !changes.is_empty() && changes.len() <= 30 => {
                        let mut details = Vec::new();
                        for change in changes {
                            let (Some(path), Some(diff)) = (
                                string(change, "path"),
                                change.get("diff").and_then(Value::as_str),
                            ) else {
                                details.clear();
                                break;
                            };
                            let kind = change
                                .get("kind")
                                .and_then(|v| v.get("type"))
                                .and_then(Value::as_str)
                                .unwrap_or("change");
                            details.push(format!("{kind}: {path}\n{diff}"));
                        }
                        let detail = details.join("\n\n");
                        if !detail.is_empty() && detail.len() <= 16384 && !detail.contains('\0') {
                            Some(("file", detail))
                        } else {
                            None
                        }
                    }
                    _ => None,
                }
            }
        };
        if let Some((kind, detail)) = op {
            let key = format!("approval-{}", self.next);
            self.next += 1;
            let patch = if kind == "file" { item_id } else { None };
            self.approvals.insert(
                key.clone(),
                Approval {
                    id: id.clone(),
                    patch,
                    child: actor.and_then(|_| string(p, "threadId")),
                },
            );
            vec![Action::Permission {
                key,
                kind,
                detail,
                delegated: actor.is_some(),
            }]
        } else {
            self.blocked(
                if method == "item/fileChange/requestApproval" {
                    "file"
                } else {
                    "command"
                },
                Self::reply(id, "decline"),
            )
        }
    }
    fn activity(&self, item: &Value, finished: bool) -> Option<Action> {
        let id = string(item, "id")?;
        let mut detail = String::new();
        let (kind, title) = match item.get("type")?.as_str()? {
            "commandExecution" => {
                let skill = item
                    .get("commandActions")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .find_map(|a| {
                        if a.get("type").and_then(Value::as_str) != Some("read") {
                            return None;
                        }
                        let path = a.get("path")?.as_str()?;
                        self.skills
                            .values()
                            .find(|(_, p)| p == path)
                            .map(|(name, _)| name)
                    });
                match skill {
                    Some(name) => ("skill", format!("Read skill: {name}")),
                    None => {
                        detail = item
                            .get("commandActions")
                            .and_then(Value::as_array)
                            .into_iter()
                            .flatten()
                            .find_map(|a| {
                                a.get("command")
                                    .and_then(Value::as_str)
                                    .and_then(public_command)
                            })
                            .or_else(|| {
                                item.get("command")
                                    .and_then(Value::as_str)
                                    .and_then(public_command)
                            })
                            .unwrap_or_default();
                        ("command", "Run command".to_owned())
                    }
                }
            }
            "fileChange" => {
                detail = item
                    .get("changes")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|c| {
                        c.get("path")
                            .and_then(Value::as_str)
                            .and_then(public_filename)
                    })
                    .take(10)
                    .collect::<Vec<_>>()
                    .join(", ");
                ("file", "Change files".to_owned())
            }
            "mcpToolCall" => {
                let server = string(item, "server")
                    .filter(|s| safe_name(s))
                    .unwrap_or_else(|| "MCP".into());
                let tool = string(item, "tool")
                    .filter(|s| safe_name(s))
                    .unwrap_or_else(|| "tool".into());
                ("tool", format!("{server}: {tool}"))
            }
            "dynamicToolCall" => (
                "tool",
                format!(
                    "Tool: {}",
                    string(item, "tool")
                        .filter(|s| safe_name(s))
                        .unwrap_or_else(|| "tool".into())
                ),
            ),
            "collabAgentToolCall" | "subAgentActivity" => {
                detail = match item.get("tool").and_then(Value::as_str) {
                    Some("spawnAgent") => "Spawn",
                    Some("sendInput" | "sendMessage") => "Message",
                    Some("wait") => "Wait",
                    Some("resumeAgent") => "Resume",
                    Some("closeAgent") => "Close",
                    Some("interruptAgent") => "Interrupt",
                    Some("followupTask") => "Follow up",
                    Some("listAgents") => "List",
                    _ => "",
                }
                .into();
                ("agent", "Subagent activity".to_owned())
            }
            "webSearch" => ("search", "Web search".to_owned()),
            "plan" => ("plan", "Plan".to_owned()),
            _ => return None,
        };
        let status = match item.get("status").and_then(Value::as_str) {
            Some("failed" | "interrupted") => "failed",
            Some("declined") => "blocked",
            _ if finished => "done",
            _ => "running",
        };
        Some(Action::Activity {
            id,
            actor: None,
            kind,
            status,
            title,
            detail,
        })
    }
    fn notification(&mut self, method: &str, p: &Value) -> Vec<Action> {
        if method == "serverRequest/resolved" {
            if let Some(id) = p.get("requestId") {
                let keys: Vec<_> = self
                    .approvals
                    .iter()
                    .filter(|(_, approval)| &approval.id == id)
                    .map(|(key, _)| key.clone())
                    .collect();
                for key in &keys {
                    self.approvals.remove(key);
                }
                return keys.into_iter().map(Action::Dismiss).collect();
            }
            return vec![];
        }
        if method == "thread/started" {
            if self.active {
                if let Some(t) = p.get("thread") {
                    if t.get("parentThreadId").and_then(Value::as_str) == self.thread.as_deref() {
                        if let Some(id) = string(t, "id") {
                            self.children
                                .register(&id, self.thread.as_deref().unwrap_or_default());
                        }
                    }
                }
            }
            return vec![];
        }
        if method == "turn/started" {
            if let (Some(thread), Some(turn)) = (p["threadId"].as_str(), p["turn"]["id"].as_str()) {
                self.children.start(thread, turn);
            }
            if self.active
                && p.get("threadId").and_then(Value::as_str) == self.thread.as_deref()
                && self.turn.is_none()
            {
                let turn = p.get("turn").and_then(|t| string(t, "id"));
                if turn.is_some() && turn != self.last_turn {
                    self.turn = turn;
                }
                if self.cancelling {
                    return self.interrupt_request();
                }
            }
            return vec![];
        }
        if method == "turn/completed" {
            let t = &p["turn"];
            if let (Some(thread), Some(turn)) = (p["threadId"].as_str(), t["id"].as_str()) {
                if self.children.finish(thread, turn) {
                    let mut out = vec![];
                    self.approvals.retain(|key, req| {
                        if req.child.as_deref() != Some(thread) {
                            return true;
                        }
                        out.push(Action::Dismiss(key.clone()));
                        false
                    });
                    if !self.active && !self.children.active() {
                        out.extend(self.clear_turn(false));
                        out.push(if t["status"] == "completed" {
                            Action::Done
                        } else {
                            Action::Failed("turn")
                        });
                    }
                    return out;
                }
            }
            if !self.active
                || p.get("threadId").and_then(Value::as_str) != self.thread.as_deref()
                || self.turn.as_deref() != t.get("id").and_then(Value::as_str)
                || self.turn.is_none()
            {
                return vec![];
            }
            let cancelling = self.cancelling;
            let failure = self.cancel_failure;
            let watch = failure.is_none()
                && !cancelling
                && t["status"] == "completed"
                && self.children.active();
            let mut out = self.clear_turn(watch);
            if watch {
                out.push(Action::Watching);
                return out;
            }
            if let Some(code) = failure {
                out.push(Action::Failed(code));
                return out;
            }
            match t.get("status").and_then(Value::as_str) {
                Some("completed" | "interrupted") => out.push(Action::Done),
                _ if cancelling => out.push(Action::Done),
                _ => out.push(Action::Failed(fail_code(&t["error"], "turn"))),
            }
            return out;
        }
        if method == "skills/changed" && self.ready && !self.pending_catalog.contains("skills/list")
        {
            self.pending_catalog.insert("skills/list");
            return vec![self.request("skills/list", json!({"cwds":[self.cwd],"forceReload":true}))];
        }
        if !self.current(p) {
            return vec![];
        }
        let actor = self.children.owner(p);
        match method {
            "item/agentMessage/delta"
                if p.get("threadId").and_then(Value::as_str) == self.thread.as_deref() =>
            {
                let (Some(id), Some(delta)) =
                    (string(p, "itemId"), p.get("delta").and_then(Value::as_str))
                else {
                    return vec![];
                };
                let size = self.messages.get(&id).map_or(0, String::len);
                if size + delta.len() > 1_048_576 || self.messages.len() >= 1024 && size == 0 {
                    self.cancel_failure = Some("limit");
                    return self.interrupt();
                }
                let entry = self.messages.entry(id).or_default();
                entry.push_str(delta);
                vec![Action::Text(delta.to_owned())]
            }
            "item/started" | "item/completed" => {
                let item = &p["item"];
                let finished = method == "item/completed";
                if finished {
                    if let (Some(source), Some(root)) =
                        (p["threadId"].as_str(), self.thread.as_deref())
                    {
                        self.children.observe(item, source, root);
                    }
                }
                let mut out = Vec::new();
                if item.get("type").and_then(Value::as_str) == Some("agentMessage")
                    && finished
                    && p.get("threadId").and_then(Value::as_str) == self.thread.as_deref()
                {
                    if let (Some(id), Some(text)) =
                        (string(item, "id"), item.get("text").and_then(Value::as_str))
                    {
                        let seen = self.messages.remove(&id).unwrap_or_default();
                        if let Some(rest) = text.strip_prefix(&seen) {
                            if !rest.is_empty() && rest.len() <= 1_048_576 {
                                out.push(Action::Text(rest.to_owned()));
                            }
                        }
                    }
                }
                if item.get("type").and_then(Value::as_str) == Some("fileChange") {
                    if let (Some(id), Some(changes)) = (string(item, "id"), item.get("changes")) {
                        self.patches.insert(scoped_id(actor, id), changes.clone());
                    }
                }
                if let Some(mut a) = self.activity(item, finished) {
                    if let Action::Activity {
                        id, actor: owner, ..
                    } = &mut a
                    {
                        *owner = actor;
                        *id = scoped_id(actor, std::mem::take(id));
                    }
                    out.push(a);
                }
                out
            }
            "item/fileChange/patchUpdated" => {
                let mut out = Vec::new();
                if let (Some(id), Some(changes)) = (string(p, "itemId"), p.get("changes")) {
                    let id = scoped_id(actor, id);
                    if self.patches.get(&id) != Some(changes) {
                        let keys: Vec<_> = self
                            .approvals
                            .iter()
                            .filter(|(_, approval)| approval.patch.as_ref() == Some(&id))
                            .map(|(key, _)| key.clone())
                            .collect();
                        for key in keys {
                            if let Some(request) = self.approvals.remove(&key) {
                                out.push(Self::reply(&request.id, "decline"));
                                out.push(Action::Dismiss(key));
                            }
                        }
                    }
                    self.patches.insert(id, changes.clone());
                }
                out
            }
            "item/mcpToolCall/progress" => {
                // Progress messages may contain tool output; do not forward them.
                vec![]
            }
            "turn/plan/updated" => {
                let Some(steps) = p.get("plan").and_then(Value::as_array) else {
                    return vec![];
                };
                let status =
                    if !steps.is_empty() && steps.iter().all(|s| s["status"] == "completed") {
                        "done"
                    } else if steps
                        .iter()
                        .any(|s| matches!(s["status"].as_str(), Some("inProgress" | "in_progress")))
                    {
                        "running"
                    } else {
                        "pending"
                    };
                let detail = steps
                    .iter()
                    .take(40)
                    .filter_map(|s| {
                        let step = s.get("step")?.as_str()?;
                        let status = s.get("status")?.as_str()?;
                        Some(format!("{}: {}", label(status), label(step)))
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
                vec![Action::Activity {
                    id: scoped_id(actor, "turn-plan".into()),
                    actor,
                    kind: "plan",
                    status,
                    title: "Plan".into(),
                    detail,
                }]
            }
            _ => vec![],
        }
    }
}

impl Adapter for Codex {
    fn start(&mut self) -> Vec<Action> {
        if self.initialized || self.dead {
            return vec![];
        }
        self.initialized = true;
        vec![self.request(
            "initialize",
            json!({
                "clientInfo":{"name":"savia_companion","title":"Savia Companion","version":"1"},
                "capabilities":{"experimentalApi":false,"requestAttestation":false}
            }),
        )]
    }

    fn receive(&mut self, message: Value) -> Vec<Action> {
        if let Some(method) = message.get("method").and_then(Value::as_str) {
            let p = &message["params"];
            if let Some(id) = message.get("id") {
                if self.dead {
                    return vec![Self::reject(id)];
                }
                return self.approval(method, id, p);
            }
            if self.dead {
                return vec![];
            }
            return self.notification(method, p);
        }
        let Some(id) = message.get("id").and_then(Value::as_u64) else {
            return vec![];
        };
        let Some(method) = self.requests.remove(&id) else {
            return vec![];
        };
        if method == "turn/start" && self.turn_request != Some(id)
            || method == "turn/interrupt" && self.interrupt_rpc != Some(id)
        {
            return vec![];
        }
        if self.dead {
            return vec![];
        }
        if let Some(err) = message.get("error") {
            if method == "turn/interrupt" && !self.active {
                return vec![];
            }
            // A refresh failure leaves the previous catalog intact.
            if self.ready && matches!(method, "skills/list" | "model/list" | "config/read") {
                self.pending_catalog.remove(method);
                return vec![];
            }
            return self.fail(fail_code(err, if self.ready { "turn" } else { "protocol" }));
        }
        let Some(result) = message.get("result") else {
            return self.fail("protocol");
        };
        match method {
            "initialize" => {
                if result.get("userAgent").and_then(Value::as_str).is_none() {
                    return self.fail("protocol");
                }
                vec![
                    Action::Send(json!({"method":"initialized","params":{}})),
                    self.request(
                        "thread/start",
                        json!({
                            "cwd":self.cwd, "ephemeral":true, "sandbox":"read-only",
                            "approvalPolicy":"on-request", "approvalsReviewer":"user"
                        }),
                    ),
                ]
            }
            "thread/start" => {
                if result.get("approvalPolicy").and_then(Value::as_str) != Some("on-request")
                    || result.get("approvalsReviewer").and_then(Value::as_str) != Some("user")
                    || result
                        .get("sandbox")
                        .and_then(|s| s.get("type"))
                        .and_then(Value::as_str)
                        != Some("readOnly")
                    || result
                        .get("sandbox")
                        .and_then(|s| s.get("networkAccess"))
                        .and_then(Value::as_bool)
                        != Some(false)
                    || result
                        .get("thread")
                        .and_then(|t| t.get("ephemeral"))
                        .and_then(Value::as_bool)
                        != Some(true)
                {
                    return self.fail("permission");
                }
                let Some(thread) = result.get("thread").and_then(|t| string(t, "id")) else {
                    return self.fail("protocol");
                };
                self.thread = Some(thread);
                self.provider = string(result, "modelProvider");
                let Some(model) = string(result, "model") else {
                    return self.fail("protocol");
                };
                self.catalog.model = model;
                self.catalog.agent = "codex".into();
                self.catalog.agents = vec![choice(
                    "codex".into(),
                    "Codex".into(),
                    "Native main agent".into(),
                )];
                self.begin_catalog()
            }
            "skills/list" => {
                let Some(data) = result.get("data").and_then(Value::as_array) else {
                    return self.fail("protocol");
                };
                let mut skills = HashMap::new();
                let mut choices = Vec::new();
                let mut duplicates = HashSet::new();
                for entry in data
                    .iter()
                    .filter(|e| e.get("cwd").and_then(Value::as_str) == Some(self.cwd.as_str()))
                {
                    for skill in entry
                        .get("skills")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                    {
                        if skill.get("enabled").and_then(Value::as_bool) != Some(true) {
                            continue;
                        }
                        let (Some(name), Some(path)) =
                            (string(skill, "name"), string(skill, "path"))
                        else {
                            continue;
                        };
                        if !safe_skill_name(&name)
                            || path.len() > 4096
                            || path.chars().any(char::is_control)
                            || !Path::new(&path).is_absolute()
                            || Path::new(&path).file_name().and_then(|f| f.to_str())
                                != Some("SKILL.md")
                        {
                            continue;
                        }
                        if skills.contains_key(&name) {
                            duplicates.insert(name.clone());
                            continue;
                        }
                        skills.insert(name.clone(), (name.clone(), path));
                        choices.push(choice(
                            name.clone(),
                            name,
                            string(skill, "description").unwrap_or_default(),
                        ));
                    }
                }
                for duplicate in duplicates {
                    skills.remove(&duplicate);
                }
                choices.retain(|c| skills.contains_key(&c.id));
                choices.sort_by(|a, b| a.id.cmp(&b.id));
                self.skills = skills;
                self.catalog.skills = choices;
                self.catalog_done(method)
            }
            "model/list" => {
                let Some(data) = result.get("data").and_then(Value::as_array) else {
                    return self.fail("protocol");
                };
                for model in data {
                    if model.get("hidden").and_then(Value::as_bool) == Some(true) {
                        continue;
                    }
                    let Some(id) = string(model, "model") else {
                        continue;
                    };
                    if id.len() > 200 || id.chars().any(char::is_control) {
                        continue;
                    }
                    if self.catalog.models.iter().any(|c| c.id == id) {
                        continue;
                    }
                    self.catalog.models.push(choice(
                        id.clone(),
                        string(model, "displayName").unwrap_or(id),
                        string(model, "description").unwrap_or_default(),
                    ));
                }
                if let Some(cursor) = string(result, "nextCursor") {
                    if cursor.len() > 4096 || self.catalog.models.len() > 1000 {
                        return self.fail("limit");
                    }
                    return vec![self.request(
                        "model/list",
                        json!({"modelProvider":self.provider,"cursor":cursor}),
                    )];
                }
                if !self
                    .catalog
                    .models
                    .iter()
                    .any(|c| c.id == self.catalog.model)
                {
                    let model = self.catalog.model.clone();
                    self.catalog.models.push(choice(
                        model.clone(),
                        model,
                        "Configured model".into(),
                    ));
                }
                self.catalog_done(method)
            }
            "config/read" => {
                let Some(config) = result.get("config").and_then(Value::as_object) else {
                    return self.fail("protocol");
                };
                let mut agents = vec![choice(
                    "codex".into(),
                    "Codex".into(),
                    "Native main agent".into(),
                )];
                if let Some(roles) = config.get("agents").and_then(Value::as_object) {
                    for (name, role) in roles {
                        // Scalar settings such as max_threads are not roles. Require
                        // an explicit native role config file and description.
                        if !safe_name(name)
                            || !role
                                .get("config_file")
                                .and_then(Value::as_str)
                                .is_some_and(|s| !s.is_empty())
                        {
                            continue;
                        }
                        let Some(description) = string(role, "description") else {
                            continue;
                        };
                        agents.push(choice(
                            format!("role:{name}"),
                            name.clone(),
                            format!("Request delegation: {description}"),
                        ));
                    }
                }
                agents[1..].sort_by(|a, b| a.id.cmp(&b.id));
                self.catalog.agents = agents;
                self.catalog_done(method)
            }
            "turn/start" => {
                if !self.active {
                    return vec![];
                }
                let Some(turn) = result.get("turn").and_then(|t| string(t, "id")) else {
                    return self.fail("protocol");
                };
                if self.turn.as_ref().is_some_and(|t| t != &turn) {
                    return self.fail("protocol");
                }
                self.turn = Some(turn);
                if self.cancelling {
                    self.interrupt_request()
                } else {
                    vec![]
                }
            }
            "turn/interrupt" => vec![],
            _ => vec![],
        }
    }

    fn prompt(&mut self, prompt: Prompt) -> Vec<Action> {
        if self.dead || !self.ready || self.active {
            return vec![Action::Failed("selection")];
        }
        if prompt.text.trim().is_empty()
            || prompt.text.len() > 1_048_576
            || prompt.skills.len() > 100
            || !self.catalog.agents.iter().any(|a| a.id == prompt.agent)
            || !self.catalog.models.iter().any(|m| m.id == prompt.model)
        {
            return vec![Action::Failed("selection")];
        }
        let mut selected = HashSet::new();
        let mut inputs = Vec::new();
        for id in &prompt.skills {
            let Some((name, path)) = self.skills.get(id) else {
                return vec![Action::Failed("selection")];
            };
            if !selected.insert(id.clone()) {
                return vec![Action::Failed("selection")];
            }
            inputs.push(json!({"type":"skill","name":name,"path":path}));
        }
        let text = if let Some(role) = prompt.agent.strip_prefix("role:") {
            // Codex has no role selector for the main thread. This requests
            // native delegation; the main agent decides whether it can spawn.
            format!("Delegate this task to the configured Codex agent role `{role}` when available. Report the result.\n\n{}", prompt.text)
        } else {
            prompt.text
        };
        inputs.insert(0, json!({"type":"text","text":text,"text_elements":[]}));
        self.active = true;
        // A turn override persists on the thread. Set the selected model on
        // every turn so switching back to the configured model also works.
        let params = json!({"threadId":self.thread,"input":inputs,"model":prompt.model});
        self.turn_request = Some(self.next);
        vec![self.request("turn/start", params)]
    }

    fn decide(&mut self, key: &str, allow: bool) -> Vec<Action> {
        let Some(req) = self.approvals.remove(key) else {
            return vec![];
        };
        vec![Self::reply(
            &req.id,
            if allow
                && (self.active || req.child.is_some() && self.children.active())
                && !self.cancelling
            {
                "accept"
            } else {
                "decline"
            },
        )]
    }

    fn interrupt(&mut self) -> Vec<Action> {
        if !(self.active || self.children.active()) || self.cancelling {
            return vec![];
        }
        self.cancelling = true;
        let mut out = Vec::new();
        for (key, req) in self.approvals.drain() {
            out.push(Self::reply(&req.id, "decline"));
            out.push(Action::Dismiss(key));
        }
        out.extend(self.interrupt_request());
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn activity_details_only_show_known_commands_and_safe_basenames() {
        assert_eq!(
            public_command("/bin/zsh -lc 'cat fixture.txt'").as_deref(),
            Some("cat")
        );
        assert_eq!(
            public_command("git status --secret").as_deref(),
            Some("git")
        );
        assert_eq!(public_command("env SECRET=value"), None);
        assert_eq!(
            public_filename("/workspace/src/main.rs").as_deref(),
            Some("main.rs")
        );
        assert_eq!(public_filename("/workspace/.env"), None);
        assert_eq!(public_filename("/workspace/private-key.pem"), None);
    }

    fn sends(actions: &[Action], method: &str) -> Value {
        actions
            .iter()
            .find_map(|a| match a {
                Action::Send(v) if v.get("method").and_then(Value::as_str) == Some(method) => {
                    Some(v.clone())
                }
                _ => None,
            })
            .expect("request")
    }
    fn response(c: &mut Codex, request: &Value, result: Value) -> Vec<Action> {
        c.receive(json!({"id":request["id"],"result":result}))
    }
    fn setup() -> Codex {
        let mut c = Codex::new("/workspace".into());
        let init = sends(&c.start(), "initialize");
        let start = sends(
            &response(&mut c, &init, json!({"userAgent":"test"})),
            "thread/start",
        );
        let catalog = response(
            &mut c,
            &start,
            json!({
                "thread":{"id":"thread","ephemeral":true}, "model":"configured",
                "modelProvider":"native", "approvalPolicy":"on-request", "approvalsReviewer":"user",
                "sandbox":{"type":"readOnly","networkAccess":false}
            }),
        );
        let skills = sends(&catalog, "skills/list");
        let models = sends(&catalog, "model/list");
        let config = sends(&catalog, "config/read");
        assert_eq!(models["params"]["modelProvider"], "native");
        response(
            &mut c,
            &skills,
            json!({"data":[{"cwd":"/workspace","skills":[
                {"name":"review","path":"/workspace/.agents/skills/review/SKILL.md","enabled":true,"description":"Review"},
                {"name":"disabled","path":"/workspace/SKILL.md","enabled":false}
            ]}]}),
        );
        response(
            &mut c,
            &models,
            json!({"data":[{"model":"alternate","displayName":"Alternate"}],"nextCursor":null}),
        );
        let ready = response(
            &mut c,
            &config,
            json!({"config":{"agents":{
                "reviewer":{"description":"Review code","config_file":"reviewer.toml"},"max_threads":4
            }}}),
        );
        assert!(matches!(ready.as_slice(), [Action::Ready(_)]));
        c
    }
    fn prompt() -> Prompt {
        Prompt {
            text: "Inspect the repository".into(),
            agent: "role:reviewer".into(),
            model: "alternate".into(),
            skills: vec!["review".into()],
        }
    }
    fn begin(c: &mut Codex) -> Value {
        let request = sends(&c.prompt(prompt()), "turn/start");
        response(c, &request, json!({"turn":{"id":"turn"}}));
        request
    }
    #[test]
    fn policy_is_verified_before_ready() {
        let mut c = Codex::new("/workspace".into());
        let init = sends(&c.start(), "initialize");
        let start = sends(
            &response(&mut c, &init, json!({"userAgent":"test"})),
            "thread/start",
        );
        let out = response(
            &mut c,
            &start,
            json!({"thread":{"id":"t","ephemeral":true},
            "approvalPolicy":"on-request","approvalsReviewer":"user",
            "sandbox":{"type":"workspaceWrite","networkAccess":false}}),
        );
        assert_eq!(out, vec![Action::Failed("permission")]);
    }
    #[test]
    fn native_selection_and_streaming() {
        let mut c = setup();
        let req = begin(&mut c);
        assert_eq!(req["params"]["model"], "alternate");
        assert_eq!(req["params"]["input"][1]["type"], "skill");
        assert_eq!(
            req["params"]["input"][1]["path"],
            "/workspace/.agents/skills/review/SKILL.md"
        );
        let delta = json!({"method":"item/agentMessage/delta","params":{
            "threadId":"thread","turnId":"turn","itemId":"msg","delta":"Hello"
        }});
        assert_eq!(c.receive(delta), vec![Action::Text("Hello".into())]);
        let done = c.receive(json!({"method":"item/completed","params":{
            "threadId":"thread","turnId":"turn","item":{"type":"agentMessage","id":"msg","text":"Hello world"}
        }}));
        assert_eq!(done, vec![Action::Text(" world".into())]);
        assert!(c
            .receive(json!({"method":"item/reasoning/textDelta","params":{
                "threadId":"thread","turnId":"turn","delta":"private"
            }}))
            .is_empty());
        assert_eq!(
            c.receive(json!({"method":"turn/completed","params":{
                "threadId":"thread","turn":{"id":"turn","status":"completed"}
            }})),
            vec![Action::Done]
        );
        assert!(c
            .receive(json!({"method":"item/agentMessage/delta","params":{
                "threadId":"thread","turnId":"turn","itemId":"msg","delta":"stale"
            }}))
            .is_empty());
        let mut p = prompt();
        p.model = "configured".into();
        assert_eq!(
            sends(&c.prompt(p), "turn/start")["params"]["model"],
            "configured"
        );
    }
    #[test]
    fn rejects_unknown_selection_and_opaque_approvals() {
        let mut c = setup();
        let mut p = prompt();
        p.skills = vec!["/tmp/SKILL.md".into()];
        assert_eq!(c.prompt(p), vec![Action::Failed("selection")]);
        begin(&mut c);
        let out = c.receive(json!({"id":99,"method":"item/commandExecution/requestApproval","params":{
            "threadId":"thread","turnId":"turn","itemId":"cmd","kind":"writeStdin","command":"cat","cwd":"/workspace"
        }}));
        assert!(matches!(out.as_slice(), [
            Action::Send(v),
            Action::Activity { status: "blocked", kind: "command", .. }
        ] if *v == json!({"id":99,"result":{"decision":"decline"}})));
    }
    #[test]
    fn permission_is_one_use_and_cancel_dismisses() {
        let mut c = setup();
        begin(&mut c);
        let out = c.receive(json!({"id":"approval","method":"item/commandExecution/requestApproval","params":{
            "threadId":"thread","turnId":"turn","itemId":"cmd","kind":"command","command":"git status","cwd":"/workspace"
        }}));
        let [Action::Permission { key, kind, .. }] = out.as_slice() else {
            panic!("permission");
        };
        assert_eq!(*kind, "command");
        let key = key.clone();
        let actions = c.interrupt();
        assert!(actions
            .iter()
            .any(|a| matches!(a, Action::Dismiss(k) if k == &key)));
        assert!(actions
            .iter()
            .any(|a| matches!(a, Action::Send(v) if v["method"] == "turn/interrupt")));
        assert!(c.decide(&key, true).is_empty());
    }

    #[test]
    fn accepts_only_one_time_command_decisions() {
        let mut c = setup();
        begin(&mut c);
        let request = json!({"id":99,"method":"item/commandExecution/requestApproval","params":{
            "threadId":"thread","turnId":"turn","itemId":"cmd","kind":"command",
            "command":"git status","cwd":"/workspace",
            "proposedExecpolicyAmendment":["git","status"],
            "availableDecisions":["accept",{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":["git","status"]}},"cancel"]
        }});
        let actions = c.receive(request.clone());
        let [Action::Permission { key, .. }] = actions.as_slice() else {
            panic!("permission");
        };
        assert_eq!(
            c.decide(key, true),
            vec![Action::Send(
                json!({"id":99,"result":{"decision":"accept"}})
            )]
        );
        assert!(c.decide(key, true).is_empty());
        let mut persistent_only = request;
        persistent_only["params"]["availableDecisions"] = json!([
            {"acceptWithExecpolicyAmendment":{"execpolicy_amendment":["git","status"]}},"cancel"
        ]);
        let actions = c.receive(persistent_only);
        assert!(matches!(actions.as_slice(), [
            Action::Send(v), Action::Activity { status:"blocked", .. }
        ] if *v == json!({"id":99,"result":{"decision":"decline"}})));
    }

    #[test]
    fn reports_scoped_child_events_and_reviews_during_background_work() {
        let mut c = setup();
        begin(&mut c);
        let cmd = |thread: &str, turn: &str| json!({"method":"item/started","params":{"threadId":thread,"turnId":turn,"item":{"type":"commandExecution","id":"same","command":"cat sample.txt"}}});
        assert!(
            matches!(&c.receive(cmd("thread","turn"))[0],Action::Activity{id,actor:None,..} if id=="same")
        );
        assert!(c.receive(cmd("child", "child-turn")).is_empty());
        c.receive(json!({"method":"item/completed","params":{"threadId":"thread","turnId":"turn","item":{
            "type":"collabAgentToolCall","tool":"spawnAgent","status":"completed","id":"spawn",
            "senderThreadId":"thread","receiverThreadIds":["child"],"agentsStates":{"child":{"status":"running"}}
        }}}));
        c.receive(json!({"method":"turn/started","params":{"threadId":"child","turn":{"id":"child-turn"}}}));
        assert!(
            matches!(&c.receive(cmd("child","child-turn"))[0],Action::Activity {actor:Some(1),id,detail,..} if id!="same" && detail=="cat")
        );
        assert!(c.receive(cmd("child", "stale")).is_empty());
        assert!(c.receive(json!({"method":"item/agentMessage/delta","params":{
          "itemId":"message","delta":"internal child reply","threadId":"child","turnId":"child-turn"
        }})).is_empty());
        let finish = |thread: &str, turn: &str| json!({"method":"turn/completed","params":{"threadId":thread,"turn":{"id":turn,"status":"completed"}}});
        assert_eq!(c.receive(finish("thread", "turn")), vec![Action::Watching]);
        let review = |turn: &str| {
            json!({"id":"ask","method":"item/commandExecution/requestApproval","params":{
                "threadId":"child","turnId":turn,"itemId":"cmd","kind":"command","command":"git status","cwd":"/workspace"
            }})
        };
        assert!(
            matches!(&c.receive(review("stale"))[0],Action::Send(v) if v["result"]["decision"]=="decline")
        );
        let out = c.receive(review("child-turn"));
        let [Action::Permission {
            key,
            delegated: true,
            ..
        }] = out.as_slice()
        else {
            panic!("child review missing")
        };
        assert_eq!(
            c.receive(finish("child", "child-turn")),
            vec![Action::Dismiss(key.clone()), Action::Done]
        );
        assert!(c.decide(key, true).is_empty());
        assert!(c.receive(cmd("child", "child-turn")).is_empty());
    }
    #[test]
    fn unsupported_current_requests_are_visible_as_blocked() {
        let mut c = setup();
        begin(&mut c);
        let actions = c.receive(json!({"id":100,"method":"item/permissions/requestApproval",
            "params":{"threadId":"thread","turnId":"turn"}}));
        assert!(matches!(
            actions.as_slice(),
            [
                Action::Send(_),
                Action::Activity {
                    status: "blocked",
                    ..
                }
            ]
        ));
    }
}
