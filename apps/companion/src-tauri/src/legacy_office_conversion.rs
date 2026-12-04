#[cfg(test)]
mod tests {
    use super::{convert_document, has_docx_signature, has_ole_signature};

    const OLE: [u8; 8] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

    #[test]
    fn recognizes_supported_legacy_container_signatures() {
        assert!(has_ole_signature(&OLE));
        assert!(!has_ole_signature(b"not an OLE file"));
        assert!(has_docx_signature(b"PK\x03\x04payload"));
        assert!(!has_docx_signature(b"PK\x05\x06empty"));
    }

    #[test]
    fn recognizes_distinct_dos_word_and_works_headers() {
        use super::validate_source;
        assert_eq!(validate_source(b"\x31\xbe", "doc"), Ok("doc"));
        assert_eq!(validate_source(b"\x01\xfe\x01\x00", "wps"), Ok("wps"));
        assert!(validate_source(b"\x31\xbe", "wps").is_err());
    }

    #[test]
    fn rejects_unsupported_format_before_launching_a_converter() {
        assert_eq!(
            convert_document(&OLE, "docx"),
            Err("LEGACY_OFFICE_UNSUPPORTED_FORMAT".to_owned())
        );
    }

    #[test]
    fn rejects_wrong_or_empty_source_container() {
        assert_eq!(
            convert_document(b"bad", "doc"),
            Err("LEGACY_OFFICE_INVALID_INPUT".to_owned())
        );
        assert_eq!(
            convert_document(&[], "wps"),
            Err("LEGACY_OFFICE_INVALID_INPUT".to_owned())
        );
    }

    #[test]
    fn rejects_oversized_source_before_temp_or_process_creation() {
        let source = vec![0; 25 * 1024 * 1024 + 1];
        assert_eq!(
            convert_document(&source, "doc"),
            Err("LEGACY_OFFICE_INPUT_TOO_LARGE".to_owned())
        );
    }

    #[cfg(unix)]
    #[test]
    fn timeout_kills_and_waits_for_the_converter_process() {
        use super::wait_with_deadline;
        use std::process::Command;
        use std::time::Duration;

        let mut child = Command::new("/bin/sleep").arg("2").spawn().unwrap();
        assert_eq!(
            wait_with_deadline(&mut child, Duration::from_millis(20)),
            Err("LEGACY_OFFICE_TIMEOUT".to_owned())
        );
        assert!(child.try_wait().unwrap().is_some());
    }
}

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const MAX_INPUT_BYTES: usize = 25 * 1024 * 1024;
const MAX_OUTPUT_BYTES: u64 = 25 * 1024 * 1024;
const CONVERSION_TIMEOUT: Duration = Duration::from_secs(60);
const OLE_SIGNATURE: [u8; 8] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const DOCX_SIGNATURE: [u8; 4] = [0x50, 0x4b, 0x03, 0x04];

fn has_ole_signature(bytes: &[u8]) -> bool {
    bytes.starts_with(&OLE_SIGNATURE)
}

fn has_docx_signature(bytes: &[u8]) -> bool {
    bytes.starts_with(&DOCX_SIGNATURE)
}

fn source_extension(format: &str) -> Result<&'static str, String> {
    match format {
        "doc" => Ok("doc"),
        "wps" => Ok("wps"),
        _ => Err("LEGACY_OFFICE_UNSUPPORTED_FORMAT".to_owned()),
    }
}

fn validate_source(bytes: &[u8], format: &str) -> Result<&'static str, String> {
    let extension = source_extension(format)?;
    if bytes.len() > MAX_INPUT_BYTES {
        return Err("LEGACY_OFFICE_INPUT_TOO_LARGE".to_owned());
    }
    let known_legacy_header = match extension {
        "doc" => bytes.starts_with(b"\x31\xbe") || bytes.starts_with(b"{\\rtf"),
        "wps" => bytes.starts_with(b"\x01\xfe\x01\x00"),
        _ => false,
    };
    if !has_ole_signature(bytes) && !known_legacy_header {
        return Err("LEGACY_OFFICE_INVALID_INPUT".to_owned());
    }
    Ok(extension)
}

fn is_inside(path: &Path, parent: &Path) -> bool {
    path.starts_with(parent)
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(windows)]
    {
        path.extension().is_some_and(|extension| {
            extension.eq_ignore_ascii_case("exe") || extension.eq_ignore_ascii_case("com")
        })
    }
    #[cfg(not(any(unix, windows)))]
    {
        true
    }
}

fn trusted_executable(candidate: &Path, current_dir: Option<&Path>) -> Option<PathBuf> {
    if !candidate.is_absolute() {
        return None;
    }
    let canonical = fs::canonicalize(candidate).ok()?;
    if current_dir.is_some_and(|directory| is_inside(&canonical, directory))
        || !is_executable_file(&canonical)
    {
        return None;
    }
    Some(canonical)
}

#[cfg(target_os = "macos")]
fn platform_candidates() -> &'static [&'static str] {
    &[
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        "/opt/homebrew/bin/soffice",
        "/usr/local/bin/soffice",
    ]
}

#[cfg(target_os = "linux")]
fn platform_candidates() -> &'static [&'static str] {
    &[
        "/usr/bin/soffice",
        "/usr/local/bin/soffice",
        "/snap/bin/soffice",
    ]
}

#[cfg(target_os = "windows")]
fn platform_candidates() -> &'static [&'static str] {
    &[
        r"C:\Program Files\LibreOffice\program\soffice.com",
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.com",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
    ]
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn platform_candidates() -> &'static [&'static str] {
    &[]
}

fn find_converter() -> Option<PathBuf> {
    let current_dir = std::env::current_dir()
        .ok()
        .and_then(|path| fs::canonicalize(path).ok())
        .filter(|path| path.parent().is_some());
    for candidate in platform_candidates() {
        if let Some(path) = trusted_executable(Path::new(candidate), None) {
            return Some(path);
        }
    }

    let executable_names: &[&str] = if cfg!(windows) {
        &["soffice.com", "soffice.exe"]
    } else {
        &["soffice"]
    };
    for directory in std::env::split_paths(&std::env::var_os("PATH")?) {
        if !directory.is_absolute() {
            continue;
        }
        let canonical_directory = match fs::canonicalize(&directory) {
            Ok(path) => path,
            Err(_) => continue,
        };
        if current_dir
            .as_deref()
            .is_some_and(|current| is_inside(&canonical_directory, current))
        {
            continue;
        }
        for name in executable_names {
            if let Some(path) =
                trusted_executable(&canonical_directory.join(name), current_dir.as_deref())
            {
                return Some(path);
            }
        }
    }
    None
}

fn profile_settings() -> &'static str {
    r#"<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>
    <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
    <prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Writer/Content/Update">
    <prop oor:name="Link" oor:op="fuse"><value>2</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Calc/Content/Update">
    <prop oor:name="Link" oor:op="fuse"><value>1</value></prop>
  </item>
</oor:items>
"#
}

fn profile_url(profile: &Path) -> Result<String, String> {
    reqwest::Url::from_directory_path(profile)
        .map(|url| url.to_string())
        .map_err(|_| "LEGACY_OFFICE_CONVERSION_FAILED".to_owned())
}

fn terminate_and_wait(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

fn wait_with_deadline(child: &mut Child, timeout: Duration) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => return Err("LEGACY_OFFICE_CONVERSION_FAILED".to_owned()),
            Ok(None) if Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(25));
            }
            Ok(None) => {
                terminate_and_wait(child);
                return Err("LEGACY_OFFICE_TIMEOUT".to_owned());
            }
            Err(_) => {
                terminate_and_wait(child);
                return Err("LEGACY_OFFICE_CONVERSION_FAILED".to_owned());
            }
        }
    }
}

/// Converts a legacy Microsoft Word/Works document to DOCX in a private temporary profile.
pub fn convert_document(bytes: &[u8], format: &str) -> Result<Vec<u8>, String> {
    let extension = validate_source(bytes, format)?;
    let executable = find_converter().ok_or_else(|| "LEGACY_OFFICE_UNAVAILABLE".to_owned())?;
    let workspace = tempfile::Builder::new()
        .prefix("savia-office-convert-")
        .tempdir()
        .map_err(|_| "LEGACY_OFFICE_CONVERSION_FAILED".to_owned())?;
    let input_dir = workspace.path().join("input");
    let output_dir = workspace.path().join("output");
    let profile_dir = workspace.path().join("profile");
    let profile_user_dir = profile_dir.join("user");
    for directory in [&input_dir, &output_dir, &profile_user_dir] {
        fs::create_dir_all(directory).map_err(|_| "LEGACY_OFFICE_CONVERSION_FAILED".to_owned())?;
    }
    fs::write(input_dir.join(format!("source.{extension}")), bytes)
        .map_err(|_| "LEGACY_OFFICE_CONVERSION_FAILED".to_owned())?;
    fs::write(
        profile_user_dir.join("registrymodifications.xcu"),
        profile_settings(),
    )
    .map_err(|_| "LEGACY_OFFICE_CONVERSION_FAILED".to_owned())?;
    let user_installation = format!("-env:UserInstallation={}", profile_url(&profile_dir)?);
    let input_path = input_dir.join(format!("source.{extension}"));
    let mut child = Command::new(executable)
        .current_dir(workspace.path())
        .arg("--headless")
        .arg("--nologo")
        .arg("--nodefault")
        .arg("--nolockcheck")
        .arg("--nofirststartwizard")
        .arg(user_installation)
        .arg("--convert-to")
        .arg("docx:Office Open XML Text")
        .arg("--outdir")
        .arg(&output_dir)
        .arg(input_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "LEGACY_OFFICE_CONVERSION_FAILED".to_owned())?;
    wait_with_deadline(&mut child, CONVERSION_TIMEOUT)?;

    let output_path = output_dir.join("source.docx");
    let metadata = fs::symlink_metadata(&output_path)
        .map_err(|_| "LEGACY_OFFICE_CONVERSION_FAILED".to_owned())?;
    if !metadata.is_file() || metadata.len() == 0 {
        return Err("LEGACY_OFFICE_CONVERSION_FAILED".to_owned());
    }
    if metadata.len() > MAX_OUTPUT_BYTES {
        return Err("LEGACY_OFFICE_OUTPUT_TOO_LARGE".to_owned());
    }
    let output =
        fs::read(&output_path).map_err(|_| "LEGACY_OFFICE_CONVERSION_FAILED".to_owned())?;
    if output.len() as u64 > MAX_OUTPUT_BYTES || !has_docx_signature(&output) {
        return Err("LEGACY_OFFICE_CONVERSION_FAILED".to_owned());
    }
    Ok(output)
}
