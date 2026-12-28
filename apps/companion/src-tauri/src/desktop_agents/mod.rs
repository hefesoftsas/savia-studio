//! Explicit local agent sessions. No ChatGPT vault, provider tokens, Pi tools,
//! previous messages or workspace paths are passed through this API.
mod codex;
mod codex_children;
mod launch;
mod opencode;
mod protocol;
mod safety;
mod session;

use protocol::Prompt;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use session::{Event, Input};
use std::{
    fs,
    os::unix::fs::MetadataExt,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, SyncSender},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
};
use tauri::{ipc::Channel, State};
use tempfile::TempDir;

#[derive(Debug, Copy, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Codex,
    Opencode,
}

#[derive(Serialize)]
pub struct Status {
    codex: bool,
    opencode: bool,
}

#[derive(Clone, Serialize)]
pub struct Location {
    key: String,
    path: String,
    temporary: bool,
}

struct Folder {
    location: Location,
    directory: PathBuf,
    identity: (u64, u64),
    _scratch: Option<TempDir>,
}

impl Folder {
    fn new(path: PathBuf, scratch: Option<TempDir>) -> Result<Self, &'static str> {
        let directory = fs::canonicalize(path).map_err(|_| "folder")?;
        let display = directory.to_str().ok_or("folder")?;
        if !safety::safe_visible(display)
            || display.chars().any(char::is_control)
            || display.len() > 4096
            || directory.parent().is_none()
            || !directory.is_dir()
        {
            return Err("folder");
        }
        let metadata = directory.metadata().map_err(|_| "folder")?;
        let mut seed = [0u8; 16];
        SystemRandom::new()
            .fill(&mut seed)
            .map_err(|_| "unavailable")?;
        let location = Location {
            key: format!("{:032x}", u128::from_le_bytes(seed)),
            path: display.into(),
            temporary: scratch.is_some(),
        };
        Ok(Folder {
            location,
            identity: (metadata.dev(), metadata.ino()),
            directory,
            _scratch: scratch,
        })
    }

    fn check(&self, key: &str) -> Result<(), &'static str> {
        let metadata = self.directory.symlink_metadata().map_err(|_| "folder")?;
        if self.location.key != key
            || !metadata.is_dir()
            || self.identity != (metadata.dev(), metadata.ino())
            || self.directory.canonicalize().ok().as_ref() != Some(&self.directory)
        {
            return Err("folder");
        }
        Ok(())
    }
}

struct Worker {
    id: String,
    input: SyncSender<Input>,
    stop: Arc<AtomicBool>,
    task: JoinHandle<()>,
}

impl Worker {
    fn signal(&self) {
        self.stop.store(true, Ordering::Release);
    }
    fn finish(self) {
        self.signal();
        let _ = self.task.join();
    }
}

#[derive(Default)]
struct StateData {
    folder: Option<Arc<Folder>>,
    worker: Option<Worker>,
    closing: bool,
}

#[derive(Default)]
pub struct Bridge(Mutex<StateData>);

impl Bridge {
    fn lock(&self) -> std::sync::MutexGuard<'_, StateData> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(super) fn reset(&self) {
        let mut state = self.lock();
        if let Some(worker) = state.worker.take() {
            worker.signal();
        }
        state.folder = None;
    }

    pub(super) fn shutdown(&self) {
        let worker = {
            let mut state = self.lock();
            state.closing = true;
            state.folder = None;
            state.worker.take()
        };
        if let Some(worker) = worker {
            worker.finish();
        }
    }

    fn send(&self, id: &str, input: Input) -> Result<(), &'static str> {
        let state = self.lock();
        let running = state
            .worker
            .as_ref()
            .filter(|w| w.id == id && !w.stop.load(Ordering::Acquire))
            .ok_or("closed")?;
        running.input.try_send(input).map_err(|error| match error {
            mpsc::TrySendError::Disconnected(_) => "closed",
            mpsc::TrySendError::Full(_) => "busy",
        })
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        self.reset();
    }
}

#[tauri::command]
pub fn desktop_agent_status() -> Status {
    Status {
        codex: launch::installed(Engine::Codex).is_some(),
        opencode: launch::installed(Engine::Opencode).is_some(),
    }
}

// This synchronous command runs on the macOS UI thread. There is deliberately
// no IPC API accepting a path from the renderer.
fn select_directory() -> Result<Option<PathBuf>, &'static str> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
    let mtm = MainThreadMarker::new().ok_or("folder")?;
    let panel = NSOpenPanel::openPanel(mtm);
    panel.setCanChooseFiles(false);
    panel.setCanChooseDirectories(true);
    panel.setAllowsMultipleSelection(false);
    panel.setCanCreateDirectories(true);
    panel.setResolvesAliases(true);
    if panel.runModal() != NSModalResponseOK {
        return Ok(None);
    }
    panel
        .URL()
        .and_then(|u| u.to_file_path())
        .map(Some)
        .ok_or("folder")
}

#[tauri::command]
pub fn desktop_agent_folder(
    state: State<'_, Bridge>,
    temporary: bool,
) -> Result<Option<Location>, &'static str> {
    let folder = if temporary {
        let scratch = tempfile::Builder::new()
            .prefix("savia-agents-")
            .tempdir()
            .map_err(|_| "folder")?;
        Folder::new(scratch.path().to_owned(), Some(scratch))?
    } else {
        let Some(path) = select_directory()? else {
            return Ok(None);
        };
        Folder::new(path, None)?
    };
    let mut state = state.lock();
    if state.closing || state.worker.as_ref().is_some_and(|w| !w.task.is_finished()) {
        return Err("busy");
    }
    let location = folder.location.clone();
    state.folder = Some(Arc::new(folder));
    Ok(Some(location))
}

#[tauri::command]
pub fn desktop_agent_connect(
    state: State<'_, Bridge>,
    engine: Engine,
    folder_key: String,
    session_id: String,
    trusted: bool,
    on_event: Channel<Event>,
) -> Result<(), &'static str> {
    if !trusted || !safety::id(&session_id) {
        return Err("permission");
    }
    let mut state = state.lock();
    if state.closing || state.worker.as_ref().is_some_and(|w| !w.task.is_finished()) {
        return Err("busy");
    }
    let folder = state.folder.as_ref().ok_or("folder")?.clone();
    folder.check(&folder_key)?;
    let binary = launch::installed(engine).ok_or("missing")?;
    let (input, inbox) = mpsc::sync_channel(24);
    let stop = Arc::new(AtomicBool::new(false));
    let sender = input.clone();
    let cancel = stop.clone();
    let task = thread::Builder::new()
        .name("companion-local-agent".into())
        .spawn(move || {
            session::run(
                engine,
                &binary,
                &folder.directory,
                cancel,
                sender,
                inbox,
                |event| on_event.send(event).is_ok(),
            );
        })
        .map_err(|_| "unavailable")?;
    state.worker = Some(Worker {
        id: session_id,
        input,
        stop,
        task,
    });
    Ok(())
}

#[tauri::command]
pub fn desktop_agent_prompt(
    state: State<'_, Bridge>,
    session_id: String,
    prompt: Prompt,
) -> Result<(), &'static str> {
    if !safety::prompt_ok(&prompt) {
        return Err("selection");
    }
    state.send(&session_id, Input::Prompt(prompt))
}

#[tauri::command]
pub fn desktop_agent_decide(
    state: State<'_, Bridge>,
    session_id: String,
    key: String,
    allow: bool,
) -> Result<(), &'static str> {
    if !safety::id(&key) {
        return Err("permission");
    }
    state.send(&session_id, Input::Decide(key, allow))
}

#[tauri::command]
pub fn desktop_agent_stop(
    state: State<'_, Bridge>,
    session_id: String,
) -> Result<(), &'static str> {
    let state = state.lock();
    let worker = state
        .worker
        .as_ref()
        .filter(|w| w.id == session_id)
        .ok_or("closed")?;
    worker.signal();
    Ok(())
}

#[tauri::command]
pub async fn desktop_agent_close(
    state: State<'_, Bridge>,
    session_id: String,
) -> Result<(), &'static str> {
    let worker = {
        let mut state = state.lock();
        if state.worker.as_ref().is_some_and(|w| w.id != session_id) {
            return Err("closed");
        }
        state.worker.take()
    };
    if let Some(worker) = worker {
        tauri::async_runtime::spawn_blocking(move || worker.finish())
            .await
            .map_err(|_| "unavailable")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn folder_key_is_bound_to_the_chosen_directory_and_inode() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("project");
        fs::create_dir(&dir).unwrap();
        let folder = Folder::new(dir.clone(), None).unwrap();
        assert!(folder.check(&folder.location.key).is_ok());
        assert_eq!(folder.check("forged"), Err("folder"));
        fs::rename(&dir, tmp.path().join("old")).unwrap();
        fs::create_dir(&dir).unwrap();
        assert_eq!(folder.check(&folder.location.key), Err("folder"));
        fs::remove_dir(&dir).unwrap();
        std::os::unix::fs::symlink(tmp.path().join("old"), &dir).unwrap();
        assert_eq!(folder.check(&folder.location.key), Err("folder"));
    }
}
