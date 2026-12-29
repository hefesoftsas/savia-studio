# Tenant-only workspace isolation

Studio uses `tenants.id` as its sole data-isolation identity. The authorized
workspace catalog is `GET /v1/tenant-workspaces`. Each entry contains a numeric
`tenantId`, an `id` of `tenant:<id>`, a label, a kind, and an API base path.
Tenant selectors are omitted when there is exactly one authorized choice.
With one tenant, screens use it automatically and omit the selector and its
helper text. Explicit unauthorized Studio URLs still require recovery to the
authorized workspace; hiding the selector does not grant access.

Studio and Plugin Studio close the mounted workspace when the signed-in account
changes or logout starts. Studio and its sidebar verify the workspace catalog
again before showing tenant content for the next session. The sidebar accepts
collection updates and totals from Studio only for the authorized tenant and
current session generation.

After a role or membership update, Studio rechecks access and refreshes its
workspace catalog and sidebar. A temporary catalog error preserves the last
confirmed workspace and exposes **Retry** in Studio. An access denial or a
catalog that omits the selected workspace clears the protected view.

The Studio sidebar keeps its confirmed collection links and totals during
temporary collection read failures. An access denial clears both and blocks
queued navigation updates until a fresh authorized collection read succeeds.

Studio links to a specific collection stay bound to that collection. Links to
view or edit a record require both the collection and record identifiers. If a
target is unavailable, Studio offers an explicit return action. If the collection
catalog fails to load, **Retry** checks the original link again.

Record forms belong to the current collection, record, and editor route.
Changing that target starts a fresh form. A save submitted before navigation
can finish in its original workspace without closing the current form or
changing the current route. Its submitted attachments stay with that save and
use the same workspace even if the user opens another one. Leaving a form
discards unsubmitted uploads. If the session ends or the account changes,
pending attachment requests stop and the backend can expire the remaining drafts.

Savia Request opens in the active commercial tenant on a dedicated workspace
domain. From the platform console, open an active commercial tenant in
**Tenants → Configuration** and choose **Open Savia Request**. On a shared
domain, the selected tenant travels in the URL. Flow links, execution history,
and bulk secret import and export all use that tenant. A saved selection from
an older browser session must be selected again.

Shared catalog defaults are inherited by commercial tenants. Catalog
maintenance uses platform administrator tooling, outside the Savia Request
workspace. The platform tenant picker keeps its list in memory for the current
API client and authenticated session. Pending responses cannot refill it during
logout.
Changing tenants or sessions, or leaving the bulk secrets screen, discards the
import preview and prevents pending exports from downloading. An import already
submitted to the server can finish in its original scope.

An empty masked variable preserves its saved secret. Supply a value when changing
the Secret checkbox for a configured variable, including an inherited default.
A new secret field can be saved empty and configured later. An empty tenant
secret can inherit a platform secret when that key has one. The editor waits
for changed variables to save before switching flows. Savia commits the flow
definition and variable changes together. If the save fails, the editor keeps
the draft for correction and retry.
Validation errors explain which field or step needs attention before the flow
or any accompanying variables are saved.
If the navigation refresh fails temporarily after a successful save or reload,
the editor keeps the confirmed flow and updates its entry in the list. A denied
read clears workspace data even when another navigation request has already
reported a temporary failure.
After saving, Savia masks the secret again and displays the persisted variable
configuration. Typed secrets stay in the active draft until acknowledged.
In-memory navigation snapshots exclude secret values.
Renaming a configured secret requires a value for the new key. The editor
keeps the original on the server until you supply a value and save.

Running a request sends the operation input with that run. Save the flow
explicitly to keep those values as its default input or to declare new input
keys. Restore flow input returns the operation editor to the input defined by
the selected flow.
Flows open in simulated mode by default. Real mode applies to the current
selection, and opening a result from history keeps the selected execution mode.
The DANE catalog lookup uses real mode because it reads the official catalog.
Changing the flow, route, or session closes pending deletion confirmations.
A deletion confirmed before navigation may finish on the server. The editor
keeps the current selection when that earlier response arrives.
Savia Request offers to create the first flow once the catalog confirms it is
empty. If the initial catalog or selected flow fails to load, Retry reloads
the current selection.
When flow creation reports a failure, retrying checks for the same flow before
writing again. After creation is confirmed, retrying a catalog load opens the
created flow.
After duplicating a flow, Savia Request opens the confirmed copy. If loading
fails, retry the selection to reopen that copy. A tenant copy lists inherited
platform secrets as empty fields so you can configure tenant-owned values.
Restore is available for flows and variable overrides with a platform default.
Saving a tenant copy marks it as customized in the editor as soon as the write
is confirmed. Restoring a flow clears temporary operation input and loads the
platform version directly. After a confirmed flow or variable restore, if
loading the updated flow fails, retry to reopen it for editing. A restore that
finishes after changing flows leaves the new selection and its draft intact.
Step bodies and scripts are read-only while the editor is busy.
If the default disappears before confirmation, the tenant configuration is
preserved. Tenant-only flows and variables can be deleted using Delete.
Folder drafts belong to the selected tenant and session. After the server
confirms a folder was created, Update list retries loading the tree if needed.

Studio routes use `/v1/studio/<tenantId>/api/*`; navigation uses `tenantId`.

Tenant `0` is reserved for platform administration. Its detail page is
read-only and links to the platform users list. The platform console opens at
**Tenants** and keeps tenant, user, role, account, and shared service settings
available. On hosted deployments, operational links such as Pages, My Day,
Office and Bookings return to tenant management. Local development and branch
Previews without dedicated tenant domains support selection on the same origin.

After sign-in, a member always opens the current hostname of their active
commercial tenant. A link to another tenant, the platform console or a retired
alias cannot select a different workspace. The API checks the host against
the authenticated membership on every protected request. Tenant selectors in
the path and query must agree with that membership. Public forms, published
booking links and login branding continue to resolve independently.

Platform administrators manage tenants from the main console. They can copy
the tenant URL for a member. To use a commercial workspace, open **Users**,
select an eligible member and choose **View as user**. Savia moves to the
member's hostname with that member's permissions. **Exit view** returns to
the administrator's own hostname. See [user impersonation](../permissions.md#user-impersonation).

**Roles and permissions** opens the first authorized workspace on initial load.
If the selected workspace becomes unavailable, select another workspace to
continue. If the list is empty, **Reload permissions** checks it again.
The API retries the role list when the policy changes during the read so the
editor receives roles and a matching policy version.
A role save or deletion refreshes the workspace where it started. If you select
another role or workspace while it finishes, your current draft stays open.
If permissions change while you edit a role, **Reload and discard draft**
opens the saved role before you can save or delete it. When creating a role,
**Reload permissions** updates the permissions revision and keeps your draft.
Both **Save role** buttons are disabled during a save or while your draft needs
an updated revision.
The role name starts with a letter and can include digits, underscores, and
hyphens. Studio converts letters to lowercase and checks the name before saving.
Complete numeric condition values before saving a role. Clearing a numeric
value leaves the condition incomplete. Enter decimals without thousands
separators. Use a dot in any language, or a decimal comma in Spanish and
Portuguese.
Use **is one of** to compare a field with a list of values. Editing one value
keeps the rest of the list. Boolean fields use **True** and **False**. Saved
empty values and references to the current user or workspace stay visible and
can be replaced explicitly.
Switching between **All conditions match** and **Any condition matches** keeps
the conditions in the group. Grouping a single condition starts with that
condition. Returning from a single-condition group to **Matching a condition**
keeps the field comparison. A one-value list keeps its value when switching
to a compatible comparison. Selecting another field of the same configured
type keeps the comparison and its values.
In **Members**, editing assignments requires the saved roles for the selected
user to finish loading. A pending save for another member reports its result
only in the selection where it started.
Use **Search members** to find a user by name or email, including users beyond
the initial list. The selector shows matches for the current search and keeps
the selected user's assignments open. If the search fails, retry it from the
member list.
If the member list or the selected user's assignments fail to load, use
**Retry** beside the error. Retrying the member list preserves the assignment
draft.
If the workspace denies the read, the member editor clears its selection and
list. If the selected user has left the workspace or is inactive, the editor
closes that user's assignments when it refreshes. Select another member to
continue.
If a selected custom role disappears or is disabled, **Remove unavailable
roles** checks the saved assignments before clearing that selection. The draft
keeps the other selections when the saved assignments still match. If they
changed, **Reload and discard draft** opens the latest assignments for review.
Concurrent PostgreSQL saves use the same assignment recovery action after a
transaction conflict.
If **Effective permissions** fails to load or refresh, select **Retry** to
update that member's permissions. The last successful result stays visible
during temporary failures while access is still authorized.
In **Permission history**, **Retry history** reloads the failed page using the
current filters. **Refresh history** returns to the newest entries. If the
server rejects a pagination cursor, **Show first page** keeps the filters. When
access is denied, the history clears cached entries and change details until
an authorized read succeeds. Switching accounts starts a new history view with
fresh filters. The history closes during sign-out. If a change is no longer
available, its cached details disappear and you can close the detail panel.

The workspace options editor refreshes saved rules when another session makes
a change. Saving an edit requires the active rule to match the rule you started
editing. If they differ, the editor keeps your draft and offers **Reload and
discard draft** to show the saved rule. The editor reads back your change before
confirming it. You can continue editing other options while a save is in progress.
Save those edits once the current save finishes. If the result cannot be
confirmed, the editor keeps your selection for review. A temporary settings read
failure pauses editing until a successful retry.
If a selected role becomes unavailable, use **Remove unavailable roles** to
remove it from the draft and keep the other selections. Review the role list
before saving the option again.
An open workspace rechecks available options when a saved rule or the signed-in
user's role assignments change. It also rechecks when the workspace or account
realtime connection starts or recovers. Account and workspace notifications
within a 200 ms burst share one availability check for the active scope. A
later notification during that check queues a follow-up read. The platform
Bookings picker refreshes its organization choices when a workspace rule changes.

To configure screens or data sources for an active commercial tenant, open its
**Configuration** tab in **Tenants** and choose **Open tenant in Studio**. Studio,
Plugin Studio, and the workspace credentials selector accept commercial tenants
only. A Studio or Plugin Studio link from the console must include a commercial
tenant ID. Commercial workspaces require authorized membership or platform
administration. Custom access policies remain tenant-scoped.

The tenant settings editor enables saving when the name or active status has
changed. Surrounding whitespace in the name does not count as a change.
The editor sends only the changed fields, preserving changes made elsewhere
to fields left untouched in the form.
The API confirms the save before the editor returns to the list. If the save
fails, the editor keeps the draft. If Savia cannot confirm the result, open the
tenant in another tab to check the saved settings before retrying.

Platform administrators can permanently delete a commercial tenant from its
edit page. The action requires typing the tenant's exact current name and
deletes its associated data. The UI sends
`DELETE /v1/tenants/{id}?cascade=true&confirmation=<exact tenant name>` only
after that confirmation. If the API rejects the name confirmation, the dialog
clears it and waits for the current tenant details before accepting a new
confirmation. The ordinary tenant delete endpoint remains available to API
clients. It checks for related records, in-progress branding uploads, and
available image storage before removing authentication settings. When those
checks pass, the API deactivates the tenant before it contacts Auth.
It checks for members and collections again after deactivation and as part of
the final delete. If a membership or collection appeared before the second
check, the API restores the prior activity state and returns a conflict
before contacting Auth.
Creating a tenant and setting up its first administrator, changing whether
a tenant is active, and deleting it use the same database lease. A concurrent
delete or activity change receives a conflict before changing tenant data or
contacting Auth. If a worker stops without releasing the lease, another
request can proceed five minutes after the last renewal.
The API rechecks the confirmed name as part of deactivation. If the name
changed before that point, the tenant stays in its current state and external
cleanup does not begin.
After deactivation, the API inventories data and files, including branding.
A change during inventory requires a new confirmation and leaves those files
intact. Before contacting Savia Request or Auth or removing files, the API
rechecks the name and records the confirmed deletion. The tenant stays
inactive. Renaming it, changing its URL, reactivating it, and ordinary
deletion are unavailable from this point onward. The final batch checks that
it is deleting the same tenant. If a cleanup step fails, retry the permanent
deletion with the same name.
If the final database reply is interrupted, the API checks whether the tenant
was removed before reporting the result.
If an external cleanup step fails, the API reports the failure and leaves the
tenant inactive so an administrator can retry the cleanup. Shared identity
principals are preserved. Core database cleanup runs as a batch; external file
and service cleanup can be partial when a remote service fails.
Before deleting files or core records, the API verifies that Savia Request
confirmed cleanup for the same tenant and returned counts for its overlays.
If the worker reports a failure or sends an invalid receipt, the API returns
`TENANT_REQUEST_CLEANUP_UNAVAILABLE`. The deletion dialog identifies the
failed cleanup step, refreshes the tenant's inactive status, and allows a retry.
Savia Request deletes the tenant's overlays in one transaction. A failed
statement rolls back the batch and returns a retryable error. An invalid
response also leaves the permanent deletion available for retry.
The transaction removes the tenant's bundle version tracking and private
request-cache entries. It also retires older cache entries whose owner cannot
be determined from their key.
The Savia Request API proxy forwards workspace requests only for active tenants.
Manual Savia Request cleanup through the API proxy requires the platform
administrator role, including when the caller selects a specific workspace.
The private worker rejects a request if it was already in transit when that
tenant's Savia Request data was purged. If the purge completes while the worker
reads the inputs for a run, the run returns a conflict before storing a receipt
or contacting the provider. If a provider call is already underway, Savia
Request stops when it next saves the run's progress. Pending steps are skipped
and the caller receives a conflict instead of a result.
File inventory includes Companion recordings. The purge preserves any file
that another tenant or a shared database record still references.
The API batches database reads for the file inventory and shared references.
If file inventory or deletion fails, the API returns
`TENANT_FILE_CLEANUP_UNAVAILABLE`. The dialog identifies the failed file
cleanup and refreshes the tenant so the administrator can retry.
An incomplete Companion file listing halts the operation before external
cleanup begins.
If Auth cannot remove its tenant settings, the API returns
`TENANT_AUTH_CLEANUP_UNAVAILABLE` and stops before deleting files. The
administrator can retry the deletion after Auth recovers.
An in-progress branding image upload blocks deletion before cleanup starts.
The confirmation dialog identifies the upload so the administrator knows when
to retry.
The full deletion can take up to two minutes before the browser stops waiting.
The API confirms a completed deletion with HTTP 204. If the connection drops or
the server returns an unexpected success status or an unclassified server error,
the dialog checks whether the tenant is still available. Savia opens the tenant
list if the API confirms the tenant is missing. If a check fails or returns no
trustworthy tenant status, deletion stays locked. The dialog keeps that state
when closed and reopened and lets the administrator retry the check. When the
check confirms the tenant is still present, the dialog reports whether it is
active or inactive and requires the current tenant name before retrying deletion.
Known cleanup errors keep their specific message and allow retry after
refreshing the tenant details.

The tenant and user lists remove deleted rows when they receive a realtime
event. Paginated results fetch fresh rows and totals, including when a
deletion shifts rows from another page. Tenant names with numeric suffixes
sort in numeric order, so `Demo 2` appears before `Demo 10`.
On phones, the Tenants list stacks each tenant's name, identifier, type, and
status in one row. Tap the name to open the tenant's users. Use the sort button
next to New tenant to change the order, and the pencil to edit a commercial
tenant when you have permission.

The users list resolves tenant names through the authorized tenant data provider.
Its scope heading and access column show the tenant name, never an internal ID.
If the name is unavailable, the heading stays generic and the access cell uses
an empty-value marker; platform and no-access badges keep their existing meaning.

When editing a user who already belongs to a tenant, select the destination
explicitly if the current tenant is absent from the available choices.
When removing platform administration, select an active commercial tenant and
the user's new role before saving. This also applies when there is only one
active commercial tenant. Savia checks at the database write that revoking
platform access, suspending the account, or deleting it leaves another active
platform administrator. Revocation and assignment to the commercial tenant
commit together. When creating a user or removing platform access,
search by tenant name or URL identifier to find choices beyond the first page.
The same search is available when transferring an existing user. Transfer
destinations are active commercial tenants. If the transfer fails, the
selected tenant and role stay in the form with an error message.
The transfer endpoint and the user update endpoint validate the destination
before updating the account in Auth. The database checks the destination
again in the membership write itself. If the destination is deactivated or
deleted before the write, the user keeps their original membership.
Transferring or suspending a member or promoting them to platform administrator
also checks the source tenant at the time of the write. If concurrent changes
would leave it without active users, one is rejected and its user keeps their
prior membership and activity status.

To delete several users, select their rows in **Users** or use the checkbox
above the list to select the current page. Your own account is excluded.
Changing the page, search, tab, or sort clears the selection. Choose **Delete**
with the selected count, review the names and email addresses, and confirm
once. The same action works for pending deletions in **Inactive users**.

Savia processes the confirmed users one at a time. Each request checks the
administrator's scope and protects the last active member of a tenant and
the last active platform administrator. If a shared record needs the user's
identity, such as a workspace connection or another owner's credential, Savia
rejects the deletion before disabling the user. Switching workspaces or
signing out stops the remaining requests.

Deleting a user first disables their Savia identity. The API then removes
the Auth account and disconnects personal integrations, including Zoom grants
retained after switching accounts. It keeps grants used by other accounts or
workspaces. A final database transaction removes the user's preferences,
personal connection records, private credentials and related history,
memberships and identity. If removal cannot be confirmed,
the user stays disabled in **Inactive users**. Choose **Retry deletion** to
resume. Successful deletions stay in effect if another user fails. The results
list explains each failure, and affected users still on the page remain selected.

If a combined profile and membership update is rejected while saving
access, Savia restores the previous profile and tenant settings in Auth.
It saves the principal's display name only after the access change succeeds.
When a user update supplies only a first name or surname, the API preserves
the omitted part of the current display name.
Successful transfers publish an access-control update to both the source and
destination tenants so authorized subscribers can refresh membership data.
The tenant administrator's users list uses these scoped updates to refresh
its rows and active-user count. Suspending, reactivating, or deleting a user
also publishes a scoped update to the user's tenant.
After a user change finishes, an in-flight list request that started before
the change finished uses a fresh result before showing the users.
Profile and email-verification changes publish updates to the user's tenant
and the platform list, including changes made by a tenant administrator.
Tenant administrators also receive those updates in the user detail and
editor. The editor preserves unsaved changes and offers to reload the record.
Events for other users do not interrupt the current edit.
Switching records clears the previous record's notice and any queued refresh.
Leaving the user editor or switching records also cancels pending realtime
reloads and transfer verification reads for the previous user.
If the reload fails temporarily, the editor keeps the draft and the reload
action. A successful reload discards the draft if the editor stayed untouched
while it loaded. Edits made during the reload are preserved.
A pending realtime read yields when another read of the same editor has
already saved a newer result.
The reload button pauses while the editor is saving or a reload is in progress.
The user editor waits for the server to confirm changes. A rejected change
keeps the editor open with its selections and shows the error there.
Saving identity details only sends a platform access change if the platform
administrator toggle was changed. Tenant transfers use the assigned-tenant tab.
When the saved assignment changes while a transfer draft is open, Savia keeps
the selected tenant and role. Reset the draft to the saved assignment before
starting the transfer again.
If a transfer times out or its response fails to confirm the assignment, Savia
checks the saved assignment. When the destination and role match, the editor
shows that assignment as current. If Savia cannot confirm the result, it keeps
the draft and shows the verification message.
For a platform administrator, that tab shows the current assignment without
transfer controls. Turn off the administrator switch in the Platform access tab
to choose a commercial tenant and role. Saving then removes the platform role
and assigns the tenant together.
An access or verification change preserves the current name when the name
fields are untouched. Saving requires a change to an editable field.
Changing only the first name or surname sends just that field.
Existing accounts with a missing name or surname can be edited without
filling in the missing part. New accounts still require both fields.
The API trims surrounding spaces from supplied names and rejects names
consisting only of whitespace.

Tenant administrators can manage users assigned to their own tenant. The user
creation form fixes the new user's tenant to that administrator's tenant and
does not expose platform-administrator access or cross-tenant assignment.
Platform administrators can choose among multiple authorized tenants and set an
optional active user limit for an authorized commercial tenant. The user-capacity view reports
the number of active users, including tenant administrators; a blank limit is
unlimited. The API enforces the limit when creating or reactivating users, so a
client-side count never grants permission to exceed it.

When creating a user, you can assign up to 100 enabled custom roles from the
destination tenant in addition to the base role. A refresh that confirms a
selected custom role was disabled or removed clears that role and shows a
notice. Other selected roles stay in the form. The limit applies to each
user's assignments. The role catalog can list more than 100 custom roles.
When a selection reaches the limit, remove a selected role to choose another.

The data-domain catalog, creation operation, runtime routes, and `domain:<slug>`
ACL scopes have been removed. Create workspaces through tenant management.
Business-domain modules (for example the `/v1/domains` capability catalog), DNS
domains, and compatibility identifiers for external agency integrations are
unrelated to data isolation.

## Migrating existing installations

SQLite/D1 migration `0077_tenant_only_isolation.sql` and PostgreSQL migration
`0018_tenant_only_isolation.sql` convert existing workspace storage:

- `domain:platform` becomes `tenant:0`.
- `agency:<id>` becomes `tenant:<id>` without changing the numeric tenant.
- Each custom domain becomes a distinct tenant with a generated numeric ID.
- `tenant_namespace_migrations` records the old key and destination tenant as
  migration provenance. The runtime never uses it to resolve a workspace.

Apply the migration as one transaction. The native SQLite/PostgreSQL runners
already wrap migrations transactionally. The D1 REST migration runner submits
this migration and its ledger entry as one batch of separate query objects,
which preserves trigger bodies and makes failure atomic. See the
[Cloudflare D1 batch request contract](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/).
Do not manually execute the namespace conversion one statement at a time.

Preflight checks reject namespace collisions, unmapped old storage keys, and
custom-domain grants incompatible with a user's tenant membership. Legacy
platform-workspace grants to non-administrators also require explicit resolution. Resolve the
reported condition before retrying. Do not delete records or grants merely to
make the checks pass. When an existing tenant is the intended destination, an
operator can prepare an explicit `old_key`/`tenant_id` mapping in
`tenant_namespace_migrations` before running the migration; the same collision
and membership checks still apply. Back up the database and retain its matching
R2 bucket before a deployment migration.

Stored file keys are opaque references. The migration changes ownership columns
while retaining those keys, so existing R2 objects and file revisions stay
readable without renaming blobs. Authorization uses the canonical tenant row.

The admin **Keys and services → Services** tab separates platform credentials
from workspace credentials. Platform credentials are mounted and requested only
after platform-administrator permissions are confirmed; tenant administrators
see workspace services without a platform access-denied banner. Geoapify keeps
its tenant-scoped override: a saved workspace key takes precedence over
`GEOAPIFY_API_KEY`, and removing the override restores the server fallback.
Assistant configuration and its tenant overrides remain platform-admin-only.

Encrypted integration, collection-source, geocoding, webhook, and extension credentials
retain their original authenticated encryption context in a versioned ciphertext
envelope. Readers require the canonical expected context and decrypt using the
original AAD. Saving a replacement credential encrypts directly under the new
context. Migration code does not decrypt or log secrets.

PostgreSQL migration `0019_tenant_identity_projection.sql` also brings the native
identity-table projection into line with the existing SQLite tenant tables and
compatibility views. Historical migration files and checksums are preserved.

Self-hosted installations keep Request data in a separate store. Its forward
SQLite migration `0007_tenant_only_isolation.sql` and PostgreSQL migration
`0005_tenant_only_isolation.sql` convert request overlays, variables, history,
bundles, and audit ownership. During startup migration, self-hosted copies the
core migration map into that store first; conflicting maps stop initialization.
For a standalone Request database, prepare custom-domain mappings from the core
store before applying the migration. Unknown custom domains fail rather than
receiving a guessed tenant ID. The empty Request scope remains the shared
package catalog, not a tenant workspace.

Native PostgreSQL authentication also uses PostgreSQL notice triggers, allowing
email-verification and two-factor events to work during local startup checks.

On deployments with tenant domains, the OAuth callback verifies the access
grant and chooses the workspace from the current identity directory. An active
impersonation uses the target's membership. Platform administrators and accounts
without an assigned commercial workspace stay on the main site. A member with
ambiguous or invalid active memberships cannot open a workspace.

The callback binds the refresh session to the verified origin. When the browser
must change hosts, it receives a destination without an access token. The new
host renews the session before loading private data. A different host can
receive a navigation hint from a live session binding but cannot redeem its
credentials. A valid renewal checks the assignment again and moves the binding
if the tenant URL, membership or impersonation changed. The previous host
receives no new access token. An unrelated origin or an expired binding cannot
supply a destination.

Each HTTPS origin has its own HttpOnly admin refresh cookie name. The canonical
callback writes the cookie for the verified workspace origin,
using the shared canonical cookie domain so that the tenant can receive it.
Independent logins on other origins have their own cookies. Existing unsuffixed cookies remain readable until they
rotate to the origin-specific name; server-side origin validation still applies.
The origin-specific cookie takes precedence over an older unsuffixed host-only
cookie. When the API uses a different origin, cookie selection uses the
validated caller origin from the `Origin` header, falling back to the request
URL for same-origin requests without that header. Browsers can send both a host-only and parent-domain cookie with the
same name; accepting the first unsuffixed value can otherwise reject a fresh
login and clear its session even when only one tenant is used.

## Local checks

Run `bun test --isolate --timeout=90000 scripts/tenant-only-migration.test.mjs` for populated SQLite
fixtures, collision rollback, permission conflicts, credentials, and widgets.
Run the API/admin suites for workspace selection, forms, permissions and routes.

For PostgreSQL, use a dedicated test server with database creation rights and set
`SAVIA_TEST_POSTGRES_URL`; then run the self-hosted
`tenant-isolation-migration.test.ts` and `postgres-migrations.test.ts` files.
These tests create and remove isolated databases. Never point them at a shared
production server.

Logout validates its caller origin and checks the stored binding before revoking
an admin refresh session. An unsuffixed cookie belonging to another origin does
not revoke that origin's bridge or provider session or clear its shared cookies.
