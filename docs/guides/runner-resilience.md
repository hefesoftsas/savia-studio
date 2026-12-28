# Personal workspace regression and Runner recovery

The [desktop guide](../companion/README.md#remembering-a-runner-connection)
explains the login and processing switches. Saving a Runner key is optional.
Old keychain entries default to manual processing. Login registration is
specific to one macOS app identifier and can be tested using a temporary
directory without changing the workstation's login settings.

## Compatibility checks

| Area             | Expected behavior                                                                                                         | Evidence                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| My Day           | A reader sees allowed widgets and only the catalogs granted by the workspace                                              | Admin widget tests and API tenant workspace tests            |
| My Pages         | A failed initial read shows retry, an empty successful read shows onboarding and a cached list survives transient failure | Admin Pages tests                                            |
| Recordings       | Audio files and sessions remain distinct and private                                                                      | Desktop and mobile captures, recording storage checks        |
| My Bookings      | A customer can select an individual slot, book, change and cancel                                                         | Public page captures and isolated live booking test          |
| All four modules | Enabling and removing one installation preserves account data                                                             | [Lifecycle and package checks](personal-plugin-lifecycle.md) |
| Runner           | A key is valid only for its account, two claimants produce a single result, an ambiguous completion reuses its lease      | Offline workload and Runner API tests                        |

Individual bookings and recording sessions are flows within the four registered
screens. The harness does not assume a separate fifth plugin. It uses generated
test keys and synthetic principals in an in-memory SQLite database with the
repository migrations. Each principal belongs to a different organization with
a distinct enabled screen. Both clients run against the same in-process Hono
routes. The workload rotates credentials, rejects cross-account completion,
discards the first successful response and verifies the exact result replay.
Reported RSS and CPU cover this Node process, excluding the browser, database
services, native capture devices and external model providers.

## Before publishing any module

Run from the repository root with pinned dependencies installed.

```sh
node --test scripts/personal-plugins.test.mjs apps/admin/scripts/personal-modules.node.mjs
pnpm --filter @savia/api exec vitest run test/personal-plugin-lifecycle.test.ts test/tenant-workspaces.test.ts test/companion-runner-presence.test.ts test/companion-runner-credentials.test.ts --maxWorkers=1
pnpm --filter @savia/admin exec vitest run src/features/my-day-widgets/ src/features/pages/pages-page.test.tsx test/public-booking-live-flow.test.tsx --maxWorkers=1
pnpm --filter @savia/companion test
(cd apps/companion/src-tauri && cargo test --locked --lib -- --test-threads=1)
```

The tests package modules without publishing them. Use fresh release coordinates
before distributing changed immutable screen assets. Do not overwrite installed
artifacts under an existing version.

## Prepare a disconnected NAS run

Build the fixtures locally. Use a fresh temporary directory. No production
configuration, user profile or environment file is needed.

```sh
stage=$(mktemp -d)
SAVIA_ADMIN_IGNORE_ENV_FILES=true SAVIA_DEV_USE_LOCAL_API=true SAVIA_ADMIN_OUT_DIR="$stage/web" pnpm --filter @savia/admin exec vite build
node scripts/build-runner-soak.mjs "$stage/soak.mjs"
mkdir -p "$stage/scripts/personal-visual"
cp scripts/personal-regression.mjs scripts/test-personal-offline.sh "$stage/scripts/"
cp scripts/personal-visual/capture.mjs scripts/personal-visual/audit.mjs "$stage/scripts/personal-visual/"
node "$stage/soak.mjs" 60
```

Copy just that directory into a private scratch directory on the test host.
The shell wrapper uses an already installed Playwright 1.63.0 Noble container
image and read-only copies of the two matching JavaScript packages from a pnpm
virtual store. Set `PLAYWRIGHT_STORE` to the absolute path of that
`node_modules/.pnpm` directory. Run from the scratch directory on the host.

```sh
SAVIA_SOAK_SECONDS=900 sh scripts/test-personal-offline.sh first
PERSONAL_BASELINE=first/compatibility.json SAVIA_SOAK_SECONDS=60 sh scripts/test-personal-offline.sh repeat
```

Each run uses a new output directory, a loopback-only static server and a
container without network access or published ports. The [visual test](personal-visual-regression.md)
uses intercepted responses. It never submits a real reservation. Review
`manifest.json`, both viewport PNGs for each scenario and `compatibility.json`.
Compare only under the same Chromium, fonts and viewport settings. Keep the baseline PNGs
beside their report. The comparator checks SHA-256 first. For a mismatch,
it verifies the reference image against the saved hash and compares decoded
pixels. It records rounding differences separately when at most 1,500 pixels
differ by at most two levels per channel on a 0–255 scale, allowing up to
eight of those pixels to differ by up to eight levels for antialiased edges.
Larger differences, missing or extra entries and dimension changes fail the run.
Inspect changes
before adopting a new baseline. Keep reviewed reports outside the repository and
remove the private scratch directory when done.
