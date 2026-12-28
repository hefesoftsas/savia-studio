# Personal plugin certification

Use the pinned checkout dependencies, Node 22.13 or later, pnpm, Git, unzip
and the Chromium build matching Playwright. The version check reads commit
`ca05cdc62b50cbc726e28a85f96884da050edb11` locally. The command uses a fresh
output directory, a temporary build and synthetic data. It does not publish
packages or contact an installed Savia instance.

```sh
node scripts/certify-personal.mjs "$(mktemp -d)/report"
```

Check the exit code and `certification.json`. The top-level result requires
every stage to pass. A failed prerequisite stops the run. The checks array
identifies the failed stage. Each available plugin result reports its version,
asset hashes, raw and gzip sizes, route observations and any failed checks.
The directory also contains `screens/manifest.json`, `screens/compatibility.json`
and the 21 screenshots. Retain the output outside the checkout.

- Each authenticated scenario enables only the feature under test. The
  checks accept its bundled entry or its verified standalone release and
  reject unrelated module paths. Office must show the document controls and
  saved files without fetching the editor runtime. Module tests check imports,
  registration, exported components and the package contents.
- Desktop and mobile use the light theme. The 820 px tablet uses a dark
  workspace, including the dedicated tenant lookup. Guest appointment links
  follow the device color scheme and restore the previous theme on exit.
  Recording selection, dashboard columns and appointment details adapt to
  the available content width when a sidebar is visible.
- The Chromium accessibility tree supplies computed names for common controls.
  The browser checks twelve Tab moves, uses Shift+Tab and presses Enter on a
  scenario-specific action. Inspect the screenshots for readability, spacing
  and controls that only partially fit. This sample is not a full WCAG audit.
- Ready time runs from navigation to expected content, fonts and applicable
  audio metadata. It includes synthetic request handling and scenario setup.
  Compare runs on the same machine under similar load. The browser clock is
  fixed for content while elapsed times come from the Node monotonic clock.
- The version comparison uses the prior and current Runner protocol clients against
  both generations of API routes and credentials. It exercises section changes,
  the recording service switch and diagnostic completion. It builds the
  historical modules from Git using current dependencies and migrations.
  It does not install historical desktop applications.

See the [parity table](personal-parity.md) for workload details. Keep changed
screen assets local until release coordinates are updated for publication.

## Separate 24-hour run

The ten-second check in the local command is a smoke test. For the endurance
test, prepare the standalone executable using the [offline guide](runner-resilience.md).
Run it in a private scratch directory on the isolated test host with the image
already present. Keep the container ID to inspect that specific run.

```sh
id=$(docker run -d --pull=never --network none --read-only \
  --cpus=0.35 --memory=384m --memory-swap=384m --pids-limit=32 \
  --cap-drop=ALL --security-opt=no-new-privileges --user "$(id -u):$(id -g)" \
  -e SAVIA_SOAK_PROGRESS=1 -v "$PWD/soak.mjs:/soak.mjs:ro" \
  mcr.microsoft.com/playwright:v1.63.0-noble node --no-warnings /soak.mjs 86400)
docker inspect --format '{{.State.Status}} {{.State.StartedAt}}' "$id"
docker logs --tail 2 "$id"
```

After the process exits, require exit code zero, no OOM termination and no
restarts. Save both log streams together. Verify the file in the checkout.

```sh
docker inspect --format '{{.State.ExitCode}} {{.State.OOMKilled}} {{.RestartCount}}' "$id"
docker logs "$id" > samples.jsonl 2>&1
node scripts/verify-runner-soak.mjs samples.jsonl
```

Every thousand jobs the check simulates an interrupted claim and a lost
completion acknowledgement. Every job has two competing clients. The verifier
requires 86,400,000 elapsed milliseconds, continuous minute samples,
progressing counters, exactly one execution and one receipt per job, and the
expected recovery counts. RSS and CPU describe the Node process, including
in-memory SQLite. Keep the evidence and remove only the finished test
container and its own scratch files.
