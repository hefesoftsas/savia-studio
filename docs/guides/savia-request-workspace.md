# Savia Request workspace

Check the workspace name before editing. **Espacio de trabajo** lets administrators
with access to multiple workspaces select one. When a name is unavailable,
**Espacio** and the number identify the workspace.
With `VITE_SAVIA_LOCAL_STUDIO_WORKSPACE=1` on a loopback development host,
platform administrators can open workspace zero in Studio and use **Savia Local**
by default. This workspace uses `tenant:0` and keeps its flows separate from
the shared catalog. Both the API resource and OAuth issuer must use loopback
origins for local access. Explicit commercial tenant links retain their selected scope.

Hover over **Flows** to reveal **+** (Nuevo request) and **Crear carpeta**.
Use **+** on a folder row to preselect that folder, even when collapsed.
These actions also appear on keyboard focus and stay visible on touchscreens.
Enter a name, check the destination folder and
select **Crear request**. This saves an independent flow with one GET step.
Set its URL and method in the editor before running it. To add a step to the
current flow, use **+** in **Secuencia de requests** instead.

The sidebar searches the flow name, ID, folder path, step names and HTTP methods.
Words can appear in any order. For example, enter `GET cities` to narrow the tree
to flows containing both terms. Press Escape in the search field to clear it.

Use **Pantalla completa** to expand the workspace inside Savia. Press Escape
to return. On wide screens, collapse the sequence or input panel to give the
editor more room. Focus the separator and use the left and right arrow keys
to resize the panels.

## Configure a request

Select a step under **Pasos**. For a GET or HEAD reference lookup, the **Caché**
tab lets you opt into the [server response cache](request-caching.md). Enabling
it selects tenant scope and uses five minutes for a new policy. Existing custom
durations are preserved. Public scope shares data across tenants and should
only be used for public reference data. Switching to a method other than GET
or HEAD disables the policy. Authentication flows and simulations bypass it.

## Run and inspect

Under **Ejecutar**, review the execution mode and destination. Live mode sends
data to the configured service. The input must be a JSON object. Use **Guardar**
to persist input changes, including any new keys. Existing keys can be overridden
for one execution. **Restaurar entrada del flow** discards temporary overrides.

The result shows the recorded mode, time and sum of step durations. Expand a step
response to inspect the JSON returned by the server. Cache status, age and names
of extracted variables appear when recorded. **Ver resultado original** opens
the saved flow output. If the standard result is incomplete or fails to load,
**Reintentar lectura**
retries that read without executing the flow again.

When available, the timeline shows step start and end times and the names
of variables produced and referenced, without their values in the dependency
summary. Links to earlier producers are inferred from templates and supported
static hook references. They cannot prove runtime use, especially in simulations
or dynamic scripts. Older traces may lack these fields.

Use **Ver texto** to page through long JSON in groups of 100 lines.
Search within an expanded JSON section to show matching lines with their original
line numbers. Clear the search to restore the full view. **Copiar JSON completo**
copies the entire section even with a filter active. Treat copied data as private.

### First integration

Open **Mi primera integración** from the empty workspace or the connector
catalog. Follow the example from a synthetic order to a status lookup.
The second request uses `{{demoOrder}}` from the first response. Review the
two steps, confirm creation or addition to the current draft, then choose
**Ejecutar simulación**. Expect `ready` in the final response. The sample
uses reserved example URLs and is designed for simulation only.

### Step debugging and reviewed fixes

With the workspace focused, use Alt+1 through Alt+5 for steps, execution,
history, integrations and versions respectively. After running a request,
open a matching step to review its response alongside the request.
On wide layouts, drag the vertical separator or focus it and press Left
or Right. Home and End select the limits. Enter or double-click resets
the split. The step editor and execution area measure the width of their
own panels. Below 52 rem the step picker replaces the sequence sidebar and the
execution panels stack. When there is a result, it appears first. The flow
name and actions move to separate rows when the toolbar is narrow.

Save the request and open **Ejecutar → Depurar paso a paso**. Set a breakpoint
or simulate the whole scenario. The mock runner replays from the first step.
Inspect public names and optionally allow selected mock values.
See [debugging and reviewed repairs](request-debugging.md) for the isolation
boundary and the exact information sent when requesting a suggestion.

For a failed run, choose **Sugerir corrección con IA**. Review any proposed
change to checks, mock status, mappings, parameter placeholders, JSON or
conflicting authentication headers. The client generates the allowed changes.
The model can only select an option. **Aplicar al borrador** changes the
draft and returns to simulation. Verify the contract before saving.

### Choose a destination

From **Integraciones**, select the destination for the current request.
Use a form action to map submitted fields, or a private button for a table
or record. For a button, select a connector with execute access, map inputs
to permitted fields and save. The button starts in simulation and references
a connector revision. Refresh access after a permission or revision change.
For a virtual employee, review the connector actions and employee scope.
Use the [Savia Flows editor](request-graph.md) to compose a workflow node.

For a synchronized source, select a table and a unique writable external
key. Map the key and at least one more field from the response, for example
`steps.request_1.result.response.code`. Select skip or update for matches.
Review the schedule and input bindings, including `trigger.scheduledAt`.
The native draft pins a request version and starts in simulation. The default mode
maps one record. For multiple rows choose **Páginas de registros con cursor**,
select the input used for the cursor and enter response paths for the rows
and next cursor. Map fields relative to each row. See [record synchronization](request-sync.md). Review field access and test with synthetic data before
enabling any live execution.

### Monitor contracts and alerts

**Versiones** compares the generated Savia OpenAPI input schema with the
latest published version at opening, or the first observed schema if there
is no version. It checks again every minute while visible. Review changed
paths, types and required flags, then inspect affected consumers. JSON shapes
for `_request_body` inputs use the first array element as a sample. This
check does not retrieve upstream provider specifications. The
[background monitor](savia-request-monitoring.md) checks configured provider
specifications independently of the active page.

The administrative metrics panel refreshes every minute while visible.
It flags three or more failures per request and mode in the selected period.
For each mode and status, it compares the latest five timed executions with
the preceding five. A recent average of at least 500 ms and at least twice
the earlier average raises a warning. The panel lists up to 50 connections
in the organization that have expired or expire within seven days, across
environments. These alerts stay inside the application.

## Review recent runs

**Historial** loads 20 runs at a time. Load older pages to include them in
search, mode and status filters, timing comparisons and metadata CSV exports. Use **Actualizar** to check for newer progress. Opening a result
keeps the selected mode for the next execution. If refreshing the list fails
after execution, review the returned result before deciding whether to run again.

After **Ver resultado**, choose **Volver al historial** or the history tab
to restore the filters, comparison, expanded rows and position at the selected
run. This context stays in memory for the current session, organization and
request. Starting a new run, leaving the workspace or reloading can clear it.

## Tabs, drafts and versions

Opening a flow adds a tab and remembers the selected step. Temporary input is
kept separately for each open flow in memory. Closing an inactive tab discards
its temporary input. The star and **Acceso rápido** track favorites and the
last ten visited flows. Tabs, favorites and compact layout preferences are
encrypted on the server per tenant and user. The active session keeps temporary
input in memory. Drag a flow onto a folder to change its draft, or
edit **Carpeta** directly. Save the change before leaving.

**Autoguardar** saves the shared server draft after 2.5 seconds without edits.
It is opt-in per selection. It excludes temporary run input. A reload reads
the last saved draft. **Recuperar borrador guardado** discards pending edits
after confirmation. Switching flows can also save the current draft.

**Versiones** compares a published definition with the current draft. Restore
copies the chosen definition and input into the draft, retaining the current
identity, variables and secrets. Check the restored destination before saving.
Publish explicitly to create another version.

Use Ctrl/Command + S to save and Ctrl/Command + Enter on **Ejecutar** to
simulate. The execution shortcut is disabled in live mode. On larger screens,
drag the divider or focus it and use the arrow keys. Double-click to reset it.

## Import and generate code

Use **Pasos** to paste a single cURL command, Postman v2 collection or OpenAPI
JSON or YAML document. File imports accept up to 5 MB. Review
the preview and skipped items. Adding steps appends them in order or replaces
the untouched starter request. A collection imported this way becomes one
sequence. Review each method, URL and body before running it. Relative URLs
need a destination. Local OpenAPI references are supported. External references and scripts are not fetched.

**Generar código** produces a cURL, JavaScript or Python example for the
selected step. The importer parses text without invoking a shell. It filters
recognized credential names, but cannot identify every private value.
Review both imported requests and generated examples before sharing them.
Replace template variables and supply credentials separately. See the
[import and code export guide](request-transfer.md) for cURL data options.

## Environments and authentication

Select **Desarrollo**, **Pruebas** or **Producción** before execution. Under
**Variables**, choose a base key to create an empty override. For example,
`env.test.endpoint` supplies `{{endpoint}}` in the test environment. The
other prefixes are `env.development.` and `env.production.`. Keys without
an override retain their base values. Verify the destination and credentials
for each environment. The environment selector does not change tenant access
or automatically switch live mode on.

**Headers / Auth** supports Basic, bearer and API key headers using variable
references. Store credentials as secret variables. OAuth 2.0 uses the client
credentials grant with a form-encoded client ID and secret. Configure an HTTPS
token endpoint without query parameters, two stored variable names and optional
scopes. Mark the client secret as secret. Live execution fetches a bearer token
for the step, requires an HTTPS resource endpoint, and bypasses response caching.
Simulations skip token acquisition.

## Checks, batches and comparisons

**Pruebas** checks the HTTP status or the existence or equality of a field in
the redacted response. For example, `items.0.id` selects the first item's ID.
Equality compares text, using compact JSON for objects. The first failed check
stops the sequence. Successful HTTP responses that fail configured checks
bypass the general step cache.

**Colección** runs selected saved flows sequentially. Filter by folder and
review the list. Simulation is the default. Live batches require confirmation.
Changing tabs stops the batch. Cancellation interrupts pending fetches when
the abort reaches the worker and stops subsequent steps. It cannot undo an
operation already accepted by a provider. Check history before retrying.

In **Ejecutar**, use the top toolbar to choose the mode and run the request.
The result shows the actual mode and environment of that run. Opening a
historical result leaves the next execution mode unchanged. On narrow screens,
use **Ver entrada** to reach the input below the result. For multi-step runs,
each timing bar shows a step's share of the sum of recorded step durations.
Open **Ver resultado original** or a step's **Ver respuesta JSON** to search
and copy the response.

History metrics use the filtered completed and failed runs, excluding pending
and cancelled runs. Availability is the fraction of those runs that succeeded.
Open **Duración promedio por entorno** to compare environments with matching
runs, including **Base**. Search by the displayed environment or mode name.
Filter for live runs to exclude simulations. Select two executions in order
to compare their outputs. Expand JSON branches to inspect nested fields.
Large branches and comparisons display 100 items at a time.
When comparing two successful outputs, review **Posibles incompatibilidades
de contrato** for missing fields and changed JSON types. Samples are compared
by position, so optional fields and list ordering can produce warnings.
List length changes alone do not trigger warnings. Use saved response checks
and repeatable mock fixtures to enforce a known provider contract.

## Private editing and inspection

Apply migration 0003_workspace.sql and configure the service encryption key.
**Copia privada automática** saves a separate encrypted copy after 2.5 seconds
without edits and when switching flows. The copy excludes temporary inputs and
secret variable values. Use **Recuperar copia** to review it before sharing.
Recovering a copy or restoring a version returns to simulation and clears the
selected result. Incompatible private copies stay out of the editor. Review
the current flow before confirming **Eliminar copia**. Deleting a private
copy cannot be undone. **Guardar** writes to the shared draft. Secret values entered in the editor
need to be supplied again after private recovery. Keep credentials in secret
variables. The private record is removed when the tenant is purged.

In a workspace, **Solo en la plataforma** identifies a masked secret that
has no stored value of its own in that workspace. An empty local override
can also inherit a platform secret. The editor does not offer to reveal an
inherited value. For operations that require workspace-owned credentials,
enter the agency's authorized value and select **Guardar**. Leaving the
field blank keeps the existing source unchanged.

When a bundled flow is missing fields declared by its current template, the
**Variables** tab offers the missing keys. Choose **Agregar** beside a
single key or use **Agregar de la plantilla** for several keys. The editor
adds an empty field with the template's secret flag and focuses its value.
Opening the flow does not create variables or copy template values. Review
the draft and save explicitly. A removed field stays absent until added.

Under **Variables**, expand **Comparar entornos** to see inherited and overridden
values side by side. Secret values stay masked. Under **Pasos**, expand the
visual editor to edit query parameters, headers and the body. **Pruebas** can
define a simulated status, content type and body, and link a public scalar
response path to a variable for later steps. Mappings cannot overwrite input
or configuration keys.

The console reports origin, header names, payload sizes and time to response
headers. It omits URL paths, queries and header values. Text previews show
source only and are limited to 65,536 characters. Supported images and PDFs
up to 128 KiB have inline previews. Treat response contents as sensitive.
Automatic masking cannot detect every form of private data.

## Public OAuth clients

Select the authorization code option under **Headers / Auth**. Configure an
HTTPS authorization endpoint, an HTTPS token endpoint, the registered return
URL and a public client ID variable. Use a fixed HTTPS resource URL. Save
the flow and start authorization for the selected environment. After granting
access, paste the complete return URL in the masked field within ten minutes.
Savia checks the return location and one-time state and exchanges the code
using S256 PKCE. Tokens stay encrypted in the private service. An expiring
access token is renewed when the provider supplied a refresh token. Disconnect
to clear local tokens. Revoke the grant at the provider if needed.

## Batches and automation

Use **Colección → Cargar dataset** to import a CSV, JSON array or Excel
workbook. The help button explains blank and missing values. Match column
names to declared inputs. The limits are 5 MB, 500 rows, 100 columns, 200 selected
flows and 5,000 executions. A rejected file blocks execution until you replace
it or use **Quitar dataset** to return to saved inputs. Changing the file, selected flows, environment or dependency mappings
returns to simulation. The final totals remain visible when the detail
list reaches 250 entries. Failures, including missing dependencies and unreadable
flows in simulation, count once and never count as successes.

Use **Anterior** and **Siguiente** to review five rows at a time. The preview
includes columns introduced by later rows. **Sin cambio** means a JSON key
is absent and the saved input remains in use. **Vacío** supplies an empty
string. Empty CSV lines are skipped. Quoted empty cells and rows with
explicit separators are retained. Dependency mappings apply after these values. The column limit covers
all distinct names across the file. Use unique names after trimming spaces,
put Excel headers on the first row, and remove unused rows from the sheet.

Before starting a real batch, Savia checks that each row matches at least
one input among the selected flows and that each mapped input exists.
An unmatched row opens the corresponding preview page. Additional metadata
columns are ignored. Savia loads every selected flow and checks for
sample destinations in literal URLs and whole-URL inputs across the dataset.
If a flow cannot be loaded or a sample is found, the batch stops before
sending any requests. The server also checks resolved origins before sending
the first step of each live flow. Dynamic outputs cannot always be predicted
in advance. A batch is not transactional across flows.

Use the help button beside **Mapeo de dependencias** for a JSON example.
Dependency mappings identify a source flow, a
result path, a target flow and a declared target input. Cycles are rejected.
For example, the following mapping supplies the ID from the lookup result to
the next flow for the same dataset row.

```json
[
  {
    "sourceFlowId": "lookup",
    "sourcePath": "response.data.id",
    "targetFlowId": "profile",
    "targetInput": "userId"
  }
]
```

Under **Ejecutar**, expand **Programación y workflows**. The local scheduler
takes a snapshot of the current input and execution mode for a bounded number
of repetitions. Real repeats require confirmation. Changes that disable
scheduling stop the timer. Check the history before restarting after a cancellation.
It waits for the previous run before scheduling another. Keep the tab open.
For a background schedule, use **Integraciones → Workflows** instead.
Background browser throttling may delay local runs. Changing mode, environment or
flow, leaving the run panel, cancellation or a failure stops the schedule.
History shows in-app failure and slow-run alerts at five seconds. To start a
published manual workflow, select a run and enter the tenant workflow ID.
Only run and flow IDs, status, mode and environment are submitted. The workflow
can have external effects. Review its actions before starting it.

## Assistant

Expand **Asistente IA** to propose a request, suggest checks, explain an error
or draft collection documentation. The assistant uses the configured Savia
chat service. Context is limited to structural metadata, status and error
categories. Avoid entering private details in instructions. Review generated
steps and checks before applying them and complete the destination before use.

## Integrate with Savia

Select a commercial tenant, open a flow and choose **Integraciones**. Save
pending edits first. A connector is a named collection of up to 30 published
actions. Other Savia applications in the same tenant can call these actions
through the authenticated API. No external service or public link is created.

### Publish and share a connector

1. Publish a version of each flow to expose. Open **Conectores y API** and
   select **Nuevo conector**. Choose a stable lowercase ID and select the flows.
2. Grant read access to roles that need documentation and execution access to
   roles that can run actions. Use the tenant's actual role IDs. Administrators
   manage publications. Other roles have no connector access by default.
3. Keep simulation enabled for testing. Live execution requires an explicit
   opt-in at publication and a fixed HTTPS origin for each step. Authentication
   flows cannot be published as shared actions.
4. Publish the connector. **Abrir enlace para el equipo** opens the signed-in
   action explorer without loading the flow editor. Sharing the link does not
   grant access. Existing permissions on original flows and Studio objects
   are managed separately.
5. In **Documentación interactiva**, select an action and use **Ver OpenAPI**
   to inspect the generated contract and **Descargar OpenAPI** to save it. Test with explicit inputs. The catalog
   exposes input names and version identifiers. It omits saved input values,
   provider URLs, scripts, credentials and traces.

Publication resolves the latest tenant version of each flow, falling back to
a published platform version when needed. The resulting version IDs remain
fixed until the connector is updated. Variables are resolved at execution
time. Every publication creates a revision. Clients must use that revision
and refresh the catalog after an update. Removing a connector withdraws its
API without deleting its source flows. An operation already sent cannot be
undone by withdrawing access.

### Team catalog and contract changes

Select **Explorar catálogo del equipo** to browse the signed-in organization's
connectors. Search by connector or action. The catalog includes only grants
for the current user. Sharing a link does not grant access.

Before changing a connector, use **Revisar cambios e impacto**. It compares
each pinned action with the latest published version and lists added and
removed input names. It also identifies published workflows pinned to the
current connector revision and Studio request pages using its operations.
The report flags partial results above 200 matching workflow candidates or
200 request pages. Output schemas and external consumers are outside this
check. Republishing changes the revision even when inputs are unchanged.
Rebuild affected workflow drafts and publish them after reviewing the changes.

### Virtual employees

Choose an active employee and grant the requesting user's role execution
access. A tool-enabled employee can discover only those connectors available
to both identities. The employee proposes a specific action, mode, revision
and inputs for explicit confirmation in the existing assistant conversation.
Review the details before approving. Keep secrets in service variables.
Pending inputs are encrypted. Confirmation consumes a single approval and
rechecks the tenant, user, employee and connector grant. The assistant receives
the run ID and status. Inspect the actual result in the authorized workspace.

### Studio workflows

Under **Workflows**, choose **Crear workflow en Savia Studio** and select
published flows in execution order. A workflow can contain up to 50 nodes,
including the optional update step. Creating the draft pins versions and
runs no actions. Choose a manual start, a record event or a recurring
schedule. Publish the reviewed draft in Studio. Published schedules rely on
the native workflow scheduler and its execution policy. The browser can close.

For manual starts, use the input guide shown after creation. For record events,
map a field such as `trigger.city` to a request input. Subsequent steps can
read a previous result such as `steps.request_1.result.code`. Creation and update
events can write selected results to the source record. Exclude the written
fields from the event filter to avoid cycles. See [Request synchronization](request-sync.md)
for webhook setup, deduplication and conflict handling. This step checks the
original record version, so intervening edits stop the update. A simulated
request can still supply values to an actual Studio update. Test with
disposable records.

Simulation is the default. To automate provider calls, an administrator must
allow live calls and background workflows on the connector, then select that
connector when creating the workflow. Every selected action must match its
published version. The scheduler rechecks the owner's access, tenant status,
connector revision, automation grant and action version. Both workflow editors
identify live nodes and offer a return to simulation.

A live step reserves its job before dispatch. A lost response or expired lease
leaves an unconfirmed result and prevents a second dispatch for that execution
and node. Review the provider outcome and request history before starting a
new execution. A new execution has its own delivery reservation.

### Studio records and forms

In Studio, open a new or existing record and expand **Acciones de registro y
completar formulario**. Choose an authorized action, map editable fields to
its inputs and associate result paths with destination fields. Run a
simulation first. A live call requires confirmation and may have external
effects even if you later discard the form. Review the proposed values and
choose **Aplicar al formulario**. Saving the record remains a separate action.

Open a saved result from **Historial** or execute a flow. Under **Registros**,
choose a collection and map response values to editable fields. Review the
preview before confirming a create or update. Load the current record first
when updating so that Studio can check its version. The operation uses the
signed-in user's Studio permissions. Optionally save the mapping for this
flow in the encrypted private workspace. It stores the collection name and
field paths and selected transformations. Record IDs and response values are excluded.

### Mapping lists and fields

Drag a source chip onto a destination row or choose a path from its selector.
Search filters the chips. Text operations trim whitespace or change case.
Numeric conversion rejects invalid values. A list of objects exposes common
scalar columns, for example the cost of every item. Select a list operation
to count, join, sum or take its first value. The aggregate mode produces one record. For multiple records, select an
array of up to 100 objects, map the fields and optionally add native relations.
Review the preview and confirm. Each parent and its related records are sent
as one idempotent bundle. Earlier bundles may already be committed if a later
row fails. Check the records before restarting an import in another session. The mapper displays up to 500
paths and aggregates lists with up to 1,000 entries. A conversion error
disables saving until the mapping is valid.

### Personal table buttons

Use **Guardar como botón** in Studio's record actions and give the shortcut
a name. The encrypted shortcut belongs to the signed-in user, tenant and
collection. It stores field mappings, mode and action identifiers without
record data or credentials. A changed publication requires reviewing and
saving the button again. Row buttons run the action. Use the form to review
mapped outputs before applying them. Live calls require confirmation.

### Shared table buttons

An administrator can select a saved button and share it with execution roles
or an explicit team of user principal IDs. Choose the presentation contexts
`studio` or `plugins`. Each recipient still needs permission to execute the
connector. Application IDs filter visibility and do not grant access.
The administrator can select a shared button to withdraw it. Sharing the
same name on the same connector and collection replaces its audience.
Republishing the connector clears its shared buttons so the administrator can
review the new revision. Shared mappings contain field identifiers only.
Personal buttons remain separate.

### Integration dashboard and recovery

Choose **Integraciones → Panel de integraciones**. Administrators can filter
tenant request activity over 24 hours, 7 days, 30 days or all time by simulation or
live mode. Success rate divides successful runs by successes plus failures.
Cancelled runs are shown separately. **Solo fallos** narrows the table to
failed groups and counts distinct affected requests. Mean and maximum duration
are calculated per request, mode and status for timed successes and failures.
Older runs use summed step times when total elapsed time is absent. The workflow section independently
shows 100 executions per page with Requests or webhooks. The incident filter
selects failed or blocked workflows and uncertain deliveries pending review.
Request history shows 20 executions per page. The chart, failure count and
adjustable latency alert cover the visible page. Optional refresh runs every
30 seconds on the first page while visible. Alerts stay in the dashboard.
If workflow history is unavailable or incomplete, the panel still shows
request metrics and run history when those services respond.

Open **Webhooks entrantes** for pages of 25 accepted receipts. Inspection
shows field paths and types without values. Resuming a failed receipt requires
execution access and the same active published version. Only workflows with
safe steps or record updates guarded by the original trigger version qualify.
A stale version remains a conflict. Successful steps are preserved.

Live connector retries are disabled by default. Enable reads for GET and HEAD.
Only opt into writes when the provider supports Idempotency-Key. Each eligible
write uses one generated key across attempts. A pre-existing key disables
automatic write retries. Transient fetch failures and HTTP 429, 502, 503 or
504 allow at most three attempts per step. Retry-After above five seconds
stops retries. The policy does not replay entire workflows.
Workflow history and execution permissions are checked separately.

**Reintentar simulación** requeues a failed simulated request step only in
a read-only workflow. The server checks the published definition and current
step. For an uncertain live delivery, verify the outcome with the provider
before choosing **Marcar como revisada**. The review records the reviewer
and time. It leaves the execution status intact and never sends another call.
Resolve version conflicts by checking the latest record before starting a
new event.

**Formularios** reads the tenant's generated OpenAPI document. Review the
fields, page label and identifier before confirming creation. The result is
a native Studio request page. The generated page uses the current request
contract and does not copy example input values. Regenerate the page after
incompatible contract changes.

### Local setup

Standalone Request databases use the migrations in `apps/savia-request/migrations`,
including `0007_monitoring.sql`. Hosted Request and the API share the domain
database and use `packages/db/migrations`, including `0123_request_integrations.sql`
and `0139_request_monitoring.sql`. Both streams have PostgreSQL equivalents.

Tenant deletion clears monitoring snapshots, contract alerts, connector
publications and private workspace records in one transaction. All five
monitoring tables must exist even when the tenant has never run a check.
If cleanup failed because the tables were missing, apply the shared database
migration and retry deletion with the same tenant name. The tenant stays
inactive until the deletion completes.

## Workflows and shared actions

Use [the native workflow editor](request-graph.md) for orchestration.
The [action catalog](request-workflow-catalog.md) lists permitted request
versions and their inputs. Manage [shared connections](request-connections.md)
under **Secretos**. Apply the connections migration before using the feature.

In **Versiones**, tenant administrators can inspect dependencies on demand.
The report separates draft and published workflow references, request forms,
pinned connectors, shared buttons, and authorized employees. It reports
partial results when more than 200 workflow or form candidates match.
Employee grants indicate permission, not proof of previous execution.

The integration dashboard links workflow executions to their editor and
to individual request runs when a workflow job recorded a run ID.
Expanding a run shows step names, status, HTTP codes and durations.
Unconfirmed deliveries remain subject to manual review.

After a run, open **Programación y workflows** and load the manual workflow
list. Only published, enabled manual triggers without a required record
are offered. Starting a selected entry checks the expected version and uses
the request run ID for idempotency. The manual ID field remains available.
The payload includes run metadata and excludes response bodies.

## Reuse and inspect integrations

Use **Integraciones → Biblioteca** to choose a sample, paste a Savia
template or open a template JSON file. Templates support 1–30 steps.
The **Buscar registros y actualizar un estado** sample prepares a GET followed
by a PATCH with separate destinations and inputs. Explicitly map any identifiers
needed from the first response before using it with real data.
Enter each fixed HTTPS destination and review the proposed steps. Returning
to configuration keeps your destinations. Duplicate fields and unsupported
templates must be corrected before import or export.
**Añadir al borrador** adds the steps and blank input slots. Configure local
credentials, check field types and simulate before publishing. The wizard
does not start a workflow or call a provider.

**Compartir como plantilla** previews a downloadable JSON file for another
application or tenant. Its allowlist includes methods, query and top-level
JSON field names, and expected success status codes. Inspect field names
before sharing. Hosts, paths, example values, connection IDs, headers,
scripts, authentication and user grants are omitted. The recipient supplies
local destinations and connections. Templates are limited to 30 steps and
50 names per field group.

**Asistente IA → Importar con IA** accepts OpenAPI, cURL, Postman v2, and
documentation containing method and absolute HTTPS URL pairs. The source
is parsed locally. For cURL, Postman and text, the assistant receives only
method, position, normalized input names and the explicit instruction.
Requests use blank placeholders for query and simple JSON fields. Check the
local preview for path literals, authentication, and any unsupported fields.
The assistant can choose a known operation and suggest a success check.
Only the explicit review action changes the draft.

The sidebar icon describes the most recent scoped execution. Hover or use
a screen reader for its mode, status and date. A failed run opens a local
diagnosis under **Ejecutar**. The optional AI suggestion uses normalized
step positions, failure and latency indicators, HTTP status codes, mode and structural indicators.
The suggestion does not retry the request. Review a proposed correction
before applying it to the draft. See [step debugging and reviewed fixes](#step-debugging-and-reviewed-fixes).

Use **Versiones** to compare a release with the draft or another release.
The summary identifies changed steps and settings. The structural view
omits raw payloads, URLs, input values and credentials. Return to the
draft comparison before restoring a version.

Edit the request title and folder directly in the header. Use the arrow next
to the title to switch flows. The save status appears above **Guardar**.
Open **Más** to duplicate, reset a customized flow when available, or delete.
Escape dismisses the menu and returns focus to its trigger. Automatic saving
and private copy controls are at the bottom of the editor.

**Revisión previa** checks destinations, literal JSON bodies, incomplete
output mappings and variable references as you edit. Use each finding to
open its step, variables or operation input. The preview never evaluates
scripts or resolves secret values. It can miss dynamically created values.
Live execution and scheduling are disabled for example.invalid destinations
in literal URLs and whole-URL inputs. Select simulation or replace the example host. Other findings
are advisory. Server validation still applies.

Under **Pasos**, select a step from the sequence on desktop or use **Paso
activo** on narrow screens. Edit the method and endpoint together. Import
tools and code generation appear below the connection selector. In
**Integraciones → Workflows**, the numbered sequence shows the destination
of each branch before you create the draft.

Temporary JSON inputs are kept separately for each request and environment
in the open workspace. Saving an input updates the shared default and clears
only the active environment's temporary override. Other temporary overrides
remain available. Formatting errors report a location when available, omit
source text and clear on edit. Changing environments clears the selected result and
returns to simulation, except for the live-only DANE lookup. **Colección**
uses the workspace environment and requires its own opt-in to live execution.
The environment selector is locked while the batch runs.

For a failed run, **Revisar paso** locates the original step by ID even after
reordering. For older traces without an ID the name must match exactly one
step. When the step cannot be identified, check the original version.

The base environment excludes all environment-prefixed variables. A named
environment inherits base variables and overrides matching keys. Connections
are separate for every environment, including base. A missing connection
blocks live execution. Follow the missing connection link to **Secretos**
in the same organization and environment. An invalid environment defaults
to **Base**. Retry loading the list if it fails. Editing a connection
invalidates its previous validation result. See [connection validation](request-connections.md)
and [mapping results and relationships](request-mapping.md).

The local integration test in
`packages/studio-server/test/request-workflow-local.test.ts` uses ephemeral
D1 databases, a published request with a simulated response, the native
workflow processor and a Studio collection. It checks version pinning,
tenant scope, idempotency, run history and the absence of provider calls.
It exercises conditional writes, cross-tenant access and revoked permissions.

For local browser regression, use a test session and simulated assistant,
provider and Studio draft responses. Refine a proposal twice, undo, disconnect
a branch, verify that saving is disabled, reconnect it and inspect both routes
in the draft payload. Compare two simulated runs, open a result and return to
the same row. Check the editor, graph, timeline, history and connections at
390, 900 and 1440 pixels in both themes. This checks the UI and handoff.
The separate database test covers native execution. Neither check validates
live credentials or external model quality.

## Local verification and follow-up checks

Use a disposable organization and a second organization with no shared
grants. Seed a synthetic two-step request, simulated responses and a
connection with a test expiry date. Start the local admin and request
services. Keep the network restricted to loopback. Use a simulated assistant
and local Studio fixtures for the visual checks. Run the Requests unit tests,
the Studio server request workflow tests and the self-hosted PostgreSQL
migration and request suites separately. Use a disposable database for the
last two suites.

1. Run in simulation, reload history, inspect one response and compare it
   with the corresponding step. Replay a breakpoint and the full scenario.
   Confirm replay adds no history and inspection hides values.
2. Create a personal mock button. Verify that revoking the connector blocks
   saving or using it. Check form inputs, employee grants and the native
   workflow draft. Map two fields including a unique external key. Run two
   scheduled ticks in an isolated test repository and verify a single row.
   Revoke access and confirm the next tick cannot write.
3. Make two simulated graph proposals. Drag and move a node by keyboard,
   zoom, reset and edit its properties. Add a synthetic input to the saved
   request and inspect the schema change and consumer list. Check the
   expiry alert and the two latency windows.
4. Repeat at 390, 900 and 1440 CSS pixels in light and dark mode. Check
   keyboard focus, document and panel widths, and scrolling within the map.
   In Firefox and native Safari, repeat using the same local fixtures and
   record browser and OS versions. WebKit automation alone cannot verify
   Safari browser chrome, storage or touch behavior. On physical iOS and
   Android devices also test portrait and landscape rotation, touch drag,
   scrolling, the software keyboard and returning from the background.

### Separate authorization for live validation

Obtain specific approval for the API endpoint, HTTP method, authentication
test and model call before each applicable check. Keep the other integrations
simulated. Record the permitted sandbox tenant, synthetic fixture, time
window, maximum cost and cleanup owner. Do not use production credentials.

- For API validation, allow only the agreed read-only endpoint. Compare
  the status and response shape with the pinned contract. Stop on an
  unexpected redirect or destination.
- For authentication, use a dedicated sandbox connection and its existing
  secret mechanism. Check success, denial, expiry and revocation without
  recording headers, codes or tokens. Verify that a second tenant is denied.
- For AI, confirm the configured provider, model and price limit first.
  Inspect the sanitized request, submit one approved synthetic case and
  verify that the proposed option requires review. Reject any arbitrary
  patch. Stop if credentials or required capabilities are missing.
- Keep only redacted status, duration, schema differences and test IDs.
  Remove temporary fixtures through the approved sandbox process. Leave
  deployment, workflow publication and email outside these checks.

### Reproduce the local scheduled integration check

Use a disposable local PostgreSQL instance with a test-only role that may
create and drop databases. Set `SAVIA_TEST_POSTGRES_URL` in the shell to
the loopback instance. Never point the test at a shared environment.
The journey uses a temporary tenant, synthetic TOTP sign-in, an isolated
Request version, a Studio draft and an inserted schedule fixture. It starts a
loopback OpenAPI server, runs a scheduled sync, restarts the app and ages
the test snapshot by one hour. It checks the unique record keys and changed
provider field after the next tick. The fixture also serves an empty storage
listing for unrelated scheduled cleanup.

```sh
SAVIA_REQUEST_SOAK=1 bun run --cwd apps/self-hosted test \
  test/postgres-request-journey.test.ts test/postgres-savia-request.test.ts \
  test/postgres-migrations.test.ts --timeout=120000
```

The self-hosted fixture sets `SAVIA_FLOWS_LOCAL_ONLY=true`. The host and
public origin must both use loopback addresses for the application to forward
this switch to the native runner. The optional soak runs waves of eight mock
requests for 30 seconds, injects invalid runs and checks recovery. Review
[background monitoring](savia-request-monitoring.md) for the provider watch
format and [synchronization](request-sync.md) for cursor semantics.

## Repeat the local quality checks

Run `bun run test:requests:local` from the repository root. With dependencies
and browsers installed, it runs the admin Requests, Flows and tooltip suites,
the Requests worker tests with local fixtures, both TypeScript checks and
the visual regression below. It reports failures even if later checks pass.
It does not deploy or run the optional PostgreSQL journey.

When changing a workflow, reproduce the problem with synthetic data, add a
regression test, fix it and repeat the checks. Review execution mode, tenant
and environment boundaries, canceled or late actions, keyboard access and
narrow layouts. Record any external validation separately.

## Local visual regression

Run `bun run test:visual:requests` from the repository root with the workspace
dependencies and Playwright Chromium and WebKit already installed. The test
starts a disposable admin server on 127.0.0.1 port 5198 and uses a synthetic
tenant and mocked API responses. It checks toolbar and action menu screenshots
at 390 and 1440 CSS pixels in both themes, menu contrast, horizontal overflow,
focus restoration and navigation from a live example warning. It also verifies
the blocked live schedule, eight mock scenarios, recovery from an invalid
dataset and navigation through sparse JSON rows. The browser fixture intercepts API requests and WebSockets.

References in `apps/self-hosted/request-visual/baselines` were captured on
macOS. Use the same browser builds, OS and fonts for pixel comparisons.
Inspect any differences in the temporary savia-requests-visual-results
directory. After reviewing intentional UI changes, regenerate references
with `bun run test:visual:requests --update-snapshots=all`, inspect the changed
images and run the normal command again.
