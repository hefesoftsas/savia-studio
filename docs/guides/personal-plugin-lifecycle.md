# Personal screen plugin lifecycle

Savia provisions five optional screen plugins for commercial workspaces.
Pages, My Day, Bookings, Companion Recordings and Office Suite start disabled
in new workspaces. Existing installations retain their activation state.
The plugin installation controls access to each screen. Its content remains
in the screen's existing platform service and storage.

Migration `0133_personal_workspace_mobile_releases.sql` upgrades recognized
first-party releases to 2.1.0. It checks both provisioned and installer-generated
manifest ordering and keeps each screen's enabled state. Removed installations,
edited sources, mismatched packages and tenants pending purge are left untouched.
Keep the previous immutable module URLs available to workspaces retaining an
earlier release. Publishing a new ZIP requires an approved digest, a matching
module registration and an updated release snapshot in both database dialects.

The API lifecycle is tenant scoped. Installing a newer catalog release upgrades
the installation without changing its activation state rules. Disabling a
plugin hides its executable entry; installing the same release again restores
the enabled installation. Deleting the plugin removes its store artifacts and
installation. Uploading and installing a release again recreates the
installation while the screen data remains in its existing service storage.
The API tests exercise those operations against `createStudioApp` and a
persistent D1 test database with synthetic Pages, My Day, booking and recording
data.

## Manage plugins

Open **Plugins** in the sidebar to search the catalog. The filter drawer
combines one status with the optional Analytics and BI category. Clearing
filters keeps the search text. The **Updates** button shows installed plugins
with a newer version in the workspace. Select **Update** on the desired plugin.
For a disabled plugin, **Update and enable** makes the activation explicit.
Expand a row to review the version history
or use a previous release as the starting point for a new project.
Open **Plugin editor** and choose **VS Code guide** for installation instructions.

## Prepublication checks

Run `bun test --isolate --timeout=90000 scripts/personal-plugins.test.mjs` before publishing personal
screen bundles. The checks build each workspace module separately and compare
the results with the database release catalog. Each generated manifest must
match its module ID and version, list each generated asset once, and declare
only imports that the host already provides. The lifecycle integration test is
`apps/api/test/personal-plugin-lifecycle.test.ts`; run it with
`bun run --cwd apps/api test test/personal-plugin-lifecycle.test.ts`.

Workspace module host imports are external references. Limit the shared import
allowlist to imports needed by current builds or supported releases. The
bundle builder rejects unresolved external imports. Calendar and meeting
controls already receive localized labels. Their current bundles can show
tooltips without loading React Admin. Earlier My Day and Bookings releases
using `apiVersion: 1` still request `ra-core` for `useTranslate`. The host
resolves that namespace on demand. The prepublication test builds an
example of the earlier import contract alongside the current modules.

My Day can declare the shared `CustomPluginFrame` import even on an empty
dashboard. The host preserves this export for existing releases. After
My Day verifies a store widget and renders it, the host loads the frame
and the plugin assistant code. A local error boundary keeps other widgets
mounted during a retry. Test an empty dashboard and a disabled extension
as well as an enabled widget. Only the enabled case should request the
frame in the page or open the sandboxed iframe. The service worker can
cache the script separately in the background.

Keep published releases immutable. Ship changed module assets under a new
release version through the normal publication flow. An Admin host update
alone does not replace an installed release.
