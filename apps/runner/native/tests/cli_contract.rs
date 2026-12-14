use std::io::Write;
use std::process::{Command, Stdio};

fn invoke(input: &str) -> (bool, String, String) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_savia-runner-inference"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("launch inference CLI");
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    (
        output.status.success(),
        String::from_utf8(output.stdout).unwrap(),
        String::from_utf8(output.stderr).unwrap(),
    )
}

#[test]
fn readiness_operation_returns_only_a_json_boolean() {
    let (success, stdout, stderr) = invoke(r#"{"operation":"runner_ai_ready","args":{}}"#);
    assert!(success, "{stderr}");
    assert!(matches!(stdout.trim(), "true" | "false"));
    assert!(stderr.is_empty());
}

#[test]
fn invalid_operations_emit_a_fixed_error_without_echoing_input() {
    let payload = r#"{"operation":"unknown","args":{"secret":"never print this"}}"#;
    let (success, stdout, stderr) = invoke(payload);
    assert!(!success);
    assert!(stdout.is_empty());
    assert_eq!(stderr.trim(), "RUNNER_AI_INVALID_REQUEST");
    assert!(!stderr.contains("never print this"));
}

#[test]
fn audio_conversion_readiness_is_a_json_boolean() {
    let (success, stdout, stderr) =
        invoke(r#"{"operation":"runner_audio_conversion_ready","args":{}}"#);
    assert!(success, "{stderr}");
    assert!(matches!(stdout.trim(), "true" | "false"));
    assert!(stderr.is_empty());
}
