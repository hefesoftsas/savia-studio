# Personal dashboards in Studio

Open **Tableros** in the Studio header for an active commercial workspace. Select **Nuevo tablero**, edit the title and choose **Añadir widget**. Choose a collection or a Metabase saved question, a chart, an aggregation and the fields to use. Set the width, height, color and number format. **Aplicar widget** updates the draft. **Guardar** saves the complete set of personal boards. Save before navigating away. A star sets a favorite. The first favorite opens by default.

Drag the grip onto another widget or use the previous and next arrow buttons. Choose the settings button to edit or resize. Mobile layouts stack the widgets. **Presentar** hides editing controls. Escape exits the presentation. The refresh interval applies while the board is visible and pauses during editing and detail inspection.

## Data and interpretation

- Each widget uses one source. Combining sources places their results side by side. No implicit join or currency conversion occurs. Use **Campo de filtro común** to map one shared exact value selector across widgets. Unmapped widgets keep their original scope.
- Counts refer to source rows. For a question grouped by agency and month, sum its policy count field to obtain the number of policies. Selecting a mark opens the matching source rows. Aggregate questions cannot provide policy-level drill-down.
- KPI, table, bar, line, ring, funnel, scatter and stacked bar views support count or numeric aggregations as applicable. Choose two numeric fields for scatter and stacked bars. Ratios use fractional inputs and currency uses COP. An ISO month dimension on a line compares the latest two adjacent months. The latest month may be partial. Check the reporting cutoff before interpreting changes.
- Excel produces one worksheet of filtered aggregates per widget. Use **Imprimir / PDF** for a printable report with the underlying figures. The export controls require all datasets and respect the collection export field lists. A browser's print command cannot substitute for source authorization.
- **Plantillas** exports or imports a copy of one design. The file includes titles, field names and source identifiers. Review it before sharing. Imported boards receive new IDs and use the recipient's access and current workspace. Confirm that the question IDs and field meanings match before using another workspace's template. No live shared editing is provided.

## Operating limits

Studio access, current source permissions and active tenant access are required. On hosted deployments, platform administrators use **View as user** to open a member's workspace with that member's permissions. Layouts are private to the current principal and tenant. Saving uses a revision check. Reload after a conflict and reapply changes. D1 migration 0123 adds configuration storage. Back up D1 before release and validate restoration separately. Keep the table when reverting the client to preserve saved layouts.

The limit is 12 boards, 24 widgets per board and 64 KiB for the full save request. Only layout configuration is stored. Source rows are kept in page memory until refresh or navigation away. Use **Actualizar** after access or data changes. Widgets share a read per source and at most two source reads run concurrently. The builder reads up to 5,000 rows and 150 scalar fields per source. Use upstream aggregation for larger inputs. A chart with many categories may require filtering or a table.

Metabase requires the installed custom.bi-metabase plugin, its configured metabase connection, and read access to the questions. Only saved questions without required parameters are supported. A total_filas field is checked for completeness when present. Without a control count the client cannot detect silent upstream truncation. Scope the provider credential and enforce row access upstream. A display filter does not restrict access to downloaded data.

## Release checks

Run the dashboard tests in studio-shared, apps/api and apps/admin alongside the Studio navigation and page tests. With the local synthetic lab, create a mixed board, reload, select SUR, verify projected sums and detail rows, test template import and drag and keyboard ordering, then inspect Excel, print and a 390 px viewport. Before production, validate realistic tenant data sizes, concurrent editors, provider and record access revocation, translations, screen reader use, and backup recovery. Each page refresh reads current sources. No shared data cache or production telemetry is installed.
