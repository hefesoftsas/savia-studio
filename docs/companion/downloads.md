# Savia Companion downloads

The Integrations page lists the latest published Companion preview from the
same-origin `/companion-downloads.json` endpoint. Savia fetches the public
GitHub Releases catalog on the server and caches it for ten minutes, so browser
visits do not consume users' shared GitHub API quota. Concurrent refreshes share
one in-flight request. Request credentials are never forwarded to GitHub.
The Apps tab links to the release notes for the same complete set of downloads
so users can check signing details before installing.

If the public API is throttled or unavailable, the server checks the repository's
Atom feed and verifies the prerelease label on GitHub. It requests only metadata
for the three expected installers. All fetches use manual redirect handling.
Only a download's redirect to this repository's GitHub asset storage is accepted
for a single HEAD request. Temporary links never enter the catalog. The server
rejects incomplete sets, unexpected redirects and mismatched file names.
If discovery fails, the Apps tab offers a retry and a link to GitHub Releases.

Create preview releases from the repository's `main` branch by running the
**Companion downloads** workflow in GitHub Actions. A run publishes a new immutable `companion-preview-*` prerelease
only after Android, Windows x64 and macOS Apple silicon builds all succeed and
all three installers are present. A failed or incomplete run is not published.

Native desktop bundles include platform icon assets generated from
`apps/admin/public/savia-icon-512-v3.png` with `tauri icon`: ICO for Windows,
ICNS for macOS, and PNG sizes for the application bundle.

The workflow requires the repository Actions variable
`SAVIA_MOBILE_CLIENT_ID`. Set it to the OAuth client ID used by the mobile app;
the workflow stops before compiling Android if the variable is missing. It is
not a secret and must not contain a client secret. Without this variable, the
Android job fails and no release is published. No provider API keys or other
runtime credentials are embedded in these downloads.

These builds are public previews. The Android APK uses a generated debug
signing key that can change between builds, so upgrades are not guaranteed.
The Windows installer is unsigned. Without Apple Developer ID credentials,
the macOS app uses an ad hoc signature and has no notarization. Expect
operating system security warnings. Hardware and provider qualification
remain separate release gates.

## macOS Gatekeeper and installer size

The fallback signature seals the app bundle and preserves its microphone
entitlement. It does not identify a verified developer. Gatekeeper may
block a downloaded preview. Follow your organization's installation policy.

To distribute a Developer ID build, configure these repository secrets so the
**Companion downloads** workflow can sign and notarize the macOS job with
Tauri: `APPLE_CERTIFICATE` (base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`,
`APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, and `APPLE_TEAM_ID`.
When `APPLE_SIGNING_IDENTITY` is absent or empty, Tauri uses the ad hoc
identity (`-`) and receives no Apple notarization credentials. A configured
identity still has to sign successfully. Before publishing, the workflow
mounts the finished DMG read-only, verifies the app signature and checks
the embedded microphone entitlement.

The default build host is `macos-15`. If Apple silicon hosts are unavailable,
select `macos-15-intel` in the workflow's **Build host** input. Both hosts
produce the same Apple silicon target. Cargo sets the capture helper's
architecture and Tauri's `minimumSystemVersion` sets its deployment target.
The workflow checks the architecture and minimum OS version of the packaged
executable and the exact Swift helper embedded in it before publication.

The macOS app declares the microphone entitlement in
`apps/companion/src-tauri/entitlements.plist`
(`com.apple.security.device.audio-input`), wired through
`bundle.macOS.entitlements` in `tauri.conf.json`.

Desktop installers are intentionally small (a few MB, for example about
3.4 MB for the macOS DMG and 2.6 MB for the Windows installer) because the
Tauri shell uses the system WebView and the release profile enables LTO plus
symbol stripping. The workflow rejects a DMG smaller than 1 MiB as a broken
frontend bundle, but a 3–5 MB DMG alone is not evidence of corruption.

The desktop build targets Windows 11 x64 and macOS 14.2 or later on Apple silicon.
Native audio behavior, permissions, installer upgrades and signing have not been
qualified across supported hardware. See the [validation protocol](validation.md)
for the current product limits and device checks.
