# Savia Runner for Linux

Savia Runner processes jobs from the same Savia queue as Companion. Run it in a terminal for a one-off job, or install the systemd service to keep it running after an SSH session ends. The server needs outbound HTTPS to Savia and the configured OpenCode Go service. The Runner opens no inbound port.

| Work                | Formats                                                                   |
| ------------------- | ------------------------------------------------------------------------- |
| Diagnostics         | Operating system, architecture, and Runner version                        |
| Chat and vision     | The existing Savia AI and image inputs                                    |
| Documents           | PDF, including PDF jobs queued by the WhatsApp integration, and DOCX/XLSX |
| Audio transcription | WAV, OGG, MP3, and M4A. Install FFmpeg to enable the audio handlers.      |

Savia continues to apply the existing job authorization and input limits. The Runner processes jobs available to the Savia account it is paired with. Each Runner announces the capabilities available on that machine.

## Install from a Linux archive

Use an archive built on glibc-based Linux for your server architecture (`x86_64` maps to `x64` and `aarch64` to `arm64`). The release build uses Debian 12. The archive includes a standalone Bun-compiled Runner and the Rust inference executable. Node.js and Bun are not required on the server. Install FFmpeg through the server's package manager. On Debian or Ubuntu:

```sh
sudo apt-get install ffmpeg
sha256sum -c savia-runner-0.2.0-linux-x64.tar.gz.sha256
tar -xzf savia-runner-0.2.0-linux-x64.tar.gz
cd savia-runner-0.2.0-linux-x64
sudo ./install.sh
```

When upgrading, stop the service before running the installer and restart it after checking `doctor`. Version 0.2.0 removes the bundled Node executable, launcher module and notices from a recognized older installation. It preserves the paired credentials and the OpenCode Go configuration in the service account's home directory.

The installer creates the dedicated system account `savia-runner` and installs the service. Use the following commands to configure and start it.

1. Open **Personal integrations → Savia Companion → Linux devices** in Savia. Enter a name for the VPS, create its key and copy the key when shown. The Savia server must have the Linux credential migration applied.
2. In SSH, pair the service account. Paste the key at the prompt. Input is hidden.

   ```sh
   sudo -H -u savia-runner savia-runner pair --server https://your-savia-host.example
   ```

3. Configure the existing OpenCode Go API credential under the `savia-runner` Linux account. The inference client reads `/var/lib/savia-runner/.local/share/opencode/auth.json`, or `$XDG_DATA_HOME/opencode/auth.json` if specified. You can use the OpenCode CLI under that account to set it up. Restrict the credential file to the service account.
4. Check the connection and enable the service at boot.

   ```sh
   sudo -H -u savia-runner savia-runner doctor
   sudo systemctl enable --now savia-runner
   sudo systemctl status savia-runner
   sudo journalctl -u savia-runner -f
   ```

`doctor` checks the Savia connection, the presence of the configured OpenCode Go credential and FFmpeg availability. From Savia, queue a diagnostic and look for the Linux result. To test one job in the terminal, stop the service temporarily and run `sudo -H -u savia-runner savia-runner run-once`.

## Rotate or revoke a device key

A Linux device key expires after 30 days. For renewal, create another key in **Linux devices**, pair the device with it, restart the service, then revoke the previous key. To remove a VPS, revoke its key from the same list and stop its service. Companion and other devices keep their own credentials.

## Build and package

The **Savia Runner Linux** GitHub Actions workflow checks and packages both architectures as workflow artifacts. The following commands build on a glibc-based Linux host with Bun 1.5.0 and Rust.

```sh
bun install --frozen-lockfile
bun run --cwd apps/runner typecheck
bun run --cwd apps/runner test
cargo test --locked --manifest-path apps/runner/native/Cargo.toml
cargo build --locked --release --manifest-path apps/runner/native/Cargo.toml
apps/runner/scripts/package-linux.sh \
  apps/runner/native/target/release/savia-runner-inference \
  apps/runner/dist/release
```

Build on the target architecture, using Debian 12 or a compatible glibc baseline. The build uses [Bun’s experimental AOT compiler](https://bun.com/docs/compiler/aot) and runs the resulting executable in the test suite. Compilation errors fail the build. The package includes the Bun 1.5.0 license and dependency notices. The Runner loads its Rust helper from the same directory as the resolved executable. Set `SAVIA_RUNNER_INFERENCE` to override the helper path when needed.

CI verifies the archive checksum and runs `bun apps/runner/scripts/smoke-linux.mjs <extracted-directory>` on each architecture. It tests the relocated executable through a symlink against a loopback job queue with a private temporary home, the packaged Rust helper and system FFmpeg. It never calls an inference provider.

The compiled executable does not automatically load `.env` or `bunfig.toml`. Configure credentials through the existing pairing and OpenCode Go mechanisms. FFmpeg remains a system dependency for audio conversion.
