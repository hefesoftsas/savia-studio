#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
  echo "Usage: package-linux.sh <native-inference-binary> <output-directory>" >&2
  exit 1
fi
case "$(uname -s):$(uname -m)" in
  Linux:x86_64) arch=x64 ;;
  Linux:aarch64) arch=arm64 ;;
  *)
    echo "Build the archive on glibc-based Linux x86-64 or ARM64." >&2
    exit 1
    ;;
esac
case "$(getconf GNU_LIBC_VERSION 2>/dev/null || true)" in
  glibc\ *) ;;
  *)
    echo "Build the archive on glibc-based Linux." >&2
    exit 1
    ;;
esac

native_binary=$1
output=$2
runner_dir=$(CDPATH="" cd -- "$(dirname -- "$0")/.." && pwd)
repo_dir=$(CDPATH="" cd -- "$runner_dir/../.." && pwd)
runner_binary=$runner_dir/dist/savia-runner

if [ "$(cat "$runner_dir/dist/build-architecture")" != "linux-$arch" ]; then
  echo "Build the Runner on the matching Linux architecture before packaging." >&2
  exit 1
fi

# Execute both host-built binaries before staging. A wrong architecture or libc
# must fail packaging rather than produce an unusable release.
version=$("$runner_binary" --version)
case "$version" in
  ""|*[!0-9A-Za-z.+-]*)
    echo "Invalid Runner version." >&2
    exit 1
    ;;
esac
printf '%s\n' '{"operation":"runner_ai_ready","args":{}}' | "$native_binary" >/dev/null
name="savia-runner-$version-linux-$arch"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
bundle=$stage/$name

install -d -m 0755 "$bundle/licenses" "$output"
install -m 0755 "$runner_binary" "$bundle/savia-runner"
install -m 0755 "$runner_dir/linux/install.sh" "$bundle/"
install -m 0755 "$native_binary" "$bundle/savia-runner-inference"
install -m 0644 "$repo_dir/LICENSE" "$runner_dir/THIRD_PARTY_NOTICES.md" "$runner_dir/licenses/BUN-LICENSE.md" "$bundle/"
install -m 0644 "$runner_dir/linux/savia-runner.service" "$bundle/"
install -m 0644 "$runner_dir/node_modules/@xmldom/xmldom/LICENSE" "$bundle/licenses/xmldom.txt"
companion_modules=$repo_dir/apps/companion/node_modules
install -m 0644 "$companion_modules/fflate/LICENSE" "$bundle/licenses/fflate.txt"
install -m 0644 "$companion_modules/@noble/hashes/LICENSE" "$bundle/licenses/noble-hashes.txt"
install -m 0644 "$companion_modules/@tauri-apps/api/LICENSE-MIT" "$bundle/licenses/tauri-api-mit.txt"
install -m 0644 "$companion_modules/@tauri-apps/api/LICENSE-APACHE-2.0" "$bundle/licenses/tauri-api-apache-2.0.txt"
uname -m > "$bundle/architecture"

# Verify the staged standalone executable before creating the archive.
"$bundle/savia-runner" --version >/dev/null
tar -czf "$output/$name.tar.gz" -C "$stage" "$name"
(cd "$output" && sha256sum "$name.tar.gz" > "$name.tar.gz.sha256")
