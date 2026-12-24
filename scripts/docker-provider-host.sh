#!/bin/sh
# This script runs as the installation owner. Standard input is an image archive.
# No secrets, application files or shell profiles are read from the CI checkout.
set -eu
umask 077
project=$1
image=$2
architecture=$3
revision=$4
archive_digest=$5
storage=$6
definition=$7

cd "$HOME/.config/savia/$project"
test -f runtime.env
test ! -L runtime.env
test "$(stat -c %u runtime.env)" = "$(id -u)"
case "$(stat -c %a runtime.env)" in 400|600) ;; *) exit 1 ;; esac
# Never source the application's env file as shell commands.
grep -Eq '^SAVIA_PUBLIC_ORIGIN=https://[^[:space:]]+$' runtime.env
grep -Eq '^S3_PUBLIC_ENDPOINT=https://[^[:space:]]+$' runtime.env
# This installer owns just the standard SQLite and S3 Compose profile.
if grep -Eq '^SAVIA_DATABASE_DRIVER=' runtime.env; then
  grep -qx 'SAVIA_DATABASE_DRIVER=sqlite' runtime.env
fi
unset DOCKER_HOST DOCKER_CONTEXT COMPOSE_PROFILES COMPOSE_FILE COMPOSE_PROJECT_NAME
case "$(docker context inspect --format '{{.Endpoints.docker.Host}}' "$(docker context show)")" in
  unix://*) ;; *) exit 1 ;;
esac
case "$(docker info --format '{{.OSType}}/{{.Architecture}}')" in
  linux/x86_64|linux/amd64) test "$architecture" = amd64 ;;
  linux/aarch64|linux/arm64) test "$architecture" = arm64 ;;
  *) exit 1 ;;
esac
docker compose version >/dev/null
exec 9>release.lock
flock -n 9
work=$(mktemp -d .release-XXXXXXXX)
trap 'rm -f "$work/image.tar.gz" "$work/compose.json"; rmdir "$work"' EXIT
trap 'exit 1' INT TERM HUP
printf '%s' "$definition" | base64 -d >"$work/compose.json"
compose() {
  docker compose --env-file /dev/null --project-directory "$PWD" -p "$project" -f "$work/compose.json" "$@"
}
compose config --quiet
cat >"$work/image.tar.gz"
printf '%s  %s\n' "$archive_digest" "$work/image.tar.gz" | sha256sum -c - >/dev/null
docker image load --quiet --input "$work/image.tar.gz" >/dev/null
test "$(docker image inspect --format '{{.Os}}/{{.Architecture}} {{.Config.User}} {{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")" = "linux/$architecture node $revision"
docker image inspect "$storage" >/dev/null 2>&1 || docker pull "$storage" >/dev/null
# Keep the project and named volumes stable. Do not pull a different app,
# recreate unrelated services, or tear down the previous state on failure.
compose up --detach --no-build --pull never --wait --wait-timeout 240 savia
test "$(compose exec -T savia cat /srv/apps/admin/dist/savia-docker-revision.txt)" = "$revision"
compose exec -T savia node -e '
fetch("http://127.0.0.1:8080/health",{redirect:"error",signal:AbortSignal.timeout(10000)})
.then(async r=>{const body=await r.json(); if(!r.ok||body.status!=="ok"||body.database!=="ok")process.exit(1)})
.catch(()=>process.exit(1))'
mv "$work/compose.json" compose.json
printf 'SAVIA_DOCKER_OK %s\n' "$revision"
