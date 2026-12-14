#!/bin/sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this installer as root." >&2
  exit 1
fi
if ! command -v systemctl >/dev/null || ! command -v ffmpeg >/dev/null; then
  echo "Install systemd and FFmpeg before installing Savia Runner." >&2
  exit 1
fi
archive_dir=$(CDPATH="" cd -- "$(dirname -- "$0")" && pwd)
if [ "$(uname -m)" != "$(cat "$archive_dir/architecture")" ]; then
  echo "This archive does not match the server architecture." >&2
  exit 1
fi

install_dir=/usr/local/lib/savia-runner
command_path=/usr/local/bin/savia-runner
if { [ -e "$command_path" ] || [ -L "$command_path" ]; } &&
  [ "$(readlink "$command_path")" != "$install_dir/savia-runner" ]; then
  echo "An existing command occupies $command_path." >&2
  exit 1
fi
if ! getent passwd savia-runner >/dev/null; then
  useradd --system --user-group --create-home --home-dir /var/lib/savia-runner --shell /usr/sbin/nologin savia-runner
fi
if [ "$(getent passwd savia-runner | cut -d: -f6)" != /var/lib/savia-runner ] ||
  [ "$(id -gn savia-runner)" != savia-runner ]; then
  echo "The existing savia-runner user has an incompatible home or group." >&2
  exit 1
fi
install -d -m 0700 -o savia-runner -g savia-runner /var/lib/savia-runner
install -d -m 0755 "$install_dir/licenses" /usr/local/bin /etc/systemd/system
install -m 0755 "$archive_dir/node" "$archive_dir/savia-runner" "$archive_dir/savia-runner-inference" "$install_dir/"
install -m 0644 "$archive_dir/cli.mjs" "$archive_dir/LICENSE" "$archive_dir/NODE-LICENSE" "$archive_dir/THIRD_PARTY_NOTICES.md" "$install_dir/"
install -m 0644 "$archive_dir"/licenses/*.txt "$install_dir/licenses/"
if [ -f "$archive_dir/cli.mjs.LEGAL.txt" ]; then
  install -m 0644 "$archive_dir/cli.mjs.LEGAL.txt" "$install_dir/"
fi
install -m 0644 "$archive_dir/savia-runner.service" /etc/systemd/system/
ln -sfn "$install_dir/savia-runner" "$command_path"
systemctl daemon-reload
echo "Savia Runner installed. Pair the service account, configure OpenCode Go, then run savia-runner doctor."
