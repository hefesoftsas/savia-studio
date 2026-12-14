use std::io::{self, Read, Write};

const MAX_INPUT_BYTES: u64 = 70_000_000;

#[tokio::main]
async fn main() -> std::process::ExitCode {
    let mut input = Vec::new();
    if io::stdin()
        .take(MAX_INPUT_BYTES + 1)
        .read_to_end(&mut input)
        .is_err()
        || input.len() as u64 > MAX_INPUT_BYTES
    {
        return fail("RUNNER_AI_REQUEST_TOO_LARGE");
    }

    let request = match serde_json::from_slice(&input) {
        Ok(request) => request,
        Err(_) => return fail("RUNNER_AI_INVALID_REQUEST"),
    };
    let result = match savia_runner_inference::execute_cli_request(request).await {
        Ok(result) => result,
        Err(code) => return fail(code),
    };
    let mut stdout = io::stdout().lock();
    if serde_json::to_writer(&mut stdout, &result).is_err() || writeln!(stdout).is_err() {
        return fail("RUNNER_AI_UNAVAILABLE");
    }
    std::process::ExitCode::SUCCESS
}

fn fail(code: &str) -> std::process::ExitCode {
    let safe = match code {
        "RUNNER_AI_REQUEST_TOO_LARGE"
        | "RUNNER_AI_INVALID_REQUEST"
        | "RUNNER_AI_UNAVAILABLE"
        | "RUNNER_AI_NOT_CONFIGURED"
        | "RUNNER_AI_UNSUPPORTED_MODALITY"
        | "RUNNER_AI_UNSUPPORTED_REQUEST_FIELD"
        | "RUNNER_AI_UNSUPPORTED_TOOL"
        | "RUNNER_AI_INVALID_RESPONSE"
        | "RUNNER_AI_RESPONSE_TOO_LARGE"
        | "RUNNER_AI_AUDIO_CONVERSION_FAILED"
        | "RUNNER_AI_AUDIO_CONVERSION_TIMEOUT"
        | "RUNNER_AI_UPSTREAM_FAILED" => code,
        _ => "RUNNER_AI_UNAVAILABLE",
    };
    let _ = writeln!(io::stderr().lock(), "{safe}");
    std::process::ExitCode::FAILURE
}
