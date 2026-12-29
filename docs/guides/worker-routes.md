# Worker routes and dynamic screens

Savia builds the Cloudflare release with Wrangler. The Linux [Runner](runner-linux.md)
uses a separate Bun executable and a native Rust inference process. Neither binary
is uploaded to Workers.

## Reuse registration without reusing a visitor

The API checks maintenance and remote MCP dispatch before entering the application.
A warm isolate can reuse a completed route table for the same plain Worker
environment, binding identities and effective public origin. The backup gate
preserves that environment identity while checking each operation. A replacement
binding, a changed setting or a different inferred origin requires a new table.
One origin per environment bounds memory when several hosts reach the same Worker.
Cloudflare can discard the isolate at any time. Correctness never depends on a hit.

Request-specific overrides, nonstandard environments and hidden properties bypass
reuse. Concurrent first requests can each build a table. A failed or superseded
build cannot publish a partially initialized table. Only resolved cryptographic
keys are retained. Each call supplies its own Request and ExecutionContext.
Delivery pumps and in-flight ticket summaries belong to the triggering invocation.
See the [Cloudflare binding lifecycle](https://developers.cloudflare.com/workers/runtime-apis/bindings/)
and [Workers best practices](https://developers.cloudflare.com/workers/best-practices/).

Each Studio request still creates its own handlers and policy. The public and
hosted Studio layouts both have overlapping static and parameterized routes.
Hono already selects its trie for those layouts. Studio starts with that router
and retains Hono's registration lock. The route parity test replays all current
registrations into the default matcher and compares middleware order, handlers
and parameters for both admin and restricted access. View, table, task and CSV
validators are defined once. Validation input, access checks, menu revisions
and database reads stay scoped to the request.

The root OpenAPI contract is generated lazily from registered definitions and
serialized once per registration count. Each request receives a fresh response.
Scalar resolves the current OAuth client on each visit. Keep tenant-specific
contracts, request parameters, permissions and signed links out of this snapshot.
Register new definitions through the OpenAPI registry. If definitions need
replacement in place, rebuild the application instead of mutating a registered
schema.

## Keep injected routes live

- The Store shares only the two constant online and offline bootstrap scripts.
  Entry grants, installation versions, plugin code, route parameters and offline
  payloads are resolved separately. Named screens still come from the selected
  tenant's current installation and its declared paths. An authenticated visit
  must still match the workspace host even when the same Worker recently
  served the canonical domain or another tenant.
  The collection gateway checks disabled packages for object-specific adapter
  paths. The catalog applies its own live visibility filter, so the gateway
  avoids a duplicate solution and Store lookup on unscoped routes.
- A public page or form resolves the requested token and checks availability on
  every visit. Publishing an edit or revoking a link takes effect without a
  Worker restart. The gateway keeps public navigation separate from session
  bootstrap, with no-store, no-referrer and noindex headers on the public shell.
  Record forms do not download either quote renderer. A validated definition
  selects a fixed local import for a quote wizard or preview trial. Changing the
  token resets the controls and CAPTCHA. A retry fetches the definition again,
  so a link revoked while its renderer was loading stays closed.
- Production Admin builds project a data-only release catalog when it contains
  no compiled screens, widgets or result renderers. A release with any such
  contribution keeps the original implementation. Store-installed screens and
  workspace modules continue through the live registry and their existing grants.
  A compiled screen receives an API scoped to its extension and the current
  language. Changing the workspace, session or screen remounts its host.
- Opening a local replica loads the database, synchronization and transports
  together. The manager checks the session again after loading. Changing the
  principal or starting an account reload closes the old stores and stops
  background sync. A mounted plugin cannot reuse a transport or a late reply
  from that account. Pending writes remain in the original scoped outbox.
- The records list defers editor-only actions, attachments and screen management.
  Page deletion, menu drag handlers and diagnostic validation load on demand.
  Appearance controls and the app installation dialog register their own
  translations when requested. The install banner keeps its labels at boot.
  Keep operational panels and their static CSS and script dependencies in
  `apps/admin/build/offline-shell-assets.ts`. A retry entry must stay distinct
  from its primary route. Avoid grouping shared guide controls and icons with
  private hooks, since a public visitor can also need them.
- For injected screens, verify the [plugin editor](plugin-development.md)
  in Chromium and WebKit. The comparison panes, desktop tables and mobile
  cards use different available widths. Check shared actions at all sizes
  and exercise each layout's own controls.
- Savia Request loads versions, history, batch processing, secrets and integrations
  on first use. Workflow drafts stay available when the user switches tabs within
  a flow. Switching the workspace, flow or session resets the panel.
- Embedded Flows loads the workflow creator and tour on demand. Navigation and
  loading copy remain available from the first render. Only managers load the
  cost card and its translations. The public form entry and route definitions
  remain independent of the dashboard.

## Check a release locally

Use the repository's pinned Bun version and frozen lockfile. The Worker lane
uses the Workers runtime and D1 fixtures. The Admin lane exercises public route
headers and release-catalog fallback.

```sh
bun install --frozen-lockfile
bun install --cwd infra/pulumi --frozen-lockfile --ignore-scripts
bun run --cwd apps/api test ./test/runtime-router.test.ts ./test/lazy-crypto-key.test.ts ./test/warm-contract.test.ts ./test/warm-public-routes.test.ts
bun run --cwd packages/studio-server test ./test/studio-router.test.ts
bun run --cwd apps/admin test ./src/edge-gateway.test.ts ./build/release-ui.test.ts ./build/offline-shell-assets.test.ts ./src/features/studio-engine/test/extension-screens.test.tsx
bun run --cwd apps/admin test ./src/features/public-forms/public-form-page.test.tsx ./src/features/savia-request/savia-request-workspace.test.tsx
bun run --cwd apps/flows/app test
SAVIA_CI_FLOWS_ENABLED=true bun run --cwd apps/admin build:assets
bun run --cwd apps/admin verify:navigation
bun test --no-env-file --no-install ./infra/pulumi/runtime-artifact-minify.test.mjs
```

Repeat the Admin build and navigation check with `SAVIA_CI_FLOWS_ENABLED=false`
for a release without embedded Flows. For a hosted release, run both checks
after assembling the pinned plugin overlay. The [Preview release lanes](preview-release-lanes.md)
describe artifact publication. A Wrangler dry run checks bundling without
changing remote Workers, secrets or storage.

The Store test builds a ZIP in memory to check the collision between a
compiled plugin and an uploaded plugin with the same ID. Uploading it changes
the catalog. Only installation activates its route. A second workspace keeps
the compiled entry when the first disables or re-enables its copy.

To exercise uploaded ZIPs, pack the example port first. With the matching
hosted plugin sources present, also pack the required base port before its UI.
The tests match their current manifest versions and check that installing a
dependent UI fails until its dependency is active.

```sh
bun run store:pack store-ports/http-echo
if test -d store-ports/quotes-ui; then
  bun run store:pack store-ports/quotes
  bun run store:pack store-ports/quotes-ui
fi
bun run --cwd packages/studio-server test ./test/plugin-store.test.ts ./test/store-port-quotes.test.ts
```

Keep registry-only packages on their dedicated build and validation paths.
Use the D1 migration snapshots from the same release as the workspace modules.
A public checkout and a hosted checkout may have different module digests.

When comparing revisions, keep the same plugin selection, compatibility flags,
backup gate and test data. Measure repeated requests after warm-up and compare
status, response body, route parameters and cache headers. Test two workspaces,
a revoked page and form, and plugin install, upgrade and removal in the same
isolate. Local timings are useful for regression checks and do not establish
production latency.
