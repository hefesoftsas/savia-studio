//! One serial adapter and one private stdio pair per connected project.
//! Blocking pipes run outside both the webview and the cancellation loop.
use super::{
    codex::Codex,
    launch,
    opencode::OpenCode,
    protocol::{Action, Adapter, Catalog, Choice, Prompt},
    safety, Engine,
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{HashMap, VecDeque},
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, SyncSender},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

const WIRE_LIMIT: u64 = 6 * 1024 * 1024;
const TEXT_LIMIT: usize = 2 * 1024 * 1024;
const STARTUP: Duration = Duration::from_secs(90);
const TURN_LIMIT: Duration = Duration::from_secs(60 * 60);
const IDLE: Duration = Duration::from_secs(60 * 60);
const REVIEW: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    Ready {
        catalog: Catalog,
    },
    Catalog {
        catalog: Catalog,
    },
    Text {
        text: String,
    },
    Activity {
        id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        actor: Option<usize>,
        kind: &'static str,
        status: &'static str,
        title: String,
        detail: String,
    },
    Permission {
        key: String,
        kind: &'static str,
        detail: String,
        delegated: bool,
    },
    Dismiss {
        key: String,
    },
    Done,
    Watching,
    Failed {
        reason: &'static str,
    },
    Closed {
        reason: &'static str,
    },
}

pub(super) enum Input {
    Prompt(Prompt),
    Decide(String, bool),
    Wire(Value),
    End(&'static str),
}

fn read_line(input: &mut impl BufRead) -> Result<Value, &'static str> {
    let mut line = Vec::new();
    let size = input
        .take(WIRE_LIMIT + 1)
        .read_until(b'\n', &mut line)
        .map_err(|_| "unavailable")?;
    if size == 0 {
        return Err("unavailable");
    }
    if size as u64 > WIRE_LIMIT {
        return Err("limit");
    }
    if !line.ends_with(b"\n") {
        return Err("protocol");
    }
    serde_json::from_slice(&line).map_err(|_| "protocol")
}

fn pipes(
    child: &mut launch::Process,
    sender: SyncSender<Input>,
) -> Result<SyncSender<Value>, &'static str> {
    let mut stdout = BufReader::new(child.0.stdout.take().ok_or("unavailable")?);
    let mut stdin = child.0.stdin.take().ok_or("unavailable")?;
    let incoming = sender.clone();
    thread::spawn(move || loop {
        match read_line(&mut stdout) {
            Ok(msg) => {
                if incoming.send(Input::Wire(msg)).is_err() {
                    break;
                }
            }
            Err(reason) => {
                let _ = incoming.send(Input::End(reason));
                break;
            }
        }
    });
    let (tx, rx) = mpsc::sync_channel::<Value>(32);
    thread::spawn(move || {
        for message in rx {
            if serde_json::to_writer(&mut stdin, &message).is_err()
                || stdin.write_all(b"\n").is_err()
                || stdin.flush().is_err()
            {
                let _ = sender.send(Input::End("unavailable"));
                break;
            }
        }
    });
    Ok(tx)
}

struct Review {
    remote: String,
    kind: &'static str,
    delegated: bool,
    at: Instant,
}

struct Session<'a> {
    adapter: Box<dyn Adapter>,
    subagents: Vec<Choice>,
    write: SyncSender<Value>,
    emit: &'a mut dyn FnMut(Event) -> bool,
    ready: bool,
    busy: bool,
    watching: bool,
    deadline: Instant,
    reviews: HashMap<String, Review>,
    sequence: u64,
    text_size: usize,
    steps: usize,
}

impl Session<'_> {
    fn catalog(&self, mut catalog: Catalog) -> Result<Catalog, &'static str> {
        catalog.agents.extend_from_slice(&self.subagents);
        safety::catalog(catalog)
    }

    fn event(&mut self, value: Event) -> Result<(), &'static str> {
        (self.emit)(value).then_some(()).ok_or("closed")
    }

    fn dismiss_all(&mut self) -> Result<(), &'static str> {
        for key in std::mem::take(&mut self.reviews).into_keys() {
            self.event(Event::Dismiss { key })?;
        }
        Ok(())
    }

    fn apply(&mut self, actions: Vec<Action>) -> Result<(), &'static str> {
        let mut queue: VecDeque<_> = actions.into();
        while let Some(action) = queue.pop_front() {
            match action {
                Action::Send(value) => self.write.try_send(value).map_err(|_| "unavailable")?,
                Action::Ready(catalog) if !self.ready => {
                    let catalog = self.catalog(catalog)?;
                    self.ready = true;
                    self.deadline = Instant::now() + IDLE;
                    self.event(Event::Ready { catalog })?;
                }
                Action::Catalog(catalog) if self.ready => {
                    self.event(Event::Catalog {
                        catalog: self.catalog(catalog)?,
                    })?;
                }
                Action::Text(text) if (self.busy || self.watching) && !text.is_empty() => {
                    self.text_size = self.text_size.saturating_add(text.len());
                    if self.text_size > TEXT_LIMIT {
                        return Err("limit");
                    }
                    self.event(Event::Text { text })?;
                }
                Action::Activity {
                    id,
                    actor,
                    kind,
                    status,
                    title,
                    detail,
                } if self.busy || self.watching => {
                    self.steps += 1;
                    if self.steps > 8000 {
                        return Err("limit");
                    }
                    if id.is_empty() || id.len() > 512 || !safety::safe_visible(&id) {
                        continue;
                    }
                    self.event(Event::Activity {
                        id,
                        actor,
                        kind,
                        status,
                        title: safety::display(&title, 240),
                        detail: safety::display(&detail, 1024),
                    })?;
                }
                Action::Permission {
                    key: remote,
                    kind,
                    detail,
                    delegated,
                } => {
                    if !(self.busy || self.watching && delegated)
                        || self.reviews.len() >= 8
                        || self.reviews.values().any(|r| r.remote == remote)
                        || !safety::reviewable(&detail)
                    {
                        queue.extend(self.adapter.decide(&remote, false));
                        if self.busy || self.watching {
                            self.sequence += 1;
                            self.event(Event::Activity {
                                id: format!("blocked-{}", self.sequence),
                                actor: None,
                                kind,
                                status: "blocked",
                                title: String::new(),
                                detail: String::new(),
                            })?;
                        }
                        continue;
                    }
                    self.sequence += 1;
                    let key = format!("review-{:016}", self.sequence);
                    self.reviews.insert(
                        key.clone(),
                        Review {
                            remote,
                            kind,
                            delegated,
                            at: Instant::now(),
                        },
                    );
                    self.event(Event::Permission {
                        key,
                        kind,
                        detail,
                        delegated,
                    })?;
                }
                Action::Dismiss(remote) => {
                    if let Some(key) = self
                        .reviews
                        .iter()
                        .find(|(_, r)| r.remote == remote)
                        .map(|(k, _)| k.clone())
                    {
                        self.reviews.remove(&key);
                        self.event(Event::Dismiss { key })?;
                    }
                }
                Action::Failed(reason) if !self.ready => return Err(reason),
                Action::Watching if self.busy => {
                    self.busy = false;
                    self.watching = true;
                    self.deadline = Instant::now() + IDLE;
                    self.event(Event::Watching)?;
                }
                Action::Done | Action::Failed(_) if self.busy || self.watching => {
                    self.dismiss_all()?;
                    self.busy = false;
                    self.watching = false;
                    self.deadline = Instant::now() + IDLE;
                    self.event(if let Action::Failed(reason) = action {
                        Event::Failed { reason }
                    } else {
                        Event::Done
                    })?;
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn dispatch(&mut self, input: Input) -> Result<(), &'static str> {
        let actions = match input {
            Input::End(reason) => return Err(reason),
            Input::Wire(msg) => self.adapter.receive(msg),
            Input::Prompt(mut prompt) => {
                if !self.ready
                    || self.busy
                    || !self.reviews.is_empty()
                    || !safety::prompt_ok(&prompt)
                {
                    return Err("selection");
                }
                self.busy = true;
                self.deadline = Instant::now() + TURN_LIMIT;
                self.steps = 0;
                self.text_size = 0;
                if self.subagents.iter().any(|role| role.id == prompt.agent) {
                    // Only a primary mode can be selected via ACP. Request the
                    // named native child from the current primary and distinguish
                    // that request from the tool events confirming the launch.
                    let name = prompt.agent.strip_prefix("role:").ok_or("selection")?;
                    prompt.text=format!("Use the native subagent tool to delegate this task to `{name}` when available. Report whether it ran and its result.\n\n{}",prompt.text);
                    prompt.agent.clear();
                }
                self.adapter.prompt(prompt)
            }
            Input::Decide(key, allow) => {
                let Some(review) = self.reviews.remove(&key) else {
                    return Ok(());
                };
                let allowed = allow
                    && (self.busy || self.watching && review.delegated)
                    && review.at.elapsed() < REVIEW;
                let response = self.adapter.decide(&review.remote, allowed);
                if !response.is_empty() {
                    self.event(Event::Activity {
                        id: format!("consent-{key}"),
                        actor: None,
                        kind: review.kind,
                        status: if allowed { "allowed" } else { "denied" },
                        title: if review.delegated {
                            "Subagent permission".into()
                        } else {
                            String::new()
                        },
                        detail: String::new(),
                    })?;
                }
                self.event(Event::Dismiss { key })?;
                response
            }
        };
        self.apply(actions)
    }

    fn drive(&mut self, input: Receiver<Input>, stop: &AtomicBool) -> Result<(), &'static str> {
        let start = self.adapter.start();
        self.apply(start)?;
        loop {
            if stop.load(Ordering::Acquire) {
                return Err("stopped");
            }
            if Instant::now() > self.deadline {
                return Err(if self.ready && !self.busy {
                    "idle"
                } else {
                    "timeout"
                });
            }
            if self.reviews.values().any(|r| r.at.elapsed() >= REVIEW) {
                return Err("timeout");
            }
            match input.recv_timeout(Duration::from_millis(75)) {
                Ok(input) => self.dispatch(input)?,
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err("closed"),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    }

    fn interrupt(&mut self) {
        if self.busy || self.watching {
            for action in self.adapter.interrupt() {
                if let Action::Send(message) = action {
                    let _ = self.write.try_send(message);
                }
            }
            // Give the protocol a brief opportunity to stop subprocesses before
            // enforcing the local process group boundary on disconnect.
            thread::sleep(Duration::from_millis(250));
        }
    }
}

pub(super) fn run(
    engine: Engine,
    path: &Path,
    folder: &Path,
    stop: Arc<AtomicBool>,
    sender: SyncSender<Input>,
    inbox: Receiver<Input>,
    mut emit: impl FnMut(Event) -> bool,
) {
    let result = (|| {
        let cwd = folder.to_str().ok_or("folder")?.to_owned();
        let (mut child, subagents) = launch::launch(engine, path, folder, &stop)?;
        let write = pipes(&mut child, sender)?;
        let adapter: Box<dyn Adapter> = match engine {
            Engine::Codex => Box::new(Codex::new(cwd)),
            Engine::Opencode => Box::new(OpenCode::new(cwd)),
        };
        let mut session = Session {
            adapter,
            subagents,
            write,
            emit: &mut emit,
            ready: false,
            busy: false,
            watching: false,
            deadline: Instant::now() + STARTUP,
            reviews: HashMap::new(),
            sequence: 0,
            text_size: 0,
            steps: 0,
        };
        let result = session.drive(inbox, &stop);
        session.interrupt();
        result
    })();
    let reason = if stop.load(Ordering::Acquire) {
        "stopped"
    } else {
        result.err().unwrap_or("closed")
    };
    emit(Event::Closed { reason });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn refuses_unterminated_malformed_and_oversized_frames() {
        assert_eq!(
            read_line(&mut Cursor::new(b"{\"id\":1}\n")).unwrap()["id"],
            1
        );
        assert_eq!(read_line(&mut Cursor::new(b"{}")), Err("protocol"));
        assert_eq!(read_line(&mut Cursor::new(b"!\n")), Err("protocol"));
        assert_eq!(
            read_line(&mut Cursor::new(vec![b' '; WIRE_LIMIT as usize + 2])),
            Err("limit")
        );
    }
}
