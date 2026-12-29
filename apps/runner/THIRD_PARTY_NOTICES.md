# Third-party notices

Savia Runner includes the Bun runtime. Its licensing and linked-library notices
are in BUN-LICENSE.md, copied from the Bun 1.5.0 distribution source
(https://github.com/oven-sh/bun/blob/bun-v1.5.0/LICENSE.md). The licenses for
xmldom, fflate, Noble Hashes, and the Tauri API are in the licenses directory.
The executable retains legal comments from bundled JavaScript dependencies.

The native inference executable uses [base64](https://github.com/marshallpierce/rust-base64), [reqwest](https://github.com/seanmonstar/reqwest), [serde_json](https://github.com/serde-rs/json), [tempfile](https://github.com/Stebalien/tempfile) and [Tokio](https://github.com/tokio-rs/tokio). The exact versions and sources of direct and transitive Rust dependencies appear in native/Cargo.lock. Each dependency is distributed under the terms in its upstream package.

The Linux audio converter invokes the server's FFmpeg installation to convert MP3 and M4A files.
