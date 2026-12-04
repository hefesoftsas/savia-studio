# Application navigation

Owner: Platform UI team. Reviewed: 2026-09-19.

The commercial workspace sidebar separates daily work, application building,
and administration. Industry-specific pages remain configurable solution
content that Savia loads through installed packages.

| Area           | Default destinations                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------- |
| Work           | My day, available solution pages, reports                                                                         |
| Build          | Screens, data sources, workflows, integrations/API, Savia Request, AI employees, connections, packages/extensions |
| Administration | Users, roles and permissions, keys/services, workspace identity, domain history                                   |
| Platform       | Tenants, when permitted                                                                                           |

The platform console opens at **Tenants** and shows administration and shared
configuration. Open a commercial tenant's **Configuration** tab to open its
screens and data sources in Studio or manage its Savia Request flows. See
[tenant workspace isolation](guides/tenant-isolation.md).

Personal account actions include profile, personal connections, appearance, language, installation and sign-out. Installation has one persistent location. Appearance uses the existing server-backed preferences. The data-domain selector displays the current domain name and truncates on narrow screens.

## Visibility and search

On mobile, opening the sidebar focuses the panel. Tap the search field when you want to open the keyboard and search the menu.

Three independent controls determine discoverability:

1. Domain screen metadata determines whether a screen is eligible for the menu. Screens outside the menu remain available through authorized links.
2. Personal `hiddenItems` controls which eligible destinations the member sees in their sidebar.
3. Existing authorization determines which destinations enter the navigation registry. Menu visibility is not an access-control mechanism.

Menu search includes authorized, personally hidden destinations. These results are labeled as hidden from the personal menu and can be opened without changing preferences. The explicit Show action restores the destination using the preferences API; failed saves restore the last confirmed state. Search also indexes domain tool aliases such as automations, collections and audit. Domain-hidden screens are still managed from Screens rather than added to personal search results.

When the workspace screens fail to load, the sidebar keeps the links it already
has for that workspace. Select **Retry** to reload the screen links.
A late catalog response or an older Studio update cannot replace newer screen
links or plugin groups already shown in the sidebar.
An older Studio update leaves the retry prompt visible. The prompt clears
when a refresh succeeds or Studio reports a catalog newer than the failed read.
If the workspace list cannot load, **Retry** rechecks the list and loads the
screens for the selected workspace when it is available again.

## Existing preferences

If the saved menu cannot be loaded, the default menu remains available for
navigation and temporary section expansion. Select **Retry** to load your
saved menu before organizing items or saving section changes.

Collapsing a group or moving a visible item preserves the saved group and order
of items from other workspaces and items temporarily unavailable in the menu.
Removing a custom group moves its entries to **Work**, even if the custom group
appears above it.

The layout schema remains version 2 and accepts optional `presetVersion: 2`. A legacy personal layout is upgraded once in the client, and only source groups whose built-in item sequence still matches the old default are eligible: My day moves from the former Productivity group to Work, Savia Request moves from Administration to Build, Users moves from Management to Administration, and screen administration moves from Management to Build. Explicitly reordered built-in source groups, items placed in other groups, custom groups, hidden items and collapse state are retained. Customized layouts can opt into the complete new grouping with Reset. The preset marker is saved through the backend with the next explicit preference change; no browser-storage fallback is added. Reset uses the new default grouping.

The historical section IDs remain stable: `operation` = Work, `productivity` = Build, `administration` = Administration, `management` = Platform. Screen configuration and spreadsheet import use the same display labels.

## Plugin sections and collapsible submenus

Enabled workspace Store plugins and hosted release catalog presets can organize screens into collapsible sections and nested submenus so large suites do not clutter the top-level menu:

- **Explicit plugin or catalog sections:** Sections declared in `store.json` (`navigation.sections`) or `@savia/release-catalog/sidebar-presets` place newly visible screens into collapsed application sections with optional nested submenus. Saved user placements and section customizations always take precedence; users can explicitly re-apply the application grouping via **Organize menu → Group by application**.
- **Automatic multi-collection plugin submenus:** Savia groups two or more visible screens from an enabled Store plugin under a collapsible submenu in **Work** (`operation`) using the plugin's localized manifest label. Screens assigned to an explicit section follow that section's rules. A single matching screen in **Work** appears as a direct link, including when the member has hidden or moved the other screens. Search still matches the plugin label and finds personally hidden screens.
- **Authorization and search:** The backend resolves and filters plugin sections, submenus, and auto-groups against the signed-in user's authorized visible screens before returning `/api/objects`. Sidebar search indexes section and submenu labels alongside screen names and expands matching groups automatically.

## Return speed (in-memory only)

Studio keeps one query client in memory per session+domain and reuses it when
returning to the same domain; it is cleared on logout, user change, lost
authorization or domain deletion. `/bootstrap` runs on the first entry per
domain (again after reload, failure or domain change), never blocking a
return. Savia Request keeps folders, summaries, the open flow and the step in
memory when leaving the route, and revalidates them in the background on
return; tenant, permission or session changes clear them immediately. Studio
and Savia Request modules preload when the browser is idle and the user has
access. The API stays the source of truth; compare returns with
`scripts/navigation-perf/measure-navigation.mjs` and
the local baseline emitted by the same command.

## Loading a workspace

On entry to an authorized Studio or Savia Request route, the shell starts
loading the workspace code in parallel with the route wrapper. Workspace
requests continue to wait for the existing tenant and authorization checks.
Studio loads collection tools when an administrator opens **API operations**.
The assistant conversation loads when a user or plugin opens it.

## Measuring navigation readiness

The navigation benchmark uses a signed-in Chromium context with the service
worker blocked. It clears the HTTP cache before the cold load and keeps the
document and cache for in-app navigation. The browser records when the route
first meets its content condition. The separate observation window collects
background requests without adding their delay to the readiness time.

## Direct destinations

Domain tool links retain the current domain. Workflows and reports open specific operations tabs, packages open their administration tab, and AI employees open their integrations tab. Tab selection is URL-addressable and browser Back/Forward restores it. See [screen administration](runbooks/screen-administration.md#addressable-navigation-tabs) for supported query parameters.

Deploy the API preference contract together with the admin changes so newly addressable tool IDs and the preset marker round-trip correctly.
