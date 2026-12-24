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

Run `node --test scripts/personal-plugins.test.mjs` before publishing personal
screen bundles. The checks build each workspace module separately and compare
the results with the database release catalog. Each generated manifest must
match its module ID and version, list each generated asset once, and declare
only imports that the host already provides. The lifecycle integration test is
`apps/api/test/personal-plugin-lifecycle.test.ts`; run it with
`pnpm --filter @savia/api exec vitest run test/personal-plugin-lifecycle.test.ts`.

Workspace module host imports are external references. Keep the shared import
allowlist limited to imports that appear in at least one module build; currently
unused `react-dom/client`, `react-dom/server` and `react/jsx-dev-runtime` entries
were removed. The bundle builder rejects any unresolved external import.
