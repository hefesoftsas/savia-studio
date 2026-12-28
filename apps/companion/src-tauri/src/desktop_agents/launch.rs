//! Start only an installed, known CLI. A webview can never send executable
//! paths, shell fragments, environment variables or command-line flags.
use super::{protocol::Choice, Engine};
use rustix::process::{kill_process_group, Pid, Signal};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::Read,
    os::unix::{fs::PermissionsExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use zeroize::Zeroizing;

fn search_paths() -> Vec<PathBuf> {
    let mut list = vec![];
    if let Some(home) = env::home_dir() {
        for subdir in [".local/bin", ".opencode/bin", ".npm-global/bin", ".bun/bin"] {
            list.push(home.join(subdir));
        }
    }
    list.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS",
            "/Applications/Codex.app/Contents/Resources",
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
        ]
        .map(PathBuf::from),
    );
    list
}

pub(super) fn installed(engine: Engine) -> Option<PathBuf> {
    let bin = match engine {
        Engine::Codex => "codex",
        Engine::Opencode => "opencode",
    };
    search_paths()
        .into_iter()
        .map(|path| path.join(bin))
        .find(|path| {
            fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
}

fn command(path: &Path, cwd: &Path) -> Command {
    let mut cmd = Command::new(path);
    // Finder starts apps with a minimal PATH. Avoid relative lookup in the
    // selected project, including when a CLI uses an env-based shebang.
    let mut dirs = search_paths();
    if let Some(paths) = env::var_os("PATH") {
        for path in env::split_paths(&paths) {
            if path.is_absolute() && !dirs.contains(&path) && !path.starts_with(cwd) {
                dirs.push(path);
            }
        }
    }
    if let Ok(paths) = env::join_paths(dirs) {
        cmd.env("PATH", paths);
    }
    for (key, _) in env::vars_os() {
        let name = key.to_string_lossy();
        if name.starts_with("SAVIA_")
            || name.starts_with("TAURI_")
            || name.starts_with("DYLD_")
            || matches!(
                &*name,
                "RUST_LOG" | "RUST_BACKTRACE" | "NODE_OPTIONS" | "BASH_ENV" | "ENV"
            )
        {
            cmd.env_remove(key);
        }
    }
    cmd.current_dir(cwd)
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    cmd
}

pub(super) struct Process(pub(super) Child, bool);

impl Drop for Process {
    fn drop(&mut self) {
        if self.1 {
            return;
        }
        // Each child starts as the leader of a private process group. Keep
        // its pid reserved until signalling its remaining helpers.
        let pid = Pid::from_child(&self.0);
        if !pid.is_init() {
            let _ = kill_process_group(pid, Signal::KILL);
        }
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub(super) fn launch(
    engine: Engine,
    path: &Path,
    cwd: &Path,
    stop: &AtomicBool,
) -> Result<(Process, Vec<Choice>), &'static str> {
    let mut subagents = Vec::new();
    let mut cmd = command(path, cwd);
    match engine {
        Engine::Codex => {
            cmd.args(["app-server", "--listen", "stdio://"]);
        }
        Engine::Opencode => {
            // ACP v2 starts a private service. Keep its configured database:
            // in v2 it owns the user’s provider registrations as well as history.
            let (permissions, roles) = opencode_rules(path, cwd, stop)?;
            subagents = roles;
            cmd.arg("acp")
                .env("OPENCODE_CONFIG_CONTENT", permissions.as_str());
        }
    }
    if stop.load(Ordering::Acquire) {
        return Err("stopped");
    }
    cmd.spawn()
        .map(|child| (Process(child, false), subagents))
        .map_err(|_| "unavailable")
}

// Reading the effective rules instead of setting a blanket "ask" matters:
// OpenCode resolves the last match, and the latter could override Plan's
// denial of edits. Preserve the order and every existing deny or ask. Only
// narrow a previous allow. This is an extra guard, not a filesystem sandbox.
fn guarded_config(data: &[u8], inline: Option<&str>) -> Option<Zeroizing<String>> {
    let mut config = match inline {
        Some(value) if !value.trim().is_empty() => serde_json::from_str(value).ok()?,
        _ => json!({}),
    };
    let agents = config
        .as_object_mut()?
        .entry("agents")
        .or_insert_with(|| json!({}))
        .as_object_mut()?;
    let sources: Value = serde_json::from_slice(data).ok()?;
    let sources = sources.as_array()?;
    if sources.is_empty() || sources.len() > 256 {
        return None;
    }
    let mut seen = std::collections::HashSet::new();
    for agent in sources {
        let id = agent.get("id")?.as_str()?;
        if !safe_rule(id)
            || !seen.insert(id)
            || matches!(id, "__proto__" | "prototype" | "constructor")
        {
            return None;
        }
        let mut guarded = vec![json!({"action":"*","resource":"*","effect":"ask"})];
        let rules = agent.get("permissions")?.as_array()?;
        for rule in rules {
            let action = rule.get("action")?.as_str()?;
            let resource = rule.get("resource")?.as_str()?;
            if !safe_rule(action) || !safe_rule(resource) {
                return None;
            }
            let effect = match rule.get("effect")?.as_str()? {
                "ask" => "ask",
                "deny" => "deny",
                "allow" => "ask",
                _ => return None,
            };
            guarded.push(json!({"action":action,"resource":resource,"effect":effect}));
        }
        let entry = agents
            .entry(id)
            .or_insert_with(|| json!({}))
            .as_object_mut()?;
        entry.insert("permissions".into(), Value::Array(guarded));
    }
    let result = Zeroizing::new(serde_json::to_string(&config).ok()?);
    (result.len() <= 96 * 1024).then_some(result)
}

fn safe_rule(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 4096
        && !value.chars().any(char::is_control)
        && !value.contains("{env:")
        && !value.contains("{file:")
}

// ACP advertises primary agents as session modes. Its CLI also knows
// which optional agents are eligible for a native child task. Never pass
// their model configuration, tool instructions or hidden roles to the UI.
fn subagents(data: &[u8]) -> Vec<Choice> {
    let Ok(Value::Array(agents)) = serde_json::from_slice::<Value>(data) else {
        return vec![];
    };
    agents
        .iter()
        .filter_map(|agent| {
            let id = agent["id"].as_str()?;
            if agent["hidden"] != false
                || !matches!(agent["mode"].as_str(), Some("subagent" | "all"))
                || id.is_empty()
                || id.len() > 100
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'/' | b'.'))
            {
                return None;
            }
            Some(Choice {
                id: format!("role:{id}"),
                label: agent["name"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(id)
                    .to_owned(),
                description: agent["description"].as_str().unwrap_or_default().to_owned(),
            })
        })
        .collect()
}

fn opencode_rules(
    path: &Path,
    cwd: &Path,
    stop: &AtomicBool,
) -> Result<(Zeroizing<String>, Vec<Choice>), &'static str> {
    const MAX: u64 = 4 * 1024 * 1024;
    let mut proc = Process(
        command(path, cwd)
            .args(["debug", "agents", "--standalone"])
            .stdin(Stdio::null())
            .spawn()
            .map_err(|_| "unavailable")?,
        false,
    );
    let stdout = proc.0.stdout.take().ok_or("unavailable")?;
    let reader = thread::spawn(move || {
        let mut bytes = Zeroizing::new(Vec::new());
        stdout.take(MAX + 1).read_to_end(&mut bytes).ok()?;
        (bytes.len() <= MAX as usize).then_some(bytes)
    });
    let start = Instant::now();
    while !reader.is_finished() {
        if stop.load(Ordering::Acquire) {
            return Err("stopped");
        }
        if start.elapsed() > Duration::from_secs(35) {
            return Err("timeout");
        }
        thread::sleep(Duration::from_millis(30));
    }
    let data = reader.join().ok().flatten().ok_or("permission")?;
    // A non-zero status must not turn a partial listing into an override.
    loop {
        if let Some(status) = proc.0.try_wait().map_err(|_| "permission")? {
            proc.1 = true;
            if !status.success() {
                return Err("permission");
            }
            break;
        }
        if stop.load(Ordering::Acquire) {
            return Err("stopped");
        }
        if start.elapsed() > Duration::from_secs(35) {
            return Err("timeout");
        }
        thread::sleep(Duration::from_millis(20));
    }
    let original = match env::var("OPENCODE_CONFIG_CONTENT") {
        Ok(value) => Some(Zeroizing::new(value)),
        Err(env::VarError::NotPresent) => None,
        Err(_) => return Err("permission"),
    };
    let guarded =
        guarded_config(&data, original.as_ref().map(|s| s.as_str())).ok_or("permission")?;
    Ok((guarded, subagents(&data)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn publishes_only_named_visible_child_roles() {
        let entries = br#"[
           {"id":"build","mode":"primary","hidden":false},
           {"id":"explore","mode":"subagent","hidden":false,"system":"private"},
           {"id":"internal","mode":"subagent","hidden":true},
           {"id":"unexpected instruction","mode":"subagent","hidden":false}
        ]"#;
        let choices = subagents(entries);
        assert_eq!(choices.len(), 1);
        assert_eq!(choices[0].id, "role:explore");
        assert!(!serde_json::to_string(&choices).unwrap().contains("private"));
    }

    #[test]
    fn tightens_effective_rules_without_replacing_a_deny_or_model() {
        let original =
            r#"{"model":"chosen/name","agents":{"plan":{"description":"Keep","permissions":[]}}}"#;
        let data=br#"[{"id":"plan","permissions":[{"action":"*","resource":"*","effect":"allow"},{"action":"edit","resource":"*","effect":"deny"},{"action":"edit","resource":"plan/*","effect":"allow"}]}]"#;
        let s = guarded_config(data, Some(original)).unwrap();
        let value: Value = serde_json::from_str(&s).unwrap();
        assert_eq!(value["model"], "chosen/name");
        let plan = &value["agents"]["plan"];
        assert_eq!(plan["description"], "Keep");
        let rules = &plan["permissions"];
        assert_eq!(rules[2]["effect"], "deny");
        assert_eq!(rules[3]["effect"], "ask");
        assert!(!s.contains("allow"));
    }
    #[test]
    fn fails_closed_on_unknown_or_incomplete_policy_data() {
        for input in [
            "[]",
            "{}",
            r#"[{"id":"x"}]"#,
            r#"[{"id":"__proto__","permissions":[]}]"#,
            r#"[{"id":"x","permissions":[{"action":"*","resource":"{file:config}","effect":"deny"}]}]"#,
            r#"[{"id":"x","permissions":[{"action":"*","resource":"*","effect":"?unknown"}]}]"#,
        ] {
            assert!(guarded_config(input.as_bytes(), None).is_none());
        }
        assert!(guarded_config(br#"[{"id":"x","permissions":[]}]"#, Some("invalid")).is_none());
    }
}
