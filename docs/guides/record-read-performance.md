# Record read performance

Studio preserves exact record totals and existing search results while reducing
repeated scans on D1 and PostgreSQL. Both backends maintain whole-collection
counts and configured summaries transactionally and support configured JSON
indexes. The revision cache and FTS5 candidate index remain SQLite/D1-specific.

## Installed extension visibility

Studio loads collection ownership metadata for the installed version in the
current tenant. Only a missing version triggers comparison of historical
versions for that extension. An exact match with null metadata remains an
exact match. An enabled owner still takes precedence over disabled owners.
The unrestricted catalog reads the menu and plugin navigation concurrently
using the same visible collection names.

The local D1 regression fixture in `catalog-counts.test.ts` includes four
installations, 80 extra historical versions, a missing version and a
conflicting artifact in another tenant. Across the extension queries alone,
D1 reported 91 rows read before and 17 after. Returned rows fell from 91 to
5 and serialized result arrays from 363,011 to 17,021 bytes with 4 KiB of
padding per non-null configuration. These are synthetic query measurements.
They exclude SQL transport overhead, the solution query and UI rendering.

## Studio navigation and editing

Studio resolves the identity once per access scope while reading the tenant
catalog. It loads list code during startup and detail code in parallel with
the authorized record read. A slow read leaves the table visible and offers
a cancel action. When an authorized cached detail is available, a temporary
refresh failure offers a retry inside that detail. Access denial, missing
records and unavailable connections still remove invalid data.

On an online first visit, Studio can display a scoped API page, summary or
record before the IndexedDB replica finishes loading. Background pulls still
populate the replica. Remote reads bypass the HTTP cache. Offline requests,
blocked authorization and pending workspace edits keep the existing sync
path. A queued bundle can affect more than one collection. Once hydrated,
the replica continues to serve reads locally. Writes still require the normal
local synchronization safeguards.

Opening a full-page editor from a table keeps that collection's list in
memory with its effects suspended. Returning restores the search, selection
and table viewport. Opening an editor directly does not fetch a hidden list.
Changing the page, sort, page size or filter resets the vertical table offset.
Existing row virtualization remains in place.

For a native, versioned edit the table previews changed fields already present
on the matching row. The pending draft never changes cached read results.
Rejection removes the preview and keeps the draft editable. A confirmed
new version updates matching cached rows without adding fields or overriding
a newer result. Background refresh reconciles membership, order and totals.
New records, related bundles and external sources retain their own write
protocols. Link writes still finish before success, while refreshing relation
queries can continue after the form closes.

The Activity tab reads its history on demand. Focusing a native relationship
tab or hovering over it for 100 ms can fetch its first 20 rows. The tab shares
that request and reuses a fresh first page for three seconds. Session changes,
paused reads, data saver and slow connections suppress speculative reads.
Overlapping realtime hints refresh each matching query once per batch.

### Reproduce local interaction timings

From the repository root, run

```sh
SAVIA_MEASURE_NAVIGATION=1 pnpm --filter @savia/admin exec vitest run src/features/studio-engine/test/record-navigation.test.tsx
```

The test exercises Studio with a simulated transport and a deliberately held
record response. It reports milliseconds from click to pending DOM feedback
and from the editor's back button to the restored row. Compare repeated runs
against 50 ms and 100 ms respectively. These timings include test harness
overhead and exclude browser painting and production network latency.
For deployment verification, record the same actions with the browser
Performance panel on a representative tenant. Inspect interaction-to-paint
durations, filmstrip continuity and network requests on cold and warm visits.
Confirm the saved row after refresh and retry a rejected edit.

## Pages and totals

D1 keeps active/trash counts and a monotonically increasing revision for each
tenant and collection. SQL triggers update these values in the same transaction
as record inserts, updates and deletes, including moves between collections or
tenants. Unfiltered whole-collection reads use these counts. Restricted row
policies and filtered queries use their actual predicates; a tenant-wide count
is never substituted for a restricted count.

Page queries select IDs before fetching JSON payloads. Numeric page jumps remain
supported. Local and linked collection lists return HTTP 422 when the requested
row position exceeds JavaScript's safe integer range. Timestamp and ID sorts
additionally return `nextCursor`; supplying it
seeks from the last record instead of discarding earlier pages. Tokens are bound
to the tenant, collection, sort, filters and page size; all normal authorization
predicates still apply. Cursors convey position, not access rights. Records with
equal timestamps use ID as a stable tie-breaker; timestamp cursors use two bounded
index seeks so a large imported group with the same date is not rescanned. Concurrent edits can move rows
between pages; this is not a multi-request snapshot.

The main app uses these cursors for subsequent pages when available and falls
back to numbered pages if a token is no longer valid. Only short-lived navigation
hints are kept in memory, bounded to 128 positions per transport and cleared on
identity/session changes. Records are not persisted in browser storage.

## Repeated expensive reads

Filtered/dynamic-sort pages, pages with row-level policies and grouped summaries
use a D1-backed cache keyed by
tenant, collection, record revision and the query's SQL, bindings and policy
context. Any record mutation invalidates the old revision immediately. A read
computed concurrently with a write cannot be admitted under the newer revision.
Counts and page rows are still read in one batch on cache misses.

The cache retains at most 64 entries per collection, limits a payload to 512 KiB,
and expires entries after one minute. Expiry controls retention, not permission
to serve stale data: every hit checks the current record revision. Large results
bypass admission. Cold JSON sorts, arbitrary filters and grouped summaries can
still scan a collection; this cache primarily benefits repeated reads between
mutations and does not replace every possible domain-specific index or summary.

## Substring search

A trigger-maintained FTS5 trigram index narrows D1 search candidates. The existing
escaped `LIKE` predicate remains the final check, so token search does not replace
substring search and field-specific searches still validate the requested fields.
Short or unsupported search strings fall back to the original scan. Tenant,
collection, trash and row-permission predicates continue to constrain results.

Both migrations backfill existing data. The search projection and its index add
storage and write work; measure this tradeoff with the mixed workload before
estimating capacity. Migration time on an already large cloud database needs
its own validation against D1 execution limits.

## Verification

Use [the isolated local stress runner](d1-local-stress.md) for volume and concurrent
reads/writes. Compare first uncached requests as well as repeated requests; an
aggregate cache hit is not evidence that an arbitrary cold aggregation became
constant-time. Keep local timings separate from Cloudflare capacity estimates.

## Opt-in cold-read acceleration

A local collection can declare `config.performance` with up to four indexes
and four maintained summaries. These settings are explicit: the engine does
not create indexes for every field or infer them on the request path.

```json
{
  "indexes": [
    { "fields": ["name"], "order": "ASC" },
    { "fields": ["stage", "updated_at"], "order": "DESC" }
  ],
  "summaries": [{ "group": "stage", "amountField": "amount" }]
}
```

The first index supports name ordering. The second supports an exact stage
filter followed by newest-first ordering. Indexes are scoped to the tenant,
collection and active rows; they do not duplicate index entries for unrelated
collections. Index names are deterministic hashes, and field expressions match
the query dialect. Publishing creates or retires indexes within the metadata
transaction. Collection deletion removes its indexes and summaries.

Administrators can change performance settings independently of the schema
through the generated OpenAPI operation `configure_record_performance`.
It requires the current collection version and updates metadata, selected
indexes and summary backfills atomically without rewriting record payloads.
Building an index or initial summary still reads existing records: configure a
large remote collection separately and validate D1 execution limits before
rollout. Regular reads never perform schema changes or backfills.

Configured indexed sorts support typed cursors, including numeric values,
nulls, and repeated values. The ID breaks ties. If the encoded cursor would
exceed the API limit, the page can still be followed using its page number.
Unconfigured sorts and random
page jumps retain the existing behavior. Indexes can accelerate matching
filters, but an exact count over an arbitrary combination can still require
scanning the matching index range.

A maintained summary stores active count and optional numeric sum for each
group. Inserts, updates, trash, restore, moves and deletes change only the
impacted groups in the same database transaction. A single exact equality
filter on a configured grouping field can reuse its count in the page batch.
The summary endpoint uses the maintained result only for its configured group
and amount field without extra filters/search/trash, and only when the row
policy grants the whole collection. Restricted row policies always execute
their own predicates. Field permissions still apply to all queries.

Choose low-cardinality grouping fields such as status. High-cardinality fields
create more summary rows. Sums retain SQLite REAL arithmetic, including its
floating-point precision limits; this is not an exact-decimal accounting
ledger. Repeated reads do not depend on the revision cache for the accelerated
page/count/summary paths. Arbitrary filters, unsupported orders, and restricted
row summaries can still use the existing cache and query fallback.

PostgreSQL uses native btree expression indexes with separate type-rank, numeric
and text keys, preserving mixed JSON ordering and stable cursor ties. Decimal
sort keys and range filters use the same precision across PostgreSQL sessions.
PostgreSQL triggers maintain counts and summaries in the same transaction as writes.
Configuration/backfill locks record writes while publishing the new definitions;
normal reads never build indexes or summaries. Configuration on a large table
therefore needs a maintenance window. Whole-collection counters serialize writes
to the same collection; measure concurrent writes as well as read improvements.

PostgreSQL initialization installs configured indexes that were previously
inactive and rebuilds configured JSON indexes after the sort-key migration.
Compact sort-key functions allow indexes on up to three JSON fields without
expanding the expression stored in the PostgreSQL catalog. PostgreSQL also
limits the size of each B-tree entry. If a write or index publication returns
`PERFORMANCE_INDEX_ENTRY_TOO_LARGE`, shorten the indexed values or remove the
performance index before retrying. The failed operation leaves the existing
records and index configuration intact.

The SQLite importer skips source derived tables, rebuilds native counts
and summaries from imported records/metadata, and creates configured indexes
before committing. Authentication and record payloads are not rewritten for this
acceleration. PostgreSQL still executes unconfigured or permission-restricted
queries directly, without the D1 revision cache or FTS5 index.

Validate with `STRESS_PERFORMANCE=1 STRESS_COLD=1` in the local stress runner.
Add `STRESS_MIXED=1 STRESS_MIXED_SAME_COLLECTION=1` to interleave matching reads
and real writes on the same collection, then compare maintained summaries
against direct SQL. Report uncached latency, rows read, writes, and database
size rather than treating a warm cache hit as evidence of a faster query.

### Deep numbered pages on SQLite

With full read access to an active collection and no filters, a descending
creation or update timestamp query at an offset of at least 1,000 reads the
maintained count in the same SQL snapshot. The query walks the nearer end
of the index and the record join restores display order. Both timestamp
and ID order reverse together. Cursor navigation remains preferable for
sequential browsing. Trash, restricted policies, searches, custom sorts and
filtered queries keep their existing selection paths.

Local Miniflare comparison with 90 migrations and 125,000 synthetic contacts
(100,000 active), 12 samples per concurrency level, jumping to 90% of the list:

| Concurrent clients | Previous p95 | Updated p95 | Previous rows read | Updated rows read |
| ------------------ | -----------: | ----------: | -----------------: | ----------------: |
| 1                  |      12.8 ms |      5.1 ms |             90,054 |            10,082 |
| 4                  |      39.9 ms |     14.8 ms |             90,054 |            10,082 |

The cursor case read 106 rows. Mixed reads and writes on the same collection
passed integrity checks. These are local database measurements. They exclude
browser rendering, transport and hosted D1 latency. Repeat on both revisions
with separate output directories.

```sh
STRESS_SIZES=125000 STRESS_CONCURRENCY=1,4 STRESS_SAMPLES=12 STRESS_CURSOR=1 \
STRESS_MIXED_SAME_COLLECTION=1 STRESS_MIXED=1 STRESS_MIXED_SAMPLES=20 \
STRESS_OUTPUT=.wrangler/d1-stress/reports/current node scripts/d1-stress/run.mjs
```

## Browser coverage

The [isolated NAS checks](spa-build-performance.md#follow-up-on-the-isolated-nas)
measure the first authorized contacts page, navigation back to that page and
scrolling within a loaded page on a 100,000-record collection. The browser
can render the first page before the replica finishes. These timings do not
measure a complete offline copy or a traversal of all 100,000 rows.

## Schema initialization on entry

Studio skips the object existence query when no seed objects are configured.
It now checks the schema history primary key before serializing a definition
for the current object version. The lookup includes tenant, object name and
version. The insertion still handles concurrent conflicts. Existing snapshots
stay immutable and new versions are filled on entry.

The local SQLite 3.54.1 test used the initial Studio migration tables in
memory, 20 text fields per object and a distinct configuration per object.
All versions already existed. Each size used two warm-up pairs followed by
40 alternating pairs of the old and new insert statements. Timing excludes
the object existence check, network and application runtime.

| Collections | Previous median / p95 (ms) | Updated median / p95 (ms) |
| ----------- | -------------------------: | ------------------------: |
| 100         |              0.261 / 0.267 |             0.022 / 0.022 |
| 1,000       |              2.590 / 2.685 |             0.245 / 0.250 |

The query plan used the covering primary key index for history. Local D1
tests exercise missing versions, repeated initialization and two tenants
with the same object name. The latency figures are SQLite observations.
Hosted D1 and PostgreSQL were not benchmarked.

## Unchanged workspace synchronization

The coordinator checks authorization and refreshes the manifest before
examining pending edits. If the ordered outbox scan for bundles is empty,
the same pass can skip per-collection mutation lookups. A new commit still
wakes the coordinator and interrupts background downloads at a read
boundary. A non-empty queue retains the original per-collection reads
after bundle processing, including dependent edits and conflict handling.

Under the workspace lock, a pass over multiple local collections reads the
sync states together to identify current replicas. Pulls still read the
latest cursor before each page. A partial replica needs a pull even when
its cursor matches the manifest. Single-collection refreshes retain the
indexed lookup. No record bodies are read to decide which replicas to skip.

A network-isolated local Chromium comparison used 20 alternating samples
per version after five warmups, with 20 fields per collection, hydrated
replicas at sequence 42 and no edits. The synthetic manifest response was
included. The test rejects unexpected network calls, including any pull.

| Collections | Median before (ms) | Median after (ms) |
| ----------: | -----------------: | ----------------: |
|           1 |               0.45 |              0.40 |
|         100 |              11.85 |              1.80 |
|         500 |              58.60 |              7.85 |

For each revision, build an esbuild browser IIFE exporting `openLocalStore`
from `store.ts` and `syncOnce` from `sync.ts` in Admin's `src/local-data`.
Set the global names to `oldStore` and `newStore` respectively and run
`node scripts/navigation-perf/measure-local-writes.mjs before.js after.js --sync`.
These timings measure a complete unchanged synchronization pass in local
IndexedDB. They do not estimate initial downloads or route rendering.
