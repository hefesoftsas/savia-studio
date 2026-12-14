use serde_json::Value;

#[tauri::command]
pub fn runner_ai_ready() -> bool {
    savia_runner_inference::runner_ai_ready()
}

#[tauri::command]
pub async fn runner_ai_generate(request: Value, session_id: String) -> Result<Value, String> {
    savia_runner_inference::runner_ai_generate(request, session_id).await
}

#[tauri::command]
pub async fn runner_ai_analyze_pdf(
    filename: String,
    system: String,
    prompt: String,
    pdf_base64: String,
    session_id: String,
) -> Result<Value, String> {
    savia_runner_inference::runner_ai_analyze_pdf(
        filename,
        system,
        prompt,
        pdf_base64,
        session_id,
    )
    .await
}

#[tauri::command]
pub async fn runner_ai_transcribe_audio(
    format: String,
    language: Option<String>,
    audio_base64: String,
    session_id: String,
) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        savia_runner_inference::runner_ai_transcribe_audio_with_ogg_converter(
            format,
            language,
            audio_base64,
            session_id,
            decode_captured_ogg,
        )
        .await
    }
    #[cfg(not(target_os = "macos"))]
    {
        savia_runner_inference::runner_ai_transcribe_audio(format, language, audio_base64, session_id)
            .await
    }
}

#[cfg(target_os = "macos")]
fn decode_captured_ogg(ogg: &[u8]) -> Result<Vec<u8>, &'static str> {
    let samples = crate::capture::codec::decode_preview_pcm(ogg)
        .map_err(|_| "RUNNER_AI_INVALID_REQUEST")?;
    let mut pcm = Vec::with_capacity(samples.len() * 2);
    for sample in samples {
        pcm.extend_from_slice(&sample.to_le_bytes());
    }
    crate::capture::audio::wav(&pcm, 48_000).map_err(|_| "RUNNER_AI_INVALID_REQUEST")
}
