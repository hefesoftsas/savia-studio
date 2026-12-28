use reqwest::{header, redirect, Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashSet,
    net::SocketAddr,
    time::{Duration, Instant},
};

const MAX_BYTES: usize = 12 * 1024 * 1024;
const MAX_MODELS: usize = 10_000;
const MAX_PAGES: usize = 10;
const GO_URL: &str = "https://opencode.ai/inference/go/v1/models";
const OPENAI_URL: &str = "https://api.openai.com/v1/models";
const ANTHROPIC_URL: &str = "https://api.anthropic.com/v1/models";
const OPENROUTER_URL: &str = "https://openrouter.ai/api/v1/models/user";

pub enum CatalogSource<'a> {
    OpenCodeGo,
    OpenAi(&'a str),
    #[cfg(feature = "personal-chatgpt")]
    ChatGpt(&'a str),
    Anthropic(&'a str),
    OpenRouter(&'a str),
    Compatible {
        key: &'a str,
        url: &'a str,
        addresses: &'a [SocketAddr],
    },
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogModel {
    pub id: String,
    pub name: String,
    pub images: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tools: Option<bool>,
    pub context: Option<u64>,
    pub output: Option<u64>,
    pub efforts: Vec<String>,
    pub temperature: bool,
    pub top_p: bool,
    pub stop: bool,
    pub training: bool,
}

pub use savia_runner_inference::valid_chat_model_id as valid_model_id;

pub fn go_snapshot() -> Vec<CatalogModel> {
    serde_json::from_str(include_str!("chat_catalog/go-models.json"))
        .expect("The bundled OpenCode Go catalog must be valid")
}

fn has_string(value: &Value, wanted: &str) -> bool {
    value
        .as_array()
        .is_some_and(|items| items.iter().any(|item| item.as_str() == Some(wanted)))
}

fn image_input(value: &Value) -> bool {
    value.as_array().is_some_and(|items| {
        items
            .iter()
            .filter_map(Value::as_str)
            .any(|s| s == "image" || s.starts_with("image/"))
    })
}

fn tool_capability(item: &Value) -> Option<bool> {
    let tools = &item["capabilities"]["tools"];
    tools["supported"]
        .as_bool()
        .or_else(|| tools.as_bool())
        .or_else(|| item["supports_tools"].as_bool())
        .or_else(|| {
            item["supported_parameters"]
                .as_array()
                .map(|p| p.iter().any(|v| v == "tools"))
        })
}

fn positive(value: &Value) -> Option<u64> {
    // Ignore unrepresentable metadata without invalidating the whole IPC list.
    value
        .as_u64()
        .filter(|n| (1..=9_007_199_254_740_991).contains(n))
}

fn safe_name(value: Option<&str>, id: &str) -> String {
    value
        .filter(|s| !s.trim().is_empty() && s.len() <= 240 && !s.chars().any(char::is_control))
        .unwrap_or(id)
        .to_owned()
}

fn go_model(item: &Value) -> Option<CatalogModel> {
    let id = item["id"].as_str()?;
    if !valid_model_id(id)
        || item["type"].as_str() != Some("chat")
        || !has_string(&item["modalities"]["input"], "text")
        || !has_string(&item["modalities"]["output"], "text")
    {
        return None;
    }
    let cap = &item["capabilities"];
    let mut efforts = Vec::new();
    if let Some(values) = cap["reasoning"]["effort"].as_array() {
        for effort in values.iter().filter_map(Value::as_str) {
            if matches!(
                effort,
                "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"
            ) && !efforts.iter().any(|s| s == effort)
            {
                efforts.push(effort.to_owned());
            }
        }
    }
    Some(CatalogModel {
        tools: tool_capability(item),
        id: id.to_owned(),
        name: safe_name(item["name"].as_str(), id),
        images: image_input(&item["modalities"]["input"]),
        context: positive(&item["limit"]["context"]),
        output: positive(&item["limit"]["output"]),
        efforts,
        temperature: cap["temperature"].as_bool() == Some(true),
        top_p: cap["top_p"].as_bool() == Some(true),
        // The Go Chat Completions transport supports stop sequences.
        stop: true,
        training: item["go"]["training"].as_bool() == Some(true),
    })
}

fn openai_chat_id(id: &str) -> bool {
    let s = id.to_ascii_lowercase();
    let family = s.starts_with("gpt-")
        || s.starts_with("chatgpt-")
        || ["o1", "o3", "o4"].iter().any(|prefix| {
            s == *prefix
                || s.strip_prefix(prefix)
                    .is_some_and(|rest| rest.starts_with('-'))
        });
    family
        && !s.split('-').any(|part| part == "pro")
        && ![
            "audio",
            "realtime",
            "transcrib",
            "tts",
            "image",
            "embedding",
            "search",
            "moderation",
            "instruct",
            "translat",
            "sora",
            "codex",
            "deep-research",
        ]
        .iter()
        .any(|part| s.contains(part))
}

fn openai_model(item: &Value, compatible: bool) -> Option<CatalogModel> {
    let id = item["id"].as_str()?;
    if !valid_model_id(id) || (!compatible && !openai_chat_id(id)) {
        return None;
    }
    // The model list omits capability metadata. Use known OpenAI families
    // for optional features and leave unfamiliar model capabilities unset.
    let lower = id.to_ascii_lowercase();
    let reasoning = ["o1", "o3", "o4"].iter().any(|prefix| {
        lower == *prefix
            || lower
                .strip_prefix(prefix)
                .is_some_and(|s| s.starts_with('-'))
    }) || lower.starts_with("gpt-5")
        || lower.starts_with("gpt-6");
    let vision = !lower.starts_with("o3-mini")
        && ["gpt-4o", "gpt-4.1", "gpt-5", "gpt-6", "o3", "o4-mini"]
            .iter()
            .any(|prefix| {
                lower == *prefix
                    || lower
                        .strip_prefix(prefix)
                        .is_some_and(|s| s.starts_with('-') || s.starts_with('.'))
            });
    let efforts = if !compatible
        && reasoning
        && !lower.starts_with("o1-preview")
        && !lower.starts_with("o1-mini")
    {
        vec!["low".into(), "medium".into(), "high".into()]
    } else {
        vec![]
    };
    Some(CatalogModel {
        tools: tool_capability(item),
        id: id.to_owned(),
        name: safe_name(
            item["display_name"]
                .as_str()
                .or_else(|| item["name"].as_str()),
            id,
        ),
        images: vision,
        context: None,
        output: None,
        efforts,
        temperature: !reasoning,
        top_p: !reasoning,
        stop: !reasoning,
        training: false,
    })
}

// Plan access is account-specific. The plan catalog is NOT the data[] API-key
// catalog, even though both are obtained from the public /v1/models endpoint.
#[cfg(feature = "personal-chatgpt")]
fn plan_model(item: &Value) -> Option<CatalogModel> {
    let id = item["slug"].as_str()?;
    if item["visibility"] != "list"
        || !valid_model_id(id)
        || (!item["input_modalities"].is_null() && !has_string(&item["input_modalities"], "text"))
    {
        return None;
    }
    let mut efforts = Vec::new();
    if let Some(values) = item["supported_reasoning_levels"].as_array() {
        for effort in values.iter().filter_map(|v| v["effort"].as_str()) {
            if matches!(
                effort,
                "none" | "minimal" | "low" | "medium" | "high" | "xhigh"
            ) && !efforts.iter().any(|e| e == effort)
            {
                efforts.push(effort.to_owned());
            }
        }
    }
    Some(CatalogModel {
        tools: tool_capability(item),
        id: id.into(),
        name: safe_name(item["display_name"].as_str(), id),
        images: image_input(&item["input_modalities"]),
        context: positive(&item["context_window"]),
        output: None,
        efforts,
        temperature: false,
        top_p: false,
        stop: false,
        training: false,
    })
}

fn anthropic_model(item: &Value) -> Option<CatalogModel> {
    let id = item["id"].as_str()?;
    if !valid_model_id(id) || item["lifecycle"].as_str() == Some("retired") {
        return None;
    }
    let cap = &item["capabilities"];
    let efforts = ["low", "medium", "high", "xhigh", "max"]
        .into_iter()
        .filter(|effort| cap["effort"][*effort]["supported"].as_bool() == Some(true))
        .map(str::to_owned)
        .collect();
    // Sampling is restricted on Claude 4.7 and later. Advertise it only
    // for known earlier model families. Thinking can further restrict it.
    let legacy_sampling = id.starts_with("claude-3")
        || ["-4-6", "-4-5", "-4-1", "-4-202", "-4-0"]
            .iter()
            .any(|part| id.contains(part));
    Some(CatalogModel {
        tools: tool_capability(item),
        id: id.to_owned(),
        name: safe_name(item["display_name"].as_str(), id),
        images: cap["image_input"]["supported"].as_bool() == Some(true),
        context: positive(&item["max_input_tokens"]),
        output: positive(&item["max_tokens"]),
        // Claude sends these through output_config.effort.
        efforts,
        temperature: legacy_sampling,
        top_p: legacy_sampling,
        // Claude Messages uses stop_sequences.
        stop: true,
        training: false,
    })
}

fn openrouter_model(item: &Value) -> Option<CatalogModel> {
    let id = item["id"].as_str()?;
    let arch = &item["architecture"];
    if !valid_model_id(id)
        || !has_string(&arch["input_modalities"], "text")
        || !has_string(&arch["output_modalities"], "text")
    {
        return None;
    }
    let params = &item["supported_parameters"];
    let mut efforts = Vec::new();
    if has_string(params, "reasoning") || has_string(params, "reasoning_effort") {
        for effort in ["none", "minimal", "low", "medium", "high", "xhigh", "max"] {
            if has_string(&item["reasoning"]["supported_efforts"], effort) {
                efforts.push(effort.to_owned());
            }
        }
    }
    Some(CatalogModel {
        tools: tool_capability(item),
        id: id.to_owned(),
        name: safe_name(item["name"].as_str(), id),
        images: image_input(&arch["input_modalities"]),
        context: positive(&item["context_length"]),
        output: positive(&item["top_provider"]["max_completion_tokens"]),
        efforts,
        temperature: has_string(params, "temperature"),
        top_p: has_string(params, "top_p"),
        stop: has_string(params, "stop"),
        training: false,
    })
}

fn compatible_url(url: &str, addresses: &[SocketAddr]) -> Result<Url, &'static str> {
    savia_runner_inference::compatible_host(url, addresses)
        .map_err(|_| "CHAT_CATALOG_UNAVAILABLE")?;
    let parsed = Url::parse(url).map_err(|_| "CHAT_CATALOG_UNAVAILABLE")?;
    if !parsed.path().ends_with("/models") {
        return Err("CHAT_CATALOG_UNAVAILABLE");
    }
    Ok(parsed)
}

async fn read_page(mut response: reqwest::Response) -> Result<Value, &'static str> {
    let status = response.status();
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return Err("CHAT_ACCESS_DENIED");
    }
    if status == StatusCode::TOO_MANY_REQUESTS {
        return Err("CHAT_RATE_LIMITED");
    }
    if !status.is_success()
        || response
            .content_length()
            .is_some_and(|n| n > MAX_BYTES as u64)
    {
        return Err("CHAT_CATALOG_UNAVAILABLE");
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "CHAT_CATALOG_UNAVAILABLE")?
    {
        if chunk.len() > MAX_BYTES.saturating_sub(bytes.len()) {
            return Err("CHAT_CATALOG_UNAVAILABLE");
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "CHAT_CATALOG_UNAVAILABLE")
}

fn append_models(
    data: &Value,
    normalize: impl Fn(&Value) -> Option<CatalogModel>,
    models: &mut Vec<CatalogModel>,
    seen: &mut HashSet<String>,
) -> Result<(), &'static str> {
    append_items(&data["data"], normalize, models, seen)
}

fn append_items(
    values: &Value,
    normalize: impl Fn(&Value) -> Option<CatalogModel>,
    models: &mut Vec<CatalogModel>,
    seen: &mut HashSet<String>,
) -> Result<(), &'static str> {
    let items = values.as_array().ok_or("CHAT_CATALOG_UNAVAILABLE")?;
    if items.len() > MAX_MODELS {
        return Err("CHAT_CATALOG_UNAVAILABLE");
    }
    for item in items {
        if let Some(model) = normalize(item) {
            if seen.insert(model.id.clone()) {
                if models.len() >= MAX_MODELS {
                    return Err("CHAT_CATALOG_UNAVAILABLE");
                }
                models.push(model);
            }
        }
    }
    Ok(())
}

pub async fn fetch_catalog(source: CatalogSource<'_>) -> Result<Vec<CatalogModel>, &'static str> {
    // Paginated providers share one time budget. Each additional page must
    // fit within the remaining time of the original Connect action.
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut builder = Client::builder()
        .no_proxy()
        .redirect(redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(20));
    let (url, key) = match &source {
        CatalogSource::OpenCodeGo => (Url::parse(GO_URL).unwrap(), None),
        #[cfg(feature = "personal-chatgpt")]
        CatalogSource::ChatGpt(key) => (Url::parse(OPENAI_URL).unwrap(), Some(*key)),
        CatalogSource::OpenAi(key) => (Url::parse(OPENAI_URL).unwrap(), Some(*key)),
        CatalogSource::Anthropic(key) => (Url::parse(ANTHROPIC_URL).unwrap(), Some(*key)),
        CatalogSource::OpenRouter(key) => (Url::parse(OPENROUTER_URL).unwrap(), Some(*key)),
        CatalogSource::Compatible {
            key,
            url,
            addresses,
        } => {
            let parsed = compatible_url(url, addresses)?;
            let host = parsed.host_str().ok_or("CHAT_CATALOG_UNAVAILABLE")?;
            builder = builder.resolve_to_addrs(host, addresses);
            (parsed, Some(*key))
        }
    };
    let client = builder.build().map_err(|_| "CHAT_CATALOG_UNAVAILABLE")?;
    let mut models = Vec::new();
    let mut seen = HashSet::new();
    let mut cursor: Option<String> = None;
    let mut cursors = HashSet::new();
    for page in 0..MAX_PAGES {
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .filter(|d| !d.is_zero())
            .ok_or("CHAT_CATALOG_UNAVAILABLE")?;
        let mut request = client
            .get(url.clone())
            .timeout(remaining)
            .header(header::ACCEPT, "application/json");
        if matches!(&source, CatalogSource::Anthropic(_)) {
            if let Some(key) = key {
                let mut value =
                    header::HeaderValue::from_str(key).map_err(|_| "CHAT_ACCESS_DENIED")?;
                value.set_sensitive(true);
                request = request
                    .header("x-api-key", value)
                    .header("anthropic-version", "2023-06-01");
            }
            request = request.query(&[("limit", "100")]);
            if let Some(cursor) = &cursor {
                request = request.query(&[("after_id", cursor)]);
            }
        } else if let Some(key) = key {
            request = request.bearer_auth(key);
        }
        let response = request
            .send()
            .await
            .map_err(|_| "CHAT_CATALOG_UNAVAILABLE")?;
        #[cfg(feature = "personal-chatgpt")]
        if matches!(&source, CatalogSource::ChatGpt(_)) {
            match response.status() {
                StatusCode::UNAUTHORIZED => return Err("CHAT_PLAN_REAUTH"),
                StatusCode::FORBIDDEN => return Err("CHAT_PLAN_INELIGIBLE"),
                StatusCode::TOO_MANY_REQUESTS => return Err("CHAT_RATE_LIMITED"),
                _ => {}
            }
        }
        let data = read_page(response).await?;
        match &source {
            CatalogSource::OpenCodeGo => append_models(&data, go_model, &mut models, &mut seen)?,
            #[cfg(feature = "personal-chatgpt")]
            CatalogSource::ChatGpt(_) => {
                append_items(&data["models"], plan_model, &mut models, &mut seen)?
            }
            CatalogSource::OpenAi(_) => append_models(
                &data,
                |item| openai_model(item, false),
                &mut models,
                &mut seen,
            )?,
            CatalogSource::Anthropic(_) => {
                append_models(&data, anthropic_model, &mut models, &mut seen)?
            }
            CatalogSource::OpenRouter(_) => {
                append_models(&data, openrouter_model, &mut models, &mut seen)?
            }
            CatalogSource::Compatible { .. } => append_models(
                &data,
                |item| openai_model(item, true),
                &mut models,
                &mut seen,
            )?,
        }
        if !matches!(&source, CatalogSource::Anthropic(_))
            || data["has_more"].as_bool() != Some(true)
        {
            // An untrusted compatible server can echo a credential as metadata.
            // Do not expose it to the webview or save it in any conversation.
            if key.is_some_and(|key| {
                !key.is_empty()
                    && models
                        .iter()
                        .any(|m| m.id.contains(key) || m.name.contains(key))
            }) {
                return Err("CHAT_CATALOG_UNAVAILABLE");
            }
            if models.is_empty() {
                return Err("CHAT_CATALOG_EMPTY");
            }
            return Ok(models);
        }
        let next = data["last_id"]
            .as_str()
            .filter(|s| valid_model_id(s))
            .ok_or("CHAT_CATALOG_UNAVAILABLE")?
            .to_owned();
        if page + 1 == MAX_PAGES || !cursors.insert(next.clone()) {
            return Err("CHAT_CATALOG_UNAVAILABLE");
        }
        cursor = Some(next);
    }
    Err("CHAT_CATALOG_UNAVAILABLE")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[cfg(feature = "personal-chatgpt")]
    #[test]
    fn plan_catalog_preserves_server_order_and_explicit_capabilities_only() {
        let data = json!([
            {"slug":"model-b","visibility":"list","display_name":"My model",
                "input_modalities":["text","image"], "context_window": 1000,
                "supported_reasoning_levels":[{"effort":"high"},{"effort":"max"},{"effort":"high"},{"effort":"low"}]},
            {"slug":"model-a","visibility":"list"},
            {"slug":"model-b","visibility":"list"},
            {"slug":"hidden","visibility":"hide"},
            {"slug":"image","visibility":"list","input_modalities":["image"]},
            {"slug":"../other","visibility":"list"},
            {"id":"api-only","visibility":"list"}
        ]);
        let mut models = Vec::new();
        append_items(&data, plan_model, &mut models, &mut HashSet::new()).unwrap();
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "model-b");
        assert_eq!(models[0].name, "My model");
        assert_eq!(models[0].efforts, ["high", "low"]);
        assert!(models[0].images);
        assert_eq!(models[0].context, Some(1000));
        assert!(!models[1].images && !models[1].temperature && !models[1].top_p && !models[1].stop);
        assert_eq!(models[1].id, "model-a");
    }

    #[test]
    fn model_ids_are_bounded_and_path_safe() {
        for id in [
            "~openai/gpt-latest",
            "gpt-5.6",
            "openai/gpt-5:free",
            "model+v1@host",
            "a",
        ] {
            assert!(valid_model_id(id), "{id}");
        }
        for id in [
            "", "/a", "a/", "a//b", "a..b", ".a", "a b", "a?b", "é", "a\nb",
        ] {
            assert!(!valid_model_id(id), "{id}");
        }
        assert!(!valid_model_id(&"a".repeat(201)));
        assert!(valid_model_id(&"a".repeat(200)));
    }

    #[test]
    fn go_snapshot_is_valid_and_contains_training_disclosures() {
        let models = go_snapshot();
        let unique: HashSet<_> = models.iter().map(|model| &model.id).collect();
        assert_eq!(unique.len(), models.len());
        assert!(models.len() >= 34);
        assert!(models.iter().all(|model| valid_model_id(&model.id)));
        assert!(models.iter().any(|model| model.training));
        assert!(models.iter().any(|model| model.images));
        assert!(models.iter().any(|model| model.tools == Some(true)));
        assert!(models.iter().any(|model| !model.efforts.is_empty()));
    }

    #[test]
    fn go_normalizes_only_text_chat_models() {
        let raw = json!({
            "id": "example", "name": "Example", "type": "chat",
            "modalities": {"input": ["text", "image/png"], "output": ["text"]},
            "capabilities": {"temperature": true, "top_p": true,
                "reasoning": {"effort": ["high", "high", "invalid", "low"]}},
            "limit": {"context": 100, "output": 50}, "go": {"training": true}
        });
        let model = go_model(&raw).unwrap();
        assert!(model.images && model.temperature && model.top_p && model.training);
        assert_eq!(model.efforts, ["high", "low"]);
        assert_eq!(model.context, Some(100));
        assert_eq!(positive(&json!(9_007_199_254_740_992_u64)), None);
        assert_eq!(positive(&json!(0)), None);
        let mut invalid = raw.clone();
        invalid["type"] = json!("embedding");
        assert!(go_model(&invalid).is_none());
        invalid = raw.clone();
        invalid["modalities"]["output"] = json!(["audio"]);
        assert!(go_model(&invalid).is_none());
        invalid = raw;
        invalid["modalities"]["input"] = json!(["image"]);
        assert!(go_model(&invalid).is_none());
    }

    #[test]
    fn provider_filters_and_metadata_are_conservative() {
        for id in ["gpt-4o", "gpt-5.6", "chatgpt-4o-latest", "o3", "o4-mini"] {
            assert!(openai_model(&json!({"id": id}), false).is_some());
        }
        for id in [
            "text-embedding-3-small",
            "gpt-4o-audio-preview",
            "gpt-image-1",
            "o3-pro-search",
            "o3-pro",
            "gpt-5-pro-2025-10-06",
            "gpt-5.2-codex",
            "o4-mini-deep-research",
            "whisper-1",
        ] {
            assert!(openai_model(&json!({"id": id}), false).is_none());
        }
        assert!(openai_model(&json!({"id": "custom/model"}), true).is_some());
        let claude = anthropic_model(&json!({"id": "claude-test", "display_name": "Claude",
            "capabilities": {"image_input": {"supported": true}, "effort": {"high": {"supported": true}}},
            "max_input_tokens": 42, "max_tokens": 12})).unwrap();
        assert!(claude.images);
        assert_eq!(claude.efforts, ["high"]);
        assert!(claude.stop);
        assert!(!claude.temperature);
        assert_eq!(claude.output, Some(12));
        let older_claude = anthropic_model(&json!({"id": "claude-sonnet-4-6"})).unwrap();
        assert!(older_claude.temperature && older_claude.top_p && older_claude.stop);
        assert!(anthropic_model(&json!({"id": "claude-test", "lifecycle": "retired"})).is_none());
        let router = openrouter_model(&json!({"id": "provider/model",
            "architecture": {"input_modalities": ["text", "image"], "output_modalities": ["text"]},
            "supported_parameters": ["temperature", "stop", "reasoning"],
            "reasoning": {"supported_efforts": ["high", "low", "unknown"]},
            "top_provider": {"max_completion_tokens": 80}
        }))
        .unwrap();
        assert!(router.images && router.temperature && router.stop && !router.top_p);
        assert_eq!(router.tools, Some(false));
        assert_eq!(
            tool_capability(&json!({"supported_parameters":["tools"]})),
            Some(true)
        );
        assert_eq!(
            tool_capability(&json!({"capabilities":{"tools":{"supported":false}}})),
            Some(false)
        );
        assert_eq!(tool_capability(&json!({})), None);
        assert_eq!(router.efforts, ["low", "high"]);
        assert_eq!(router.output, Some(80));
        assert!(openrouter_model(&json!({"id": "provider/model",
            "architecture": {"input_modalities": ["text"], "output_modalities": ["image"]}}))
        .is_none());
    }

    #[test]
    fn malformed_payloads_fail_closed_and_duplicate_ids_are_removed() {
        let mut models = Vec::new();
        let mut seen = HashSet::new();
        for malformed in [json!(null), json!({}), json!({"data": {}})] {
            assert_eq!(
                append_models(
                    &malformed,
                    |m| openai_model(m, true),
                    &mut models,
                    &mut seen
                ),
                Err("CHAT_CATALOG_UNAVAILABLE")
            );
        }
        append_models(
            &json!({"data": [{"id": "a"}, {"id": "a"}, {"id": "../bad"}, null]}),
            |m| openai_model(m, true),
            &mut models,
            &mut seen,
        )
        .unwrap();
        assert_eq!(models.len(), 1);
    }

    #[test]
    fn compatible_requires_https_public_pins_and_a_models_path() {
        let public: SocketAddr = "8.8.8.8:443".parse().unwrap();
        let local: SocketAddr = "127.0.0.1:443".parse().unwrap();
        assert!(compatible_url("https://example.com/v1/models", &[public]).is_ok());
        assert!(compatible_url("https://example.com/v1/models", &[]).is_err());
        assert!(compatible_url("https://example.com/v1/models", &[public, local]).is_err());
        for url in [
            "http://example.com/models",
            "https://user@example.com/models",
            "https://example.com/models?key=secret",
            "https://example.com/chat",
            "https://127.0.0.1/models",
            "https://[::1]/models",
        ] {
            assert!(compatible_url(url, &[public]).is_err(), "{url}");
        }
    }
}
