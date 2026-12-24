# Developing plugins in Savia

Plugins run inside Savia's sandboxed iframe and receive the host's `savia` API.
Use the workspace SDK and UI packages to avoid reimplementing mounting, forms,
collection access, pickers, and panel behavior. These packages are currently
workspace packages, not published npm releases.

Both object views and registered screen routes report their natural content
height to Studio. Keep the plugin root in normal document flow so the host
can scroll the whole page when rows load or filters expand. Editor panels
keep the height assigned by the host.

Pass a localized `placeholder` to `RecordPicker` when its accessible label
already describes the search action. Otherwise the picker builds a search
prompt from the field label.

## Create and run a plugin

From the repository root:

```sh
pnpm plugin:create tasks
pnpm install
pnpm dev
```

In another terminal:

```sh
pnpm plugin:dev packages/plugin-tasks --tenant 0
```

Open the URL printed by the command and sign in to the local application. Tenant
`0` is the local platform workspace; another existing local tenant ID can be
selected explicitly. The command does not create tenants or sign into the UI.
The local bootstrap credentials are described in [local setup](../onboarding/03-local-setup.md).

Edit `packages/plugin-tasks/entry.tsx`. The watcher bundles the plugin, validates
it through the ordinary upload handler and installs a new immutable build version.
After installation, the running admin clears cached object/extension metadata and
remounts the plugin iframe in place, preserving the current route. Unsaved state
inside that plugin resets; persistent collection records remain. If another screen
is open, the metadata is cleared and the Studio queries are marked stale for the
next visit. The watcher tracks imported workspace source files and the plugin's
manifest/store declaration. A failed build keeps the last successfully installed
version active and reports its error. Use `--once` for one build.

The local dev endpoint keeps a small per-plugin list of build versions it created.
Before the next upload it prunes only older inactive builds in that tenant; the
installed version stays available. Release uploads are not tracked or deleted by
the dev CLI, and plugin collection records are untouched.

`--origin` selects a loopback API (default `http://127.0.0.1:8787`);
`--admin-origin` overrides the printed admin URL. By default the CLI reads
`SAVIA_PUBLIC_ORIGIN` from the generated local API runtime, so Vite's selected
port is respected. Only loopback HTTP origins are accepted. The release manifest is never rewritten:
builds use a timestamp patch version in the local database. Do not distribute
those development artifacts. Returning a local installation to a lower release
version requires the normal explicit rollback flow.

## Files and public packages

- `savia-extension.json`: plugin identity, release version, and dependencies.
- `store.json`: collections, screens, actions, and configurable lookup fields.
- `entry.tsx`: the renderer mounted by the host.
- `test/`: plugin unit tests using the mock SDK.
- `@savia/plugin-sdk`: the supported host API types and `definePlugin` lifecycle.
- `@savia/plugin-sdk/react`: React mounting and resource hooks.
- `@savia/plugin-sdk/testing`: deterministic collection mocks and fault simulation.
- `@savia/plugin-ui`: generic workbench, record editor, record picker, attachments,
  schema helpers, and shared styles.
- Use `RecordPicker` from `@savia/plugin-ui/record-picker` to select a linked
  record. Provide `optionDetail` to distinguish duplicate labels and
  `onSelectRecord` when the plugin needs the selected row. By default typing
  only searches. Enable `allowManualLookup` on a workbench field that accepts
  free text to clear its old reference when the user edits the label.
- Import `PluginButton` from `@savia/plugin-ui/button` for labeled actions. Use
  `action` for a standard icon and set `type="button"` inside forms unless the
  action submits the form.
- Use `WorkbenchDisclosure` from `@savia/plugin-ui/disclosure` for native
  expandable details or `WorkbenchDisclosureTrigger` with your own state and
  `aria-expanded` for a controlled section.
- Use `WorkbenchFileInput` from `@savia/plugin-ui/file-input` with a visible
  `label`. Read files from `event.currentTarget.files` in `onChange`. The field
  displays the selection and leaves upload and validation to the plugin.

The checked-in `packages/plugin-example-tasks` is a runnable generic example.

## Mounting and host access

```tsx
import type { PluginApi } from "@savia/plugin-sdk";
import { defineReactPlugin } from "@savia/plugin-sdk/react";

function Screen({ savia }: { savia: PluginApi }) {
  // Render your interface, using savia for host operations.
  return <div>My plugin</div>;
}

const plugin = defineReactPlugin(Screen);
export const { render, renderPanel } = plugin;
```

`definePlugin` is the non-React equivalent: renderers return cleanup functions.
Repeated mounting and cleanup are handled per element. The React adapter manages
roots and locale context. A panel renderer must consume `savia.ui.panel`; the
shared Workbench already implements the hosted record-editor flow. Arbitrary
panel view names are not yet supported by the host's panel contract.

The React adapter forwards the optional render context to the component.
For a named screen, check `context.kind === "screen"` after narrowing with
`context && "kind" in context`. Use its `id` to choose the plugin view.

For filters and other transient forms, call `openPanel` with the
`record-editor` view, a short lowercase `params.editor` identifier and a
serialized `params.data` string. Return `{ status: "applied", data }` from
`completePanel` and validate the returned string before using it. Both strings
are limited to 2,048 characters. Applying a form does not persist records.

`loadRecords` from `@savia/plugin-ui/data` normally stops at 100 pages.
For complete reconciliation use `{ allPages: true }` as the third argument.
The reader rejects duplicate IDs, inconsistent totals and premature empty
pages. Use this option only when the complete result fits in memory.

The parent document, credentials, and internal React state are not exposed.
Operations cross the existing host bridge and the authenticated backend. Use
`savia.ui` for supported panels, `savia.settings` for versioned settings,
`savia.files` for attachments, and `savia.actions` for configured server actions.
In Studio and My Day, `savia.files.download(id)` stops after 15 seconds without
receiving file data. Downloads continue while bytes arrive within that limit.
Handle a stalled download as a failed request and let the user retry it.
An upload also fails if its confirmation stalls. The server may have saved the
attachment before its response was interrupted, so refresh the attachment list
before offering to upload the file again.
Check optional capabilities before using them. Keep external-service secrets in
backend-managed connections.

See [named screens](../plugin-store.md#named-screens) for URL and permission rules.
An editor can request `presentation: "fullscreen"` when it needs the whole viewport.

## Collections and connected fields

The plugin UI helper `loadRecords` uses local records when available. Pass
`{ preferServerReads: true }` for reports that need the current server state.
Pending local changes appear in these reports after synchronization.

```ts
const available = await savia.collections.list();
const customers = savia.collections.collection<Customer>(configuredCollection);
const schema = await customers.describe();
const page = await customers.list({
  q: search,
  searchFields: configuredSearchFields,
  page: 1,
  perPage: 20,
});
await customers.update(record.id, changes, { version: record._version });
```

For a server-confirmed insert into a local Studio collection, pass
`{ idempotencyKey }` as the second argument to `collection.create`. Generate
a new random key for each logical submission. Installed screens accept
16–128 ASCII letters, digits, underscores or hyphens. Keep the same key and
payload when retrying after an interrupted response. The host forwards the
key separately from record fields. A successful replay returns the original
receipt without running creation automations again. Reuse by another creator
or with different input fails. A deleted record cannot be recreated with
its earlier key. This option requires matching SDK, shell and host versions.
Local-first mutations use their own mutation IDs.

Collection names and field mappings may come from tenant configuration. Reads and
writes keep normal backend row/field permissions. A logical lookup ID does not
grant permission to access its target. See [connected fields](../plugin-store.md#tenant-configured-field-lookups).

`savia.collections` mutations are confirmed by the server. For supported local
collections, `savia.localRecords` returns a receipt whose `persistence` is
`local` or `server`. Do not hide that distinction in a generic save helper.
Actions that require authoritative confirmation, such as payments, use the
server API. Hooks provide loading/error state and refresh but do not add another
persistent browser cache.

## Verification and release

```sh
pnpm --filter @savia/plugin-tasks test
pnpm --filter @savia/plugin-tasks typecheck
pnpm plugin:dev packages/plugin-tasks --tenant 0 --once
pnpm store:pack packages/plugin-tasks
```

Test collection success, denied access, disconnected requests, version conflicts,
and changes to collection or query while a previous request is in flight. The
SDK mock is a unit-test aid, not evidence of backend authorization or offline
persistence. Then test inside the real local iframe: first load, open/close the
host panel, lookup search, save/reopen, and any permission-dependent behavior.
The final `store:pack` uses the checked-in release version and the normal bundle
validation. Upload/install that artifact through the usual release process.

## Local development endpoint

`pnpm dev` generates a private local Worker entry and an independent random
`plugin-development-key` under `apps/api/.wrangler/local-runtime/` (ignored by Git,
file mode 0600). The CLI reads this key directly from disk. The local entry only
accepts loopback requests with that credential and rejects browser Origin headers.
It permits plugin upload/install into an explicitly selected existing tenant.
Production and preview still use `apps/api/src/index.ts`, which does not mount
this development endpoint. Never copy local runtime configurations to a deployment.
The local wrapper re-exports both `RealtimeHub` and `WhatsappDispatcher`, matching
the Durable Object bindings in the API configuration so the local Worker can start.

## Create with AI inside Savia

Open **Plugin Studio** in the left navigation to access the dedicated `/plugin-studio`
workspace. Choose an authorized workspace, then create or reopen a saved project.
The store's **Create plugin** and **Edit source** actions also open this workspace.
The editor, compiler and React runtime load on demand.

Desktop opens with a hierarchical file explorer and Monaco editor; open the Savia
AI conversation from **Chat** when needed. Expand folders with the mouse or arrow
keys, and use **Find files** to filter paths. Drag separators to resize panels,
or hide Files/Chat from the workspace toolbar. Source files and configuration files
open in separate closable tabs; returning to a file preserves its editor and undo
history during the session. Archived source files appear under **src** so their
filenames remain distinct from the project's configuration files. Monaco includes syntax highlighting, line numbers,
folding, suggestions, and Find/Replace (Ctrl/Cmd+F). **Search** (Ctrl/Cmd+Shift+F)
searches literal text across all editable source and configuration files, ignoring
case. Results are grouped by file with line numbers; selecting one opens its tab,
scrolls to the line, and selects the match. Results update with edits. Binary assets
and the compiled recovery bundle are excluded when original sources are present.
The first 500 matches are shown; refine the query if the limit is reached.
Preview is another editor tab.
Below 600px of available workspace width, narrow layouts
show **Files**, **Search**, **Code**, **Preview** or **Chat** one at a time, without resetting
source or the running plugin. Monaco is bundled with the app shell (no CDN), and
`entry.tsx` offers ghost-text inline completions from the workspace's
server-side AI configuration; provider keys never reach the browser.

Retained archive source editors enable Monaco syntax diagnostics and completion.
Semantic type diagnostics are disabled there because archives do not include the complete
dependency and type-only source environment. **Preview** resolves the actual
retained import graph and supported runtime dependencies and reports compilation
errors before publication. Standalone entry files and other code editor surfaces retain semantic diagnostics.

Send a request with Enter (Shift+Enter inserts a line break). The request appears
immediately and the assistant answer streams live, with input/output token usage
(↑/↓) beside the pending indicator and under the finished answer. While a
generation runs, the composer stays enabled and further prompts join a visible
capped queue that drains in order; cancel stops only the running request.
Failed requests can be retried without duplicating the conversation. Changed
files open in Monaco's inline diff viewer before **Apply changes**. The current
code stays unchanged until applied. Saved-project status appears in the bottom
status bar.

**Run** validates and opens preview; **Publish** releases the validated revision.
The browser downloads the preview runtime when compilation starts. It loads the
bundled Zod or PDF-lib dependency when an archived project imports that library.
Use **Stop preview** during compilation to return to editing. The editor ignores
late results and errors from a stopped compilation.
If the preview frame does not report readiness within 15 seconds, Savia closes
the frame and shows an error. Run the preview again to start a fresh frame.
The project options menu contains import/export and the optional publication
destination. This bounded Savia plugin workspace starts with the four files
below and supports the reviewed web extension catalog described at the end of
this guide. General-purpose npm workspaces and terminal extensions are outside
its scope.

The resizable layout uses [Allotment](https://github.com/johnwalley/allotment),
a React component derived from VS Code's split-view implementation, alongside
Savia's existing Monaco and assistant Markdown renderer. Alternatives reviewed:
[monaco-vscode-api](https://github.com/CodinGame/monaco-vscode-api) integrates full
VS Code services but requires initialization before any existing Monaco instance;
[Eclipse Theia](https://github.com/eclipse-theia/theia) is a broader IDE framework;
[Sandpack](https://github.com/codesandbox/sandpack) provides an editor/preview toolkit
with its own bundler iframe. Keeping Savia's compiler and isolated preview preserves
the publish validation contract and existing on-demand editors.

Monaco and the preview follow the workspace palette and update when the theme
changes. The isolated preview receives validated color/font values, not access to
the parent document or its stylesheets. Explicit styles written by a plugin still
take precedence; new starter projects inherit the preview font.

The project contains:

- `entry.tsx`: a single TypeScript/JSX module exporting `render(element, savia)`.
  `React` and `createRoot` are available without imports. Return an unmount function
  from `render`. The IDE bundles React into the final self-contained ESM artifact.
- `savia-extension.json`: identity, label, dependencies and semantic release version.
- `store.json`: the normal collections, screens, settings and action declarations.
- `preview.json`: mock `{ collections: { collection_name: [records] }, settings: {} }`
  data for preview; use invented test data rather than secrets or customer records.

Describe the plugin in the chat. The generator uses the selected workspace's
server-side AI configuration and requires an active tenant administrator membership
or platform administrator access to the selected active tenant.
The generator receives bounded collection names, labels and field types through the
workspace’s authenticated collection-definition endpoint. It cannot execute tools,
publish, install plugins or access live record values. A failed schema lookup stops
generation rather than guessing the workspace schema.
Review each changed file in the proposal, then apply or discard it. Applying can
be undone until the next manual edit. Generation errors leave the current project
untouched; generation can be cancelled. Previewing the current files remains available
while AI is generating; applying changes and publishing wait until generation finishes.
The chat shows elapsed time and permits retry after a failure. The server applies a
90-second deadline across configuration, metadata lookup and generation; the client
also bounds token acquisition and transport at 100 seconds even if cancellation is
not honored by the transport. Provider credential, quota and timeout failures are
reported separately.

Generated files must pass the manifest, store, collection, source-policy and fixture
validators. If they fail, the server asks the model once to repair the rejected files
using bounded per-file diagnostics within the same deadline. Only validated proposals
are returned. If repair fails, the chat displays the affected file and validation
path; it does not replace the current project or a previous pending proposal.

Run the preview after editing. It executes the same compiled module that will be
published, inside an opaque, no-network iframe with mock collection/settings APIs.
Preview writes are temporary and reset on every run. The console reports runtime
errors. Actions, attachments, host panels and integrations need installed-plugin
verification and are not simulated as successful backend operations. Preview is
not proof of backend permissions or integration connectivity.

Publication is enabled only after the current revision previews successfully.
Any edit invalidates that preview. The preview gate is checked immediately before
upload starts; a later runtime error does not roll back an acknowledged release.
**Publish to store** uploads the validated ZIP
to this workspace's store and activates that exact version in the workspace.
For an installed plugin with the same ID, this updates its active version.
**Publish without activating** in project options retains a catalog-only release.
If activation fails, the publication receipt offers **Activate this version**
to retry without uploading again. Existing
permission checks, quotas and immutable versions still apply. Increment the
manifest version for a changed release. When the deployment explicitly configures
a separate registry publisher credential, a destination selector also offers the
shared catalog. This forwards the validated ZIP to that namespace; other tenants
must import and install the release. The shared catalog and workspace inventory
refresh when you switch tenants; adding or installing a release stays disabled
until the selected workspace's inventory has loaded. Reader credentials cannot
publish.

Solution package reviews and exports belong to the workspace where they started.
If you leave that workspace while a file is being read, Studio discards the
unfinished review. An installation already sent to the server can finish in its
original workspace. Studio reads its updated inventory when you return.
If the server confirms a change and the catalog refresh fails, Studio reports
that the change was saved. **Refresh catalog** retries the read and restores
package actions once the current state loads.

Projects are saved automatically on the server, scoped to the signed-in principal
and workspace. **Create plugin** lists saved projects and offers a new project.
The editor loads after you open, create, or import a project.
Saved projects can be deleted from that list without deleting published releases.
Each save uses optimistic versioning; a conflicting save leaves the draft intact
and offers retry or saving a separate copy. If **Save as copy** loses its
response, retrying it with the same draft opens the copy if it was saved.
A scoped browser recovery copy protects pending edits across reloads when local
storage is available. The editor warns
before unloading while a server save is still pending, including when undoing
the edit that is being saved. If its response is lost, Retry checks whether the
next server version matches an unconfirmed save. Once confirmed, newer edits
save against that version. Do not close the page until
“Project saved” appears if browser recovery storage is unavailable.
**Back to projects** waits for pending edits to reach the server before showing
the refreshed project list.
Reopening a project clears a recovery copy that matches the saved files and
conversation. If the server has a newer version and the recovery copy contains
different edits, Savia saves those edits as a separate project. Project actions
stay disabled while the copy saves. The editor then confirms the recovery. If
saving fails, the recovery draft stays available and reopening retries it.
If the server created the copy before losing the response, restarting recovery
reopens that copy when its saved contents match the recovery draft.
Recovery uses the source files and conversation. Editor preferences come from
the server, and separate recovery projects start with default preferences.

The store project list groups releases by plugin ID and sorts semantic versions newest
first. **Edit latest version** creates an editable project from the latest release.
Historical releases offer **Use as base**: the selected release's files are copied
into a new project, with its target version incremented from the current catalog
latest version (not from the historical version). Published releases remain
immutable; publishing a new version at or below the catalog latest is rejected.
Identical retries of an existing release remain idempotent.
After publishing, the project picker refreshes its catalog before returning so
its latest-version actions reflect the new release.

Repository-built ZIPs include `src/original-source.json`, a map of workspace-owned
files from the build graph, including original TSX, JavaScript, CSS, JSON, and image
assets. The editor opens the source entry in Monaco and lets users edit source
modules and text assets with their repository paths. Retained PNG/WebP data URIs
are read-only. Preview and publication compile the edited module graph, including
relative imports, `@savia` workspace aliases, CSS, and literal dynamic imports.
Archives must contain exactly one source entry module; ambiguous entries are
rejected rather than selecting a dependency by filename ordering.
React, Zod, and PDF-lib are bundled locally; no dependency is downloaded during
compilation. The old compiled entry is kept only for exact runtime recovery and
is hidden while complete originals are available. Saving, exporting, importing,
and publishing preserve the source map. The assistant currently supports
single-module projects; edit multi-module originals directly in the code editor.
Reopen a published release to obtain newly attached originals; existing drafts
are not overwritten.

Older packages uploaded without
authoring sources, or whose historical source archives omitted required image
assets, open the retained compiled JavaScript together with the original
manifest and store configuration. A notice identifies this as a compiled copy; original TSX
cannot be reconstructed from the bundle. Preview runs the actual plugin rather
than a replacement starter. Reopen the published version to recover it; existing
projects created from the older counter fallback remain separate drafts. Runtime artifacts and sources are retained atomically;
published source versions are immutable. The **Create plugin** project list also offers
published store versions to open as new projects. **Export project**
and **Import project** remain available for portable JSON backups (chat
history is saved in server projects but is not included in that portable export).

Deployment requires database migration `0038_plugin_authoring_projects.sql` (D1
or the matching PostgreSQL migration), the API and admin bundles, and existing
workspace AI configuration. Shared publication additionally needs `publishToken`
in `PLUGIN_REGISTRY_TENANTS`; see [the registry guide](plugin-registry.md).

AI authoring supports one TSX module, built-in React, and the Savia host API.
Manual source editing additionally supports the retained multi-module build graph
and the shipped dependencies described above. Preview settings start from the
package's `store.json` defaults, with `preview.json` settings overriding matching
keys; mock preview changes do not modify workspace settings. It does not install arbitrary npm dependencies, run Node processes,
or grant direct network access. Use the repository SDK/build workflow for plugins
requiring extra bundled libraries. AI authoring files remain limited to 100 KB.
Saved editor projects accept up to 2 MB in `entry.tsx` for compiled release recovery, 100 KB per configuration
file, and 5 MB for serialized project JSON (including escape sequences);
the optional original source archive accepts up to 256 files and 2 MB.
preview fixtures allow up to 200 records per collection. Store artifacts are
limited to 6 MB each, with a 64 MiB aggregate quota per tenant and up to 10
versions per plugin.

Large retained source records and editor drafts are compressed transparently on
backend storage to fit the database row limit. The API and editor recover the
exact original file text; existing uncompressed records remain readable. Records
that still exceed the storage limit after compression are rejected before writing.

## Editor extensions

The plugin editor's **Extensions** panel enables reviewed web extensions for the
current project. The initial catalog contains **Prettier** (`savia.formatter`)
for TS/TSX, JS/JSX, JSON, CSS and HTML, and **React snippets**
(`savia.react-snippets`) for React components (`sfc`) and state (`useState`).
Use **Format document** or Shift+Alt+F to format, and Ctrl+Space to open
completion suggestions. Disable an extension to unregister its providers.
The web editor loads Prettier on demand. JSON and CSS load only their required
parsers. Formatting JavaScript, TypeScript, and HTML also loads parsers for
embedded code, including scripts and styles in HTML.

These reviewed bundled extensions are separate from extensions installed from
the marketplace. A project manager can search the Open VSX registry or upload a
`.vsix` package in the Extensions panel. Savia inspects the package before
installation and shows its publisher, version, license, compatibility, and
declared dependencies. Installing and updating are explicit actions; registry
metadata or a successful inspection never installs or enables code by itself.

Registry API requests stay on `https://open-vsx.org`. VSIX downloads can follow
bounded redirects from that registry to its official content host,
`https://openvsx.eclipsecontent.org`; arbitrary hosts, HTTP URLs, and credentials
in URLs are rejected. Download deadlines and size limits apply across redirects.

Packages are limited to 20 MiB compressed, 64 MiB expanded, 10,000 files, and
8 MiB per file. Installed package storage is limited to 128 MiB per tenant;
each project can reference up to 32 installations. Enabling a theme selects
its matching light or dark theme. Snippet contributions become editor completions.

Only browser-compatible VS Code web extensions can run. An extension that
requires Node.js, a terminal, native modules, or unsupported VS Code APIs stays
unavailable in this editor. Dependencies must be installed explicitly. Installed
packages are immutable and project settings pin the chosen installation and
digest. Updating a pinned extension requires an explicit update. When removing
an enabled extension, Savia updates the current project and retires the package
in one operation. If another project still references the package or the current
project version changed, the removal leaves both the project and package intact.
The editor checks the saved project after an interrupted removal response. It
keeps source edits made while the request was in flight and resumes autosave
after the removal succeeds or the server rejects it. If saving those edits
fails, retry the save from the editor.
Returning to the project list waits for the pending draft save, including when
the server rejects the removal.
Project extension references are saved in the backend and restored when
reopening the project.
Source edits made during an extension change keep the requested references in
the same project draft. If activation fails, the editor restores the previous
references and saves them with the latest source. A failed restore save keeps
the previous settings queued so the project can retry them.
Returning to the project list cancels an activation change that is still awaiting
confirmation. The project saves the previous references with the latest source
before closing.

Third-party extensions run in a separately hosted, cross-origin WebWorker
runtime. They do not receive Savia application cookies or access to the parent
page. Installation and project changes require the existing project management
permission. Review the publisher, license, and package details before enabling
an extension in a project.

Preview deployment waits for the isolated runtime before building the parent
application. Bounded readiness retries allow a newly published origin to
propagate; missing isolation headers or cookies still fail the deployment.

Enabling an extension starts an isolated VS Code API editor with retained file
models, undo history, project search navigation, and the existing draft/preview
publication flow. The isolated editor retains the plugin's React, JSX and
`createRoot` declarations. Monaco's TypeScript worker provides completion
from the current project files, including unsaved edits, without executing them.
Completion also works in projects with only a single `.tsx` or `.jsx` file.
The iframe keeps its TextMate worker and extension host configuration when
completions load, so extensions can restart after you replace or disable a VSIX.
The first completion allows up to 20 seconds for the worker to load. Later
requests time out after five seconds. After a timeout, the next completion
starts a fresh completion session.
When the editor cancels an outdated completion, its response and timeout are
discarded so the current request can continue on the same worker.
The isolated editor also cancels inline suggestion requests when their editor
token expires, when the entry file closes, or when the editor session ends.
The standard editor cancels pending suggestions on an edit, a newer suggestion
request, a switch to read-only mode, or when the editor closes.
Project extension settings are saved in the backend and
restored when reopening the project; they are not part of the plugin ZIP or
browser recovery storage. Versions opened for inspection remain read-only.

The standalone editor document is excluded from the offline app-shell fallback
at both `/plugin-editor.html` and Cloudflare's canonical `/plugin-editor` URL,
including query strings. Keep both routes excluded when changing PWA routing.
The editor updates its virtual workspace from acknowledged project changes so
extensions that read a project file see the latest acknowledged content. Newer
local edits stay in the editor until Savia acknowledges them.
When an import replaces the project sources, the editor removes obsolete files
and their empty directories from the virtual workspace before writing the new
ones.
If the editor iframe reloads, it receives the current project and begins a new
edit sequence. Unchanged project state stays in the iframe during ordinary
workspace updates.

The preview editor currently searches Open VSX and also accepts local VSIX
uploads; it does not use Microsoft's Marketplace. A package that fails the
browser compatibility checks cannot be activated even if it can be inspected.
The same-origin bundled-extension fallback remains available when the isolated
runtime is unavailable, but marketplace and VSIX extensions stay disabled.
The editor loads installed extension metadata once for each set of newly
requested extensions. It downloads and activates packages one at a time, after
their required dependencies are active. It reports missing or circular
dependencies before downloading the affected packages. The editor reuses an
active extension until it is disabled or the editor session reloads.

The Extensions panel opens on popular Open VSX snippet candidates filtered for
this web editor, rather than the registry's desktop-heavy overall download chart.
Marketplace cards show Open VSX's
average star rating, review count, and download count with localized number
formatting. Download counts are registry downloads, not unique installations;
missing statistics are shown as unavailable and are not replaced with zero.
Each candidate's exact-version manifest is checked against the same
engine, desktop-only, API proposal, and declarative contribution rules used by
VSIX inspection. Candidates whose manifests cannot be verified are omitted.
This is a manifest preflight, not a guarantee that the complete package works:
inspection still validates archive limits, resources, and browser code before
installation. Desktop-only packages are rejected before downloading their VSIX;
packages over the 20 MiB compressed limit receive a size error rather than a
generic upstream service error. When a candidate has a specific web or universal
build, that target platform is retained through listing, inspection, manifest
lookup and package download so another platform variant cannot be substituted.

Its single search field
queries the marketplace automatically as you type; typing from Installed returns
to Marketplace. Clear the field to browse popular snippets again. Select Installed
to filter installed and bundled extensions with the current query. The fixed
header includes Upload VSIX, and package inspection appears above the scrolling
results before an explicit install or update. Installed extensions share one
operation at a time. Wait for the current installation, removal, or project
activation change before changing another extension or uploading a VSIX.
Filtering can leave an empty page while later registry pages still
contain candidates. Load more remains available until the registry has no
further pages. Installed and bundled extensions use their local filter
independently of marketplace preflight.

### Delete published versions

Use **My plugins → Delete version** to remove a specific release, or expand **Older versions** to delete a historical release. Deleting an older release preserves the active installation; the active release must first be disabled. The confirmation can also remove its shared R2 ZIP when publisher credentials are configured. It is selected by default and warns that future imports elsewhere will no longer work. Local cleanup removes the release and source files while preserving editable drafts. See [registry deletion and ownership](plugin-registry.md#delete-a-release-from-the-ui) for failure and credential behavior.

## Native VS Code authoring

Use the [native VS Code extension](vscode-plugin-development.md) to check out published workspace sources, edit ordinary files, build with the shared browser compiler, and publish guarded immutable versions.

### Workbench metric accessibility

Keep the metric label in a definition term and its value and supporting text together in the following definition description. This preserves the association in the accessibility tree. Provide a written status alongside the badge color and check contrast on both host themes.

## Chat in React plugins

Use `@savia/plugin-ui/chat` inside a panel with a bounded height. The module includes its own CSS. The plugin owns the conversation ID, draft, message history, request lifecycle, and provider authorization. Pass translated labels and stable message IDs. Render plain text by default. For rich content use a safe renderer that validates links.

```tsx
import { useState } from "react";
import {
  Chat,
  ChatLog,
  ChatMessage,
  ChatComposer,
  ChatAttachment,
} from "@savia/plugin-ui/chat";

type Message = { id: string; role: "user" | "assistant"; text: string };

function SupportChat({
  id,
  messages,
  send,
  review,
}: {
  id: string;
  messages: Message[];
  send: (text: string) => Promise<void>;
  review: (files: File[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Chat label="Support">
      <ChatLog
        label="Messages"
        conversationId={id}
        status={busy ? "Working…" : null}
      >
        {messages.map((m) => (
          <ChatMessage
            key={m.id}
            role={m.role}
            label={m.role === "user" ? "You" : "Support"}
          >
            {m.text}
          </ChatMessage>
        ))}
      </ChatLog>
      {failed && <p role="alert">Could not send. Try again.</p>}
      <ChatComposer
        label="Message"
        sendLabel="Send"
        value={draft}
        onChange={setDraft}
        disabled={busy}
        maxLength={2000}
        onSend={async (text) => {
          setBusy(true);
          setFailed(false);
          try {
            await send(text);
            setDraft("");
          } catch {
            setFailed(true);
          } finally {
            setBusy(false);
          }
        }}
      >
        <ChatAttachment
          label="Attach"
          accept=".pdf,.png"
          disabled={busy}
          onFiles={review}
        />
      </ChatComposer>
    </Chat>
  );
}
```

Mount the panel with `key={id}` when switching conversations to isolate drafts. Use the message `actions` prop for citations or document actions. Update the last message to stream text. The log follows new content until the reader scrolls up. Enter submits and Shift+Enter adds a line. Use `sendDisabled` to allow typing while sending is unavailable.

The picker returns local files only. Validate contents and permissions on the server and obtain consent before sharing data with a model. Use the plugin's authorized backend action in `send`. Never pass provider keys to the component.

### Chat without React

Import `createChatDOM` from `@savia/plugin-ui/chat-dom` and the styles from
`@savia/plugin-ui/chat.css`. Call `createChatDOM(container.ownerDocument)` to
get the same panel, log, message and composer elements in an embedded frame.
Append the log and composer root to the panel. Append safe content to
`message("user")` or `message("assistant")` using DOM nodes and textContent.
Pass a tools element to the composer for document selection. Use its returned
input and button to restore focus and update disabled state when permissions
or source selections change. The plugin supplies onChange and onSend and owns
its draft, asynchronous errors, live updates and scroll restoration.

### Chat forms and local workspaces

Use the shared question form to collect editable replies. Its optional
`draftLabel` describes what the host will do with the draft. The host controls
delivery, cancellation and consent. See the plugin SDK guide for document
previews and voice recording.

Self-hosted admin builds can enable the local Studio workspace by setting
`VITE_SAVIA_LOCAL_STUDIO_WORKSPACE=1` and listing exact HTTPS origins in
`VITE_SAVIA_LOCAL_STUDIO_ORIGINS` (comma separated, including nonstandard ports).
Loopback HTTP access remains limited to development builds.
