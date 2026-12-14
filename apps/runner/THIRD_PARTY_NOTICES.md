# Third-party notices

Savia Runner includes Node.js under the terms in NODE-LICENSE. The licenses for the xmldom, fflate, Noble Hashes, and Tauri API JavaScript libraries are in the licenses directory. The bundle also retains legal comments from dependencies when present.

The native inference executable uses [base64](https://github.com/marshallpierce/rust-base64), [reqwest](https://github.com/seanmonstar/reqwest), [serde_json](https://github.com/serde-rs/json), [tempfile](https://github.com/Stebalien/tempfile) and [Tokio](https://github.com/tokio-rs/tokio). The exact versions and sources of direct and transitive Rust dependencies appear in native/Cargo.lock. Each dependency is distributed under the terms in its upstream package.

The Linux audio converter invokes the server's FFmpeg installation to convert MP3 and M4A files.
