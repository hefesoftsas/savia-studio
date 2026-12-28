use super::WireProtocol;
use serde_json::{json, Value};
use std::collections::HashSet;

mod stream;
pub(super) use stream::ToolStream;

const INVALID: &str = "CHAT_AGENT_INVALID";
const STREAM_INVALID: &str = "CHAT_AGENT_INVALID_RESPONSE";
const NAMESPACE: &str = "savia";
const MAX_STEPS: usize = 5;
const MAX_CALLS: usize = 4;
const MAX_ARGUMENT_BYTES: usize = 8_192;
const MAX_RESULT_BYTES: usize = 32_768;
const MAX_RESULTS_BYTES: usize = 131_072;

fn exact_keys(value: &Value, keys: &[&str]) -> bool {
    value.as_object().is_some_and(|object| {
        object.len() == keys.len() && keys.iter().all(|key| object.contains_key(*key))
    })
}

fn valid_name(name: &str) -> bool {
    matches!(
        name,
        "calculator" | "clock" | "search_text" | "plan" | "read_skill"
    )
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.:".contains(&b))
}

fn bounded_string(value: &Value, max: usize) -> bool {
    value
        .as_str()
        .is_some_and(|s| !s.trim().is_empty() && s.len() <= max && !s.contains('\0'))
}

fn valid_arguments(name: &str, args: &Value) -> bool {
    if serde_json::to_vec(args).map_or(true, |v| v.len() > MAX_ARGUMENT_BYTES) {
        return false;
    }
    match name {
        "calculator" => {
            exact_keys(args, &["expression"]) && bounded_string(&args["expression"], 512)
        }
        "clock" => exact_keys(args, &[]),
        "search_text" => exact_keys(args, &["query"]) && bounded_string(&args["query"], 1024),
        "read_skill" => exact_keys(args, &["name"]) && bounded_string(&args["name"], 128),
        "plan" => {
            exact_keys(args, &["items"])
                && args["items"].as_array().is_some_and(|items| {
                    (1..=16).contains(&items.len())
                        && items.iter().all(|item| bounded_string(item, 256))
                })
        }
        _ => false,
    }
}

fn definition(name: &str) -> (&'static str, Value) {
    let (description, key, property) = match name {
        "calculator" => (
            "Evaluate a bounded arithmetic expression.",
            "expression",
            json!({"type":"string"}),
        ),
        "clock" => {
            return (
                "Read the current local date and time.",
                json!({"type":"object","properties":{},"required":[],"additionalProperties":false}),
            )
        }
        "search_text" => (
            "Search the text supplied in this conversation.",
            "query",
            json!({"type":"string"}),
        ),
        "plan" => (
            "Record a short ordered plan.",
            "items",
            json!({"type":"array","items":{"type":"string"}}),
        ),
        "read_skill" => (
            "Read an enabled skill by name.",
            "name",
            json!({"type":"string"}),
        ),
        _ => unreachable!("validated tool name"),
    };
    let mut properties = serde_json::Map::new();
    properties.insert(key.to_owned(), property);
    (
        description,
        json!({"type":"object","properties":properties,"required":[key],"additionalProperties":false}),
    )
}

struct Agent {
    tools: Vec<String>,
    steps: Vec<Value>,
    used_ids: HashSet<String>,
}

impl Agent {
    fn parse(value: &Value) -> Result<Self, &'static str> {
        if !exact_keys(value, &["tools", "steps"]) {
            return Err(INVALID);
        }
        let tools = value["tools"].as_array().ok_or(INVALID)?;
        let steps = value["steps"].as_array().ok_or(INVALID)?;
        if tools.len() > 5 || steps.len() > MAX_STEPS {
            return Err(INVALID);
        }
        let mut names = Vec::new();
        for tool in tools {
            let name = tool
                .as_str()
                .filter(|name| valid_name(name))
                .ok_or(INVALID)?;
            if names.iter().any(|n| n == name) {
                return Err(INVALID);
            }
            names.push(name.to_owned());
        }
        let mut used_ids = HashSet::new();
        let mut total_results = 0usize;
        for step in steps {
            if !exact_keys(step, &["calls", "results"]) {
                return Err(INVALID);
            }
            let calls = step["calls"].as_array().ok_or(INVALID)?;
            let results = step["results"].as_array().ok_or(INVALID)?;
            if !(1..=MAX_CALLS).contains(&calls.len()) || results.len() != calls.len() {
                return Err(INVALID);
            }
            let mut step_ids = HashSet::new();
            for call in calls {
                if !exact_keys(call, &["id", "name", "arguments"]) {
                    return Err(INVALID);
                }
                let id = call["id"]
                    .as_str()
                    .filter(|id| valid_id(id))
                    .ok_or(INVALID)?;
                let name = call["name"].as_str().ok_or(INVALID)?;
                if !names.iter().any(|n| n == name)
                    || !valid_arguments(name, &call["arguments"])
                    || !used_ids.insert(id.to_owned())
                {
                    return Err(INVALID);
                }
                step_ids.insert(id.to_owned());
            }
            for result in results {
                if !exact_keys(result, &["id", "text", "isError"])
                    || !result["isError"].is_boolean()
                {
                    return Err(INVALID);
                }
                let id = result["id"].as_str().ok_or(INVALID)?;
                if !step_ids.remove(id) {
                    return Err(INVALID);
                }
                let text = result["text"]
                    .as_str()
                    .filter(|s| s.len() <= MAX_RESULT_BYTES && !s.contains('\0'))
                    .ok_or(INVALID)?;
                total_results = total_results.checked_add(text.len()).ok_or(INVALID)?;
                if total_results > MAX_RESULTS_BYTES {
                    return Err(INVALID);
                }
            }
        }
        Ok(Self {
            tools: names,
            steps: steps.clone(),
            used_ids,
        })
    }
}

/// Add only native-defined tools and validated, completed traces to a translated request.
pub(super) fn prepare(
    body: &mut Value,
    protocol: WireProtocol,
    agent: &Value,
    replays: &[Value],
) -> Result<(), &'static str> {
    let agent = Agent::parse(agent)?;
    if (protocol == WireProtocol::Responses && replays.len() != agent.steps.len())
        || (protocol != WireProtocol::Responses && !replays.is_empty())
    {
        return Err(INVALID);
    }
    let mut replay_bytes = 0usize;
    for (step_index, replay) in replays.iter().enumerate() {
        let items = replay
            .as_array()
            .filter(|items| items.len() <= 16)
            .ok_or(INVALID)?;
        let mut ids = HashSet::new();
        let mut previous_index = None;
        let output_len = agent.steps[step_index]["calls"]
            .as_array()
            .ok_or(INVALID)?
            .len()
            + items.len();
        for item in items {
            if !exact_keys(
                item,
                &["type", "id", "summary", "encrypted_content", "output_index"],
            ) || item["type"] != "reasoning"
                || item["summary"] != json!([])
                || !item["id"]
                    .as_str()
                    .is_some_and(|id| valid_id(id) && ids.insert(id))
            {
                return Err(INVALID);
            }
            let index = item["output_index"].as_u64().ok_or(INVALID)?;
            if index >= output_len as u64
                || previous_index.is_some_and(|previous| index <= previous)
            {
                return Err(INVALID);
            }
            previous_index = Some(index);
            let encrypted = item["encrypted_content"]
                .as_str()
                .filter(|s| {
                    !s.is_empty() && s.len() <= 65_536 && s.bytes().all(|b| b.is_ascii_graphic())
                })
                .ok_or(INVALID)?;
            replay_bytes = replay_bytes.checked_add(encrypted.len()).ok_or(INVALID)?;
            if replay_bytes > 262_144 {
                return Err(INVALID);
            }
        }
    }
    let object = body.as_object_mut().ok_or(INVALID)?;
    if ["tools", "tool_choice", "functions", "function_call"]
        .iter()
        .any(|key| object.contains_key(*key))
    {
        return Err(INVALID);
    }
    let field = if protocol == WireProtocol::Responses {
        "input"
    } else {
        "messages"
    };
    let messages = object
        .get_mut(field)
        .and_then(Value::as_array_mut)
        .ok_or(INVALID)?;
    for (step_index, step) in agent.steps.iter().enumerate() {
        let calls = step["calls"].as_array().ok_or(INVALID)?;
        let results = step["results"].as_array().ok_or(INVALID)?;
        match protocol {
            WireProtocol::Chat => {
                let calls: Vec<_> = calls.iter().map(|c| json!({"id":c["id"],"type":"function","function":{"name":c["name"],"arguments":c["arguments"].to_string()}})).collect();
                messages.push(json!({"role":"assistant","content":null,"tool_calls":calls}));
                for r in results {
                    messages.push(json!({"role":"tool","tool_call_id":r["id"],"content":json!({"text":r["text"],"isError":r["isError"]}).to_string()}));
                }
            }
            WireProtocol::Anthropic => {
                let calls: Vec<_> = calls.iter().map(|c| json!({"type":"tool_use","id":c["id"],"name":c["name"],"input":c["arguments"]})).collect();
                messages.push(json!({"role":"assistant","content":calls}));
                let results: Vec<_> = results.iter().map(|r| json!({"type":"tool_result","tool_use_id":r["id"],"content":r["text"],"is_error":r["isError"]})).collect();
                messages.push(json!({"role":"user","content":results}));
            }
            WireProtocol::Responses => {
                let replay = replays[step_index].as_array().ok_or(INVALID)?;
                let mut reasoning = replay.iter().peekable();
                let mut calls_iter = calls.iter();
                for index in 0..calls.len() + replay.len() {
                    if reasoning
                        .peek()
                        .is_some_and(|item| item["output_index"].as_u64() == Some(index as u64))
                    {
                        let item = reasoning.next().ok_or(INVALID)?;
                        // output_index is local metadata and is never sent to the API.
                        messages.push(json!({"type":"reasoning","id":item["id"],"summary":[],"encrypted_content":item["encrypted_content"]}));
                    } else {
                        let c = calls_iter.next().ok_or(INVALID)?;
                        messages.push(json!({"type":"function_call","namespace":NAMESPACE,"call_id":c["id"],"name":c["name"],"arguments":c["arguments"].to_string()}));
                    }
                }
                for r in results {
                    messages.push(json!({"type":"function_call_output","call_id":r["id"],"output":json!({"text":r["text"],"isError":r["isError"]}).to_string()}));
                }
            }
        }
    }
    // The final continuation may answer after the last permitted tool step.
    if !agent.tools.is_empty() && agent.steps.len() < MAX_STEPS {
        let tools: Vec<_> = agent.tools.iter().map(|name| {
            let (description, schema) = definition(name);
            match protocol {
                WireProtocol::Chat => json!({"type":"function","function":{"name":name,"description":description,"parameters":schema,"strict":true}}),
                WireProtocol::Anthropic => json!({"name":name,"description":description,"input_schema":schema}),
                WireProtocol::Responses => json!({"type":"function","name":name,"description":description,"parameters":schema,"strict":true}),
            }
        }).collect();
        let tools = if protocol == WireProtocol::Responses {
            if object.contains_key("include") {
                return Err(INVALID);
            }
            object.insert("include".into(), json!(["reasoning.encrypted_content"]));
            vec![
                json!({"type":"namespace","name":NAMESPACE,"description":"Savia local read-only tools.","tools":tools}),
            ]
        } else {
            tools
        };
        object.insert("tools".into(), Value::Array(tools));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent() -> Value {
        json!({"tools":["calculator","clock","search_text","plan","read_skill"],"steps":[]})
    }

    fn feed(stream: &mut ToolStream, event: Value) -> Result<bool, &'static str> {
        stream.event(event.to_string().as_bytes())
    }

    #[test]
    fn translates_traces_and_schemas_for_each_protocol() {
        let agent = json!({"tools":["calculator","clock"],"steps":[{
            "calls":[{"id":"call_1","name":"calculator","arguments":{"expression":"2+2"}}],
            "results":[{"id":"call_1","text":"4","isError":false}]
        }]});
        let replay = json!([{"type":"reasoning","id":"rs_1","summary":[],"encrypted_content":"opaque","output_index":0}]);
        for protocol in [
            WireProtocol::Chat,
            WireProtocol::Anthropic,
            WireProtocol::Responses,
        ] {
            let mut body = if protocol == WireProtocol::Responses {
                json!({"model":"test","input":[{"role":"user","content":"hello"}],"store":false,"stream":true})
            } else {
                json!({"model":"test","messages":[{"role":"user","content":"hello"}],"stream":true})
            };
            let replays = if protocol == WireProtocol::Responses {
                vec![replay.clone()]
            } else {
                vec![]
            };
            prepare(&mut body, protocol, &agent, &replays).unwrap();
            assert_eq!(body["model"], "test");
            assert_eq!(body["stream"], true);
            match protocol {
                WireProtocol::Chat => {
                    assert_eq!(body["tools"][0]["function"]["name"], "calculator");
                    assert_eq!(body["messages"][1]["tool_calls"][0]["id"], "call_1");
                    assert_eq!(body["messages"][2]["role"], "tool");
                }
                WireProtocol::Anthropic => {
                    assert_eq!(
                        body["tools"][0]["input_schema"]["additionalProperties"],
                        false
                    );
                    assert_eq!(body["messages"][1]["content"][0]["type"], "tool_use");
                    assert_eq!(body["messages"][2]["content"][0]["tool_use_id"], "call_1");
                }
                WireProtocol::Responses => {
                    assert_eq!(body["tools"][0]["type"], "namespace");
                    assert_eq!(body["tools"][0]["name"], NAMESPACE);
                    assert_eq!(body["tools"][0]["tools"][0]["name"], "calculator");
                    assert_eq!(
                        body["input"][1],
                        json!({"type":"reasoning","id":"rs_1","summary":[],"encrypted_content":"opaque"})
                    );
                    assert_eq!(body["input"][2]["type"], "function_call");
                    assert_eq!(body["input"][3]["type"], "function_call_output");
                    assert_eq!(body["include"], json!(["reasoning.encrypted_content"]));
                }
            }
        }
    }

    #[test]
    fn rejects_untrusted_tools_traces_and_replays() {
        for bad in [
            json!({"tools":["shell"],"steps":[]}),
            json!({"tools":["clock","clock"],"steps":[]}),
            json!({"tools":["clock"],"steps":[],"schema":{}}),
            json!({"tools":["clock"],"steps":[{"calls":[{"id":"x","name":"clock","arguments":{"extra":1}}],"results":[{"id":"x","text":"x","isError":false}]}]}),
            json!({"tools":["clock"],"steps":[{"calls":[{"id":"x","name":"clock","arguments":{}}],"results":[{"id":"wrong","text":"x","isError":false}]}]}),
        ] {
            let mut body = json!({"messages":[]});
            assert_eq!(
                prepare(&mut body, WireProtocol::Chat, &bad, &[]),
                Err(INVALID)
            );
        }
        let trace = json!({"tools":["clock"],"steps":[{"calls":[{"id":"x","name":"clock","arguments":{}}],"results":[{"id":"x","text":"ok","isError":false}]}]});
        let mut body = json!({"input":[]});
        assert_eq!(
            prepare(&mut body, WireProtocol::Responses, &trace, &[]),
            Err(INVALID)
        );
        let bad_replay = json!([{"type":"reasoning","id":"rs_1","summary":[{"text":"private"}],"encrypted_content":"opaque"}]);
        assert_eq!(
            prepare(&mut body, WireProtocol::Responses, &trace, &[bad_replay]),
            Err(INVALID)
        );
    }

    #[test]
    fn chat_stream_requires_complete_validated_tool_calls_and_done() {
        let mut stream = ToolStream::new(WireProtocol::Chat, &agent()).unwrap();
        assert!(!feed(
            &mut stream,
            json!({"choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]})
        )
        .unwrap());
        for fragment in [
            json!({"index":0,"id":"call_1","type":"function","function":{"name":"calculator","arguments":"{\"expression\":"}}),
            json!({"index":0,"function":{"arguments":"\"2+2\"}"}}),
        ] {
            assert!(feed(&mut stream, json!({"choices":[{"index":0,"delta":{"tool_calls":[fragment]},"finish_reason":null}]})).unwrap());
            assert_eq!(stream.output().unwrap(), None);
        }
        assert!(feed(
            &mut stream,
            json!({"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]})
        )
        .unwrap());
        assert!(feed(
            &mut stream,
            json!({"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":4}})
        )
        .unwrap());
        assert_eq!(stream.output().unwrap(), None);
        assert!(stream.event(b"[DONE]").unwrap());
        assert_eq!(
            stream.output().unwrap(),
            Some(
                json!({"text":"","finishReason":"toolCalls","calls":[{"id":"call_1","name":"calculator","arguments":{"expression":"2+2"}}],"usage":{"promptTokens":3,"completionTokens":4}})
            )
        );
        assert_eq!(stream.replay(), json!([]));
    }

    #[test]
    fn anthropic_stream_validates_block_lifecycle_and_usage() {
        let mut stream = ToolStream::new(WireProtocol::Anthropic, &agent()).unwrap();
        assert!(!feed(&mut stream, json!({"type":"message_start","message":{"role":"assistant","usage":{"input_tokens":3,"cache_read_input_tokens":2,"output_tokens":1}}})).unwrap());
        for event in [
            json!({"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tool_1","name":"clock","input":{}}}),
            json!({"type":"content_block_stop","index":0}),
            json!({"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":4}}),
        ] {
            assert!(feed(&mut stream, event).unwrap());
        }
        assert_eq!(stream.output().unwrap(), None);
        assert!(feed(&mut stream, json!({"type":"message_stop"})).unwrap());
        assert_eq!(
            stream.output().unwrap(),
            Some(
                json!({"text":"","finishReason":"toolCalls","calls":[{"id":"tool_1","name":"clock","arguments":{}}],"usage":{"promptTokens":5,"completionTokens":4}})
            )
        );
        let mut invalid = ToolStream::new(WireProtocol::Anthropic, &agent()).unwrap();
        assert!(feed(&mut invalid, json!({"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tool_1","name":"clock","input":{}}})).is_err());
    }

    #[test]
    fn responses_stream_replays_only_opaque_reasoning_after_completion() {
        let mut stream = ToolStream::new(WireProtocol::Responses, &agent()).unwrap();
        let events = [
            json!({"type":"response.created","sequence_number":0}),
            json!({"type":"response.output_item.added","sequence_number":1,"output_index":0,"item":{"type":"reasoning","id":"rs_1"}}),
            json!({"type":"response.reasoning_text.delta","sequence_number":2,"delta":"private"}),
            json!({"type":"response.output_item.done","sequence_number":3,"output_index":0,"item":{"type":"reasoning","id":"rs_1","encrypted_content":"opaque"}}),
            json!({"type":"response.output_item.added","sequence_number":4,"output_index":1,"item":{"type":"function_call","id":"fc_1","call_id":"call_1","namespace":"savia","name":"calculator","arguments":""}}),
            json!({"type":"response.function_call_arguments.delta","sequence_number":5,"output_index":1,"item_id":"fc_1","delta":"{\"expression\":\"2+2\"}"}),
            json!({"type":"response.function_call_arguments.done","sequence_number":6,"output_index":1,"item_id":"fc_1","arguments":"{\"expression\":\"2+2\"}"}),
            json!({"type":"response.output_item.done","sequence_number":7,"output_index":1,"item":{"type":"function_call","id":"fc_1","call_id":"call_1","namespace":"savia","name":"calculator","arguments":"{\"expression\":\"2+2\"}"}}),
            json!({"type":"response.completed","sequence_number":8,"response":{"status":"completed","output":[
                {"type":"reasoning","id":"rs_1","summary":[{"text":"private"}],"encrypted_content":"opaque"},
                {"type":"function_call","id":"fc_1","call_id":"call_1","namespace":"savia","name":"calculator","arguments":"{\"expression\":\"2+2\"}"}
            ],"usage":{"input_tokens":2,"output_tokens":3}}}),
        ];
        for (i, event) in events.into_iter().enumerate() {
            let consumed = feed(&mut stream, event).unwrap();
            assert_eq!(consumed, i >= 4);
            if i < 8 {
                assert_eq!(stream.output().unwrap(), None);
                assert_eq!(stream.replay(), json!([]));
            }
        }
        let output = stream.output().unwrap().unwrap();
        assert_eq!(output["calls"][0]["arguments"], json!({"expression":"2+2"}));
        assert_eq!(
            output["usage"],
            json!({"promptTokens":2,"completionTokens":3})
        );
        assert!(!output.to_string().contains("opaque"));
        assert_eq!(
            stream.replay(),
            json!([{"type":"reasoning","id":"rs_1","summary":[],"encrypted_content":"opaque","output_index":0}])
        );
    }

    #[test]
    fn responses_replays_preserve_interleaved_output_order() {
        let mut stream = ToolStream::new(WireProtocol::Responses, &agent()).unwrap();
        let call1 = json!({"type":"function_call","id":"fc_1","call_id":"call_1","namespace":"savia","name":"clock","arguments":"{}"});
        let call2 = json!({"type":"function_call","id":"fc_2","call_id":"call_2","namespace":"savia","name":"clock","arguments":"{}"});
        let reason1 = json!({"type":"reasoning","id":"rs_1","encrypted_content":"opaque1","summary":[{"text":"private"}]});
        let reason2 = json!({"type":"reasoning","id":"rs_2","encrypted_content":"opaque2"});
        let events = [
            json!({"type":"response.output_item.added","output_index":0,"item":call1}),
            json!({"type":"response.output_item.done","output_index":0,"item":call1}),
            json!({"type":"response.output_item.added","output_index":1,"item":reason1}),
            json!({"type":"response.output_item.done","output_index":1,"item":reason1}),
            json!({"type":"response.output_item.added","output_index":2,"item":call2}),
            json!({"type":"response.output_item.done","output_index":2,"item":call2}),
            json!({"type":"response.output_item.added","output_index":3,"item":reason2}),
            json!({"type":"response.output_item.done","output_index":3,"item":reason2}),
            json!({"type":"response.completed","response":{"status":"completed","output":[call1,reason1,call2,reason2]}}),
        ];
        for (i, mut event) in events.into_iter().enumerate() {
            event["sequence_number"] = json!(i);
            assert!(feed(&mut stream, event).unwrap());
        }
        let output = stream.output().unwrap().unwrap();
        let replay = stream.replay();
        assert_eq!(replay[0]["output_index"], 1);
        assert_eq!(replay[1]["output_index"], 3);
        assert!(!replay.to_string().contains("private"));
        let trace = json!({"tools":["clock"],"steps":[{"calls":output["calls"],"results":[
            {"id":"call_1","text":"one","isError":false},
            {"id":"call_2","text":"two","isError":false}
        ]}]});
        let mut body = json!({"input":[{"role":"user","content":"hello"}]});
        prepare(&mut body, WireProtocol::Responses, &trace, &[replay]).unwrap();
        let input = body["input"].as_array().unwrap();
        assert_eq!(input[1]["call_id"], "call_1");
        assert_eq!(input[2]["id"], "rs_1");
        assert_eq!(input[3]["call_id"], "call_2");
        assert_eq!(input[4]["id"], "rs_2");
        assert!(input.iter().all(|item| item.get("output_index").is_none()));
    }

    #[test]
    fn responses_text_and_control_events_pass_through_and_mixed_calls_fail() {
        let mut stream = ToolStream::new(WireProtocol::Responses, &agent()).unwrap();
        let events = [
            json!({"type":"response.created","sequence_number":0}),
            json!({"type":"response.in_progress","sequence_number":1}),
            json!({"type":"response.output_item.added","sequence_number":2,"output_index":0,"item":{"type":"reasoning","id":"rs_1"}}),
            json!({"type":"response.reasoning_summary_text.delta","sequence_number":3,"delta":"private"}),
            json!({"type":"response.output_item.done","sequence_number":4,"output_index":0,"item":{"type":"reasoning","id":"rs_1"}}),
            json!({"type":"response.output_item.added","sequence_number":5,"output_index":1,"item":{"type":"message","id":"msg_1","role":"assistant"}}),
            json!({"type":"response.content_part.added","sequence_number":6,"output_index":1,"item_id":"msg_1","content_index":0,"part":{"type":"output_text","text":""}}),
            json!({"type":"response.output_text.delta","sequence_number":7,"output_index":1,"item_id":"msg_1","content_index":0,"delta":"hello"}),
            json!({"type":"response.output_text.annotation.added","sequence_number":8}),
            json!({"type":"response.output_text.done","sequence_number":9,"output_index":1,"item_id":"msg_1","content_index":0,"text":"hello"}),
            json!({"type":"response.content_part.done","sequence_number":10,"output_index":1,"item_id":"msg_1","content_index":0,"part":{"type":"output_text","text":"hello"}}),
            json!({"type":"response.output_item.done","sequence_number":11,"output_index":1,"item":{"type":"message","id":"msg_1","role":"assistant"}}),
            json!({"type":"response.completed","sequence_number":12,"response":{"status":"completed"}}),
        ];
        for event in events {
            assert!(!feed(&mut stream, event).unwrap());
        }
        assert_eq!(stream.output().unwrap(), None);
        assert_eq!(stream.replay(), json!([]));

        let call = json!({"type":"response.output_item.added","sequence_number":2,"output_index":1,
            "item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"clock","arguments":""}});
        let mut text_first = ToolStream::new(WireProtocol::Responses, &agent()).unwrap();
        assert!(feed(
            &mut text_first,
            json!({"type":"response.output_text.delta","sequence_number":1,"delta":"hello"})
        )
        .is_err());
        let mut tool_first = ToolStream::new(WireProtocol::Responses, &agent()).unwrap();
        assert!(feed(&mut tool_first, call).unwrap());
        assert!(feed(
            &mut tool_first,
            json!({"type":"response.output_text.delta","sequence_number":3,"delta":"hello"})
        )
        .is_err());
        assert_eq!(tool_first.output().unwrap(), None);
    }

    #[test]
    fn chat_and_anthropic_stream_public_preambles_before_tools() {
        let mut chat = ToolStream::new(WireProtocol::Chat, &agent()).unwrap();
        assert!(!feed(&mut chat, json!({"choices":[{"index":0,"delta":{"role":"assistant","content":"Checking."},"finish_reason":null}]})).unwrap());
        assert!(feed(&mut chat, json!({"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"clock","arguments":"{}"}}]},"finish_reason":null}]})).unwrap());
        assert!(feed(
            &mut chat,
            json!({"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]})
        )
        .unwrap());
        assert!(chat.event(b"[DONE]").unwrap());
        assert_eq!(chat.output().unwrap().unwrap()["text"], "");
        let mut mixed = ToolStream::new(WireProtocol::Chat, &agent()).unwrap();
        assert!(feed(&mut mixed, json!({"choices":[{"index":0,"delta":{"content":"Checking","tool_calls":[{"index":0,"id":"call_1","function":{"name":"clock","arguments":"{}"}}]},"finish_reason":null}]})).is_err());
        let mut late = ToolStream::new(WireProtocol::Chat, &agent()).unwrap();
        assert!(feed(&mut late, json!({"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"clock","arguments":"{}"}}]},"finish_reason":null}]})).unwrap());
        assert!(feed(
            &mut late,
            json!({"choices":[{"index":0,"delta":{"content":"late"},"finish_reason":null}]})
        )
        .is_err());

        let mut anthropic = ToolStream::new(WireProtocol::Anthropic, &agent()).unwrap();
        for event in [
            json!({"type":"message_start","message":{"role":"assistant"}}),
            json!({"type":"content_block_start","index":0,"content_block":{"type":"text","text":"Check"}}),
            json!({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ing."}}),
            json!({"type":"content_block_stop","index":0}),
        ] {
            assert!(!feed(&mut anthropic, event).unwrap());
        }
        for event in [
            json!({"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tool_1","name":"clock","input":{}}}),
            json!({"type":"content_block_stop","index":1}),
            json!({"type":"message_delta","delta":{"stop_reason":"tool_use"}}),
            json!({"type":"message_stop"}),
        ] {
            assert!(feed(&mut anthropic, event).unwrap());
        }
        assert_eq!(anthropic.output().unwrap().unwrap()["text"], "");
        let mut unscoped = ToolStream::new(WireProtocol::Anthropic, &agent()).unwrap();
        assert!(!feed(
            &mut unscoped,
            json!({"type":"message_start","message":{"role":"assistant"}})
        )
        .unwrap());
        assert!(feed(&mut unscoped, json!({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"unscoped"}})).is_err());
    }

    #[test]
    fn responses_omit_streamed_commentary_and_compress_replay_positions() {
        let mut stream = ToolStream::new(WireProtocol::Responses, &agent()).unwrap();
        let message = json!({"type":"message","id":"msg_1","role":"assistant","phase":"commentary","status":"completed","content":[{"type":"output_text","text":"Checking."}]});
        let reason = json!({"type":"reasoning","id":"rs_1","encrypted_content":"opaque"});
        let call = json!({"type":"function_call","id":"fc_1","call_id":"call_1","namespace":"savia","name":"clock","arguments":"{}"});
        for event in [
            json!({"type":"response.output_item.added","output_index":0,"item":{"type":"message","id":"msg_1","role":"assistant","phase":"commentary"}}),
            json!({"type":"response.content_part.added","output_index":0,"item_id":"msg_1","content_index":0,"part":{"type":"output_text","text":""}}),
            json!({"type":"response.output_text.delta","output_index":0,"item_id":"msg_1","content_index":0,"delta":"Checking."}),
            json!({"type":"response.output_text.done","output_index":0,"item_id":"msg_1","content_index":0,"text":"Checking."}),
            json!({"type":"response.output_item.done","output_index":0,"item":message}),
        ] {
            assert!(!feed(&mut stream, event).unwrap());
        }
        for event in [
            json!({"type":"response.output_item.added","output_index":1,"item":reason}),
            json!({"type":"response.output_item.done","output_index":1,"item":reason}),
        ] {
            assert!(!feed(&mut stream, event).unwrap());
        }
        for event in [
            json!({"type":"response.output_item.added","output_index":2,"item":call}),
            json!({"type":"response.output_item.done","output_index":2,"item":call}),
            json!({"type":"response.completed","response":{"status":"completed","output":[message,reason,call]}}),
        ] {
            assert!(feed(&mut stream, event).unwrap());
        }
        let output = stream.output().unwrap().unwrap();
        let replay = stream.replay();
        assert_eq!(replay[0]["output_index"], 0);
        let trace = json!({"tools":["clock"],"steps":[{"calls":output["calls"],"results":[{"id":"call_1","text":"now","isError":false}]}]});
        let mut body = json!({"input":[{"role":"user","content":"hello"}]});
        prepare(&mut body, WireProtocol::Responses, &trace, &[replay]).unwrap();
        assert_eq!(body["input"][1]["id"], "rs_1");
        assert_eq!(body["input"][2]["call_id"], "call_1");
        assert!(!body.to_string().contains("Checking."));
    }

    #[test]
    fn rejects_ambiguous_or_conflicting_preambles() {
        let call = json!({"type":"response.output_item.added","output_index":1,
            "item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"clock","arguments":"{}"}});
        let mut open = ToolStream::new(WireProtocol::Responses, &agent()).unwrap();
        assert!(!feed(&mut open, json!({"type":"response.output_text.delta","output_index":0,"content_index":0,"delta":"Checking."})).unwrap());
        assert!(feed(&mut open, call.clone()).is_err());

        let mut final_answer = ToolStream::new(WireProtocol::Responses, &agent()).unwrap();
        let message = json!({"type":"message","id":"msg_1","role":"assistant","phase":"final_answer",
            "content":[{"type":"output_text","text":"Checking."}]});
        assert!(!feed(
            &mut final_answer,
            json!({"type":"response.output_item.done","output_index":0,"item":message})
        )
        .unwrap());
        assert!(feed(&mut final_answer, call.clone()).is_err());

        let mut conflict = ToolStream::new(WireProtocol::Responses, &agent()).unwrap();
        let message = json!({"type":"message","id":"msg_1","role":"assistant","phase":"commentary",
            "content":[{"type":"output_text","text":"Checking."}]});
        assert!(!feed(
            &mut conflict,
            json!({"type":"response.output_item.done","output_index":0,"item":message})
        )
        .unwrap());
        assert!(feed(&mut conflict, call.clone()).unwrap());
        assert!(feed(
            &mut conflict,
            json!({"type":"response.output_item.done","output_index":1,"item":call["item"]})
        )
        .unwrap());
        let mut changed = message;
        changed["content"][0]["text"] = json!("Changed.");
        assert!(feed(&mut conflict, json!({"type":"response.completed","response":{"status":"completed","output":[changed,call["item"]]}})).is_err());
        assert_eq!(conflict.output().unwrap(), None);

        let mut large = ToolStream::new(WireProtocol::Chat, &agent()).unwrap();
        assert!(!feed(&mut large, json!({"choices":[{"index":0,"delta":{"content":"x".repeat(32_769)},"finish_reason":null}]})).unwrap());
        assert!(feed(&mut large, json!({"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"clock","arguments":"{}"}}]},"finish_reason":null}]})).is_err());

        let mut anthropic = ToolStream::new(WireProtocol::Anthropic, &agent()).unwrap();
        assert!(!feed(
            &mut anthropic,
            json!({"type":"message_start","message":{"role":"assistant"}})
        )
        .unwrap());
        assert!(!feed(&mut anthropic, json!({"type":"content_block_start","index":0,"content_block":{"type":"text","text":"Checking."}})).unwrap());
        assert!(feed(&mut anthropic, json!({"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tool_1","name":"clock","input":{}}})).is_err());

        let mut reordered = ToolStream::new(WireProtocol::Responses, &agent()).unwrap();
        assert!(!feed(
            &mut reordered,
            json!({"type":"response.in_progress","sequence_number":9})
        )
        .unwrap());
        let mut out_of_order = call;
        out_of_order["sequence_number"] = json!(8);
        assert!(feed(&mut reordered, out_of_order).is_err());
    }

    #[test]
    fn rejects_unknown_tools_invalid_arguments_and_unsuccessful_terminals() {
        for (name, args) in [
            ("shell", "{}"),
            ("calculator", "{\"expression\":42}"),
            ("clock", "{\"extra\":true}"),
        ] {
            let mut stream = ToolStream::new(WireProtocol::Chat, &agent()).unwrap();
            feed(&mut stream, json!({"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":name,"arguments":args}}]},"finish_reason":null}]})).unwrap();
            assert!(feed(
                &mut stream,
                json!({"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]})
            )
            .is_err());
            assert_eq!(stream.output().unwrap(), None);
        }
        let mut stream = ToolStream::new(WireProtocol::Chat, &agent()).unwrap();
        feed(&mut stream, json!({"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"clock","arguments":"{}"}}]},"finish_reason":null}]})).unwrap();
        assert!(feed(
            &mut stream,
            json!({"choices":[{"index":0,"delta":{},"finish_reason":"length"}]})
        )
        .is_err());
        assert_eq!(stream.output().unwrap(), None);
        assert!(stream.event(b"[DONE]").is_err());
    }
}
