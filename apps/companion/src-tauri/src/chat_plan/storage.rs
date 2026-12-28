//! An independent key and snapshot for renewable sessions. Chat history
//! settings (including Clear history) never control or contain these grants.
use super::{Accounts, STORAGE};
use crate::chat_history::{
    ensure_directory, lock_directory, persist, random_bytes, regular_file, KeyStore,
    NativeKeyStore, SNAPSHOT,
};
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, CHACHA20_POLY1305};
use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use zeroize::Zeroizing;

const MAGIC: &[u8; 8] = b"SVPLAN01";
const MAX_FILE: usize = 2 * 1024 * 1024;
const NONCE: usize = 12;

#[derive(Clone)]
pub(super) struct Location {
    directory: PathBuf,
    app_id: String,
}

impl Location {
    pub(super) fn from_app(app: &AppHandle) -> Result<Self, &'static str> {
        Ok(Self {
            directory: app
                .path()
                .app_data_dir()
                .map_err(|_| STORAGE)?
                .join("chatgpt-plan-v1"),
            app_id: app.config().identifier.clone(),
        })
    }

    pub(super) async fn open(&self, create: bool) -> Result<Option<Vault>, &'static str> {
        let location = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let keys = NativeKeyStore {
                app_id: location.app_id.clone(),
                namespace: "chatgpt-plan",
            };
            Vault::read(&location.directory, &location.app_id, &keys, create)
        })
        .await
        .map_err(|_| STORAGE)?
    }
}

pub(super) struct Vault {
    pub accounts: Accounts,
    directory: PathBuf,
    _lock: File,
    aad: Vec<u8>,
    key: LessSafeKey,
}

impl Vault {
    fn read(
        directory: &Path,
        app_id: &str,
        keys: &impl KeyStore,
        create: bool,
    ) -> Result<Option<Self>, &'static str> {
        let path = directory.join(SNAPSHOT);
        // Simply opening Companion should not provision a key or a host.
        if !create && regular_file(&path).map_err(|_| STORAGE)?.is_none() {
            return Ok(None);
        }
        ensure_directory(directory).map_err(|_| STORAGE)?;
        let lock = lock_directory(directory).map_err(|_| STORAGE)?;
        let existing = regular_file(&path).map_err(|_| STORAGE)?;
        if existing.is_none() && !create {
            return Ok(None);
        }
        let secret = match keys.get().map_err(|_| STORAGE)? {
            Some(key) => key,
            None if existing.is_none() && create => {
                let key = Zeroizing::new(random_bytes::<32>().map_err(|_| STORAGE)?);
                keys.create(&key[..]).map_err(|_| STORAGE)?;
                let saved = keys.get().map_err(|_| STORAGE)?.ok_or(STORAGE)?;
                if *saved != key[..] {
                    return Err(STORAGE);
                }
                saved
            }
            None => return Err(STORAGE),
        };
        let key =
            LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, &secret).map_err(|_| STORAGE)?);
        let aad = [MAGIC.as_slice(), app_id.as_bytes()].concat();
        let accounts = if let Some(ref metadata) = existing {
            if metadata.len() > MAX_FILE as u64 {
                return Err(STORAGE);
            }
            let mut buffer = Zeroizing::new(Vec::with_capacity(metadata.len() as usize));
            File::open(&path)
                .map_err(|_| STORAGE)?
                .take((MAX_FILE + 1) as u64)
                .read_to_end(&mut buffer)
                .map_err(|_| STORAGE)?;
            decode(&mut buffer, &key, &aad)?
        } else {
            Accounts::new()
        };
        let vault = Self {
            accounts,
            _lock: lock,
            directory: directory.into(),
            key,
            aad,
        };
        if existing.is_none() {
            vault.persist()?;
        }
        Ok(Some(vault))
    }

    fn persist(&self) -> Result<(), &'static str> {
        if !self.accounts.valid() {
            return Err(STORAGE);
        }
        let nonce = random_bytes::<NONCE>().map_err(|_| STORAGE)?;
        let mut body = Zeroizing::new(serde_json::to_vec(&self.accounts).map_err(|_| STORAGE)?);
        self.key
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(&self.aad),
                &mut *body,
            )
            .map_err(|_| STORAGE)?;
        let encrypted = [MAGIC.as_slice(), &nonce, body.as_slice()].concat();
        if encrypted.len() > MAX_FILE {
            return Err(STORAGE);
        }
        persist(&self.directory, &encrypted).map_err(|_| STORAGE)
    }

    // Keep the cross-process file lock through rotation and durable replacement.
    pub(super) async fn save(self) -> Result<Self, &'static str> {
        tauri::async_runtime::spawn_blocking(move || {
            self.persist()?;
            Ok(self)
        })
        .await
        .map_err(|_| STORAGE)?
    }
}

fn decode(bytes: &mut [u8], key: &LessSafeKey, aad: &[u8]) -> Result<Accounts, &'static str> {
    if !bytes.starts_with(MAGIC) || bytes.len() > MAX_FILE || bytes.len() < MAGIC.len() + NONCE {
        return Err(STORAGE);
    }
    let (header, body) = bytes.split_at_mut(MAGIC.len() + NONCE);
    let nonce = Nonce::try_assume_unique_for_key(&header[MAGIC.len()..]).map_err(|_| STORAGE)?;
    let plaintext = key
        .open_in_place(nonce, Aad::from(aad), body)
        .map_err(|_| STORAGE)?;
    let accounts: Accounts = serde_json::from_slice(plaintext).map_err(|_| STORAGE)?;
    accounts.valid().then_some(accounts).ok_or(STORAGE)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, fs};

    #[derive(Default)]
    struct Keys(RefCell<Option<Vec<u8>>>);
    impl KeyStore for Keys {
        fn get(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
            Ok(self.0.borrow().clone().map(Zeroizing::new))
        }
        fn create(&self, key: &[u8]) -> Result<(), String> {
            *self.0.borrow_mut() = Some(key.to_owned());
            Ok(())
        }
        fn delete(&self) -> Result<(), String> {
            *self.0.borrow_mut() = None;
            Ok(())
        }
    }

    #[test]
    fn no_key_until_requested_and_no_plaintext_or_destructive_recovery() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("session");
        let file = path.join(SNAPSHOT);
        let keys = Keys::default();
        assert!(Vault::read(&path, "app", &keys, false).unwrap().is_none());
        assert!(keys.0.borrow().is_none() && !path.exists());
        let mut vault = Vault::read(&path, "app", &keys, true).unwrap().unwrap();
        let host = vault.accounts.host.clone();
        vault
            .accounts
            .install(None, super::super::tests::grant("first"))
            .unwrap();
        vault.persist().unwrap();
        let bytes = fs::read(&file).unwrap();
        for secret in [
            "fake-refresh",
            "fake-access",
            "fake-id-token",
            "oaiapp_",
            &host,
        ] {
            assert!(!bytes.windows(secret.len()).any(|w| w == secret.as_bytes()));
        }
        vault.persist().unwrap();
        drop(vault);
        let mut second = fs::read(&file).unwrap();
        assert_ne!(bytes, second);
        let restored = Vault::read(&path, "app", &keys, false).unwrap().unwrap();
        assert_eq!(restored.accounts.host, host);
        assert_eq!(
            restored.accounts.registrations[0]
                .tokens
                .as_ref()
                .unwrap()
                .access,
            "fake-access"
        );
        drop(restored);
        assert!(Vault::read(&path, "different-app", &keys, true).is_err());
        *second.last_mut().unwrap() ^= 1;
        fs::write(&file, &second).unwrap();
        assert!(Vault::read(&path, "app", &keys, true).is_err());
        keys.delete().unwrap();
        assert!(Vault::read(&path, "app", &keys, true).is_err());
        assert!(keys.0.borrow().is_none());
        assert_eq!(fs::read(&file).unwrap(), second);
    }
}
