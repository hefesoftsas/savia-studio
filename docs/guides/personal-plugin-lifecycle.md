# Personal screen plugin lifecycle

Savia provisions four optional first party screen plugins for commercial
workspaces: Pages, My Day, Bookings and Companion Recordings. The plugin
installation controls access to each screen. Its content remains owned by the
screen's existing platform service and storage.

The API lifecycle is tenant scoped. Installing a newer catalog release upgrades
the installation without changing its activation state rules. Disabling a
plugin hides its executable entry; installing the same release again restores
the enabled installation. Deleting the plugin removes its store artifacts and
installation. Uploading and installing a release again recreates the
installation while the screen data remains in its existing service storage.
The API tests exercise those operations against `createStudioApp` and a
persistent D1 test database with synthetic Pages, My Day, booking and recording
data.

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
