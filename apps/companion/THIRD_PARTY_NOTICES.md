# Third-party notices

Savia Companion uses the Rust crates below. Versions are pinned in
[`src-tauri/Cargo.lock`](src-tauri/Cargo.lock); license identifiers and source
repositories were checked against the matching published crate manifests.
The links point to the upstream project or its license file. No third-party
source files are copied into this repository.

| Crate              | Version | License                                             | Upstream                                                     |
| ------------------ | ------: | --------------------------------------------------- | ------------------------------------------------------------ |
| `base64`           |  0.22.1 | MIT OR Apache-2.0                                   | [rust-base64](https://github.com/marshallpierce/rust-base64) |
| `cpal`             |  0.16.0 | Apache-2.0                                          | [cpal](https://github.com/RustAudio/cpal)                    |
| `objc2`            |   0.6.4 | MIT                                                 | [objc2](https://github.com/madsmtm/objc2)                    |
| `objc2-app-kit`    |   0.3.2 | Zlib OR Apache-2.0 OR MIT                           | [objc2](https://github.com/madsmtm/objc2)                    |
| `objc2-foundation` |   0.3.2 | MIT                                                 | [objc2](https://github.com/madsmtm/objc2)                    |
| `reqwest`          | 0.12.28 | MIT OR Apache-2.0                                   | [reqwest](https://github.com/seanmonstar/reqwest)            |
| `ring`             | 0.17.14 | Apache-2.0 AND ISC                                  | [ring](https://github.com/briansmith/ring)                   |
| `ruopus`           |   0.1.2 | MIT                                                 | [ruopus](https://github.com/jmg049/ruopus)                   |
| `rubato`           |   5.0.1 | MIT OR Apache-2.0                                   | [rubato](https://github.com/HEnquist/rubato)                 |
| `rustix`           |   1.1.5 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT | [rustix](https://github.com/bytecodealliance/rustix)         |
| `serde`            | 1.0.229 | MIT OR Apache-2.0                                   | [serde](https://github.com/serde-rs/serde)                   |
| `serde_json`       | 1.0.151 | MIT OR Apache-2.0                                   | [serde_json](https://github.com/serde-rs/json)               |
| `tauri`            |  2.12.1 | Apache-2.0 OR MIT                                   | [Tauri](https://github.com/tauri-apps/tauri)                 |
| `tauri-build`      |   2.7.1 | Apache-2.0 OR MIT                                   | [Tauri](https://github.com/tauri-apps/tauri)                 |
| `tempfile`         |  3.27.0 | MIT OR Apache-2.0                                   | [tempfile](https://github.com/Stebalien/tempfile)            |
| `time`             |  0.3.55 | MIT OR Apache-2.0                                   | [time](https://github.com/time-rs/time)                      |
| `tokio`            |  1.54.1 | MIT                                                 | [Tokio](https://github.com/tokio-rs/tokio)                   |
| `url`              |   2.5.8 | MIT OR Apache-2.0                                   | [url](https://github.com/servo/rust-url)                     |
| `uuid`             |  1.26.1 | Apache-2.0 OR MIT                                   | [uuid](https://github.com/uuid-rs/uuid)                      |
| `wasapi`           |  0.24.0 | MIT                                                 | [wasapi-rs](https://github.com/HEnquist/wasapi-rs)           |
| `windows-sys`      |  0.61.2 | MIT OR Apache-2.0                                   | [windows-rs](https://github.com/microsoft/windows-rs)        |
| `zeroize`          |   1.9.0 | Apache-2.0 OR MIT                                   | [RustCrypto utilities](https://github.com/RustCrypto/utils)  |

Desktop Chat also uses [react-markdown](https://github.com/remarkjs/react-markdown)
10.1.0, [remark-gfm](https://github.com/remarkjs/remark-gfm) 4.0.1 and
[Zod](https://github.com/colinhacks/zod) 4.5.4, all under the MIT license.
The optional local importer uses [yaml](https://github.com/eemeli/yaml) 2.9.0
(ISC) and [smol-toml](https://github.com/squirrelchat/smol-toml) 1.9.1
(BSD-3-Clause). Their license notices appear below.
The [Pi](https://github.com/earendil-works/pi) agent runtime includes
`@earendil-works/pi-agent-core`, `@earendil-works/pi-ai` and
`@earendil-works/pi-schema` 1.11.0 under the MIT license. The workspace
lockfile records the resolved JavaScript dependency versions.

The black and white ChatGPT sign-in marks are OpenAI assets from its
[official button examples](https://developers.openai.com/siwc/website).
The personal build uses them for sign-in and plan usage as described in
[OpenAI's design guidance](https://developers.openai.com/siwc/ui-ux-guidelines).
The marks belong to OpenAI and are outside Savia's software license.

The macOS capture helper uses the system-provided AVFoundation and Core Audio
frameworks; it does not bundle those frameworks. `cpal`'s macOS backend also
uses the upstream [`coreaudio-rs`](https://github.com/RustAudio/coreaudio-rs)
crate (MIT OR Apache-2.0). The Windows system-audio backend uses the pinned
`wasapi` crate above.

Transitive Rust dependencies are pinned by `Cargo.lock` and distributed under
the license expressions declared by their respective upstream crate manifests.
Their sources and license files are available from the registry package URLs
recorded in the lockfile. In particular, the Tauri/WebView dependency graph
includes dependencies under MPL-2.0, Unicode-3.0, ISC, Zlib, and CDLA-Permissive-2.0
in addition to MIT and Apache-2.0; each remains under its upstream license.

## yaml

```text
Copyright Eemeli Aro <eemeli@gmail.com>

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

## smol-toml

```text
Copyright (c) Squirrel Chat et al., All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software without
   specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
