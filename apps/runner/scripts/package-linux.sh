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

native_binary=$1
output=$2
runner_dir=$(CDPATH="" cd -- "$(dirname -- "$0")/.." && pwd)
repo_dir=$(CDPATH="" cd -- "$runner_dir/../.." && pwd)
node_binary=$(readlink -f "$(command -v node)")
node_license=${SAVIA_NODE_LICENSE:-"$(dirname "$node_binary")/../LICENSE"}
version=$(node -p 'require(process.argv[1]).version' "$runner_dir/package.json")
name="savia-runner-$version-linux-$arch"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
bundle=$stage/$name

# Running both executables here catches architecture or libc mismatches at packaging time.
"$node_binary" "$runner_dir/dist/cli.mjs" --version >/dev/null
printf '%s\n' '{"operation":"runner_ai_ready","args":{}}' | "$native_binary" >/dev/null

install -d -m 0755 "$bundle/licenses" "$output"
install -m 0755 "$runner_dir/linux/savia-runner" "$runner_dir/linux/install.sh" "$bundle/"
install -m 0755 "$native_binary" "$bundle/savia-runner-inference"
install -m 0755 "$node_binary" "$bundle/node"
install -m 0644 "$node_license" "$bundle/NODE-LICENSE"
install -m 0644 "$repo_dir/LICENSE" "$runner_dir/THIRD_PARTY_NOTICES.md" "$bundle/"
install -m 0644 "$runner_dir/linux/savia-runner.service" "$runner_dir/dist/cli.mjs" "$bundle/"
install -m 0644 "$runner_dir/node_modules/@xmldom/xmldom/LICENSE" "$bundle/licenses/xmldom.txt"
companion_modules=$repo_dir/apps/companion/node_modules
install -m 0644 "$companion_modules/fflate/LICENSE" "$bundle/licenses/fflate.txt"
install -m 0644 "$companion_modules/@noble/hashes/LICENSE" "$bundle/licenses/noble-hashes.txt"
install -m 0644 "$companion_modules/@tauri-apps/api/LICENSE-MIT" "$bundle/licenses/tauri-api-mit.txt"
install -m 0644 "$companion_modules/@tauri-apps/api/LICENSE-APACHE-2.0" "$bundle/licenses/tauri-api-apache-2.0.txt"
if [ -f "$runner_dir/dist/cli.mjs.LEGAL.txt" ]; then
  install -m 0644 "$runner_dir/dist/cli.mjs.LEGAL.txt" "$bundle/"
fi
uname -m > "$bundle/architecture"
tar -czf "$output/$name.tar.gz" -C "$stage" "$name"
(cd "$output" && sha256sum "$name.tar.gz" > "$name.tar.gz.sha256")
