#!/bin/sh
# Run a prebuilt release against the official Amplify local backend and hosting
# emulator, with no published ports, shared credentials or persistent volumes.
set -eu
cd "$(dirname "$0")"
test -s dist/deployment-manifest.json
test -s .amplify/hosting-emulator.cjs
test -s amplify.jsonc
test -s test/smoke.mjs
# Multi-architecture manifest verified by AWS CLI 2.44.8, local backend 1.2.1.
backend_image=public.ecr.aws/k2e6k2x7/local@sha256:760a68b281f797d8b518916d68cfd2ca5e664f8bb1f0aa50ecfbd3a037a15f72
node_image=node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
name="savia-amplify-$(openssl rand -hex 8)"
cleanup() {
  docker rm -fv "$name-web" "$name-db" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
POSTGRES_PASSWORD=$(openssl rand -hex 32)
auth_key=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')
AUTH_SECRETS=$(printf '{"secrets":[{"version":1,"value":"%s"}]}' "$auth_key")
export POSTGRES_PASSWORD AUTH_SECRETS
docker run --detach --name "$name-db" --network none --memory 768m --cpus 1 \
  --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=300m,uid=999,gid=999,mode=0700 \
  --mount "type=bind,source=$PWD/amplify.jsonc,target=/app/amplify.jsonc,readonly" \
  --env POSTGRES_PASSWORD --env POSTGRES_DB=amplify \
  --env AMPLIFY_CONFIG_PATH=/app/amplify.jsonc --env AUTH_CONFIG_POINTER=/backend/auth \
  --env AWS_AMPLIFY_HOST_DB_PORT=5432 --env LOCAL_GUI_ENABLED=false \
  --env AUTH_SECRETS --env AUTH_BASE_URL=http://localhost:8443 --env EMAIL_PROVIDER=local \
  "$backend_image" >/dev/null
unset POSTGRES_PASSWORD AUTH_SECRETS auth_key
docker run --rm --name "$name-web" --network "container:$name-db" \
  --read-only --tmpfs /tmp:rw,nosuid,nodev,size=32m --cap-drop ALL \
  --security-opt no-new-privileges --memory 1024m --cpus 1.5 \
  --mount "type=bind,source=$PWD/dist,target=/test/dist,readonly" \
  --mount "type=bind,source=$PWD/.amplify/hosting-emulator.cjs,target=/test/hosting-emulator.cjs,readonly" \
  --mount "type=bind,source=$PWD/test/smoke.mjs,target=/test/smoke.mjs,readonly" \
  --workdir /test "$node_image" node smoke.mjs
