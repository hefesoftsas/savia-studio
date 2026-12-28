use super::super::WireProtocol;
use super::{
    valid_arguments, valid_id, Agent, MAX_ARGUMENT_BYTES, MAX_CALLS, NAMESPACE, STREAM_INVALID,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};

#[derive(Default)]
struct Call {
    id: String,
    name: String,
    arguments: String,
    item_id: String,
    arguments_done: bool,
    done: bool,
}

const MAX_PREAMBLE_BYTES: usize = 32_768;

#[derive(Default)]
struct PublicMessage {
    id: Option<String>,
    parts: BTreeMap<u64, String>,
    closed: bool,
    final_answer: bool,
}

#[derive(Clone, Copy, PartialEq)]
enum PartMode {
    Added,
    Delta,
    Finished,
}

fn string<'a>(value: &'a Value, key: &str) -> Result<&'a str, &'static str> {
    value.get(key).and_then(Value::as_str).ok_or(STREAM_INVALID)
}

fn index(value: &Value, key: &str) -> Result<u64, &'static str> {
    value.get(key).and_then(Value::as_u64).ok_or(STREAM_INVALID)
}

fn append(target: &mut String, part: &str, max: usize) -> Result<(), &'static str> {
    if target.len().saturating_add(part.len()) > max {
        return Err(STREAM_INVALID);
    }
    target.push_str(part);
    Ok(())
}

fn count(value: &Value, key: &str) -> Result<Option<u64>, &'static str> {
    match value.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_u64()
            .filter(|n| *n <= 9_007_199_254_740_991)
            .map(Some)
            .ok_or(STREAM_INVALID),
    }
}

fn usage(value: &Value, input: &str, output: &str) -> Result<Option<Value>, &'static str> {
    match (count(value, input)?, count(value, output)?) {
        (Some(prompt), Some(completion)) => Ok(Some(
            json!({"promptTokens":prompt,"completionTokens":completion}),
        )),
        _ => Ok(None),
    }
}

/// Observes the SSE stream before the ordinary text parser. Once a tool call
/// starts, the rest of the stream is consumed here through its terminal event.
pub(crate) struct ToolStream {
    protocol: WireProtocol,
    agent: Agent,
    calls: BTreeMap<u64, Call>,
    tool_mode: bool,
    preamble_valid: bool,
    preamble_bytes: usize,
    last_public_part: Option<(u64, u64)>,
    public_messages: BTreeMap<u64, PublicMessage>,
    prior_block: Option<(u64, String)>,
    complete: bool,
    finish: bool,
    started: bool,
    active: Option<u64>,
    next_block: u64,
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    usage: Option<Value>,
    sequence: Option<u64>,
    replay: Vec<Value>,
}

impl ToolStream {
    pub(crate) fn new(protocol: WireProtocol, agent: &Value) -> Result<Self, &'static str> {
        Ok(Self {
            protocol,
            agent: Agent::parse(agent)?,
            calls: BTreeMap::new(),
            tool_mode: false,
            preamble_valid: true,
            preamble_bytes: 0,
            last_public_part: None,
            public_messages: BTreeMap::new(),
            prior_block: None,
            complete: false,
            finish: false,
            started: false,
            active: None,
            next_block: 0,
            input_tokens: None,
            output_tokens: None,
            usage: None,
            sequence: None,
            replay: Vec::new(),
        })
    }

    fn begin(&mut self) -> Result<(), &'static str> {
        if !self.preamble_valid
            || self
                .public_messages
                .values()
                .any(|message| !message.closed || message.final_answer)
            || self.prior_block.is_some()
            || self.finish
            || self.agent.tools.is_empty()
            || self.agent.steps.len() >= super::MAX_STEPS
        {
            return Err(STREAM_INVALID);
        }
        self.tool_mode = true;
        Ok(())
    }

    fn note_text(&mut self, length: usize) {
        self.preamble_bytes = self.preamble_bytes.saturating_add(length);
        if self.preamble_bytes > MAX_PREAMBLE_BYTES {
            self.preamble_valid = false;
            self.public_messages.clear();
        }
    }

    fn add_call(&mut self, index: u64, call: Call) -> Result<(), &'static str> {
        if self.calls.len() >= MAX_CALLS || self.calls.contains_key(&index) {
            return Err(STREAM_INVALID);
        }
        self.calls.insert(index, call);
        Ok(())
    }

    fn validated_calls(&self) -> Result<Vec<Value>, &'static str> {
        if self.calls.is_empty() || self.calls.len() > MAX_CALLS {
            return Err(STREAM_INVALID);
        }
        let mut ids: HashSet<&str> = self.agent.used_ids.iter().map(String::as_str).collect();
        let mut result = Vec::new();
        for call in self.calls.values() {
            if !call.done
                || !valid_id(&call.id)
                || !ids.insert(&call.id)
                || !self.agent.tools.iter().any(|tool| tool == &call.name)
            {
                return Err(STREAM_INVALID);
            }
            let args: Value = serde_json::from_str(&call.arguments).map_err(|_| STREAM_INVALID)?;
            if !valid_arguments(&call.name, &args) {
                return Err(STREAM_INVALID);
            }
            result.push(json!({"id":call.id,"name":call.name,"arguments":args}));
        }
        Ok(result)
    }

    fn finish_calls(&mut self) -> Result<(), &'static str> {
        self.validated_calls()?;
        self.complete = true;
        Ok(())
    }

    /// Returns true when the event belongs to the tool response and must be
    /// skipped by the ordinary parser. The caller checks output() after each
    /// consumed event. [DONE] is part of the Chat Completions protocol.
    pub(crate) fn event(&mut self, data: &[u8]) -> Result<bool, &'static str> {
        if self.complete {
            return Err(STREAM_INVALID);
        }
        if self.protocol == WireProtocol::Chat && data == b"[DONE]" {
            if !self.tool_mode {
                return Ok(false);
            }
            if !self.finish {
                return Err(STREAM_INVALID);
            }
            self.finish_calls()?;
            return Ok(true);
        }
        let event: Value = serde_json::from_slice(data).map_err(|_| STREAM_INVALID)?;
        match self.protocol {
            WireProtocol::Chat => self.chat_event(&event),
            WireProtocol::Anthropic => self.anthropic_event(&event),
            WireProtocol::Responses => self.responses_event(&event),
        }
    }

    fn chat_event(&mut self, event: &Value) -> Result<bool, &'static str> {
        let choices = event
            .get("choices")
            .and_then(Value::as_array)
            .ok_or(STREAM_INVALID)?;
        if let Some(u) = event.get("usage").filter(|u| !u.is_null()) {
            self.usage = usage(u, "prompt_tokens", "completion_tokens")?;
        }
        if choices.is_empty() {
            if event.get("usage").is_none_or(Value::is_null) {
                return Err(STREAM_INVALID);
            }
            return Ok(self.tool_mode);
        }
        if choices.len() != 1 || index(&choices[0], "index")? != 0 {
            return Err(STREAM_INVALID);
        }
        if self.finish {
            return Err(STREAM_INVALID);
        }
        let choice = &choices[0];
        let delta = choice
            .get("delta")
            .filter(|v| v.is_object())
            .ok_or(STREAM_INVALID)?;
        if delta
            .get("role")
            .is_some_and(|v| !v.is_null() && v != "assistant")
        {
            return Err(STREAM_INVALID);
        }
        if delta.get("function_call").is_some_and(|v| !v.is_null()) {
            return Err(STREAM_INVALID);
        }
        if delta.get("refusal").is_some_and(|v| !v.is_null()) {
            return Err(STREAM_INVALID);
        }
        if let Some(content) = delta.get("content").filter(|v| !v.is_null()) {
            let content = content.as_str().ok_or(STREAM_INVALID)?;
            if !content.is_empty() {
                if self.tool_mode
                    || delta
                        .get("tool_calls")
                        .and_then(Value::as_array)
                        .is_some_and(|calls| !calls.is_empty())
                {
                    return Err(STREAM_INVALID);
                }
                self.note_text(content.len());
            }
        }
        if let Some(tool_calls) = delta.get("tool_calls").filter(|v| !v.is_null()) {
            let tool_calls = tool_calls.as_array().ok_or(STREAM_INVALID)?;
            if !tool_calls.is_empty() {
                self.begin()?;
            }
            for fragment in tool_calls {
                if self.finish {
                    return Err(STREAM_INVALID);
                }
                let i = index(fragment, "index")?;
                if i >= MAX_CALLS as u64 {
                    return Err(STREAM_INVALID);
                }
                if fragment
                    .get("type")
                    .is_some_and(|v| !v.is_null() && v != "function")
                {
                    return Err(STREAM_INVALID);
                }
                if !self.calls.contains_key(&i) {
                    self.add_call(i, Call::default())?;
                }
                let call = self.calls.get_mut(&i).ok_or(STREAM_INVALID)?;
                if let Some(id) = fragment.get("id").filter(|v| !v.is_null()) {
                    let id = id.as_str().ok_or(STREAM_INVALID)?;
                    if !call.id.is_empty() && call.id != id {
                        return Err(STREAM_INVALID);
                    }
                    if !valid_id(id) {
                        return Err(STREAM_INVALID);
                    }
                    call.id = id.to_owned();
                }
                if let Some(function) = fragment.get("function").filter(|v| !v.is_null()) {
                    if let Some(name) = function.get("name").filter(|v| !v.is_null()) {
                        append(&mut call.name, name.as_str().ok_or(STREAM_INVALID)?, 64)?;
                    }
                    if let Some(args) = function.get("arguments").filter(|v| !v.is_null()) {
                        append(
                            &mut call.arguments,
                            args.as_str().ok_or(STREAM_INVALID)?,
                            MAX_ARGUMENT_BYTES,
                        )?;
                    }
                }
            }
        }
        if let Some(reason) = choice.get("finish_reason").filter(|v| !v.is_null()) {
            if self.tool_mode {
                if self.finish || reason != "tool_calls" {
                    return Err(STREAM_INVALID);
                }
                for call in self.calls.values_mut() {
                    call.done = true;
                }
                self.validated_calls()?;
                self.finish = true;
            } else if reason == "tool_calls" {
                return Err(STREAM_INVALID);
            } else {
                self.finish = true;
            }
        }
        Ok(self.tool_mode)
    }

    fn anthropic_event(&mut self, event: &Value) -> Result<bool, &'static str> {
        let kind = string(event, "type")?;
        match kind {
            "message_start" => {
                if self.started {
                    return Err(STREAM_INVALID);
                }
                let message = event.get("message").ok_or(STREAM_INVALID)?;
                if string(message, "role")? != "assistant" {
                    return Err(STREAM_INVALID);
                }
                if let Some(u) = message.get("usage") {
                    self.input_tokens = count(u, "input_tokens")?;
                    if let Some(ref mut input) = self.input_tokens {
                        let creation = count(u, "cache_creation_input_tokens")?.unwrap_or(0);
                        let read = count(u, "cache_read_input_tokens")?.unwrap_or(0);
                        *input = input
                            .checked_add(creation)
                            .and_then(|n| n.checked_add(read))
                            .filter(|n| *n <= 9_007_199_254_740_991)
                            .ok_or(STREAM_INVALID)?;
                    }
                    self.output_tokens = count(u, "output_tokens")?;
                }
                self.started = true;
            }
            "content_block_start" => {
                let i = index(event, "index")?;
                let block = event.get("content_block").ok_or(STREAM_INVALID)?;
                if !self.started
                    || self.finish
                    || self.active.is_some()
                    || self.prior_block.is_some()
                    || i != self.next_block
                {
                    return Err(STREAM_INVALID);
                }
                match string(block, "type")? {
                    "tool_use" => {
                        if !self.started {
                            return Err(STREAM_INVALID);
                        }
                        self.begin()?;
                        if self.active.is_some() || i != self.next_block {
                            return Err(STREAM_INVALID);
                        }
                        let id = string(block, "id")?;
                        let name = string(block, "name")?;
                        if !valid_id(id) || !self.agent.tools.iter().any(|t| t == name) {
                            return Err(STREAM_INVALID);
                        }
                        let input = block
                            .get("input")
                            .filter(|v| v.is_object())
                            .ok_or(STREAM_INVALID)?;
                        let arguments = if input.as_object().is_some_and(|o| o.is_empty()) {
                            String::new()
                        } else {
                            input.to_string()
                        };
                        self.add_call(
                            i,
                            Call {
                                id: id.to_owned(),
                                name: name.to_owned(),
                                arguments,
                                ..Default::default()
                            },
                        )?;
                        self.active = Some(i);
                    }
                    "text" => {
                        let text = string(block, "text")?;
                        if self.tool_mode {
                            return Err(STREAM_INVALID);
                        }
                        self.note_text(text.len());
                        self.prior_block = Some((i, "text".into()));
                    }
                    kind @ ("thinking" | "redacted_thinking") if !self.tool_mode => {
                        self.prior_block = Some((i, kind.to_owned()));
                    }
                    _ => return Err(STREAM_INVALID),
                }
            }
            "content_block_delta" => {
                let i = index(event, "index")?;
                let delta = event.get("delta").ok_or(STREAM_INVALID)?;
                match string(delta, "type")? {
                    "input_json_delta" => {
                        if !self.tool_mode || self.active != Some(i) {
                            return Err(STREAM_INVALID);
                        }
                        let call = self.calls.get_mut(&i).ok_or(STREAM_INVALID)?;
                        append(
                            &mut call.arguments,
                            string(delta, "partial_json")?,
                            MAX_ARGUMENT_BYTES,
                        )?;
                    }
                    "text_delta" => {
                        let text = string(delta, "text")?;
                        if self.tool_mode
                            || !self
                                .prior_block
                                .as_ref()
                                .is_some_and(|(index, kind)| *index == i && kind == "text")
                        {
                            return Err(STREAM_INVALID);
                        }
                        self.note_text(text.len());
                    }
                    kind @ ("thinking_delta" | "signature_delta" | "citations_delta")
                        if !self.tool_mode =>
                    {
                        let valid = self.prior_block.as_ref().is_some_and(|(index, block)| {
                            *index == i
                                && if kind == "citations_delta" {
                                    block == "text"
                                } else {
                                    block == "thinking"
                                }
                        });
                        if !valid {
                            return Err(STREAM_INVALID);
                        }
                    }
                    _ => return Err(STREAM_INVALID),
                }
            }
            "content_block_stop" => {
                let i = index(event, "index")?;
                if i != self.next_block {
                    return Err(STREAM_INVALID);
                }
                if self.tool_mode {
                    if self.active != Some(i) {
                        return Err(STREAM_INVALID);
                    }
                    let call = self.calls.get_mut(&i).ok_or(STREAM_INVALID)?;
                    if call.arguments.is_empty() {
                        call.arguments = "{}".into();
                    }
                    call.done = true;
                    self.active = None;
                } else if self.prior_block.take().is_none_or(|(index, _)| index != i) {
                    return Err(STREAM_INVALID);
                }
                self.next_block = self.next_block.checked_add(1).ok_or(STREAM_INVALID)?;
            }
            "message_delta" => {
                if let Some(u) = event.get("usage") {
                    if let Some(n) = count(u, "output_tokens")? {
                        self.output_tokens = Some(n);
                    }
                }
                if self.tool_mode {
                    if self.active.is_some()
                        || self.finish
                        || event.get("delta").and_then(|d| d.get("stop_reason"))
                            != Some(&json!("tool_use"))
                    {
                        return Err(STREAM_INVALID);
                    }
                    self.validated_calls()?;
                    self.finish = true;
                } else {
                    self.finish = true;
                }
            }
            "message_stop" if self.tool_mode => {
                if !self.finish || self.active.is_some() {
                    return Err(STREAM_INVALID);
                }
                self.usage = match (self.input_tokens, self.output_tokens) {
                    (Some(p), Some(c)) => Some(json!({"promptTokens":p,"completionTokens":c})),
                    _ => None,
                };
                self.finish_calls()?;
            }
            "ping" | "message_stop" | "error" if !self.tool_mode => (),
            "ping" if self.tool_mode => (),
            "error" => return Ok(false), // Let the normal parser sanitize upstream errors.
            _ => return Err(STREAM_INVALID),
        }
        Ok(self.tool_mode)
    }

    fn public_item(
        &mut self,
        i: u64,
        id: Option<&str>,
    ) -> Result<Option<&mut PublicMessage>, &'static str> {
        if i > 4096 || id.is_some_and(|id| id.is_empty() || id.len() > 512) {
            return Err(STREAM_INVALID);
        }
        if !self.preamble_valid {
            return Ok(None);
        }
        if self.public_messages.len() >= 16 && !self.public_messages.contains_key(&i) {
            self.preamble_valid = false;
            self.public_messages.clear();
            return Ok(None);
        }
        let item = self.public_messages.entry(i).or_default();
        if item.closed || id.is_some_and(|id| item.id.as_deref().is_some_and(|old| old != id)) {
            return Err(STREAM_INVALID);
        }
        if item.id.is_none() {
            item.id = id.map(str::to_owned);
        }
        Ok(Some(item))
    }

    fn public_part(
        &mut self,
        i: u64,
        id: Option<&str>,
        part: u64,
        text: &str,
        mode: PartMode,
    ) -> Result<(), &'static str> {
        if part > 4096 {
            return Err(STREAM_INVALID);
        }
        let mut added = 0;
        if let Some(item) = self.public_item(i, id)? {
            if item.parts.len() >= 32 && !item.parts.contains_key(&part) {
                self.preamble_valid = false;
                self.public_messages.clear();
                return Ok(());
            }
            let exists = item.parts.contains_key(&part);
            if mode == PartMode::Added && exists {
                return Err(STREAM_INVALID);
            }
            let stored = item.parts.entry(part).or_default();
            if mode == PartMode::Finished && !stored.is_empty() {
                if stored != text {
                    return Err(STREAM_INVALID);
                }
            } else {
                stored.push_str(text);
                added = text.len();
            }
        }
        if added > 0 {
            let key = (i, part);
            if self.last_public_part.is_some_and(|previous| key < previous) {
                self.preamble_valid = false;
                self.public_messages.clear();
            }
            self.last_public_part = Some(key);
            self.note_text(added);
        }
        Ok(())
    }

    fn public_part_event(
        &mut self,
        event: &Value,
        text: &str,
        mode: PartMode,
    ) -> Result<(), &'static str> {
        let i = index(event, "output_index")?;
        let part = index(event, "content_index")?;
        let id = event
            .get("item_id")
            .map(|_| string(event, "item_id"))
            .transpose()?;
        self.public_part(i, id, part, text, mode)
    }

    fn public_message_done(&mut self, i: u64, value: &Value) -> Result<(), &'static str> {
        if string(value, "role")? != "assistant" {
            return Err(STREAM_INVALID);
        }
        let id = value.get("id").map(|_| string(value, "id")).transpose()?;
        if value
            .get("status")
            .is_some_and(|v| !v.is_null() && v != "completed")
        {
            return Err(STREAM_INVALID);
        }
        if let Some(content) = value.get("content") {
            let parts = content.as_array().ok_or(STREAM_INVALID)?;
            for (part_index, part) in parts.iter().enumerate() {
                if string(part, "type")? != "output_text" {
                    return Err(STREAM_INVALID);
                }
                self.public_part(
                    i,
                    id,
                    part_index as u64,
                    string(part, "text")?,
                    PartMode::Finished,
                )?;
            }
            if self
                .public_messages
                .get(&i)
                .is_some_and(|item| item.parts.len() != parts.len())
            {
                return Err(STREAM_INVALID);
            }
        }
        if let Some(item) = self.public_item(i, id)? {
            item.final_answer |= value
                .get("phase")
                .is_some_and(|phase| !phase.is_null() && phase != "commentary");
            item.closed = true;
        }
        Ok(())
    }

    fn check_public_message(&self, i: u64, value: &Value) -> Result<(), &'static str> {
        let item = self.public_messages.get(&i).ok_or(STREAM_INVALID)?;
        if !item.closed
            || item.final_answer
            || string(value, "role")? != "assistant"
            || value
                .get("phase")
                .is_some_and(|phase| !phase.is_null() && phase != "commentary")
            || value
                .get("status")
                .is_some_and(|v| !v.is_null() && v != "completed")
        {
            return Err(STREAM_INVALID);
        }
        if let Some(id) = value.get("id") {
            let id = id.as_str().ok_or(STREAM_INVALID)?;
            if item.id.as_deref().is_some_and(|old| old != id) {
                return Err(STREAM_INVALID);
            }
        }
        let parts = value
            .get("content")
            .and_then(Value::as_array)
            .ok_or(STREAM_INVALID)?;
        if parts.len() != item.parts.len() {
            return Err(STREAM_INVALID);
        }
        for (part_index, part) in parts.iter().enumerate() {
            if string(part, "type")? != "output_text"
                || item.parts.get(&(part_index as u64)).map(String::as_str)
                    != Some(string(part, "text")?)
            {
                return Err(STREAM_INVALID);
            }
        }
        Ok(())
    }

    fn response_function(item: &Value) -> Result<Call, &'static str> {
        if string(item, "type")? != "function_call"
            || item
                .get("namespace")
                .is_some_and(|v| !v.is_null() && v != NAMESPACE)
            || item.get("caller").is_some_and(|v| {
                !v.is_null() && v.get("type").and_then(Value::as_str) != Some("direct")
            })
        {
            return Err(STREAM_INVALID);
        }
        let id = string(item, "call_id")?;
        let item_id = string(item, "id")?;
        let name = string(item, "name")?;
        let arguments = string(item, "arguments")?;
        if !valid_id(id)
            || !valid_id(item_id)
            || name.len() > 64
            || arguments.len() > MAX_ARGUMENT_BYTES
        {
            return Err(STREAM_INVALID);
        }
        Ok(Call {
            id: id.to_owned(),
            item_id: item_id.to_owned(),
            name: name.to_owned(),
            arguments: arguments.to_owned(),
            ..Default::default()
        })
    }

    fn response_call_mut(&mut self, event: &Value) -> Result<&mut Call, &'static str> {
        let i = index(event, "output_index")?;
        let id = string(event, "item_id")?;
        let call = self.calls.get_mut(&i).ok_or(STREAM_INVALID)?;
        if call.item_id != id || call.done {
            return Err(STREAM_INVALID);
        }
        Ok(call)
    }

    fn responses_event(&mut self, event: &Value) -> Result<bool, &'static str> {
        let kind = string(event, "type")?;
        // Upstream errors must reach the ordinary parser's sanitized error mapping.
        if matches!(kind, "error" | "response.failed" | "response.incomplete") {
            return Ok(false);
        }
        if event.get("sequence_number").is_some() {
            let sequence = index(event, "sequence_number")?;
            if self.sequence.is_some_and(|n| sequence <= n) {
                return Err(STREAM_INVALID);
            }
            self.sequence = Some(sequence);
        }
        match kind {
            "response.output_item.added" => {
                let item = event.get("item").ok_or(STREAM_INVALID)?;
                match string(item, "type")? {
                    "function_call" => {
                        self.begin()?;
                        let i = index(event, "output_index")?;
                        let call = Self::response_function(item)?;
                        if !self.agent.tools.iter().any(|name| name == &call.name) {
                            return Err(STREAM_INVALID);
                        }
                        self.add_call(i, call)?;
                    }
                    "reasoning" if self.tool_mode => {
                        if !valid_id(string(item, "id")?) {
                            return Err(STREAM_INVALID);
                        }
                    }
                    "message" if !self.tool_mode => {
                        if string(item, "role")? != "assistant" {
                            return Err(STREAM_INVALID);
                        }
                        let i = index(event, "output_index")?;
                        if self.public_messages.contains_key(&i) {
                            return Err(STREAM_INVALID);
                        }
                        let id = item.get("id").map(|_| string(item, "id")).transpose()?;
                        if let Some(message) = self.public_item(i, id)? {
                            message.final_answer = item
                                .get("phase")
                                .is_some_and(|phase| !phase.is_null() && phase != "commentary");
                        }
                    }
                    _ if self.tool_mode => return Err(STREAM_INVALID),
                    _ => (),
                }
            }
            "response.function_call_arguments.delta" => {
                if !self.tool_mode {
                    return Err(STREAM_INVALID);
                }
                let call = self.response_call_mut(event)?;
                if call.arguments_done {
                    return Err(STREAM_INVALID);
                }
                append(
                    &mut call.arguments,
                    string(event, "delta")?,
                    MAX_ARGUMENT_BYTES,
                )?;
            }
            "response.function_call_arguments.done" => {
                if !self.tool_mode {
                    return Err(STREAM_INVALID);
                }
                let call = self.response_call_mut(event)?;
                if call.arguments_done || call.arguments != string(event, "arguments")? {
                    return Err(STREAM_INVALID);
                }
                call.arguments_done = true;
            }
            "response.output_item.done" if self.tool_mode => {
                let i = index(event, "output_index")?;
                let item = event.get("item").ok_or(STREAM_INVALID)?;
                match string(item, "type")? {
                    "function_call" => {
                        let finished = Self::response_function(item)?;
                        if item
                            .get("status")
                            .is_some_and(|v| !v.is_null() && v != "completed")
                        {
                            return Err(STREAM_INVALID);
                        }
                        let call = self.calls.get_mut(&i).ok_or(STREAM_INVALID)?;
                        if call.done
                            || call.id != finished.id
                            || call.item_id != finished.item_id
                            || call.name != finished.name
                            || call.arguments != finished.arguments
                        {
                            return Err(STREAM_INVALID);
                        }
                        call.done = true;
                    }
                    "reasoning" if !self.calls.contains_key(&i) => (),
                    _ => return Err(STREAM_INVALID),
                }
            }
            "response.output_item.done" => {
                let item = event.get("item").ok_or(STREAM_INVALID)?;
                if string(item, "type")? == "message" {
                    self.public_message_done(index(event, "output_index")?, item)?;
                }
            }
            "response.output_text.delta" => {
                let text = string(event, "delta")?;
                if self.tool_mode {
                    return Err(STREAM_INVALID);
                }
                self.public_part_event(event, text, PartMode::Delta)?;
            }
            "response.output_text.done" => {
                if self.tool_mode {
                    return Err(STREAM_INVALID);
                }
                self.public_part_event(event, string(event, "text")?, PartMode::Finished)?;
            }
            "response.content_part.added" | "response.content_part.done" => {
                let part = event.get("part").ok_or(STREAM_INVALID)?;
                match string(part, "type")? {
                    "reasoning_text" => (),
                    "output_text" if !self.tool_mode => {
                        let mode = if kind == "response.content_part.added" {
                            PartMode::Added
                        } else {
                            PartMode::Finished
                        };
                        let text = if mode == PartMode::Added {
                            part.get("text")
                                .map(|_| string(part, "text"))
                                .transpose()?
                                .unwrap_or("")
                        } else {
                            string(part, "text")?
                        };
                        self.public_part_event(event, text, mode)?;
                    }
                    _ => return Err(STREAM_INVALID),
                }
            }
            "response.completed" if self.tool_mode => {
                let response = event.get("response").ok_or(STREAM_INVALID)?;
                if string(response, "status")? != "completed"
                    || response.get("error").is_some_and(|v| !v.is_null())
                    || response
                        .get("incomplete_details")
                        .is_some_and(|v| !v.is_null())
                {
                    return Err(STREAM_INVALID);
                }
                let output = response
                    .get("output")
                    .and_then(Value::as_array)
                    .ok_or(STREAM_INVALID)?;
                if output.len() > MAX_CALLS + 32 {
                    return Err(STREAM_INVALID);
                }
                let mut seen_calls = 0usize;
                let mut omitted_messages = 0usize;
                let mut replay_ids = HashSet::new();
                let mut replay_bytes = 0usize;
                for (i, item) in output.iter().enumerate() {
                    match string(item, "type")? {
                        "function_call" => {
                            let finished = Self::response_function(item)?;
                            let call = self.calls.get(&(i as u64)).ok_or(STREAM_INVALID)?;
                            if !call.done
                                || call.id != finished.id
                                || call.item_id != finished.item_id
                                || call.name != finished.name
                                || call.arguments != finished.arguments
                                || item
                                    .get("status")
                                    .is_some_and(|v| !v.is_null() && v != "completed")
                            {
                                return Err(STREAM_INVALID);
                            }
                            seen_calls += 1;
                        }
                        "reasoning" => {
                            if item
                                .get("status")
                                .is_some_and(|v| !v.is_null() && v != "completed")
                            {
                                return Err(STREAM_INVALID);
                            }
                            let id = string(item, "id")?;
                            let encrypted = string(item, "encrypted_content")?;
                            if !valid_id(id)
                                || !replay_ids.insert(id)
                                || encrypted.is_empty()
                                || encrypted.len() > 65_536
                                || !encrypted.bytes().all(|b| b.is_ascii_graphic())
                            {
                                return Err(STREAM_INVALID);
                            }
                            replay_bytes = replay_bytes
                                .checked_add(encrypted.len())
                                .ok_or(STREAM_INVALID)?;
                            if replay_bytes > 262_144 {
                                return Err(STREAM_INVALID);
                            }
                            // Public commentary has already been streamed. It is omitted
                            // from continuation input, so compress its output positions.
                            let replay_index =
                                i.checked_sub(omitted_messages).ok_or(STREAM_INVALID)?;
                            self.replay.push(json!({"type":"reasoning","id":id,"summary":[],"encrypted_content":encrypted,"output_index":replay_index}));
                        }
                        "message" => {
                            self.check_public_message(i as u64, item)?;
                            omitted_messages += 1;
                        }
                        _ => return Err(STREAM_INVALID),
                    }
                }
                if seen_calls != self.calls.len() || omitted_messages != self.public_messages.len()
                {
                    return Err(STREAM_INVALID);
                }
                if let Some(u) = response.get("usage").filter(|v| !v.is_null()) {
                    self.usage = usage(u, "input_tokens", "output_tokens")?;
                }
                self.finish_calls()?;
            }
            kind if self.tool_mode
                && !(kind.starts_with("response.reasoning_")
                    || matches!(
                        kind,
                        "response.created"
                            | "response.in_progress"
                            | "response.queued"
                            | "response.compaction.compacting"
                            | "response.metadata"
                            | "response.keep_alive"
                            | "response.rate_limits.updated"
                            | "rate_limits.updated"
                            | "codex.rate_limits"
                            | "ping"
                            | "keepalive"
                    )) =>
            {
                return Err(STREAM_INVALID);
            }
            _ => (),
        }
        Ok(self.tool_mode)
    }

    /// Only a fully completed and validated tool response can release calls.
    pub(crate) fn output(&self) -> Result<Option<Value>, &'static str> {
        if !self.complete {
            return Ok(None);
        }
        let calls = self.validated_calls()?;
        let mut result = json!({"text":"","finishReason":"toolCalls","calls":calls});
        if let Some(usage) = &self.usage {
            result["usage"] = usage.clone();
        }
        Ok(Some(result))
    }

    /// Opaque reasoning is available exclusively to the native continuation store.
    pub(crate) fn replay(&self) -> Value {
        if self.complete && self.protocol == WireProtocol::Responses {
            Value::Array(self.replay.clone())
        } else {
            json!([])
        }
    }
}
