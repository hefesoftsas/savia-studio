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
catalog. The route and embedded Studio engine keep local loading placeholders
until each import resolves. They mount without an additional Suspense retry.
Studio loads list code during startup and detail code in parallel with
the authorized record read. A slow read leaves the table visible and offers
a cancel action. The detail dialog keeps that action available while its
module loads. The dialog and editor render as soon as their imports finish,
including when the service worker supplies the code offline. When an
authorized cached detail is available, a temporary refresh failure offers
a retry inside that detail. Access denial, missing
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
a newer result. A durable local receipt can update the same server version
when the original timestamp and projected values still match. Background
refresh reconciles membership, order and totals.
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

## Local replica measurements

Studio reads the record, manifest, synchronization state and related rows
in one IndexedDB snapshot. For incoming links it looks up scalar keys and
bounded array membership keys. It compares the number of array candidates
with the number of coverage markers. Mixed or legacy data uses the exact
fallback, which also checks literal strings that resemble JSON. Oversized
arrays are checked against the original document. When more than 512
candidates need checking and account for over a third of the collection,
Studio reads the primary store in batches of 256. Later pages reuse ordered
IDs until the revision, cursor or pending mutation IDs change. Outgoing
links load at most 20 target rows at a time and stop when the page fills.
See [cache limits](../local-first-collections.md#filter-cache-and-pagination)
for the search and summary limits.

### Check the offline workflow

With dependencies and a Playwright Chromium browser installed, run the
following from the repository root. If Playwright is outside the root
module path, set `SAVIA_PLAYWRIGHT_PATH` to its package directory.

```sh
fixture="$(mktemp -d)"
SAVIA_ADMIN_IGNORE_ENV_FILES=true SAVIA_ADMIN_OUT_DIR="$fixture/dist" pnpm --filter @savia/admin exec vite build
node scripts/check-spa-build.mjs "$fixture/dist"
node scripts/navigation-perf/check-offline-filters.mjs "$fixture/dist"
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist"
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" --page
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" --page --upgrade
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" --page --upgrade --webkit
```

The `--upgrade` check serves a second revision of the built service
worker on loopback, with a 250 ms activation delay. It checks the worker
state at automatic reload and in the next document, then exercises the
offline edit and recovery path. It leaves the build files unchanged.

To check the online panels independently, run the following with the same
build. The fixture checks that the table opens without the quick tour,
import or automation scripts. It opens and closes the guide, checks
History on demand, opens the CSV importer, verifies the file input and
dismisses the drawer with Escape. It then focuses the assistant launcher
and checks that the launcher alone did not read any conversations. It times
the first visible history result and active tenant selector from each click.
Then it closes and reopens the panel with an unsent text draft. It holds
the workspace response to check that the composer stays empty until the
same tenant is verified. The fixture rejects assistant writes.

```sh
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" --panels
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" --panels --webkit
```

To measure a cold visit, use the same runner against each Admin build.
The following commands stop when the first table row is visible. They
control the delay of the optional profile-photo lookup. The identity
and permissions checks still run.

```sh
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" --startup-photo-ms=0
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" --startup-photo-ms=1000
```

To time a new visit followed by a reload, add a fixed delay to each fixture
API response. The first visit prepares the application and replica. The
second visit begins with the same profile and service worker. Each run
reports both times to the first visible row, plus counts for identity,
manifest and list reads on each visit. The runner waits for the replica
and observes follow-up requests for 350 ms after each visit. Both timings
end at the first frame showing the row.

```sh
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" --startup-api-ms=0
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" --startup-api-ms=80
node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" --startup-api-ms=80 --startup-bootstrap-ms=900
```

The last command adds 900 ms to the bootstrap responses only. Compare
the cold and warm manifest counts when the first automatic sync has time
to finish before the bootstrap response. The fixture explicitly signals
an unchanged catalog. A slow or interrupted sync still needs a follow-up.

In headless Chromium 153, an initial local comparison against Admin at
`9c6ce21d5c` used one warm-up pair followed by seven alternating pairs per
delay. Every visit used a new browser and the same synthetic tenant.
The median time from navigation to the first visible row was 483 ms before
and 470 ms after with no added delay. With a one-second delay the median
fell from 1,413 to 473 ms. The improvement depends on photo latency.
These results isolate the optional photo change before the route loading
and request sharing changes below.

The combined comparison used the same reference and browser. After one
warm-up pair, seven alternating pairs at each delay measured navigation
to the first visible Studio row. Each pair started with fresh profiles.
The reload retained the original tab, its replica and the installed worker.
The delay applies to each fixture API response. It does not throttle static
files or model a round trip to a deployed environment.

| Per-response delay | Visit | Median before | Median after | Change |
| --- | --- | ---: | ---: | ---: |
| 80 ms | First visit | 731 ms | 515 ms | −29.5% |
| 80 ms | Reload | 680 ms | 381 ms | −44.0% |
| 0 ms | First visit | 466 ms | 199 ms | −57.3% |
| 0 ms | Reload | 409 ms | 112 ms | −72.6% |

The new build reached the row sooner in every pair. Each reload made one
identity request and one sync manifest request, down from two of each.
Neither build needed an additional server list request. A separate run
of seven pairs without added latency measured the first visible My Day heading
at 474 ms before and 182 ms after. The heading can appear before the
individual widgets finish loading.

Before removing redundant installation artwork, a second comparison ran
under heavy host load. It used seven alternating pairs per engine and
delay, each visit in a new browser process. All 28 candidate reloads
made one identity read and one manifest read. The reference made two
of each. Neither version requested another server list on reload.
The new build made at most one list request on each first visit. A
completed replica can supply the list before a server page is needed.

| Engine | Delay | First visit before | First visit after | Reload before | Reload after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chromium | 0 ms | 1,650 ms | 1,644 ms | 557 ms | 289 ms |
| Chromium | 80 ms | 1,273 ms | 1,116 ms | 786 ms | 510 ms |
| WebKit | 0 ms | 1,212 ms | 1,162 ms | 668 ms | 636 ms |
| WebKit | 80 ms | 1,959 ms | 1,681 ms | 793 ms | 757 ms |

The medians mask substantial variation. Chromium reopened sooner in
all 14 pairs but reached the first row sooner on only seven first visits.
WebKit reopened sooner in nine pairs and reached the first row sooner on
ten first visits. These figures include competition for CPU and storage.

Additional local Chromium probes used five alternating pairs after one
warm-up pair, without an added API delay. Each direct link started in a
new context. Timings stop at the first frame with the requested content
in the main area. They exclude background work after that frame.

| Direct link and visible content | Median before | Median after |
| --- | ---: | ---: |
| Users list, fixture user | 473 ms | 202 ms |
| User detail, fixture name or email | 409 ms | 195 ms |
| Tenants list, fixture organization | 447 ms | 215 ms |
| Account, profile heading or field | 474 ms | 148 ms |
| Personal integrations, connection controls | 415 ms | 147 ms |
| Tenant branding, customization or preview | 429 ms | 120 ms |
| Savia Request, Create flow | 447 ms | 166 ms |
| Studio tasks, task heading | 751 ms | 246 ms |
| Studio relationships, heading | 511 ms | 203 ms |
| Designer, add or search fields | 786 ms | 340 ms |
| Studio integrations, sources or API import | 600 ms | 304 ms |
| Studio audit, change history heading | 489 ms | 174 ms |

The same five-pair comparison measured two panels from a click on an
already open page. The first empty history result on a record appeared
in 31 ms, down from 315 ms. The active tenant label in the assistant
opened from Account appeared in 127 ms, down from 631 ms. The assistant
probe reads fixture data and never sends a message.

With Playwright WebKit installed, append `--webkit` to either record check.
Chromium uses the browser context's offline switch. For WebKit the fixture
drops every request that reaches the loopback server and simulates the
browser connectivity hint across reloads. This exercises the service worker
and IndexedDB while avoiding a WebKit emulation issue with cached assets.
Verify airplane mode on a physical device separately.

Append `--two-tabs` to open the same collection in another tab before
disconnecting. The second tab must display the edit while offline.
Both tabs reconnect together. The server delays each response by 350 ms
and checks that only one push is active at a time.

The loopback fixture serves the compiled Admin, a real service worker and
a synthetic tenant. It holds the profile photo until rows appear, disconnects
the browser, edits a record, reloads and checks the queued mutation in
IndexedDB. The server accepts the first delivery and responds with HTTP 503.
The next request must repeat the same payload and operation ID, clear the
queue and leave the edited value intact. The check also excludes another
tenant and verifies that a later catalog denial survives an offline restart.
It counts notification badge requests across the open tabs and requires
zero new ones while disconnected.
The page variant reloads while disconnected before opening the record and
again with the full-page editor open.

For failure recovery, append either `--recover=local` or `--recover=server`.
The test injects a quota error on the first outbox insert, after the
record write. It checks the transaction rollback and retained form input,
then saves again. The server reports a version conflict on reconnect.
The conflict must survive another offline reload and remain actionable.
Choosing the server version discards the queued change without another
push. Keeping the local version creates a new operation against the latest
server version. A lost acknowledgement then exercises exact replay of
that operation. Recovery runs omit the save timing because they include
a manual retry.

Run all 24 combinations serially in Bash with the same compiled fixture.
An empty option selects the default in each loop.

```bash
(
  set -e
  for browser in '' --webkit; do
    for editor in '' --page; do
      for tabs in '' --two-tabs; do
        for recovery in '' --recover=server --recover=local; do
          node scripts/navigation-perf/check-offline-records.mjs "$fixture/dist" \
            ${browser:+"$browser"} ${editor:+"$editor"} \
            ${tabs:+"$tabs"} ${recovery:+"$recovery"}
        done
      done
    done
  done
)
```

The browser records the first animation frame with visible content for
each action. A table cell behind the editor can show the optimistic value.
The runner measures that frame separately from the end of editing, and
immediately checks the record and outbox when the editor closes. In five
alternating pairs of local runs, the median time to
open the offline detail dialog fell from 366 to 85 ms. The median time
from Edit to a populated modal fell from 316 to 56 ms.
Both builds already contained the offline recovery changes. These small
samples isolate the panel change. They do not measure a deployed tenant.

The final check combined two engines, dialog and page editors, one and two
tabs, and three recovery paths (ordinary replay, keep local or use server).
All 24 cases verified access denial, observed at most one active push and
made zero badge requests while offline. In the four ordinary saves per
engine, the median time to the new table value was 54.5 ms in Chromium
and 120 ms in WebKit. The median time until the editor closed after the
local commit was 67.5 ms and 194 ms respectively, measured from Save.
The dialog leaves the list mounted. The page test first reloads the
editor directly, so returning to the list includes mounting it again.
These small samples include both paths and vary with machine load.
Both intervals end before any server acknowledgement. A visible local
edit remains pending until the server accepts it.

### Compare IndexedDB operations

Use the same installed dependencies for both builds. The baseline below is
the local store before these changes. Each bundle runs in a separate database
with 10,000 child records, 500 parent records and one extra record linked to
all 500 parents. After two warm-ups, the script alternates the order of 20
runs per version. Each pull overlaps one pending draft in a page of 250.
The final two operations run with about 2,000 queued edits. The script
checks returned rows, totals, draft retention, cursor and outbox contents.

```sh
fixture="$(mktemp -d)"
git archive 9c6ce21d5c apps/admin/src/local-data apps/admin/tsconfig.json apps/admin/package.json | tar -x -C "$fixture"
ln -s "$PWD/apps/admin/node_modules" "$fixture/apps/admin/node_modules"
build_replica() {
  (
    cd "$1" || exit 1
    printf '%s\n' 'export { openLocalStore } from "./src/local-data/store"' \
      'export { queryRecordDetail, queryRecords, querySummary, createRecordSortKeys } from "./src/local-data/query"' |
      node_modules/.bin/esbuild --bundle --minify --format=iife \
        --global-name="$2" --outfile="$fixture/$2.js"
  )
}
build_replica "$fixture/apps/admin" oldStore
build_replica apps/admin newStore
node scripts/navigation-perf/measure-local-responsiveness.mjs "$fixture/oldStore.js" "$fixture/newStore.js"
node scripts/navigation-perf/measure-local-responsiveness.mjs "$fixture/oldStore.js" "$fixture/newStore.js" --dense
node scripts/navigation-perf/measure-local-responsiveness.mjs "$fixture/oldStore.js" "$fixture/newStore.js" --list-only
node scripts/navigation-perf/measure-local-responsiveness.mjs "$fixture/oldStore.js" "$fixture/newStore.js" --list-only --dense
node scripts/navigation-perf/measure-local-responsiveness.mjs "$fixture/oldStore.js" "$fixture/newStore.js" --interactive
node scripts/navigation-perf/measure-local-responsiveness.mjs "$fixture/oldStore.js" "$fixture/newStore.js" --interactive --webkit
```

The optional `--interactive` run adds stage and amount fields, opens one
incoming link before the collection order is cached, refines searches
from 100 matches to ten and checks filtered and unfiltered totals. It
then requests a one-row result and its summary concurrently. Two more
queries combine an amount filter selecting 100 records with either
a field-specific search or unrestricted text. The run
also exercises 100 remote collections alongside the replicas. It saves a
form with 100 children, checks all links and records after a manifest
refresh, applies a full server receipt and verifies every record version.
The report also includes one initial ingestion per build and, when available,
the browser's IndexedDB storage estimate. Collect multiple isolated samples
before drawing conclusions about initial ingestion.

The version 2 to 3 upgrade was also exercised with the old and new bundles
in separate tabs of a single browser profile. Chromium and WebKit retained
all 51 queued operations, 52 records and the related form's link snapshot.
The new tab rejected a conflicting edit to the pending child. After the
older client reopened the database and added a second form, the new index
found its child as well. The automated migration fixture lives in
`apps/admin/src/local-data/bundle-store.test.ts`.

To isolate index costs, a separate Chromium run used four fresh browser
contexts per build and link distribution. It inserted only the 10,000
child rows in pages of 250 and checked each final count and hydration
marker. The table shows medians of the change in estimated IndexedDB
usage and the time to ingest the pages. Sizes use decimal megabytes.

| Distribution | MB before | MB after | Ingestion before | Ingestion after |
| --- | ---: | ---: | ---: | ---: |
| Mixed scalar and array links | 46.26 | 46.93 | 533 ms | 527 ms |
| Two IDs in every array | 48.91 | 53.00 | 509.5 ms | 563.5 ms |

The dense case used about 8.4% more storage. Membership keys are only
written for declared array relations on active records. Wide arrays have
one overflow marker. A query verifies those documents directly. Existing
records can still be read without rebuilding every key during the upgrade.

The following measurements use the reference and candidate stores in the
same headless Chromium 153 browser. The mixed fixture links 1% of the child
rows to the selected parent. In the dense fixture all 10,000 children
include it in an array. Values are milliseconds. These measurements cover
local operations and exclude UI rendering, worker startup and API latency.

| Operation | Median before | Median after | p95 before | p95 after |
| --- | ---: | ---: | ---: | ---: |
| First page, 25 rows | 1.1 | 0.9 | 1.3 | 1.5 |
| Incoming links, first read | 102.55 | 18.3 | 123 | 20.2 |
| Incoming links, next page | 105.4 | 0.6 | 127 | 0.7 |
| Outgoing links, second page of 500 IDs | 18.9 | 0.9 | 26.7 | 1.3 |
| Apply 250 records with one overlapping edit | 65.5 | 20.65 | 71.9 | 24.4 |
| Count pending and failed edits | 11.85 | 0.4 | 16.1 | 1.1 |
| Commit a record and its outbox entry | 12.05 | 0.85 | 16.7 | 1.1 |
| Dense incoming links, first read | 110.4 | 32.45 | 126.7 | 37.2 |
| Dense incoming links, next page | 106.75 | 0.6 | 120.2 | 0.9 |
| Isolated list with mixed links | 0.6 | 0.6 | 1.3 | 1.2 |
| Isolated list with dense links | 0.7 | 0.7 | 1.2 | 1.1 |

The isolated list runs warm up ten times and then alternate 1,200 reads
of the first page per version. Their medians stayed flat. In the mixed
workload the first page p95 rose from 1.3 to 1.5 ms. Ordinary unfiltered
lists were already fast.

The interactive fixture includes two additional fields. Medians in
milliseconds are paired within each browser. Chromium 153 and WebKit 26.6
ran separately. Browser load and the precision of their timers differ.

| Operation | Chromium before | Chromium after | WebKit before | WebKit after |
| --- | ---: | ---: | ---: | ---: |
| One incoming link before a cached ordering | 117.65 | 0.9 | 305 | 3 |
| First field search | 89.85 | 78.2 | 346 | 361.5 |
| Refine a field search from 100 matches to ten | 81.7 | 1.5 | 337 | 4 |
| First unrestricted search | 109.7 | 85.2 | 166.5 | 84 |
| Refine an unrestricted search from 100 matches to ten | 100.95 | 1.5 | 151 | 3.5 |
| Field search after a filter leaves 100 candidates | 79.2 | 2.5 | 334.5 | 6 |
| Unrestricted search after the same filter | 108.15 | 2.2 | 156 | 6 |
| First grouped total | 108.65 | 50.55 | 529.5 | 286 |
| Repeat the same grouped total | 109.45 | 0.3 | 542 | 1 |
| Total for a search already in the list cache | 169.55 | 0.8 | 827 | 2 |
| Refine to one match with the list and total together | 221.5 | 0.55 | 1033.5 | 1 |
| Refresh the catalog with 100 remote collections | 43.25 | 0.9 | 67.5 | 2 |
| Save a form with 100 children | 74.3 | 15.7 | 157.5 | 71 |
| Refresh the catalog with the form queued | 77.45 | 3.2 | 177.5 | 6 |
| Apply the server receipt for the form | 43.05 | 16.55 | 130 | 75.5 |

The first broad field search remains sensitive to the browser and load.
The WebKit median increased by 15.5 ms in this run and its p95 went from
486 to 554 ms. An isolated comparison of 11 pairs under heavier load
showed the opposite direction for the median. Avoid assuming a speedup
on a first field query. In a separate probe with 1,200 wider documents,
reading entire rows instead of scalar keys raised Chromium's median
from 9.3 to 76.7 ms. The implementation restricts direct candidate reads
to narrow selections and reuses the small result when the search grows.

Additional browser checks compared IDs, order, counts and grouped totals
with the reference store, including accented text, legacy rows missing a
field key, deleted records and duplicate search fields. Both browsers
matched in 90 general and 96 narrow query pairs each. All 264 pages
across 22 relationship targets also matched in each browser.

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
identity/session changes. Navigation hints contain no record payloads.
The [native replica](../local-first-collections.md) stores its own scoped
records in IndexedDB.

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
examining pending edits. If the outbox count is zero, the same pass can skip
per-collection mutation lookups. Otherwise, the action index selects only
bundles for processing in sequence order. After bundle processing the
collection index identifies queues that still need inspection. Rejected
predecessors continue to block later edits to the same record.

The manifest refresh checks for hidden records and links even in previously
remote collections. A stale tab can write after a downgrade. An unchanged
catalog skips unnecessary deletes and restores only missing or changed
bundle projections. A cached opening releases the UI after policy and
hydration checks. Its automatic downloads can yield to a local write or
foreground collection request at the next pull boundary. A manual forced
refresh keeps its place.

If that opening is followed by a successful bootstrap with the
`X-Savia-Bootstrap-Replica` response header set to `unchanged`, the active
pass covers the bootstrap. The signal is consumed once. During a slow
first visit, the same response can arrive after the initial automatic
sync. The coordinator skips the extra wake-up only if the latest full
pass started and completed during that request in the same workspace
session. A prior pass, a single-collection pull or an interrupted sync
cannot establish that condition. A bootstrap that can seed data, an
older server without this signal, a sync error and other writes keep
the usual reconciliation path.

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
