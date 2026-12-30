# Testing with Bun

Use Bun 1.5.0, pinned in `.bun-version` and `package.json`, and Node.js 22
for tools that rely on Node APIs. Bun installs dependencies, starts builds
and runs the JavaScript and TypeScript tests. Vite and esbuild build the
application bundles. Wrangler runs the local Workers runtime. Pulumi's
function serializer needs the V8 inspector, so the contract tests invoke
those SDK operations in a Node.js subprocess.

## Set up a clean checkout

```sh
bun --version
node --version
bun install --frozen-lockfile
bun install --cwd infra/pulumi --frozen-lockfile --ignore-scripts
bun run typecheck
bun run test
```

The two projects have independent `bun.lock` files. Use `bun install` in the
affected project when intentionally changing dependencies. Commit the updated
manifest and lockfile together. The workspace uses isolated links. Declare
imports in the package that needs them. For CI jobs with cross-package test
fixtures, also check the filters in the [unit setup action](../../.github/actions/setup-unit-tests/action.yml).

## Check dependency security

[Dependabot](../../.github/dependabot.yml) checks Bun, Cargo, Pub and the two
npm experiments weekly. Each ecosystem allows one open version update at a
time. GitHub handles security updates separately. Keep the dependency graph,
Dependabot alerts and security updates enabled in the repository settings.

The [dependency audit](../../.github/workflows/dependency-audit.yml) checks
JavaScript dependency changes against the resolved versions in all four
lockfiles. Run the same checks from the repository root before opening a PR.

```sh
bun audit --audit-level=high
bun audit --cwd infra/pulumi --audit-level=high
(cd docs/experiments/pages-search-flexsearch && npm audit --package-lock-only --ignore-scripts --audit-level=high)
(cd docs/experiments/pages-search-surreal-wasm && npm audit --package-lock-only --ignore-scripts --audit-level=high)
```

When updating a package, remove any override its upstream dependency ranges
no longer require and rerun the audits. Review version-specific patches in
`patches/` with the lockfile. In particular, keep the OAuth form-body handling
compatible with Workers, check the CommonJS decoder used by React Admin,
and test both form evaluator entry points with dynamic compilation disabled.
SheetJS comes from its [official distribution](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/).
Keep the archive URL versioned and verify its integrity in `bun.lock`.

## Run the suites

Always use `bun run test` at the root. It calls the package scripts with their
DOM, build and Worker setup, then runs the contracts. A bare `bun test` at the
root would discover files across projects without their setup. Existing suites
may import `vitest` or `node:test` through Bun's built-in compatibility modules.
There is one test runner. New unit tests can use `bun:test` directly.

## Run a focused check

```sh
bun run --cwd apps/admin test ./build/pwa-launch.test.ts
bun run --cwd apps/api test ./test/tenant-user-capacity.test.ts
bun run --cwd apps/api test:backup
bun run test:unit:workspace:core
bun run --cwd packages/studio-server test --shard=1/2
bun run flows:test
bun run test:contracts
```

Admin uses jsdom and a preload for browser APIs and Vite's virtual modules.
Cloudflare suites bundle the Worker once per invocation and run files in
separate Bun processes with local Miniflare and workerd bindings. Each file
gets fresh state. The API backup gate has its own Worker configuration.
The adapter uses the installed HTTP dispatcher to preserve the original
request host and handles streams across Bun's worker threads. Keep the
Miniflare patch and its version pin in sync when upgrading.

Studio Server creates a fresh Miniflare instance per fixture. It reads the
local D1 and R2 bindings from its Wrangler configuration and runs prepared
statements and batches inside workerd through the same test bridge as the
API. This keeps synchronous proxy calls out of migration loops. The separate
Request Worker still starts from its own Wrangler configuration.

Use `SAVIA_BUN_WORKERS_PARALLELISM=1` to debug Worker tests sequentially.
The runner reads no dotenv files automatically. Supply intentional fixture
settings explicitly. Tests that require live services are opt-in. The
dedicated Flows suites run locally unless `SAVIA_CI_FLOWS_ENABLED=false`.

## Reproduce CI scheduling

Run an Admin or Studio Server package script with the same `--shard=X/Y`
flag as the job. The native scheduler uses the tracked `--timings` file.
Refresh timings by passing `--update-timings` to a full, unsharded package
run on a representative machine. Review the changed durations and run
`bun test --isolate scripts/bun-tests/shards.test.mjs` before committing.
The API harness orders discovered paths and distributes files deterministically
across three shards in full CI or six in a focused run. Shard one also runs
the backup gate. A missing or empty shard fails validation.

See [Preview release lanes](preview-release-lanes.md) for the complete set
of required checks and [test coverage](test-coverage.md) for measured lines
and files outside the report.
