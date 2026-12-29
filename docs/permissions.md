# Roles and permissions

Savia stores access roles, assignments, revisions and audit events in D1. The API authorizes every scoped request using the authenticated principal and current active membership. Browser controls and replicas never grant server access.

## Administration

Open **Roles and permissions** in the administration navigation. Select the workspace, create a role, choose its page and collection permissions, and save it. Use **Members** to assign one or several custom roles and inspect the server's effective grants. Disabling a role removes its effective grants; deleting it also removes its assignments.

Platform administrators can manage platform, independent-domain and commercial-tenant roles. Agency administrators can manage business roles only in their own active tenant. Custom role assignments do not create additional tenant memberships or grant global identity administration. Built-in roles are protected and preserve existing access.

Creating a tenant accepts either a new first administrator or an existing user. Membership is unique per user, so selecting an existing user transfers them out of their current organization instead of sharing the account. The transfer is rejected for the last active member of their organization and for platform administrators; revoke the global role first through user management.

Deleting a tenant removes its built-in and custom roles, cascading to grants and assignments. Audit events and the incremented policy revision remain. Recreating the same tenant ID seeds fresh built-in roles without restoring previous assignments or reusing an old policy revision. Migration `0057_access_tenant_lifecycle.sql` also removes policies orphaned by earlier tenant deletions.
If another operation blocks permanent deletion, the tenant dialog shows a wait
message and refreshes the tenant. You can reuse the confirmation while the name
stays the same. If the server rejects the name, the dialog clears the confirmation.

Role names use lowercase letters, numbers, underscores and hyphens, starting with a letter. Display names are free text. Saving or assigning roles requires connectivity. A concurrent policy change returns 409 rather than overwriting another administrator's changes; reopen the saved role before retrying. The editor retains an unsuccessful draft.

## Workspace options

Open **Roles and permissions**, select a commercial workspace, then open
**Workspace options**. Platform administrators and administrators of the
selected tenant can save one rule each for **Appointments**, **Pages** and
**Recordings**. Turn off the workspace switch to hide the option for everyone in
that tenant. With the switch on, leave **All roles** selected or choose the
individual roles that can open the option. A user needs one matching active
system or custom role. The role list includes the platform administrator so a
tenant can include that role explicitly in a restricted option.

The rule applies to the sidebar and private routes in the Savia admin panel,
including the organization picker for Appointments and **Save link** for Pages.
Public links, Companion clients and feature APIs continue to use their own
authorization. Existing workspaces start with all three options enabled for
all roles that already have access. The panel refreshes the rules after a save
and when the window regains focus. Apply migration
`0079_workspace_options.sql` before rolling out the API and admin panel.

## Permission semantics

Roles are additive. A custom role starts with no grants and does not subtract a built-in role's access. A field is exposed only by rules whose record predicates match that record; a matching broad rule cannot borrow fields from a different nonmatching rule.

Page reads control collection-page visibility and metadata access. Collection reads independently authorize data API access. To show a collection in the workspace, grant both its page and collection read permissions.

Native collections support read, create, update, delete, restore, import and export. Import additionally requires the corresponding create access; export intersects read and export permissions. Bulk operations authorize each requested record through the same services. Unsupported routes are denied, including schema changes and extension configuration by custom business roles. Automatic follow-up rules are not executed under custom scoped CRM policies.

Studio shows the trash for custom roles with both read and restore grants.
Reading the trash uses the normal read predicates and field projection. The
server verifies read and restore access before changing a row and returns the
restored record with its permitted fields. Deletion access is independent.

Conditions can match all rows, rows created by the authenticated user, or scalar field comparisons combined with AND/OR. Creator identity is assigned on the server and cannot be overwritten by input. Rows that predate the creator migration have no known creator and do not match an own-record rule. String ordering uses binary UTF-8 comparison. Unknown resources, fields, unsupported actions and oversized predicates are rejected.

Reads apply predicates before pagination and counting. Queries involving hidden fields are rejected; with multiple conditional read grants, sorting/filtering/searching requires a field shared by all read grants. Writes reject unauthorized supplied fields rather than silently discarding them. File access requires access to its parent record and, when attached to a field, that field.

Remote adapters and generated request pages do not advertise custom fine-grained grants. Existing tenant-shared HubSpot reads remain available through their existing guarded adapter. Existing operational command, assistant/MCP, request-page and integration permissions retain their protected legacy boundaries; custom CRM roles do not authorize those operations or expand global administration.

## Synchronization and offline access

The manifest is scoped to the authenticated user, workspace and policy revision. Cursors cannot be reused with another user, scope or revision. A changed revision requires a fresh projection. Mutation submissions carry the revision acquired from the current manifest; acknowledged mutation retries recheck the current record, not only its historical receipt.

The server records which IDs it offered each principal and revision. When a row stops matching, it sends a removal only to a principal previously offered that row. Hidden record IDs are not broadcast as removals.

Publishing a native form with presentation changes alone preserves the policy
revision. The server classifies the change during publication. The database
checks the screen identity, adjacent schema versions and matching configurations
in the same transaction. Structural publications, unverified configuration
writes and actual permission changes still invalidate scoped cursors.

Online policy changes clear old replicas and cursors before further submissions. Pending work is quarantined rather than replayed automatically. Row removals and field redactions override optimistic local copies; quarantined snapshots cannot be restored through acknowledgements, conflict resolution or discard operations. Quarantined work is excluded from normal recovery previews and remains unavailable for automatic replay.

Offline revocation is bounded by the existing twelve-hour authenticated lease; it is not instantaneous on a disconnected device. A server authorization rejection blocks local access instead of falling back to an offline session. Revocation cannot undo data already seen or copied outside the application.

Completing managed user deletion advances the directory revision in the same
database transaction that removes the principal. A user list that overlaps the
deletion retries against the updated directory. If the directory changes again,
the list returns a retryable error. The revision contains no user data.
When the managed Auth directory is configured, a credential can create a local
principal only after Auth confirms the account is still active. The creation
checks the directory revision again at write time. A request for an existing
principal can refresh its name or email only while that principal still exists
and is active.

Removing platform administration commits the commercial membership, role
removal, and revocation marker together. A previous OAuth claim or directory
response cannot grant platform access again. An explicit promotion in user
administration can restore it. Platform role grants and their required internal
membership also commit together.
If the destination becomes unavailable during a demotion, Savia restores the
Auth role and platform email scope before returning the membership conflict.
Membership removal requests leave Auth sessions intact. Use a transfer to
change a user's current commercial membership.

After an explicit platform administrator grant, the user must sign in again
with multi-factor authentication. An existing session retains its original
sign-in time when its OAuth token refreshes or is exchanged through MCP. That
session cannot use the new role. Existing bootstrap administrator grants keep
their current sign-in behavior and require MFA.
For rollout, apply migration `0075_platform_administrator_session.sql`, then
update Auth before the API so freshly issued administrator credentials include
the session time.

## Storage and rollout

Apply D1 migrations before serving the new application code:

- API database: `0055_access_control.sql` creates scoped roles, grants, assignments, revisions and audit; `0056_access_sync.sql` adds creator and synchronization delivery storage.
- Standalone CRM: `0016_access_sync.sql` adds the corresponding CRM storage. Scoped authorization also requires the API policy repository; standalone legacy usage does not enable custom roles by itself.

The migration runner can resume the known partial `0055_access_control.sql` deployment. It verifies the completed 22-statement prefix before skipping it, preserving role labels, grants, assignments and revision counters without replaying bootstrap permissions. Unexpected schema differences abort recovery. The final triggers use nested `IIF` expressions to avoid the remote D1 trigger parser confusing a `CASE` terminator with the trigger terminator.

Existing memberships receive protected role assignments. Membership changes and suspension invalidate revisions. Role/grant/assignment changes, audit writes and revision increments use a guarded D1 transaction. Stale writes fail instead of partially changing a policy.

Use the standard database backup procedure before deployment. Roll back application code only with a compatible schema; do not delete policy history or fabricate creator attribution. This implementation work does not deploy or modify production data.

Administration APIs are generated from OpenAPI route schemas; consult Scalar for request/response definitions. Audit history is retained in `access_audit` and available in the **Audit** tab.

## Permission change history

Select a workspace in **Roles and permissions**, then open **Audit**. Administrators can browse successful role saves, deletions and membership role assignments within their authorized scope. This is permission history, not a history of business-record changes or rejected requests.

Filter by action, actor ID, target ID and an inclusive date range. Dates entered in the browser use the local timezone. History loads 25 summaries per page, newest first, using a cursor rather than counting the entire history. **Refresh history** returns to the newest page. Open **View changes** to load the captured before/after values for one event; missing historical values are labeled **Not recorded**.

History requires connectivity. The API rechecks administrator access for both lists and details, binds cursors to their scope and filters, and disables HTTP caching. Changing scope or receiving an authorization rejection hides the prior history. Audit data is not persisted in the offline replica.

## Visible system roles

The tenant role catalog includes read-only system roles derived from active
identity assignments and tenant memberships, alongside editable custom roles.
The platform administrator can therefore appear even when no custom role exists.
Selecting a system role shows its source, assigned users, and resource permissions
computed by the same compatibility policy used for authorization. A tenant's
catalog does not include memberships from other tenants.

The Members tab displays inherited system roles separately from editable custom
assignments. Removing a custom assignment does not revoke authority inherited
from identity or tenant membership. This display does not create persisted roles
or grant any new access.

System-role details group grants by resource in collapsible sections, using catalog labels when available. Assigned users can be collapsed independently. Expand all and Collapse all affect resource details only. These controls change presentation, not authorization. System grants remain read-only because compatibility grants and administrative checks still derive from identity and membership; editing custom grants cannot revoke inherited administrative authority.

When creating a role, the header action changes from Create role to Save role and submits the visible form. Role identifiers normalize uppercase input to lowercase; the display name preserves its casing. Identifier rules are shown below the field. Saving retains native form validation and reports API errors without clearing the draft.

Bootstrap administrator membership synchronization is idempotent: authentication does not rewrite an unchanged membership or advance the access revision. Real membership changes still invalidate stale policy edits.

User creation includes a Tenant roles selection for enabled custom roles in the chosen tenant. The base membership role remains separate and additive: selecting custom roles does not remove its permissions. Changing the target tenant clears custom-role selections. Platform administrators use tenant:0; roles created there cannot be assigned to commercial-tenant users. Provisioning validates selected roles on the server and saves their assignments as part of the provisioning workflow.

## User impersonation

Administrators can temporarily view and act as another user within a single workspace using **View as user** (**Ver como usuario**) from the user detail screen in **Users**.

- **Who can impersonate whom:**
  - Platform administrators (`platform_admin`) can impersonate any active, non-banned tenant member who is not a `platform_admin`.
  - Tenant administrators (`tenant_admin` / `agency_admin`) can impersonate active, non-banned `operator` and `viewer` members of their own tenant. They cannot impersonate other administrators, `platform_admin` accounts, inactive/banned users, or users from another tenant.
  - Self-impersonation and nested impersonation (chaining) are always denied.
- **Session scope and lifetime:**
  - `POST /v1/identity/impersonation` creates a server-side row in `identity_impersonation_sessions` (migration `0134_identity_impersonation.sql`) and sets an `HttpOnly`, `SameSite=Lax` cookie (`savia.impersonation`) holding a random 32-byte token stored only as its SHA-256 hash.
  - Sessions last **30 minutes**, are strictly bound to the starting administrator (`actor_principal_id`), and expose only the target user's active membership for the selected `tenant_id` (`globalRoles` is always empty).
  - On deployments with tenant domains, entering the view moves the session to the target user's current hostname. Other tenant hosts and the platform console cannot serve that view. Exiting returns to the administrator's own hostname. Impersonation requires an online session and grants no offline lease. The panel rechecks the session when the view expires, including on idle tabs and when the browser restores a cached page.
  - If the cookie expires, is revoked, or either party's invariants change, the API responds with `401 IMPERSONATION_EXPIRED`, clears the cookie, and never falls back silently to administrator privileges.
- **Blocked sensitive actions:** While impersonating, the API denies impersonation chaining (`POST /v1/identity/impersonation`), personal/tenant API keys (`/v1/account/api-keys`, `/v1/tenants/:tenantId/api-keys`, `/v1/identity/api-keys`), OAuth client administration (`/v1/identity/oauth-clients`), tenant purge (`/v1/tenants/:tenantId/purge`), writes to `/v1/identity/users` or `/v1/access-control` (and `/v1/access`), and account-security Better Auth mutations (password changes, MFA, email change, account deletion, passkeys, session revocation).
- **Audit trail and exit:** Starting and ending sessions write `impersonation.started` and `impersonation.stopped` entries to `access_audit` under `tenant:<id>`. Users can exit at any time via the persistent top banner (**Exit view** / **Salir de vista**, calling `DELETE /v1/identity/impersonation`), and signing out (`POST /api/auth/admin/logout`) always terminates any active impersonation session and clears the cookie.
