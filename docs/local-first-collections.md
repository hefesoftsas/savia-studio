# Local-first collections

Owner: Savia platform. Reviewed: 2026-09-18.

## Data flow

After the first sync, the embedded CRM reads eligible collections from a scoped
Dexie/IndexedDB replica even while online. React Query caches derived results in memory; it is no longer
persisted as the data model. Record creation, editing and deletion commit the
visible record and its outbox mutation in one local transaction. The UI can finish
without waiting for HTTP. Server validation, authorization and business rules
remain authoritative; rejected edits remain visible in the synchronization panel.

Each database has six fixed stores: `records`, `collections`, `outbox`,
`syncState`, `conflicts`, and `linkSnapshots`. Collection names are data, not IndexedDB schema.
Creating a collection does not upgrade the database version. Scope includes the
API environment, principal, domain API prefix and permissions snapshot. No access
tokens are persisted by this subsystem.

Database version 3 adds an index on the existing outbox `action` field. IndexedDB
builds it for queued mutations during the upgrade and maintains it for writes
from older clients. No draft, receipt ID or record is rewritten. An ordinary
save can now check for pending multi-record forms without loading every
unrelated edit. The synchronization panel counts pending operations through
the state index and loads individual edits only for conflicts and errors.

The server manifest declares read-write, read-only or remote capability. Native
D1 collections support replicas; external connector and business adapters remain
remote until they implement a durable change feed. File upload, schema editing,
bulk operations and integrations still require connectivity. The first complete
collection download requires connectivity; an unhydrated collection is never
presented as an empty complete replica.

Studio confirms when a record was saved or moved to trash on this device and
marks the change as pending synchronization. A record created on this device
can be moved to trash before its first server confirmation. If synchronization
assigns a server version before that deletion is queued, reopen the record to
review its current version before deleting it.

For a versioned edit the table previews changes while the editor saves. After
the record and outbox entry commit together, Studio keeps the visible values
in the list and detail until their next read. Several offline edits may share
one server version. The fast update requires the original timestamp and
unchanged visible fields, so it cannot overwrite a later local edit. A failed
local transaction keeps the form open. Server rejections remain actionable
in the synchronization panel.
Restoring a record from trash requires connectivity and a server confirmation.
Synchronize or resolve pending changes to that record first. Once the server
confirms the restore, Studio refreshes the local list for that collection.
For a custom role with read and restore access, the trash is read online from
the server. Scoped replicas receive removal markers for deleted records, so
Studio does not use them to display the trash or cache its contents offline.

Bulk deletion is available for native collections when the user's role permits
deletion. Connected collections expose individual deletion or archiving when
supported by the connector and allowed by the user's permissions. For native
collections, **Select all** reads every page with the active filters before
replacing the selection. If a page fails or the results cannot be verified, the
existing selection remains available.

After a bulk deletion, Studio refreshes the collection and keeps records
without a confirmed deletion selected so they can be reviewed and retried.
The same refresh applies when the server confirms only part of a bulk write.
For large selections, Studio submits up to 200 records per request. Records
without a verified version stay selected for review. If a request is
interrupted, earlier confirmations are retained and Studio stops sending
further requests. On retry, Studio removes records from the selection when the
server confirms they are already gone.

Creating a record with uploaded files waits for the server to confirm the
creation before associating the files. Retries in the open form reuse that
creation request. Forms with staged related records can queue the bundle
locally and must synchronize it before the files are associated. If the
connection drops, keep the form open and retry when it returns.
When an upload fails, the file row shows the error and a **Retry** action.
Retrying that file preserves uploads that already finished.

## Replication and correctness

D1 triggers atomically capture record changes, including imports, bulk writes,
soft deletes, restores and hard deletes. The journal retains the latest state per
record with a monotonically increasing sequence, rather than every historical
edit. Deletion tombstones must remain until an explicit cursor reset/retention
protocol is implemented. A cursor and its downloaded records commit together.
Local pending edits are protected from incoming remote versions.

Before applying a response, Studio compares the current authorization and
policy with those that issued the request. A downloaded page must also match
the active collection, schema, capability and starting cursor. The checks and
writes share one IndexedDB transaction. A late response cannot restore data
after another tab revokes access or discard a newer session after a denial.
Edits made while a valid page is in flight keep their local values.

Studio validates catalog entries, page structure, removal IDs and cursor
progress before replacing local state. A single-record push needs the
expected ID and a positive integer version before dependent edits can advance.
An invalid acknowledgement leaves the original operation queued for replay.
The server checks a supplied policy revision even on the first page. A
workspace catalog requires both page and collection reads. Direct record
access follows the separate [collection grants](permissions.md#permission-semantics).

A presentation-only form publication updates the collection metadata in the
manifest without advancing the record journal. The browser refreshes that
metadata and keeps its cursor and queued edits. It rebuilds local sort keys
when the set of field names or relation fields changes. Reordering existing
fields leaves the keys intact.

When a pull overlaps a local form, Studio checks its parent and children
before replacing any projections. A removal or redaction quarantines the
affected mutation, including its related rows, and clears obsolete link
snapshots. The same transaction writes the other incoming records in groups
of at most 50 and advances the cursor. A storage error rolls back the entire
page. Unrelated pending edits keep their local values.

Each push reply is checked against the current outbox entry. A late success
cannot consume a rejected or quarantined operation, restore a hidden record
or dismiss a newer conflict. Accepting a readable server version remains an
explicit action. A record ID mismatch aborts the transaction.

Mutations use stable client record IDs and unique operation IDs. The server commits
its receipt in the same transaction as the mutation. Repeating a request after a
lost response returns its existing result. Version conflicts expose the server
record and require an explicit choice. Automation completion is recorded in the
receipt; a retry resumes unfinished effects using existing automation event
idempotency. There is no independent background sweep of unfinished effects.

Web Locks serialize synchronization across tabs for a scope. Browser support is
required for automatic synchronization; unsupported clients fail closed instead
of running concurrent writers. Realtime notifications wake synchronization; the
durable pull cursor, not a socket event, establishes completeness. A central
60-second watchdog repairs missed events. Retries use exponential backoff and
jitter. Local queries use IndexedDB indexes for pagination and ordering; complex
filters use scalar index ranges and set intersections/unions. Derived match IDs
and exact totals are reused across pages.

## Related form bundles

Prepared parent/detail forms save all local records, complete link snapshots and one
outbox entry atomically. The fixed `linkSnapshots` store is introduced by database
version 2; adding collections does not create additional schema versions. Bundles
use stable client IDs and replay the same receipt key after uncertain network
failures. Ordinary writes cannot overlap records in a pending bundle. Conflicts
are resolved for the complete form using fresh server records and links, including
newly linked records. Inverse links whose complete snapshot is unknown remain
unavailable offline until synchronized. See [related record editing](related-record-editing.md)
for preparation requirements and limits.

The enqueue transaction reads the collection definition and hydration state
once per collection. It checks ordinary edits by collection and record ID,
including removed links, and checks every queued bundle for shared members.
Enqueue and acknowledgement write at most 50 records per batch within one
transaction and advance each affected collection revision once. Acknowledgement
checks current write access again and validates the complete receipt. A failure
in any batch rolls back the transaction before observers can receive a receipt.

## Offline access and recovery

A successful online session provisions a twelve-hour offline identity/permission
lease. First login requires connectivity. Explicit logout invalidates the lease.
An online verification already in progress cannot restore a lease after logout
in the same tab or another tab sharing that browser profile. A successful new
verification can provision a new lease.
An explicit server authentication rejection does not fall back to cached access.
Replication authorization failures hide the replica and stop retries, preserving
pending work for recovery. Offline devices cannot learn a revocation until they
reconnect or the lease expires.

### Reopen a prepared record list

Open the collection online first and wait for **Datos locales disponibles**.
On a shared Admin host, a tenant administrator can then reload a direct link
such as `/#/studio?tenantId=42&object=projects&view=records` while disconnected.
The service worker must have finished caching the application. Simple
native forms can open on their first offline visit, including create and
edit screens configured to open as full pages. Forms with
explicit collection relationships still need current relationship definitions.

This recovery requires the same user, API environment, permissions, explicit
tenant administrator membership and a complete, authorized native replica.
The lease keeps only the eligible tenant IDs confirmed by the workspace
catalog. Its deadline cannot be extended by reading cached data or renewing
identity alone. A newer catalog denial or removal invalidates the grant.
An open workspace checks the offline identity and permissions again before
serving a disconnected request. A workspace reopened from a direct link also
rechecks its tenant grant. If another tab changes the account or reduces the
same user's permissions, the old workspace blocks new offline reads and edits.
Studio checks the catalog again when connectivity returns. The offline grant
never fills the tenant selector, bypasses dedicated-host verification or
supplies custom role grants. A first visit, an expired lease, an unprepared
collection, platform tools and external data still require connectivity.

When disconnected, Admin shows the available sidebar layout and defers
server preferences, attachment metadata and follow controls. Documents
without cached metadata show a connection notice. Background synchronization waits
for connectivity and resumes under the workspace lock. The normal watchdog
remains active. Explicit failures, including rejected edits and storage
capacity errors, remain visible.

The [browser checks](guides/record-read-performance.md#local-replica-measurements)
exercise an offline edit, reload, repeated delivery after a lost
acknowledgement and denial on a later visit.

The synchronization panel shows preparation, pending writes and conflicts.
Conflicts can accept the server version or retry local changes. Rejected writes
can be retried or discarded; pending problems can be exported. Logout closes
active replicas and removes clean scoped databases. Databases with unsent work
are retained but cannot be reopened through the app without the matching session.
The retired preference outbox is never replayed into the new record protocol.

Browser storage remains subject to quota, private-mode restrictions and eviction.
Local transactions must succeed before reporting a local save. This is not a
backup for unsynchronized work. A full initial replica can be expensive for large
catalogs; measure record count, bytes and sync traffic before enabling very large
workspaces. Receipts and tombstones currently have no automatic retention policy;
do not delete them ad hoc because that breaks replay safety.

## Deployment and validation

Apply core migration `0139_studio_presentation_publication.sql` for D1 or
PostgreSQL before rolling out the new server. It keeps the permission revision
stable for verified presentation changes. Older publishers and unverified
configuration updates still invalidate the revision. Standalone Studio does
not install the core access trigger.

Apply `0140_studio_workflow_publication.sql` next for core D1 or PostgreSQL.
Standalone Studio uses `0084_studio_workflow_publication.sql`. These changes
keep schema rewrites out of native workflow update triggers. They do not
remove earlier events or backfill records. See the
[publication review](guides/studio-reliability.md#review-a-publication).

Core deployments also need `0141_savia_flows_recovery.sql` before enabling
the [collection diagnostics and reviewed recovery](guides/savia-flows.md#collection-delivery-diagnostics).
Apply migrations before the corresponding server release and deploy the
Flows recovery endpoint before exposing the operator action in Admin.

Apply `packages/db/migrations/0053_local_sync.sql` before deploying the API, and
`packages/studio-server/migrations/0015_local_sync.sql` for standalone Studio databases.
Deploy the server protocol before the new admin. Historical offline policy tables
are retained for migration compatibility, but their API, management screen and
query-cache implementation are retired.

The service worker precaches the scripts and styles required to open Admin and
the offline CRM record routes. Optional editors and other routes cache their
assets on use. API responses are never stored in the
service-worker cache. Existing open tabs need the new application version before
they use this protocol.

Tests cover real SQLite/D1 journal and receipt behavior, IndexedDB transactions,
reopening, dirty-row protection, conflicts, revoked access, derived queries and
10,000-record ordering. A browser smoke test also reopened a real 10,000-record IndexedDB replica and
confirmed that a pending local edit survived page reload; a sorted page query took
84.5 ms on that development machine. Production latency, quota and external adapter behavior
must be measured separately; unit test timings are not device benchmarks.

## Table responsiveness and lazy loading

Record lists keep bounded pages (25 by default, at most 200). Empty search and
empty filter constraints use indexed count/page reads instead of scanning each
record. Compound equality, range, membership and empty predicates resolve from
existing field indexes. Field substring predicates inspect scalar index keys.
An unrestricted text search reads documents in batches of 256. Subsequent
pages can reuse the matching IDs and total. If a filter or a pipeline stage
leaves at most 256 candidates in a collection of more than 512 rows, and
those candidates represent less than one sixteenth of the collection, only
those candidates need a text check. Field searches inspect their persisted
keys so that a legacy record without a key behaves the same as in the full
index scan. This also applies to longer search terms entered while typing.
The first broad search can still take time proportional to collection size.
Search keystrokes are coalesced for 180 ms while the input remains editable.

Pages above 20 records virtualize rows with TanStack Virtual, a bounded viewport,
measured row heights, and six overscan rows. Small pages keep native rows. Column
widths stay fixed during vertical scrolling. Focus is pinned by record identity,
and row actions, selection, sorting and page controls retain their existing
semantics. This is row virtualization; columns are not virtualized.

Lists preserve their latest successful page during query transitions and transient
errors, label stale results and disable their actions until the requested results
arrive. An explicit permission rejection or query reset/removal clears retained
rows. Background replication does not replace a populated table with a skeleton.
Committed IndexedDB key ranges drive refreshes for changed collections, including
same-count edits and other database connections. Unchanged sync heartbeats and
outbox-only status changes do not refresh record queries.

A recent sync can skip a pull only when the manifest does not report a sequence
or the saved cursor already covers that sequence. A newer server sequence
triggers a pull from the saved cursor even within the recent-sync window.

When Studio needs to bootstrap and already has a complete replica of a native
list, it waits for the server manifest to confirm the principal, policy, and
collection availability. It can then render the local rows while schema
bootstrap and incremental pulls finish. If the new manifest invalidates the
projection, Studio discards the retained workspace queries before opening
the list from the server. If the manifest endpoint is unavailable, Studio
continues through its existing offline bootstrap path.

Studio administration, screen/menu editors and form configuration panels load on
first use. The production service worker precaches list/detail/create-edit static
dependency closures; optional studio panels and icon catalogs remain on demand.
An optional editor needs one online visit before it is available offline.

To reproduce browser measurements, run the admin development server and open
`/tools/local-performance.html`. The fixture uses an isolated IndexedDB database
with 10,000 synthetic records, queries pages of 200, and compares the shared full
and virtual tables. It reports query time, aggregate React render time and time
through two animation frames separately. Reload after changing source files;
HMR and concurrent builds invalidate timing comparisons. Development results are
diagnostics, not production INP or a low-end-device benchmark.

A development-browser sample with 200 rows mounted 200 native rows versus 14
virtual rows. Aggregate React render time was 79.7 ms versus 15.1 ms; these
measurements are illustrative and vary by machine. Deferred panels reduce the
initial JavaScript path, while precaching operational screens increases the
offline cache footprint; lazy loading does not imply a smaller total download.

## Filter cache and pagination

Each open database shares an eight-entry memory cache across filtered IDs,
collection ordering, incoming links and summaries. It retains at most 100,000
IDs in total, including at most 50,000 in any one shared ordering. A summary
can have at most 128 groups and 16,384 characters of string labels to enter
the cache. Cached summary rows are copied on read and write. Closing the
database releases the cache. It never stores complete documents.

Ordinary pagination reads documents only for the requested page. When
filtered records or incoming links fit on the first page, Studio compares
their persisted index keys directly. This preserves the ID tie-breaker
and skips legacy rows without that sort key. Larger results and later
pages use the ordered index.

Extending a text search can recheck the previous result when at most
256 records matched and the fields, filters, ordering and data revision
are unchanged. Initial unrestricted searches read the primary store in
batches of 256. Field searches and summaries normally walk scalar index
keys. For more than 512 keys the reader can process repeated values in
groups of up to 4,096 IDs, then switch to the cursor after four small or
skipped ranges.

On collections with more than 512 records a text summary with up to 256
matches can read those records directly. It sums their stored scalar keys
in ascending ID order within each group to preserve rounding. The summary
can refine its own match set while the table is still loading. Summary
IDs never dictate table order. The same cache limits and revision checks
apply to both readers.

New writes index membership in active array relationships using the existing
multi-entry index. Membership keys are limited to 16 entries per relationship
and 256 characters per ID. Larger arrays carry a marker and are checked
against the original document. The first key also signals coverage for
short arrays. If old rows lack keys or a literal string resembles an array,
Studio falls back to checking candidates. Existing replicas need no rebuild.

Every record-changing store transaction also updates `syncState.dataRevision`.
Queries read that revision, the pull cursor, pending mutation IDs and the page
in one readonly transaction. Cursor/outbox identity also detects older clients
that write without advancing the new revision. Delayed cross-tab notifications
do not determine cache correctness. Mutation
notifications additionally evict affected collections. Empty sync heartbeats
leave the revision unchanged. Legacy replicas acquire their first revision on
the next pull.

Hydrated native collections paginate locally with zero list HTTP calls.
While the first snapshot is incomplete, an online list, summary or record read
can use the authorized API with HTTP caching disabled. This requires an empty
workspace outbox and no authorization block. The requested page is independent
of the background download. It never marks the replica complete or replaces
pending changes. Writes and offline reads retain the provisioning checks.

Foreground provisioning coalesces requests for the same collection, preempts an unrelated
background pass in the same coordinator, and downloads the requested collection
before resuming background work. It still needs that collection's complete first
snapshot. Another tab's Web Lock and explicit full manual synchronization may
still delay it. Provisioning waits for in-flight pushes before taking priority
at the next pull boundary.

Remote collections continue to paginate through their backend. Native D1 listing
uses one batch for count and page, preserving a consistent transaction and
avoiding a serial roundtrip. It still uses `LIMIT/OFFSET`; deep remote pages and
custom JSON-field sorts can remain expensive. An optional domain-provider query
hook can load all rows before filtering, but the built-in provider does not enable
that hook. Pushing its arbitrary filters/sorts down requires an adapter contract
with equivalent semantics, rather than silently changing results.

The developer benchmark also provides compound-filter, next-page, unrestricted
text and former full-scan comparisons. Reload between source changes, prepare
the fixture after a protocol upgrade, and measure without a concurrent build.

A development-browser sample over 10,000 synthetic records (200-row pages)
measured the former compound-filter scan at 283.9 ms, the indexed first query at
163.5 ms, and the cached next page at 22.6 ms. These are illustrative local timings,
not production latency guarantees. Unrestricted first-time text search still does
work proportional to the collection; its result is reused for later pages.

## Scoped permissions

Each scoped pull checks row visibility and projects the allowed fields. The
server tracks the visible IDs and checks prior deliveries for hidden or deleted
IDs in one transaction per nonempty page. It verifies the permission revision
inside that transaction. Replaying a page preserves journal order and produces
removals only for IDs previously offered to that principal in the same scope,
revision and collection.

See [Roles and permissions](permissions.md) for policy revision binding, creator attribution, row removals, field redaction and quarantine behavior. Policy changes require clearing old projections before replay. An acknowledged mutation is reauthorized against the current record before its response is returned. The existing offline lease still bounds disconnected access.

## Application updates and retired assets

The private bootstrap registers the service worker before loading the application modules. Vite inlines the [boot splash](app-icons.md) in `index.html`. React keeps the same centered mark and loading bar while application modules load and authentication completes. Returning to a visible tab or reconnecting checks for a new worker, at most once per minute and without polling. A replacement controller shows an update notice; it never reloads an open form automatically.

If a deployment removes an old lazy-loaded JavaScript or stylesheet asset, both the boot boundary and the administrative error boundary offer **Actualizar y recargar** instead of retrying the same rejected module import. This recovery code is part of the statically imported boot shell. On explicit confirmation it checks the worker script without the HTTP cache, waits for the replacement worker to activate, then reloads the complete document so module failures are no longer cached in memory. While the update installs, the button is disabled and shows a spinner next to **Buscando la nueva versión…**. Offline, failed pre-update checks or a deployment not yet propagated remain retryable; a stalled or failed install after the server already answered removes the worker registration and reloads from the network instead of stranding the user. If the update check leaves only the existing active worker, recovery also removes its registration so the next navigation does not repeat the same obsolete shell. Worker checks and activation have a 30-second deadline; removing a stale registration adds at most 5 seconds. Failed or stalled removal shows a retryable error and enables the button again instead of hanging or reloading the broken shell. Replicas, pending synchronization, caches and credentials are preserved, with no automatic reload loop.

Recovery never clears IndexedDB, pending mutation queues, caches or credentials. A full reload still discards form edits that have not been saved locally, so the interface explains that before confirmation. Public form visitors neither register nor update the administrative worker; their recovery only reloads their document. Browsers without service workers also use a normal document reload.

Clients already running a version from before this recovery mechanism may require one complete reload to receive it. Subsequent deployments expose the update and recovery controls in the running application.

## Synchronization visibility and recovery

The collection workspace keeps the pending-change count visible while disconnected and shows activity while its coordinator holds the synchronization lock. A persisted **Última comprobación** timestamp records the last successful full workspace pass, survives reopening the app and is shared across tabs. It does not mean every edit was accepted: rejected edits and conflicts remain separately visible. Collection-only provisioning and failed or cancelled passes do not advance this timestamp.

Transient synchronization failures now appear in the status bar while the existing bounded automatic backoff continues. **Reintentar sincronización** requests one full pass using the same durable mutation IDs; it never clears the outbox or schedules an extra pass after success. The manual button is disabled while offline or while this workspace is synchronizing. Storage-capacity and authorization failures keep their existing stop/recovery rules. Quarantined edits remain preserved but are excluded from visible pending/problem counts and recovery exports.

The status view reports local storage read failures instead of silently presenting stale success, and ignores stale asynchronous snapshots after newer updates. Activity reflects this tab's coordinator; committed queue changes and the last full-check timestamp are observed across tabs. Synchronization runs while the collection workspace is open, not as an operating-system background service.

## Plugin editor opt-in

Upgraded Workbench ports use `savia.localRecords` for list/detail reads and ordinary
form saves. Legacy plugin collection methods still require a backend acknowledgement.
The host routes the opt-in through this same workspace transport; no additional
replica or outbox is created. Receipts expose the mutation ID from the transaction
that persisted both the document and queued operation.

An offline save closes the form only after local persistence and reports
“Saved on this device. Pending synchronization.” The workspace sync indicator is
the current authority for pending work and conflicts. Scoped replica notifications
refresh lists while leaving active drafts untouched. Payments obtain a fresh server
record and remain online operations. Reusable editor code must already have loaded
in the current authorized page; preparation is not an offline application installer.

## Responsiveness during initial replication

The coordinator drains queued writes for eligible collections before starting
long pulls. A newly committed edit can interrupt a background pull and request
another pass under the workspace Web Lock. The pass resumes from the committed
cursor. It does not interrupt an in-flight push to prioritize a later edit.

Each record read checks the collection definition and hydration together.
Hydrated reads skip the queue count. Only a cold online read can use the
first-page shortcut, and the same snapshot must show that the outbox is
empty and the workspace is not blocked. A draft in another collection
can belong to the same related form. After a foreground sync, the reader
checks the updated definition and readiness again before using local data.

On a new replica, a list can already show the first server page when
the catalog arrives. Studio publishes the definitions immediately. The
first catalog alone does not repeat that page request for a collection
with no sync state or changed records. Finishing the first pull refreshes
the list even if the result is empty. Record changes, later catalog
updates, removals and access denials still reach subscribers.

On an online reopen, Studio verifies the principal and policy, refreshes
the manifest and checks the selected replica before displaying cached rows.
The same pass continues with queued edits and downloads. When the paired
bootstrap explicitly confirms the catalog was unchanged, that pass also
covers the bootstrap. A cold replica normally needs the follow-up check.
It can skip it only when the same server signal accompanies a full sync
that started and completed during that request. The check is local to the
active coordinator. It cannot use a timestamp persisted by another tab.
An older server, a seed-capable bootstrap, a stopped coordinator or a sync
error keeps the normal follow-up. Queued edits trigger their own wake-up.

A pull page checks redactions and removals for overlapping edits before
writing all unprotected rows in bulk. The overlap check includes members
of related-record bundles, even when the parent belongs to another collection.
Index updates and the cursor commit in the same transaction. The list can
show its first authorized page while replication
continues. Partial snapshot batches avoid repeated list refreshes while
permissions, local edits and completed snapshots still trigger updates.

Local creates and edits check collection access, hydration, the existing
record and field validation in the same IndexedDB transaction as the
record, outbox entry and revision update. If a collection is missing or
cold, the transaction ends before synchronization starts. The next attempt
checks the current manifest and readiness again. Remote writes retain
their post-success sync request. Deletes still check draft versions when
the mutation is persisted.

The [NAS browser checks](guides/spa-build-performance.md#follow-up-on-the-isolated-nas)
exercise a failed outbox write and a successful retry during replication.
