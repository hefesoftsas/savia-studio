#!/bin/sh
# Run from the prepared directory described in docs/guides/runner-resilience.md.
set -eu
root=$(pwd -P)
modules=${PLAYWRIGHT_STORE:-"$root/node_modules/.pnpm"}
output=${1:-report}
case "$output" in
  ''|.|..|*[!a-zA-Z0-9_-]*) echo "Use a new, simple directory name for the report." >&2; exit 2 ;;
esac
test -f "$root/web/index.html"
test -f "$root/soak.mjs"
test -f "$root/scripts/personal-visual/capture.mjs"
test -d "$modules/playwright@1.63.0/node_modules/playwright"
test -d "$modules/playwright-core@1.63.0/node_modules/playwright-core"
mkdir -m 700 "$root/$output"
set --
if [ -n "${PERSONAL_BASELINE:-}" ]; then
  test -f "$PERSONAL_BASELINE"
  cp "$PERSONAL_BASELINE" "$root/$output/baseline.json"
  mkdir "$root/$output/baseline"
  for file in "$(dirname "$PERSONAL_BASELINE")"/*.png; do
    test -f "$file" && test ! -L "$file" || continue
    cp "$file" "$root/$output/baseline/"
  done
  set -- /output/baseline.json
fi
docker run --rm --pull=never --network none --read-only --cpus=1 --memory=1152m \
  --pids-limit=160 --shm-size=256m --tmpfs /tmp:rw,size=256m \
  --user "$(id -u):$(id -g)" --cap-drop=ALL --security-opt=no-new-privileges \
  -e HOME=/tmp -e SAVIA_SOAK_SECONDS="${SAVIA_SOAK_SECONDS:-60}" \
  -v "$root/web:/check/web:ro" -v "$root/scripts:/check/scripts:ro" \
  -v "$root/soak.mjs:/check/soak.mjs:ro" -v "$root/$output:/output" \
  -v "$modules/playwright@1.63.0/node_modules/playwright:/check/node_modules/playwright:ro" \
  -v "$modules/playwright-core@1.63.0/node_modules/playwright-core:/check/node_modules/playwright-core:ro" \
  -w /check mcr.microsoft.com/playwright:v1.63.0-noble \
  node scripts/personal-regression.mjs web soak.mjs /output "$@"
