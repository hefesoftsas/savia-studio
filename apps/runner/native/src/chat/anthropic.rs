use super::INVALID_RESPONSE;
use serde_json::{json, Value};

#[derive(Default)]
pub(super) struct AnthropicStream {
    started: bool,
    stopped: bool,
    next_index: u64,
    block: Option<(u64, String)>,
    text: String,
    finish: Option<&'static str>,
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
}

fn count(value: &Value, field: &str) -> Result<Option<u64>, &'static str> {
    match value.get(field) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_u64()
            .filter(|n| *n <= 9_007_199_254_740_991)
            .map(Some)
            .ok_or(INVALID_RESPONSE),
    }
}

fn input_count(usage: &Value) -> Result<Option<u64>, &'static str> {
    let Some(mut total) = count(usage, "input_tokens")? else {
        return Ok(None);
    };
    for field in ["cache_creation_input_tokens", "cache_read_input_tokens"] {
        total = total
            .checked_add(count(usage, field)?.unwrap_or(0))
            .filter(|n| *n <= 9_007_199_254_740_991)
            .ok_or(INVALID_RESPONSE)?;
    }
    Ok(Some(total))
}

fn reason(value: &Value) -> Result<&'static str, &'static str> {
    match value.as_str() {
        Some("end_turn" | "stop_sequence") => Ok("stop"),
        Some("max_tokens" | "model_context_window_exceeded") => Ok("length"),
        Some("tool_use") => Err("RUNNER_AI_UNSUPPORTED_TOOL"),
        _ => Err(INVALID_RESPONSE),
    }
}

fn upstream_error(value: &Value) -> &'static str {
    match value
        .get("error")
        .and_then(|e| e.get("type"))
        .and_then(Value::as_str)
    {
        Some("authentication_error" | "permission_error") => "CHAT_ACCESS_DENIED",
        Some("rate_limit_error") => "CHAT_RATE_LIMITED",
        Some("invalid_request_error") => "CHAT_OPTIONS_REJECTED",
        _ => "RUNNER_AI_UPSTREAM_FAILED",
    }
}

impl AnthropicStream {
    fn append(&mut self, text: &str, emit: &mut impl FnMut(&str)) -> Result<(), &'static str> {
        if self.text.len().saturating_add(text.len()) > super::MAX_RESPONSE_BYTES {
            return Err("RUNNER_AI_RESPONSE_TOO_LARGE");
        }
        self.text.push_str(text);
        if !text.is_empty() {
            emit(text);
        }
        Ok(())
    }

    pub(super) fn done(&self) -> bool {
        self.stopped
    }

    pub(super) fn event(
        &mut self,
        data: &[u8],
        emit: &mut impl FnMut(&str),
    ) -> Result<(), &'static str> {
        if self.stopped {
            return Err(INVALID_RESPONSE);
        }
        let value: Value = serde_json::from_slice(data).map_err(|_| INVALID_RESPONSE)?;
        let kind = value
            .get("type")
            .and_then(Value::as_str)
            .ok_or(INVALID_RESPONSE)?;
        match kind {
            "ping" => (),
            "error" => return Err(upstream_error(&value)),
            "message_start" => {
                if self.started {
                    return Err(INVALID_RESPONSE);
                }
                let message = value.get("message").ok_or(INVALID_RESPONSE)?;
                if message.get("role").and_then(Value::as_str) != Some("assistant") {
                    return Err(INVALID_RESPONSE);
                }
                if let Some(usage) = message.get("usage") {
                    self.input_tokens = input_count(usage)?;
                    self.output_tokens = count(usage, "output_tokens")?;
                }
                self.started = true;
            }
            "content_block_start" => {
                if !self.started || self.block.is_some() || self.finish.is_some() {
                    return Err(INVALID_RESPONSE);
                }
                let index = value
                    .get("index")
                    .and_then(Value::as_u64)
                    .ok_or(INVALID_RESPONSE)?;
                if index != self.next_index {
                    return Err(INVALID_RESPONSE);
                }
                let block = value.get("content_block").ok_or(INVALID_RESPONSE)?;
                let kind = block
                    .get("type")
                    .and_then(Value::as_str)
                    .ok_or(INVALID_RESPONSE)?;
                match kind {
                    "text" => self.append(
                        block
                            .get("text")
                            .and_then(Value::as_str)
                            .ok_or(INVALID_RESPONSE)?,
                        emit,
                    )?,
                    "thinking" | "redacted_thinking" => (),
                    "tool_use" | "server_tool_use" => return Err("RUNNER_AI_UNSUPPORTED_TOOL"),
                    _ => return Err(INVALID_RESPONSE),
                }
                self.block = Some((index, kind.to_owned()));
            }
            "content_block_delta" => {
                let (index, kind) = self.block.as_ref().ok_or(INVALID_RESPONSE)?;
                if value.get("index").and_then(Value::as_u64) != Some(*index) {
                    return Err(INVALID_RESPONSE);
                }
                let delta = value.get("delta").ok_or(INVALID_RESPONSE)?;
                match (kind.as_str(), delta.get("type").and_then(Value::as_str)) {
                    ("text", Some("text_delta")) => {
                        let text = delta
                            .get("text")
                            .and_then(Value::as_str)
                            .ok_or(INVALID_RESPONSE)?;
                        self.append(text, emit)?;
                    }
                    ("text", Some("citations_delta"))
                    | ("thinking", Some("thinking_delta" | "signature_delta")) => (),
                    _ => return Err(INVALID_RESPONSE),
                }
            }
            "content_block_stop" => {
                let (index, _) = self.block.take().ok_or(INVALID_RESPONSE)?;
                if value.get("index").and_then(Value::as_u64) != Some(index) {
                    return Err(INVALID_RESPONSE);
                }
                self.next_index = self.next_index.checked_add(1).ok_or(INVALID_RESPONSE)?;
            }
            "message_delta" => {
                if !self.started || self.block.is_some() || self.finish.is_some() {
                    return Err(INVALID_RESPONSE);
                }
                let delta = value.get("delta").ok_or(INVALID_RESPONSE)?;
                self.finish = Some(reason(delta.get("stop_reason").ok_or(INVALID_RESPONSE)?)?);
                if let Some(usage) = value.get("usage") {
                    if let Some(output) = count(usage, "output_tokens")? {
                        self.output_tokens = Some(output);
                    }
                }
            }
            "message_stop" => {
                if !self.started || self.block.is_some() || self.finish.is_none() {
                    return Err(INVALID_RESPONSE);
                }
                self.stopped = true;
            }
            _ => return Err(INVALID_RESPONSE),
        }
        Ok(())
    }

    pub(super) fn output(self) -> Result<Value, &'static str> {
        if !self.stopped {
            return Err(INVALID_RESPONSE);
        }
        output(
            self.text,
            self.finish.ok_or(INVALID_RESPONSE)?,
            self.input_tokens,
            self.output_tokens,
        )
    }
}

fn output(
    text: String,
    finish: &str,
    input: Option<u64>,
    output: Option<u64>,
) -> Result<Value, &'static str> {
    let mut result = json!({"text":text,"finishReason":finish});
    if let (Some(prompt), Some(completion)) = (input, output) {
        result["usage"] = json!({"promptTokens":prompt,"completionTokens":completion});
    }
    Ok(result)
}

pub(super) fn json_completion(
    bytes: &[u8],
    emit: &mut impl FnMut(&str),
) -> Result<Value, &'static str> {
    let value: Value = serde_json::from_slice(bytes).map_err(|_| INVALID_RESPONSE)?;
    if value.get("role").and_then(Value::as_str) != Some("assistant") {
        return Err(INVALID_RESPONSE);
    }
    let finish = reason(value.get("stop_reason").ok_or(INVALID_RESPONSE)?)?;
    let mut text = String::new();
    for block in value
        .get("content")
        .and_then(Value::as_array)
        .ok_or(INVALID_RESPONSE)?
    {
        match block.get("type").and_then(Value::as_str) {
            Some("text") => text.push_str(
                block
                    .get("text")
                    .and_then(Value::as_str)
                    .ok_or(INVALID_RESPONSE)?,
            ),
            Some("thinking" | "redacted_thinking") => (),
            Some("tool_use" | "server_tool_use") => return Err("RUNNER_AI_UNSUPPORTED_TOOL"),
            _ => return Err(INVALID_RESPONSE),
        }
    }
    let usage = value.get("usage").unwrap_or(&Value::Null);
    let result = output(
        text.clone(),
        finish,
        input_count(usage)?,
        count(usage, "output_tokens")?,
    )?;
    if !text.is_empty() {
        emit(&text);
    }
    Ok(result)
}
