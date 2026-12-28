//! Explicit export of a visible chat branch to the user's Downloads directory.
//! The renderer cannot select a path, and neither content nor paths are logged.
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use tauri::{AppHandle, Manager};
use zeroize::Zeroizing;

const MAX_BYTES: usize = 16 * 1024 * 1024;
const EMPTY: &str = "CHAT_EXPORT_EMPTY";
const TOO_LARGE: &str = "CHAT_EXPORT_TOO_LARGE";
const UNAVAILABLE: &str = "CHAT_EXPORT_UNAVAILABLE";

fn validate(markdown: &str) -> Result<(), String> {
    if markdown.len() > MAX_BYTES {
        return Err(TOO_LARGE.into());
    }
    if markdown.trim().is_empty() {
        return Err(EMPTY.into());
    }
    Ok(())
}

fn private_create_new(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(error) = file.set_permissions(fs::Permissions::from_mode(0o600)) {
            drop(file);
            let _ = fs::remove_file(path);
            return Err(error);
        }
    }
    // Windows inherits the user's Downloads directory ACL.
    Ok(file)
}

// Remove an incomplete file if either the write or flush fails.
fn write_created(
    path: &Path,
    mut file: File,
    write: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<()> {
    let result = write(&mut file).and_then(|_| file.sync_all());
    drop(file);
    if result.is_err() {
        let _ = fs::remove_file(path);
    }
    result
}

fn export_to(directory: &Path, markdown: &str, timestamp: u128) -> Result<String, String> {
    validate(markdown)?;
    fs::create_dir_all(directory).map_err(|_| UNAVAILABLE.to_string())?;
    for attempt in 0..32 {
        let suffix = if attempt == 0 {
            String::new()
        } else {
            format!("-{attempt}")
        };
        let name = format!("savia-chat-{timestamp}{suffix}.md");
        let path = directory.join(&name);
        match private_create_new(&path) {
            Ok(file) => {
                write_created(&path, file, |file| file.write_all(markdown.as_bytes()))
                    .map_err(|_| UNAVAILABLE.to_string())?;
                return Ok(name);
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err(UNAVAILABLE.into()),
        }
    }
    Err(UNAVAILABLE.into())
}

#[tauri::command]
pub async fn chat_export(app: AppHandle, markdown: String) -> Result<String, String> {
    validate(&markdown)?;
    let directory = app
        .path()
        .download_dir()
        .map_err(|_| UNAVAILABLE.to_string())?;
    let markdown = Zeroizing::new(markdown);
    tauri::async_runtime::spawn_blocking(move || {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| UNAVAILABLE.to_string())?
            .as_millis();
        export_to(&directory, &markdown, timestamp)
    })
    .await
    .map_err(|_| UNAVAILABLE.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exports_private_markdown_with_generated_basename_and_preserves_collisions() {
        let directory = tempfile::tempdir().unwrap();
        let first = export_to(directory.path(), "# Private\n\nHello", 1234).unwrap();
        let second = export_to(directory.path(), "Second", 1234).unwrap();
        assert_eq!(first, "savia-chat-1234.md");
        assert_eq!(second, "savia-chat-1234-1.md");
        assert_eq!(
            fs::read(directory.path().join(&first)).unwrap(),
            b"# Private\n\nHello"
        );
        assert_eq!(fs::read(directory.path().join(&second)).unwrap(), b"Second");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(directory.path().join(first))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
    }

    #[test]
    fn rejects_empty_and_oversized_input_before_creating_files() {
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join("downloads");
        assert_eq!(export_to(&target, " \n\t", 1), Err(EMPTY.into()));
        assert_eq!(
            export_to(&target, &"x".repeat(MAX_BYTES + 1), 1),
            Err(TOO_LARGE.into())
        );
        assert!(!target.exists());
        assert!(validate(&"x".repeat(MAX_BYTES)).is_ok());
    }

    #[test]
    fn failed_write_removes_partial_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("partial.md");
        let file = private_create_new(&path).unwrap();
        let result = write_created(&path, file, |file| {
            file.write_all(b"partial")?;
            Err(io::Error::other("test failure"))
        });
        assert!(result.is_err());
        assert!(!path.exists());
    }

    #[test]
    fn collision_exhaustion_and_invalid_directory_fail_without_overwriting() {
        let directory = tempfile::tempdir().unwrap();
        for attempt in 0..32 {
            let suffix = if attempt == 0 {
                String::new()
            } else {
                format!("-{attempt}")
            };
            fs::write(
                directory.path().join(format!("savia-chat-7{suffix}.md")),
                b"existing",
            )
            .unwrap();
        }
        assert_eq!(
            export_to(directory.path(), "new", 7),
            Err(UNAVAILABLE.into())
        );
        for entry in fs::read_dir(directory.path()).unwrap() {
            assert_eq!(fs::read(entry.unwrap().path()).unwrap(), b"existing");
        }
        let file = directory.path().join("not-a-directory");
        fs::write(&file, b"existing").unwrap();
        assert_eq!(export_to(&file, "new", 7), Err(UNAVAILABLE.into()));
    }

    #[cfg(unix)]
    #[test]
    fn existing_symlink_is_never_followed() {
        use std::os::unix::fs::symlink;
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join("target");
        fs::write(&target, b"existing").unwrap();
        symlink(&target, directory.path().join("savia-chat-9.md")).unwrap();
        assert_eq!(
            export_to(directory.path(), "new", 9).unwrap(),
            "savia-chat-9-1.md"
        );
        assert_eq!(fs::read(target).unwrap(), b"existing");
    }
}
