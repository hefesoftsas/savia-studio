use serde_json::Value;

#[tauri::command]
pub fn runner_ai_ready() -> bool {
    savia_runner_inference::runner_ai_ready()
}

#[tauri::command]
pub async fn runner_ai_generate(
    request: Value,
    session_id: String,
    model: Option<String>,
) -> Result<Value, String> {
    savia_runner_inference::runner_ai_generate(request, session_id, model).await
}

#[tauri::command]
pub async fn runner_ai_analyze_pdf(
    filename: String,
    system: String,
    prompt: String,
    pdf_base64: String,
    session_id: String,
    model: Option<String>,
) -> Result<Value, String> {
    savia_runner_inference::runner_ai_analyze_pdf(
        filename, system, prompt, pdf_base64, session_id, model,
    )
    .await
}

#[tauri::command]
pub async fn runner_ai_transcribe_audio(
    format: String,
    language: Option<String>,
    audio_base64: String,
    session_id: String,
    model: Option<String>,
) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        savia_runner_inference::runner_ai_transcribe_audio_with_ogg_converter(
            format,
            language,
            audio_base64,
            session_id,
            model,
            decode_captured_ogg,
        )
        .await
    }
    #[cfg(not(target_os = "macos"))]
    {
        savia_runner_inference::runner_ai_transcribe_audio(
            format,
            language,
            audio_base64,
            session_id,
            model,
        )
        .await
    }
}

#[cfg(target_os = "macos")]
fn decode_captured_ogg(ogg: &[u8]) -> Result<Vec<u8>, &'static str> {
    let samples =
        crate::capture::codec::decode_preview_pcm(ogg).map_err(|_| "RUNNER_AI_INVALID_REQUEST")?;
    let mut pcm = Vec::with_capacity(samples.len() * 2);
    for sample in samples {
        pcm.extend_from_slice(&sample.to_le_bytes());
    }
    crate::capture::audio::wav(&pcm, 48_000).map_err(|_| "RUNNER_AI_INVALID_REQUEST")
}

#[path = "chat_stream.rs"]
mod chat_stream;
pub use chat_stream::{AgentStep, ChatRegistry};

#[tauri::command]
pub async fn chat_generate(
    request: Value,
    session_id: String,
    request_id: String,
    model: String,
    provider: Option<String>,
    training_confirmed: Option<bool>,
    agent: Option<AgentStep>,
    on_delta: tauri::ipc::Channel<String>,
    state: tauri::State<'_, ChatRegistry>,
    providers: tauri::State<'_, crate::chat_providers::ChatProviders>,
) -> Result<Value, String> {
    let (_guard, cancellation) = state.start(&request_id).map_err(str::to_owned)?;
    let provider = provider.as_deref().unwrap_or("opencode-go");
    #[cfg(feature = "personal-chatgpt")]
    if provider.starts_with("chatgpt-") {
        state.bind_plan(&request_id, provider);
    }
    let (round, mut pending) = if let Some(step) = agent {
        let (round, guard) = state
            .agent_round(step, &request_id, &session_id, provider, &model, &request)
            .map_err(str::to_owned)?;
        (Some(round), Some(guard))
    } else {
        (None, None)
    };
    let target = providers
        .target(
            provider,
            &model,
            &request,
            training_confirmed.unwrap_or(false),
            round.is_some(),
        )
        .await?;
    let channel_cancellation = cancellation.clone();
    let result = savia_runner_inference::provider_chat_step(
        request,
        &session_id,
        &model,
        target,
        round,
        cancellation.clone(),
        move |delta| {
            if on_delta.send(delta.to_owned()).is_err() {
                channel_cancellation.cancel();
            }
        },
    )
    .await;
    if let (Some(guard), Ok(value)) = (pending.as_mut(), &result) {
        if value.get("finishReason").and_then(Value::as_str) == Some("toolCalls")
            && !cancellation.is_cancelled()
        {
            guard.wait_for_results();
        }
    }
    #[cfg(feature = "personal-chatgpt")]
    if let Err(error) = &result {
        if provider.starts_with("chatgpt-") {
            providers.plan.on_error(provider, error).await;
        }
    }
    result.map_err(str::to_owned)
}

#[tauri::command]
pub fn chat_cancel(request_id: String, state: tauri::State<'_, ChatRegistry>) -> bool {
    state.cancel(&request_id)
}

#[tauri::command]
pub fn chat_agent_end(run_id: String, state: tauri::State<'_, ChatRegistry>) {
    state.end_agent(&run_id);
}
