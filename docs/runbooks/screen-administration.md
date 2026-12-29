# Administración por pantalla

In narrow content areas (640 px or less), screen rows keep the name, visibility
switch, and an icon-only actions menu on one line. The menu offers configuration,
restoration or removal from the menu, and permanent deletion for inactive
screens. Connected sources still block permanent deletion. Inactive rows do not
reserve space for a drag handle. Larger content areas retain direct action buttons.

Administration lists the domain screens using `studio.screen.hidden`. “Pantallas disponibles” are eligible for navigation; their actual presence in a member’s sidebar also depends on permissions and personal menu preferences. “Pantallas fuera del menú” remain accessible through authorized direct links. Hiding a screen does not change access permissions.

Tenant administrators can create and manage screens only within their authorized
tenant. Studio initializes its core schema through `/api/bootstrap`; opening
screen administration or creating a screen does not install optional business
packages or require their external collection service. Install those capabilities
through their explicit setup flow. A missing business service must not prevent
an empty tenant from creating its first screen.

Configurar abre `view=admin-screen&object=<nombre>` con opciones de esa pantalla: registros, campos y formulario, presentación de formularios y visibilidad, operaciones del API para colecciones enlazadas, relaciones en dominios de datos e historial. Los endpoints se configuran directamente en un panel lateral sin pasar por el listado global de fuentes.

Relaciones usa `screen-relations` y filtra conexiones y nodos por la pantalla seleccionada. Historial usa `screen-audit`; el API filtra `crm_audit.object_name` antes de aplicar el límite de resultados. Presentación usa `screen-settings` y entrega solo esa pantalla al gestor. El retorno mantiene el contexto de configuración.

Las herramientas generales permanecen separadas: nueva pantalla, organización, fuentes, integraciones/API, reportes y acciones, historial del dominio. Un dominio vacío ofrece crear la primera pantalla o conectar una fuente.

The form designer inherits the active workspace theme, including the unused
space below its canvas and panels. Its container uses the shared background
token so it remains consistent in both light and dark mode.

After you publish a form or save a linked collection layout, Studio uses the
version confirmed by the server for your next save. Changes you make while a
save is pending stay in the draft. Studio applies a published field migration
once. Restoring from **Versions** opens the restored form as the new current
version. A background refresh keeps the draft on the version it was opened
with until you reload or successfully save it.

For native collections, **Review impact** tells you when only the presentation
changes. Editing a label, translating an option, moving fields or adjusting the
layout saves a new form version and an audit entry. Record versions, timestamps,
unique values and the synchronization cursor stay unchanged. A pending offline
edit can still use its original record version.

Changing an option's stored value, a formula, a validation rule or a conditional
section can affect records. Studio validates the collection for these changes
and for explicit field migrations, even when the preview reports zero changed
values. A conflicting record edit still requires review.

Restoring a presentation version also preserves current record values. If a
later migration removed a field, Studio uses the snapshot taken just before
that migration to recover missing values. A label change does not create a
separate backup of the records.

If the published form changes during editing, Studio keeps your draft and
offers **Reload and discard draft**. Studio reloads the current form directly
from the server. The draft stays open if the server cannot supply the current
form. A stale native draft reports a version conflict before Studio evaluates
its field migrations against the newer schema.

Deleting a screen and reusing its identifier creates a separate form history.
Studio checks the original screen identity when previewing, publishing, or
restoring a form. If the screen was replaced, reload it before continuing to
edit. This check also applies to saved designs for linked collections.

Saving a linked layout preserves the existing source, capabilities, and
server-managed binding metadata.

Visibility and presentation settings apply to the screen that was open when
you made the change. If a replacement reuses its identifier, Studio refreshes
the screen list so you can review the replacement before changing it. An
unsaved name stays with the screen you began editing.

Guided record forms use the active theme for question labels, hints, review,
and save confirmation. Text and keyboard focus remain readable in both light
and dark mode, including workspaces with custom branding.

While a record save is pending, the editor stays open and its dismiss controls
are disabled. A successful save shows confirmation, and a failed save keeps the
draft open for correction or retry.

If a server-backed native record changes while you edit it, Studio keeps your
draft and shows the current server values. Review them before selecting **Save
my changes**. That action applies only the fields you edited and checks the
server version again.

If the save response is interrupted, Studio checks the current record. When
the newer version already contains your edited values, Studio confirms the
existing save and associates any queued attachments.

If Studio loses the response while uploading a temporary attachment, retry
the file in the same form. A retry of that upload reuses the existing
temporary attachment while its upload receipt is valid. Removing the file
and selecting it again starts a new upload. Temporary attachments and their
receipts expire after 24 hours.

If a native record changes after you open its row deletion confirmation,
Studio closes the confirmation and refreshes the table. Review the updated row
and open a new confirmation to move it to Trash.

If a record changes while you confirm its restoration, Studio reloads Trash.
Review the updated record before confirming again. If the restore response
is interrupted, Studio checks the server for an active, newer version of the
record before confirming the restoration.

## Default table settings

When you save the default columns, order, or names, Studio checks the version
used by the displayed table. If someone else saved first, review the current
settings before applying your change again. If the save response is
interrupted, Studio checks the saved settings before confirming the result.

The **Form** tab in a linked collection saves labels and layout against the
schema that was open when you began editing. If the source schema changes,
Studio shows the current form settings for review before another save. An
interrupted save is confirmed only when the server reflects the submitted
settings.

## Visibilidad en la barra lateral (Sidebar Visibility)

On narrow screens, each screen row places visibility and management controls
below its name and description. Plugin badges wrap with long titles, and touch
targets remain accessible without squeezing the screen name into a narrow column.

No todas las pantallas necesitan mostrarse en la barra lateral izquierda del CRM. Algunas pantallas se diseñan para ser invocadas exclusivamente desde otras páginas, enlaces contextuales o flujos de trabajo (por ejemplo, pantallas de detalle, asistentes o pantallas secundarias de extensiones).

- **Al crear una pantalla**: El modal de «Nueva pantalla» incluye la opción «Mostrar en la barra lateral» (activa por defecto). Si se desactiva, la pantalla se crea con `studio: { screen: { hidden: true } }`. Permanece accesible directamente por URL (`/crm?object=<nombre>`), deep link y mensajes de navegación entre componentes (`postMessage`).
- **Screen administration** groups screens into “Pantallas disponibles” and “Pantallas fuera del menú”. The domain visibility switch controls eligibility for the menu. Personal hidden-menu preferences and access permissions are separate; an eligible screen is not necessarily shown to every member.
- **En la configuración de la pantalla (`admin-screen`)**: La sección «Visibilidad en la barra lateral» incluye un interruptor directo para mostrar u ocultar la pantalla del menú sin alterar sus datos, campos ni configuraciones.

Studio retrieves the current screen version from the backend before each
visibility change. After a conflict, another attempt starts with a fresh version.

The screen settings editor saves against the version displayed when you edit.
When another edit changes that version, Studio loads the current settings for
you to review before applying your change again. An interrupted save is
confirmed only after Studio verifies the new settings on the server.

Menu edits use the revision of the menu Studio displayed. If another
administrator saves first, Studio loads the latest layout. Review that layout
and apply your change again. Studio saves section layout and screen order in
one transaction. If the response is interrupted, Studio reads the current
menu from the backend before confirming the result.

## Creación desde archivo Excel o CSV (Spreadsheet Generator)

Desde la barra de administración de pantallas o el diálogo de nueva pantalla se puede invocar «Desde Excel o CSV» para generar de forma asistida una colección y su pantalla:

- **Lectura e inferencia en el cliente**: Admite `.xlsx`, `.xls` y `.csv`. Analiza tipos (`Toggle`, `DateControl`, `Currency`, `Number`, `Dropdown`, `Email`, `Phone`, `Url`, `Textarea`, `Textbox`) y sanitiza cabeceras a identificadores válidos para D1.
- **Configuración de pantalla**: Permite definir sección de menú, icono Lucide, superficie (`drawer-long`, `modal`, etc.), distribución en columnas y activación opcional de vista Pipeline Kanban si se detectan etapas.
- **Matriz de campos e importación**: Ofrece una tabla interactiva para redefinir tipos, editar etiquetas y desmarcar columnas antes de crear el objeto e importar los registros iniciales.

For workbooks with multiple sheets, use **Active worksheet** to select the
sheet that supplies the fields and rows. If a sheet cannot be read, the wizard
shows the error and keeps the last sheet it loaded successfully.

The wizard names untitled Excel columns that contain data and gives repeated
headings distinct names. Review the generated labels in **Fields and types**
before creating the screen.

Headers that match reserved record fields keep their visible labels and get
distinct internal keys. The wizard imports an `ID` column as text to preserve
identifiers such as `00042`.

If the connection drops during collection creation, keep the wizard open and
retry with the same settings. Savia can recover that creation request and
continue the import against the collection it created. The wizard sends a UUID
in `X-Savia-Collection-Create-Key` for this retry. Apply migration
`0082_studio_object_creation_receipts.sql` before using this recovery flow.

If an import request fails after the collection is created, keep the wizard open
and select **Resume import**. The wizard continues from the pending batch and
reuses its confirmation ID if the preview already completed.

When any rows are skipped or rejected, the wizard shows the imported, skipped,
and failed counts across all batches before opening the screen. It also shows
the first row error when one is available.

Imports preserve leading signs in cell values, such as international phone
numbers and negative amounts. Native Excel values mapped to a date field
keep the workbook's calendar day, including in workbooks using the 1904
date system.

CSV imports accept decimal commas and consistent thousands grouping in number
and currency fields. Use an ungrouped number with a decimal point when a
formatted amount could have two meanings, such as `COP 1.234`. Currency
codes in the file must match the currency configured for the field.

CSV imports recognize comma and semicolon separators. Punctuation and embedded
line breaks inside quoted headers are kept as part of the header.

The wizard applies an inferred calculation only when it reproduces the
column's values across the entire file. For subtraction, it keeps the operand
order that matches those values.

An inferred relation uses a selection field. Formulas need their result and
all operands to be included numeric fields. A Pipeline needs an included static
selection field. Its optional amount needs an included numeric field. The
wizard drops incompatible formulas and Pipeline settings when you exclude
fields or change their types.

Toggling form sections preserves screen settings and field edits. Section
assignments use the included fields and their current types.

The wizard sends only included columns to the import API. It counts rows
with empty selected fields as skipped and shows that count before import
and in the result.

The wizard divides records into batches using the API's CSV length limit and
its 1,000-row limit. An oversized record appears as an error in the result while
other records continue to import.

Verificación: pruebas con nombres arbitrarios y pantallas ocultas, navegación contextual, relaciones, filtro de auditoría en D1, TypeScript y revisión visual en navegador.

When a configurable Lucide or brand icon changes, the preview shows an empty
slot until the newly selected icon is available.
Configurable Lucide icons load on demand. Legacy aliases share the same lazy
module as their canonical icon IDs.

If a pipeline column loses its current page after a card moves, it opens the
last available page. A column with no remaining cards returns to page one.
Changing the board's search, filters or sort starts each column at page one.
Dropping a card into its current column leaves the record version unchanged.
Moving a card to another column refreshes the affected collection's records
and summaries. If saving reports a conflict or a connection error, Studio
rechecks both the source and destination columns.

## Addressable navigation tabs

- `/studio?tenantId=<tenantId>&view=operations&tab=workflows|automations|reports|tasks|import` opens the corresponding operations tab. Missing or invalid tabs fall back to `tasks`.
- `/studio?tenantId=<tenantId>&view=admin&tab=packages` opens the unified feature catalog (legacy alias); `tab=extensions` opens the same catalog; `tab=screens` opens screen administration. Missing or invalid tabs fall back to screens.
- `/my-integrations?tab=virtual-employees` opens AI employees; `tab=connections` opens personal accounts and connections. Missing or invalid tabs fall back to connections.

Tab changes preserve existing query parameters and create browser history entries. Back/forward navigation restores the selected tab. Domain screen visibility does not override permissions or a member’s personal menu settings.

In **Operaciones → Importar y exportar**, Studio validates the CSV response
before saving it. The export button remains disabled while the file downloads
and becomes available again when the download finishes. **Cancel download**
stops a pending export without saving a partial file and makes the export
button available again. When the server
rate-limits an export with a retry deadline, Studio shows the time and enables
exporting that collection once the deadline passes. Other collections can
still be exported.

Changing the import collection, file, column mapping, or duplicate settings
discards any pending CSV preview. Validate the updated configuration before
confirming. During confirmation the import keeps the validated collection and
settings fixed until the server responds.
Retrying the same confirmation reports rows already saved by that import as
created and preserves their record IDs. Other duplicates still follow the
selected duplicate policy.
During confirmation, a write failure leaves the duplicate value available
for a later valid row in the same batch.
When two batches confirm the same duplicate value concurrently, the first
successful write keeps the value. The other batch applies its selected
duplicate policy.

When the importer has scoped access, a missing or unreadable related record
is reported on its row during validation and confirmation. Other rows with
valid references can still be imported.
Confirmation checks the current import permissions for every row before
saving any records in the batch. A batch outside the current import scope
is rejected before writes begin.

## Tenant API tools

Open **Pantallas → Más herramientas → Integraciones y API** to access **Consultar API** and **Descargar OpenAPI** in the integrations tab. These tools use the selected tenant and no longer appear above every Studio screen.

## Unified feature activation

Screen administration has **Pantallas** and **Funcionalidades** tabs. Existing
`tab=packages` links remain an alias for the feature catalog. Applications and
independent plugins are listed together; a plugin required by an application is
not duplicated as a separate install action.

**Habilitar Cotizador** opens a read-only review of the required components and
screens. **Confirmar habilitación** prepares the dependencies and the application
in the selected tenant. A missing catalog dependency or a schema conflict blocks
activation. Failures preserve the review so users can retry; dependencies already
prepared may remain installed. Real provider connections must still be configured.

**Opciones avanzadas** contains JSON import. Exported application definitions can
be reused in another tenant without transferring records or credentials.

Practical uses supported by the current catalog:

- Enable **Servicios** to create clients, providers, policies, payments, and claims.
- Enable **Cotizador** to prepare its plugin, step-by-step screen, and quote history.
- Export an application and import it into another tenant to reuse its definitions.

Successful application activation, installation, and enable/disable operations
invalidate the cached screen and extension catalogs before the UI refreshes.
The sidebar must show the backend's newly available screens immediately, without
requiring a reload or a tenant switch.

## Audit history

Expand an audit event to inspect its full identifier, timestamp, target record,
action, and stored detail payload. **Exportar CSV** exports all retained events in
the current tenant or screen scope. CSV output quotes fields and neutralizes
spreadsheet formulas. **Eliminar evento** removes one event; **Eliminar todos**
removes all events in the current scope, including those beyond the visible list.
Both deletion actions require confirmation and do not delete business records or
screens. Destructive audit operations require tenant management permissions.

## Permanent deletion and dependent screens

Tenant administrators can preview permanent deletion from screen administration.
Deletion previews always require a fresh backend response; they are not stored or
served from the browser metadata cache, including on retries or while offline.
The dialog loads the selected screen and recursively finds screens that reference
it, through relation fields or collection relations in the same tenant. References
from the selected screen to an independent parent do not include that parent.

The option to delete dependent screens and their data is **off by default**.
The preview lists each affected screen and its record count, including records
in the trash. Previews are limited to 100 affected screens; larger dependency sets
must be reduced before deletion. Selecting this option requires reviewing the expanded scope and
acknowledging record deletion. Source-backed and managed screens block deletion;
unlink or manage them through their own administration first.

Confirmation deletes the reviewed local screens, their records, relation links,
and associated local metadata atomically. A changed schema, dependency set,
record count, or screen replacement invalidates the preview. Reload it and
confirm the new scope. Cycles are treated as one deletion set, with no partial
deletion on failure. The tenant's
users, credentials, and unrelated screens are outside this operation. Studio queues
pending uploads, saved attachments, and previous file versions for removal from
object storage and attempts a bounded cleanup batch after confirmation. Later
attachment requests retry due entries for the same workspace.
An upload still in flight when its screen is removed is rejected and cleaned up.
Rejected Office revisions also use this queue when their uploaded bytes cannot
be removed immediately.

If the deletion response is interrupted, Studio verifies the current screen
catalog and closes the confirmation when the backend confirms the screen is
gone. If the deletion remains unconfirmed, Studio requests a new preview and
requires a new acknowledgement before another deletion attempt.

The API reference for the preview and deletion options is generated in the tenant's
OpenAPI document. Both operations require tenant administration access.
