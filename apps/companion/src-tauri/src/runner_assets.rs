use crate::backend::{validate_origin, validate_token};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{header, redirect, Client, Url};
use serde_json::Value;
use std::time::Duration;

const MAX_ASSET_BYTES: usize = 16 * 1024 * 1024;
const MAX_ASSET_REQUEST_BYTES: usize = 25 * 1024 * 1024;
const ASSET_CONTENT_TYPE: &str = "application/octet-stream";
const MAX_ARTIFACT_BYTES: usize = 16 * 1024 * 1024;
const MAX_ARTIFACT_BASE64_BYTES: usize = ((MAX_ARTIFACT_BYTES + 2) / 3) * 4;
const MAX_RECEIPT_BYTES: usize = 8 * 1024;

fn is_uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

fn asset_url(origin: &str, job_id: &str, lease: &str, asset_id: &str) -> Result<Url, String> {
    let mut url = validate_origin(origin)?;
    if !is_uuid(job_id) || !is_uuid(lease) {
        return Err("Invalid Runner job or lease".into());
    }
    if asset_id.len() > 128
        || !asset_id
            .bytes()
            .next()
            .is_some_and(|byte| byte.is_ascii_alphanumeric())
        || !asset_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Err("Invalid Runner asset identifier".into());
    }
    url.set_path(&format!("/v1/companion/runner/jobs/{job_id}/assets"));
    Ok(url)
}

fn requested_asset_limit(requested: Option<usize>) -> Result<usize, String> {
    let max_bytes = requested.unwrap_or(MAX_ASSET_BYTES);
    if max_bytes == 0 || max_bytes > MAX_ASSET_REQUEST_BYTES {
        return Err("Invalid Runner asset size limit".into());
    }
    Ok(max_bytes)
}

fn artifact_url(origin: &str, job_id: &str, lease: &str, index: u16) -> Result<Url, String> {
    let mut url = validate_origin(origin)?;
    if !is_uuid(job_id) || !is_uuid(lease) {
        return Err("Invalid Runner job or lease".into());
    }
    if index > 255 {
        return Err("Invalid Runner artifact index".into());
    }
    url.set_path(&format!(
        "/v1/companion/runner/jobs/{job_id}/artifacts/{index}"
    ));
    Ok(url)
}

fn validate_artifact_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.chars().count() > 255
        || name == "."
        || name == ".."
        || name
            .chars()
            .any(|character| character.is_control() || character == '/' || character == '\\')
    {
        return Err("Invalid Runner artifact filename".into());
    }
    Ok(())
}

fn encode_artifact_name(name: &str) -> String {
    let mut encoded = String::with_capacity(name.len());
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            )
        {
            encoded.push(char::from(byte));
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

pub(crate) async fn upload(
    origin: &str,
    token: &str,
    job_id: &str,
    lease: &str,
    index: u16,
    name: &str,
    bytes_base64: &str,
) -> Result<Value, String> {
    let url = artifact_url(origin, job_id, lease, index)?;
    validate_token(token)?;
    validate_artifact_name(name)?;
    if bytes_base64.len() > MAX_ARTIFACT_BASE64_BYTES {
        return Err("Runner artifact exceeds the size limit".into());
    }
    let bytes = STANDARD
        .decode(bytes_base64)
        .map_err(|_| "Invalid Runner artifact bytes".to_string())?;
    if bytes.is_empty() {
        return Err("Runner artifact must not be empty".into());
    }
    if bytes.len() > MAX_ARTIFACT_BYTES {
        return Err("Runner artifact exceeds the size limit".into());
    }
    let artifact_size = bytes.len();
    let client = Client::builder()
        .redirect(redirect::Policy::none())
        .timeout(Duration::from_secs(75))
        .build()
        .map_err(|_| "Could not initialize Runner artifact upload".to_string())?;
    let mut response = client
        .put(url)
        .bearer_auth(token)
        .header(header::CONTENT_TYPE, ASSET_CONTENT_TYPE)
        .header("x-savia-runner-lease", lease)
        .header("x-savia-runner-filename", encode_artifact_name(name))
        .body(bytes)
        .send()
        .await
        .map_err(|_| "Runner artifact upload failed".to_string())?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!(
            "Runner artifact upload returned HTTP {}",
            response.status().as_u16()
        ));
    }
    if response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.split(';').next().unwrap_or_default().trim())
        != Some("application/json")
    {
        return Err("Unexpected Runner artifact receipt content type".into());
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RECEIPT_BYTES as u64)
    {
        return Err("Runner artifact receipt exceeds the size limit".into());
    }
    let mut receipt_bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Runner artifact receipt was interrupted".to_string())?
    {
        if chunk.len() > MAX_RECEIPT_BYTES - receipt_bytes.len() {
            return Err("Runner artifact receipt exceeds the size limit".into());
        }
        receipt_bytes.extend_from_slice(&chunk);
    }
    let receipt: Value = serde_json::from_slice(&receipt_bytes)
        .map_err(|_| "Invalid Runner artifact receipt".to_string())?;
    let data = receipt
        .get("data")
        .ok_or_else(|| "Invalid Runner artifact receipt".to_string())?;
    if data.get("index").and_then(Value::as_u64) != Some(index as u64)
        || data.get("name").and_then(Value::as_str) != Some(name)
        || data.get("size").and_then(Value::as_u64) != Some(artifact_size as u64)
        || !data
            .get("sha256")
            .and_then(Value::as_str)
            .is_some_and(|hash| {
                hash.len() == 64
                    && hash
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            })
    {
        return Err("Invalid Runner artifact receipt".into());
    }
    Ok(receipt)
}

pub(crate) async fn download(
    origin: &str,
    token: &str,
    job_id: &str,
    lease: &str,
    asset_id: &str,
    requested_max_bytes: Option<usize>,
) -> Result<Vec<u8>, String> {
    let max_bytes = requested_asset_limit(requested_max_bytes)?;
    let url = asset_url(origin, job_id, lease, asset_id)?;
    validate_token(token)?;
    let client = Client::builder()
        .redirect(redirect::Policy::none())
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| "Could not initialize Runner asset download".to_string())?;
    let mut response = client
        .post(url)
        .bearer_auth(token)
        .header(header::ACCEPT, ASSET_CONTENT_TYPE)
        .json(&serde_json::json!({ "lease": lease, "assetId": asset_id }))
        .send()
        .await
        .map_err(|_| "Runner asset download failed".to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "Runner asset download returned HTTP {}",
            response.status().as_u16()
        ));
    }
    if response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        != Some(ASSET_CONTENT_TYPE)
    {
        return Err("Unexpected Runner asset content type".into());
    }
    if response
        .content_length()
        .is_some_and(|length| length > max_bytes as u64)
    {
        return Err("Runner asset exceeds the size limit".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Runner asset download was interrupted".to_string())?
    {
        if chunk.len() > max_bytes - bytes.len() {
            return Err("Runner asset exceeds the size limit".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        thread,
    };

    const JOB: &str = "2f33aa80-82ad-497f-82d5-703a3250c651";
    const LEASE: &str = "2f33aa80-82ad-497f-82d5-703a3250c652";

    fn download_from_test_server(
        response: Vec<u8>,
        requested_max_bytes: Option<usize>,
    ) -> Result<Vec<u8>, String> {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let peer = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = BufReader::new(&socket);
            let mut method_and_path = String::new();
            request.read_line(&mut method_and_path).unwrap();
            assert_eq!(
                method_and_path,
                format!("POST /v1/companion/runner/jobs/{JOB}/assets HTTP/1.1\r\n")
            );
            let mut authorized = false;
            let mut body_length = 0;
            loop {
                let mut line = String::new();
                assert_ne!(request.read_line(&mut line).unwrap(), 0);
                if line == "\r\n" {
                    break;
                }
                let header = line.trim().to_ascii_lowercase();
                authorized |= header == "authorization: bearer example-token";
                if let Some(value) = header.strip_prefix("content-length:") {
                    body_length = value.trim().parse().unwrap();
                }
            }
            assert!(authorized);
            let mut body = vec![0; body_length];
            request.read_exact(&mut body).unwrap();
            assert_eq!(
                serde_json::from_slice::<serde_json::Value>(&body).unwrap(),
                serde_json::json!({ "lease": LEASE, "assetId": "asset_12" })
            );
            socket.write_all(&response).unwrap();
        });
        let result = tauri::async_runtime::block_on(download(
            &origin,
            "example-token",
            JOB,
            LEASE,
            "asset_12",
            requested_max_bytes,
        ));
        peer.join().unwrap();
        result
    }

    fn upload_to_test_server(response: Vec<u8>) -> Result<serde_json::Value, String> {
        const NAME: &str = "propuesta ñ.docx";
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let peer = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = BufReader::new(&socket);
            let mut method_and_path = String::new();
            request.read_line(&mut method_and_path).unwrap();
            assert_eq!(
                method_and_path,
                format!("PUT /v1/companion/runner/jobs/{JOB}/artifacts/7 HTTP/1.1\r\n")
            );
            let mut authorized = false;
            let mut lease = false;
            let mut filename = false;
            let mut content_type = false;
            let mut body_length = 0;
            loop {
                let mut line = String::new();
                assert_ne!(request.read_line(&mut line).unwrap(), 0);
                if line == "\r\n" {
                    break;
                }
                let header = line.trim().to_ascii_lowercase();
                authorized |= header == "authorization: bearer example-token";
                lease |= header == format!("x-savia-runner-lease: {LEASE}");
                filename |= header == "x-savia-runner-filename: propuesta%20%c3%b1.docx";
                content_type |= header == "content-type: application/octet-stream";
                if let Some(value) = header.strip_prefix("content-length:") {
                    body_length = value.trim().parse().unwrap();
                }
            }
            assert!(authorized && lease && filename && content_type);
            let mut body = vec![0; body_length];
            request.read_exact(&mut body).unwrap();
            assert_eq!(body, [0, 128, 255]);
            socket.write_all(&response).unwrap();
        });
        let result = tauri::async_runtime::block_on(upload(
            &origin,
            "example-token",
            JOB,
            LEASE,
            7,
            NAME,
            &STANDARD.encode([0_u8, 128, 255]),
        ));
        peer.join().unwrap();
        result
    }

    #[test]
    fn keeps_asset_requests_on_the_fixed_savia_route() {
        let url = asset_url("https://savia.example", JOB, LEASE, "asset_12").unwrap();
        assert_eq!(
            url.as_str(),
            format!("https://savia.example/v1/companion/runner/jobs/{JOB}/assets")
        );
        for bad in [
            "https://other.example/path",
            "../other",
            "asset.with.dot",
            "",
        ] {
            assert!(asset_url("https://savia.example", JOB, LEASE, bad).is_err());
        }
        assert!(asset_url("https://savia.example", "../other", LEASE, "asset").is_err());
        assert!(asset_url("https://savia.example", JOB, "invalid", "asset").is_err());
        assert!(asset_url("http://savia.example", JOB, LEASE, "asset").is_err());
    }

    #[test]
    fn keeps_artifact_uploads_on_the_fixed_savia_route() {
        let url = artifact_url("https://savia.example", JOB, LEASE, 255).unwrap();
        assert_eq!(
            url.as_str(),
            format!("https://savia.example/v1/companion/runner/jobs/{JOB}/artifacts/255")
        );
        for bad in ["", ".", "..", "a/b", "a\\b", "line\nname"] {
            assert!(validate_artifact_name(bad).is_err());
        }
        assert_eq!(
            encode_artifact_name("propuesta ñ.docx"),
            "propuesta%20%C3%B1.docx"
        );
        assert!(artifact_url("https://savia.example", JOB, LEASE, 256).is_err());
        assert!(artifact_url("https://savia.example", "../other", LEASE, 0).is_err());
        assert!(artifact_url("http://savia.example", JOB, LEASE, 0).is_err());
    }

    #[test]
    fn reads_binary_assets_and_rejects_oversized_responses() {
        let response = |size, content: &[u8]| {
            let mut bytes = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n"
            ).into_bytes();
            bytes.extend_from_slice(content);
            bytes
        };
        assert_eq!(
            download_from_test_server(response(3, &[0, 128, 255]), None).unwrap(),
            [0, 128, 255]
        );
        assert!(
            download_from_test_server(response(MAX_ASSET_BYTES + 1, &[]), None)
                .unwrap_err()
                .contains("limit")
        );
    }

    #[test]
    fn explicitly_requested_asset_limit_is_bounded_and_applied() {
        let bytes = vec![7_u8; MAX_ASSET_BYTES + 1];
        let mut response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            bytes.len()
        )
        .into_bytes();
        response.extend_from_slice(&bytes);
        assert_eq!(
            download_from_test_server(response, Some(MAX_ASSET_BYTES + 1))
                .unwrap()
                .len(),
            MAX_ASSET_BYTES + 1
        );
        assert_eq!(requested_asset_limit(None).unwrap(), MAX_ASSET_BYTES);
        assert_eq!(
            requested_asset_limit(Some(MAX_ASSET_REQUEST_BYTES)).unwrap(),
            MAX_ASSET_REQUEST_BYTES
        );
        assert!(requested_asset_limit(Some(0)).is_err());
        assert!(requested_asset_limit(Some(MAX_ASSET_REQUEST_BYTES + 1)).is_err());
    }

    #[test]
    fn does_not_follow_download_redirects() {
        let result = download_from_test_server(
            b"HTTP/1.1 307 Temporary Redirect\r\nLocation: http://127.0.0.1:1/private\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                .to_vec(),
            None,
        );
        assert_eq!(
            result.unwrap_err(),
            "Runner asset download returned HTTP 307"
        );
    }

    #[test]
    fn uploads_binary_artifacts_and_returns_the_receipt() {
        let body = serde_json::json!({
            "data": {
                "index": 7,
                "name": "propuesta ñ.docx",
                "size": 3,
                "sha256": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
            }
        })
        .to_string();
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        )
        .into_bytes();
        let receipt = upload_to_test_server(response).unwrap();
        assert_eq!(receipt["data"]["index"], 7);
        assert_eq!(receipt["data"]["name"], "propuesta ñ.docx");
        assert_eq!(receipt["data"]["size"], 3);
    }

    #[test]
    fn rejects_oversized_artifacts_before_sending() {
        let result = tauri::async_runtime::block_on(upload(
            "https://savia.example",
            "example-token",
            JOB,
            LEASE,
            0,
            "file.bin",
            &STANDARD.encode(vec![0_u8; MAX_ARTIFACT_BYTES + 1]),
        ));
        assert_eq!(
            result.unwrap_err(),
            "Runner artifact exceeds the size limit"
        );
    }
}
