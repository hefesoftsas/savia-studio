use super::*;
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    thread,
    time::Duration,
};

fn receive(socket: &mut TcpStream) -> (String, Value) {
    socket
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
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
    let len = headers
        .lines()
        .find_map(|line| line.strip_prefix("content-length: "))
        .unwrap()
        .parse::<usize>()
        .unwrap();
    while bytes.len() < end + len {
        let n = socket.read(&mut buf).unwrap();
        assert!(n > 0);
        bytes.extend_from_slice(&buf[..n]);
    }
    (
        headers,
        serde_json::from_slice(&bytes[end..end + len]).unwrap(),
    )
}

#[tokio::test]
async fn headers_are_scoped_to_each_provider() {
    for kind in 0..3 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let (headers, body) = receive(&mut socket);
            assert_eq!(body["model"], "test-model");
            assert!(!body.to_string().contains("secret-key"));
            assert!(!body.to_string().contains("session-id"));
            match kind {
                0 => {
                    assert!(headers.contains("authorization: bearer secret-key"));
                    assert!(headers.contains("x-opencode-session: session-id"));
                    assert!(!headers.contains("x-api-key:"));
                }
                1 => {
                    assert!(headers.contains("authorization: bearer secret-key"));
                    assert!(!headers.contains("x-opencode-session:"));
                    assert!(!headers.contains("x-api-key:"));
                }
                _ => {
                    assert!(headers.contains("x-api-key: secret-key"));
                    assert!(headers.contains("anthropic-version: 2023-06-01"));
                    assert!(!headers.contains("authorization:"));
                    assert!(!headers.contains("x-opencode-session:"));
                }
            }
            let body = if kind == 2 {
                r#"{"role":"assistant","content":[{"type":"thinking","thinking":"private"},{"type":"text","text":"answer"}],"stop_reason":"end_turn","usage":{"input_tokens":2,"output_tokens":3}}"#
            } else {
                r#"{"choices":[{"index":0,"message":{"role":"assistant","content":"answer","reasoning":"private"},"finish_reason":"stop"}]}"#
            };
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
        });
        let auth = match kind {
            0 => WireAuth::Go {
                key: "secret-key".into(),
                session: "session-id".into(),
            },
            1 => WireAuth::Bearer("secret-key".into()),
            _ => WireAuth::Anthropic("secret-key".into()),
        };
        let protocol = if kind == 2 {
            WireProtocol::Anthropic
        } else {
            WireProtocol::Chat
        };
        let mut deltas = Vec::new();
        let client = Client::builder()
            .no_proxy()
            .redirect(redirect::Policy::none())
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let result = send_provider_chat(
            client,
            &url,
            json!({"model":"test-model"}),
            auth,
            protocol,
            |s| deltas.push(s.to_owned()),
        )
        .await
        .unwrap();
        server.join().unwrap();
        assert_eq!(result["text"], "answer");
        assert_eq!(deltas, ["answer"]);
        assert!(!result.to_string().contains("private"));
    }
}

fn anthropic_events() -> Vec<Value> {
    vec![
        json!({"type":"message_start","message":{"role":"assistant","usage":{"input_tokens":2,"cache_read_input_tokens":3,"output_tokens":1}}}),
        json!({"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}),
        json!({"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"private"}}),
        json!({"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"private"}}),
        json!({"type":"content_block_stop","index":0}),
        json!({"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}),
        json!({"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Hola 🌎"}}),
        json!({"type":"content_block_stop","index":1}),
        json!({"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":4}}),
        json!({"type":"message_stop"}),
    ]
}

#[test]
fn anthropic_stream_emits_only_public_text_and_validates_lifecycle() {
    let body: String = anthropic_events()
        .iter()
        .map(|e| format!("data: {e}\r\n\r\n"))
        .collect();
    let mut parser = SseParser {
        anthropic: Some(anthropic::AnthropicStream::default()),
        ..Default::default()
    };
    let mut deltas = Vec::new();
    for byte in body.as_bytes() {
        parser
            .feed(&[*byte], &mut |s| deltas.push(s.to_owned()))
            .unwrap();
    }
    assert_eq!(deltas, ["Hola 🌎"]);
    assert_eq!(
        parser.output().unwrap(),
        json!({"text":"Hola 🌎","finishReason":"length","usage":{"promptTokens":5,"completionTokens":4}})
    );
    for event in [
        json!({"type":"message_stop"}),
        json!({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"bad"}}),
        json!({"type":"error","error":{"type":"rate_limit_error","message":"secret"}}),
    ] {
        let mut parser = SseParser {
            anthropic: Some(anthropic::AnthropicStream::default()),
            ..Default::default()
        };
        assert!(parser
            .feed(format!("data: {event}\n\n").as_bytes(), &mut |_| panic!(
                "unexpected output"
            ))
            .is_err());
    }
    let mut parser = SseParser {
        anthropic: Some(anthropic::AnthropicStream::default()),
        ..Default::default()
    };
    for event in anthropic_events().iter().take(9) {
        parser
            .feed(format!("data: {event}\n\n").as_bytes(), &mut |_| {})
            .unwrap();
    }
    assert!(parser.output().is_err());
}

#[tokio::test]
async fn provider_cancellation_closes_pending_request() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let cancel = ChatCancellation::default();
    let server_cancel = cancel.clone();
    let server = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        receive(&mut socket);
        server_cancel.cancel();
        let mut buf = [0; 1024];
        match socket.read(&mut buf) {
            Ok(0) => (),
            Err(e) if e.kind() == std::io::ErrorKind::ConnectionReset => (),
            other => panic!("connection remained open: {other:?}"),
        }
    });
    let result = isolated_provider_chat(
        url,
        json!({"model":"test"}),
        WireAuth::Bearer("test".into()),
        WireProtocol::Chat,
        None,
        None,
        cancel,
        |_| {},
    )
    .await;
    assert_eq!(result, Err(CANCELLED));
    server.join().unwrap();
}
