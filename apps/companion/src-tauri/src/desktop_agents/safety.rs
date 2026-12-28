//! Validate the public projection, never relay raw protocol messages.
use super::protocol::{Catalog, Choice, Prompt};
use std::collections::HashSet;

pub(super) fn id(value: &str) -> bool {
    (12..=80).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub(super) fn prompt_ok(p: &Prompt) -> bool {
    !p.text.trim().is_empty()
        && p.text.len() <= 96 * 1024
        && !p.text.contains('\0')
        && p.skills.len() <= 16
        && p.skills.iter().collect::<HashSet<_>>().len() == p.skills.len()
        && p.skills
            .iter()
            .chain([&p.agent, &p.model])
            .all(|s| s.len() <= 1024 && !s.chars().any(char::is_control))
}

pub(super) fn safe_visible(s: &str) -> bool {
    !s.chars().any(|c| (c.is_control() && !matches!(c,'\n'|'\t')) ||
      matches!(c,'\u{061c}'|'\u{200b}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2060}'..='\u{206f}'|'\u{feff}'))
}

fn secret(s: &str) -> bool {
    let s = s.to_ascii_lowercase();
    [
        "-----begin ",
        "bearer ",
        "authorization:",
        "authorization=",
        "cookie:",
        "set-cookie",
        "private_key",
        "private-key",
        "api-key",
        "api_key",
        "apikey",
        "api key=",
        "password",
        "passwd=",
        "secret=",
        "token=",
        "token:",
        "token\"",
        "--token ",
        "--secret ",
        "access_token",
        "refresh_token",
        "id_token",
        "auth.json",
        ".env",
        ".netrc",
        "id_rsa",
        "id_ed25519",
        "xoxb-",
        "github_pat_",
        "ghp_",
        "akia",
        "://user:",
        "credential",
        "keychain",
        "security find-",
        "client_secret",
        "eyjhbgci",
    ]
    .iter()
    .any(|needle| s.contains(needle))
        || s.split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
            .any(|word| word.starts_with("sk-") && word.len() >= 16)
}

pub(super) fn reviewable(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 16 * 1024 && safe_visible(s) && !secret(s)
}

pub(super) fn display(s: &str, max: usize) -> String {
    if !safe_visible(s) || secret(s) {
        return String::new();
    }
    s.chars().take(max).collect()
}

fn choices(list: &mut Vec<Choice>) {
    let mut seen = HashSet::new();
    list.retain_mut(|item| {
        if item.id.is_empty()
            || item.id.len() > 1024
            || !safe_visible(&item.id)
            || item.id.chars().any(char::is_control)
            || !seen.insert(item.id.clone())
        {
            return false;
        }
        item.label = display(&item.label, 240);
        if item.label.trim().is_empty() {
            return false;
        }
        item.description = display(&item.description, 480);
        true
    });
}

pub(super) fn catalog(mut catalog: Catalog) -> Result<Catalog, &'static str> {
    for items in [
        &mut catalog.agents,
        &mut catalog.models,
        &mut catalog.skills,
    ] {
        if items.len() > 4096 {
            return Err("limit");
        }
        choices(items);
    }
    for id in [&catalog.agent, &catalog.model] {
        if id.len() > 1024 || !safe_visible(id) {
            return Err("protocol");
        }
    }
    if serde_json::to_vec(&catalog).map_err(|_| "protocol")?.len() > 3 * 1024 * 1024 {
        return Err("limit");
    }
    Ok(catalog)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_messages_and_rejects_deceptive_or_secret_reviews() {
        assert!(reviewable("git status --short"));
        for text in [
            "cat .env",
            "git \u{202e}push",
            "ok\rhidden",
            "echo $API_KEY",
            "Authorization: redacted",
            "auth.json",
            &"x".repeat(16385),
        ] {
            assert!(!reviewable(text));
        }
        let mut p = Prompt {
            text: "help".into(),
            ..Prompt::default()
        };
        assert!(prompt_ok(&p));
        p.skills = vec!["one".into(), "one".into()];
        assert!(!prompt_ok(&p));
        p.skills.clear();
        p.text = " ".into();
        assert!(!prompt_ok(&p));
    }
}
