use super::{normalize_request, valid_session_id, ChatCancellation, COMPLETIONS_URL};
use serde_json::{json, Value};
use std::net::SocketAddr;

use super::{isolated_provider_chat, WireAuth, WireProtocol};

/// Credentials are supplied by the native caller and never included in output.
pub enum ChatTarget {
    OpenCodeGo,
    OpenAi(String),
    ChatGptPlan(String),
    Anthropic(String),
    OpenRouter(String),
    Compatible {
        key: String,
        url: String,
        addresses: Vec<SocketAddr>,
    },
}

const CHATGPT_PLAN_URL: &str = "https://api.openai.com/v1/responses";
const OPENAI_URL: &str = "https://api.openai.com/v1/chat/completions";
const ANTHROPIC_URL: &str = "https://api.anthropic.com/v1/messages";
const OPENROUTER_URL: &str = "https://openrouter.ai/api/v1/chat/completions";

/// Model references are identifiers in JSON bodies, never URLs or paths.
/// OpenRouter's moving aliases use one leading tilde.
pub fn valid_chat_model_id(value: &str) -> bool {
    let model = value.strip_prefix('~').unwrap_or(value);
    !model.is_empty()
        && value.len() <= 200
        && model.as_bytes()[0].is_ascii_alphanumeric()
        && model
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._/:+@".contains(&c))
        && !model.contains("..")
        && !model.contains("//")
        && !model.ends_with('/')
}

pub(super) fn normalize_provider_request(
    request: Value,
    model: &str,
) -> Result<Value, &'static str> {
    if !valid_chat_model_id(model) {
        return Err("RUNNER_AI_INVALID_REQUEST");
    }
    let object = request.as_object().ok_or("RUNNER_AI_INVALID_REQUEST")?;
    if !super::allowed_keys(
        object,
        &[
            "messages",
            "max_tokens",
            "temperature",
            "top_p",
            "stop",
            "reasoning_effort",
            "stream",
        ],
    ) {
        return Err("RUNNER_AI_UNSUPPORTED_REQUEST_FIELD");
    }
    if object
        .get("stream")
        .is_some_and(|v| v.as_bool() != Some(true))
    {
        return Err("RUNNER_AI_INVALID_REQUEST");
    }
    let mut request = request;
    let object = request.as_object_mut().ok_or("RUNNER_AI_INVALID_REQUEST")?;
    object.remove("stream");
    let effort = object.remove("reasoning_effort");
    if effort.as_ref().is_some_and(|v| {
        !matches!(
            v.as_str(),
            Some("none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max")
        )
    }) {
        return Err("RUNNER_AI_INVALID_REQUEST");
    }
    if let Some(messages) = object.get("messages").and_then(Value::as_array) {
        for message in messages {
            if !message
                .as_object()
                .is_some_and(|m| super::allowed_keys(m, &["role", "content"]))
                || !matches!(
                    message.get("role").and_then(Value::as_str),
                    Some("system" | "user" | "assistant")
                )
                || !message
                    .get("content")
                    .is_some_and(|v| v.is_string() || v.is_array())
            {
                return Err("RUNNER_AI_INVALID_REQUEST");
            }
        }
    }
    let mut normalized = normalize_request(request, model)?;
    normalized["stream"] = json!(true);
    if let Some(effort) = effort {
        normalized["reasoning_effort"] = effort;
    }
    Ok(normalized)
}

fn anthropic_message(request: &mut Value) -> Result<(), &'static str> {
    if let Some(effort) = request.as_object_mut().unwrap().remove("reasoning_effort") {
        if !matches!(
            effort.as_str(),
            Some("low" | "medium" | "high" | "xhigh" | "max")
        ) {
            return Err("CHAT_OPTIONS_REJECTED");
        }
        request["output_config"] = json!({"effort":effort});
    }
    if request
        .get("temperature")
        .and_then(Value::as_f64)
        .is_some_and(|v| v > 1.0)
    {
        return Err("CHAT_OPTIONS_REJECTED");
    }
    let mut system = Vec::new();
    let mut messages = Vec::new();
    for message in request["messages"]
        .as_array()
        .ok_or("RUNNER_AI_INVALID_REQUEST")?
    {
        let role = message["role"]
            .as_str()
            .ok_or("RUNNER_AI_INVALID_REQUEST")?;
        let content = &message["content"];
        if role == "system" {
            if !messages.is_empty() {
                return Err("CHAT_OPTIONS_REJECTED");
            }
            if let Some(text) = content.as_str() {
                system.push(json!({"type":"text","text":text}));
            } else {
                for part in content.as_array().ok_or("RUNNER_AI_INVALID_REQUEST")? {
                    if part["type"] != "text" {
                        return Err("RUNNER_AI_UNSUPPORTED_MODALITY");
                    }
                    system.push(part.clone());
                }
            }
            continue;
        }
        let content = if content.is_string() {
            content.clone()
        } else {
            let mut parts = Vec::new();
            for part in content.as_array().ok_or("RUNNER_AI_INVALID_REQUEST")? {
                match part["type"].as_str() {
                    Some("text") => parts.push(part.clone()),
                    Some("image_url") if role == "user" => {
                        let image = &part["image_url"];
                        if image
                            .get("detail")
                            .and_then(Value::as_str)
                            .is_some_and(|v| v != "auto")
                        {
                            return Err("CHAT_OPTIONS_REJECTED");
                        }
                        let url = image["url"].as_str().ok_or("RUNNER_AI_INVALID_REQUEST")?;
                        let (mime, data) = url
                            .strip_prefix("data:")
                            .and_then(|v| v.split_once(";base64,"))
                            .ok_or("RUNNER_AI_UNSUPPORTED_MODALITY")?;
                        parts.push(json!({"type":"image","source":{"type":"base64","media_type":mime,"data":data}}));
                    }
                    _ => return Err("RUNNER_AI_UNSUPPORTED_MODALITY"),
                }
            }
            Value::Array(parts)
        };
        messages.push(json!({"role":role,"content":content}));
    }
    if messages.is_empty() {
        return Err("RUNNER_AI_INVALID_REQUEST");
    }
    request["messages"] = Value::Array(messages);
    if !system.is_empty() {
        request["system"] = Value::Array(system);
    }
    if request.get("max_tokens").is_none() {
        request["max_tokens"] = json!(4096);
    }
    if let Some(stop) = request.as_object_mut().unwrap().remove("stop") {
        request["stop_sequences"] = if stop.is_string() {
            json!([stop])
        } else {
            stop
        };
    }
    Ok(())
}

fn public_v4(ip: std::net::Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(a == 0
        || a == 10
        || a == 127
        || a >= 224
        || (a == 100 && (64..=127).contains(&b))
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && (b == 168 || (b == 0 && (c == 0 || c == 2)) || (b == 88 && c == 99)))
        || (a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100)))
        || (a == 203 && b == 0 && c == 113))
}

fn public_address(address: SocketAddr) -> bool {
    match address.ip() {
        std::net::IpAddr::V4(ip) => public_v4(ip),
        std::net::IpAddr::V6(ip) => {
            // Accept global unicast only, excluding documentation and transition ranges.
            let segments = ip.segments();
            (segments[0] & 0xe000) == 0x2000
                && !(segments[0] == 0x2001 && (segments[1] == 0x0db8 || segments[1] < 0x0200))
                && segments[0] != 0x2002
                && segments[0] < 0x3ff0
        }
    }
}

pub fn compatible_host(url: &str, addresses: &[SocketAddr]) -> Result<String, &'static str> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "RUNNER_AI_INVALID_REQUEST")?;
    let host = parsed.host_str().ok_or("RUNNER_AI_INVALID_REQUEST")?;
    if parsed.scheme() != "https"
        || parsed.port_or_known_default() != Some(443)
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || host.starts_with('[')
        || host.parse::<std::net::IpAddr>().is_ok()
        || addresses.is_empty()
        || addresses.len() > 64
        || addresses
            .iter()
            .any(|a| !public_address(*a) || a.port() != 443)
    {
        return Err("RUNNER_AI_INVALID_REQUEST");
    }
    Ok(host.to_owned())
}

fn key_valid(key: &str) -> bool {
    !key.is_empty() && key.len() <= 8192 && key.bytes().all(|b| b.is_ascii_graphic())
}

fn plan_token_valid(token: &str) -> bool {
    !token.is_empty() && token.len() <= 32_768 && token.bytes().all(|b| b.is_ascii_graphic())
}

/// Generate a direct chat using an explicitly selected, native-bound provider.
pub async fn provider_chat_generate(
    request: Value,
    session_id: &str,
    model: &str,
    target: ChatTarget,
    cancellation: ChatCancellation,
    on_delta: impl FnMut(&str) + Send + 'static,
) -> Result<Value, &'static str> {
    provider_chat_step(
        request,
        session_id,
        model,
        target,
        None,
        cancellation,
        on_delta,
    )
    .await
}

/// Optionally add validated, device-local function tools to one provider request.
pub async fn provider_chat_step(
    request: Value,
    session_id: &str,
    model: &str,
    target: ChatTarget,
    agent: Option<super::AgentRound>,
    cancellation: ChatCancellation,
    on_delta: impl FnMut(&str) + Send + 'static,
) -> Result<Value, &'static str> {
    if !valid_session_id(session_id) {
        return Err("RUNNER_AI_INVALID_REQUEST");
    }
    if matches!(&target, ChatTarget::ChatGptPlan(_))
        && [
            "max_tokens",
            "temperature",
            "top_p",
            "stop",
            "tools",
            "tool_choice",
            "response_format",
        ]
        .iter()
        .any(|key| request.get(*key).is_some())
    {
        return Err("CHAT_OPTIONS_REJECTED");
    }
    let mut request = normalize_provider_request(request, model)?;
    let (url, auth, protocol, pinned) = prepare_target(&mut request, session_id, target)?;
    isolated_provider_chat(
        url,
        request,
        auth,
        protocol,
        pinned,
        agent,
        cancellation,
        on_delta,
    )
    .await
}

type PreparedTarget = (
    String,
    WireAuth,
    WireProtocol,
    Option<(String, Vec<SocketAddr>)>,
);

fn prepare_target(
    request: &mut Value,
    session_id: &str,
    target: ChatTarget,
) -> Result<PreparedTarget, &'static str> {
    let target = match target {
        ChatTarget::OpenCodeGo => {
            let key = super::load_api_key().ok_or("RUNNER_AI_NOT_CONFIGURED")?;
            (
                COMPLETIONS_URL.to_owned(),
                WireAuth::Go {
                    key,
                    session: session_id.to_owned(),
                },
                WireProtocol::Chat,
                None,
            )
        }
        ChatTarget::ChatGptPlan(token) => {
            if !plan_token_valid(&token) {
                return Err("CHAT_PLAN_REAUTH");
            }
            super::responses::prepare(request)?;
            (
                CHATGPT_PLAN_URL.to_owned(),
                WireAuth::ChatGptPlan(token),
                WireProtocol::Responses,
                None,
            )
        }
        ChatTarget::OpenAi(key) => {
            if !key_valid(&key) {
                return Err("RUNNER_AI_NOT_CONFIGURED");
            }
            if let Some(max) = request.as_object_mut().unwrap().remove("max_tokens") {
                request["max_completion_tokens"] = max;
            }
            request["stream_options"] = json!({"include_usage":true});
            (
                OPENAI_URL.to_owned(),
                WireAuth::Bearer(key),
                WireProtocol::Chat,
                None,
            )
        }
        ChatTarget::Anthropic(key) => {
            if !key_valid(&key) {
                return Err("RUNNER_AI_NOT_CONFIGURED");
            }
            anthropic_message(request)?;
            (
                ANTHROPIC_URL.to_owned(),
                WireAuth::Anthropic(key),
                WireProtocol::Anthropic,
                None,
            )
        }
        ChatTarget::OpenRouter(key) => {
            if !key_valid(&key) {
                return Err("RUNNER_AI_NOT_CONFIGURED");
            }
            if let Some(effort) = request.as_object_mut().unwrap().remove("reasoning_effort") {
                request["reasoning"] = json!({"effort":effort,"exclude":true});
            }
            request["provider"] = json!({"allow_fallbacks":false,"require_parameters":true});
            (
                OPENROUTER_URL.to_owned(),
                WireAuth::Bearer(key),
                WireProtocol::Chat,
                None,
            )
        }
        ChatTarget::Compatible {
            key,
            url,
            addresses,
        } => {
            if !key_valid(&key) {
                return Err("RUNNER_AI_NOT_CONFIGURED");
            }
            let host = compatible_host(&url, &addresses)?;
            (
                url,
                WireAuth::Bearer(key),
                WireProtocol::Chat,
                Some((host, addresses)),
            )
        }
    };
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> Value {
        json!({"messages":[{"role":"system","content":"Be concise"},{"role":"user","content":"Hello"}],
            "max_tokens":123,"temperature":0.7,"top_p":0.9,"stop":["end"],"reasoning_effort":"high"})
    }

    #[test]
    fn provider_models_are_syntactically_bounded_without_a_fixed_list() {
        for model in [
            "~vendor/model-latest",
            "vendor/model+variant@version",
            "claude-sonnet-4.6",
            "anthropic/claude-sonnet-4.6",
            "gpt-6-luna",
            "vendor/model:variant",
        ] {
            assert!(normalize_provider_request(request(), model).is_ok());
        }
        for model in [
            "vendor/model/",
            "~",
            "~~vendor",
            "",
            "../model",
            "a//b",
            "https://evil.invalid",
            "a?b",
            "a\nb",
            &"x".repeat(201),
        ] {
            assert!(normalize_provider_request(request(), model).is_err());
        }
        for (field, value) in [
            ("model", json!("other")),
            ("tools", json!([])),
            ("stream", json!(false)),
            ("reasoning_effort", json!("unbounded")),
            ("max_tokens", json!(32769)),
            ("temperature", json!(2.1)),
        ] {
            let mut input = request();
            input[field] = value;
            assert!(
                normalize_provider_request(input, "model").is_err(),
                "{field}"
            );
        }
        assert!(normalize_provider_request(
            json!({"messages":[{"role":"tool","content":"x"}]}),
            "model"
        )
        .is_err());
        assert!(normalize_provider_request(json!({"messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"https://example.com/image"}}]}]}), "model").is_err());
    }

    #[test]
    fn targets_preserve_or_explicitly_translate_options() {
        let base = normalize_provider_request(request(), "model").unwrap();
        let mut openai = base.clone();
        let (url, auth, protocol, pinned) =
            prepare_target(&mut openai, "session", ChatTarget::OpenAi("key".into())).unwrap();
        assert_eq!(url, OPENAI_URL);
        assert!(matches!(auth, WireAuth::Bearer(_)));
        assert!(protocol == WireProtocol::Chat && pinned.is_none());
        assert_eq!(openai["max_completion_tokens"], 123);
        assert!(openai.get("max_tokens").is_none());
        assert_eq!(openai["reasoning_effort"], "high");
        assert_eq!(openai["stream_options"]["include_usage"], true);

        let mut router = base.clone();
        let (url, _, _, _) =
            prepare_target(&mut router, "session", ChatTarget::OpenRouter("key".into())).unwrap();
        assert_eq!(url, OPENROUTER_URL);
        assert_eq!(router["reasoning"], json!({"effort":"high","exclude":true}));
        assert_eq!(
            router["provider"],
            json!({"allow_fallbacks":false,"require_parameters":true})
        );
        assert!(router.get("reasoning_effort").is_none());

        let mut claude = base;
        let (url, auth, protocol, _) =
            prepare_target(&mut claude, "session", ChatTarget::Anthropic("key".into())).unwrap();
        assert_eq!(url, ANTHROPIC_URL);
        assert!(matches!(auth, WireAuth::Anthropic(_)));
        assert!(protocol == WireProtocol::Anthropic);
        assert_eq!(
            claude["system"],
            json!([{"type":"text","text":"Be concise"}])
        );
        assert_eq!(
            claude["messages"],
            json!([{"role":"user","content":"Hello"}])
        );
        assert_eq!(claude["stop_sequences"], json!(["end"]));
        assert_eq!(claude["output_config"], json!({"effort":"high"}));
        assert!(claude.get("reasoning_effort").is_none());
    }

    #[test]
    fn plan_tokens_have_a_separate_visible_ascii_bound() {
        let token = "x".repeat(32_768);
        assert!(plan_token_valid(&token));
        assert!(!key_valid(&token));
        assert!(key_valid(&"x".repeat(8192)));
        assert!(!key_valid(&"x".repeat(8193)));
        for invalid in [
            "".to_owned(),
            "x".repeat(32_769),
            "bad token".to_owned(),
            "bad\nheader".to_owned(),
            "é".to_owned(),
        ] {
            assert!(!plan_token_valid(&invalid));
        }
        let mut request = normalize_provider_request(
            json!({"messages":[{"role":"user","content":"Hello"}]}),
            "test-model",
        )
        .unwrap();
        assert!(prepare_target(&mut request, "session", ChatTarget::ChatGptPlan(token)).is_ok());
    }

    #[test]
    fn plan_target_uses_only_the_public_responses_endpoint() {
        let mut request = normalize_provider_request(
            json!({"messages":[{"role":"user","content":"Hello"}],"reasoning_effort":"low"}),
            "test-model",
        )
        .unwrap();
        let (url, auth, protocol, pinned) = prepare_target(
            &mut request,
            "session",
            ChatTarget::ChatGptPlan("test-token".into()),
        )
        .unwrap();
        assert_eq!(url, "https://api.openai.com/v1/responses");
        assert!(matches!(auth, WireAuth::ChatGptPlan(_)));
        assert!(protocol == WireProtocol::Responses && pinned.is_none());
        assert_eq!(request["store"], false);
        assert_eq!(request["stream"], true);
        assert_eq!(request["reasoning"], json!({"effort":"low"}));
        assert!(request.get("messages").is_none());
    }

    #[test]
    fn anthropic_converts_inline_images_and_rejects_unsupported_options() {
        let input = json!({"messages":[{"role":"user","content":[
            {"type":"text","text":"Describe"},
            {"type":"image_url","image_url":{"url":"data:image/png;base64,iVBORw0KGgo="}}
        ]}]});
        let mut normalized = normalize_provider_request(input.clone(), "claude").unwrap();
        anthropic_message(&mut normalized).unwrap();
        assert_eq!(normalized["max_tokens"], 4096);
        assert_eq!(
            normalized["messages"][0]["content"][1],
            json!({"type":"image","source":{"type":"base64","media_type":"image/png","data":"iVBORw0KGgo="}})
        );
        for (field, value) in [
            ("reasoning_effort", json!("none")),
            ("reasoning_effort", json!("minimal")),
            ("temperature", json!(1.5)),
        ] {
            let mut request = input.clone();
            request[field] = value;
            let mut normalized = normalize_provider_request(request, "claude").unwrap();
            assert_eq!(
                anthropic_message(&mut normalized),
                Err("CHAT_OPTIONS_REJECTED")
            );
        }
        let mut input = input;
        input["messages"][0]["content"][1]["image_url"]["detail"] = json!("high");
        let mut normalized = normalize_provider_request(input, "claude").unwrap();
        assert_eq!(
            anthropic_message(&mut normalized),
            Err("CHAT_OPTIONS_REJECTED")
        );
        let mut late_system = normalize_provider_request(
            json!({"messages":[{"role":"user","content":"x"},{"role":"system","content":"y"}]}),
            "claude",
        )
        .unwrap();
        assert_eq!(
            anthropic_message(&mut late_system),
            Err("CHAT_OPTIONS_REJECTED")
        );
    }

    #[test]
    fn custom_endpoints_require_public_pinned_https_on_standard_port() {
        let public: SocketAddr = "8.8.8.8:443".parse().unwrap();
        let private: SocketAddr = "127.0.0.1:443".parse().unwrap();
        assert_eq!(
            compatible_host("https://example.com/v1/chat/completions", &[public]),
            Ok("example.com".into())
        );
        for url in [
            "http://example.com/v1",
            "https://example.com:8443/v1",
            "https://user@example.com/v1",
            "https://example.com/v1?key=x",
            "https://example.com/v1#x",
            "https://127.0.0.1/v1",
            "https://[::1]/v1",
        ] {
            assert!(compatible_host(url, &[public]).is_err(), "{url}");
        }
        assert!(compatible_host("https://example.com/v1", &[]).is_err());
        assert!(compatible_host("https://example.com/v1", &[public, private]).is_err());
        assert!(
            compatible_host("https://example.com/v1", &["8.8.8.8:80".parse().unwrap()]).is_err()
        );
        for ip in [
            "10.0.0.1:443",
            "169.254.169.254:443",
            "192.168.0.1:443",
            "100.64.0.1:443",
            "[::1]:443",
            "[::ffff:127.0.0.1]:443",
            "[2001:db8::1]:443",
        ] {
            assert!(!public_address(ip.parse().unwrap()), "{ip}");
        }
        assert!(!key_valid("secret\nheader"));
        assert!(!key_valid(""));
    }
}
