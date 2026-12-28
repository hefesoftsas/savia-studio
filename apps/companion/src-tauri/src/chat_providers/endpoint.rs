//! Only an explicitly connected, HTTPS, public endpoint can receive its own key.
//! Bind every saved conversation to the entire normalized API base. Resolve
//! again for each request, reject mixed answers, then pin the validated result.
use ring::digest::{digest, SHA256};
use std::{
    net::{SocketAddr, ToSocketAddrs},
    sync::mpsc,
    time::Duration,
};
use url::{Host, Url};

pub(super) const INVALID: &str = "CHAT_PROVIDER_URL";

pub(super) fn canonical_base(raw: &str) -> Result<String, &'static str> {
    let raw = raw.trim();
    if raw.len() > 350
        || !raw.starts_with("https://")
        || !raw.is_ascii()
        || raw.bytes().any(|b| b.is_ascii_control() || b == b' ')
        || raw.contains(['@', '\\', '%', '?', '#'])
        || raw.contains("/./")
        || raw.contains("..")
        || raw.ends_with("/.")
    {
        return Err(INVALID);
    }
    let url = Url::parse(raw).map_err(|_| INVALID)?;
    let Some(Host::Domain(host)) = url.host() else {
        return Err(INVALID);
    };
    if !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || !host.contains('.')
        || host.len() > 253
        || !host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        || [
            "localhost",
            "local",
            "internal",
            "invalid",
            "home.arpa",
            "onion",
            "workers.dev",
            "cloudflare.com",
            "openai.com",
            "opencode.ai",
            "openrouter.ai",
            "anthropic.com",
        ]
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
        || !url
            .path()
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._~/".contains(&b))
        || url.path().contains("//")
    {
        return Err(INVALID);
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

pub(super) fn identity(base: &str) -> String {
    let bytes = digest(&SHA256, base.as_bytes());
    let suffix: String = bytes.as_ref()[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!("compatible-{suffix}")
}

fn validated(base: &str, addrs: Vec<SocketAddr>) -> Result<Vec<SocketAddr>, &'static str> {
    savia_runner_inference::compatible_host(base, &addrs).map_err(|_| INVALID)?;
    Ok(addrs)
}

pub(super) async fn resolve(base: &str) -> Result<Vec<SocketAddr>, &'static str> {
    const UNREACHABLE: &str = "CHAT_CATALOG_UNAVAILABLE";
    let url = Url::parse(&canonical_base(base)?).map_err(|_| INVALID)?;
    let host = url.host_str().ok_or(INVALID)?.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        // Bound the wait even when the OS resolver itself is slow.
        let (tx, rx) = mpsc::sync_channel(1);
        std::thread::Builder::new()
            .name("companion-chat-dns".into())
            .spawn(move || {
                let result = (host.as_str(), 443)
                    .to_socket_addrs()
                    .map(|list| list.take(65).collect::<Vec<_>>());
                let _ = tx.send(result);
            })
            .map_err(|_| UNREACHABLE)?;
        let addrs = rx
            .recv_timeout(Duration::from_secs(7))
            .map_err(|_| UNREACHABLE)?
            .map_err(|_| UNREACHABLE)?;
        validated(url.as_str(), addrs)
    })
    .await
    .map_err(|_| UNREACHABLE)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_public_https_only_and_binds_models_to_the_exact_api_base() {
        let normalized = canonical_base("https://AI.example.org:443/api/v1/").unwrap();
        assert_eq!(normalized, "https://ai.example.org/api/v1");
        assert_eq!(
            identity(&normalized),
            identity("https://ai.example.org/api/v1")
        );
        assert_ne!(
            identity(&normalized),
            identity("https://ai.example.org/other/v1")
        );
        for bad in [
            "http://ai.example.org/v1",
            "https://127.0.0.1/v1",
            "https://[::1]/v1",
            "https://2130706433/v1",
            "https://localhost",
            "https://my.home.arpa",
            "https://service.local/v1",
            "https://service.internal/v1",
            "https://secret@api.example.org/v1",
            "https://api.example.org/v1?key=secret",
            "https://a.example.org/%2f",
            "https://a.example.org/v1#x",
            "https://a.example.org:8888",
            "https://example.org/../v1",
            "https://api.openai.com/v1",
            "https://api.cloudflare.com/client/v4",
            "https://a.workers.dev/v1",
        ] {
            assert!(canonical_base(bad).is_err(), "{bad}");
        }
    }
    #[test]
    fn rejects_mixed_public_private_dns_and_special_ranges() {
        let valid = "1.1.1.1:443".parse().unwrap();
        assert!(validated(
            "https://chat.example.org",
            vec![valid, "[2606:4700:4700::1111]:443".parse().unwrap()]
        )
        .is_ok());
        for value in [
            "127.1.2.3:443",
            "10.2.1.2:443",
            "169.254.169.254:443",
            "100.100.100.200:443",
            "192.168.0.1:443",
            "192.0.2.1:443",
            "198.18.0.1:443",
            "224.0.0.1:443",
            "8.8.8.8:80",
            "[::ffff:127.0.0.1]:443",
            "[::1]:443",
            "[fd00::1]:443",
            "[fe80::1]:443",
            "[2002:7f00:1::]:443",
            "[64:ff9b::7f00:1]:443",
            "[2001:db8::1]:443",
        ] {
            assert!(
                validated(
                    "https://chat.example.org",
                    vec![valid, value.parse().unwrap()]
                )
                .is_err(),
                "{value}"
            );
        }
        assert!(validated("https://chat.example.org", vec![]).is_err());
    }
}
