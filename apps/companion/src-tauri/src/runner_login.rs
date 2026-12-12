//! Per-user, per-bundle opt-in. The login item contains no server or key.
use tauri::AppHandle;

#[cfg(any(target_os = "macos", test))]
fn configure(dir: &std::path::Path, id: &str, enabled: Option<bool>) -> std::io::Result<bool> {
    use std::{fs, io::Write};
    if id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
    {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    let path = dir.join(format!("{id}.runner-login.plist"));
    let plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>{id}.runner-login</string>
<key>ProgramArguments</key><array><string>/usr/bin/open</string><string>-b</string><string>{id}</string></array>
<key>RunAtLoad</key><true/>
</dict></plist>
"#
    );
    let exists = match fs::symlink_metadata(&path) {
        Ok(info)
            if info.is_file()
                && info.len() == plist.len() as u64
                && fs::read_to_string(&path)? == plist =>
        {
            true
        }
        Ok(_) => return Err(std::io::ErrorKind::AlreadyExists.into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(error),
    };
    match enabled {
        Some(true) if !exists => {
            fs::create_dir_all(dir)?;
            let mut file = tempfile::NamedTempFile::new_in(dir)?;
            file.write_all(plist.as_bytes())?;
            file.persist_noclobber(path)?;
        }
        Some(false) if exists => fs::remove_file(path)?,
        _ => {}
    }
    Ok(enabled.unwrap_or(exists))
}

#[tauri::command]
pub fn runner_login(app: AppHandle, enabled: Option<bool>) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let failure = "Login item unavailable.";
        let dir = app
            .path()
            .home_dir()
            .map_err(|_| failure)?
            .join("Library/LaunchAgents");
        configure(&dir, &app.config().identifier, enabled).map_err(|_| failure.into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, enabled);
        Err("Unsupported platform.".into())
    }
}

#[test]
fn login_item_is_optional_isolated_and_preserves_unmanaged_files() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let id = "org.example.plugins";
    assert!(!configure(dir, id, None).unwrap());
    assert!(configure(dir, id, Some(true)).unwrap());
    assert!(configure(dir, id, None).unwrap());
    assert!(!configure(dir, "org.example", None).unwrap());
    assert!(!configure(dir, id, Some(false)).unwrap());
    let path = dir.join(format!("{id}.runner-login.plist"));
    std::fs::write(&path, "custom").unwrap();
    for state in [true, false] {
        assert!(configure(dir, id, Some(state)).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "custom");
    }
    assert!(configure(dir, "../other", Some(true)).is_err());
}
