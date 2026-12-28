use super::{
    allowed_keys, load_api_key, normalize_request, select_model, valid_session_id, AGENT_MODELS,
    COMPLETIONS_URL, MAX_RESPONSE_BYTES, REQUEST_TIMEOUT,
};
use reqwest::{header, redirect, Client};
use serde_json::{json, Value};
use std::{
    future::poll_fn,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    task::{Poll, Waker},
};

const INVALID_RESPONSE: &str = "RUNNER_AI_INVALID_RESPONSE";
const CANCELLED: &str = "CHAT_CANCELLED";

mod agent;
mod anthropic;
mod provider;
mod responses;
mod round;
pub use provider::{
    compatible_host, provider_chat_generate, provider_chat_step, valid_chat_model_id, ChatTarget,
};
pub use round::{AgentMemory, AgentRound};
#[cfg(test)]
mod tests_provider;

enum WireAuth {
    Go { key: String, session: String },
    Bearer(String),
    Anthropic(String),
    ChatGptPlan(String),
}

#[derive(Clone, Copy, PartialEq)]
enum WireProtocol {
    Chat,
    Anthropic,
    Responses,
}

/// A cancellation handle for one Companion chat request.
#[derive(Clone, Default)]
pub struct ChatCancellation(Arc<CancellationState>);

#[derive(Default)]
struct CancellationState {
    cancelled: AtomicBool,
    waker: Mutex<Option<Waker>>,
}

impl ChatCancellation {
    pub fn is_cancelled(&self) -> bool {
        self.0.cancelled.load(Ordering::SeqCst)
    }

    pub fn cancel(&self) -> bool {
        let was_cancelled = self.0.cancelled.swap(true, Ordering::SeqCst);
        if let Some(waker) = self
            .0
            .waker
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
        {
            waker.wake();
        }
        !was_cancelled
    }

    async fn cancelled(&self) {
        poll_fn(|cx| {
            let mut waker = self.0.waker.lock().unwrap_or_else(|e| e.into_inner());
            if self.0.cancelled.load(Ordering::SeqCst) {
                Poll::Ready(())
            } else {
                *waker = Some(cx.waker().clone());
                Poll::Pending
            }
        })
        .await
    }
}

fn normalize_chat_request(request: Value, model: &str) -> Result<Value, &'static str> {
    // The original Runner-profile entry point accepts only its three known
    // models. The desktop catalog checks capabilities for dynamic selections.
    if let Some(effort) = request.get("reasoning_effort").and_then(Value::as_str) {
        if (effort == "minimal" && model != "muse-ember-1.1")
            || (effort == "none" && model == "muse-ember-1.1")
        {
            return Err("RUNNER_AI_INVALID_REQUEST");
        }
    }
    provider::normalize_provider_request(request, model)
}

fn usage(value: &Value) -> Result<Option<Value>, &'static str> {
    if value.is_null() {
        return Ok(None);
    }
    let prompt = value
        .get("prompt_tokens")
        .and_then(Value::as_u64)
        .filter(|value| *value <= 9_007_199_254_740_991)
        .ok_or(INVALID_RESPONSE)?;
    let completion = value
        .get("completion_tokens")
        .and_then(Value::as_u64)
        .filter(|value| *value <= 9_007_199_254_740_991)
        .ok_or(INVALID_RESPONSE)?;
    Ok(Some(
        json!({"promptTokens": prompt, "completionTokens": completion}),
    ))
}

fn finish_reason(value: &Value) -> Result<Option<&str>, &'static str> {
    match value.as_str() {
        Some(reason @ ("stop" | "length")) => Ok(Some(reason)),
        None if value.is_null() => Ok(None),
        _ => Err(INVALID_RESPONSE),
    }
}

fn reject_tools(message: &Value) -> Result<(), &'static str> {
    if ["tool_calls", "function_call"].iter().any(|key| {
        message.get(*key).is_some_and(|value| {
            !value.is_null() && value.as_array().is_none_or(|array| !array.is_empty())
        })
    }) {
        return Err("RUNNER_AI_UNSUPPORTED_TOOL");
    }
    Ok(())
}

#[derive(Default)]
struct StreamResult {
    text: String,
    finish: Option<String>,
    usage: Option<Value>,
    done: bool,
}

impl StreamResult {
    fn event(&mut self, data: &[u8], emit: &mut impl FnMut(&str)) -> Result<(), &'static str> {
        if self.done {
            return Err(INVALID_RESPONSE);
        }
        if data == b"[DONE]" {
            if self.finish.is_none() {
                return Err(INVALID_RESPONSE);
            }
            self.done = true;
            return Ok(());
        }
        let value: Value = serde_json::from_slice(data).map_err(|_| INVALID_RESPONSE)?;
        let choices = value
            .get("choices")
            .and_then(Value::as_array)
            .ok_or(INVALID_RESPONSE)?;
        let event_usage = value.get("usage").filter(|value| !value.is_null());
        if let Some(value) = event_usage {
            self.usage = usage(value)?;
        }
        if choices.is_empty() {
            if event_usage.is_none() {
                return Err(INVALID_RESPONSE);
            }
            return Ok(());
        }
        if choices.len() != 1 {
            return Err(INVALID_RESPONSE);
        }
        let choice = &choices[0];
        if choice.get("index").and_then(Value::as_u64) != Some(0) {
            return Err(INVALID_RESPONSE);
        }
        let delta = choice
            .get("delta")
            .and_then(Value::as_object)
            .ok_or(INVALID_RESPONSE)?;
        let delta = Value::Object(delta.clone());
        if delta
            .get("role")
            .is_some_and(|role| !role.is_null() && role.as_str() != Some("assistant"))
        {
            return Err(INVALID_RESPONSE);
        }
        reject_tools(&delta)?;
        let content = match delta.get("content") {
            None | Some(Value::Null) => "",
            Some(content) => content.as_str().ok_or(INVALID_RESPONSE)?,
        };
        if self.finish.is_some() {
            return Err(INVALID_RESPONSE);
        }
        let reason = finish_reason(choice.get("finish_reason").unwrap_or(&Value::Null))?;
        if self.text.len().saturating_add(content.len()) > MAX_RESPONSE_BYTES {
            return Err("RUNNER_AI_RESPONSE_TOO_LARGE");
        }
        self.text.push_str(content);
        if !content.is_empty() {
            emit(content);
        }
        self.finish = reason.map(str::to_owned);
        Ok(())
    }

    fn output(self) -> Result<Value, &'static str> {
        let finish = self.finish.ok_or(INVALID_RESPONSE)?;
        if !self.done {
            return Err(INVALID_RESPONSE);
        }
        let mut result = json!({"text": self.text, "finishReason": finish});
        if let Some(usage) = self.usage {
            result["usage"] = usage;
        }
        Ok(result)
    }
}

// Parse complete lines only, so a UTF-8 code point may span any number of network chunks.
#[derive(Default)]
struct SseParser {
    pending: Vec<u8>,
    scanned: usize,
    started: bool,
    data: Vec<u8>,
    result: StreamResult,
    anthropic: Option<anthropic::AnthropicStream>,
    responses: Option<responses::ResponsesStream>,
    tools: Option<round::ToolResponse>,
    calls: Option<Value>,
}

impl SseParser {
    fn feed(&mut self, chunk: &[u8], emit: &mut impl FnMut(&str)) -> Result<(), &'static str> {
        self.pending.extend_from_slice(chunk);
        let mut consumed = 0;
        let mut search = self.scanned;
        while let Some(offset) = self.pending[search..]
            .iter()
            .position(|byte| *byte == b'\n')
        {
            let end = search + offset;
            let line = self.pending[consumed..end]
                .strip_suffix(b"\r")
                .unwrap_or(&self.pending[consumed..end]);
            let line = if self.started {
                line
            } else {
                self.started = true;
                line.strip_prefix(b"\xef\xbb\xbf").unwrap_or(line)
            };
            if std::str::from_utf8(line).is_err() {
                return Err(INVALID_RESPONSE);
            }
            if line.is_empty() {
                if !self.data.is_empty() {
                    let data = self.data.strip_suffix(b"\n").unwrap_or(&self.data);
                    let handled = if let Some(tools) = self.tools.as_mut() {
                        let (handled, output) = tools.feed(data)?;
                        self.result.done = output.is_some();
                        self.calls = output;
                        handled
                    } else {
                        false
                    };
                    if handled {
                        // A tool turn terminates through its own validated event.
                    } else if let Some(responses) = self.responses.as_mut() {
                        responses.event(data, emit)?;
                        self.result.done = responses.done();
                    } else if let Some(anthropic) = self.anthropic.as_mut() {
                        anthropic.event(data, emit)?;
                        self.result.done = anthropic.done();
                    } else {
                        self.result.event(data, emit)?;
                    }
                    self.data.clear();
                }
            } else if let Some(data) = line.strip_prefix(b"data:") {
                self.data
                    .extend_from_slice(data.strip_prefix(b" ").unwrap_or(data));
                self.data.push(b'\n');
            } else if line == b"data" {
                self.data.push(b'\n');
            } else if self.responses.is_some()
                && !line.starts_with(b":")
                && !matches!(
                    line.split(|byte| *byte == b':').next(),
                    Some(b"event" | b"id" | b"retry")
                )
            {
                // A plan stream can lack a useful Content-Type. In particular,
                // never scan through HTML or a JSON document looking for data.
                return Err(responses::FORMAT);
            }
            consumed = end + 1;
            search = consumed;
            if self.result.done {
                break;
            }
        }
        self.pending.drain(..consumed);
        self.scanned = self.pending.len();
        Ok(())
    }

    fn output(self) -> Result<Value, &'static str> {
        if let Some(calls) = self.calls {
            return Ok(calls);
        }
        if let Some(responses) = self.responses {
            return responses.output();
        }
        match self.anthropic {
            Some(anthropic) => anthropic.output(),
            None => self.result.output(),
        }
    }
}

fn json_completion(bytes: &[u8], emit: &mut impl FnMut(&str)) -> Result<Value, &'static str> {
    let value: Value = serde_json::from_slice(bytes).map_err(|_| INVALID_RESPONSE)?;
    let choices = value
        .get("choices")
        .and_then(Value::as_array)
        .ok_or(INVALID_RESPONSE)?;
    if choices.len() != 1 || choices[0].get("index").and_then(Value::as_u64) != Some(0) {
        return Err(INVALID_RESPONSE);
    }
    let choice = &choices[0];
    let message = choice.get("message").ok_or(INVALID_RESPONSE)?;
    if message.get("role").and_then(Value::as_str) != Some("assistant") {
        return Err(INVALID_RESPONSE);
    }
    reject_tools(message)?;
    let content = message
        .get("content")
        .and_then(Value::as_str)
        .ok_or(INVALID_RESPONSE)?;
    let reason = finish_reason(choice.get("finish_reason").unwrap_or(&Value::Null))?
        .ok_or(INVALID_RESPONSE)?;
    let mut result = json!({"text": content, "finishReason": reason});
    if let Some(value) = value.get("usage").filter(|value| !value.is_null()) {
        result["usage"] = usage(value)?.ok_or(INVALID_RESPONSE)?;
    }
    if !content.is_empty() {
        emit(content);
    }
    Ok(result)
}

#[cfg(test)]
async fn send_chat(
    client: Client,
    url: &str,
    request: Value,
    session_id: &str,
    api_key: &str,
    emit: impl FnMut(&str),
) -> Result<Value, &'static str> {
    send_provider_chat(
        client,
        url,
        request,
        WireAuth::Go {
            key: api_key.to_owned(),
            session: session_id.to_owned(),
        },
        WireProtocol::Chat,
        emit,
    )
    .await
}

#[cfg(test)]
async fn send_provider_chat(
    client: Client,
    url: &str,
    request: Value,
    auth: WireAuth,
    protocol: WireProtocol,
    emit: impl FnMut(&str),
) -> Result<Value, &'static str> {
    send_provider_step(client, url, request, auth, protocol, None, emit).await
}

async fn send_provider_step(
    client: Client,
    url: &str,
    mut request: Value,
    auth: WireAuth,
    protocol: WireProtocol,
    agent: Option<AgentRound>,
    mut emit: impl FnMut(&str),
) -> Result<Value, &'static str> {
    let tools = agent
        .map(|step| step.prepare(&mut request, protocol))
        .transpose()?;
    let builder = client
        .post(url)
        .header(header::CONTENT_TYPE, "application/json");
    let builder = match auth {
        WireAuth::Go { key, session } => builder
            .header("x-opencode-session", session)
            .bearer_auth(key),
        WireAuth::Bearer(key) => builder.bearer_auth(key),
        WireAuth::ChatGptPlan(key) => builder
            .header(header::ACCEPT, "text/event-stream")
            .header(header::ACCEPT_ENCODING, "identity")
            .bearer_auth(key),
        WireAuth::Anthropic(key) => {
            let mut value =
                header::HeaderValue::from_str(&key).map_err(|_| "RUNNER_AI_NOT_CONFIGURED")?;
            value.set_sensitive(true);
            builder
                .header("x-api-key", value)
                .header("anthropic-version", "2023-06-01")
        }
    };
    let mut response = builder.json(&request).send().await.map_err(|_| {
        if protocol == WireProtocol::Responses {
            "CHAT_PLAN_UNAVAILABLE"
        } else {
            "RUNNER_AI_UNAVAILABLE"
        }
    })?;
    if !response.status().is_success() {
        if protocol == WireProtocol::Responses {
            let status = response.status().as_u16();
            let mut body = Vec::new();
            while let Ok(Some(chunk)) = response.chunk().await {
                if body.len().saturating_add(chunk.len()) > 16_384 {
                    break;
                }
                body.extend_from_slice(&chunk);
            }
            return Err(responses::http_error(status, &body));
        }
        return Err(match response.status().as_u16() {
            401 | 403 => "CHAT_ACCESS_DENIED",
            429 => "CHAT_RATE_LIMITED",
            400 | 422 => "CHAT_OPTIONS_REJECTED",
            _ => "RUNNER_AI_UPSTREAM_FAILED",
        });
    }
    if response
        .content_length()
        .is_some_and(|len| len > MAX_RESPONSE_BYTES as u64)
    {
        return Err("RUNNER_AI_RESPONSE_TOO_LARGE");
    }
    let media_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .unwrap_or("")
        .trim();
    let is_json = media_type.eq_ignore_ascii_case("application/json");
    // Some successful Responses requests arrive with a generic or absent
    // media type. Keep the streaming protocol and require valid SSE frames,
    // validated output items and a terminal response.completed event.
    if protocol == WireProtocol::Responses
        && (is_json || media_type.eq_ignore_ascii_case("text/html"))
    {
        return Err(responses::FORMAT);
    }
    let mut total = 0usize;
    let mut parser = SseParser {
        tools,
        anthropic: (protocol == WireProtocol::Anthropic).then(anthropic::AnthropicStream::default),
        responses: (protocol == WireProtocol::Responses).then(responses::ResponsesStream::default),
        ..SseParser::default()
    };
    let mut json_bytes = Vec::new();
    let mut mode = if protocol == WireProtocol::Responses {
        Some(false)
    } else if is_json {
        Some(true)
    } else {
        None
    };
    let mut initial = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| {
        if protocol == WireProtocol::Responses {
            "CHAT_PLAN_INCOMPLETE"
        } else {
            INVALID_RESPONSE
        }
    })? {
        total = total.saturating_add(chunk.len());
        if total > MAX_RESPONSE_BYTES {
            return Err("RUNNER_AI_RESPONSE_TOO_LARGE");
        }
        if mode.is_none() {
            initial.extend_from_slice(&chunk);
            if let Some(first) = initial.iter().find(|byte| !byte.is_ascii_whitespace()) {
                mode = Some(*first == b'{');
            } else {
                continue;
            }
            if mode == Some(true) {
                json_bytes.extend_from_slice(&initial);
            } else {
                parser.feed(&initial, &mut emit)?;
            }
            initial.clear();
        } else if mode == Some(true) {
            json_bytes.extend_from_slice(&chunk);
        } else {
            parser.feed(&chunk, &mut emit).map_err(|e| {
                if protocol == WireProtocol::Responses {
                    responses::sanitize(e)
                } else {
                    e
                }
            })?;
        }
        if parser.result.done {
            return parser.output();
        }
    }
    if mode == Some(true) {
        if protocol == WireProtocol::Anthropic {
            anthropic::json_completion(&json_bytes, &mut emit)
        } else {
            json_completion(&json_bytes, &mut emit)
        }
    } else {
        Err(if protocol == WireProtocol::Responses {
            "CHAT_PLAN_INCOMPLETE"
        } else {
            INVALID_RESPONSE
        })
    }
}

// Hyper may keep an HTTP connection alive while a response is pending even after
// its request future is dropped. A request-local runtime also owns that driver,
// so cancellation shuts down the connection before this task returns.
async fn isolated_provider_chat(
    url: String,
    request: Value,
    auth: WireAuth,
    protocol: WireProtocol,
    pinned: Option<(String, Vec<std::net::SocketAddr>)>,
    agent: Option<AgentRound>,
    cancellation: ChatCancellation,
    on_delta: impl FnMut(&str) + Send + 'static,
) -> Result<Value, &'static str> {
    tokio::task::spawn_blocking(move || {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|_| "RUNNER_AI_UNAVAILABLE")?;
        let result = runtime.block_on(async {
            let mut builder = Client::builder()
                .redirect(redirect::Policy::none())
                .timeout(REQUEST_TIMEOUT);
            if protocol == WireProtocol::Responses {
                builder = builder.no_proxy();
            }
            if let Some((host, addresses)) = pinned {
                builder = builder.no_proxy().resolve_to_addrs(&host, &addresses);
            }
            let client = builder.build().map_err(|_| "RUNNER_AI_UNAVAILABLE")?;
            with_cancellation(
                &cancellation,
                send_provider_step(client, &url, request, auth, protocol, agent, on_delta),
            )
            .await
        });
        runtime.shutdown_background();
        result
    })
    .await
    .map_err(|_| "RUNNER_AI_UNAVAILABLE")?
}

async fn isolated_chat(
    url: String,
    request: Value,
    session_id: String,
    api_key: String,
    cancellation: ChatCancellation,
    on_delta: impl FnMut(&str) + Send + 'static,
) -> Result<Value, &'static str> {
    isolated_provider_chat(
        url,
        request,
        WireAuth::Go {
            key: api_key,
            session: session_id,
        },
        WireProtocol::Chat,
        None,
        None,
        cancellation,
        on_delta,
    )
    .await
}

/// Generate a direct Companion chat using the same local OpenCode Go profile as Runner.
/// Cancellation drops the request-local HTTP driver, including pending connections.
pub async fn companion_chat_generate(
    request: Value,
    session_id: &str,
    model: &str,
    cancellation: ChatCancellation,
    on_delta: impl FnMut(&str) + Send + 'static,
) -> Result<Value, &'static str> {
    if !valid_session_id(session_id) {
        return Err("RUNNER_AI_INVALID_REQUEST");
    }
    let model = select_model(Some(model), AGENT_MODELS)?;
    let request = normalize_chat_request(request, model)?;
    let api_key = load_api_key().ok_or("RUNNER_AI_NOT_CONFIGURED")?;
    isolated_chat(
        COMPLETIONS_URL.to_owned(),
        request,
        session_id.to_owned(),
        api_key,
        cancellation,
        on_delta,
    )
    .await
}

async fn with_cancellation<T>(
    cancellation: &ChatCancellation,
    future: impl std::future::Future<Output = Result<T, &'static str>>,
) -> Result<T, &'static str> {
    let result = tokio::select! {
        biased;
        _ = cancellation.cancelled() => Err(CANCELLED),
        result = future => result,
    };
    if cancellation.is_cancelled() {
        Err(CANCELLED)
    } else {
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::{TcpListener, TcpStream},
        thread,
        time::Duration,
    };

    const SESSION: &str = "00000000-0000-4000-8000-000000000001";

    fn request() -> Value {
        json!({"messages":[{"role":"system","content":"Be concise"},{"role":"user","content":"Hello"}]})
    }

    #[test]
    fn validates_chat_without_changing_runner_contract() {
        for model in AGENT_MODELS {
            let normalized = normalize_chat_request(request(), model).unwrap();
            assert_eq!(normalized["model"], *model);
            assert_eq!(normalized["stream"], true);
            assert!(normalized.get("reasoning_effort").is_none());
            for effort in ["low", "medium", "high", "xhigh", "max"] {
                let mut input = request();
                input["reasoning_effort"] = json!(effort);
                assert_eq!(
                    normalize_chat_request(input, model).unwrap()["reasoning_effort"],
                    effort
                );
            }
        }
        for (model, effort, valid) in [
            ("muse-ember-1.1", "minimal", true),
            ("gpt-6-luna", "minimal", false),
            ("muse-ember-1.1", "none", false),
            ("gpt-6-luna", "none", true),
            ("gpt-5.6-luna", "none", true),
            ("gpt-6-luna", "unbounded", false),
        ] {
            let mut input = request();
            input["reasoning_effort"] = json!(effort);
            assert_eq!(normalize_chat_request(input, model).is_ok(), valid);
        }
        for (key, value) in [
            ("tools", json!([])),
            ("tool_choice", json!("auto")),
            ("model", json!("other")),
            ("endpoint", json!("http://example.invalid")),
            ("stream", json!(false)),
            ("max_tokens", json!(32769)),
            ("temperature", json!(2.1)),
            ("top_p", json!(-0.1)),
            ("stop", json!(["a", "b", "c", "d", "e"])),
        ] {
            let mut input = request();
            input[key] = value;
            assert!(
                normalize_chat_request(input, "muse-ember-1.1").is_err(),
                "{key}"
            );
        }
        for message in [
            json!({"role":"tool","content":"x"}),
            json!({"role":"developer","content":"x"}),
            json!({"role":"assistant","content":"x","tool_calls":[]}),
            json!({"role":"user","content":[{"type":"image_url","image_url":{"url":"https://example.invalid/image.png"}}]}),
            json!({"role":"assistant","content":[{"type":"image_url","image_url":{"url":"data:image/png;base64,iVBORw0KGgo="}}]}),
        ] {
            assert!(
                normalize_chat_request(json!({"messages":[message]}), "muse-ember-1.1").is_err()
            );
        }
        let image = json!({"messages":[{"role":"user","content":[
            {"type":"text","text":"Describe"},
            {"type":"image_url","image_url":{"url":"data:image/png;base64,iVBORw0KGgo=","detail":"low"}}
        ]}],"max_tokens":32,"temperature":0.5,"top_p":0.8,"stop":["end"]});
        assert!(normalize_chat_request(image, "muse-ember-1.1").is_ok());
        let mut large = request();
        large["messages"][1]["content"] = json!("x".repeat(super::super::MAX_REQUEST_BYTES));
        assert!(matches!(
            normalize_chat_request(large, "muse-ember-1.1"),
            Err("RUNNER_AI_REQUEST_TOO_LARGE")
        ));
        assert!(super::super::normalize_request(
            json!({"messages":[{"role":"user","content":"x"}],"stream":true}),
            "muse-ember-1.1"
        )
        .is_err());
    }

    fn event(data: Value) -> String {
        format!("data: {data}\r\n\r\n")
    }

    #[test]
    fn sse_handles_every_byte_boundary_and_only_emits_public_content() {
        let data = [
            "\u{feff}: keepalive\r\n\r\n".to_owned(),
            event(json!({"choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"secret"}}]})),
            event(json!({"choices":[{"index":0,"delta":{"content":"¡Hola 🌎","reasoning":"secret","extra":"secret"}}]})),
            event(json!({"choices":[{"index":0,"delta":{"content":"!"},"finish_reason":"length"}]})),
            event(json!({"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":3,"total_tokens":7}})),
            "data: [DONE]\r\n\r\n".to_owned(),
        ].concat();
        let mut parser = SseParser::default();
        let mut deltas = Vec::new();
        for byte in data.as_bytes() {
            parser
                .feed(&[*byte], &mut |delta| deltas.push(delta.to_owned()))
                .unwrap();
        }
        assert_eq!(deltas, ["¡Hola 🌎", "!"]);
        assert_eq!(
            parser.result.output().unwrap(),
            json!({
                "text":"¡Hola 🌎!","finishReason":"length","usage":{"promptTokens":4,"completionTokens":3}
            })
        );
    }

    #[test]
    fn rejects_incomplete_and_malformed_streams() {
        for data in [
            "data: [DONE]\n\n".to_owned(),
            "data: not-json\n\n".to_owned(),
            "data: {\"choices\":[]}\n\n".to_owned(),
            event(json!({"choices":[{"index":1,"delta":{"content":"x"}}]})),
            event(json!({"choices":[{"index":0,"delta":{"content":["x"]}}]})),
            event(json!({"choices":[{"index":0,"delta":{"tool_calls":[{}]}}]})),
            event(json!({"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]})),
            event(json!({"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}))
                + &event(json!({"choices":[{"index":0,"delta":{"content":"late"}}]})),
        ] {
            let mut parser = SseParser::default();
            assert!(parser.feed(data.as_bytes(), &mut |_| {}).is_err(), "{data}");
        }
        let mut parser = SseParser::default();
        parser.feed(event(json!({"choices":[{"index":0,"delta":{"content":"partial"},"finish_reason":"stop"}]})).as_bytes(), &mut |_| {}).unwrap();
        assert!(parser.result.output().is_err());
        let mut parser = SseParser::default();
        assert!(parser.feed(b"data: \xff\n\n", &mut |_| {}).is_err());
    }

    #[test]
    fn json_fallback_excludes_private_fields_and_checks_finish() {
        let body = json!({
            "choices":[{"index":0,"message":{"role":"assistant","content":"answer","reasoning_content":"secret"},"finish_reason":"stop"}],
            "usage":{"prompt_tokens":2,"completion_tokens":3}
        });
        let mut deltas = Vec::new();
        let result = json_completion(&serde_json::to_vec(&body).unwrap(), &mut |s| {
            deltas.push(s.to_owned())
        })
        .unwrap();
        assert_eq!(deltas, ["answer"]);
        assert_eq!(
            result,
            json!({"text":"answer","finishReason":"stop","usage":{"promptTokens":2,"completionTokens":3}})
        );
        let mut invalid = body;
        invalid["choices"][0]["finish_reason"] = Value::Null;
        assert!(
            json_completion(&serde_json::to_vec(&invalid).unwrap(), &mut |_| panic!(
                "invalid response emitted"
            ))
            .is_err()
        );
    }

    fn accept_request(listener: &TcpListener) -> TcpStream {
        let (mut socket, _) = listener.accept().unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut buffer = [0u8; 4096];
        let mut received = Vec::new();
        while !received.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
            let read = socket.read(&mut buffer).unwrap();
            assert!(read > 0);
            received.extend_from_slice(&buffer[..read]);
        }
        socket
    }

    fn client() -> Client {
        Client::builder()
            .no_proxy()
            .redirect(redirect::Policy::none())
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap()
    }

    #[tokio::test]
    async fn ignores_stream_request_without_retrying_json() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let mut socket = accept_request(&listener);
            let body = r#"{"choices":[{"index":0,"message":{"role":"assistant","content":"ok","reasoning":"private"},"finish_reason":"stop"}]}"#;
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
        });
        let mut deltas = Vec::new();
        let result = send_chat(client(), &url, request(), SESSION, "test-key", |delta| {
            deltas.push(delta.to_owned())
        })
        .await
        .unwrap();
        server.join().unwrap();
        assert_eq!(result, json!({"text":"ok","finishReason":"stop"}));
        assert_eq!(deltas, ["ok"]);
    }

    #[tokio::test]
    async fn maps_upstream_status_and_rejects_oversized_responses() {
        for (status, length, expected) in [
            ("401 Unauthorized", 0, "CHAT_ACCESS_DENIED"),
            ("403 Forbidden", 0, "CHAT_ACCESS_DENIED"),
            ("429 Too Many Requests", 0, "CHAT_RATE_LIMITED"),
            ("400 Bad Request", 0, "CHAT_OPTIONS_REJECTED"),
            ("422 Unprocessable Entity", 0, "CHAT_OPTIONS_REJECTED"),
            ("500 Internal Server Error", 0, "RUNNER_AI_UPSTREAM_FAILED"),
            (
                "200 OK",
                MAX_RESPONSE_BYTES + 1,
                "RUNNER_AI_RESPONSE_TOO_LARGE",
            ),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let server = thread::spawn(move || {
                let mut socket = accept_request(&listener);
                write!(
                    socket,
                    "HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n"
                )
                .unwrap();
            });
            let result = send_chat(client(), &url, request(), SESSION, "test-key", |_| {}).await;
            assert_eq!(result, Err(expected));
            server.join().unwrap();
        }
    }

    #[tokio::test]
    async fn streams_a_complete_response_over_http() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let mut socket = accept_request(&listener);
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n").unwrap();
            let body = [
                event(json!({"choices":[{"index":0,"delta":{"content":"Hola ","reasoning":"private"}}]})),
                event(json!({"choices":[{"index":0,"delta":{"content":"🌎"},"finish_reason":"stop"}]})),
                "data: [DONE]\n\n".to_owned(),
            ].concat();
            for byte in body.as_bytes() {
                socket.write_all(&[*byte]).unwrap();
            }
        });
        let deltas = Arc::new(Mutex::new(Vec::new()));
        let callback_deltas = deltas.clone();
        let result = isolated_chat(
            url,
            request(),
            SESSION.to_owned(),
            "test-key".to_owned(),
            ChatCancellation::default(),
            move |delta| {
                callback_deltas.lock().unwrap().push(delta.to_owned());
            },
        )
        .await
        .unwrap();
        server.join().unwrap();
        assert_eq!(result, json!({"text":"Hola 🌎","finishReason":"stop"}));
        assert_eq!(*deltas.lock().unwrap(), ["Hola ", "🌎"]);
    }

    #[tokio::test]
    async fn cancellation_aborts_waiting_for_headers_and_body() {
        for send_body in [false, true] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let cancellation = ChatCancellation::default();
            let server_cancel = cancellation.clone();
            let server = thread::spawn(move || {
                let mut socket = accept_request(&listener);
                if send_body {
                    socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\ndata: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"first\"}}]}\n\n").unwrap();
                    socket.flush().unwrap();
                } else {
                    server_cancel.cancel();
                }
                let mut buffer = [0u8; 4096];
                loop {
                    match socket.read(&mut buffer) {
                        Ok(0) => break,
                        Ok(_) => continue,
                        Err(error) if error.kind() == std::io::ErrorKind::ConnectionReset => break,
                        Err(error) => panic!("request was not aborted (body={send_body}): {error}"),
                    }
                }
            });
            let callback_cancel = cancellation.clone();
            let deltas = Arc::new(Mutex::new(Vec::new()));
            let callback_deltas = deltas.clone();
            let result = isolated_chat(
                url,
                request(),
                SESSION.to_owned(),
                "test-key".to_owned(),
                cancellation,
                move |delta| {
                    callback_deltas.lock().unwrap().push(delta.to_owned());
                    callback_cancel.cancel();
                },
            )
            .await;
            assert_eq!(result, Err(CANCELLED));
            assert_eq!(deltas.lock().unwrap().len(), usize::from(send_body));
            server.join().unwrap();
        }
    }
}
