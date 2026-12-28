use super::{INVALID_RESPONSE, MAX_RESPONSE_BYTES};
use serde_json::{json, Value};
use std::collections::BTreeMap;

const INCOMPLETE: &str = "CHAT_PLAN_INCOMPLETE";
pub(super) const FORMAT: &str = "CHAT_PLAN_FORMAT";
const EVENT: &str = "CHAT_PLAN_EVENT";

pub(super) fn sanitize(error: &'static str) -> &'static str {
    match error {
        FORMAT
        | EVENT
        | "CHAT_PLAN_LIMIT"
        | "CHAT_PLAN_INELIGIBLE"
        | "CHAT_PLAN_UNAVAILABLE"
        | "CHAT_PLAN_REAUTH"
        | "CHAT_AGENT_INVALID_RESPONSE"
        | "CHAT_AGENT_LIMIT"
        | "CHAT_OPTIONS_REJECTED"
        | "CHAT_RATE_LIMITED" => error,
        INVALID_RESPONSE => EVENT,
        _ => INCOMPLETE,
    }
}

fn error_code(error: &Value) -> Option<&'static str> {
    match error.get("code").and_then(Value::as_str) {
        Some("subscription_sharing_usage_limit_exceeded") => Some("CHAT_PLAN_LIMIT"),
        Some("rate_limit_exceeded") => Some("CHAT_RATE_LIMITED"),
        Some(
            "subscription_sharing_user_not_eligible"
            | "chatpass_v2_scope_not_authorized"
            | "chatpass_v2_invalid_authorization_context",
        ) => Some("CHAT_PLAN_INELIGIBLE"),
        Some("subscription_sharing_invalid_user") => Some("CHAT_PLAN_REAUTH"),
        Some(
            "subscription_sharing_usage_unavailable" | "subscription_sharing_user_unavailable",
        ) => Some("CHAT_PLAN_UNAVAILABLE"),
        Some("subscription_sharing_unsupported_capability") => Some("CHAT_OPTIONS_REJECTED"),
        Some("subscription_sharing_route_not_supported") => Some("CHAT_PLAN_UNAVAILABLE"),
        _ => None,
    }
}

pub(super) fn http_error(status: u16, body: &[u8]) -> &'static str {
    let value = serde_json::from_slice::<Value>(body).unwrap_or(Value::Null);
    value
        .get("error")
        .and_then(error_code)
        .unwrap_or(match status {
            401 => "CHAT_PLAN_REAUTH",
            403 => "CHAT_PLAN_INELIGIBLE",
            429 => "CHAT_RATE_LIMITED",
            400 | 422 => "CHAT_OPTIONS_REJECTED",
            _ => "CHAT_PLAN_UNAVAILABLE",
        })
}

pub(super) fn prepare(request: &mut Value) -> Result<(), &'static str> {
    let object = request.as_object_mut().ok_or("RUNNER_AI_INVALID_REQUEST")?;
    if ["max_tokens", "temperature", "top_p", "stop"]
        .iter()
        .any(|key| object.contains_key(*key))
    {
        return Err("CHAT_OPTIONS_REJECTED");
    }
    if let Some(effort) = object.remove("reasoning_effort") {
        if !matches!(
            effort.as_str(),
            Some("none" | "minimal" | "low" | "medium" | "high" | "xhigh")
        ) {
            return Err("CHAT_OPTIONS_REJECTED");
        }
        object.insert("reasoning".into(), json!({"effort":effort}));
    }
    let messages = object
        .remove("messages")
        .ok_or("RUNNER_AI_INVALID_REQUEST")?;
    let mut instructions = Vec::new();
    let mut input = Vec::new();
    for message in messages.as_array().ok_or("RUNNER_AI_INVALID_REQUEST")? {
        let role = message
            .get("role")
            .and_then(Value::as_str)
            .ok_or("RUNNER_AI_INVALID_REQUEST")?;
        let content = message.get("content").ok_or("RUNNER_AI_INVALID_REQUEST")?;
        if role == "system" {
            if !input.is_empty() {
                return Err("CHAT_OPTIONS_REJECTED");
            }
            instructions.push(
                content
                    .as_str()
                    .ok_or("RUNNER_AI_INVALID_REQUEST")?
                    .to_owned(),
            );
            continue;
        }
        if !matches!(role, "user" | "assistant") {
            return Err("RUNNER_AI_INVALID_REQUEST");
        }
        let translated = if content.is_string() {
            content.clone()
        } else {
            let mut parts = Vec::new();
            for part in content.as_array().ok_or("RUNNER_AI_INVALID_REQUEST")? {
                match part.get("type").and_then(Value::as_str) {
                    Some("text") => {
                        let text = part
                            .get("text")
                            .and_then(Value::as_str)
                            .ok_or("RUNNER_AI_INVALID_REQUEST")?;
                        parts.push(json!({"type":"input_text","text":text}));
                    }
                    Some("image_url") if role == "user" => {
                        let image = part.get("image_url").ok_or("RUNNER_AI_INVALID_REQUEST")?;
                        let url = image
                            .get("url")
                            .and_then(Value::as_str)
                            .ok_or("RUNNER_AI_INVALID_REQUEST")?;
                        super::super::validate_inline_image(url)?;
                        let detail = image
                            .get("detail")
                            .and_then(Value::as_str)
                            .unwrap_or("auto");
                        if !matches!(detail, "auto" | "low" | "high") {
                            return Err("CHAT_OPTIONS_REJECTED");
                        }
                        parts.push(json!({"type":"input_image","image_url":url,"detail":detail}));
                    }
                    _ => return Err("RUNNER_AI_UNSUPPORTED_MODALITY"),
                }
            }
            Value::Array(parts)
        };
        input.push(json!({"role":role,"content":translated}));
    }
    if input.is_empty() {
        return Err("RUNNER_AI_INVALID_REQUEST");
    }
    if !instructions.is_empty() {
        object.insert("instructions".into(), json!(instructions.join("\n\n")));
    }
    object.insert("input".into(), Value::Array(input));
    object.insert("store".into(), json!(false));
    object.insert("stream".into(), json!(true));
    Ok(())
}

#[derive(Default)]
struct Item {
    id: String,
    message: bool,
    parts: BTreeMap<u64, String>,
    closed: bool,
}

#[derive(Default)]
pub(super) struct ResponsesStream {
    items: BTreeMap<u64, Item>,
    text: String,
    sequence: Option<u64>,
    usage: Option<Value>,
    complete: bool,
}

fn number(value: &Value, key: &str) -> Result<u64, &'static str> {
    value
        .get(key)
        .and_then(Value::as_u64)
        .ok_or(INVALID_RESPONSE)
}

fn string<'a>(value: &'a Value, key: &str) -> Result<&'a str, &'static str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or(INVALID_RESPONSE)
}

fn count(value: &Value, key: &str) -> Result<u64, &'static str> {
    number(value, key).and_then(|n| {
        if n <= 9_007_199_254_740_991 {
            Ok(n)
        } else {
            Err(INVALID_RESPONSE)
        }
    })
}

impl ResponsesStream {
    pub(super) fn done(&self) -> bool {
        self.complete
    }

    fn associate(
        &mut self,
        index: u64,
        id: Option<&str>,
        message: bool,
    ) -> Result<&mut Item, &'static str> {
        if id.is_some_and(|id| id.is_empty() || id.len() > 512) || index > 4096 {
            return Err(INVALID_RESPONSE);
        }
        let item = self.items.entry(index).or_insert_with(|| Item {
            id: id.unwrap_or_default().to_owned(),
            message,
            ..Default::default()
        });
        if item.message != message || id.is_some_and(|id| !item.id.is_empty() && item.id != id) {
            return Err(INVALID_RESPONSE);
        }
        if item.id.is_empty() {
            if let Some(id) = id {
                item.id = id.to_owned();
            }
        }
        Ok(item)
    }

    fn item_mut(&mut self, event: &Value) -> Result<&mut Item, &'static str> {
        let index = number(event, "output_index")?;
        let id = event
            .get("item_id")
            .map(|_| string(event, "item_id"))
            .transpose()?;
        let item = self.associate(index, id, true)?;
        if item.closed {
            return Err(INVALID_RESPONSE);
        }
        Ok(item)
    }

    fn append(&mut self, delta: &str, emit: &mut impl FnMut(&str)) -> Result<(), &'static str> {
        if self.text.len().saturating_add(delta.len()) > MAX_RESPONSE_BYTES {
            return Err(INCOMPLETE);
        }
        if !delta.is_empty() {
            self.text.push_str(delta);
            emit(delta);
        }
        Ok(())
    }

    // Some streams deliver a complete part without any preceding deltas.
    // Never duplicate streamed text or replace it with conflicting content.
    fn finish_part(
        &mut self,
        event: &Value,
        text: &str,
        emit: &mut impl FnMut(&str),
    ) -> Result<(), &'static str> {
        let index = number(event, "content_index")?;
        let stored = self.item_mut(event)?.parts.entry(index).or_default();
        if stored.is_empty() {
            stored.push_str(text);
            self.append(text, emit)?;
        } else if stored != text {
            return Err(INVALID_RESPONSE);
        }
        Ok(())
    }

    fn finish_item(
        &mut self,
        index: u64,
        value: &Value,
        terminal: bool,
        emit: &mut impl FnMut(&str),
    ) -> Result<(), &'static str> {
        let message = match string(value, "type")? {
            "message" if string(value, "role")? == "assistant" => true,
            "reasoning" => false,
            _ => return Err(INVALID_RESPONSE),
        };
        let id = value.get("id").map(|_| string(value, "id")).transpose()?;
        let item = self.associate(index, id, message)?;
        if (!terminal && item.closed)
            || value
                .get("status")
                .is_some_and(|v| !v.is_null() && v != "completed")
        {
            return Err(INVALID_RESPONSE);
        }
        item.closed = true;
        if !message {
            return Ok(());
        }
        let Some(content) = value.get("content") else {
            return if terminal && item.parts.is_empty() {
                Err(INCOMPLETE)
            } else {
                Ok(())
            };
        };
        let parts = content.as_array().ok_or(INVALID_RESPONSE)?;
        if item.parts.keys().any(|i| *i >= parts.len() as u64) {
            return Err(INVALID_RESPONSE);
        }
        let mut suffix = String::new();
        for (part_index, part) in parts.iter().enumerate() {
            if string(part, "type")? != "output_text" {
                return Err(INCOMPLETE);
            }
            let text = string(part, "text")?;
            let old = item.parts.entry(part_index as u64).or_default();
            if old.is_empty() {
                old.push_str(text);
                suffix.push_str(text);
            } else if old != text {
                return Err(INVALID_RESPONSE);
            }
        }
        self.append(&suffix, emit)
    }

    fn check_reasoning_part(&self, event: &Value, part: &Value) -> Result<(), &'static str> {
        let index = number(event, "output_index")?;
        let id = string(event, "item_id")?;
        number(event, "content_index")?;
        let item = self.items.get(&index).ok_or(INVALID_RESPONSE)?;
        if item.message || item.closed || item.id != id || string(part, "type")? != "reasoning_text"
        {
            return Err(INVALID_RESPONSE);
        }
        // Reasoning text is private. Validate the envelope and discard the content.
        string(part, "text")?;
        Ok(())
    }

    pub(super) fn event(
        &mut self,
        data: &[u8],
        emit: &mut impl FnMut(&str),
    ) -> Result<(), &'static str> {
        if self.complete {
            return Err(INVALID_RESPONSE);
        }
        let event: Value = serde_json::from_slice(data).map_err(|_| INVALID_RESPONSE)?;
        let kind = string(&event, "type")?;
        if matches!(kind, "error" | "response.failed" | "response.incomplete") {
            let error = event
                .get("error")
                .or_else(|| event.get("response").and_then(|r| r.get("error")));
            return Err(error
                .and_then(error_code)
                .or_else(|| error_code(&event))
                .unwrap_or(INCOMPLETE));
        }
        // Sequence numbers are optional on some plan streams. If present,
        // reject re-ordered data rather than appending a duplicate fragment.
        if event.get("sequence_number").is_some() {
            let sequence = number(&event, "sequence_number")?;
            if self.sequence.is_some_and(|previous| sequence <= previous) {
                return Err(INVALID_RESPONSE);
            }
            self.sequence = Some(sequence);
        }
        match kind {
            "response.created" | "response.in_progress" | "response.queued" => (),
            "response.output_item.added" => {
                let index = number(&event, "output_index")?;
                let item = event.get("item").ok_or(INVALID_RESPONSE)?;
                if self.items.contains_key(&index) {
                    return Err(INVALID_RESPONSE);
                }
                let message = match string(item, "type")? {
                    "message" if string(item, "role")? == "assistant" => true,
                    "reasoning" => false,
                    _ => return Err(INVALID_RESPONSE),
                };
                let id = item.get("id").map(|_| string(item, "id")).transpose()?;
                self.associate(index, id, message)?;
            }
            "response.content_part.added" | "response.content_part.done" => {
                let part = event.get("part").ok_or(INVALID_RESPONSE)?;
                match string(part, "type")? {
                    "reasoning_text" => return self.check_reasoning_part(&event, part),
                    "output_text" => (),
                    _ => return Err(INCOMPLETE),
                }
                let index = number(&event, "content_index")?;
                if kind == "response.content_part.done" {
                    self.finish_part(&event, string(part, "text")?, emit)?;
                } else {
                    let text = part
                        .get("text")
                        .map(|_| string(part, "text"))
                        .transpose()?
                        .unwrap_or("");
                    if self
                        .item_mut(&event)?
                        .parts
                        .insert(index, text.to_owned())
                        .is_some()
                    {
                        return Err(INVALID_RESPONSE);
                    }
                    self.append(text, emit)?;
                }
            }
            "response.output_text.delta" => {
                let index = number(&event, "content_index")?;
                let delta = string(&event, "delta")?;
                self.item_mut(&event)?
                    .parts
                    .entry(index)
                    .or_default()
                    .push_str(delta);
                self.append(delta, emit)?;
            }
            "response.output_text.done" => {
                self.finish_part(&event, string(&event, "text")?, emit)?
            }
            "response.output_text.annotation.added" => (),
            "response.output_item.done" => {
                let index = number(&event, "output_index")?;
                self.finish_item(
                    index,
                    event.get("item").ok_or(INVALID_RESPONSE)?,
                    false,
                    emit,
                )?;
            }
            "response.completed" => {
                let response = event.get("response").ok_or(INVALID_RESPONSE)?;
                if string(response, "status")? != "completed"
                    || response.get("error").is_some_and(|v| !v.is_null())
                    || response
                        .get("incomplete_details")
                        .is_some_and(|v| !v.is_null())
                {
                    return Err(INCOMPLETE);
                }
                if let Some(output) = response.get("output") {
                    let output = output.as_array().ok_or(INVALID_RESPONSE)?;
                    if !output.is_empty() {
                        if self.items.keys().any(|i| *i >= output.len() as u64) {
                            return Err(INVALID_RESPONSE);
                        }
                        for (index, item) in output.iter().enumerate() {
                            self.finish_item(index as u64, item, true, emit)?;
                        }
                    }
                }
                // A terminal event can omit its output on stateless transports.
                // Reconcile it with the public assistant text received so far.
                let ordered: String = self
                    .items
                    .values()
                    .filter(|item| item.message)
                    .flat_map(|item| item.parts.values().map(String::as_str))
                    .collect();
                if self.text.trim().is_empty() || ordered != self.text {
                    return Err(INCOMPLETE);
                }
                if let Some(usage) = response.get("usage").filter(|v| !v.is_null()) {
                    if let (Ok(input), Ok(output)) =
                        (count(usage, "input_tokens"), count(usage, "output_tokens"))
                    {
                        self.usage = Some(json!({"promptTokens":input,"completionTokens":output}));
                    }
                }
                self.complete = true;
            }
            // Non-content metadata may evolve independently. Ignore its body.
            // Tool calls and failures must never pass as a successful chat.
            kind if kind.starts_with("response.reasoning_") => (),
            "response.compaction.compacting"
            | "response.metadata"
            | "response.keep_alive"
            | "response.rate_limits.updated"
            | "rate_limits.updated"
            | "codex.rate_limits"
            | "ping"
            | "keepalive" => (),
            _ => return Err(EVENT),
        }
        Ok(())
    }

    pub(super) fn output(self) -> Result<Value, &'static str> {
        if !self.complete {
            return Err(INCOMPLETE);
        }
        let mut result = json!({"text":self.text,"finishReason":"stop"});
        if let Some(usage) = self.usage {
            result["usage"] = usage;
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat::{send_provider_chat, ChatCancellation, SseParser, WireAuth, WireProtocol};
    use reqwest::{redirect, Client};
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
        time::Duration,
    };

    fn events() -> Vec<Value> {
        let mut events = vec![
            json!({"type":"response.created","response":{"id":"resp_1"}}),
            json!({"type":"response.output_item.added","output_index":0,"item":{"id":"rs_1","type":"reasoning"}}),
            json!({"type":"response.reasoning_text.delta","item_id":"rs_1","output_index":0,"delta":"private reasoning"}),
            json!({"type":"response.output_item.done","output_index":0,"item":{"id":"rs_1","type":"reasoning"}}),
            json!({"type":"response.output_item.added","output_index":1,"item":{"id":"msg_1","type":"message","role":"assistant"}}),
            json!({"type":"response.content_part.added","item_id":"msg_1","output_index":1,"content_index":0,"part":{"type":"output_text","text":""}}),
            json!({"type":"response.output_text.delta","item_id":"msg_1","output_index":1,"content_index":0,"delta":"Hello 🌎","extra":"private"}),
            json!({"type":"response.output_text.done","item_id":"msg_1","output_index":1,"content_index":0,"text":"Hello 🌎"}),
            json!({"type":"response.content_part.done","item_id":"msg_1","output_index":1,"content_index":0,"part":{"type":"output_text","text":"Hello 🌎"}}),
            json!({"type":"response.output_item.done","output_index":1,"item":{"id":"msg_1","type":"message","role":"assistant"}}),
            json!({"type":"response.completed","response":{"status":"completed","output":[
                {"id":"rs_1","type":"reasoning","summary":[{"text":"private"}]},
                {"id":"msg_1","type":"message","role":"assistant","content":[{"type":"output_text","text":"Hello 🌎"}]}
            ],"usage":{"input_tokens":4,"output_tokens":7,"output_tokens_details":{"reasoning_tokens":2}}}}),
        ];
        for (index, event) in events.iter_mut().enumerate() {
            event["sequence_number"] = json!(index);
        }
        events
    }

    fn sse(events: &[Value]) -> String {
        events
            .iter()
            .map(|e| format!("data: {e}\r\n\r\n"))
            .collect()
    }

    fn parser() -> SseParser {
        SseParser {
            responses: Some(ResponsesStream::default()),
            ..Default::default()
        }
    }

    #[test]
    fn translates_only_supported_request_fields_and_inline_images() {
        let mut request = json!({"model":"test","stream":true,"reasoning_effort":"high","messages":[
            {"role":"system","content":"Be concise"},
            {"role":"user","content":[{"type":"text","text":"Describe"},
                {"type":"image_url","image_url":{"url":"data:image/png;base64,iVBORw0KGgo=","detail":"high"}}]},
            {"role":"assistant","content":"A picture"}]});
        prepare(&mut request).unwrap();
        assert_eq!(request["instructions"], "Be concise");
        assert_eq!(request["reasoning"], json!({"effort":"high"}));
        assert_eq!(
            request["input"][0]["content"],
            json!([
                {"type":"input_text","text":"Describe"},
                {"type":"input_image","image_url":"data:image/png;base64,iVBORw0KGgo=","detail":"high"}
            ])
        );
        assert_eq!(
            request["input"][1],
            json!({"role":"assistant","content":"A picture"})
        );
        assert_eq!(request["store"], false);
        assert_eq!(request["stream"], true);
        assert!(request.get("messages").is_none());
        for field in ["max_tokens", "temperature", "top_p", "stop"] {
            let mut request = json!({"messages":[{"role":"user","content":"Hello"}]});
            request[field] = json!(1);
            assert_eq!(prepare(&mut request), Err("CHAT_OPTIONS_REJECTED"));
        }
        let mut request =
            json!({"messages":[{"role":"user","content":"Hello"}],"reasoning_effort":"max"});
        assert_eq!(prepare(&mut request), Err("CHAT_OPTIONS_REJECTED"));
        let mut late = json!({"messages":[{"role":"user","content":"Hello"},{"role":"system","content":"Late"}]});
        assert_eq!(prepare(&mut late), Err("CHAT_OPTIONS_REJECTED"));
        let mut remote = json!({"messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"https://example.invalid/image"}}]}]});
        assert!(prepare(&mut remote).is_err());
    }

    #[test]
    fn accepts_sparse_and_final_only_plan_streams_without_duplicating_text() {
        let all = events();
        let final_event = all.last().unwrap().clone();
        let cases = [
            vec![final_event.clone()],
            vec![all[4].clone(), all[6].clone(), final_event.clone()],
            vec![all[4].clone(), all[7].clone(), final_event.clone()],
            vec![all[4].clone(), all[8].clone(), final_event.clone()],
            vec![
                json!({"type":"response.output_item.done","output_index":1,"item":final_event["response"]["output"][1]}),
                final_event.clone(),
            ],
        ];
        for mut series in cases {
            series.insert(
                0,
                json!({"type":"rate_limits.updated","metadata":"private"}),
            );
            series.insert(0, json!({"type":"codex.rate_limits"}));
            for event in &mut series {
                event.as_object_mut().unwrap().remove("sequence_number");
            }
            let mut parser = parser();
            let mut deltas = String::new();
            parser
                .feed(sse(&series).as_bytes(), &mut |s| deltas.push_str(s))
                .unwrap();
            assert_eq!(deltas, "Hello 🌎");
            assert_eq!(parser.output().unwrap()["text"], "Hello 🌎");
        }
    }

    #[test]
    fn accepts_stateless_completion_and_omits_unknown_usage() {
        let mut series = events();
        let end = series.last_mut().unwrap();
        end["response"]["usage"] = json!({});
        end["response"]["output"] = json!([]);
        let mut parser = parser();
        parser.feed(sse(&series).as_bytes(), &mut |_| {}).unwrap();
        assert_eq!(
            parser.output().unwrap(),
            json!({"text":"Hello 🌎","finishReason":"stop"})
        );
    }

    #[test]
    fn never_promotes_private_data_or_invalid_terminal_events() {
        let valid = events().pop().unwrap();
        for item in [
            json!({"type":"reasoning","id":"private","summary":[{"text":"hidden"}]}),
            json!({"type":"message","role":"user","content":[{"type":"output_text","text":"hidden"}]}),
            json!({"type":"message","role":"assistant","content":[{"type":"reasoning_text","text":"hidden"}]}),
            json!({"type":"message","role":"assistant","status":"incomplete","content":[{"type":"output_text","text":"hidden"}]}),
            json!({"type":"function_call","id":"tool","name":"clock"}),
        ] {
            let mut end = valid.clone();
            end["response"]["output"] = json!([item]);
            let mut p = parser();
            let mut emitted = String::new();
            assert!(p
                .feed(sse(&[end]).as_bytes(), &mut |s| emitted.push_str(s))
                .is_err());
            assert!(emitted.is_empty());
        }
        let mut sequence = events();
        sequence[6]["sequence_number"] = json!(4);
        assert!(parser()
            .feed(sse(&sequence).as_bytes(), &mut |_| {})
            .is_err());
        let mut bad = events();
        bad[7]["text"] = json!("conflicting");
        assert!(parser().feed(sse(&bad).as_bytes(), &mut |_| {}).is_err());
    }

    #[test]
    fn validates_stream_and_never_exposes_reasoning() {
        let mut parser = parser();
        let mut deltas = Vec::new();
        for byte in sse(&events()).as_bytes() {
            parser
                .feed(&[*byte], &mut |s| deltas.push(s.to_owned()))
                .unwrap();
        }
        let output = parser.output().unwrap();
        assert_eq!(deltas, ["Hello 🌎"]);
        assert_eq!(
            output,
            json!({"text":"Hello 🌎","finishReason":"stop","usage":{"promptTokens":4,"completionTokens":7}})
        );
        assert!(!output.to_string().contains("private"));
    }

    #[test]
    fn accepts_documented_reasoning_content_parts_without_exposing_them() {
        let mut events = events();
        events.splice(
            2..2,
            [
                json!({"type":"response.content_part.added","item_id":"rs_1","output_index":0,"content_index":0,"part":{"type":"reasoning_text","text":""}}),
                json!({"type":"response.content_part.done","item_id":"rs_1","output_index":0,"content_index":0,"part":{"type":"reasoning_text","text":"private reasoning"}}),
            ],
        );
        for (index, event) in events.iter_mut().enumerate() {
            event["sequence_number"] = json!(index);
        }
        let mut parser = parser();
        let mut deltas = Vec::new();
        parser
            .feed(sse(&events).as_bytes(), &mut |s| deltas.push(s.to_owned()))
            .unwrap();
        assert_eq!(deltas, ["Hello 🌎"]);
        assert!(!parser.output().unwrap().to_string().contains("private"));
        let mut invalid = events;
        invalid[2]["item_id"] = json!("msg_1");
        assert!(super::tests::parser()
            .feed(sse(&invalid).as_bytes(), &mut |_| {})
            .is_err());
    }

    #[test]
    fn distinguishes_plan_limits_from_generic_rate_limits() {
        assert_eq!(http_error(429, b"not json"), "CHAT_RATE_LIMITED");
        assert_eq!(
            http_error(429, b"{\"error\":{\"code\":\"rate_limit_exceeded\"}}"),
            "CHAT_RATE_LIMITED"
        );
        assert_eq!(
            http_error(429, b"{\"error\":{\"code\":\"unknown\"}}"),
            "CHAT_RATE_LIMITED"
        );
        assert_eq!(
            http_error(
                429,
                b"{\"error\":{\"code\":\"subscription_sharing_usage_limit_exceeded\"}}"
            ),
            "CHAT_PLAN_LIMIT"
        );
        for (code, expected) in [
            ("rate_limit_exceeded", "CHAT_RATE_LIMITED"),
            (
                "subscription_sharing_usage_limit_exceeded",
                "CHAT_PLAN_LIMIT",
            ),
        ] {
            let mut parser = parser();
            parser
                .feed(sse(&events()[..7]).as_bytes(), &mut |_| {})
                .unwrap();
            let failure = json!({"type":"response.failed","response":{"error":{"code":code,"message":"private"}}});
            assert_eq!(
                parser
                    .feed(sse(&[failure]).as_bytes(), &mut |_| {})
                    .unwrap_err(),
                expected
            );
            assert_eq!(sanitize(expected), expected);
        }
    }

    #[test]
    fn rejects_truncation_tools_mismatched_text_and_post_delta_errors() {
        let mut truncated = parser();
        truncated
            .feed(sse(&events()[..7]).as_bytes(), &mut |_| {})
            .unwrap();
        assert!(truncated.output().is_err());
        for replacement in [
            json!({"type":"response.output_item.added","sequence_number":20,"output_index":2,"item":{"id":"call_1","type":"function_call"}}),
            json!({"type":"response.output_text.delta","sequence_number":20,"output_index":1,"content_index":0,"item_id":"wrong","delta":"bad"}),
            json!({"type":"response.incomplete","response":{"error":null,"incomplete_details":{"reason":"private"}}}),
            json!({"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded","message":"secret"}}}),
            json!({"type":"error","code":"secret","message":"secret"}),
        ] {
            let mut parser = parser();
            parser
                .feed(sse(&events()[..7]).as_bytes(), &mut |_| {})
                .unwrap();
            assert!(parser
                .feed(sse(&[replacement]).as_bytes(), &mut |_| {})
                .is_err());
        }
        let mut changed = events();
        let last = changed.last_mut().unwrap();
        last["response"]["output"][1]["content"][0]["text"] = json!("changed");
        assert!(parser()
            .feed(sse(&changed).as_bytes(), &mut |_| {})
            .is_err());
        assert_eq!(http_error(429, b"{\"error\":{\"code\":\"subscription_sharing_usage_limit_exceeded\",\"message\":\"secret\"}}"), "CHAT_PLAN_LIMIT");
        assert_eq!(
            http_error(403, b"{\"detail\":\"secret\"}"),
            "CHAT_PLAN_INELIGIBLE"
        );
        assert_eq!(http_error(503, b"secret"), "CHAT_PLAN_UNAVAILABLE");
    }

    #[tokio::test]
    async fn loopback_stream_uses_bearer_and_rejects_redirects_and_json() {
        for mode in 0..14 {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/v1/responses", listener.local_addr().unwrap());
            let server = thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                let mut bytes = Vec::new();
                let mut buf = [0u8; 4096];
                let end = loop {
                    let n = socket.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                    if let Some(i) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                        break i + 4;
                    }
                };
                let headers = String::from_utf8(bytes[..end].to_vec())
                    .unwrap()
                    .to_lowercase();
                assert!(headers.starts_with("post /v1/responses "));
                let token = if mode == 6 {
                    "x".repeat(32_768)
                } else {
                    "test-token".to_owned()
                };
                assert!(headers.contains(&format!("authorization: bearer {token}")));
                assert!(!headers.contains("x-opencode-session:"));
                assert!(headers.contains("\r\naccept: text/event-stream\r\n"));
                assert!(headers.contains("\r\naccept-encoding: identity\r\n"));
                let len: usize = headers
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length: "))
                    .unwrap()
                    .parse()
                    .unwrap();
                while bytes.len() < end + len {
                    let n = socket.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                }
                let body: Value = serde_json::from_slice(&bytes[end..end + len]).unwrap();
                assert_eq!(body["store"], false);
                assert_eq!(body["stream"], true);
                assert!(!body.to_string().contains("test-token"));
                let (status, content_type, body) = match mode {
                    0 => ("200 OK", "text/event-stream", sse(&events())),
                    1 => ("200 OK", "text/event-stream", sse(&events()[..7])),
                    2 => ("200 OK", "application/json", "{}".to_owned()),
                    3 => ("302 Found", "application/json", "{}".to_owned()),
                    4 => ("429 Too Many Requests", "text/plain", "generic".to_owned()),
                    5 => (
                        "429 Too Many Requests",
                        "application/json",
                        r#"{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}"#
                            .to_owned(),
                    ),
                    6 => ("200 OK", "text/event-stream", sse(&events())),
                    7 => ("200 OK", "text/plain; charset=UTF-8", sse(&events())),
                    8 => (
                        "200 OK",
                        "",
                        format!("\u{feff}: welcome\r\nretry: 4000\r\nid: 1\r\nevent: response.created\r\n{}", sse(&events())),
                    ),
                    9 => ("200 OK", "application/octet-stream", sse(&events())),
                    10 => ("200 OK", "text/html", sse(&events())),
                    11 => ("200 OK", "", format!("<html>\n{}", sse(&events()))),
                    12 => ("200 OK", "text/plain", sse(&events()[..7])),
                    _ => ("200 OK", "text/plain", format!("{{}}\n{}", sse(&events()))),
                };
                let mime = if content_type.is_empty() {
                    String::new()
                } else {
                    format!("Content-Type: {content_type}\r\n")
                };
                write!(socket, "HTTP/1.1 {status}\r\n{mime}Location: http://127.0.0.1:1/\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            });
            let client = Client::builder()
                .no_proxy()
                .redirect(redirect::Policy::none())
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap();
            let mut deltas = Vec::new();
            let result = send_provider_chat(
                client,
                &url,
                json!({"model":"test","input":[],"store":false,"stream":true}),
                WireAuth::ChatGptPlan(if mode == 6 {
                    "x".repeat(32_768)
                } else {
                    "test-token".into()
                }),
                WireProtocol::Responses,
                |s| deltas.push(s.to_owned()),
            )
            .await;
            server.join().unwrap();
            match mode {
                0 | 6..=9 => {
                    assert_eq!(result.unwrap()["text"], "Hello 🌎");
                    assert_eq!(deltas, ["Hello 🌎"]);
                }
                1 | 12 => assert_eq!(result, Err(INCOMPLETE)),
                2 | 10 | 11 | 13 => {
                    assert_eq!(result, Err(FORMAT));
                    assert!(deltas.is_empty());
                }
                3 => assert_eq!(result, Err("CHAT_PLAN_UNAVAILABLE")),
                4 => assert_eq!(result, Err("CHAT_RATE_LIMITED")),
                _ => assert_eq!(result, Err("CHAT_PLAN_LIMIT")),
            }
        }
    }

    #[tokio::test]
    async fn cancellation_preempts_plan_request() {
        let cancellation = ChatCancellation::default();
        cancellation.cancel();
        let result =
            crate::chat::with_cancellation(&cancellation, async { Ok::<_, &'static str>(()) })
                .await;
        assert_eq!(result, Err("CHAT_CANCELLED"));
    }
}
