use super::{valid_client, CANCELLED, DENIED, EXPIRED, INVALID, UNAVAILABLE};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::{self, Instant},
};
use zeroize::Zeroizing;

const MAX_HEADERS: usize = 8192;
const PATH: &str = "/auth/callback";
// Distinguish an authenticated provider refusal from malformed input.
const PROVIDER_ERROR: &str = "CALLBACK_PROVIDER_ERROR";

pub(super) struct Callback {
    pub code: String,
    pub client_id: String,
}

fn decode_component(value: &str) -> Result<String, &'static str> {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = bytes.get(i + 1..i + 3).ok_or(INVALID)?;
                let digit = |b: u8| (b as char).to_digit(16).map(|v| v as u8).ok_or(INVALID);
                out.push(digit(hex[0])? * 16 + digit(hex[1])?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    let text = String::from_utf8(out).map_err(|_| INVALID)?;
    if text.chars().any(char::is_control) {
        return Err(INVALID);
    }
    Ok(text)
}

fn parse(
    request: &[u8],
    address: SocketAddr,
    state: &str,
    registration: Option<&str>,
) -> Result<Callback, &'static str> {
    if request.len() > MAX_HEADERS {
        return Err(INVALID);
    }
    let request = std::str::from_utf8(request).map_err(|_| INVALID)?;
    let headers = request.strip_suffix("\r\n\r\n").ok_or(INVALID)?;
    let mut lines = headers.split("\r\n");
    let mut first = lines.next().ok_or(INVALID)?.split(' ');
    if first.next() != Some("GET") {
        return Err(INVALID);
    }
    let target = first.next().ok_or(INVALID)?;
    if first.next() != Some("HTTP/1.1") || first.next().is_some() || target.contains('#') {
        return Err(INVALID);
    }
    let (path, query) = target.split_once('?').ok_or(INVALID)?;
    if path != PATH || query.len() > 6144 {
        return Err(INVALID);
    }
    let mut host = None;
    for line in lines {
        let (name, value) = line.split_once(':').ok_or(INVALID)?;
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return Err(INVALID);
        }
        let value = value.trim();
        if value.chars().any(char::is_control) {
            return Err(INVALID);
        }
        if name.eq_ignore_ascii_case("host") {
            if host.replace(value).is_some() {
                return Err(INVALID);
            }
        } else if name.eq_ignore_ascii_case("transfer-encoding")
            || (name.eq_ignore_ascii_case("content-length") && value != "0")
        {
            return Err(INVALID);
        }
    }
    if host != Some(address.to_string().as_str()) {
        return Err(INVALID);
    }
    let mut params = HashMap::new();
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').ok_or(INVALID)?;
        let key = decode_component(key)?;
        let value = decode_component(value)?;
        if key.is_empty() || params.insert(key, value).is_some() {
            return Err(INVALID);
        }
    }
    let returned_state = params.get("state").ok_or(INVALID)?;
    if !constant_equal(returned_state.as_bytes(), state.as_bytes()) {
        return Err(INVALID);
    }
    if params.get("iss").is_some_and(|iss| iss != super::ISSUER) {
        return Err(INVALID);
    }
    if let Some(error) = params.get("error") {
        if params.contains_key("code")
            || error.is_empty()
            || error.len() > 128
            || !error
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
            || params.get("client_id").is_some_and(|id| {
                !valid_client(id) || registration.is_some_and(|saved| saved != id)
            })
        {
            return Err(INVALID);
        }
        return match error.as_str() {
            "access_denied" => Err(DENIED),
            "server_error" | "temporarily_unavailable" => Err(UNAVAILABLE),
            _ => Err(PROVIDER_ERROR),
        };
    }
    let code = params.remove("code").ok_or(INVALID)?;
    if code.is_empty() || code.len() > 4096 {
        return Err(INVALID);
    }
    let returned_client = params.remove("client_id");
    let client_id = match registration {
        Some(saved) => {
            if returned_client.as_deref().is_some_and(|id| id != saved) {
                return Err(INVALID);
            }
            saved.to_owned()
        }
        None => returned_client.ok_or(INVALID)?,
    };
    if !valid_client(&client_id) {
        return Err(INVALID);
    }
    Ok(Callback { code, client_id })
}

fn constant_equal(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |diff, (x, y)| diff | (x ^ y)) == 0
}

async fn read_request(stream: &mut TcpStream) -> Result<Zeroizing<Vec<u8>>, &'static str> {
    let mut request = Zeroizing::new(Vec::with_capacity(1024));
    let mut chunk = [0u8; 1024];
    loop {
        let n = stream.read(&mut chunk).await.map_err(|_| INVALID)?;
        if n == 0 {
            return Err(INVALID);
        }
        request.extend_from_slice(&chunk[..n]);
        if request.len() > MAX_HEADERS {
            return Err(INVALID);
        }
        if let Some(end) = request.windows(4).position(|v| v == b"\r\n\r\n") {
            if end + 4 != request.len() {
                return Err(INVALID);
            }
            return Ok(request);
        }
    }
}

async fn respond(stream: &mut TcpStream, ok: bool) {
    let body = if ok {
        "Sign-in received. You can close this window."
    } else {
        "Sign-in could not be completed. You can close this window."
    };
    let status = if ok { "200 OK" } else { "400 Bad Request" };
    let response = format!("HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    let _ = time::timeout(
        Duration::from_secs(1),
        stream.write_all(response.as_bytes()),
    )
    .await;
}

pub(super) async fn wait(
    listener: TcpListener,
    state: &str,
    registration: Option<&str>,
    cancelled: Arc<AtomicBool>,
) -> Result<Callback, &'static str> {
    let address = listener.local_addr().map_err(|_| UNAVAILABLE)?;
    let deadline = Instant::now() + Duration::from_secs(600);
    let mut attempts = 0u8;
    loop {
        if cancelled.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        if Instant::now() >= deadline {
            return Err(EXPIRED);
        }
        let accepted = time::timeout(Duration::from_millis(100), listener.accept()).await;
        let (mut stream, peer) = match accepted {
            Err(_) => continue,
            Ok(Err(_)) => return Err(UNAVAILABLE),
            Ok(Ok(pair)) => pair,
        };
        if !peer.ip().is_loopback() {
            continue;
        }
        attempts += 1;
        let request = time::timeout(Duration::from_secs(2), read_request(&mut stream)).await;
        let result = match request {
            Ok(Ok(bytes)) => parse(&bytes, address, state, registration),
            _ => Err(INVALID),
        };
        let terminal =
            result.is_ok() || matches!(result, Err(DENIED | UNAVAILABLE | PROVIDER_ERROR));
        respond(&mut stream, result.is_ok()).await;
        if terminal {
            return match result {
                Err(PROVIDER_ERROR) => Err(INVALID),
                other => other,
            };
        }
        if attempts >= 16 {
            return Err(INVALID);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(query: &str) -> Vec<u8> {
        format!("GET /auth/callback?{query} HTTP/1.1\r\nHost: 127.0.0.1:1234\r\n\r\n").into_bytes()
    }
    fn address() -> SocketAddr {
        "127.0.0.1:1234".parse().unwrap()
    }

    #[test]
    fn strict_callback() {
        let cb = parse(
            &request("state=abc&code=hello%2Bworld&client_id=oaiapp_test"),
            address(),
            "abc",
            None,
        )
        .unwrap_or_else(|_| panic!());
        assert_eq!(cb.code, "hello+world");
        assert_eq!(cb.client_id, "oaiapp_test");
        assert!(parse(
            &request("state=abc&code=x"),
            address(),
            "abc",
            Some("oaiapp_test")
        )
        .is_ok());
        for query in [
            "state=bad&code=x&client_id=oaiapp_test",
            "state=abc&code=x&client_id=dynamic_agent_client",
            "state=abc&code=x&client_id=oaiapp_other",
            "state=abc&code=x&code=y",
            "state=abc&code=%xx",
            "state=abc&code=%0a",
            "state=abc&code=x&iss=https%3A%2F%2Fevil.test",
            "state=abc&error=access_denied&code=x",
        ] {
            assert!(parse(&request(query), address(), "abc", Some("oaiapp_test")).is_err());
        }
        assert!(matches!(
            parse(
                &request("state=abc&error=access_denied"),
                address(),
                "abc",
                None
            ),
            Err(DENIED)
        ));
        let wrong_host = String::from_utf8(request("state=abc&code=x"))
            .unwrap()
            .replace("127.0.0.1:1234", "evil.test");
        assert!(parse(wrong_host.as_bytes(), address(), "abc", Some("oaiapp_test")).is_err());
    }

    #[test]
    fn provider_errors_require_valid_state_and_well_formed_callback() {
        assert!(matches!(
            parse(
                &request("state=abc&error=invalid_scope"),
                address(),
                "abc",
                None
            ),
            Err(PROVIDER_ERROR)
        ));
        assert!(matches!(
            parse(
                &request("state=abc&error=temporarily_unavailable"),
                address(),
                "abc",
                None
            ),
            Err(UNAVAILABLE)
        ));
        for query in [
            "state=wrong&error=access_denied",
            "state=wrong&error=invalid_scope",
            "state=abc&error=",
            "state=abc&error=%0a",
            "state=abc&error=invalid_scope&code=x",
            "state=abc&error=access_denied&client_id=oaiapp_other",
        ] {
            assert!(matches!(
                parse(&request(query), address(), "abc", Some("oaiapp_test")),
                Err(INVALID)
            ));
        }
    }

    #[tokio::test]
    async fn authenticated_provider_error_ends_listener() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let browser = tokio::spawn(async move {
            let mut stream = TcpStream::connect(address).await.unwrap();
            let request = format!("GET /auth/callback?state=abc&error=invalid_scope HTTP/1.1\r\nHost: {address}\r\n\r\n");
            stream.write_all(request.as_bytes()).await.unwrap();
            let mut response = String::new();
            stream.read_to_string(&mut response).await.unwrap();
            assert!(response.starts_with("HTTP/1.1 400"));
        });
        assert!(matches!(
            wait(listener, "abc", None, Arc::new(AtomicBool::new(false))).await,
            Err(INVALID)
        ));
        browser.await.unwrap();
    }

    #[tokio::test]
    async fn listener_ignores_invalid_requests_until_valid_callback() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let browser = tokio::spawn(async move {
            for state in ["wrong", "abc"] {
                let mut stream = TcpStream::connect(address).await.unwrap();
                let request = format!("GET /auth/callback?state={state}&code=test&client_id=oaiapp_test HTTP/1.1\r\nHost: {address}\r\n\r\n");
                stream.write_all(request.as_bytes()).await.unwrap();
                let mut response = String::new();
                stream.read_to_string(&mut response).await.unwrap();
                if state == "wrong" {
                    assert!(response.starts_with("HTTP/1.1 400"));
                } else {
                    assert!(response.starts_with("HTTP/1.1 200"));
                }
            }
        });
        let result = wait(listener, "abc", None, Arc::new(AtomicBool::new(false)))
            .await
            .unwrap();
        assert_eq!(result.code, "test");
        assert_eq!(result.client_id, "oaiapp_test");
        browser.await.unwrap();
    }

    #[tokio::test]
    async fn cancelled_listener_does_not_wait() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let cancelled = Arc::new(AtomicBool::new(true));
        assert!(matches!(
            wait(listener, "abc", None, cancelled).await,
            Err(CANCELLED)
        ));
    }
}
