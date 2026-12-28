use std::time::{Duration, Instant};

use reqwest::{header::AUTHORIZATION, redirect::Policy, Client, Method, Url};
use serde::Deserialize;
use serde_json::Value;

const MAX_TOKEN_BYTES: usize = 8 * 1024;
const MAX_REQUEST_BYTES: usize = 12 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Operation {
    Capabilities,
    Transcribe,
    Summarize,
    Save,
    Recordings,
    Sessioncreate,
    Sessionchunk,
    Sessionfinalize,
    Runnerjobs,
    Runnercreate,
    Runnerclaim,
    Runnercomplete,
    Runnerrenew,
    Runnerprogress,
    Runnerfail,
    // Native credential storage only; never accepted from companion_request.
    #[serde(skip)]
    Runnercredentialrequest,
    #[serde(skip)]
    Runnercredentialrenew,
}

impl Operation {
    fn diagnostic_phase(self) -> &'static str {
        match self {
            Self::Capabilities => "backend_capabilities",
            Self::Transcribe => "backend_transcribe",
            Self::Summarize => "backend_summarize",
            Self::Save => "backend_save",
            Self::Recordings => "backend_recordings",
            Self::Sessioncreate => "backend_session_create",
            Self::Sessionchunk => "backend_session_chunk",
            Self::Sessionfinalize => "backend_session_finalize",
            Self::Runnerjobs => "backend_runner_jobs",
            Self::Runnercreate => "backend_runner_create",
            Self::Runnerclaim => "backend_runner_claim",
            Self::Runnercomplete => "backend_runner_complete",
            Self::Runnerrenew => "backend_runner_renew",
            Self::Runnerprogress => "backend_runner_progress",
            Self::Runnerfail => "backend_runner_fail",
            Self::Runnercredentialrequest => "backend_runner_credential_request",
            Self::Runnercredentialrenew => "backend_runner_credential_renew",
        }
    }

    fn path(self) -> &'static str {
        match self {
            Self::Capabilities => "capabilities",
            Self::Transcribe => "transcribe",
            Self::Summarize => "summarize",
            Self::Save => "recordings",
            Self::Recordings => "recordings",
            Self::Sessioncreate | Self::Sessionchunk | Self::Sessionfinalize => "sessions",
            Self::Runnerjobs
            | Self::Runnercreate
            | Self::Runnercomplete
            | Self::Runnerrenew
            | Self::Runnerprogress
            | Self::Runnerfail => "runner/jobs",
            Self::Runnerclaim => "runner/claim",
            Self::Runnercredentialrequest => "runner/credential/renewal/request",
            Self::Runnercredentialrenew => "runner/credential/renew",
        }
    }

    fn method(self) -> Method {
        match self {
            Self::Capabilities | Self::Recordings | Self::Runnerjobs => Method::GET,
            Self::Transcribe
            | Self::Summarize
            | Self::Save
            | Self::Sessioncreate
            | Self::Sessionchunk
            | Self::Sessionfinalize => Method::POST,
            Self::Runnercreate
            | Self::Runnerclaim
            | Self::Runnercomplete
            | Self::Runnerrenew
            | Self::Runnerprogress
            | Self::Runnerfail
            | Self::Runnercredentialrequest
            | Self::Runnercredentialrenew => Method::POST,
        }
    }
}

#[derive(Deserialize)]
pub struct CompanionRequest {
    pub origin: String,
    pub token: String,
    pub operation: Operation,
    #[serde(default)]
    pub body: Option<Value>,
}

pub(crate) fn validate_origin(value: &str) -> Result<Url, String> {
    let url = Url::parse(value).map_err(|_| "Enter a valid Savia server origin.".to_string())?;
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let local = matches!(host.as_str(), "localhost" | "127.0.0.1" | "::1" | "[::1]");
    if !matches!(url.scheme(), "https" | "http")
        || (url.scheme() == "http" && !local)
        || url.username() != ""
        || url.password().is_some()
        || !matches!(url.path(), "" | "/")
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Server origin must be HTTPS; HTTP is allowed only for localhost.".into());
    }
    Ok(url)
}

pub(crate) fn validate_token(token: &str) -> Result<(), String> {
    if token.is_empty()
        || token.len() > MAX_TOKEN_BYTES
        || token.bytes().any(|byte| !(0x21..=0x7e).contains(&byte))
        || token.to_ascii_lowercase().starts_with("sk-or-")
    {
        return Err("Enter a valid Savia access token.".into());
    }
    Ok(())
}

fn build_url(origin: &str, operation: Operation) -> Result<Url, String> {
    let mut url = validate_origin(origin)?;
    url.set_path(&format!("/v1/companion/{}", operation.path()));
    if matches!(operation, Operation::Runnerjobs) {
        url.set_query(Some("sections=1"));
    }
    Ok(url)
}

fn request_target(origin: &str, operation: Operation, body: Value) -> Result<(Url, Value), String> {
    let mut url = build_url(origin, operation)?;
    if matches!(
        operation,
        Operation::Sessionchunk | Operation::Sessionfinalize
    ) {
        let id = body
            .get("sessionId")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let valid = id.len() == 36
            && id.bytes().enumerate().all(|(index, byte)| {
                if matches!(index, 8 | 13 | 18 | 23) {
                    byte == b'-'
                } else {
                    byte.is_ascii_hexdigit()
                }
            });
        if !valid {
            return Err("Invalid recording session identifier.".into());
        }
        let suffix = if matches!(operation, Operation::Sessionchunk) {
            "chunks"
        } else {
            "finalize"
        };
        url.set_path(&format!("/v1/companion/sessions/{id}/{suffix}"));
        return Ok((
            url,
            body.get("payload")
                .cloned()
                .ok_or("Missing session request data.")?,
        ));
    }
    let runner_suffix = match operation {
        Operation::Runnercomplete => Some("complete"),
        Operation::Runnerrenew => Some("renew"),
        Operation::Runnerprogress => Some("progress"),
        Operation::Runnerfail => Some("fail"),
        _ => None,
    };
    if let Some(suffix) = runner_suffix {
        let id = body.get("id").and_then(Value::as_str).unwrap_or_default();
        if id.is_empty()
            || id.len() > 128
            || !id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
        {
            return Err("Invalid runner job identifier.".into());
        }
        url.set_path(&format!("/v1/companion/runner/jobs/{id}/{suffix}"));
        return Ok((
            url,
            body.get("payload")
                .cloned()
                .ok_or("Missing runner job request data.")?,
        ));
    }
    Ok((url, body))
}

pub async fn request(request: CompanionRequest) -> Result<Value, String> {
    let started = Instant::now();
    let operation_phase = request.operation.diagnostic_phase();
    if let Err(error) = validate_token(&request.token) {
        crate::diagnostics::record(
            "backend_validation",
            "failed",
            Some("token"),
            None,
            Some(started.elapsed().as_millis() as u64),
        );
        return Err(error);
    }
    let has_body = request.body.is_some();
    let (url, body) = match request_target(
        &request.origin,
        request.operation,
        request.body.unwrap_or(Value::Null),
    ) {
        Ok(target) => target,
        Err(error) => {
            crate::diagnostics::record(
                "backend_validation",
                "failed",
                Some("target"),
                None,
                Some(started.elapsed().as_millis() as u64),
            );
            return Err(error);
        }
    };
    let body_bytes = match serde_json::to_vec(&body) {
        Ok(bytes) => bytes,
        Err(_) => {
            crate::diagnostics::record(
                "backend_validation",
                "failed",
                Some("serialization"),
                None,
                Some(started.elapsed().as_millis() as u64),
            );
            return Err("Request data must be JSON.".to_string());
        }
    };
    if request.operation.method() != Method::GET && body_bytes.len() > MAX_REQUEST_BYTES {
        crate::diagnostics::record(
            "backend_validation",
            "failed",
            Some("request_size"),
            None,
            Some(started.elapsed().as_millis() as u64),
        );
        return Err("Request data exceeds the 12 MiB limit.".into());
    }

    let client = Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(75))
        .build()
        .map_err(|_| {
            crate::diagnostics::record(
                "backend_validation",
                "failed",
                Some("client_init"),
                None,
                Some(started.elapsed().as_millis() as u64),
            );
            "Could not initialize the Savia connection.".to_string()
        })?;
    let mut builder = client
        .request(request.operation.method(), url)
        .header(AUTHORIZATION, format!("Bearer {}", request.token));
    if request.operation.method() == Method::POST && has_body {
        builder = builder
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body_bytes);
    }

    let mut response = match builder.send().await {
        Ok(response) => response,
        Err(error) => {
            let detail = if error.is_timeout() {
                "timeout"
            } else if error.is_connect() {
                "connect"
            } else if error.is_request() {
                "request"
            } else {
                "transport"
            };
            crate::diagnostics::record(
                operation_phase,
                "failed",
                Some(detail),
                None,
                Some(started.elapsed().as_millis() as u64),
            );
            if matches!(request.operation, Operation::Runnercomplete) {
                return Err("RUNNER_COMPLETION_TRANSIENT".into());
            }
            return Err(if error.is_timeout() {
                "The request timed out after submission. Its outcome may be billable; check Savia before retrying.".to_string()
            } else {
                "Could not reach the Savia server.".to_string()
            });
        }
    };
    let status = response.status().as_u16();
    crate::diagnostics::record(
        operation_phase,
        if response.status().is_success() {
            "response"
        } else {
            "http_error"
        },
        None,
        Some(i64::from(status)),
        Some(started.elapsed().as_millis() as u64),
    );
    if matches!(request.operation, Operation::Runnerjobs) && matches!(status, 401 | 403) {
        return Err("RUNNER_CREDENTIAL_REJECTED".into());
    }
    if matches!(request.operation, Operation::Runnercomplete) && matches!(status, 408 | 502..=504) {
        return Err("RUNNER_COMPLETION_TRANSIENT".into());
    }
    if matches!(
        request.operation,
        Operation::Runnercredentialrequest | Operation::Runnercredentialrenew
    ) && status != 200
    {
        // Do not relay server response text for credential mutations.
        return Err("Runner credential renewal failed.".into());
    }
    if !response.status().is_success() {
        let fallback = format!("Savia request failed (HTTP {status}).");
        let mut error_bytes = Vec::new();
        while error_bytes.len() < 16 * 1024 {
            match response.chunk().await {
                Ok(Some(chunk)) => {
                    let remaining = 16 * 1024 - error_bytes.len();
                    if chunk.len() > remaining {
                        break;
                    }
                    error_bytes.extend_from_slice(&chunk);
                }
                Ok(None) | Err(_) => break,
            }
        }
        let message = serde_json::from_slice::<Value>(&error_bytes)
            .ok()
            .and_then(|value| {
                value
                    .get("error")
                    .and_then(|error| error.get("message"))
                    .or_else(|| value.get("message"))
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .map(|candidate| safe_error_message(&candidate, &request.token, &fallback))
            .unwrap_or(fallback);
        return Err(message);
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
    {
        return Err("Savia response exceeds the 1 MiB limit.".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = match response.chunk().await {
        Ok(chunk) => chunk,
        Err(error) => {
            let detail = if error.is_timeout() {
                "response_timeout"
            } else if error.is_connect() {
                "response_connect"
            } else if error.is_request() {
                "response_request"
            } else {
                "response_read"
            };
            crate::diagnostics::record(
                operation_phase,
                "failed",
                Some(detail),
                Some(i64::from(status)),
                Some(started.elapsed().as_millis() as u64),
            );
            if matches!(request.operation, Operation::Runnercomplete) {
                return Err("RUNNER_COMPLETION_TRANSIENT".into());
            }
            return Err("Could not read the Savia response.".to_string());
        }
    } {
        if bytes.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
            return Err("Savia response exceeds the 1 MiB limit.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let result = serde_json::from_slice(&bytes).map_err(|_| {
        crate::diagnostics::record(
            operation_phase,
            "failed",
            Some("invalid_json"),
            Some(i64::from(status)),
            Some(started.elapsed().as_millis() as u64),
        );
        "Savia returned an invalid JSON response.".to_string()
    })?;
    Ok(result)
}

fn safe_error_message(candidate: &str, token: &str, fallback: &str) -> String {
    let safe: String = candidate
        .chars()
        .filter(|character| !character.is_control())
        .take(160)
        .collect();
    if safe.is_empty()
        || safe.contains(token)
        || safe.to_ascii_lowercase().contains("sk-or-")
        || safe.to_ascii_lowercase().contains("bearer ")
    {
        fallback.to_string()
    } else {
        safe
    }
}

fn savia_page_url(origin: &str, section: Option<&str>) -> Result<Url, String> {
    let mut url = validate_origin(origin)?;
    let route = match section {
        None | Some("companion-recordings") => "/companion-recordings?tab=sessions",
        Some("my-day") => "/my-day",
        Some("my-integrations") => "/my-integrations",
        Some("pages") => "/pages",
        Some("bookings") => "/bookings",
        _ => return Err("Unknown Savia section.".into()),
    };
    url.set_fragment(Some(route));
    Ok(url)
}

pub fn open_savia(origin: &str, section: Option<&str>) -> Result<(), String> {
    let url = savia_page_url(origin, section)?;
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("/usr/bin/open")
        .arg(url.as_str())
        .spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("rundll32.exe")
        .arg("url.dll,FileProtocolHandler")
        .arg(url.as_str())
        .spawn();
    result
        .map(|_| ())
        .map_err(|_| "Could not open Savia in your browser.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn review_links_only_open_known_savia_sections() {
        for section in ["my-day", "pages", "bookings", "my-integrations"] {
            assert_eq!(
                savia_page_url("https://savia.example", Some(section))
                    .unwrap()
                    .as_str(),
                format!("https://savia.example/#/{section}")
            );
        }
        assert!(savia_page_url("https://savia.example", Some("https://other.test")).is_err());
        assert_eq!(
            build_url("https://savia.example", Operation::Runnerjobs)
                .unwrap()
                .query(),
            Some("sections=1")
        );
        assert_eq!(
            savia_page_url("https://savia.example", None)
                .unwrap()
                .as_str(),
            "https://savia.example/#/companion-recordings?tab=sessions"
        );
        assert!(savia_page_url("https://savia.example/?token=secret", None).is_err());
        assert!(savia_page_url("file:///tmp/sample", None).is_err());
    }

    #[test]
    fn only_https_and_localhost_http_origins_are_accepted() {
        assert!(validate_origin("https://savia.example").is_ok());
        assert!(validate_origin("http://localhost:8787").is_ok());
        assert!(validate_origin("http://127.0.0.1:8787").is_ok());
        assert!(validate_origin("http://[::1]:8787").is_ok());
        assert!(validate_origin("http://savia.example").is_err());
        assert!(validate_origin("https://savia.example/path").is_err());
        assert!(validate_origin("https://user@savia.example").is_err());
        assert!(validate_origin("https://savia.example/?x=y").is_err());
    }

    #[test]
    fn bearer_token_rejects_provider_keys_and_control_characters() {
        assert!(validate_token("savia-session-token").is_ok());
        assert!(validate_token("sk-or-secret").is_err());
        assert!(validate_token("abc\nxyz").is_err());
        assert!(validate_token(&"x".repeat(MAX_TOKEN_BYTES + 1)).is_err());
    }

    #[test]
    fn operation_paths_and_methods_are_fixed() {
        assert_eq!(Operation::Capabilities.path(), "capabilities");
        assert_eq!(Operation::Transcribe.path(), "transcribe");
        assert_eq!(Operation::Summarize.path(), "summarize");
        assert_eq!(Operation::Save.path(), "recordings");
        assert_eq!(Operation::Recordings.path(), "recordings");
        assert_eq!(Operation::Capabilities.method(), Method::GET);
        assert_eq!(Operation::Transcribe.method(), Method::POST);
        assert_eq!(Operation::Summarize.method(), Method::POST);
        assert_eq!(Operation::Save.method(), Method::POST);
        assert_eq!(Operation::Recordings.method(), Method::GET);
        assert_eq!(Operation::Runnerjobs.path(), "runner/jobs");
        assert_eq!(Operation::Runnercreate.method(), Method::POST);
        assert_eq!(Operation::Runnerclaim.path(), "runner/claim");
        assert_eq!(Operation::Runnercomplete.method(), Method::POST);
        assert_eq!(
            build_url("https://savia.example", Operation::Save)
                .unwrap()
                .as_str(),
            "https://savia.example/v1/companion/recordings"
        );
        assert_eq!(
            build_url("https://savia.example", Operation::Transcribe)
                .unwrap()
                .as_str(),
            "https://savia.example/v1/companion/transcribe"
        );
    }

    #[test]
    fn credential_mutations_are_native_only_and_use_fixed_routes() {
        for (operation, path, name) in [
            (
                Operation::Runnercredentialrequest,
                "/v1/companion/runner/credential/renewal/request",
                "runnercredentialrequest",
            ),
            (
                Operation::Runnercredentialrenew,
                "/v1/companion/runner/credential/renew",
                "runnercredentialrenew",
            ),
        ] {
            assert_eq!(operation.method(), Method::POST);
            assert_eq!(
                build_url("https://savia.example", operation)
                    .unwrap()
                    .path(),
                path
            );
            assert!(serde_json::from_value::<Operation>(serde_json::json!(name)).is_err());
        }
    }

    #[test]
    fn session_routes_validate_identifiers_and_strip_the_native_envelope() {
        let id = "03ab1d80-c9ed-48bf-8cf6-3148372200f0";
        let (url, body) = request_target(
            "https://savia.example",
            Operation::Sessionchunk,
            serde_json::json!({"sessionId": id, "payload": {"sequence": 0}}),
        )
        .unwrap();
        assert_eq!(
            url.as_str(),
            format!("https://savia.example/v1/companion/sessions/{id}/chunks")
        );
        assert_eq!(body, serde_json::json!({"sequence": 0}));
        assert!(request_target(
            "https://savia.example",
            Operation::Sessionfinalize,
            serde_json::json!({"sessionId": "../other", "payload": {}})
        )
        .is_err());
        assert!(request_target(
            "https://savia.example",
            Operation::Sessionchunk,
            serde_json::json!({"sessionId": id})
        )
        .is_err());
    }

    #[test]
    fn runner_lease_operations_keep_paths_fixed() {
        for (operation, suffix) in [
            (Operation::Runnerrenew, "renew"),
            (Operation::Runnerprogress, "progress"),
            (Operation::Runnerfail, "fail"),
        ] {
            let payload = serde_json::json!({"lease": "opaque"});
            let (url, body) = request_target(
                "https://savia.example",
                operation,
                serde_json::json!({"id": "job-1", "payload": payload}),
            )
            .unwrap();
            assert_eq!(
                url.path(),
                format!("/v1/companion/runner/jobs/job-1/{suffix}")
            );
            assert_eq!(body, payload);
        }
    }

    #[test]
    fn runner_completion_uses_fixed_runner_route_and_strips_the_identifier() {
        let (url, body) = request_target(
            "https://savia.example",
            Operation::Runnercomplete,
            serde_json::json!({
                "id": "job_123-abc",
                "payload": {"lease": "lease-secret", "result": {"platform": "macos"}}
            }),
        )
        .unwrap();
        assert_eq!(
            url.as_str(),
            "https://savia.example/v1/companion/runner/jobs/job_123-abc/complete"
        );
        assert_eq!(body["lease"], "lease-secret");
        assert!(request_target(
            "https://savia.example",
            Operation::Runnercomplete,
            serde_json::json!({"id": "../other", "payload": {}})
        )
        .is_err());
    }

    #[test]
    fn sanitizes_nested_backend_error_messages_and_secret_echoes() {
        assert_eq!(
            safe_error_message(
                "Companion is disabled for this tenant.",
                "session",
                "HTTP failure"
            ),
            "Companion is disabled for this tenant."
        );
        assert_eq!(
            safe_error_message("Token was session-secret", "session-secret", "HTTP failure"),
            "HTTP failure"
        );
        assert_eq!(
            safe_error_message(
                "Invalid Authorization: Bearer abc",
                "session",
                "HTTP failure"
            ),
            "HTTP failure"
        );
    }
}
