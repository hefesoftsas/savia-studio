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
Unrestricted substring searches inspect documents in batches of 256 on the first
query; subsequent pages reuse the ordered matching IDs and exact total. Neither
substring matching nor a first broad filter is constant time. Search keystrokes are coalesced for
180 ms while the input remains immediately editable.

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

Each open database retains at most eight filtered ID lists and 100,000 IDs in
aggregate. Records themselves are fetched only for the requested page (except
initial unrestricted text-search batches). Larger result sets are not cached.
Every record-changing store transaction also updates `syncState.dataRevision`.
Queries read that revision, the pull cursor, pending mutation IDs and the page
in one readonly transaction. Cursor/outbox identity also detects older clients
that write without advancing the new revision. Delayed cross-tab notifications
do not determine cache correctness. Mutation
notifications additionally evict affected collections; empty sync heartbeats do
not change the revision. Legacy replicas acquire their first revision on the next
pull. Summaries aggregate scalar group/amount index keys without loading records.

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
still delay it. Aborted pushes retain their idempotency keys.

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

See [Roles and permissions](permissions.md) for policy revision binding, creator attribution, row removals, field redaction and quarantine behavior. Policy changes require clearing old projections before replay. An acknowledged mutation is reauthorized against the current record before its response is returned. The existing offline lease still bounds disconnected access.

## Application updates and retired assets

The private bootstrap registers the service worker before loading the application modules. Cold start shows a branded splash (logo with a rotating ring) from first paint: a static version is inlined in `index.html` and React takes over with the same `PwaSplash` while the lazy application modules load, including as the admin loading page during the auth check, so opening the app shows a single continuous visual. Returning to a visible tab or reconnecting checks for a new worker, at most once per minute and without polling. A replacement controller shows an update notice; it never reloads an open form automatically.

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

A pull page can write records in bulk when it has no removals and none
of its rows overlap pending edits. The overlap check includes members of
related-record bundles, even when the parent belongs to another collection.
Other pages retain per-record redaction and quarantine checks. Index
updates and the cursor commit in the same transaction. The list can show its first authorized page while replication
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
