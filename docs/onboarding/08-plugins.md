# 08 — Plugin development

## Mental model: per-tenant store, not a compiled catalog

Plugin code ships as **versioned ZIPs published to the tenant store**
(`store-ports/`, `pnpm store:pack`), never inside the Savia release.
The tenant administrator **uploads, installs and activates** each
plugin only for their own space. Execution is sandboxed (iframe
opaco + bridge `savia`), and server-side capabilities are declarative
(`store.json`: actions, connectors, collections, screens, widgets).

The four [personal screen plugins](../plugin-store.md#personal-screen-plugins)
are first-party defaults. Their ZIPs include separately built UI modules.
A trusted operator publishes approved versions to the Studio origin. Each
commercial workspace selects its installed version through the Store.

## The plugin surfaces

1. **Screen** (`dist/plugin.js` → `render(element, savia, screen)`): replaces
   a normal view (e.g. Contratos) when `store.json` declares
   `screens[]` and the plugin is active. Receives `{ savia }` already
   scoped to tenant + user + extension: no D1, no tokens, no
   credentials. The optional `screen` argument contains the selected
   `{ object, view }` so a ZIP that declares multiple screens can open
   the matching view. Heavy work (summaries) computes client-side from
   collections. The authenticated iframe shell uses the current workspace
   API prefix (for example,
   `/v1/studio/0/api/plugin-store/`). Screen shells invoke
   `render`; widget shells invoke the declared `widgets[id]` handler, with
   `renderWidget` or `render` as fallbacks. The authenticated shell issues a
   two-minute signed URL for its ZIP entry module; the opaque iframe loads
   that module without session cookies. The entry route verifies the grant
   and requires the installation to remain active.
2. **Host collections API** (`packages/studio-shared/src/plugin-api.ts`):
   versioned `list/describe/get/create/update/remove` plus
   `settings`, `connections`, `actions` and `access` scoped to the
   tenant and user.
3. **Declarative backend** (`store.json`): `simulation` fixtures,
   `delegate` to an available host action, `http` connectors with tenant-held
   secrets and SSRF allowlists, `savia-request` flows, `settings`
   defaults and `collections` provisioning on install.
4. **Read-only MCP tools** (`savia_store_catalog`,
   `savia_store_execute`): only declared read-only actions with
   sanitized labels. Writes go through explicit user confirmation.

## Contract and lifecycle

- **Manifest** `savia.extension` (`savia-extension.json`, schema in
  `extension-package.ts`): id, semver, `requires` (built-ins or
  tenant-active only).
- **Declarative config** `store.json` (schema in `plugin-store.ts`):
  actions, connectors, collections, screens, widgets, bundles,
  settings and MCP flags.
- **Idempotent collection requirements**: missing collections get a
  minimal one. Upgrades add optional fields and can expand a dropdown when
  its options still match the previously installed version and the new
  version retains every existing option. Workspace-customized options are
  preserved. If they lack a value required by the new version, the upgrade
  fails and the existing version stays installed. **Repair installation**
  re-runs the idempotent install.
- **Per-tenant state** (`studio-server/src/extensions.ts`): `install`
  → `enabled` on/off. No arbitrary hooks or migrations, no
  downgrades, no destructive uninstall, and anything required by
  another active extension cannot be disabled.

## Step by step (example: `store-ports/collections/`)

1. Generate the scaffold: `pnpm store:port example-inventory`.
2. Review `savia-extension.json` (same id, version above any installed version),
   `entry.tsx` (mounts the real screen) and `store.json`
   (collections + screens from source).
3. Pack: `pnpm store:pack store-ports/collections` (validates the
   bundle, `dist/plugin-store/*.store.zip` + SHA-256).
4. Upload in **Mis plugins**, install (provisions collections),
   activate. The object route renders the sandboxed screen.
5. For a newer ZIP with the same plugin ID, upload the new version and
   choose **Update** in **Mis plugins**. Uploading alone does not switch
   the active installation to the new artifact.

Full contract in [plugin-store](../plugin-store.md) and the worked
ports under `store-ports/`.

## Intentional limits (not bugs)

No D1/Env/secrets access from UI code, no other tenant, no permission
bypass, no generic filters/aggregations until a real case requires
them, ordinary screens intact on disable. Server-side execution is
always declarative (`store.json`) or release services — never
uploaded code.

## Additional worked examples

Try the [HTTP echo port](../../store-ports/http-echo/) and the
[React task example](../../packages/plugin-example-tasks/). The hosted catalog
and its activation dependencies are maintained with the first-party sources.
See the [hosted release procedure](../runbooks/public-repository-operations.md).

`PluginApi.files` uses the native record-file routes (multipart upload,
authenticated binary download and versioned deletion).
`PluginApi.access.effective()` reads the current authenticated policy.
The embedded transport keeps the backend HTTP status for JSON error responses.
For `application/problem+json`, it uses the problem detail or title as the error message.
If the response has no readable message, it supplies a generic operation error.
The request deadline and caller abort signal stay active while the host reads
a JSON error body. When the deadline expires after error headers arrive,
the host keeps the HTTP status and any retry delay and supplies a generic message.
Studio preserves caller-supplied headers for writes, including custom content
types and idempotency keys. Multipart requests let the browser set the boundary.
Studio rejects HTML pages returned where JSON data is expected. Files requested
explicitly as blobs can still contain HTML. Studio cancels stalled JSON response
bodies after 15 seconds and preserves any HTTP failure status already received.

### Editors that outgrow an iframe

Use the optional `PluginApi.ui` host panel capability for full-height editors.
The original list iframe stays mounted while a second isolated instance renders
only the form when `savia.ui.panel` is present. Keep an inline fallback for old
hosts. See [the panel protocol](../plugin-store.md#host-managed-editor-panels)
for close/save lifecycle and release requirements. The shared Workbench provides
this behavior for activities, collections, commissions, claims, compliance,
issuance, endorsements, documents, opportunities, service and renewals.

Workbench ports also export `renderPanel(element, savia)` with an unmount callback.
This allows a hidden prepared frame to serve repeated drawer openings, each with
fresh form state. Use the activation's `savia` object, not ambient fetch, for editor
requests. Ordinary record forms opt into `localRecords` and distinguish durable
local receipts from backend acknowledgement; business actions stay remote.
