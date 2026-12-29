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

## Phone and tablet behavior

In a narrow frame, Workbench keeps search and the create action visible.
The collection summary, filters and secondary actions expand on demand.
Use short localized column labels and put an identifying field first. Each
card shows that value as its heading and keeps the remaining field labels with
their values. The record editor keeps save and cancel reachable while fields
scroll. On phones the chat composer accepts multiple lines with Enter and
uses the send button for submission.

On a tablet the Workbench uses its available content width. It reserves
128 CSS pixels for actions and 112 per configured column. If that space
is unavailable, each record keeps its labels in a card. The editor can
use two columns when its own container has at least 42 rem. Keep long
fields and attachments full width.

Test the plugin inside its frame at 320, 390, 700, 820, 1024 and 1366 CSS
pixels and in touch landscape at 844 × 390. Include a long field value, a
translated action and a keyboard-only edit. Resize the panel independently
of the browser and check the wider table. For the behavior of installed versions see
[phone layouts and existing installations](../plugin-store.md#phone-layouts-and-existing-installations).

## Create and run a plugin

From the repository root:

```sh
bun run plugin:create tasks
bun install
bun run dev
```

In another terminal:

```sh
bun run plugin:dev packages/plugin-tasks --tenant 0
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

## Catalog categories

Set `categories` in `savia-extension.json` so people can find the plugin in
[My plugins](../plugin-store.md#finding-plugins-by-category). New CLI and
Plugin Studio projects start with `["General"]`. Replace it with the names
that describe your plugin. Use a plain string for a shared name or an
object for a stable ID with translated labels.

```json
{
  "categories": [
    "LaborApp",
    {
      "id": "payroll",
      "label": "Payroll",
      "labels": { "es": "Nómina", "pt": "Folha de pagamento" }
    }
  ]
}
```

Declare 1 to 12 distinct entries. Names and labels must be 1 to 60 characters
after trimming and cannot contain control characters. Object IDs use 1 to 48
lowercase letters, digits, underscores or hyphens. Optional translations use
`es`, `en` and `pt`. The base label is the fallback for missing translations.
A plain name doubles as its ID after normalizing case, whitespace and Unicode.
Use the same ID across plugins and releases that belong in the same filter.
The existing family IDs include `laborapp`, `aseguradoras`, `licitaciones` and
`bi`.

Earlier v1 manifests can omit the field. An empty array is invalid. To change
categories on a published plugin, increment its version and publish the new ZIP.
The catalog uses the latest available manifest even when the installed version
is older.

## Files and public packages

- `savia-extension.json`: plugin identity, release version, categories, and dependencies.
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
- Use [Savia's step wizard](#step-wizards-in-react-plugins) from
  `@savia/plugin-ui/wizard` to guide people through a form.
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
bun run --filter @savia/plugin-tasks test
bun run --filter @savia/plugin-tasks typecheck
bun run plugin:dev packages/plugin-tasks --tenant 0 --once
bun store:pack packages/plugin-tasks
```

Test collection success, denied access, disconnected requests, version conflicts,
and changes to collection or query while a previous request is in flight. The
SDK mock is a unit-test aid, not evidence of backend authorization or offline
persistence. Then test inside the real local iframe: first load, open/close the
host panel, lookup search, save/reopen, and any permission-dependent behavior.
The final `store:pack` uses the checked-in release version and the normal bundle
validation. Upload/install that artifact through the usual release process.

## Compare drafts locally

The experimental [draft comparison script](../../apps/admin/scripts/preview-plugin-diff.mts)
uses the Studio compiler and mock preview without publishing or installing
anything. Use Node 22.15 or later with the workspace dependencies installed.
From the repository root, run the Tasks demo or supply two JSON projects
exported from Studio's project options. Paths can be absolute or relative
to the repository root.

```sh
bun run plugin:diff --demo
bun run plugin:diff /path/base.json /path/edited.json
```

Open the printed `preview.html` link in a current browser. Select **Antes**,
**Con el cambio** or **Ver diff**. In the demo, **Urgentes** shows two of
four tasks. On a phone, expand **Filtros** first. Each switch resets mock
records. If a draft fails to compile, the command exits with an error and
still writes the diff and any working preview.

Keep the original export and the small `changes.json` next to the preview.
Pass a base and one or more patches in order to test a later revision.
Include `--export` to also write an importable `restored.json`.

```sh
bun run plugin:diff /path/base.json /path/a-to-b.json /path/b-to-c.json --export
```

The command checks each base and target digest before previewing. For a
chain, the output patch describes the net change from the supplied base.
Keep intermediate patches to revisit earlier steps. The demo includes its
own `base.json`. Each run writes a separate private directory under
`.superpowers/plugin-diffs/`. Delete disposable previews when finished.
They include compiled code and mock data. Only open trusted inputs. The
local command shares its patch format with Studio. It runs offline and does
not read server history or contact a Runner.

## Local development endpoint

`bun run dev` generates a private local Worker entry and an independent random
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

### Create and try a plugin with Runner

1. Connect Savia Companion with the `savia-ai` capability on your account. Choose
   **Create with Runner**. Studio saves a private starter project and opens the
   chat with **Savia Companion Runner** selected. You can also select Runner
   in the chat of an existing project. Studio remembers this choice.
2. Describe the plugin and its test data. Studio confirms your current draft,
   sends the request to Runner, then compiles the proposal and opens its
   isolated preview. When several prompts are queued, the final successful
   proposal opens automatically. **Try proposal** runs it again. **Try draft**
   returns to the saved code. On a small screen, **View proposal** opens the
   conversation from the preview.
3. Select a changed file to review the inline diff. Ask for further changes to
   the pending proposal, choose **Apply changes** to save it as a new draft
   revision, or discard it. Until you apply it, the proposal is stored as a
   separate patch. Reopening the project restores that proposal and its provider.
   A manual source edit or import clears it. An unverifiable proposal leaves
   the saved source accessible.
4. Open **History** to compare, try or restore any saved source revision. All
   these actions leave the catalog and installed plugin unchanged.

A first request can generate the four editable project files. Follow-ups and
large inputs use bounded, exact text replacements. When a project retains a
source archive, open a text module under **src** before asking Runner to
edit it. The model receives that module and project configuration. Compiled
fallback code, other modules and binary assets stay out of the request.
Studio compiles the complete edited graph locally before offering the change.
Each input file can contain up to 100 KiB. The serialized job and response
must also fit the Runner limits. Select a smaller module or shorten the
request and fixtures if prompted. A disconnected Runner can be reconnected
and retried. Savia keeps the selected provider.

### Edit visually in Studio

Open a private project or an unapplied proposal. **Import private copy** in the
project list takes a Studio project JSON file, assigns a fresh plugin identifier
and starts an independent history at version 1. It leaves the previous project,
its conversation and its release untouched. Files uploaded through this action
should contain only source and synthetic preview data you want in the draft.

1. Choose **Visual** or **Select element**. Click an outlined element in the
   inspection frame or pick it by keyboard in **Selected element**. The
   inspector links to the source location and, when different, the renderer.
2. Edit **Visible text** and expand **Style and size**. Change foreground or
   background colors, text size, corners, margins, padding, width or height.
   Dimensions are in CSS pixels. An empty field keeps the source value.
   **Reset style** clears pending style changes for that element. Studio
   applies validated source edits locally and shows the cumulative diff size.
3. In **Order and content**, drag a label within its sibling group, use **Move
   up** or **Move down**, duplicate it or delete it. Dropping inside the
   inspection frame asks for confirmation in Studio. Studio recompiles after
   each layout change to refresh the source positions. **Discard edit**
   returns to the start of this session, including an earlier proposal.
4. To change behavior, select an element and choose **Ask Runner**. Review
   the source location, describe the change and send it. The selection adds
   its tag, line and optional property to the normal module context. Selecting
   a Workbench table focuses the plugin configuration that owns its columns.
   Visual styles change the draft's retained renderer, leaving the shared
   package and other plugins unchanged.
5. Choose **Try changes**. The interactive preview uses the clean source.
   **Responsive** fits the available pane. **Desktop** (1280 px), **Tablet**
   (768 px) and **Mobile** (390 px) use real layout widths for media queries.
   A narrow pane scales the outside of the frame. As you drag a split pane,
   Studio applies its latest usable size on the next animation frame, keeping
   the plugin mounted. Switching device in a clean preview runs the checks
   again at the selected width.
6. Review the proposed files in Chat or choose **Download diff**. The
   [local comparison tool](#compare-drafts-locally) can replay a patch
   against the same base. Once checks pass, **Apply changes** or **Apply to
   draft** creates a private source revision. Wait for **Saved** before
   closing the browser. Reopening a proposal requires a fresh test.

The inspector considers up to 80 locations, 500 characters per text edit
and 256 Ki UTF-16 code units per module. It supports static JSX labels and
unambiguous Workbench bindings for `title`, `description` and `createLabel`.
The localized Tasks example keeps its captions in a static configuration.
Editing one of them changes the source caption. Supply a matching translation
in its message catalog to show a different caption for each language.
A container can expose styles while keeping dynamic content read-only.
Reordering works for contiguous sibling labels and static blocks. Select
a parent to move a section and its nested labels as a unit.
Elements with handlers, identifiers, repeated rendering or ambiguous bindings
may require direct source edits or **Ask Runner**. Temporary selection
attributes stay in the inspection frame.

#### Try a private Tasks example

Run `bun run plugin:diff --demo` locally. Choose **Import private copy** and
open the printed `tasks-starter.json`. This local copy uses the example's
retained source, four fictional records and stable test IDs in its private
Workbench. Select the table and ask Runner to add an **Urgent** filter with
the value `urgent` for names starting with `Urgente`. Keep the **All** filter
with value `all`. In Desktop, switch between `filter-urgent` and `filter-all`
and check that `tasks-table` shows two rows and then four. In Mobile, use
**Filters** to check the same result in the card list.

For a generated check that runs at every width, ask Runner to fill
`tasks-search` with `Urgente` and then clear it. Check the full text of
`tasks-summary` before, during and after the search. In Spanish the summary
changes from `4 registros · Valores` to `2 registros · Valores` and back.
A check targeting a desktop-only table will fail on a phone. Compare the
result to version 1 and restore the original draft. This workflow requires
no publication or activation.

### Run automatic browser checks

Every clean preview checks that the plugin renders visible content. Studio
also runs the optional `checks` from `preview.json` in a separate sandbox
with its own fixture data. The visible preview stays available for manual
testing. Checks run in order and share state within that disposable sandbox.
Every new run starts from the original fixtures. This applies to drafts,
proposals and historical previews.

The starter counter declares this check. Keep **data-testid** values stable
when changing visible labels. Replace the counter check when building a
different plugin.

```json
{
  "collections": {},
  "settings": {},
  "checks": [
    {
      "name": "Increment counter",
      "steps": [
        {
          "action": "expectText",
          "testId": "counter-value",
          "text": "Counter: 0"
        },
        { "action": "click", "testId": "counter-add" },
        {
          "action": "expectText",
          "testId": "counter-value",
          "text": "Counter: 1"
        }
      ]
    }
  ]
}
```

- Each step identifies one visible element under the plugin root by
  `data-testid`. Use an ASCII letter followed by letters, digits, underscores
  or hyphens, up to 64 characters in total.
- `click` activates an enabled button, checkbox or radio control. Clicking a
  submit button validates the form and triggers the plugin's local submit
  handler in both previews. Native form submissions stay blocked.
- `fill` takes a `value` for an editable text, search, email, telephone, URL
  or number input, or a textarea. `expectText` compares all visible text
  with `text` after trimming and normalizing whitespace.
- `expectRowCount` takes a table's test ID and a `count`. It counts visible
  direct body rows, excluding headers, footers, nested tables and hidden rows.
- A plan allows up to eight checks, eight steps per check and 32 steps in
  total. Use short synthetic values of up to 160 characters. Checks cannot
  supply code, URLs to visit or arbitrary selectors.
- After a successful preview, expand **Checks** and choose **Generate checks
  with Runner**. Review the request before sending. The interactive frame
  reports up to 100 unique visible test IDs and tag names. Add stable
  `data-testid` attributes if the controls or results are missing. Each new
  check must exercise a control and verify a result. Studio appends the checks
  to `preview.json`, preserving existing checks, fixtures and source.
- Expand **Checks** to see progress or the first failing step. Use **Run checks
  again** after a change. **Fix with Runner** prepares a request with a bounded
  diagnostic referencing the failed check and step. Review it and send it
  explicitly. Repair mode preserves the entire original `preview.json`.
  To change a check or its data, edit that file or start a separate request.
  The new proposal must pass again. A failure blocks applying a
  Runner or visual proposal and publishing the current draft.

Studio runs these checks in the browser. The history includes the test plan
in the source diff. Pass results belong to the current preview session.
Loading or restoring a version requires testing its exact files again.
Mock data cannot verify installed permissions or external integrations.

To exercise the editor locally, install Chromium once with
`bun run --cwd apps/admin playwright install chromium`, then run
`bun run plugin:check` from the repository root. This covers preview isolation,
visual selection, Runner requests with synthetic completions, failing tests,
diff download, recovery, application and restoration using disposable D1.
To repeat the same checks with WebKit, install it with
`bun run --cwd apps/admin playwright install webkit` and run
`SAVIA_STUDIO_BROWSER=webkit bun run plugin:check`.

### Compare and restore drafts

**History** lists saved source changes, newest first, in pages of 30.
Each summary identifies the source of the change, including **Visual edit**,
and the stored size of the diff or checkpoint. Storage can compress the
history payload, so this number may differ from the exported JSON size.
Select a version and a changed text file to compare it with the current
draft. Image changes appear by filename. **Try version** runs the exact
saved source and fixtures in a fresh sandbox. Unfinished code can be restored
even if it fails to compile. Use **Back to history** on narrow screens.

**Compare previews** opens two isolated renderings. The selected version
is on the left and the working draft is on the right. In **Compare with**,
choose another revision to compare two historical snapshots. Set a common
device width or use **View code changes** for the diff of those exact files.
Each side has independent fixtures. If one fails to compile, the other
preview and source comparison remain available. Closing the comparison
leaves the draft, proposal and test results untouched.

When versions differ, **Export comparison** offers the selected version as
a base project and a cumulative diff from that base to the current draft.
The diff excludes pending proposals. Use the two JSON files together with
`bun run plugin:diff base.json changes.json`. Downloading them leaves project
history and the catalog unchanged.

**Restore version** asks for confirmation. Studio saves pending manual edits
first, then records the selected source as a new revision. Later revisions,
the current conversation, provider and editor settings remain available.
The confirmation warns when a pending proposal will be discarded.
If a connection drops while applying or restoring a revision, choose **Retry**.
Studio checks the saved version and its contents before making another write.
When the server already accepted the change, Studio shows that version without
repeating the operation. Edits made during the interruption are kept.
If someone saved in another tab, your draft stays open. Save a copy to
keep your own work. When the previous draft had already been saved,
**Reopen latest save** opens the newest server version.

A draft version is scoped to its project, workspace and author. Its number
comes from the project's save counter. Chat and preference changes can
advance that counter without adding a source revision. Release numbers in
`savia-extension.json` are independent. Existing projects start with the last
saved source available at migration. Earlier overwritten drafts cannot be
recovered. Deleting the project also deletes its private history and proposal.

### Editor and preview

A standard project opens with a hierarchical file explorer and Monaco editor
on desktop. Open the Savia AI conversation from **Chat** when needed. Expand folders with the mouse or arrow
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
Below 720px of available workspace width, narrow layouts
show **Files**, **Search**, **Extensions**, **Code**, **Preview**, **Visual**, **History** or **Chat** one at a time, without resetting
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
  `React`, `createRoot` and the [step wizard](#step-wizards-in-react-plugins)
  in `SaviaPluginUI` are available without imports. Return an unmount function
  from `render`. The IDE bundles React into the final self-contained ESM artifact.
- `savia-extension.json`: identity, label, dependencies and semantic release version.
- `store.json`: the normal collections, screens, settings and action declarations.
- `preview.json` holds mock collections, settings and optional
  [browser checks](#run-automatic-browser-checks). Use invented data and
  keep secrets and customer records out of fixtures.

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

Publication requires a successfully previewed current draft, a confirmed
save, and no pending proposal. Testing a historical revision or an unapplied
proposal cannot authorize publication. Applying the exact proposal that
just ran successfully preserves that preview. Any further edit invalidates it. The preview gate is checked immediately before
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
For assisted changes to a multi-module project, switch to **Companion Runner**.
It can edit one selected text module at a time and test the full project.
Reopen a published release to obtain newly attached originals; existing drafts
are not overwritten.

The store keeps small source maps as JSON and larger ones as gzip. If the
compressed map exceeds the 1,800,000-byte storage budget, the server can
encode repeated embedded assets once before compression. Opening a release
restores the original file contents. This does not change the project size
limit. An upload that still exceeds the storage budget returns HTTP 413.
Upgrade every reader before writing this format. Older servers can read
existing JSON and gzip records but cannot restore the new fragment encoding.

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

Apply the normal migration chain through `0131_plugin_project_revisions.sql`
for the API database (D1 or PostgreSQL), or through
`0083_plugin_project_revisions.sql` for standalone Studio. Update the server
and admin bundles together. Keep the existing workspace AI configuration. Shared publication additionally needs `publishToken`
in `PLUGIN_REGISTRY_TENANTS`; see [the registry guide](plugin-registry.md).

New AI projects start with one TSX module, built-in React and the Savia host
API. Retained projects use the multi-module build graph and the shipped
dependencies described above. Preview settings start from the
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

Studio stores the latest editable project and a separate history made of
source checkpoints and per-file patches. Compatible clients send a patch
when it is smaller than a full save. Each patch verifies its input and output
SHA-256 digests. A new checkpoint bounds replay to 20 patches and at most
1,800,000 stored patch bytes. A rewrite can use a full source checkpoint when
a patch would be larger. The history stores no release ZIPs. Chat keeps the
latest ten messages separately from the source history.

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

## Step wizards in React plugins

The wizard includes its styles and uses the same progress indicator as
Studio's step forms. Each step has a unique, stable `id`, a localized `title`
and an optional `description`.

- In workspace plugins and multi-file projects, import `Wizard` from
  `@savia/plugin-ui/wizard`. The buttons and progress announcement follow the
  plugin locale supplied by `defineReactPlugin`. Both editors prefer the
  version saved with the project and can supply the module for older archives
  that lack it.
- In a single-file editor project, use `SaviaPluginUI.Wizard` and
  `React.useState` without imports. For the example below, replace the two
  import lines with `const { Wizard } = SaviaPluginUI;` and
  `const { useState } = React;`. To follow the host language, wrap the form
  with `<SaviaPluginUI.PluginLocaleProvider locale={savia.i18n?.locale ?? "es"}>`.
  The editor includes the UI bundle when the entry references `SaviaPluginUI`.

Keep the zero-based `activeIndex` and draft in the parent. Render only the
current fields so hidden inputs cannot block validation. The plugin decides
whether to accept a requested step change. For example, a project form can
require a name before showing the review.

```tsx
import { useState } from "react";
import { Wizard } from "@savia/plugin-ui/wizard";

const steps = [
  { id: "details", title: "Details" },
  { id: "review", title: "Review" },
];

function ProjectWizard({
  save,
  busy,
}: {
  save: (name: string) => void;
  busy: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [name, setName] = useState("");
  return (
    <Wizard
      steps={steps}
      activeIndex={index}
      onStepChange={setIndex}
      nextDisabled={!name.trim()}
      busy={busy}
      finish={
        <button type="button" onClick={() => save(name.trim())}>
          Create project
        </button>
      }
    >
      {index === 0 ? (
        <label>
          Project name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
      ) : (
        <p>{name.trim()}</p>
      )}
    </Wizard>
  );
}
```

Completed steps and **Previous** allow corrections. Future steps stay
unavailable until the plugin advances. For field-level feedback, validate
forward moves in `onStepChange`, focus the invalid field and keep the current
index on failure. Pass `nextButtonRef` to move focus to **Next** from a
virtual keyboard. Step changes move focus to the named panel.

`Wizard` creates no form and performs no writes. Pass the final controls as
`finish`. They only mount on the last step. During an asynchronous operation
set `busy` to disable navigation and the final fieldset. The plugin controls
which inputs remain editable and retains the draft on errors. Projects with
their own footer or form engine can render `WizardSteps` alone with `steps`,
`activeIndex`, `onStepChange`, `busy` and a translated navigation `label`.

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
