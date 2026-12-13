# Analytics in Studio

## Native plugin dashboards

Use the `@savia/plugin-ui/analytics` entry point. Supply a fixed map of
collection names to `readAnalyticsSources(api, sources, signal)`. The loader
uses the authenticated server API, checks page totals and duplicate records,
and loads at most three collections concurrently. It returns records by
source and a list of unavailable keys. A denied or interrupted read must not
be counted as an empty result. Discard prior results when the workspace,
session or active plugin changes. The host still enforces collection and
field permissions. A client-side selection cannot grant access.

Pass controlled dates to `AnalyticsDates`, check `validRange` and compute
cards in the solution plugin. `AnalyticsDashboard` renders a responsive
section with named articles, optional filters, textual values, explanatory
notes and percentage bars. Provide a null percentage for missing values
and absolute counts. Only bar lengths are clipped to 0–100.
Set `available` and `direction` to expose data availability and the preferred
direction on each article. Include readable labels for missing inputs and
measures where a lower rate is better. Color alone cannot communicate these
distinctions.
`categoryCounts(records, field)` groups visible primitive values and skips
missing, blank and nested fields. Percentages use the represented records.
The browser holds all authorized pages in memory. For large datasets use
a separately authorized server aggregation.

## Connection discovery

The Analytics and BI category under Accounts and Connections links to
Studio administration. Workspace administrators can also open Features,
then select **Analítica y BI** in the plugin inventory. The category filters
local Store packages with the `custom.bi-` prefix. This naming convention
only affects discovery. It grants no permissions. Verify the source of a
package before installing it. Upload an approved ZIP, activate it and use
its Connections form when present. Each integration is optional.

The inventory keeps `category=bi` in the Studio URL so Back restores the
category. A failed connection lookup offers a retry. Wait for that lookup to
finish before interpreting an empty list. The form clears local drafts after
a successful save or deletion and when switching extensions.

The category does not authenticate with providers. The Store host retains
the existing encrypted tenant connection, action execution and access
checks described in [ADR 0003](../adr/0003-store-http-connectors.md).
Never put tokens in dashboard fields, URLs or query text. Select a read-only
provider credential scoped to the intended reports. Refresh operations that
change provider state require their own provider permissions.
