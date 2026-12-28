//! Opt-in, device-local encrypted chat snapshots. Only a dedicated keyring
//! entry contains the key. Snapshot contents and native errors are never logged.
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use ring::{
    aead::{self, Aad, LessSafeKey, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use zeroize::Zeroizing;

const UNAVAILABLE: &str = "CHAT_HISTORY_UNAVAILABLE";
const CORRUPT: &str = "CHAT_HISTORY_CORRUPT";
const CONFLICT: &str = "CHAT_HISTORY_CONFLICT";
const TOO_LARGE: &str = "CHAT_HISTORY_TOO_LARGE";
const MAX_DATA: usize = 16 * 1024 * 1024;
const MAX_FILE: usize = MAX_DATA + 128;
const MAGIC: &[u8; 8] = b"SVCHAT01";
const NONCE_LEN: usize = 12;
const HEADER_LEN: usize = MAGIC.len() + NONCE_LEN;
const DIRECTORY: &str = "chat-history-v1";
pub(crate) const SNAPSHOT: &str = "snapshot.bin";
const LOCK: &str = "snapshot.lock";

#[derive(Default)]
pub struct ChatHistory {
    lock: Arc<Mutex<()>>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    revision: String,
    data: Value,
}

#[derive(Serialize)]
pub struct Loaded {
    revision: Option<String>,
    data: Option<Value>,
}

impl From<Option<Snapshot>> for Loaded {
    fn from(snapshot: Option<Snapshot>) -> Self {
        match snapshot {
            Some(snapshot) => Self {
                revision: Some(snapshot.revision),
                data: Some(snapshot.data),
            },
            None => Self {
                revision: None,
                data: None,
            },
        }
    }
}

fn unavailable() -> String {
    UNAVAILABLE.into()
}

fn corrupt() -> String {
    CORRUPT.into()
}

fn valid_data(data: &Value) -> bool {
    data.as_object()
        .and_then(|object| object.get("version"))
        .and_then(Value::as_u64)
        == Some(1)
}

fn valid_revision(revision: &str) -> bool {
    revision.len() == 32 && revision.bytes().all(|byte| byte.is_ascii_hexdigit())
}

pub(crate) fn random_bytes<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0; N];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| unavailable())?;
    Ok(bytes)
}

fn revision() -> Result<String, String> {
    let bytes = random_bytes::<16>()?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

// Bound serialization before allocating an arbitrarily large buffer.
struct BoundedWriter {
    bytes: Zeroizing<Vec<u8>>,
    limit: usize,
}

impl Write for BoundedWriter {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        if buffer.len() > self.limit.saturating_sub(self.bytes.len()) {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "size limit"));
        }
        self.bytes.extend_from_slice(buffer);
        Ok(buffer.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn check_data(data: &Value) -> Result<(), String> {
    if !valid_data(data) {
        return Err(corrupt());
    }
    let mut writer = BoundedWriter {
        bytes: Zeroizing::new(Vec::new()),
        limit: MAX_DATA,
    };
    serde_json::to_writer(&mut writer, data).map_err(|_| TOO_LARGE.to_string())
}

pub(crate) trait KeyStore {
    fn get(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String>;
    fn create(&self, key: &[u8]) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}

pub(crate) struct NativeKeyStore {
    pub(crate) app_id: String,
    pub(crate) namespace: &'static str,
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
impl NativeKeyStore {
    fn entry(&self) -> Result<keyring::Entry, String> {
        keyring::Entry::new(
            &format!("{}.{}", self.app_id, self.namespace),
            "snapshot-v1",
        )
        .map_err(|_| unavailable())
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
impl KeyStore for NativeKeyStore {
    fn get(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        match self.entry()?.get_secret() {
            Ok(key) => Ok(Some(Zeroizing::new(key))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(unavailable()),
        }
    }

    fn create(&self, key: &[u8]) -> Result<(), String> {
        self.entry()?.set_secret(key).map_err(|_| unavailable())
    }

    fn delete(&self) -> Result<(), String> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(unavailable()),
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
impl KeyStore for NativeKeyStore {
    fn get(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        Err(unavailable())
    }
    fn create(&self, _: &[u8]) -> Result<(), String> {
        Err(unavailable())
    }
    fn delete(&self) -> Result<(), String> {
        Err(unavailable())
    }
}

fn cipher(key: &[u8]) -> Result<LessSafeKey, String> {
    UnboundKey::new(&aead::CHACHA20_POLY1305, key)
        .map(LessSafeKey::new)
        .map_err(|_| unavailable())
}

fn aad(app_id: &str) -> Vec<u8> {
    [MAGIC.as_slice(), app_id.as_bytes()].concat()
}

fn encrypt(snapshot: &Snapshot, key: &[u8], app_id: &str) -> Result<Vec<u8>, String> {
    let nonce = random_bytes::<NONCE_LEN>()?;
    let mut writer = BoundedWriter {
        bytes: Zeroizing::new(Vec::new()),
        limit: MAX_FILE - HEADER_LEN - aead::CHACHA20_POLY1305.tag_len(),
    };
    serde_json::to_writer(&mut writer, snapshot).map_err(|_| TOO_LARGE.to_string())?;
    cipher(key)?
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(aad(app_id)),
            &mut *writer.bytes,
        )
        .map_err(|_| unavailable())?;
    let mut result = Vec::with_capacity(HEADER_LEN + writer.bytes.len());
    result.extend_from_slice(MAGIC);
    result.extend_from_slice(&nonce);
    result.extend_from_slice(&writer.bytes);
    Ok(result)
}

fn decrypt(bytes: &[u8], key: &[u8], app_id: &str) -> Result<Snapshot, String> {
    if bytes.len() < HEADER_LEN + aead::CHACHA20_POLY1305.tag_len()
        || bytes.len() > MAX_FILE
        || !bytes.starts_with(MAGIC)
    {
        return Err(corrupt());
    }
    let nonce: [u8; NONCE_LEN] = bytes[MAGIC.len()..HEADER_LEN]
        .try_into()
        .map_err(|_| corrupt())?;
    let mut ciphertext = Zeroizing::new(bytes[HEADER_LEN..].to_vec());
    let plaintext = cipher(key)?
        .open_in_place(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(aad(app_id)),
            &mut ciphertext,
        )
        .map_err(|_| corrupt())?;
    let snapshot: Snapshot = serde_json::from_slice(plaintext).map_err(|_| corrupt())?;
    if !valid_revision(&snapshot.revision) || !valid_data(&snapshot.data) {
        return Err(corrupt());
    }
    check_data(&snapshot.data).map_err(|_| corrupt())?;
    Ok(snapshot)
}

pub(crate) fn regular_file(path: &Path) -> Result<Option<fs::Metadata>, String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_file() => Ok(Some(metadata)),
        Ok(_) => Err(unavailable()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(unavailable()),
    }
}

fn read_snapshot(
    path: &Path,
    keys: &impl KeyStore,
    app_id: &str,
) -> Result<Option<Snapshot>, String> {
    let Some(metadata) = regular_file(path)? else {
        return Ok(None);
    };
    if metadata.len() > MAX_FILE as u64 {
        return Err(corrupt());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    File::open(path)
        .map_err(|_| unavailable())?
        .take((MAX_FILE + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| unavailable())?;
    if bytes.len() > MAX_FILE {
        return Err(corrupt());
    }
    let key = keys.get()?.ok_or_else(unavailable)?;
    decrypt(&bytes, &key, app_id).map(Some)
}

pub(crate) fn ensure_directory(directory: &Path) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|_| unavailable())?;
    let metadata = fs::symlink_metadata(directory).map_err(|_| unavailable())?;
    if !metadata.file_type().is_dir() {
        return Err(unavailable());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(directory, fs::Permissions::from_mode(0o700))
            .map_err(|_| unavailable())?;
    }
    Ok(())
}

// A persistent lock file serializes read/compare/write across app processes.
// Dropping the file releases its OS lock even when the operation fails.
pub(crate) fn lock_directory(directory: &Path) -> Result<File, String> {
    let path = directory.join(LOCK);
    regular_file(&path)?;
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path).map_err(|_| unavailable())?;
    file.lock().map_err(|_| unavailable())?;
    Ok(file)
}

fn sync_directory(directory: &Path) -> Result<(), String> {
    #[cfg(unix)]
    File::open(directory)
        .and_then(|file| file.sync_all())
        .map_err(|_| unavailable())?;
    #[cfg(not(unix))]
    let _ = directory;
    Ok(())
}

pub(crate) fn persist(directory: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(|_| unavailable())?;
    temp.write_all(bytes).map_err(|_| unavailable())?;
    temp.as_file().sync_all().map_err(|_| unavailable())?;
    temp.persist(directory.join(SNAPSHOT))
        .map_err(|_| unavailable())?;
    sync_directory(directory)
}

fn load(directory: &Path, keys: &impl KeyStore, app_id: &str) -> Result<Loaded, String> {
    // A missing snapshot must never cause keyring access or key creation.
    if regular_file(&directory.join(SNAPSHOT))?.is_none() {
        return Ok(None.into());
    }
    let _lock = lock_directory(directory)?;
    read_snapshot(&directory.join(SNAPSHOT), keys, app_id).map(Into::into)
}

fn save(
    directory: &Path,
    keys: &impl KeyStore,
    app_id: &str,
    expected: Option<&str>,
    data: Value,
) -> Result<String, String> {
    check_data(&data)?;
    ensure_directory(directory)?;
    let _lock = lock_directory(directory)?;
    let path = directory.join(SNAPSHOT);
    let current = read_snapshot(&path, keys, app_id)?;
    if current.as_ref().map(|snapshot| snapshot.revision.as_str()) != expected {
        return Err(CONFLICT.into());
    }
    // Never replace a pre-existing key. An orphaned dedicated key can be
    // reused after a crash between key creation and the first file commit.
    let key = match keys.get()? {
        Some(key) => key,
        None if current.is_some() => return Err(unavailable()),
        None => {
            let key = Zeroizing::new(random_bytes::<32>()?.to_vec());
            keys.create(&key)?;
            key
        }
    };
    let revision = revision()?;
    let snapshot = Snapshot {
        revision: revision.clone(),
        data,
    };
    let bytes = encrypt(&snapshot, &key, app_id)?;
    persist(directory, &bytes)?;
    Ok(revision)
}

fn clear(
    directory: &Path,
    keys: &impl KeyStore,
    app_id: &str,
    expected: Option<&str>,
) -> Result<(), String> {
    let path = directory.join(SNAPSHOT);
    if regular_file(&path)?.is_none() {
        return if expected.is_none() {
            Ok(())
        } else {
            Err(CONFLICT.into())
        };
    }
    let _lock = lock_directory(directory)?;
    let current = read_snapshot(&path, keys, app_id)?;
    if current.as_ref().map(|snapshot| snapshot.revision.as_str()) != expected {
        return Err(CONFLICT.into());
    }
    if current.is_some() {
        fs::remove_file(path).map_err(|_| unavailable())?;
        sync_directory(directory)?;
        keys.delete()?;
    }
    Ok(())
}

fn location(app: &AppHandle) -> Result<(PathBuf, NativeKeyStore), String> {
    if !cfg!(any(target_os = "macos", target_os = "windows")) {
        return Err(unavailable());
    }
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| unavailable())?
        .join(DIRECTORY);
    let keys = NativeKeyStore {
        app_id: app.config().identifier.clone(),
        namespace: "chat-history",
    };
    Ok((directory, keys))
}

#[tauri::command]
pub async fn chat_history_load(
    app: AppHandle,
    state: State<'_, ChatHistory>,
) -> Result<Loaded, String> {
    let (directory, keys) = location(&app)?;
    let lock = state.lock.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| unavailable())?;
        load(&directory, &keys, &keys.app_id)
    })
    .await
    .map_err(|_| unavailable())?
}

#[tauri::command]
pub async fn chat_history_save(
    app: AppHandle,
    state: State<'_, ChatHistory>,
    expected_revision: Option<String>,
    data: Value,
) -> Result<String, String> {
    let (directory, keys) = location(&app)?;
    let lock = state.lock.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| unavailable())?;
        save(
            &directory,
            &keys,
            &keys.app_id,
            expected_revision.as_deref(),
            data,
        )
    })
    .await
    .map_err(|_| unavailable())?
}

#[tauri::command]
pub async fn chat_history_clear(
    app: AppHandle,
    state: State<'_, ChatHistory>,
    expected_revision: Option<String>,
) -> Result<(), String> {
    let (directory, keys) = location(&app)?;
    let lock = state.lock.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| unavailable())?;
        clear(
            &directory,
            &keys,
            &keys.app_id,
            expected_revision.as_deref(),
        )
    })
    .await
    .map_err(|_| unavailable())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[derive(Default)]
    struct TestKeys {
        key: Mutex<Option<Vec<u8>>>,
        reads: AtomicUsize,
        creates: AtomicUsize,
        deletes: AtomicUsize,
    }

    impl KeyStore for TestKeys {
        fn get(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
            self.reads.fetch_add(1, Ordering::SeqCst);
            Ok(self.key.lock().unwrap().clone().map(Zeroizing::new))
        }

        fn create(&self, key: &[u8]) -> Result<(), String> {
            let mut stored = self.key.lock().unwrap();
            assert!(stored.is_none(), "existing keys must never be overwritten");
            self.creates.fetch_add(1, Ordering::SeqCst);
            *stored = Some(key.to_vec());
            Ok(())
        }

        fn delete(&self) -> Result<(), String> {
            self.deletes.fetch_add(1, Ordering::SeqCst);
            *self.key.lock().unwrap() = None;
            Ok(())
        }
    }

    const APP: &str = "test.companion";

    fn data(text: &str) -> Value {
        json!({"version": 1, "messages": [{"text": text}]})
    }

    #[test]
    fn absent_history_never_accesses_keyring() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(DIRECTORY);
        let keys = TestKeys::default();
        let loaded = load(&path, &keys, APP).unwrap();
        assert!(loaded.revision.is_none() && loaded.data.is_none());
        clear(&path, &keys, APP, None).unwrap();
        assert_eq!(
            clear(&path, &keys, APP, Some("stale")),
            Err(CONFLICT.into())
        );
        assert_eq!(keys.reads.load(Ordering::SeqCst), 0);
        assert_eq!(keys.creates.load(Ordering::SeqCst), 0);
        assert!(!path.exists());
    }

    #[test]
    fn round_trip_is_encrypted_and_updates_and_clears_require_current_revision() {
        let dir = tempfile::tempdir().unwrap();
        let keys = TestKeys::default();
        let first = save(dir.path(), &keys, APP, None, data("private message")).unwrap();
        let bytes = fs::read(dir.path().join(SNAPSHOT)).unwrap();
        assert!(!bytes
            .windows(b"private message".len())
            .any(|w| w == b"private message"));
        let loaded = load(dir.path(), &keys, APP).unwrap();
        assert_eq!(loaded.revision.as_deref(), Some(first.as_str()));
        assert_eq!(loaded.data, Some(data("private message")));

        assert_eq!(
            save(dir.path(), &keys, APP, None, data("stale")),
            Err(CONFLICT.into())
        );
        assert_eq!(clear(dir.path(), &keys, APP, None), Err(CONFLICT.into()));
        let second = save(dir.path(), &keys, APP, Some(&first), data("updated")).unwrap();
        assert_ne!(first, second);
        let updated = fs::read(dir.path().join(SNAPSHOT)).unwrap();
        assert_ne!(
            &bytes[MAGIC.len()..HEADER_LEN],
            &updated[MAGIC.len()..HEADER_LEN]
        );
        assert_eq!(keys.creates.load(Ordering::SeqCst), 1);
        assert_eq!(
            clear(dir.path(), &keys, APP, Some(&first)),
            Err(CONFLICT.into())
        );
        clear(dir.path(), &keys, APP, Some(&second)).unwrap();
        assert_eq!(keys.deletes.load(Ordering::SeqCst), 1);
        assert!(load(dir.path(), &keys, APP).unwrap().data.is_none());
        assert!(!dir.path().join(SNAPSHOT).exists());
    }

    #[test]
    fn corruption_wrong_key_and_wrong_app_cannot_be_overwritten_or_cleared() {
        let dir = tempfile::tempdir().unwrap();
        let keys = TestKeys::default();
        let revision = save(dir.path(), &keys, APP, None, data("secret")).unwrap();
        let path = dir.path().join(SNAPSHOT);
        let original = fs::read(&path).unwrap();
        assert!(matches!(load(dir.path(), &keys, "another.app"), Err(ref e) if e == CORRUPT));
        *keys.key.lock().unwrap() = Some(vec![7; 32]);
        assert!(matches!(load(dir.path(), &keys, APP), Err(ref e) if e == CORRUPT));
        assert_eq!(
            save(dir.path(), &keys, APP, Some(&revision), data("replacement")),
            Err(CORRUPT.into())
        );
        assert_eq!(
            clear(dir.path(), &keys, APP, Some(&revision)),
            Err(CORRUPT.into())
        );
        assert_eq!(fs::read(&path).unwrap(), original);
        *keys.key.lock().unwrap() = None;
        assert!(matches!(load(dir.path(), &keys, APP), Err(ref e) if e == UNAVAILABLE));
        assert_eq!(
            save(dir.path(), &keys, APP, Some(&revision), data("replacement")),
            Err(UNAVAILABLE.into())
        );
        assert_eq!(keys.creates.load(Ordering::SeqCst), 1);
        assert_eq!(keys.deletes.load(Ordering::SeqCst), 0);

        // Restore the test key only to exercise authenticated ciphertext damage.
        let key = vec![9; 32];
        let snapshot = Snapshot {
            revision,
            data: data("secret"),
        };
        let mut damaged = encrypt(&snapshot, &key, APP).unwrap();
        *damaged.last_mut().unwrap() ^= 1;
        assert!(matches!(decrypt(&damaged, &key, APP), Err(ref e) if e == CORRUPT));
        fs::write(&path, b"bad header").unwrap();
        assert!(matches!(load(dir.path(), &keys, APP), Err(ref e) if e == UNAVAILABLE));
        *keys.key.lock().unwrap() = Some(key);
        assert!(matches!(load(dir.path(), &keys, APP), Err(ref e) if e == CORRUPT));
    }

    #[test]
    fn invalid_and_oversized_data_and_files_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let keys = TestKeys::default();
        for invalid in [
            json!(null),
            json!([]),
            json!({"version": 2}),
            json!({"version": "1"}),
        ] {
            assert_eq!(
                save(dir.path(), &keys, APP, None, invalid),
                Err(CORRUPT.into())
            );
        }
        assert_eq!(
            save(dir.path(), &keys, APP, None, data(&"x".repeat(MAX_DATA))),
            Err(TOO_LARGE.into())
        );
        assert_eq!(keys.reads.load(Ordering::SeqCst), 0);

        let mut exact = json!({"version": 1, "text": ""});
        let overhead = serde_json::to_vec(&exact).unwrap().len();
        exact["text"] = Value::String("x".repeat(MAX_DATA - overhead));
        assert!(check_data(&exact).is_ok());
        exact["text"] = Value::String("x".repeat(MAX_DATA - overhead + 1));
        assert_eq!(check_data(&exact), Err(TOO_LARGE.into()));

        let path = dir.path().join(SNAPSHOT);
        let file = File::create(path).unwrap();
        file.set_len((MAX_FILE + 1) as u64).unwrap();
        assert!(matches!(load(dir.path(), &keys, APP), Err(ref e) if e == CORRUPT));
        assert_eq!(keys.reads.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn concurrent_writers_cannot_both_commit_the_same_revision() {
        let dir = tempfile::tempdir().unwrap();
        let keys = TestKeys::default();
        let first = save(dir.path(), &keys, APP, None, data("first")).unwrap();
        let barrier = std::sync::Barrier::new(3);
        let results = std::thread::scope(|scope| {
            let handles: Vec<_> = (0..2)
                .map(|_| {
                    scope.spawn(|| {
                        barrier.wait();
                        save(dir.path(), &keys, APP, Some(&first), data("next"))
                    })
                })
                .collect();
            barrier.wait();
            handles
                .into_iter()
                .map(|handle| handle.join().unwrap())
                .collect::<Vec<_>>()
        });
        assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
        assert_eq!(
            results
                .iter()
                .filter(|result| matches!(result, Err(e) if e == CONFLICT))
                .count(),
            1
        );
    }

    #[test]
    fn orphaned_dedicated_key_is_reused_without_overwriting() {
        let dir = tempfile::tempdir().unwrap();
        let keys = TestKeys::default();
        *keys.key.lock().unwrap() = Some(vec![5; 32]);
        save(dir.path(), &keys, APP, None, data("new")).unwrap();
        assert_eq!(keys.creates.load(Ordering::SeqCst), 0);
        assert_eq!(*keys.key.lock().unwrap(), Some(vec![5; 32]));
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_rejected_and_files_are_private() {
        use std::os::unix::{fs::symlink, fs::PermissionsExt};
        let dir = tempfile::tempdir().unwrap();
        let private = dir.path().join(DIRECTORY);
        let keys = TestKeys::default();
        save(&private, &keys, APP, None, data("secret")).unwrap();
        assert_eq!(
            fs::metadata(&private).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            fs::metadata(private.join(SNAPSHOT))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        fs::remove_file(private.join(SNAPSHOT)).unwrap();
        let other = dir.path().join("other");
        fs::write(&other, b"do not modify").unwrap();
        symlink(&other, private.join(SNAPSHOT)).unwrap();
        assert!(matches!(load(&private, &keys, APP), Err(ref e) if e == UNAVAILABLE));
        assert_eq!(
            save(&private, &keys, APP, None, data("new")),
            Err(UNAVAILABLE.into())
        );
        assert_eq!(fs::read(other).unwrap(), b"do not modify");
    }
}
