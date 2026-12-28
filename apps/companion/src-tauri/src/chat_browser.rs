//! Open only known first-party destinations in the system browser.
//! The webview cannot supply URLs, prompts, workspace IDs or credentials.
#[cfg(feature = "personal-chatgpt")]
pub(super) const USAGE: &str = "https://chatgpt.com/settings/usage";
const ERROR: &str = "CHAT_PLAN_BROWSER";

#[tauri::command]
pub async fn chat_open_claude() -> Result<(), String> {
    open("https://claude.ai/customize/connectors").map_err(|_| "CHAT_CLAUDE_BROWSER".to_owned())
}

#[cfg(feature = "personal-chatgpt")]
pub(super) fn authorize(url: &str) -> Result<(), &'static str> {
    if !url.starts_with("https://auth.openai.com/api/accounts/authorize?")
        || url.contains('#')
        || url.chars().any(char::is_control)
    {
        return Err(ERROR);
    }
    open(url)
}

#[cfg(feature = "personal-chatgpt")]
pub(super) fn usage() -> Result<(), &'static str> {
    open(USAGE)
}

#[cfg(target_os = "macos")]
fn open(url: &str) -> Result<(), &'static str> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSString, NSURL};
    let target = NSURL::URLWithString(&NSString::from_str(url)).ok_or(ERROR)?;
    NSWorkspace::sharedWorkspace()
        .openURL(&target)
        .then_some(())
        .ok_or(ERROR)
}

#[cfg(target_os = "windows")]
fn open(url: &str) -> Result<(), &'static str> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let target: Vec<_> = url.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: target is NUL-terminated and valid throughout the call. There
    // is no executable, shell command or command-line argument supplied here.
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            null(),
            target.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        )
    };
    (result as isize > 32).then_some(()).ok_or(ERROR)
}

#[cfg(all(test, feature = "personal-chatgpt"))]
#[test]
fn rejects_other_origins_paths_and_callbacks_without_opening_a_browser() {
    for candidate in [
        USAGE,
        "https://auth.openai.com.evil.example/api/accounts/authorize?",
        "file:///bad",
        "http://127.0.0.1:1455/auth/callback?code=x",
        "https://auth.openai.com/api/accounts/authorize?#token",
    ] {
        assert_eq!(authorize(candidate), Err(ERROR));
    }
}
