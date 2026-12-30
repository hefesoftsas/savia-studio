# SPA build size and startup payload

Personal screens use the workspace module registry. On a direct Pages visit, Admin can prepare the default module while it checks access. The selected release mounts only after authorization. The host and module share the session-scoped Pages cache so the verified startup index can satisfy the first list request.

The release build compiles the direct re-exports in the Pages, My Day,
Bookings and Office entries into independent lazy imports. The host compares the full
release descriptor and requested export before using one. This includes the
file digests and host import list. A different release uses its original
integrity-checked script and styles. Both paths share the router, React,
query client and locale contexts. The Pages sidebar can load without the
page editor, the import tools or the other workspace screens. Pages loads the
archive dialog on the first import or export. If the Office entry fails to
download, its verified fallback reuses the same manifest and credentials.

The initial list request uses a small shared reader. The list and editor
use the same API client and session cache. Loading a document brings in
the save, history, sharing and attachment methods. Keyboard focus alone
does not start a different workspace or open an editor. The production
check also verifies that precached application files exist on disk after
Vite removes stylesheet-only JavaScript placeholders.

The build keeps initial router bindings and effectful initialization together.
The full namespace is available to independent releases on demand. When
updating React Router, check the package versions, initialization and API
identity in `build/router-surface.ts` and `build/router-surface.test.ts`.
The initial stylesheet includes the Office list and the storage icons used by
My Day. Office loads sharing controls on demand and the service worker keeps
the panel code available offline. Sharing permissions still require the API.

When an editable page or folder opens, its sidebar prepares the creation
menu. For owners it also prepares the delete confirmation. An open document
can then use those components after a deployment retires their script URLs.
The page index and read-only views do not request these modules on entry.
The tab keeps component code only. Opening a dialog does not change data,
and deletion still requires confirmation, ownership and the current version.

Deferred features and independently released screens use one shared Tailwind
utility sheet. Imported styles remain active after navigation. Both Admin
build checks reject a utility sheet that could hide the desktop sidebar by
overriding its responsive display rules. The browser loads the notification
renderer with the first notice. The Request provider loads on the first
Request visit and retains its workspace during later navigation.

The Admin build retains every brand icon and variant. A build-time transform
replaces the generated per-icon renderer with one shared React factory and interns
identical SVG subtrees and long repeated geometry strings. It preserves geometry,
colors, nested styles, SVG overrides, fragment ID isolation and forwarded refs.
Unknown future package formats fall back to the original module. Catalog-wide
round-trip tests check every installed icon and variant against the source data.

For packed SVG data of at least 2 KiB, the build compares the JSON size with
the base64-encoded raw DEFLATE data plus space for an import and a call.
Only modules that save space import the decoder. They restore their data once
when loaded, before creating the React component. The catalog keeps its
individual lazy imports and shares modules with directly imported logos.
The full build includes Flows, the visual editor and previous immutable screen
releases under the same 85 MB budget. Startup measurements count only the
current release of each personal screen.

Do not combine all dependencies in one catch-all vendor chunk. Optional editors,
documentation and formatting libraries must remain behind their route imports.
Manual chunk rules match the resolved package path after the final `/node_modules/`
segment rather than raw `.bun` virtual-store directory names, so peer-dependency
suffixes such as `_react-dom@` or `_tailwindcss@` cannot pull route-only packages
into the React bundle. The compact brand factory belongs to the shared
icons chunk explicitly so the extension host cannot absorb it into its much larger
manually selected chunk.

Admin uses Rolldown code splitting groups. The shared button and class
name utilities take priority over private groups. A separate group includes
the locale store, a loading timer and the public connectivity observer.
It follows only the listed modules. Loading placeholders use the same
restriction. Keeping the router separate from React lets the public shell
render without initializing routing.

The virtual workspace registry exposes the React Admin package through a
separate dynamic entry. Installed modules still receive its named exports,
and both sides use the same React contexts. A direct dynamic import of
the package entry combined with static locale imports can move its forms,
controllers and export tools into the initial bundle. The production build
fixture in `apps/admin/build/manual-chunks.test.ts` checks both sides of
this boundary.

Workspace release validation uses Zod Mini with the same coordinate,
API version, import and asset checks. The current calendar and meeting
controls take their translated labels from the host. Older releases can
still request the full React Admin namespace. See the
[module compatibility checks](personal-plugin-lifecycle.md#prepublication-checks).

The quick tour button is part of the header. Its screen descriptions and
plugin inspection code load when the user opens the guide. The offline
worker precaches this module so that the guide is also available after a
disconnected reload. Changing routes while it loads discards the old tour.

Keep the release catalog outside the session hooks group. The hosted catalog
imports metadata that reads navigation sections and extends the shared registry
during module initialization. Grouping the catalog with those exports creates
a cycle that prevents the login screen from opening.

The session hooks group includes only explicitly listed modules. Capturing
its transitive dependencies also moves the connectivity check used by
public update recovery into this group. The stricter navigation check
excludes session hooks from boot and the six public routes. Its targets
are 170,000 gzip bytes for boot and 301,000 gzip bytes across at most
20 JavaScript and CSS files for the private shell. Optional Radix controls
and notification libraries follow their consumers. The organization
picker uses seven booking access messages. The full calendar catalog
loads with the booking features.

The sidebar loads drag sensors on intent to organize the menu. Ordinary
navigation does not mount drag providers, sortable hooks or drop targets.
Opening organization mode waits for the module before mounting editable
fields to avoid resetting an in-progress rename. If loading fails, manual
move and visibility controls remain available. Reopening retries the import.
The offline worker caches the organizer and its static imports. My Day
widgets still load their own sortable dependency.

The sidebar renders built-in icons directly. A configured Lucide icon shows the
default file icon while fetching its catalog and icon module. The same fallback
stays visible when an icon name is missing or the modules are unavailable.

The sidebar uses a small screen-navigation validation module. Studio loads the
record synchronization code when opening a local workspace and precaches it
in the offline service worker. Direct links start loading the Studio and Savia
Request workspaces as soon as the shell confirms access. In Studio, spreadsheet
imports, collection operations, and extension management load when opened.
The table uses the existing Studio translations for the import and export
buttons. Opening the CSV importer starts loading the drawer and import code
together. Local reads recognize the exact empty filter serialized by the
table. Other filters still load the schema and undergo validation before
the IndexedDB transaction starts.
User and tenant administration load when their routes open. The tenant
screens remain in the offline shell. Build verification requires a separate
tenant entry outside the initial My Day dependency graph and checks that
the generated worker includes that entry.

Studio references the global theme during compilation. Both the Admin
entry and the standalone performance fixture import that theme once.
The navigation check targets 496,000 gzip bytes for Studio records and
16,000 gzip bytes for stylesheets beyond the private shell. The generated
offline worker must include each of those stylesheets.

The records toolbar reads its two import captions from the Studio
workspace catalog. The larger automation catalog and CSV importer load
when the user opens the import panel. The browser check in
[record read performance](record-read-performance.md) exercises that path.

The offline shell collector runs at `writeBundle` after Vite has removed
temporary JavaScript entries for CSS-only chunks. Workbox enumerates the
files in the output directory and keeps the selected scripts, styles and
top-level assets. A required file missing from that list fails the build.
A single missing URL could otherwise prevent the entire replacement worker
from installing. The embedded Flows application remains on demand.

The gateway serves canonical asset URLs. Cloudflare negotiates transport
compression; it does not use the former manually generated `.gz` and `.br`
copies. Removing these unused copies reduces artifact size without changing
asset URLs. Office runtime compression metadata is separate and unchanged.
See [Cloudflare content compression](https://developers.cloudflare.com/speed/optimization/content/compression/).

Imported upstream marketing screenshots and demo media with no references in
Savia's application or templates are omitted. Workflow templates, viewers, native
flows and the extension host remain available. The standalone editor and the
plugin editor share one emitted Monaco TypeScript worker bundle. Each plugin
editor keeps its own completion session and mirrors the current project in
memory, including TSX and JSX. When reviewing a build, verify cross-file
completions as well as the worker count and the total emitted bytes.

## Measure and enforce

After a production build, run:

```sh
node scripts/measure-spa-build.mjs apps/admin/dist /tmp/savia-build-report.json
node scripts/check-spa-build.mjs apps/admin/dist
bun run --cwd apps/admin verify:navigation
```

The report separates original files, all published files and compression sidecars.
Startup payloads follow static ESM imports from the emitted HTML. The
private shell adds the private app entry. Office, Pages and authenticated
My Day each add the dependencies of the selected route. Workspace modules
include the manifest and the complete dependency closure of the selected
entry. For exact compiled matches, the measurement follows the registry
import and its Vite preload assets. Other releases include the standalone
files and their declared host imports.
The release build retains the existing 85 MB originals, 1.5 MB compressed boot
and 2 MB compressed My Day limits. The separate `verify:navigation` command
checks stricter route budgets and lazy entry points. The Office home limit
is 360,000 gzip bytes in 30 requests. Pages allows 320,000 in 25 requests
and Studio records allows 496,000 in 43. Flows, Studio and Request limit
speculative hints to 2, 5 and 13 assets respectively. Studio gives its stylesheet
priority over the list icons. A direct link to a tenant's records list
can also preload Dexie without opening a database. The authorized route
still loads any remaining dependencies. Slow connections and data saver
mode suppress speculative route hints.
Pages and Office Suite ship as workspace modules. They resolve their installed
release after sign-in, so static direct-link hints only apply to standalone
entries. Office assets stay out of the My Day startup graph.
The Studio records report adds the Studio page, engine,
local workspace runtime and record list. Its entry matching uses Vite's
eight-character chunk hashes to distinguish the two app entries from icon
modules. Each measurement includes CSS from Vite's dynamic-entry preload metadata. Each file is compressed
independently at gzip level 6 and Brotli quality 5. This is a reproducible dependency
payload measurement, not a browser timing, an exact CDN encoding measurement or
a Web Vitals score. API responses, images, idle route prefetch and background
service-worker cache population are outside those startup payloads. These must
be measured separately for a network waterfall or real-user timing comparison.

Installers under `downloads/` are separate artifacts and do not count toward
the SPA size budget. The build verification rejects compression sidecars,
oversized startup dependencies and optional editor/Flows code in My Day's initial
dependency closure. Run checks serially with a bounded Node heap on local machines.

These changes do not provision services, deploy an environment, or enable Flows.

### Local comparison of startup dependencies

The following production builds use the same installed dependencies and
widget layout sources, without environment files. The reference is
`9c6ce21d5c`. Sizes are decimal kB with each asset compressed separately.
Each row is a complete dependency graph. The graphs overlap, so adding
the rows would count shared files more than once.

| Entry | Before, kB | After, kB | Change | Files before | Files after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Boot | 300.50 | 142.04 | −52.7% | 7 | 10 |
| Public routes combined | 406.94 | 250.74 | −38.4% | 28 | 32 |
| Private shell | 453.37 | 366.66 | −19.1% | 30 | 34 |
| Studio page | 479.26 | 394.35 | −17.7% | 35 | 40 |
| Studio records | 665.63 | 565.71 | −15.0% | 57 | 61 |
| Savia Request | 754.00 | 681.23 | −9.7% | 73 | 79 |
| Office home | 497.32 | 410.60 | −17.4% | 33 | 37 |
| Pages home | 869.74 | 783.28 | −9.9% | 34 | 38 |
| Signed-in My Day | 1,132.58 | 1,031.40 | −8.9% | 42 | 42 |
| Early session refresh | 10.70 | 11.53 | +7.8% | 4 | 4 |

The private shell and the records graph each gained four files. The early
refresh now checks the session scope and stays below its 20 kB budget.
The service worker precaches 174 entries including the optional tour and
the frame needed by offline plugin screens. Every URL in the generated
manifest resolved to a build file. The startup graphs exclude this
background work. See [record read performance](record-read-performance.md)
for timings in a browser with the actual worker installed.

| Offline installation | Files | Original bytes | Per-file gzip bytes |
| --- | ---: | ---: | ---: |
| Reference | 169 | 4,825,980 | 2,063,684 |
| Before excluding retired artwork | 181 | 4,745,585 | 2,052,190 |
| Current | 174 | 4,317,995 | 1,631,538 |

The installer skips the duplicate `logo.png` and the retired v3 and v4
touch and maskable icons. Their public URLs remain available online for
earlier manifests. It retains the current regular v3 icons, v5 maskable
and touch icons, the splash, the WebP logo and its PNG fallback. This
change affected only `sw.js` in two otherwise identical builds. The byte
counts cover the complete manifest. Actual requests depend on the prior
installation, the HTTP cache and the server's encoding.

The release size check passed. The stricter navigation check still fails
on Office at 410,599 bytes against a 360,000 byte budget, down from
497,315 bytes. Pages, the private shell and Studio records also exceed
their stricter size targets. All four exceed the file count targets.
The check still expects standalone Pages and booking entries including
the document pane, editor and menu. Current workspace releases bundle
those components inside the versioned screen. Changing the release
format requires compatibility checks with installed modules. No limit
or required entry was relaxed for these measurements.

## Interactive navigation checks

Office skips duplicate focus refreshes while a list request is pending.
Integration changes still trigger a fresh read. Flows announces its loading
state until the current tenant's iframe loads. The navigation probe also
requires a usable control inside the frame.

Run `bun test --isolate --timeout=90000 scripts/navigation-perf/measure-navigation.test.mjs` to
check aggregation and thresholds. For a private, seeded local instance use
a test account with access to all five modules and a configured authenticator.
Supply `SAVIA_PERF_EMAIL`, `SAVIA_PERF_PASSWORD` and, when required,
`SAVIA_PERF_TOTP_SECRET` (decoded UTF-8 key) through the test environment.
Set `SAVIA_PLAYWRIGHT_PATH` to the Playwright package directory if needed.

```sh
node scripts/navigation-perf/measure-navigation.mjs --base http://127.0.0.1:15186 \
  --topology local-loopback --profile desktop --check --out /tmp/savia-desktop.json
```

Use `--topology local-loopback` when the app and browser run on the local
computer, `nas-loopback` when both run on the NAS, or `local-browser-nas`
when a local browser reaches the isolated NAS app. This flag labels the
test conditions. It does not configure connectivity. The comparison and
summary tools reject mixed placements even if both URLs use the same
loopback address. Historical unlabeled reports can be compared together.
Each measured step counts completed HTTP error responses by status, method
and path, omitting query strings. Shared summaries include status totals
and the number of observed steps. These counts are diagnostics separate
from timing gates. Failed connections and responses still in flight at
the end of a step do not count as completed HTTP responses.

Repeat with `mobile` and `slow-mobile` and distinct output paths. Both use
390 × 844 CSS pixels with touch and a device scale factor of two. Slow mobile
adds 150 ms latency and limits download/upload to 200,000/93,750 bytes per
second after authentication. This emulates a network and viewport, leaving
CPU speed unchanged. The browser cache is cleared before each initial load.
The 2 s cold and 100 ms return budgets use destination-specific DOM readiness.
Office format selection measures click to the first animation frame with the
new pressed state (under 50 ms). SPA frame sampling flags missing or empty
workspace content. These DOM checks cannot prove that every pixel was painted
or that every interaction meets the budget. Keep raw reports private because
they contain route and endpoint identifiers. Before each journey the
runner replaces the report with the completed journeys and flags all
outstanding journeys as incomplete. Only the final report has a finishedAt
timestamp. Use a different output path for a retry so the interrupted
trial remains available.

## Isolated NAS comparison

The original Admin build used revision `6704b118`. The updated build used
the performance changes in this worktree. Both used the same local backend
with the updated SQLite query and a disposable tenant with 100,000 synthetic
contacts. The D1 comparison is separate in [Record read performance](record-read-performance.md).
The other modules used freshly provisioned data. Neither Preview nor production
was deployed or measured.

Chromium ran headless in a separate container on the NAS, sharing the test
app's loopback network. The browser had 1.5 CPUs and 1,600 MiB, the application
had 2 CPUs and 3,500 MiB. The test server served compiled assets without a CDN.
Each profile ran the updated build first. Each cell is a single observation.
Background activity and cache warmth on the NAS can affect small differences.
Authentication is outside the measurement. The first journey in these historical
runs reused the login context with a cleared HTTP cache. Subsequent journeys
used fresh contexts and the latest refresh cookies.
The intermediate screen is My Day unless indicated. The Studio route opened
the contacts table with `--route-studio "/studio?tenantId=18&object=contacts"`.
Flows used `--route-flows "/savia-flows?tenantId=18"`. Use the fixture tenant
ID in both routes. Readiness timeouts after DOMContentLoaded were 15 seconds
on desktop and mobile and 60 seconds on slow mobile, set with `--timeout-ms`.
A timeout leaves the return unmeasured. The slow profile uses the network
limits above. These are emulated mobile results, without physical-device testing.

### Desktop

| Destination        | Original cold / return (ms) | Updated cold / return (ms) | Updated blank / sampled SPA frames |
| ------------------ | --------------------------: | -------------------------: | ---------------------------------: |
| Office             |                   1841 / 38 |                  1384 / 58 |                            0 / 200 |
| Pages              |                   1434 / 64 |                  1411 / 43 |                            0 / 126 |
| Flows              |                  2044 / 322 |                 2051 / 315 |                            0 / 200 |
| Studio via My Day  |                     Timeout |                 2355 / 174 |                            0 / 194 |
| Studio via Request |                     Timeout |                 2082 / 183 |                            0 / 203 |
| Request            |                   1763 / 62 |                  1925 / 61 |                            0 / 192 |

Office click feedback in ms on first visit and return was 14.8 and 11 originally and 12.4 and 7.1 after the change.

### Mobile

| Destination        | Original cold / return (ms) | Updated cold / return (ms) | Updated blank / sampled SPA frames |
| ------------------ | --------------------------: | -------------------------: | ---------------------------------: |
| Office             |                   1253 / 28 |                  1247 / 45 |                            0 / 194 |
| Pages              |                   1558 / 33 |                  1650 / 53 |                            0 / 196 |
| Flows              |                  1921 / 299 |                 1867 / 272 |                            0 / 205 |
| Studio via My Day  |                     Timeout |                 1852 / 144 |                            0 / 195 |
| Studio via Request |                     Timeout |                 2011 / 155 |                            0 / 200 |
| Request            |                   1278 / 48 |                  1711 / 38 |                            0 / 196 |

Office click feedback in ms on first visit and return was 10.9 and 6.3 originally and 10.5 and 8 after the change.

### Slow mobile

| Destination        | Original cold / return (ms) | Updated cold / return (ms) | Updated blank / sampled SPA frames |
| ------------------ | --------------------------: | -------------------------: | ---------------------------------: |
| Office             |                  13062 / 33 |                 12905 / 51 |                            0 / 271 |
| Pages              |                  17508 / 32 |                 17554 / 34 |                            0 / 289 |
| Flows              |                 33183 / 813 |                33187 / 827 |                            0 / 318 |
| Studio via My Day  |                     Timeout |                20075 / 179 |                            0 / 292 |
| Studio via Request |                     Timeout |                20186 / 196 |                            0 / 387 |
| Request            |                  20129 / 49 |                 15986 / 34 |                            0 / 290 |

Office click feedback in ms on first visit and return was 8.9 and 9.8 originally and 12.1 and 8 after the change.

### Additional slow mobile run with Brotli

The paired tests above served uncompressed static files. A separate run
enabled Brotli quality 5 for compressible static files on the isolated NAS
only, keeping the updated build, device profile and tenant. The decoded
index matched the build byte for byte. This local server setting is outside
the distributed build. No hosted environment was changed.

| Destination        | Cold (ms) | Return (ms) |
| ------------------ | --------: | ----------: |
| Office             |      5240 |          36 |
| Pages              |      6641 |          25 |
| Flows              |     11194 |         711 |
| Studio via My Day  |      7287 |         166 |
| Studio via Request |      7304 |         213 |
| Request            |      6171 |          41 |

The first Studio table appeared while replication continued. Previously
the browser awaited the complete initial snapshot in 250-row batches.
The updated version still misses the return budget for Studio and Flows
in all three profiles. Slow-network cold starts exceed the budget even
with compression. Office and Pages had some slower returns despite meeting
the budget. Request started more slowly on desktop and mobile in the paired
run. Repeat samples are needed to establish the size of these differences.

No empty workspace was detected in 4,148 sampled SPA frames across the three
updated paired runs. This excludes document startup. Save rejection, draft
retention and retry were checked with component tests only. The browser
runs did not measure save latency, offline replica completion, sustained
scrolling or real mobile hardware.

## Follow-up on the isolated NAS

The full navigation run before scroll tuning used the same private Brotli setup and synthetic tenant.
These are single observations in milliseconds, shown as cold / return.
The changes to compression and test data between runs limit direct comparison
with the initial uncompressed build.

| Destination        |    Desktop |     Mobile | Slow mobile |
| ------------------ | ---------: | ---------: | ----------: |
| Office             |  1433 / 46 |  1534 / 28 |   5122 / 25 |
| Pages              |  1523 / 34 |  1887 / 27 |   6646 / 34 |
| Flows              |  2035 / 47 |  1805 / 33 |  10975 / 53 |
| Studio via My Day  | 2452 / 179 | 2487 / 120 |  7246 / 159 |
| Studio via Request | 2555 / 217 | 2014 / 194 |  7364 / 141 |
| Request            | 2190 / 155 |  1657 / 76 |  6102 / 122 |

All journeys finished. The budget check failed in every profile. Six of 18
cold loads finished under 2 s and ten of 18 returns finished under 100 ms.
Studio missed both thresholds throughout. None of 3,625 sampled SPA frames
had an empty workspace. Office feedback ranged from 7.7 to 13.4 ms.

Flows can retain an idle dashboard for 15 seconds in the authenticated
layout when the browser supports state-preserving moves. The bridge pauses
while hidden. A change of user, tenant, session generation, client or authorized
catalog prevents reuse. Editors and busy frames use a fresh load. A focused
desktop run before retention took 299 ms on return with a new document.
All three full runs confirmed identical iframe document identity on return.

### Save recovery

Apply `scripts/navigation-perf/save-fixture.sql` once to a disposable local
database containing test tenant 18. The command below changes the synthetic
probe row. Use a loopback server connected only to that database.

```sh
node scripts/navigation-perf/measure-navigation.mjs --base http://127.0.0.1:15186 \
  --save-fixture --check --out /tmp/savia-recovery.json
```

Add `--after-return` to visit My Day and return to the probe before editing.
Use `--profile desktop`, `--profile mobile` or `--profile slow-mobile` and a
distinct output file for each trial. The save and navigation probes share
the viewport and apply network emulation after login. The report records
the profile. Earlier save reports without this field used desktop settings.
The report includes `reusedTable` to distinguish reuse of the same DOM node
from a remount using cached data. Neither outcome alone indicates a pass.

Four desktop runs rejected the first IndexedDB outbox insert, preserved
the draft, retried, received a successful server acknowledgement and found
the change after reload. The eight feedback observations ranged from 19.7
to 46.5 ms. These measure the next observable UI state, excluding server
acknowledgement time. This scenario uses a single probe record alongside the
large contacts collection. It does not simulate a server rejection.

### Studio scroll check

Run this test for each profile with a distinct report path.

```sh
node scripts/navigation-perf/measure-navigation.mjs --base http://127.0.0.1:15186 \
  --profile desktop --route-studio "/studio?tenantId=18&object=contacts" \
  --journey studio-myday-studio --scroll --check --out /tmp/savia-scroll.json
```

The probe moves down and back over 120 animation frames after returning
to Studio. It requires positive travel, a complete sample and a visible row
in every sampled frame. Frame intervals include observation overhead. The
probe uses programmatic scrolling and measures a loaded page, excluding
touch input and page changes. The navigation budgets still apply.

The default 25 rows now render together. Larger pages retain virtualization.
Vertical scroll events no longer change React state when the horizontal
controls stay the same. Each cell below compares one run before these two
changes with one after. A separate intermediate run of the 25-row change
alone had 7 desktop intervals above 50 ms.

| Profile     | Frame p95 before / after (ms) | Intervals over 50 ms before / after | Cold before / after (ms) | Return before / after (ms) |
| ----------- | ----------------------------: | ----------------------------------: | -----------------------: | -------------------------: |
| Desktop     |                   83.4 / 33.4 |                              20 / 0 |              2259 / 3751 |                  170 / 242 |
| Mobile      |                   50.0 / 33.4 |                               4 / 4 |              2084 / 2001 |                  159 / 165 |
| Slow mobile |                   50.0 / 16.8 |                               6 / 3 |              7125 / 7261 |                  120 / 168 |

No empty row viewport appeared across the 360 frames in either set.
The improved frame intervals came with slower observed returns in this
comparison. These results do not establish an improvement in load times.

Two further desktop runs gave cold loads of 2,250 and 2,317 ms, returns
of 167 and 189 ms and frame p95 values of 49.9 and 50.1 ms. All 240
additional frames showed rows. Across the three updated desktop runs the
median return was 189 ms. More work is needed on initial rendering and
remounting Studio while background replication is active.

### Studio mount profiling

A diagnostic desktop return took 181 ms with Chromium CPU profiling enabled.
IndexedDB opened between 59 and 60 ms. The first table and record button
mounted at 156 ms. Style reads from scroll parent detection and the probe's
own frame sampling both appeared in the CPU profile. Instrumented timings
are diagnostic only and are excluded from the navigation comparison.

The table now waits for the browser's initial resize observation before
reading scroll geometry. A small page does not rerender to attach a virtualizer.
Larger pages still track the viewport and keep focused records mounted.
The header and cells share a single column visibility subscription.

| Profile     | Return after geometry change (ms) | Return with shared subscription (ms) | Frame p95 with both changes (ms) |
| ----------- | --------------------------------: | -----------------------------------: | -------------------------------: |
| Desktop     |                               156 |                                  169 |                             49.9 |
| Mobile      |                               136 |                                  154 |                             33.4 |
| Slow mobile |                               128 |                                  128 |                             16.8 |

Each sample used the Studio via My Day scroll check. None of the 720 scroll
frames showed an empty viewport. Sharing the subscription reduced listener
count but did not improve observed return times. The 100 ms target remains
unmet in all three profiles.

### Progressive Request editor

Request loads CodeMirror separately from the workspace. While it downloads,
a labelled native text area uses the same parent draft and read-only state.
A focused text area stays mounted until blur. If the download fails, basic
text editing remains available without syntax highlighting, formatting or
completion. Only the editor component is shared across mounts.

The following runs used `--journey request-myday-request` on the same private
NAS. Cells show cold / return in ms. The first slow baseline timed out after
60 seconds without reaching the flow selector. The table reports its retry.

| Profile     |    Before | Progressive editor | Progressive editor repeat |
| ----------- | --------: | -----------------: | ------------------------: |
| Desktop     | 1918 / 73 |          1552 / 55 |                 1856 / 52 |
| Mobile      | 1279 / 48 |          1433 / 56 |                 1233 / 34 |
| Slow mobile | 6165 / 53 |          5360 / 31 |                 5723 / 55 |

All completed SPA steps had zero empty workspace samples. The slow mobile
runs transferred 594,707 bytes of JavaScript by readiness versus 768,247
on the baseline retry. Deferred code still downloads later. The selector
indicates workspace readiness and does not verify when CodeMirror finishes
loading. The overlapping mobile results do not show a consistent speedup.
The latest desktop save recovery check observed 34.5 and 46.7 ms of feedback,
preserved the rejected draft and confirmed the retry after a reload.

## Parallel Studio loading and repeated checks

An initial run exhausted the isolated app container's 3,500 MiB memory limit.
Only the test stack was restarted. The following comparison used 4,096 MiB
for the application, retaining the previous two CPUs and browser limits.
The existing NAS app was left alone. No hosted environment was changed.

The initial slow mobile trace started the records table JavaScript at
6,316 ms. An experiment using an additional startup access check started
it at 4,319 ms, but useful content improved from 7,210 to only 7,122 ms.
The extra access check was removed. The regular Studio access check now
starts the engine, local runtime and requested list module concurrently.
Record detail and configuration routes do not ask this helper to load the
table. The tenant catalog retains its existing 30-second validity window.
See [Studio query ownership](authentication-loading.md#studio-query-ownership)
for identity checks and [schema initialization](record-read-performance.md#schema-initialization-on-entry)
for the database changes.

The table passes one locale to its cells and uses native row selection
checkboxes. Tests cover keyboard selection, shift-click and keeping row
navigation separate from selection. Run the Studio scroll command three
times per profile, using a unique report path each time. Summarize files
from the same build and setup together.

```sh
node scripts/navigation-perf/summarize-runs.mjs studio-myday-studio --scroll /tmp/savia-trials/*.json
```

The command groups by profile, excludes incomplete journeys from timings
and counts them as failed trials. It rejects duplicate runs and incompatible
routes, timeouts or base URLs. A nonzero exit indicates a failed check even
if the median meets the budget. The script omits URLs and user data from
its output. The moduleJsBytes section reports sample count, median and
maximum script bytes for cold loads and returns separately. Chromium
reports transfer sizes including overhead. Missing measurements are
excluded, while cached resources with zero transferred bytes count as
observations. Keep the original reports private.

### Repeated Studio via My Day observations

The reference used one run per profile before the changes in this section.
The new build ran three times per profile. The same synthetic tenant contained
100,000 contacts. All values in the table are milliseconds. Scroll p95 is the
median of the three per-run p95 frame intervals.

| Profile     | Reference cold / return | Median cold / return | Worst cold / return | Scroll p95 |
| ----------- | ----------------------: | -------------------: | ------------------: | ---------: |
| Desktop     |              2188 / 118 |           2133 / 169 |          2193 / 189 |       50.0 |
| Mobile      |              1921 / 141 |           1893 / 119 |          2166 / 132 |       33.4 |
| Slow mobile |              7210 / 139 |           7316 / 124 |          7330 / 138 |       33.3 |

Two of nine cold loads met the budget. No return met it. The performance
check correctly failed all nine trials. Desktop returns and slow mobile cold
loads were slower than the single reference. The workstation and NAS were
not isolated from other system activity. This comparison cannot establish
a reliable overall speedup.

No empty workspace appeared in 1,724 sampled SPA frames and no empty row
viewport appeared in 1,080 scroll frames. On the updated build the desktop
save check measured 39.1 ms after the rejected write and 20.4 ms on retry.
The draft was retained, acknowledged and visible after reload.

### Studio returns with permission checks

A separate experiment kept an idle table mounted while visiting My Day.
Chromium confirmed that it reused the same table node on all three returns.
Desktop, mobile and slow mobile took 119, 148 and 164 ms respectively in
one run each. The extra component lifetime and memory use did not yield a
consistent benefit, so the experiment was removed.

Studio now ignores duplicate router updates for the same search string and
retains queries only within the same authorized replica scope. Explicit editor
transitions still allocate their own draft key. The following results use
the same 100,000 contacts, 4,096 MiB app limit and browser profiles as above.
Each profile ran three times with a fresh browser context per journey.

| Profile     | Previous median cold / return (ms) | Median cold / return (ms) | Worst cold / return (ms) | Median scroll p95 (ms) |
| ----------- | ---------------------------------: | ------------------------: | -----------------------: | ---------------------: |
| Desktop     |                         2133 / 169 |                2174 / 139 |               3206 / 140 |                   33.4 |
| Mobile      |                         1893 / 119 |                1862 / 108 |               1884 / 144 |                   33.4 |
| Slow mobile |                         7316 / 124 |                7289 / 130 |               7303 / 175 |                   16.8 |

Only the three mobile cold loads met the two-second threshold. All nine
returns exceeded 100 ms and the regression command exited with status 1.
The slow mobile return median increased by 6 ms. No empty workspace was
observed in 1,740 SPA frames or empty viewport in 1,080 scroll frames.
These samples cannot establish a causal speedup or rule out missed frames.

The desktop save check with `--after-return` measured 23.9 ms to feedback
on a rejected local insert and 24.4 ms on retry. The remounted table opened
the probe, preserved its draft, received acknowledgement and showed the edit
after reload. This run used only the isolated NAS stack.

### Loading tenant administration on demand

The initial private app included the tenant list, create and edit screens,
API key management and settings forms. The resource registration now loads
only the icon and route metadata up front. On the same isolated NAS, Chromium
with a fresh worker cache loaded all three screen exports after the network
was disabled. This checks code availability only. It does not grant offline
access to administrative data or verify offline mutations.

The authenticated My Day dependency payload went from 697,753 to 675,429
gzip bytes. The initial boot subset grew from 282,290 to 283,333 gzip bytes.
Studio JS transfer on desktop and mobile fell from 855,101 to 834,467 bytes
in the second trial of each build. The slow profile transferred 859,146 and
838,430 bytes respectively. These cold measurements block service workers,
so the offline installation transfer is excluded.

The following Studio via My Day checks used the same local tenant, 100,000
contacts and three runs per profile as the preceding permission checks.

| Profile     | Previous median cold / return (ms) | Median cold / return (ms) | Worst cold / return (ms) | Median scroll p95 (ms) |
| ----------- | ---------------------------------: | ------------------------: | -----------------------: | ---------------------: |
| Desktop     |                         2174 / 139 |                2049 / 141 |               2104 / 156 |                   33.4 |
| Mobile      |                         1862 / 108 |                1994 / 127 |               2205 / 151 |                   33.4 |
| Slow mobile |                         7289 / 130 |                7187 / 113 |               7206 / 140 |                   33.3 |

Two mobile cold loads met the target. All nine returns missed it. No empty
workspace appeared in 1,692 sampled navigation frames or empty viewport in
1,080 scroll frames. Mobile cold and return medians increased despite fewer
bytes. The runs show a payload reduction and mixed timing results. One slow
mobile trial had a 66.6 ms scroll p95. No hosted environment was involved.

### Studio row selection and keyboard feedback

Row links share the table's routing hooks. A row action mounts its floating
hint on demand and keeps the original button focused. Studio keeps the grid
and column elements stable across selection changes. The table still listens
to list updates, including changes to a record at the same position and
record count. A regression test selects a row, refreshes its display name
and checks the new cell text, action label and retained selection.

For a disposable native collection with selection and row actions enabled,
add `--row-feedback` to the Studio scroll check. The probe selects the first
row and records the interval from the browser click timestamp to the first
animation frame with a checked, visible input. It clears the selection,
tabs to the row action and checks that Escape closes the hint while keeping
focus. It never invokes the delete action. This sample measures the checkbox
state, excluding completion of other work such as rendering the bulk toolbar.
Use the same switches when aggregating. Missing feedback or a duration of
50 ms or more fails the check.

```sh
node scripts/navigation-perf/summarize-runs.mjs studio-myday-studio \
  --scroll --row-feedback /tmp/savia-row-trials/*.json
```

On the isolated NAS, the intermediate build with shared navigation and
on-demand hints ran the Studio via My Day journey three times per profile
with the same 100,000 contacts. Median returns were 110 ms desktop, 120 ms
mobile and 110 ms slow mobile. One separate selection sample per profile
took 56.4, 29.3 and 45.3 ms respectively. These single observations are a
reference for the grid reuse experiment.

The first nine grid reuse trials had two interaction timeouts after scrolling,
one on desktop and one on slow mobile. Both count as failures. The initial
runner did not distinguish which element timed out. It now records selection
timing separately and labels failed hint checks. A diagnostic repeated the
keyboard cycle 12 times on desktop and 12 times on mobile without reproducing
the timeout. Diagnostic runs are excluded from timing summaries.

A fourth trial in each profile completed with the extra diagnostics enabled.
Across all 12 trials the timing summaries below include only the 10 complete
journeys, as required by the aggregation command. Durations are milliseconds.

| Profile     | Completed | Median cold / return | Median selection | Worst selection |
| ----------- | --------: | -------------------: | ---------------: | --------------: |
| Desktop     |     3 / 4 |           2340 / 108 |             32.6 |            40.5 |
| Mobile      |     4 / 4 |         1855 / 102.5 |             20.3 |            38.6 |
| Slow mobile |     3 / 4 |           7009 / 124 |             29.8 |            30.7 |

All 10 observed selection samples met the feedback target. Three cold loads
and one return met their thresholds. Only one journey passed every check.
No empty workspace appeared in 1,929 sampled navigation frames or empty
viewport in 1,200 scroll frames across complete journeys. The desktop cold
median increased relative to the preceding build. The selection results do
not establish a universal navigation or startup improvement. The separate
desktop save-after-return probe retained its draft, acknowledged the retry
and showed the change after reload. Feedback took 29 ms for the rejected
local write and 17 ms for the retry. The performance gate remains red.

### Sidebar drag loading and Studio focus

The isolated NAS served both builds with Brotli. Removing the manual drag
vendor group kept React out of the drag bundle. Boot gzip bytes decreased
from 283,332 to 267,567. The updated private shell used 587,104 gzip bytes.
The full My Day dependency graph changed from 675,482 to 675,322 gzip bytes.
The build now rejects an eager sortable dependency in the private shell,
a missing organizer entry or an organizer missing from the offline worker.

The reference used a fresh navigation run per profile immediately before
the sidebar change. The updated build ran three times per profile. These
Studio via My Day tests used the same 100,000 synthetic contacts and browser
limits as the previous row feedback checks. Chromium reported JS transfer
falling from 838,682 to 818,573 bytes on desktop, 834,719 to 818,573 on
mobile and 838,682 to 822,522 on slow mobile. The desktop reference was the
first journey after starting the browser container and its 4,575 ms cold
load was substantially slower than previous runs. Timing differences cannot
be attributed to code changes alone.

| Profile     | Reference cold / return (ms) | Median cold / return (ms) | Median / worst selection (ms) | Median scroll p95 (ms) |
| ----------- | ---------------------------: | ------------------------: | ----------------------------: | ---------------------: |
| Desktop     |                   4575 / 184 |                2042 / 114 |                   28.5 / 52.1 |                   33.4 |
| Mobile      |                   1782 / 121 |                1944 / 103 |                   25.7 / 50.8 |                   33.4 |
| Slow mobile |                   7243 / 104 |                6922 / 128 |                   25.3 / 39.1 |                   49.9 |

All nine journeys completed. Seven selection samples, three cold starts
and one return met their respective thresholds. No single trial met every
budget. No empty workspace appeared in 1,783 sampled navigation frames or
empty viewport in 1,080 scroll frames.

An intermediate slow mobile run identified a keyboard hint timeout.
A diagnostic observed the focused action's hint open, a scroll 17 ms
later and the hint disappear 28 ms after that. Tab navigation can scroll
a focused button into view. The action now keeps keyboard hints mounted
across scrolls and dismisses them on Escape, loss of focus or activation.
Pointer hints still close on scroll. Detached anchors stay hidden. All nine
updated trials displayed the keyboard hint and dismissed it with Escape
without moving focus. The earlier timeouts remain recorded above.

The gzip counts above use the workstation's Node 22.23.5. A separate
comparison on the NAS with Node 24.20.0 measured the private shell at
603,566 bytes before and 587,631 bytes after, using the same measurement
script for both builds. Compare sizes within one runtime because compression
results vary slightly. An isolated Chromium check confirmed no organizer
request before activation, one on entry, keyboard drag activation, Escape
cancellation and removal of the handles on exit. A separate fresh service
worker loaded all four organizer component exports with networking disabled.
These diagnostics are outside the nine timing trials. The keyboard drag
diagnostic also observed one 62.3 ms selection, over the 50 ms budget.

### Five-module check after deferring sidebar drag

Each cell shows cold / return time in milliseconds for one fresh browser
context on the updated build. The setup matches the isolated NAS tests
above. This pass covers all destinations without the optional scroll,
selection or keyboard checks. Studio opened 100,000 synthetic contacts.
Other modules used freshly provisioned data. Compare the earlier full
Brotli run in [Follow-up on the isolated NAS](#follow-up-on-the-isolated-nas).
These observations include intervening changes and ordinary variation
in NAS load.

| Destination        |    Desktop |     Mobile | Slow mobile |
| ------------------ | ---------: | ---------: | ----------: |
| Office             |  1502 / 46 |  1409 / 29 |   4758 / 36 |
| Pages              |  1688 / 72 |  1602 / 26 |   6535 / 38 |
| Flows              |  2096 / 44 |  1743 / 38 |  10755 / 80 |
| Studio via My Day  | 1895 / 105 | 3463 / 114 |  7040 / 137 |
| Studio via Request | 2308 / 139 | 2182 / 119 |  8091 / 144 |
| Request            |  1876 / 54 |  1554 / 34 |   5481 / 63 |

All 18 journeys completed. Eight cold loads and 12 returns met their
budgets, compared with six and ten in the earlier full run. All six Studio
returns missed 100 ms and all six slow mobile cold loads missed two seconds.
The mobile Studio cold load via My Day took 3,463 ms in this pass, well
above the 1,944 ms median in the separate three-trial scroll check. None of
3,559 sampled SPA frames had an empty workspace. Office format selection
took 7.3 to 12.1 ms across six observations. All three Flows returns reused
the same iframe document. The navigation check still failed in each profile.
No hosted build was published or measured.

### Studio saved columns on return

Studio initializes the table from the current workspace's cached view when
available. A React Profiler test checks the first commit on remount and
fails if hidden columns flash before the saved selection appears. A fresh
view still applies when its revision changes. The initial applied filter
matches the list defaults so the grid avoids an extra state change on mount.

The isolated NAS ran three fresh Chromium contexts per profile with
100,000 contacts, My Day as the intermediate destination, scrolling and
row feedback enabled. Each pair compares the median in milliseconds on
the sidebar build with the median after initializing saved columns.

| Profile     | Cold before / after | Return before / after | Selection before / after |
| ----------- | ------------------: | --------------------: | -----------------------: |
| Desktop     |         2042 / 2132 |             114 / 103 |              28.5 / 59.8 |
| Mobile      |         1944 / 1940 |             103 / 106 |              25.7 / 22.9 |
| Slow mobile |         6922 / 7094 |              128 / 93 |              25.3 / 19.2 |

Four of nine cold loads, four returns and seven selections met the
individual budgets. Only one journey met every budget. Desktop selection
peaked at 90.8 ms. No blank frames appeared in 1,776 navigation samples
or 1,080 scroll samples. The highest per-run p95 scroll interval was
33.4 ms. Three trials per profile under variable host load cannot
establish a consistent speedup. The first-commit fix has separate test
coverage regardless of elapsed time.

After the nine completed journeys, the local development stack exhausted
its 4,096 MiB container limit during the save check. The first attempt
timed out and the browser needed to rejoin the restarted app's network
namespace. After both restarts, the simulated write rejection took
24.9 ms to show feedback and the retry took 39.8 ms. The edit survived
the rejection, received server acknowledgement and appeared after reload.
This check covers an IndexedDB write failure, not survival of an app crash.
The browser was then stopped and the isolated development stack's limit
raised to 4,608 MiB. Sustained stability at that limit remains unverified.

### Loading translations with their screens

The private bootstrap uses three messages shared with public forms. The
admin components use 23 shared settings messages. Studio's workspace,
audit panel and plugin frame use 144 shared automation messages. Each
full catalog imports its shared subset, preserving the same keys and
Spanish, English and Portuguese values for the other screens. Build
verification checks for separate public forms and automation entries
and rejects their inclusion in private startup and Studio records,
respectively.

On the isolated NAS, a Chromium resource trace with slow mobile emulation
reported 109 JavaScript and CSS requests and 887,813 transferred bytes
for the 100,000-contact Studio journey before splitting the automation
catalog. The next trace showed 109 requests and 861,138 bytes. The
32,412-byte automation resource was replaced by a 5,699-byte workspace
resource. These traces include transfer overhead and are separate from
the following single-run comparisons. Each cell shows cold / return
milliseconds via My Day.

| Profile     | Before splitting | Automation split only |
| ----------- | ---------------: | --------------------: |
| Desktop     |       1974 / 142 |            2203 / 102 |
| Mobile      |        2040 / 91 |             1984 / 96 |
| Slow mobile |       7023 / 101 |             6810 / 99 |

The six journeys sampled 1,134 navigation frames with no blank workspace.
The desktop cold time increased in this sample. The smaller transfer is
reproducible, but the timings vary with host load. Even a 26,675-byte
reduction saves only about 133 ms of transfer at 200,000 bytes per second.

The second change moved public form and settings translations out of
the private shell. On the NAS with Node 22.23.4, the build measurement
script reported these static dependency sizes before all three splits
and after all three. Compression uses Brotli quality 5.

| Entry          | Requests before and after | Bytes before | Bytes after |
| -------------- | ------------------------: | -----------: | ----------: |
| Boot           |                        13 |       245060 |      239666 |
| Private shell  |                        70 |       542006 |      524988 |
| Studio records |                       106 |       851252 |      807540 |

These entries overlap. Studio's total reduction was 43,712 bytes. At
200,000 bytes per second the remaining Studio dependency payload would
take just over four seconds to transfer even without round trips, API
traffic or rendering. The two-second slow mobile goal requires a smaller
initial dependency set or a different loading strategy.

### Five-module check after splitting translations

One full pass followed the automation change, then a second followed
the public forms and settings changes. Cells show cold / return times in
milliseconds from the second pass. The previous full check before any
translation changes appears under [Five-module check after deferring sidebar drag](#five-module-check-after-deferring-sidebar-drag).
Each pass used the isolated NAS with the 4,608 MiB development stack limit.

| Destination        |    Desktop |     Mobile | Slow mobile |
| ------------------ | ---------: | ---------: | ----------: |
| Office             |  1263 / 44 |  1591 / 31 |   4710 / 42 |
| Pages              |  1737 / 64 |  1663 / 42 |   6310 / 26 |
| Flows              |  2101 / 64 |  2029 / 36 |  12007 / 74 |
| Studio via My Day  | 2168 / 150 |  2009 / 96 |  7854 / 101 |
| Studio via Request | 2317 / 140 | 1992 / 176 |  6931 / 110 |
| Request            |  1839 / 66 |  1490 / 40 |   5086 / 42 |

The first pass met 10 cold and 13 return budgets out of 18, with zero
blank frames in 3,622 SPA samples. A separate build size measurement
ran briefly on the NAS during that pass. The second pass met seven cold
and 13 return budgets out of 18. No blank frames appeared in 3,632 SPA
samples. Every return reported zero script transfer bytes. Office format
feedback took 7.8 to 14.9 ms and all three Flows returns kept their iframe
document. All profiles still failed the overall performance check.

The second pass includes a repeated mobile profile. During its first
attempt the local Wrangler API proxy reported a lost network connection
and the development stack exited with code 1. Docker did not report an
out-of-memory kill. The interrupted attempt produced no complete mobile
report and is excluded from the table. The app and browser restarted
before the mobile retry and slow mobile run. The runner now saves
progress between journeys. Long-running stability remains unproven.

In separate desktop checks, selection took 55.8 ms and the p95 scroll
frame interval was 49.9 ms over 120 frames with no blanks. The simulated
save rejection produced feedback in 21.1 ms and preserved the draft.
Retry feedback took 74.9 ms, exceeding the 50 ms budget. The server
acknowledged the change and the saved value appeared after reload.
A separate Chromium coverage run found 390,577 of 580,610 UTF-16 code
units in the private app entry and 23,427 of 24,727 in the plugin frame
unused on first opening contacts. Coverage identifies candidates for
deferred imports. It does not imply code is safe to remove.

### Deferred Studio panels and large selections

Studio mounts the audit panel and installed plugin frame only on their
respective screens. Each has a loading fallback. The offline asset collector
also checks the modules in a shared chunk because a chunk imported both
statically and dynamically can lack a facade. Build checks require both
entries in the offline worker and exclude both from Studio list startup.
In an isolated fresh Chromium context the service worker cached both
modules and imported both successfully after the network was disabled.
This verifies local module availability, not access to an external plugin
service without connectivity.

One separate Studio via My Day trial per profile measured the following
first-load JavaScript bytes and cold / return times in milliseconds.
The contacts collection held 100,000 synthetic rows. Scroll and row
feedback checks were enabled.

| Profile     | Script bytes before / after |     Before |      After |
| ----------- | --------------------------: | ---------: | ---------: |
| Desktop     |             774866 / 765217 |  2232 / 93 |  2040 / 88 |
| Mobile      |             774866 / 765217 | 1854 / 104 |  2047 / 84 |
| Slow mobile |             778815 / 769170 | 7041 / 125 | 6622 / 107 |

The desktop selection took 114.2 ms after the split. Individual timing
samples varied even though all three profiles transferred fewer bytes.

The shared Admin table now checks selected identifiers against a set of
current page IDs in a single pass. Only the header and checkbox cells
subscribe to this page selection. Clearing a page keeps other pages'
selections and preserves the distinction between numeric and string IDs.
A component test supplies 100,000 selected IDs and verifies the header
toggle, row state and absence of repeated array membership scans. The
Studio bulk toolbar skips rebuilding the selected ID set when there are
no ambiguous deletion results to reconcile.

After the selection change, three fresh contexts per profile ran the same
Studio journey. These are medians in milliseconds. The browser clicked a
single checkbox on a page of 25 records, distinct from the component test
with 100,000 selected IDs.

| Profile     | Cold | Return | Selection | Worst selection | Median scroll p95 |
| ----------- | ---: | -----: | --------: | --------------: | ----------------: |
| Desktop     | 2055 |    108 |      34.4 |            55.2 |              33.4 |
| Mobile      | 1923 |     98 |      16.8 |            82.2 |              50.0 |
| Slow mobile | 6718 |     88 |      14.6 |            22.3 |              16.8 |

Four cold loads, four returns and seven selections met their respective
budgets. Two complete journeys passed every check. No blanks appeared
in 1,783 navigation samples or 1,080 scroll samples. No scripts transferred
on return. These timings still miss the performance goals on some runs.

### Feedback during validation and retries

The standard record editor and step wizard now show a spinner and disable
the clicked button immediately while the form engine validates. Only the
button updates for this initial state. It keeps the original label until
the save starts. Validation errors allow correction. The pending state is
scoped to the editor, step and save attempt, so an obsolete validation
cannot unlock the next attempt. The conversation wizard has its own
submission path and is outside this change.

The browser checked the dedicated save probe after returning from My Day.
The first write deliberately failed in the IndexedDB outbox. Each cell
reports time to the first visible response for rejection / retry in ms.
The intermediate run added immediate validation feedback. The last build
also isolated the validation callback across retries. These are individual
observations, not a latency distribution. A separate earlier desktop run
before changing the button measured 480.3 / 23.5 ms. Server acknowledgement
and persistence after reload were checked separately from visual latency.

| Profile     |      Before | Intermediate | With retry isolation |
| ----------- | ----------: | -----------: | -------------------: |
| Desktop     | 22.7 / 27.6 |  22.0 / 28.3 |          68.5 / 49.2 |
| Mobile      | 45.5 / 46.4 |  31.4 / 30.3 |          45.3 / 28.6 |
| Slow mobile | 43.7 / 18.1 |  32.2 / 21.0 |          30.2 / 24.0 |

All nine checks retained the draft, confirmed the retry on the server and
found the updated value after reload. The final desktop rejection missed
50 ms. The new component tests separately check the synchronous button
state before validation finishes, suppression of duplicate clicks and a
delayed callback arriving while the next attempt is pending.

Two more desktop trials on the final build measured 118.9 / 46.2 and
30.2 / 44.4 ms. Both recovered and persisted the edit. The three-run
desktop medians were 68.5 ms for rejection and 46.2 ms for retry. The
synchronous button state does not guarantee a frame will be painted within
50 ms under load.

### Flows dashboard and route loading

The dashboard is the initial Flows destination. The router loads other
pages inside the existing guards and layouts. Build verification measures
the embedded HTML's static JS and CSS closure separately from Admin when
Flows is enabled. It checks that the workflow list and both editor bundles
are deferred. The current regression ceiling is 215,000 gzip bytes. See
[Flows catalog overlap and dashboard dependencies](#flows-catalog-overlap-and-dashboard-dependencies)
for the latest measurements.

The navigation probe now requires the visible **View Workflows** link
inside the dashboard statistics card. Earlier checks accepted any button,
including the navigation or error UI. The parent script metric excludes
iframe resources. The separate frameJsBytes field counts transferred
JavaScript in the visible same-origin frame during the step, using absolute
resource timestamps to exclude earlier downloads on retained returns.
Use the following additional check with a seeded tenant and the private
test credentials described above.

```sh
node scripts/navigation-perf/measure-navigation.mjs --base http://127.0.0.1:15186 \
  --route-flows '/savia-flows?tenantId=18' --journey flows-myday-flows \
  --profile slow-mobile --flows-routes --check --out /tmp/flows-slow.json
```

The optional check opens the list and then templates after the timed
dashboard return. It waits for each search input. These initial page
times (workflowsMs and templatesMs) include Playwright click dispatch and
visibility polling. The additional workflowsFrameMs and templatesFrameMs
fields use the iframe clock from the click event timestamp to the first
animation frame with a visible search input. This estimates when the control
can be painted. It does not measure presentation on physical hardware or
completion of background requests. Both measurements are separate from the
dashboard return and click feedback budgets.

The following NAS comparisons use the stricter readiness condition for
both builds. The baseline and first split each had one trial per profile.
The next column shows medians over three fresh contexts per profile
after also deferring the node catalog until creation. Times are cold /
return in milliseconds. The final two columns show first visits after
the return, also medians in milliseconds.

| Profile     |     Before | Pages split | Catalog on intent | Workflow list | Templates |
| ----------- | ---------: | ----------: | ----------------: | ------------: | --------: |
| Desktop     |  2449 / 41 |   1614 / 79 |         1672 / 61 |           498 |       489 |
| Mobile      |  2012 / 65 |   1556 / 43 |         1517 / 47 |           423 |       537 |
| Slow mobile | 10766 / 53 |   6566 / 50 |         6545 / 51 |          1000 |       892 |

The iframe transferred 991,529 script bytes before splitting routes,
192,468 after splitting and 193,197 with the catalog change. All nine
catalog trials reused the same iframe document. Six cold loads and eight
returns met their targets. One slow mobile return took 117 ms. None of
1,867 sampled SPA frames showed an empty workspace. The separate route
check before deferring the catalog took 5,331 ms to first open the list
on slow mobile. One sample cannot isolate the impact of the catalog.

A separate desktop probe observed no node catalog request on the
dashboard or list and one request upon opening the creation dialog.
Chromium reported 45,898 transferred bytes and 267,435 decoded bytes.

A final build also kept the draft on an unconfirmed workflow creation.
A desktop probe intercepted the POST and returned HTTP 503. The dialog
retained the typed name and showed the warning. Only one POST was
intercepted and no workflow was created.

| Final build | Cold / return (ms) | First list (ms) | First templates (ms) |
| ----------- | -----------------: | --------------: | -------------------: |
| Desktop     |          1429 / 75 |             427 |                  928 |
| Mobile      |          1379 / 54 |             424 |                  557 |
| Slow mobile |          6522 / 43 |            5429 |                  907 |

The final check transferred 193,274 iframe script bytes per cold load
and zero on return. All three contexts retained the iframe. No empty
workspace appeared in 633 sampled frames. The 5,429 ms first list visit
on slow mobile shows the earlier slow outlier can recur despite removing
the eager catalog request. That delay and the cold load are still open.

### First visit to the workflow list

Three diagnostic runs on the previous build with slow mobile emulation
found the list search input at 388, 422 and 395 ms after the click.
The corresponding automation times were 905, 921 and 944 ms. Two more
runs using the permanent probe measured 408 and 389 ms in the iframe.
An earlier probe with an incorrect dashboard selector timed out and was
excluded. These five samples did not reproduce the occasional five-second
delay.

The dashboard now starts loading the list module 250 ms after successful
statistics rendering on eligible connections. A trial with only a dynamic
import still took 337 ms on slow mobile and 347 ms on desktop. The local
Wrangler API disconnected during the following mobile run. After restarting
the isolated stack, the next build also rendered an already resolved list
component synchronously. A cold direct visit still uses the route fallback.

On this build, frameJsBytes counts the iframe scripts transferred up to
dashboard readiness. The new settledFrameJsBytes includes background
downloads completed during the next 1.5 seconds too. Opening the list
immediately or enabling data saver may leave the module unloaded at click
time. The benchmark opens the list after returning from My Day.

The following medians in milliseconds cover three new Chromium contexts
per profile. List and templates use the in-frame click measurement.
The last column retains the older automation timing for the list.

| Profile     | Cold | Dashboard return | List | Templates | List with automation |
| ----------- | ---: | ---------------: | ---: | --------: | -------------------: |
| Desktop     | 1462 |               57 |   54 |       408 |                  143 |
| Mobile      | 1567 |               48 |   39 |       406 |                  110 |
| Slow mobile | 6552 |               39 |   43 |       682 |                  125 |

Every context transferred 193,764 iframe script bytes by readiness and
214,395 after settling. The additional 20,631 bytes are paid even if the
user never opens the list. All nine returns reused the iframe with zero
script bytes. No empty workspace appeared in 1,855 sampled navigation
frames. All nine dashboard returns took less than 100 ms. All three slow
mobile cold loads exceeded two seconds. List frames ranged from 34 to
82 ms, with two desktop samples above 50 ms. No five-second list delay
occurred in this series. Its original cause remains unconfirmed.

### Shared UI and private shell dependencies

The build comparison uses the same local API configuration before and
after separating optional controls and booking translations, then grouping
small modules. Each cell gives static JS and CSS file count / Brotli bytes.
These file counts exclude requests for data, fonts, icons referenced from
HTML and the Flows child document.

| Entry          |        Before |        After |
| -------------- | ------------: | -----------: |
| Boot           |  13 / 239,669 | 12 / 191,242 |
| Private shell  |  70 / 525,131 | 55 / 510,799 |
| My Day         |  93 / 607,438 | 77 / 593,554 |
| Studio records | 105 / 798,311 | 89 / 783,877 |

The first variant without a shared UI vendor reduced boot to 214,490 gzip
bytes but still needed 75 files for the private shell. The next variant
reduced that count to 51. It also pulled the session hooks into boot
because public update recovery uses the same connectivity module. That
variant was discarded. The final build uses 203,059 gzip bytes for boot
and 547,543 for the private shell. The previous build used 261,720 and
569,460 respectively.

The isolated NAS ran the six journeys once per profile on each build.
The same local tenant contained 100,000 contacts. The table reports
cold / return milliseconds before and after. The two Studio rows use
different intermediate destinations. Each cell is a single observation.
The browser emulated mobile displays and network limits without throttling
CPU. These are local measurements only.

| Destination        | Desktop before | Desktop after | Mobile before | Mobile after | Slow mobile before | Slow mobile after |
| ------------------ | -------------: | ------------: | ------------: | -----------: | -----------------: | ----------------: |
| Office             |      1154 / 43 |     1220 / 39 |     1193 / 64 |    1118 / 34 |          4817 / 29 |         4502 / 33 |
| Pages              |      1713 / 40 |     1378 / 38 |     1391 / 17 |    1324 / 31 |          6335 / 29 |         6148 / 35 |
| Flows              |      1620 / 63 |     1839 / 75 |     1452 / 48 |    1410 / 52 |          6652 / 49 |         6411 / 38 |
| Studio via My Day  |     2723 / 121 |    2090 / 135 |    1880 / 139 |    1779 / 97 |          6786 / 97 |        7566 / 106 |
| Studio via Request |     2327 / 140 |    2097 / 176 |    2083 / 133 |   2376 / 122 |         6774 / 104 |        6728 / 104 |
| Request            |      1630 / 61 |     1442 / 52 |     1520 / 39 |    1225 / 40 |          5105 / 38 |         4909 / 47 |

Before the change, 9 of 18 cold loads and 13 of 18 returns met their budgets.
The browser observed 0 blank frames in 3,578 navigation samples.

After the change, 9 of 18 cold loads and 13 of 18 returns met their budgets.
The browser observed 0 blank frames in 3,618 navigation samples.

Request counts fell by 12 to 20 per cold load.
Cold loads improved in 14 of 18 paired observations.
Counts include completed and failed requests through the 1.5 second
settling window. Office formatting feedback took 7.2 to 12.2 ms on the
final build. All six slow mobile cold loads still exceeded two seconds.
Studio via My Day on slow mobile rose by 780 ms. Its desktop and mobile
cold loads improved, while Studio via Request regressed on mobile.
Desktop Office and Flows also regressed. These single runs cannot separate
scheduling and service variability from the effect of the bundle changes.

A separate Chromium smoke test opened the four tokenless public paths for
forms, bookings, pages and quotes. The local proxy serves development HTML
on those paths, so the test supplied the built index from the same NAS
origin to each navigation while keeping the requested path. It checked
the invalid-link alert and switched the document language to English.
No API call, private app entry, default session module, session hooks,
external request or page error was observed. This checks the public
entry only. Valid tokens and hosted routing were outside this test.

After the paired measurements, synchronizing the repository Vite config
over the NAS fixture removed its static file middleware. The local Vite
process was killed while re-optimizing dependencies. The isolated fixture
was restored with the new grouping rules and dependency discovery disabled.
Keep this middleware and the benchmark settings separate from the application
config when syncing the test instance. Admin and Flows HTML checksums matched
the local build again. The four public entry probes passed again.

A fresh authenticated desktop Studio check after restart measured 2,465 ms
cold, 88 ms on return and 51.6 ms to show a row selection. The 100,000-contact
collection rendered a page of 25 rows. Scrolling covered 1,041 pixels with
a 50 ms frame interval at p95. No blank was detected in 120 scroll samples
or 181 navigation samples. The cold load and selection exceeded budget.

### Studio table rendering and language changes

Three diagnostic returns from My Day tracked local reads and the first
table mutation in Chromium. The profile lookup began 24–26 ms after
navigation. The replica authorization state read itself took less than
one millisecond after opening the database. The first record button
appeared in the DOM at 71, 75 and 105 ms. The visible table checks
completed at 111, 97 and 127 ms. The interval includes browser layout,
React updates and sampling overhead. These diagnostic runs are separate
from the comparison below. The authorization check remains in place.

Studio now reuses the records component when its parent updates without
changing the collection, editor preview or callbacks. Field ordering
and visible columns stay stable across unrelated state changes. Row
actions share the table's translation subscription. The Studio locale
provider observes the same store as the admin context. Previously, its
asynchronous language switch replaced the mounted table. A component
test switches from Spanish to English and checks that the same action
button changes its accessible label, the selected row stays checked,
scroll position is preserved and no second list read occurs.

The paired runs use three fresh Chromium contexts per profile and build
on the isolated NAS. They open 100,000 synthetic contacts, visit My Day,
return to Studio and exercise scrolling, row selection and keyboard
focus. Each cell shows the median before / after in milliseconds.

| Profile     |        Cold |    Return | Row selection |  Scroll p95 |
| ----------- | ----------: | --------: | ------------: | ----------: |
| Desktop     | 2053 / 2158 | 104 / 137 |   44.9 / 59.2 | 33.3 / 49.9 |
| Mobile      | 1793 / 2170 |  100 / 92 |   31.1 / 29.4 | 33.4 / 49.9 |
| Slow mobile | 6470 / 6683 |   97 / 98 |   17.0 / 20.2 | 16.8 / 33.3 |

Before the change, three cold loads, three returns and eight selections
met the budgets. After the change, two cold loads, four returns and six
selections met them. One journey in each set passed every threshold.
Neither set showed a blank frame during navigation (1,684 before and
1,610 after) or scrolling (1,080 frames per set). The slowest desktop
return rose from 112 to 362 ms. No script downloads occurred on return.

To check the unusually slow desktop return, a separate run alternated
the builds in order A, B, B, A, A, B with new contexts. A is the previous
build. Its returns took 99, 106 and 326 ms. B took 150, 96 and 108 ms.
Median selection time was 41.9 ms on A and 47.8 ms on B. Neither set
establishes a consistent desktop latency improvement. The locale fix and
shared row subscription eliminate a reproducible remount and redundant
subscriptions, but the timing target is still open.

The last B cold load took 11,727 ms, including 8,787 ms of browser long
tasks. Both earlier B runs transferred the same 745,854 script bytes
and had 293 and 424 ms of long tasks. The previous build also showed
variable cold starts (1,892 to 3,683 ms). After the series the browser
container reported CPU throttling in 1,036 of 4,412 periods over its
lifetime. The cumulative counter cannot attribute a particular delay to
throttling. These outliers need profiling under controlled CPU load.

### Isolating browser CPU limits on the NAS

Pass `--cpu` to `scripts/navigation-perf/measure-navigation.mjs` for
navigation runs in a Linux cgroup v2 container with Chromium and the
Playwright runner together and the API in a separate container. This
option requires readable `cpu.max`, `cpu.stat` and `cpu.pressure` and
cannot be combined with `--save-fixture`. Keep the quota constant during
each capture. Summarize each quota separately with
`node scripts/navigation-perf/summarize-runs.mjs studio-myday-studio --scroll --row-feedback <reports...>`.

The report records the raw quota and period in microseconds. Each step's
`cpu` spans navigation through detection of useful content, excluding
settling. Its `feedbackCpu` spans the Playwright click through detection
of the checked frame. Both include automation overhead. Use the in-page
`feedbackMs` for the visual budget. CPU usage and throttled time can
accumulate across threads and exceed elapsed wall time. Pressure counts
time with at least one runnable task waiting for CPU, including waits
unrelated to quota enforcement.

The CPU probe also records browser cgroup memory and swap limits in
bytes (`max` means unlimited and `0` disables swap when used for
`memory.swap.max`). The summarizer rejects runs with different limits,
including comparisons of an unknown limit with a recorded value.
When Linux exposes memory pressure counters, `memoryPressureMs` reports
the change in cgroup memory PSI `some` and `hostFullMemoryPressureMs`
reports the change in `/proc/pressure/memory` PSI `full`. The latter
describes the system visible to the runner and cannot isolate the app.
Both are stall durations over the measured interval. Missing counters
are omitted and have zero samples in summaries. They are never treated
as zero-duration stalls.

On the four-core NAS, the browser had 1,600 MiB of memory and the
separate server had two CPUs and 4.5 GiB. Eight fresh desktop runs
alternated quotas A and B in order ABBAABBA with a 100 ms period.
Studio opened a page of 25 out of 100,000 synthetic contacts, visited
My Day, returned, selected a row and exercised scrolling. Times are
medians in milliseconds. Counts show trials with any throttling during
cold load, return and selection respectively.

| Browser quota |   Cold | Return | Selection | Throttled trials |
| ------------- | -----: | -----: | --------: | ---------------- |
| A, 1.5 CPUs   | 2027.5 |    120 |     45.85 | 4/4, 0/4, 3/4    |
| B, 2 CPUs     | 1740.5 |    119 |     38.75 | 4/4, 0/4, 0/4    |

Median aggregate cold throttling fell from 840 to 76 ms. All four B
loads and one A load met the cold target. All eight returns missed the
100 ms budget without encountering quota throttling during the measured
return. The shared host can still introduce scheduling delays. The
browser quota was restored to 1.5 CPUs.

### Formatting Studio cells

Studio shares at most 32 number and 32 date formatters per synchronous
batch, keyed by locale and formatting options. A microtask releases
them so subsequent batches use the current local time zone. No record
values are cached. Map detection skips scalars and text that cannot
encode a JSON object. Object candidates still pass schema validation.

In isolated Chromium at 1.5 CPUs, each trial formatted five columns
(date, local timestamp, USD with two decimals, COP with zero decimals
and percentage with one decimal). Six warmups preceded 18 measured
trials, rotating the three implementations across frames and balancing
es-CO, pt-BR and en-US. All output strings matched. Median computation
times exclude React, DOM updates and network access.

| Rows | Previous build | Shared formatters | Shared formatters and map check |
| ---: | -------------: | ----------------: | ------------------------------: |
|   25 |        9.35 ms |           2.40 ms |                         0.90 ms |
|  100 |       38.35 ms |           7.05 ms |                         1.65 ms |

Four more desktop trials used the updated build under quota A on the
same contacts journey. The table compares medians against the earlier
four A runs. These sequential groups cannot isolate the code change
from host load. The contacts page does not exercise the same five
columns as the computation benchmark.

| Desktop metric                     |  Previous |  Updated |
| ---------------------------------- | --------: | -------: |
| Cold load                          | 2027.5 ms |  2038 ms |
| Return                             |    120 ms | 103.5 ms |
| Row selection                      |  45.85 ms |  39.5 ms |
| Scroll frame interval p95          |     50 ms |  41.7 ms |
| Scroll intervals over 50 ms, total |    17/480 |    9/480 |

All four updated selections met the budget, with a maximum of 43.4 ms.
Two cold loads and one return passed. Only one journey met all targets.
No script bytes were transferred on return. The updated build had zero
blank frames across 736 navigation samples and 480 scroll samples.
With `--scroll`, the summary reports the distribution of per-trial p95
intervals and distances separately from the total counts of scroll
frames, blanks and intervals over 50 ms.

One additional run per emulated mobile profile used the updated build
without CPU instrumentation. Mobile measured 1,577 ms cold, 86 ms on
return and 26 ms for selection. Slow mobile measured 6,425 ms cold,
83 ms on return and 32.4 ms for selection. Neither showed blanks in
411 combined navigation frames or 240 scroll samples. The slow cold
load still missed the two-second target. These are local NAS results
only, with synthetic contacts and authentication excluded.

### Save isolation and lost acknowledgements

An experimental build moved the pending flag and draft preview to a
store per editor with synchronous subscriptions in the modal and table.
The alternating comparison below did not support retaining that change.
The application keeps React state scoped by write identity and restricts
previews by record ID, version and visible fields. A regression test
checks that the dialog disables closing during a write and allows
closing again after rejection while retaining the draft.

For a local fixture, add `--lost-ack` to the save recovery command to
exercise a committed write whose reply never reaches the application.
This flag requires `--save-fixture`. A Playwright route forwards the
synthetic retry to the real local API once without following redirects,
then replaces its successful response with a 503. The test waits for
background sync to retry without another click. The full POST body
(including mutation ID) must be identical and the server must return
the same committed version. Only a boolean replay result goes into
the report. The probe waits for the retry's outbox entry to disappear
before reloading so a pending overlay cannot satisfy the reload check.

The `phases` array follows the rejected click and retry in that order.
All values are milliseconds from the browser event timestamp.
`dispatchMs` is the start of the button listener, `disabledMs` is the
first observed disabled state, and `outboxMs` is the intercepted local
insert on the rejected attempt. The feedback budget still uses the
first animation frame observing a response. A DOM mutation alone
does not count as visible feedback.

The initial NAS comparison ran the previous build first and then the
editor-scoped build. Both used the local outbox rejection and explicit
retry after returning from My Day. The table shows feedback in milliseconds
for rejection / retry. Desktop values are medians of three trials per
build. Each mobile profile has a single observation per build.

| Profile     |    Previous | Editor-scoped |
| ----------- | ----------: | ------------: |
| Desktop     | 35.1 / 25.5 |   22.4 / 37.5 |
| Mobile      | 71.0 / 58.4 |   18.8 / 13.3 |
| Slow mobile | 42.9 / 45.3 |   66.4 / 24.4 |

All ten trials retained the draft, received the server acknowledgement
and showed the edit on reload. Both builds met the feedback budget for
eight of ten clicks. The editor-scoped build missed it on a desktop retry
(51.4 ms) and a slow mobile rejection (66.4 ms). The median time to the
intercepted outbox call rose from 85.6 to 264.1 ms on desktop. Shared
host memory pressure fluctuated substantially. During the first baseline
trial the host reported less than 1 GiB available and above 80% memory
pressure over ten seconds. These groups cannot establish a speedup.

One additional trial per profile on the editor-scoped build simulated
a lost acknowledgement with `--save-fixture --after-return --lost-ack`.
All three recovered automatically with identical mutation bodies and
versions. The probe verified the outbox entry was gone and the updated
value survived reload. Rejection / retry feedback took 24.2 / 56.2 ms
on desktop, 31.6 / 19.3 ms on mobile and 27.1 / 34.2 ms on slow mobile.
The desktop retry spent 32.1 ms reaching the click listener. These
timings exclude background retry and server processing. The simulated
503 replaces a successful local response. Permanent permission denials
and conflict resolution are separate scenarios.

The save runner atomically replaces any earlier report with an
`incomplete` startup marker before launching Chromium. Caught failures
record the last stage reached without writing form values, raw exceptions,
credentials or URLs. A hard process exit can leave the startup marker.
Exclude incomplete samples from duration medians and count them as failed
attempts. Use a different report path for each run.

A first alternating desktop comparison stopped on its second trial.
The local API process exited with status 1 after returning a successful
push and before the browser completed its reload check. The isolated
stack restarted. The browser's previous network namespace could no
longer reach the app and was recreated by restarting the browser
container. The logs did not establish a root cause. The first trial
had completed in 33.7 / 22.0 ms. The second timed out. Neither trial
is included in the subsequent series.

After recovery, six fresh desktop contexts ran in order ABBAAB.
A was the previous build and B the experimental editor-scoped store.
Every trial recovered its draft, acknowledged the retry, cleared the
corresponding outbox entry and showed the saved value after reload.
The local stack did not restart during the repeat. Times are medians
in milliseconds except for the maximum and click counts.

| Build | First feedback | Retry feedback | Worst feedback | Time to rejected insert | Clicks under 50 ms |
| ----- | -------------: | -------------: | -------------: | ----------------------: | -----------------: |
| A     |           39.3 |           57.8 |           86.5 |                   190.3 |                2/6 |
| B     |           68.2 |           96.9 |          132.9 |                   216.3 |                2/6 |

The shared host and small sample make causal attribution uncertain.
The experimental store increased complexity and showed worse medians
in this run, so it was removed. The feedback budget remains open.

The retained build matched A's Admin and Flows HTML checksums. A final
lost-acknowledgement pass ran once per emulated profile on this build,
with a fresh authenticated context each time. All three retained the
draft, replayed the same mutation and version, removed the acknowledged
entry and showed the change after reload.

| Profile     | Rejection feedback | Retry feedback | Time to intercepted insert |
| ----------- | -----------------: | -------------: | -------------------------: |
| Desktop     |            21.8 ms |        35.4 ms |                  2118.9 ms |
| Mobile      |            74.5 ms |        54.6 ms |                   242.9 ms |
| Slow mobile |            31.7 ms |        28.3 ms |                   238.3 ms |

Four of six clicks met the feedback threshold. The desktop insert
outlier occurred after the first frame and before the simulated local
failure. This interval includes form processing, local transport checks,
transaction scheduling, reads and work ahead of the outbox insert.
It does not measure disk write latency or server acknowledgement.
A fast first frame alone cannot establish that the local save completed
promptly. Separating these stages under concurrent replication remains
an open profiling task.

### Concurrent IndexedDB writes during a pull

The first intercepted save now includes a bounded trace in `phases[0]`.
The `reads` array shows up to 16 matching read-only requests. Other
components can read the same probe while the save is pending.
`writeTransaction` contains only the matching requests from the
transaction that attempted to add the probe to the outbox. Start and end
times are relative to the click. The interval includes IndexedDB queueing
and scheduling before the success callback. It cannot isolate disk time.
No record contents or database names are written to the report.

To compare two revisions, build one browser IIFE per checkout. From
the previous checkout run the first command and from the updated checkout
run the remaining commands. Supply Playwright as in the navigation probe.

```sh
bun run --cwd apps/admin esbuild src/local-data/store.ts --bundle --format=iife --global-name=oldStore --minify --outfile=/tmp/before-store.js
bun run --cwd apps/admin esbuild src/local-data/store.ts --bundle --format=iife --global-name=newStore --minify --outfile=/tmp/after-store.js
node scripts/navigation-perf/measure-local-writes.mjs /tmp/before-store.js /tmp/after-store.js
```

Chromium runs both stores in separate disposable databases with service
workers and external requests blocked. Two warmups precede 12 measured
pairs with alternating execution order. Each trial applies 250 contacts
while a draft in another collection is pending and schedules a new note
one millisecond after starting the pull. It verifies a pulled row, the
draft, each new note and the outbox count. The NAS browser had 1.5 CPUs
and 1,600 MiB. These local medians exclude the app shell, HTTP and D1.

| Interval                          |  Previous |  Updated |
| --------------------------------- | --------: | -------: |
| Pull                              | 357.15 ms | 54.90 ms |
| Delay until save callback started |   1.10 ms | 22.15 ms |
| Save call through commit          | 363.05 ms | 31.05 ms |
| Pull start through save commit    | 364.25 ms | 58.75 ms |

The last row includes the longer timer delay incurred during batch
preparation. Its maximum fell from 434.5 to 71.7 ms. The previous store
processed every record sequentially when any mutation was pending.
The updated store checks the page against protected IDs before batching.
It also queues independent reads together after the write capability check
and reuses the checked metadata to build sort keys. No schema change is
required.

### Save preflight under concurrent replication

Three desktop runs per build on the isolated NAS used
`--save-fixture --after-return --lost-ack`. The dedicated synthetic
save row shares the workspace with 100,000 contacts. The baseline
median time from click to intercepted insert was 177.4 ms. With the
disjoint-page optimization alone it was 217.4 ms. The optimization
applies when an unrelated mutation is already pending, while the first
rejected save normally starts with an empty queue.

In one 1,064.7 ms attempt the first read-only metadata lookup started
21.7 ms after the click and returned at 516.9 ms. The first metadata
lookup in the write transaction ran from 544.7 to 1,057.2 ms. Updating
the local record took 1.1 ms. Successive reads in separate transactions
can each queue behind a pull. This trace does not identify the specific
operation holding the database or establish the cause of the earlier
2,118.9 ms outlier.

The next build groups validation and enqueueing of local creates and
edits into a single read-write transaction. Network provisioning stays
outside it. The probe still rejects the first outbox insert and loses
the first successful server acknowledgement on retry. The application
must retain the draft and recover the same committed version.

| Desktop build, three trials each   | First feedback | Retry feedback | Click to intercepted insert |
| ---------------------------------- | -------------: | -------------: | --------------------------: |
| Baseline                           |        45.2 ms |        25.4 ms |                    177.4 ms |
| Batch disjoint pages               |        42.9 ms |        22.8 ms |                    217.4 ms |
| Batch pages and group local writes |        27.5 ms |        29.4 ms |                    129.8 ms |

The grouped build reached the intercepted insert in 86.4, 233.0 and
129.8 ms. All three traces placed preflight and enqueueing in the same
write transaction. The first metadata request in that transaction took
11.6, 204.0 and 99.7 ms, respectively. This removes the separate queue
boundary but still leaves a wait to enter the transaction. One of the
six desktop clicks exceeded 50 ms (66.2 ms). The small sequential
samples and variable shared host load limit generalization. Timings
are local to Chromium on the NAS and exclude authentication.

The final emulated mobile run measured 29.6 / 56.8 ms of feedback and
54.2 ms to the intercepted insert. Slow mobile measured 25.7 / 25.4 ms
and 101.3 ms to the insert. Across all five final runs, eight of ten
clicks met the strict visual budget. Every run preserved the draft,
replayed the original mutation without advancing the committed version,
cleared its outbox entry and displayed the saved value after reload.

### Private entry and shared controls

Admin imports the root component from `@/components/admin/admin`. Importing
it through the component index pulled optional form, drawer, selection
and table dependencies into the initial private chunk. Continue to use
the public component exports where needed in individual screens.
The build checks both the request count and the gzip size of the private
shell. The previous build failed the new 490,000-byte limit at 547,545
bytes. The retained build passed at 446,749 bytes. Both passed the
separate boot and offline Studio dependency checks.

| Static dependency set        | Requests before / after | Brotli bytes before / after |
| ---------------------------- | ----------------------: | --------------------------: |
| Boot                         |                 12 / 12 |             191237 / 191207 |
| Private shell including boot |                 55 / 51 |             510826 / 420354 |
| My Day                       |                 77 / 81 |             593583 / 506185 |
| Studio records               |                 89 / 99 |             784363 / 750765 |

Rows overlap. Brotli uses quality 5. The isolated change reduces the
private shell by 90,472 bytes (17.7%). With a 200,000-byte/s download
limit, 420,354 bytes still require over two seconds before accounting
for latency, additional route resources or application work. Consumers
of the optional controls may need more individual files, as seen in
Studio. A separate experiment deferred membership receipt validation
but reduced the shell by only 31 additional bytes because other startup
functions still require the schema library. That experiment was removed.

Use a separate JSON report for each full navigation run. Compare the
desktop, mobile and slow mobile profiles together. The command accepts
multiple trials per profile. Use the same URL, routes, CPU quota and
timeout in both groups. Each group must include all three profiles.

```sh
node scripts/navigation-perf/compare-navigation.mjs \
  before-desktop.json before-mobile.json before-slow-mobile.json \
  --after after-desktop.json after-mobile.json after-slow-mobile.json
```

The output includes per-journey medians, counts against the strict
budgets, Office click feedback, navigation continuity and script bytes.
Changes are updated medians minus previous medians. Missing measurements
give a null change. A missing journey counts as failed and incomplete.
The command exits with status 1 if the baseline is incomplete or a
candidate journey fails. A nonzero status still produces the comparison
when the inputs are valid. Save recovery runs separately. New navigation
reports preserve the requested Studio scroll and selection probes, including
partial runs. The comparison rejects mismatched probe settings, counts
missing required samples as failures and reports scroll frames separately
from navigation frames. For older reports without these flags, use
`summarize-runs.mjs` with the original `--scroll` and `--row-feedback`
options to check Studio coverage.

The following local comparison used the same isolated NAS tenant with
100,000 contacts and the updated IndexedDB code on both builds. Each
cell is a single cold / return measurement in milliseconds. Six
journeys ran per profile and build. Before the first baseline slow
mobile run completed any journeys, the local Wrangler API exited with
status 1 and the test stack automatically restarted. The browser lost
its connection to the stack. That interrupted attempt produced no
usable samples and was recorded separately. The complete slow mobile
profile was rerun after reconnecting the test browser.

The API also exited during the updated slow mobile run, after Office
and Pages completed. The four remaining journeys failed. Neither log
established the cause. That partial run was retained for the failure
count and the entire profile was repeated. The comparison table uses
complete profile runs only. Including both interrupted attempts adds
six incomplete baseline journeys and four incomplete updated journeys.

| Destination        | Desktop before | Desktop after | Mobile before | Mobile after | Slow mobile before | Slow mobile after |
| ------------------ | -------------: | ------------: | ------------: | -----------: | -----------------: | ----------------: |
| Office             |      1979 / 50 |     1080 / 45 |     1272 / 28 |    1200 / 67 |          4485 / 39 |         4095 / 22 |
| Pages              |      1375 / 34 |     1426 / 47 |     1677 / 28 |    1414 / 24 |          6076 / 30 |         5749 / 29 |
| Flows              |      1720 / 56 |     1385 / 66 |     1628 / 47 |    1643 / 68 |          6486 / 39 |         5993 / 51 |
| Studio via My Day  |     2476 / 154 |     2360 / 95 |     2002 / 95 |   1743 / 101 |         6639 / 141 |        6744 / 121 |
| Studio via Request |     1772 / 102 |    2106 / 153 |    1801 / 139 |    1791 / 88 |         6507 / 115 |        6626 / 123 |
| Request            |      1563 / 64 |    1549 / 100 |     1448 / 24 |    1309 / 30 |          4938 / 33 |         4559 / 49 |

Before the change, 10 of 18 cold loads and 13 of 18 returns met the targets.
The browser detected 0 blank frames in 3,620 navigation samples.

After the change, 10 of 18 cold loads and 13 of 18 returns met the targets.
The browser detected 0 blank frames in 3,616 navigation samples.

The browser downloaded less JavaScript on all 18 cold loads (median
reduction of 87,987 bytes) and no new scripts on return in either build.
Cold loads were faster in 13 pairs, with a median change of −127.5 ms.
Desktop Office improved by 899 ms and Flows by 335 ms. Desktop Studio
on the Request journey took 334 ms longer. Every slow mobile cold load
still exceeded two seconds. Returns were faster in only seven pairs,
with a median change of +7 ms. Four of the five remaining return misses
involved Studio. Office click feedback took 4.4–13 ms across the six
updated observations. A single pair per scenario cannot establish a
stable timing improvement. These measurements apply only to the isolated
NAS fixture.

### Workspace option reads during navigation

Account and tenant settings subscriptions previously scheduled separate
checks of the same availability query. The provider now shares one
200 ms timer across these listeners within the current session and query
scope. An update during a refresh queues a follow-up check. The opening
request can still be cancelled to replace an obsolete result. In the
regression test, three staggered acknowledgements across two workspaces
and one account produced four GETs including the opening read before
the change and two afterwards.

The isolated NAS desktop run used six fresh browser contexts per build
with the same synthetic tenant and 100,000 contacts. Counts cover
`GET /v1/workspace-options` across all three steps of each journey.

| Destination        | GETs before / after | Cold ms before / after | Return ms before / after |
| ------------------ | ------------------: | ---------------------: | -----------------------: |
| Office             |               3 / 2 |            1268 / 1256 |                  43 / 66 |
| Pages              |               3 / 3 |            1378 / 1423 |                  41 / 51 |
| Flows              |               3 / 2 |            1440 / 1496 |                  50 / 64 |
| Studio via My Day  |               4 / 1 |            2277 / 2072 |                 93 / 139 |
| Studio via Request |               5 / 1 |            2226 / 2060 |                118 / 117 |
| Request            |               3 / 1 |            1561 / 1473 |                  57 / 60 |

The two complete builds recorded 21 and 10 reads respectively and no
blank frames. A second baseline attempt overlapped the local asset
switch and was excluded. The windows end after the measured navigation
steps, so later background checks can fall outside them. An earlier
desktop run with the same baseline recorded 12 reads. The single pair
does not establish a stable percentage reduction or faster navigation.
Both Studio returns still exceeded 100 ms. Mobile profiles have not
been repeated for this specific change.

### Fixed Studio columns and work after navigation

Studio's fixed-width table filters hidden standard columns once per page
and reads the current record once per mounted row. It keeps custom column
components in the record context. Non-stacked rows skip generating mobile
field titles. Only the name field needs the extra wrapper for its styling.
The default 25 rows stay mounted. Larger pages retain measured virtual
rows. Regression tests change a record and hide a column while an action
has focus, with both three and 200 records.

The navigation probe also reports `afterUsefulLongTaskMs` for SPA steps
with Long Tasks API support. It adds the observed portions of long
tasks after the destination became useful, including the tail of a task
crossing that timestamp. The observation window includes the 1.5 second
settling period. This is main-thread occupancy during long tasks, not
input latency. The summary shows the distribution for returns and skips
missing measurements from older runs.

The isolated NAS ran the Studio to My Day round trip with 100,000
synthetic contacts. Three fresh browser contexts per profile and build
ran sequentially with 1.5 browser CPUs. The baseline finished before
the asset switch. Each cell compares the baseline and updated medians
in milliseconds. Scroll uses the median of the three p95 frame intervals.

| Profile     |        Cold |   Return |   Selection |  Scroll p95 |
| ----------- | ----------: | -------: | ----------: | ----------: |
| Desktop     | 2206 / 1901 | 122 / 90 |   52 / 59.1 | 49.9 / 33.4 |
| Mobile      | 1908 / 1829 | 106 / 89 | 18.5 / 32.6 | 33.4 / 49.9 |
| Slow mobile | 6571 / 6544 |  86 / 87 | 18.7 / 18.4 | 33.3 / 33.3 |

Cold successes rose from two to five out of nine, returns from four
to eight and selections from six to seven. The mobile return miss
was 107 ms. Two desktop selections exceeded 50 ms. Mobile scroll
intervals above 50 ms rose from seven to 15 out of 360. The baseline
sampled 1,792 navigation frames and the candidate sampled 1,759, plus
1,080 scroll frames each. Neither recorded blank frames. The small
sequential groups cannot separate host contention from rendering cost.
All three slow mobile cold loads remained above six seconds.

A separate validation of the new long-task probe ran once per profile on
the same updated build. The desktop, mobile and slow mobile returns took
136, 103 and 131 ms. Long tasks accounted for 366, 195 and 233 ms after
the useful frame respectively, out of 416, 195 and 273 ms in the full
return windows. The corresponding transitions to My Day recorded zero
long-task milliseconds after readiness. These observations do not
identify the responsible functions. Across both updated groups eight
of twelve returns met the target. The improvement was inconsistent.

### Keeping Studio responsive during initial replication

Two Chromium CPU profiles on the isolated NAS showed repeated IndexedDB
puts and string conversion for sort keys after returning to Studio. The
profiles included profiler startup overhead and were excluded from timing
comparisons. Studio still requests 250 documents per page. For pulls
disjoint from pending edits, the local store now prepares and writes 50
records at a time inside one IndexedDB transaction. The browser can
process input between database requests. Only a successful transaction
advances the cursor. A test rejects the second group and checks that
the first group's insert and replacement roll back, the cursor stays
unchanged and an unrelated pending draft survives.

The writer and query ranges share the same six-digit hexadecimal encoding
of Unicode code points. Two fixed ASCII lookup tables avoid allocating
arrays and converting every ASCII character to hex on every write.
Tests compare both index directions with the previous format including
empty strings, prefixes, non-BMP characters, lone surrogates and JSON.
No user values are retained in the lookup tables.

The local writes probe now measures the largest gap between callbacks
of a 5 ms timer, including the final interval through completion. Use
the original command with `--wide` for 13 fields instead of five. Each
case used two warmup pairs and 12 alternating measured pairs on the
same NAS browser, with a draft pending in another collection. Values
are paired-build medians in milliseconds. The timer measures scheduling
delays, which can include host contention.

| Record shape    | Largest gap before / after | Pull before / after | Save started before / after | Pull start through save commit before / after |
| --------------- | -------------------------: | ------------------: | --------------------------: | --------------------------------------------: |
| Five fields     |               23.70 / 9.10 |       53.40 / 52.90 |                21.70 / 4.85 |                                 55.95 / 55.15 |
| Thirteen fields |              54.20 / 12.65 |      106.85 / 95.75 |                53.95 / 9.90 |                                109.00 / 97.70 |

The concurrent save began sooner and waited longer inside its own call
for the pull transaction to finish. With 13 fields that interval rose
from 53.40 to 89.85 ms. The maximum total time with five fields rose
from 73.7 to 99.3 ms. With 13 fields it fell from 194.2 to 113.0 ms.

For the application comparison, each build ran the Studio via My Day
journey three times per profile in fresh contexts. The isolated NAS
fixture contained 100,000 contacts with 25 on screen. The table shows
baseline / candidate medians in milliseconds. The final column measures
the portion of long tasks after useful content appeared during the
return window. Zero means no reported long-task overlap.

| Profile     |        Cold |    Return |   Selection |  Scroll p95 | Long tasks after return |
| ----------- | ----------: | --------: | ----------: | ----------: | ----------------------: |
| Desktop     | 2018 / 2000 |   84 / 99 | 35.9 / 32.9 | 33.4 / 33.3 |                 315 / 0 |
| Mobile      | 1914 / 1949 |  90 / 105 | 18.6 / 18.5 | 33.4 / 16.7 |                 228 / 0 |
| Slow mobile | 6567 / 6502 | 125 / 105 | 29.0 / 24.9 | 33.4 / 16.8 |                 268 / 0 |

Baseline post-readiness overlap ranged from 167 to 353 ms. The new
build recorded zero in eight trials and 22 ms in one mobile trial.
Scroll intervals above 50 ms fell from 16 to four out of 1,080 per
build. No blank frames appeared during scrolling or across 1,760
baseline and 1,856 candidate navigation samples. All nine selections
per build met the visual target. Cold successes fell from four to three
and returns from five to four. Exactly 2,000 ms misses the strict cold
threshold. Shorter background stalls did not consistently shorten the
time to useful content. These sequential runs are sensitive to NAS load.

The loopback save probe observes the IndexedDB transaction's
`complete` event for the retry outbox insert. It reports
`phases[1].localCommitMs` from the retry click through that event.
A successful individual request is insufficient because the transaction
can still abort. The first simulated quota rejection remains separate.
One updated run per profile with `--save-fixture --after-return --lost-ack`
produced the following browser timings in milliseconds.

| Profile     | Rejection feedback | Retry feedback | Retry local commit |
| ----------- | -----------------: | -------------: | -----------------: |
| Desktop     |               33.9 |           20.7 |              614.0 |
| Mobile      |               35.0 |           89.5 |              225.4 |
| Slow mobile |               20.5 |           31.3 |               69.1 |

All three preserved the draft after local rejection, replayed the same
mutation after the simulated lost acknowledgement, confirmed the same
server version, cleared the outbox and showed the saved value after
reload. The mobile retry missed the visual budget. Local commit latency
remains variable and excludes the subsequent server acknowledgement.
These are the first end-to-end local commit measurements for this probe.

### Limiting contention while editing a Studio record

A local write first reads collection metadata in its read-write
transaction. That request can wait behind a snapshot transaction even
when the editor and the incoming records belong to different collections
in the same replica. In the retry probe, `phases[1].writeTransaction[0]`
tracks the first metadata read in the transaction that adds the synthetic
mutation to the outbox. Its interval includes scheduling and the lookup
itself. `outboxMs` records when the retry queued its insert and
`localCommitMs` measures the transaction completion event.

Opening a standard Studio record form or entering a value gives that
local store a 1.5 second editing window. While active, automatic
initial synchronization asks for up to 50 changes per page instead of 250. This releases the write lock between pages. The next request uses
the last committed server cursor. An in-flight page finishes normally.
Explicit collection reads and already hydrated collections keep the
normal page size. No edit data leaves the form through this signal.
The smaller pages can increase HTTP requests during continued typing.
The default page size resumes when typing stops and the window expires.

The isolated NAS ran `--save-fixture --after-return --lost-ack` with
100,000 synthetic contacts downloading alongside the save collection.
Each build ran three desktop trials, one mobile and one slow mobile,
in that order. Values are baseline / candidate milliseconds. Desktop
uses medians. The other profiles are single observations. The earlier
614 ms desktop commit was a separate run outside this comparison.

| Profile     | Rejection feedback | Retry feedback | Retry first read | Retry local commit |
| ----------- | -----------------: | -------------: | ---------------: | -----------------: |
| Desktop     |        33.4 / 26.3 |    40.8 / 31.4 |     104.0 / 11.8 |       144.3 / 62.5 |
| Mobile      |        56.5 / 49.0 |    26.1 / 29.4 |      127.5 / 5.9 |       155.9 / 51.7 |
| Slow mobile |        41.6 / 66.4 |    27.4 / 21.0 |        4.8 / 4.9 |        38.9 / 33.2 |

Each group met the feedback budget on nine of ten clicks. The updated
slow mobile rejection missed it. The median retry commit across all
five trials fell from 144.3 to 52.7 ms. All ten runs retained the
draft on rejection, replayed the same mutation after a lost response,
confirmed the original server version, drained the outbox and verified
the saved value after reload. The narrower synchronization window does
not guarantee a sub-50 ms frame or commit.

### Studio records startup on collections without rich text

The initial Studio view previously imported the Markdown parser even
when it only displayed scalar fields. A nonempty rich-text value now
loads the renderer on demand. React displays the source as escaped text
while it loads. A failed module request leaves that fallback in place
until the application reloads. The offline shell still includes the
renderer and its static imports. The build checks that the renderer is
separate from Studio records and My Day and limits the compressed
Studio records dependency set to 750,000 gzip bytes.

Studio shares 15 screen actions with the larger designer catalog. Eleven
supply additional captions and four preserve the previous precedence
over workspace translations. The record conflict UI obtains the same
Spanish, English or Portuguese locale from the application directly.
This removes the label editor's dependency on the full catalog from
the initial view. All 913 designer entries matched the original
translation tuples. Isolating the messages alone left an import through
the editor and increased the gzip size by 144 bytes. That intermediate
experiment was excluded from the browser comparison.

| Build                                  | Static requests | Gzip bytes | Brotli bytes |
| -------------------------------------- | --------------: | ---------: | -----------: |
| Baseline                               |              99 |     794225 |       751091 |
| Deferred Markdown                      |              98 |     759467 |       717393 |
| Deferred Markdown and designer catalog |              97 |     728053 |       687645 |

The isolated NAS ran three fresh Chromium contexts per build and
profile. Each opened 25 of 100,000 synthetic contacts, visited My Day,
returned to Studio, selected a row, tested keyboard focus and scrolled.
Each build finished before the next asset switch. The figures below
show cold / return medians in milliseconds. Measured script transfers
exclude stylesheets, API traffic and offline cache population.

| Profile     |   Baseline | Deferred Markdown | Both changes |   Cold JS bytes by build |
| ----------- | ---------: | ----------------: | -----------: | -----------------------: |
| Desktop     | 2122 / 156 |         2165 / 84 |   2089 / 124 | 716021 / 682023 / 651975 |
| Mobile      | 2026 / 120 |         1750 / 89 |   1766 / 113 | 716021 / 682023 / 651975 |
| Slow mobile | 6549 / 102 |         6404 / 93 |   6250 / 110 | 719653 / 685657 / 655599 |

All nine final cold loads transferred about 64 KB less JavaScript
than their baseline counterparts. The slow mobile median fell by
299 ms and still exceeded six seconds. No return fetched additional
JavaScript. Across the three builds, cold successes were 1, 3 and 2
out of nine. Return successes were 1, 7 and 2. Row feedback successes
were 9, 8 and 6. There were no blank frames across 5,511 navigation
samples and 3,240 scroll frames. The final desktop and mobile medians
for return were slower than the intermediate build. These small
sequential groups establish payload savings but cannot isolate the
timing effects from host load.

Two separate authenticated Chromium checks mounted the compiled field
in a dedicated container alongside the Studio table. A plain text
field requested neither the renderer nor the parser. A rich value
requested each once. With normal delivery the allowed link and bold
text rendered, the unsafe link was inactive and no image was inserted.
Blocking the renderer left the source visible without active markup.
The table remained available in both checks. An earlier standalone
probe incorrectly shared the application root and its results were
discarded. These probes exercised module delivery with service workers
disabled. Offline manifest inclusion was verified at build time.

## Studio workspace request scheduling on the isolated NAS

After the Studio permission check, the route schedules the parallel module
preloads in the next browser task. This gives the sidebar's existing
authenticated workspace lookup a chance to start before the imports
compete for connections. Cleanup cancels pending work when the route,
access or session state changes. The route issues no additional API call
and does not wait for a response before loading modules.

Cold navigation reports now include `workspaceCatalog` when the browser
observed a completed workspace fetch by readiness. Its three fields
measure the start relative to navigation, the total duration and the wait
from start until the first byte in milliseconds. A hidden first-byte
timestamp is reported as null. A missing entry does not imply zero cost.

With the same synthetic collection of 100,000 contacts, three fresh
slow-mobile Chromium runs per build used 150 ms of latency and 200,000
download bytes per second. A separate Resource Timing trace showed one
418-byte catalog transfer per cold load. Median catalog duration fell
from 2,091 to 499 ms. Median time to useful records fell from 6,238 to
6,065 ms. The first sidebar object request still took about 1.6 seconds
while code was downloading. Its overlap with other work explains why
the catalog savings do not translate directly into earlier rows.

The previous builds table supplies the desktop and mobile reference
for the same fixture. Slow mobile was remeasured immediately before
this change. Each row below summarizes three new runs in milliseconds.

| Profile     | Cold | Return | Row feedback | Scroll frame p95 |
| ----------- | ---: | -----: | -----------: | ---------------: |
| Desktop     | 2092 |     89 |         39.8 |             33.3 |
| Mobile      | 1701 |    116 |         23.2 |             16.8 |
| Slow mobile | 6065 |    102 |         25.0 |             16.8 |

Four of nine cold loads, three returns and seven row interactions met
their respective thresholds. Desktop cold loads ranged from 1,978 to
2,821 ms. There were zero blank samples in 1,856 navigation and 1,080
scroll frames. These small groups do not establish consistent desktop
or mobile gains. All tests ran locally on the NAS without changing the
existing application, Preview or production.

## Scoped Studio object catalog reuse

The sidebar and local transport previously used separate freshness
markers for the same object catalog. Studio could use a navigation
snapshot and still issue a background GET immediately after the sidebar
had fetched it. Both consumers now use the same permission-scoped key
and revalidation marker inside one workspace manager. At this stage concurrent misses
could still reach the network independently. The later cold read sharing
experiment below addresses sidebar-first requests. Explicit server reads and
socket catch-up remain independent. See [Studio query ownership](authentication-loading.md#studio-query-ownership)
for the offline migration behavior.

The navigation summary reports `studioObjectReads` for journeys starting
in Studio. It counts GET attempts for the exact tenant object catalog
path across all tenants, including failures recorded by Playwright.
A missing request map is excluded. The cold window includes 1.5 seconds
of settling after readiness. A lower count need not reduce time to useful
content because background revalidation can overlap rendering.

The first local series on the new build had four complete trials, a
slow-mobile trial where the selection checkbox was unavailable after
scrolling, and a mobile login timeout. The API stopped responding. The
app cgroup recorded two OOM kills at its 4.5 GiB limit. The checkbox
failure preceded the API outage and its cause is unconfirmed. These
partial results are separate from the repeat. No hosted environment or
other NAS app was changed.

The isolated app and browser restarted with the same CPU and memory
limits. The first slow-mobile login timed out during startup while the
authorization endpoint returned 503. The report retains this failure.
The comparison uses three completed cold runs per profile, including a
fourth slow-mobile attempt. Authentication occurs before the cold timer.
Each journey opened a page of 25 out of 100,000 synthetic contacts.
The reference group used the prior build with the scheduled preloads.

| Profile     | Median object GETs before / after | Cold ms before / after | Return ms before / after | Row feedback ms after |
| ----------- | --------------------------------: | ---------------------: | -----------------------: | --------------------: |
| Desktop     |                             2 / 2 |            2092 / 2350 |                 89 / 129 |                  44.1 |
| Mobile      |                             3 / 1 |            1701 / 1702 |                116 / 105 |                  36.6 |
| Slow mobile |                             3 / 2 |            6065 / 6201 |                102 / 149 |                  19.7 |

Recorded cold catalog requests fell from 23 to 16 across nine completed
journeys per build. All returns recorded zero object requests. The new
build had no empty frames among 1,841 SPA samples and 1,080 scroll
frames. The repeat had no further cgroup OOM kills. Timing results
remain mixed, particularly the slower desktop and slow-mobile returns.
The process restart and variable NAS load limit comparisons. The
request reduction has not established an improvement in perceived speed.

A separate desktop save after returning to Studio showed feedback in
34.1 ms on rejection and 20.5 ms on retry. The draft survived rejection,
replay after a lost acknowledgement was confirmed, the outbox cleared
and a reload showed the saved value. This run did not reuse the table.

## Responsive layout on the first render

A diagnostic round trip on the isolated NAS observed the following
browser timeline in milliseconds from the start of the return to Studio.
The probe watched IndexedDB requests and the first insertion of a table
row. Insertion precedes the visibility check. These instrumented samples
are separate from the repeated navigation runs.

| Profile     | Profile read | Database open | Authorization marker read | Table row inserted | Useful |
| ----------- | -----------: | ------------: | ------------------------: | -----------------: | -----: |
| Desktop     |        29–34 |         36–46 |                     48–49 |                 83 |    106 |
| Mobile      |         9–18 |         20–20 |                     21–24 |                 54 |     75 |
| Slow mobile |        16–25 |         29–31 |                     32–33 |                 59 |     79 |

The browser spent at most 10 ms opening the database in these samples.
The change leaves replica lifetime and authorization checks intact.
Previously every responsive hook rendered a desktop layout and set
state after mounting, even on desktop. The sidebar, Studio tenant
picker, breadcrumb, sort control and tenant list now read the browser's
media query synchronously. They share one change listener until the last
consumer unmounts. Regression tests check the initial renders on both
sides of the 768 px breakpoint, listener cleanup and sidebar content
mounting when the window expands.

The previous scoped-catalog group supplies the reference. Three fresh
Chromium contexts per profile repeated the 100,000-contact Studio to
My Day round trip on the new build. Cells show before / after medians
in milliseconds. The isolated app stayed running across the asset change.

| Profile     |        Cold |    Return | Row feedback |
| ----------- | ----------: | --------: | -----------: |
| Desktop     | 2350 / 2113 | 129 / 102 |  44.1 / 29.0 |
| Mobile      | 1702 / 1670 | 105 / 105 |  36.6 / 18.8 |
| Slow mobile | 6201 / 5931 | 149 / 104 |  19.7 / 21.5 |

All nine updated runs met the row feedback budget with a worst sample
of 42.9 ms. Only two cold loads and three returns met their targets.
No return downloaded additional JavaScript. The probe recorded no empty
frames in 1,858 SPA navigation samples or 1,080 scroll frames. Seven
scroll intervals exceeded 50 ms. The small sequential samples do not
isolate the layout change from NAS load.

A separate Chromium probe intercepted local HTML and asset requests to
compare the two builds at 390 px, 1,200 px and 390 px again. Both had
25 rows before and after resizing. Each mounted the desktop sidebar
once on expansion and removed it on return. Neither showed an initial
desktop sidebar in this authenticated route. Avoiding the initial extra
render was established by the hook tests. The probe cannot establish
that a desktop menu had previously flashed in Studio. Selection after
resizing took 24.8 ms before and 70.7 ms after in these single diagnostic
runs, outside the uninstrumented comparison above.

## Five-module check after responsive layout changes

These single-run local NAS measurements used the same isolated tenant,
100,000-contact Studio collection, Brotli, 1.5 browser CPUs and clean
Chromium contexts. Each cell gives cold / return milliseconds. The
intermediate screen was My Day except where specified. The command also
enabled `--scroll --row-feedback --flows-routes`.

| Destination        |    Desktop |     Mobile | Slow mobile |
| ------------------ | ---------: | ---------: | ----------: |
| Office             |  1050 / 50 |  1167 / 31 |   3952 / 35 |
| Pages              |  1437 / 32 |  1326 / 34 |   5645 / 17 |
| Flows              |  1633 / 42 |  1478 / 48 |   6024 / 51 |
| Studio             | 1936 / 132 | 1885 / 105 |   6023 / 89 |
| Studio via Request | 2027 / 169 | 1901 / 112 |  5995 / 152 |
| Request            |  1435 / 76 |  1198 / 29 |   4341 / 46 |

Eleven of 18 cold visits and 13 returns met their budgets. All five
return misses were in Studio. There were no empty workspace frames in
3,683 SPA samples. Office format changes took 9.6 to 12 ms. Five of six
Studio selections met the target. Selection after returning from My Day
on slow mobile took 59.6 ms. No hosted environments were measured.

### Pages and Request controls

Use `--control-feedback` to check Pages and Request on both the cold
visit and return. It also works with the full test grid. It does not
exercise the intermediate Request screen on the Studio round trip.
Compare reports with the same option. The summary includes
`controlFeedback` and checks both samples against the strict 50 ms limit.

```sh
node scripts/navigation-perf/measure-navigation.mjs --base http://127.0.0.1:15186 \
  --profile mobile --journey pages-myday-pages --control-feedback \
  --check --out /tmp/pages-mobile.json
node scripts/navigation-perf/summarize-runs.mjs pages-myday-pages /tmp/pages-mobile.json
```

The Pages probe starts on pointer down and waits for the expanded
button's own menu to intersect the viewport with nonzero opacity.
Escape dismisses the menu without selecting an action. In Request the
probe clicks Variables, waits for the selected tab to be visible and
restores Steps without editing or executing the flow. These measurements
sample animation frames and do not establish physical display latency.
Separate runs on the same build recorded these first / return response
times in milliseconds.

| Control           |      Desktop |      Mobile | Slow mobile |
| ----------------- | -----------: | ----------: | ----------: |
| Pages options     | 708.1 / 38.9 | 47.6 / 27.8 | 47.9 / 65.1 |
| Request Variables |  21.2 / 14.5 | 12.6 / 11.7 | 12.8 / 10.1 |

All six Request controls met the target, although the separate desktop
and slow-mobile route returns took 102 and 135 ms. Four Pages menu
openings met the target.

### Flows template search and result readiness

The dashboard now prepares both list modules after the existing
250 ms settling delay. Data saver, 2G and hidden tabs skip the warm-up.
This loads code only. The protected Templates route still owns the
organization's request. It can mount an already loaded module
synchronously. A direct visit can still wait for the code.
The 223,512-byte uncompressed dynamic icon module is deferred to the
cards. A static icon takes its place while the module loads or if its
download fails. Sorting no longer mutates the shared response.

The template search accepts typing while data is pending. The input
stays mounted and the arriving templates use the current filter.
The loading indicator occupies the results area. A unit test checks
focus, entered text and the actual matching link after loading.

With `--flows-routes`, the iframe records the first visible search frame
as `templatesSearchFrameMs` and waits for the same input to stop reporting
`aria-busy` for `templatesFrameMs`. This second interval includes loading
the list or its empty state. It excludes decorative icon completion.
The 50 ms feedback check applies to the workflow and template search
controls. Missing or inconsistent result timing also fails the check.
Keep these reports separate from dashboard-only runs.

The baseline used the full test grid above. The intermediate build prepared
the modules and deferred the icons but still waited for data to show the
input. Two isolated Flows runs per profile then exercised the same build
with early search. The last two columns give both observations, in order,
in milliseconds from the click inside the iframe.

| Profile     | Baseline results | Intermediate results | Early search | Early search results |
| ----------- | ---------------: | -------------------: | -----------: | -------------------: |
| Desktop     |              406 |                   99 |      43 / 32 |            131 / 157 |
| Mobile      |              397 |                  124 |      32 / 18 |            191 / 126 |
| Slow mobile |              663 |                  230 |      91 / 22 |            295 / 224 |

The dashboard transferred 193,764 iframe script bytes before this change
and 193,669 after it by readiness. After settling, the totals were
214,395 and 219,412 bytes. Preparing the second list costs 5,017 extra
bytes even for users who stay on the dashboard. All six final returns
reused the frame, downloaded zero iframe JavaScript and took 44–67 ms.
The first desktop cold visit took 2,815 ms and the second took 1,342 ms.
The corresponding mobile times were 1,311 and 1,299 ms and slow mobile
took 5,924 and 5,946 ms. The two groups showed substantial variability.
Workflow list feedback was 43 / 58, 97 / 27 and 53 / 58 ms respectively.
The new strict feedback gate failed the second desktop and slow-mobile
runs on that control. The second mobile run passed.

### Pages options menu on the isolated NAS

Three completed desktop repeats on the original Pages menu recorded
67.9, 114.8 and 54.2 ms for the first opening and 43.4, 72.7 and
60.7 ms after returning. A fourth attempt stopped before the first
screen measurement. The local Wrangler API process exited with code 1
after a workerd disconnect. The isolated stack restarted automatically.
The browser rejoined its network namespace and authentication was
checked before resuming. The original 708.1 ms outlier did not recur.

The Pages home options menu now opens and closes without an animation.
The change is local to this menu. A regression test checks Escape and
focus restoration. The following comparisons show first opening / opening
after return in milliseconds. Desktop uses the three completed repeat
medians above and three new runs. Mobile profiles use single observations.

| Profile     | With animation | Without animation |
| ----------- | -------------: | ----------------: |
| Desktop     |    67.9 / 60.7 |       51.3 / 29.7 |
| Mobile      |    47.6 / 27.8 |       39.9 / 40.9 |
| Slow mobile |    47.9 / 65.1 |       35.5 / 32.3 |

Eight of the ten new openings took less than 50 ms. The desktop misses
took 51.3 and 51.8 ms. Navigation had 1,034 sampled frames and zero
empty ones. A desktop return took 110 ms and the slow mobile cold load
took 5,591 ms. The stack restart and small groups limit timing comparisons.

### Combined local run with all interaction checks

The final combined run enabled `--control-feedback --scroll --row-feedback
--flows-routes`. It included the updated Pages menu and Flows template
search. The additional interactions differ from the earlier test grid, so
these observations are reported separately. Times are cold / return
milliseconds for a single trial per cell.

| Destination        |    Desktop |     Mobile | Slow mobile |
| ------------------ | ---------: | ---------: | ----------: |
| Office             |  1214 / 58 |  1156 / 31 |  4281 / 105 |
| Pages              |  1342 / 35 |  1261 / 19 |   9935 / 31 |
| Flows              |  1383 / 54 |  1627 / 37 |   6766 / 61 |
| Studio             | 2616 / 113 |  1753 / 90 |     Timeout |
| Studio via Request | 2087 / 116 | 1928 / 129 | 10417 / 155 |
| Request            |  1641 / 55 |  1165 / 34 |   4680 / 52 |

Ten of 18 cold visits and 12 returns met their budgets. Six journeys
passed every enabled check. There were no blank frames among 3,352
navigation and 600 scroll samples on completed journeys. Office and
Request each passed all six feedback checks. Pages missed all first
openings (61.4, 54.7 and 220.5 ms) but passed all three return openings.
All five completed Studio selections passed. Flows workflow frames took
72, 35 and 186 ms. Template search appeared in 38, 13 and 24 ms and
results followed at 159, 138 and 358 ms from the click.

During slow mobile, the Studio via My Day cold readiness check timed out.
The NAS host's ten-second memory pressure readings reached 82.87% some
and 48.23% full during this part of the test grid. The isolated app cgroup
recorded zero OOM kills and its restart count did not change. The
association does not establish the cause of the timeout.

A separate retry of Studio via My Day on slow mobile finished in 8,406 /
109 ms with 44 ms selection feedback and zero blank frames. Its 120
scroll frames had a 16.8 ms p95 and one interval above 50 ms. It does
not replace the failed observation in the test grid.

### Cold browser context and request attribution

The slow mobile Studio retry above included completions from the login
page, including calendar and booking requests. The navigation runner now
closes the login context before starting the first journey. Only the
cookies transfer to the new context. Every step counts requests that
both start and finish or fail during that step. Requests spanning steps
are excluded, so adding step counts will undercount total network activity.
Previous first-journey counts and timings are not directly comparable.
Cold reports now include same-origin JS and CSS filenames under
`/assets/`, transfer sizes and start/end times in milliseconds from
document navigation. Overlapping downloads share elapsed time.

The first isolated-context slow mobile trial reached the three Studio
journey steps and failed at RowHintClose. The browser was stopped during
host memory pressure before the final report was saved. This trial has
no usable timings and remains a failed interaction check.

A separate slow mobile navigation-only attempt timed out on first
readiness. For future cold failures, the runner now tries for up to two
seconds to save a `coldFailure` snapshot with the route match flag,
observed readiness marks and asset timings. A closed or unresponsive
page can prevent capture. The journey still fails regardless of partial
marks. The diagnostic was checked in local Chromium with an intercepted
document and a script containing a private query parameter.

### Starting the private session during HTML parsing

The production HTML now starts the existing refresh module on the online
home path only. The normal entry also imports the same module, so a blocked
inline script still has a fallback and the module runs once. The session
still checks the API origin and callback state. No token or user data is
embedded in HTML. The generation counters and logout notifications remain
shared between session code and the React hooks. The build checks the
early dependency graph for UI imports and a 20,000-byte gzip ceiling, and
includes the new entry in the private and offline dependency checks.

A discarded experiment deferred the public route layout. It reduced the
boot dependency set from 203,002 to 145,641 gzip bytes but delayed the
slow mobile public invalid-link view from a median of 1,458 to 1,957 ms.
The final approach keeps the public layout synchronous.

The local Chromium comparison used three fresh contexts per version,
a 390 × 844 mobile viewport, service workers blocked, loopback HTTP and
Brotli quality 5. The slow profile used 150 ms latency, 200,000 bytes/s
down and 93,750 bytes/s up. A fetch probe recorded the first refresh
start relative to navigation. The local server returned a synthetic 401.
This isolates startup scheduling without credentials or a backend. A
separate public invalid-link check waited for the alert and language
selector and checked that the page never initiated a refresh. Neither
probe measures authenticated Studio readiness.

| Local probe (median ms)   | Before | Early session |
| ------------------------- | -----: | ------------: |
| Mobile refresh start      |     47 |            49 |
| Slow mobile refresh start |  1,794 |         1,153 |
| Mobile public alert       |     58 |            65 |
| Slow mobile public alert  |  1,466 |         1,465 |

The slow mobile refresh began 641 ms earlier. The unthrottled measurements
did not show a speedup. All 12 public checks found a language selector
and no refresh. The four early modules total 6,448 gzip bytes. The full
private dependency set increased from 447,033 to 447,311 gzip bytes.
The final approach changes scheduling and shares existing dependencies.

On the isolated NAS the slow mobile baseline with a fresh cookie-only
context timed out. The route matched at 62,083 ms without a useful mark.
The last of 67 completed asset timings ended at 5,387 ms. This snapshot
cannot rule out pending requests. The updated run reached the 100,000-contact
table in 6,425 ms, returned via My Day in 99 ms, and showed selection in
13.8 ms. The refresh happened once. Navigation had zero blank frames in
236 samples. The 120 scroll samples had zero blank frames, 16.8 ms p95
and no intervals over 50 ms. Only cold readiness failed in this run.
Host memory pressure varied materially across the runs. A failed baseline
does not establish an end-to-end improvement.

Subsequent cold reports include the first completed refresh timing when
available. Cold failure snapshots also include status and timing for a
fixed list of completed API requests, grouped without tenant or collection
identifiers. Pending requests do not appear in Resource Timing.

A second series used the timing and status fields above on the same NAS
build. All times below are milliseconds, one trial per profile.

| Profile     | Refresh start / duration | First workspace catalog start | Studio cold / return |  Selection |
| ----------- | -----------------------: | ----------------------------: | -------------------: | ---------: |
| Desktop     |                288 / 169 |                           897 |          2,168 / 104 |       44.3 |
| Mobile      |                293 / 361 |                         1,008 |           2,572 / 96 |       21.1 |
| Slow mobile |              1,813 / 194 |                    Unobserved | Timeout / unmeasured | Unmeasured |

There were no blank samples across 382 SPA navigation and 240 scroll
frames in the two completed journeys. The scroll p95 was 16.8 ms on
desktop and 16.7 ms on mobile. Desktop had one interval over 50 ms.

The failed slow trial matched the Studio route at 62,926 ms. Refresh
returned HTTP 200, the only completed fetch in the diagnostic allowlist.
The 40 completed asset entries ended by 4,098 ms. Twelve files from
the expected private dependency set had no completed timing, including
the Dexie wrapper and extension registry. The snapshot cannot distinguish
missing requests from stalled downloads. NAS ten-second full memory
pressure reached 40.85% during this trial. No OOM kills were recorded
in the test application cgroup. The successful slow trial above and this
timeout are separate observations. Reliable slow startup remains open.

### Loading private dependencies alongside the entry

On the online home path, the production HTML now requests the static
private JavaScript dependencies after scheduling the session and common
entry. Module preloads do not run the private app. Public pages, offline
startup and callback paths skip these hints. The build derives the list
from static imports, excludes the shared boot and refresh dependencies,
and checks the HTML against the measured private dependency graph.
The current build schedules 35 additional JavaScript files early.
Dynamic imports remain behind the existing route and permission checks.

In a preliminary local slow mobile experiment, adding all the static
private scripts reduced app module evaluation time from 3,039 / 3,042
to 2,796 / 2,820 ms. Preloading just scripts over 20,000 raw bytes took
3,090 / 3,085 ms and preloading only smaller ones took 3,139 / 3,158 ms.

The sidebar now imports the 15 Pages messages it uses. Realtime draft
recovery imports just three messages. The full catalogs include those
same strings when their features open. The gzip dependency set decreased
from 447,311 to 434,775 bytes for the private shell and from 728,565 to
716,069 bytes for Studio records. These dependency totals exclude the
HTML itself, which includes the new hints.

Run the local comparison against each compiled directory using the same
Playwright configuration as the navigation runner.

```sh
node scripts/navigation-perf/measure-shell-start.mjs apps/admin/dist slow-mobile 3
```

The local server serves Brotli-compressed assets on loopback and returns
401 for refresh. It adds a mark at the end of the private app module in
memory. Each trial uses separate fresh Chromium contexts for the public
invalid form link and the private Studio URL. The public check requires
the alert and language selector and rejects requests for the private
app, private refresh dependencies or refresh endpoint. The private check
requires one app entry request. The first default-priority comparison below reports medians of three trials
in milliseconds. The timings measure module evaluation before authenticated
data and public alert visibility respectively.

| Profile     | App before / after | Public before / after |
| ----------- | -----------------: | --------------------: |
| Desktop     |            65 / 53 |               71 / 49 |
| Mobile      |            62 / 53 |               60 / 51 |
| Slow mobile |      3,026 / 2,707 |         1,462 / 1,471 |

A separate interleaved slow mobile series yielded 3,036 / 2,710 ms for
app evaluation and 1,162 / 1,159 ms for refresh start. The slow mobile
shell alone still exceeds two seconds. These synthetic results provide
no evidence of tenant data readiness or production latency.

#### Keeping the refresh request ahead of private preloads

The default-priority hints competed with the session refresh on HTTP/1.
In the first authenticated NAS trial, slow mobile refresh took 1,584 ms
and Studio cold / return took 6,406 / 94 ms. Raising the fetch priority
alone in two local Chromium experiments still left the refresh waiting
over 1,600 ms. Setting low priority on the private module preload links
let the session proceed while those scripts downloaded. The final build
leaves the refresh dependencies at normal priority.

The shell probe now records refresh timing via Resource Timing, checks
for a single refresh and limits network resources to the local server
using a document content security policy. Playwright request interception
changed scheduling in an exploratory test, so the comparison below uses
no interception. Slow mobile medians are for three fresh contexts per
version and route. Durations include browser queueing.

| Version                                | Refresh start | Refresh duration | Private evaluation | Public alert |
| -------------------------------------- | ------------: | ---------------: | -----------------: | -----------: |
| Before private hints and catalog split |         1,175 |              164 |              3,060 |        1,465 |
| Default-priority private hints         |         1,191 |            1,597 |              2,760 |        1,464 |
| Low-priority private hints             |         1,185 |              206 |              2,785 |        1,476 |

Desktop and mobile median private evaluation in the final local check
took 44 and 45 ms respectively. Neither includes a real sign-in. The
public checks found no private app entry or session startup request.

#### Authenticated Studio checks with low-priority shell hints

The separate NAS app served exactly the local compiled HTML and used the
100,000-contact collection. The initial set below used one run per profile
and the same readiness predicates as the default-priority trial.

| Profile     | Refresh duration | Studio cold / return |  Selection | Scroll p95 |
| ----------- | ---------------: | -------------------: | ---------: | ---------: |
| Desktop     |              124 |          3,492 / 147 | Unmeasured |     Failed |
| Mobile      |            1,269 |           5,535 / 95 |       14.4 |       16.7 |
| Slow mobile |              188 |          6,258 / 141 |         28 |       16.7 |

Desktop reported a browser evaluation failure at the scroll stage after
the return mark. It remains an incomplete journey. Both mobile runs
completed all interactions. Each recorded exactly one refresh. The slow
mobile refresh dropped from 1,584 to 188 ms in this pair, but the return
rose from 94 to 141 ms. These are individual observations under variable
NAS memory pressure. Neither establishes a stable change in total latency.

For subsequent `--scroll` runs, cold and return readiness now require a
visible data cell in an indexed row inside a visible scrollable viewport.
A table cell alone could also represent a placeholder or empty state. The
change prevents those states from satisfying the large-collection check.
The check still fails if scrolling becomes unavailable after the mark.

One repeat per profile on the same build used the stricter scrolling
criterion. These measurements are independent of the earlier observations
and retain the original targets. All timing columns are milliseconds.

| Profile     | Refresh duration | Studio cold / return | Selection | Scroll p95 | Intervals over 50 ms |
| ----------- | ---------------: | -------------------: | --------: | ---------: | -------------------: |
| Desktop     |               61 |           2,574 / 76 |      36.4 |       49.9 |                    2 |
| Mobile      |               59 |           2,257 / 93 |      18.9 |       33.3 |                    3 |
| Slow mobile |              186 |           6,254 / 77 |      32.3 |       16.7 |                    1 |

Each profile made exactly one refresh and failed only the cold readiness
check. All three returned in under 100 ms and showed selection in under
50 ms. No blank frames were observed in 613 SPA and 360 scroll samples.
The six long scroll intervals and the earlier desktop failure remain
relevant to smoothness. These single successful repeats do not establish
reliability. No other module's end-to-end results were refreshed in this
series. The earlier five-module test grid remains separate.

### Pages list and deferred document editor on the isolated NAS

The Pages list now loads independently of the editor, version history and
Studio metadata. Focusing or pressing a document link starts the editor
import. Opening a document directly also loads it. The title, save queue and
error recovery stay mounted while the editor loads. A regression test delays
the real editor import, changes the title, then verifies the original body,
versioned write and saved state. Provider and connection requests moved into
the document pane. Neither request appeared on the list in the new traces.
This moves work to the first document open. The list benchmark does not time
that interaction.

The Pages home static dependency graph fell from 87 to 68 files, from
719,269 to 462,708 bytes gzip and from 674,116 to 435,284 bytes Brotli.
The private shell grew by 652 bytes gzip and Studio records by 838 bytes.
The build check requires a Pages entry, caps its graph at 530,000 gzip bytes
and rejects eager editor, history or metadata chunks. The previous build
fails the new size check. Chromium recorded 669,440 → 427,334 JavaScript
transfer bytes on the first visit for all three profiles.

Each row compares one Pages → My Day → Pages journey on the isolated local
NAS before and after this change, with control feedback enabled. Times are
milliseconds. Menu feedback measures the first visible options menu after
pointer down. There was no Preview or production deployment.

| Profile     | Cold before → after | First menu before → after | Return before → after | Return menu before → after |
| ----------- | ------------------: | ------------------------: | --------------------: | -------------------------: |
| Desktop     |       1,521 → 1,861 |              54.9 → 134.3 |               38 → 57 |                37.0 → 25.6 |
| Mobile      |       1,741 → 1,408 |               45.9 → 47.7 |               28 → 28 |                23.7 → 30.2 |
| Slow mobile |       5,498 → 4,162 |               41.4 → 52.2 |               35 → 40 |                24.6 → 38.3 |

A second desktop run on the new build took 2,698 ms cold and 177.3 ms
to display the first menu, then 54 ms to return and 32.1 ms for the menu.
Cold long tasks totaled 466 ms before, 586 ms after and 1,530 ms on that
repeat. The host reported memory pressure and nearly full swap. The samples
cannot isolate its contribution. Desktop responsiveness remains a regression
risk despite the smaller download. Slow mobile still misses the cold and
first-menu targets. No blank frames were observed during the sampled SPA
transitions. Cold starts have no blank-frame samples.

### Non-modal Pages options on the local NAS

The Pages list options menu no longer locks the document or disables outside
pointer actions. Clicking a folder while the menu is open follows the link
on the first click. Tests cover this behavior, Escape and focus restoration.
The document menu and archive dialog retain their previous behavior.

Both builds use the deferred document editor and no menu animation.
Each desktop column is the median of three trials. The previous build
includes the two desktop runs above and one more control with 64.0 / 43.1 ms
menu feedback. Mobile profiles have one trial per build. Times are in ms.

| Profile     | First menu before → after | Return menu before → after | New cold / return |
| ----------- | ------------------------: | -------------------------: | ----------------: |
| Desktop     |              134.3 → 39.2 |                32.1 → 22.3 |        1,398 / 41 |
| Mobile      |               47.7 → 28.4 |                30.2 → 23.6 |        1,507 / 35 |
| Slow mobile |               52.2 → 26.2 |                38.3 → 21.1 |        4,144 / 48 |

Nine of ten new openings met the 50 ms target. Desktop first openings
took 37.8, 39.2 and 63.0 ms. All five returns took under 100 ms and
none of the 1,043 sampled navigation frames were blank. Slow mobile still
missed the two-second cold target. Host memory pressure varied across
runs. The menu is mounted on interaction, so the faster desktop startup
cannot be attributed to this change. These local results do not establish
Preview or production performance.

### Deferring the assistant panel in the shared workspace

Only the assistant trigger and plugin subscription need to be available
on initial render. Focus or pointer down starts the panel import. Opening
the sheet starts the conversation import in parallel and shows a localized,
closable loading state. The thread hook first reads identity on open and
keeps its state across close and reopen. Its existing authorization and
principal change behavior still applies. The build check requires a separate
panel entry outside My Day and Studio startup and verifies its inclusion
in the offline shell. Tests cover keyboard activation, identity reads,
closing during a delayed import, reopening, history, and switching to a
plugin provider with an unsent draft.

| Static dependencies | Before (gzip bytes) | After (gzip bytes) |
| ------------------- | ------------------: | -----------------: |
| Private shell       |             435,440 |            426,536 |
| My Day              |             527,590 |            518,863 |
| Pages home          |             462,734 |            453,813 |
| Studio records      |             716,940 |            708,022 |

The shell dropped from 54 to 53 assets and from 409,074 to 400,767 Brotli
bytes. On slow mobile at 200,000 bytes/s, the compressed shell alone still
takes about two seconds at full throughput. The static measurements compare
adjacent builds. They exclude the first assistant interaction and service
worker installation. The browser journeys below block service workers.

The local NAS ran one trial per cell with 100,000 contacts, using
`--control-feedback --scroll --row-feedback --flows-routes`. Cells show
cold / return times in milliseconds. Studio requires interactive records
and scrollable content. Earlier full matrices used different readiness
criteria, so these timings cannot isolate the assistant change.

During the first slow mobile trial, Office recorded 4,074 / 671 ms and
73.3 / 11.2 ms formatting feedback. The local Wrangler API exited with
code 1 and the isolated stack restarted. Pages timed out and four further
journeys could not connect. The first report retains these failures and
222 sampled Office navigation frames. The app and API returned HTTP 200
after recovery. Chromium had to rejoin the restarted container's network
namespace before a fresh slow mobile trial. No shared service was restarted.

| Destination        |       Desktop |      Mobile | Slow mobile after restart |
| ------------------ | ------------: | ----------: | ------------------------: |
| Office             |    1,471 / 56 |  1,524 / 34 |                3,989 / 27 |
| Pages              |    1,602 / 40 |  1,532 / 27 |                4,188 / 53 |
| Flows              |   1,749 / 108 |  1,767 / 37 |                5,895 / 39 |
| Studio via My Day  | 2,798 / 1,843 |  2,185 / 97 |                6,404 / 97 |
| Studio via Request |   2,081 / 136 | 1,796 / 103 |                   Timeout |
| Request            |    1,553 / 65 |  1,558 / 46 |                4,118 / 57 |

Of the 18 cells above, 17 completed, nine met the cold target, 13 met the
return target and seven passed every enabled check. Office formatting,
Pages options and Request tab selection passed all 18 feedback checks.
Flows workflow feedback took 70, 41 and 71 ms respectively, with template
search at 25, 28 and 25 ms. All five completed Studio selections took
under 50 ms. No blank frames appeared among 3,472 navigation or 600 scroll
samples. Nine scroll intervals exceeded 50 ms. None of the completed cold
asset traces listed the assistant panel or conversation chunk.

The slow Studio via Request timeout recorded a catalog request with status
zero and 15,000 ms duration after successful refresh, identity, workspace
options and tenant workspace responses. The destination never became useful
within the navigation deadline. An isolated repeat of that journey took
5,692 / 132 ms, with 70.1 ms selection feedback and no blank frames in 216
navigation and 120 scroll samples. This repeat is separate from the table.

The desktop Studio return via My Day recorded two long tasks totaling
1,717 ms before readiness, zero after readiness and no new script transfer.
The slow mobile return on that route took 97 ms with 302 ms of subsequent
long tasks. Summaries and comparisons now include
`beforeUsefulLongTaskMs` for returns, subtracting post-readiness overlap
from total observed long-task duration within each trial. Missing coverage
is excluded. These measurements cannot attribute the stalls to a function.
The NAS experienced varying memory pressure, reaching 44.81% on the
ten-second memory PSI "some" metric during the repeat. No Preview or
production system participated.

### Recovering a stalled Studio catalog read

The shared API client now aborts a standard tenant catalog GET after
five seconds without response headers and makes at most one more attempt
under the original request deadline (normally 15 seconds). Both attempts
use the same path, credentials, token and caller cancellation. A stalled
request can still fail if the remaining time is insufficient. A slow
server may already have processed the first GET before cancellation.
No write, no-store read, query variant or HTTP error response is replayed.
An aborted caller, changed session generation, paused session reads or
offline browser suppresses the retry. Browsers without AbortSignal.any
keep the original single attempt. Tests cover both sidebar JSON reads
and the embedded transport, including a 403 with a stalled response body.

Run the recovery probe separately from normal latency measurements with
an authenticated local fixture. For example, use the existing local test
credentials and substitute the fixture's actual port and tenant.

```sh
node scripts/navigation-perf/measure-navigation.mjs \
  --base http://127.0.0.1:5173 --journey studio-request-studio \
  --route-studio '/studio?tenantId=18&object=contacts' \
  --scroll --row-feedback --stall-studio-catalog --out /tmp/catalog-stall.json
```

The probe is restricted to loopback. It holds the initial same-origin
catalog reads before headers, then lets retries reach the real local API.
The sidebar and Studio can issue independent reads. A first draft mistook
a concurrent read at 221 ms for a retry before cancellation at 347 ms.
The probe now matches attempts by request header object identity without
recording header values. Inspect `steps[0].catalogRecovery` for cancellation,
retry timing and HTTP status. The injected delay intentionally exceeds the
cold budget, which remains active. The summary rejects mixing injection
and ordinary trials.

On the isolated NAS with 100,000 contacts, Chromium held three initial
catalog reads in the desktop recovery trial. The matched request aborted
and retried at 5,002 ms, receiving HTTP 200. Studio became interactive at
7,898 ms, returned via Request in 155 ms and selected a row in 32.9 ms.
There were zero blank frames in 122 navigation and 120 scroll samples,
with one scroll interval above 50 ms. Memory pressure was high. The host
reported 56.86% ten-second PSI "some" during startup.

An ordinary slow mobile trial on the preceding build of this change,
before extracting the pause predicate, measured 6,159 / 103 ms with a
737.4 ms selection outlier, two long scroll intervals and zero blank
frames in 218 navigation and 120 scroll samples. This is an unresolved
responsiveness issue. Recovery under injection establishes neither steady
state speed nor the root cause of the previous 15-second stall. The final
private shell grew by 246 gzip bytes to 426,782 bytes. Only the isolated
local instance was updated.

### Concurrent Studio catalog reads and permission-scoped counts

When the sidebar starts a cold object catalog request first, the default
Studio table read can join that request under the same workspace manager,
session, tenant and permissions. Cancellation is independent until the last
subscriber leaves. A denial cancels both. Live catch-up, explicit no-store
requests and requests with extra headers stay independent. No in-flight
entry survives completion. This adds 248 gzip bytes to the private shell
and 338 to the Studio records closure.

The isolated NAS ran one Studio → My Day → Studio journey per profile
on each build with 100,000 contacts, scroll and selection checks. Times
are in milliseconds. This comparison precedes the server change below.

| Profile     | Cold before → after | Return before → after | Selection before → after |
| ----------- | ------------------: | --------------------: | -----------------------: |
| Desktop     |       2,366 → 2,786 |               83 → 75 |              31.7 → 62.9 |
| Mobile      |       1,935 → 1,982 |             105 → 134 |              14.5 → 21.4 |
| Slow mobile |       5,843 → 5,781 |             107 → 115 |              15.9 → 23.8 |

Each trial still recorded two cold catalog GETs and zero on return. These
runs show no consistent speedup. None of the 622 baseline or 592 candidate
navigation frames or the 720 combined scroll samples were blank. Scroll
intervals over 50 ms fell from five to two in this small group.

With catalog fault injection, two first attempts were held compared with
three previously. The first new trial received HTTP 200 but failed the
probe because the five-second timer, armed before the fetch hook, fired
4,999 ms after the hook began measuring. The probe now checks the actual
RequestTimeoutError and its 5,000 ms deadline in addition to allowing
one millisecond of measurement offset. A repeat confirmed timeout and
retry at 5,000 ms, HTTP 200, cold readiness at 7,373 ms, return at 137 ms
and selection in 30.5 ms. Navigation thresholds are unchanged.

For access-controlled catalogs the server now groups active counts by
tenant in sets of up to 99 authorized collection names. Both page and
collection read grants are required. Row-filtered reads keep the
principal-specific predicate and revisioned cache. A local Wrangler D1
route test measured 102 whole-collection count statements before and two
after for 102 fully readable collections. The test also checks a filtered
collection, missing page and collection grants, soft-deleted rows, empty
collections and a second tenant with the same object name. This is a
statement count comparison, not a hosted D1 latency measurement.

After the local API reloaded, a separate desktop smoke test of the
100,000-contact collection took 2,090 ms cold, 80 ms to return and 25.6 ms
to select a row. It recorded no blank frames in 200 navigation and 120
scroll samples, with five scroll intervals over 50 ms. This fixture
does not establish which count path ran or isolate the effect of the SQL
change. No Preview or production environment was updated.

### Studio record helpers and synchronous validation

The table and local data layer import record helpers, validation, and CSV
file naming directly. The designer still exposes the original exports.
The local write path can validate records synchronously inside an IndexedDB
transaction without fetching another module. The build rejects a designer
metadata chunk in the Studio records dependency graph and limits that graph
to 680,000 gzip bytes. The generated offline worker still includes the
designer metadata chunk for form use.

Across adjacent local builds, the dependency graph stayed at 100 assets
and dropped from 708,619 to 647,276 gzip bytes (8.7%) and from 668,735 to
609,624 Brotli bytes. The private shell went from 427,030 to 427,013 gzip
bytes. These figures exclude service worker installation.

The isolated NAS ran one cold Chromium context per profile and build on
the same local API with 100,000 contacts. The journey opened Studio,
visited My Day, returned to Studio, selected a row and scrolled. Times
below are milliseconds. The browser blocked service workers. Host memory
pressure varied across trials, so the timings cannot establish a typical
speedup.

| Profile     | Cold before → after | Return before → after | Selection before → after |
| ----------- | ------------------: | --------------------: | -----------------------: |
| Desktop     |       3,381 → 2,595 |              122 → 95 |              49.7 → 33.1 |
| Mobile      |       2,124 → 1,982 |              96 → 174 |              13.4 → 62.2 |
| Slow mobile |       5,759 → 6,285 |             112 → 126 |              13.2 → 22.6 |

The designer chunk appeared in all three baseline cold traces and none
after the change. Desktop and mobile module transfers fell from 634,047
to 574,936 bytes. Slow mobile fell from 636,202 to 578,598 bytes but took
longer to start. Only mobile met the cold target. Only desktop met the
return target, and mobile missed the selection target. Across both builds
there were no blank frames in 1,201 navigation and 720 scroll samples.
Both builds recorded six scroll intervals over 50 ms across all profiles.

The local build, three package type checks, 1,521 Admin tests, 462 Studio
shared tests, 41 targeted server tests and 48 navigation and build tests
passed. Preview and production were untouched.

### Pagination work during Studio row selection

The pagination controls now consume the pagination context plus the
visible row count and source offset. Studio passes stable page size
options. Selection changes with the same range no longer rebuild the
controls. Below the existing mobile breakpoint, the desktop page size
selector stays unmounted. Resizing back to desktop restores the current
size. The regression test covers a mobile first render, both resize
directions, selecting a row, and a source offset change with the same
row count. The Admin build, type check and 244 targeted tests passed.

The isolated NAS ran Studio → My Day → Studio with row selection and
scrolling on 100,000 contacts. Each build ran once per profile in the
order mobile, desktop, slow mobile. Times are milliseconds.

| Profile     | Cold before → after | Return before → after | Selection before → after |
| ----------- | ------------------: | --------------------: | -----------------------: |
| Desktop     |       3,926 → 3,519 |             197 → 218 |              40.8 → 38.1 |
| Mobile      |       3,778 → 4,911 |             121 → 123 |             34.9 → 609.5 |
| Slow mobile |       6,171 → 7,059 |             276 → 213 |              47.1 → 25.2 |

No cold or return observation met its threshold. All six journeys
completed without blank frames in 1,098 navigation and 720 scroll
samples. Intervals above 50 ms during scrolling fell from five to two.
The mobile return sampled only 13 frames compared with 95 before,
and recorded 301 ms of long tasks after readiness compared with 29 ms.
Host ten-second memory pressure reached 43.83% some and 17.75% full
around the mobile run. These measurements cannot isolate the cause of
the selection delay or demonstrate a consistent latency improvement.

A separate mobile repeat on the same build measured 3,194 ms cold,
118 ms on return and 26.2 ms selection feedback. There were no blank
frames in 186 navigation and 120 scroll samples. One scroll interval
exceeded 50 ms. The repeat leaves the original failure in the table.
No shared environment, Preview or production deployment was changed.

### Loading the session without the record database library

The private shell uses `idb` for the two small session stores. It opens
the existing `savia-workspaces` database at native version 10 (Dexie
version 1) and preserves the profiles and metadata key paths. Checking
the revocation marker and replacing a profile share one read/write
transaction. Record replication, outboxes and workspace cleanup still
use Dexie. Opening a local Studio workspace loads it through the workspace
runtime, which the offline worker precaches. Logout also loads it on
demand to enumerate databases for cleanup.

Run `node scripts/navigation-perf/check-session-storage.mjs` with Playwright,
Chromium and WebKit installed. Each isolated browser context opens two
tabs, one with the previous Dexie schema and one with the current session
code. The test covers both creation orders, offline identity restoration,
cross-tab revocation and conditional cleanup of a superseded lease. The
four checks passed. The Admin type check and 392 focused tests also passed.

| Dependency graph | Before (gzip bytes) | After (gzip bytes) |
| ---------------- | ------------------: | -----------------: |
| Private shell    |             427,033 |            397,068 |
| Pages home       |             454,303 |            424,314 |
| My Day           |             519,375 |            489,385 |
| Studio records   |             647,366 |            648,484 |

The private shell now has a 415,000 gzip byte limit. It dropped from 53
to 52 assets and from 401,254 to 372,475 Brotli bytes. Studio uses both
libraries and grew by 1,118 gzip bytes. On local Chromium with the slow
mobile profile, `measure-shell-start.mjs` measured private module
evaluation at 2,818 / 2,820 / 2,814 ms before and 2,732 / 2,709 / 2,723 ms
after. The median improved by 95 ms. Public invalid-form alert medians
were 1,472 and 1,473 ms. Each private trial issued one session refresh.
This loopback diagnostic returns HTTP 401 and excludes authenticated data.

During the baseline slow mobile run on the isolated NAS, Office completed
at 4,141 / 23 ms. The local Wrangler API exited with code 1, the isolated
stack restarted, Pages timed out and four remaining journeys failed to
navigate. That run recorded no blank frames in 230 Office samples. The
API returned HTTP 200 after recovery. The test browser had to rejoin the
app's network namespace. The comparison below uses the separate slow
mobile retry and keeps the failed observation here.

The NAS used one authenticated trial per profile and build, 100,000
contacts and all control, scroll, selection and Flows route probes.
Cells give cold / return times in milliseconds, before → after.

| Destination        |                 Desktop |                  Mobile |             Slow mobile |
| ------------------ | ----------------------: | ----------------------: | ----------------------: |
| Office             |   1631 / 69 → 1871 / 59 |   1503 / 42 → 1717 / 27 |   4541 / 38 → 3827 / 29 |
| Pages              |   1751 / 37 → 1838 / 48 |   2034 / 41 → 1677 / 30 |   4796 / 63 → 4235 / 33 |
| Flows              |   1881 / 65 → 2227 / 77 |   1991 / 61 → 2273 / 55 |   6045 / 86 → 5772 / 48 |
| Studio via My Day  | 3117 / 143 → 3666 / 127 | 2903 / 189 → 2804 / 115 | 6888 / 206 → 6432 / 143 |
| Studio via Request | 3174 / 138 → 2973 / 136 | 3771 / 216 → 2819 / 143 | 7137 / 155 → 6051 / 146 |
| Request            |   1887 / 69 → 1979 / 98 |   2158 / 76 → 1966 / 63 |   4769 / 54 → 4169 / 98 |

The Dexie wrapper appeared in all 18 baseline cold traces and only the
six Studio traces afterward. All slow mobile cold visits were faster,
but five desktop visits were slower. The sample size and varying NAS
load prevent attributing timing differences to the import change alone.
Each set met six cold and twelve return budgets. Five journeys passed
every check before and six afterward. The comparison command exited
with status 1. No blank frames appeared in 3,665 / 3,760 navigation and
720 / 720 scroll samples. Three / four scroll intervals exceeded 50 ms.

All Office, Pages and Request feedback checks passed after the change.
Studio selection exceeded the budget on both desktop visits (78.3 and
68.6 ms) and passed on mobile and slow mobile. Flows workflow controls
appeared after 88 / 73 / 50 ms, all outside the strict under-50-ms
target. Template search appeared in 24 / 18 / 25 ms.

On the isolated synthetic save row, all three `--save-fixture --after-return
--lost-ack` trials preserved the draft after a rejected local insert,
replayed the same mutation and version after a lost acknowledgement,
cleared the outbox and showed the saved value after reload. Rejection /
retry feedback took 71.5 / 42.9 ms on desktop, 61.3 / 68.8 ms on mobile
and 41.9 / 42.2 ms on slow mobile. Three of six met the feedback target.
The measurements apply only to the local test stack. Preview and
production were untouched.

### Workflow search during loading

The authenticated workflow list now accepts a query during its initial
read. The search field retains focus and filters the response on arrival.
The general results area reports loading instead of an empty list.
Management actions and the separate native catalog still wait for the
general list to load. The results use a keyboard-focusable native scroll
region. The list shares one workflow subscription across its actions.
Creation dialogs mount on first use and stay mounted on close to preserve
drafts. Publishing breadcrumbs no longer subscribes pages to header
updates.

The Flows probe measures the visible input (`workflowsSearchFrameMs`)
and the input after general list loading (`workflowsFrameMs`). It waits
for both before visiting templates and rejects results preceding search.
The second measurement excludes the separate native catalog request.
Older reports recorded the first visible search only once the data was
ready. The summary uses that single measurement for both columns when
reading those reports. The feedback limit remains strictly under 50 ms.

The isolated NAS ran one fresh Chromium context per profile per build.
All times are milliseconds, measured before → after.

| Profile     | Dashboard cold | Dashboard return |   Search | General list ready | Template search |
| ----------- | -------------: | ---------------: | -------: | -----------------: | --------------: |
| Desktop     |    2080 → 2412 |          70 → 64 | 793 → 59 |           793 → 69 |         46 → 39 |
| Mobile      |    1882 → 1601 |          45 → 39 |  56 → 48 |            56 → 48 |         19 → 23 |
| Slow mobile |    5717 → 5887 |         108 → 80 | 102 → 68 |           102 → 68 |         16 → 36 |

Only the new mobile trial passed every budget. The three new dashboard
returns met the target, but two cold loads and two workflow search
interactions missed it. There were no blank frames in 560 baseline and
606 new navigation samples. All six returns reused the iframe. Dashboard
dependencies changed from 228,943 to 228,877 gzip bytes. JavaScript
transferred by the iframe after settling rose from 219,392 to 219,955
bytes. Single trials and variable NAS memory pressure do not establish
a repeatable speedup.

A separate desktop repeat on the new build measured 2,158 ms cold, 85 ms
on return, 63 ms to search, 68 ms to general list readiness and 23 ms
to template search. It had no blank frames in 180 samples. The build,
Flows type check, 160 Flows tests and 47 navigation tests passed.
All runs were local. Preview and production were unchanged.

### Studio draft subscriptions while editing and saving

Plain field wrappers and labels now render with the value provided by
the form engine. Only wrappers that depend on visibility rules and labels
that depend on visibility, conditional requirements or a changing section
heading subscribe to the entire draft for those checks. Other consumers
such as formulas and the explicit draft observer retain their subscriptions.
The form groups fields by section once per ordered schema. Each heading
checks its own section in display order, without rebuilding the complete
field list for every label. The injected field registry is reused while
the object definition is unchanged.

A component test mounted 40 text inputs, verified that all 40 were present
and edited the first one. Spying on unscoped React Hook Form `useWatch`
calls during that test counted 240 calls before and zero after. This is
a count across renders, not a count of simultaneous subscriptions or
a time measurement. A separate test toggles the first field in a section,
checks that the heading moves, and verifies that the next field becomes
required and then optional again.

The isolated NAS ran the synthetic one-field save after returning from
My Day during replication of the 100,000-contact collection. Each build
ran once on desktop, mobile and slow mobile in that order. The first
outbox insert is rejected and the retry loses its first acknowledgement.
The frame measurements start at the click and the local commit ends
at IndexedDB transaction completion. Times are milliseconds.

| Profile     | Rejection feedback before → after | Retry feedback before → after | Retry local commit before → after |
| ----------- | --------------------------------: | ----------------------------: | --------------------------------: |
| Desktop     |                       54.2 → 60.1 |                   51.9 → 39.8 |                       83.4 → 68.3 |
| Mobile      |                       57.6 → 35.4 |                   42.0 → 28.9 |                       71.5 → 50.0 |
| Slow mobile |                       35.6 → 26.6 |                   36.9 → 26.1 |                       54.4 → 47.9 |

Three of six feedback frames met the target before and five afterward.
The first desktop response exceeded 50 ms on both builds. All six trials
kept the draft, replayed the same mutation and version, received the
acknowledgement, emptied the corresponding outbox entry and showed the
change after reloading. The small sample and shared host load limit
timing comparisons. The one-field probe does not measure typing latency
for the 40-field component test. Admin build checks, type checking and
1,509 Studio and local data tests passed. All measurements were local.

### Row-filtered Studio catalogs on local D1

For authorized collections with row predicates, Studio now looks up the
record revision and cached result together for up to 16 collections per
query. A miss still uses the original tenant, deletion and access filters.
The cache key includes SQL, bindings, principal and policy revision.
Only misses enter the guarded count and cache-write batches. A concurrent
record revision change prevents reuse of an outdated result. PostgreSQL
continues to compute directly. Filtered page and summary cache misses
also share the single revision lookup.

For 18 filtered collections, the count path went from 72 to six D1 calls
on an empty cache and from 18 to two on a warm cache. These are calls
across the database boundary, counting each batch once. Individual
counts still execute inside the batches. The route test in
`packages/studio-server/test/catalog-counts.test.ts` covers grants,
cross-tenant isolation, soft deletion, a fresh principal and a single
collection changing from empty to 100,000 rows with 50,000 visible.
Run it with `bun run --cwd packages/studio-server test test/catalog-counts.test.ts`.

A separate local Wrangler comparison ran the filtered route with the
original handlers from `6704b118` and the updated handlers. Each used
a fresh database, the 18 collections and the same 100,000-row regional
split. Three principals each requested the catalog twice. Median route
time fell from 2,154 to 1,123 ms on the first request and from 416 to
362 ms on repeat. Timings exclude seed creation and include local
Wrangler overhead. The regression test checks results and query grouping
without depending on host speed.

The isolated NAS also ran one Chromium Studio → My Day → Studio journey
per profile and version with 100,000 synthetic contacts. Times are in ms.

| Profile     | Cold useful before → after | Return before → after | Row feedback before → after |
| ----------- | -------------------------: | --------------------: | --------------------------: |
| Desktop     |              6,133 → 3,430 |             168 → 134 |                 81.6 → 59.8 |
| Mobile      |              3,719 → 3,289 |             219 → 137 |                192.4 → 31.2 |
| Slow mobile |              7,167 → 6,177 |             153 → 106 |                 26.5 → 24.2 |

No blank frames appeared in 530 navigation samples before or 620 after,
or in 720 combined scroll samples. Scroll intervals over 50 ms fell from
seven to three. Both builds made two cold catalog requests and none on
return. The shared NAS experienced memory pressure, and this browser
fixture does not establish which access predicate ran. These samples
cannot attribute a browser speedup to the SQL change. All cold and return
times still exceeded the targets, as did desktop selection feedback.
Preview and production were untouched.

### Avoid rewriting unchanged local collection definitions

A diagnostic trace in the isolated NAS browser located both cold catalog
GETs in the sidebar. Its initial read began at 2,007 ms. A socket frame
arrived at 3,509 ms and a direct refresh followed at 3,783 ms. The second
read covers changes missed before the initial socket acknowledgement.
The trace modified the API client in the browser to identify call sites
and is excluded from performance comparisons.

The local replica now reads prior definitions once per manifest and only
writes changed or new definitions. It deletes removed definitions in the
same transaction. Revocation cleanup, schema reindexing, and restoration
of retained drafts still run even when the definitions match. Tests cover
an unchanged reordered manifest of 100 collections, a rename with a
sequence change, and a removal in the same refresh.

To reproduce the isolated Chromium check, supply the two store bundles
from the concurrent IndexedDB write instructions above.

```sh
node scripts/navigation-perf/measure-local-writes.mjs /tmp/before-store.js /tmp/after-store.js --manifest
```

The local desktop benchmark alternates store order and uses 20 textbox
fields per definition, five warmup pairs and 20 measured pairs. Median
unchanged refresh times in milliseconds were 0.30 → 0.10 for one
collection, 2.70 → 1.00 for 100 and 12.35 → 4.50 for 500. These are
local database operations without network or page rendering. The regular
and wide write probes also completed with their data checks intact.

The NAS table uses the previous local API build and its browser samples
as the baseline. One new Studio → My Day → Studio journey per profile
opened the same 100,000 synthetic contacts. Times are in ms.

| Profile     | Cold useful before → after | Return before → after | Row feedback before → after |
| ----------- | -------------------------: | --------------------: | --------------------------: |
| Desktop     |              3,430 → 3,002 |             134 → 293 |                 59.8 → 62.1 |
| Mobile      |              3,289 → 2,839 |             137 → 123 |                 31.2 → 87.0 |
| Slow mobile |              6,177 → 6,282 |             106 → 228 |                 24.2 → 36.3 |

No blank frames appeared in 623 new navigation samples or 360 scroll
samples. Two scroll intervals exceeded 50 ms. The first desktop return
accumulated 196 ms in long tasks, compared with 51 ms previously. The
isolated store improvement did not consistently improve page timings.
The shared NAS had little free swap throughout the comparison. All cold
and return targets were missed in this group.

The navigation probe now records `longFramesBeforeUseful` when the browser
supports long animation frames. It clips frame and script times to the
interval from navigation start to useful content. The render tail starts
at the browser's style and layout timestamp and may include paint.
Script time can include forced layout. Neither value represents all
work in short frames. Reports omit script names, source positions and
event targets from this metric.

A separate desktop repeat with this metric took 4,553 ms cold, 313 ms
on return and 44.8 ms for selection. Eleven long frames overlapped the
cold interval for 1,282 ms, including 815 ms of script work and 120 ms
of render tails. On return a single long frame overlapped 214 ms of the
navigation window, with 178 ms of script time and no measured render
tail before readiness. This points to profiling the main thread on
remount. It does not identify the responsible function. No blank frames
were sampled. The browser was stopped and the isolated NAS app stayed
running. No shared or public environment was changed.

### Studio remount and primary record cells

A CPU profile of a desktop return on the isolated NAS recorded 59 samples
in the navigation probe's frame sampler. Its rendered-text check can
force layout. The long-frame script measure includes this work, so it
cannot be attributed entirely to application code. The sampler and
readiness checks were kept identical across builds.

Studio now sorts its screen list once per catalog and shares the ordering
with the visibility filter, designer and public-link picker. Embedded
tables skip standalone sidebar blocks. The public-link list is filtered
only in that view. Extension changes update sidebar visibility. Ordinary
primary cells render the open button directly inside the cell. Rich text
keeps a separate preview. The grid resolves collection capabilities once
per grid configuration. Tests exercise label updates on a selected row
and switching from a record table to a sorted public-link picker that
excludes an external collection.

The isolated NAS app restarted before the baseline and stayed running
through both builds. Chromium ran with 1.5 CPUs and an 800 MiB memory
limit per trial, restored to 1,600 MiB at shutdown. Each profile opened
100,000 contacts, navigated to My Day and returned. A diagnostic read
after settling inspected geometry before selection and scrolling.

In all three profiles, descendant elements in the records grid fell from
582 to 532. Both versions showed 25 rows and 25 actions, a 1,240 × 1,473
pixel table, 57 pixel rows and a 108 × 17 pixel primary button. Browser
memory counters recorded no limit hits. Times below are milliseconds.

| Profile     | Cold before → after | Return before → after | Selection before → after | Return long-frame script before → after |
| ----------- | ------------------: | --------------------: | -----------------------: | --------------------------------------: |
| Desktop     |       7,599 → 3,736 |             138 → 150 |             253.1 → 81.6 |                                 79 → 88 |
| Mobile      |       2,957 → 2,695 |             212 → 119 |              30.4 → 77.0 |                                 95 → 75 |
| Slow mobile |       6,104 → 6,926 |             134 → 142 |              22.7 → 17.7 |                                 87 → 80 |

No blank frames appeared across 1,132 navigation and 720 scroll samples.
Scroll intervals above 50 ms fell from six to zero. Only slow mobile
selection met its input target after the change. No cold or return time
met its target. The single samples, variable NAS memory pressure and
baseline-first ordering limit comparisons. Desktop and slow mobile
returns and mobile selection regressed in these samples. The Admin build,
type check, and 1,285 Studio and table tests passed. No Preview or
production environment was changed.

### Repeated Studio row selection

The page selection context still tracks selections across pages. Each
row now reuses its checkbox cell while the checked state and handler
stay the same. A 25-row component test observed 25 checkbox cell renders
for one changed row before and one afterward. Changing only an off-page
selection renders none of those cells. The test also checks focus and
moving the selection between rows. Studio mounts its bulk confirmation
dialog only when opened and skips building hidden bulk controls with no
selection. The existing keyboard, range-selection and bulk-operation
tests still apply.

Use the navigation probe with a local authenticated fixture and the
following options to check repeated interactions after a return.

```sh
node scripts/navigation-perf/measure-navigation.mjs --base http://127.0.0.1:15186 \
  --route-studio '/studio?tenantId=18&object=contacts' --journey studio-myday-studio \
  --scroll --row-feedback-samples 7 --profile desktop --out /tmp/studio-clicks.json
node scripts/navigation-perf/summarize-runs.mjs studio-myday-studio /tmp/studio-clicks.json
```

The runner accepts 1–30 samples. Plain `--row-feedback` still requests
one. Each trial clicks the first visible row's unchecked box, waits for a
frame showing it checked and then unchecks it. Delivery measures the
interval from the click event timestamp to the input listener. The full
feedback interval includes delivery. The slowest click determines the
trial's feedback gate and CPU sample. With multiple samples per trial,
both the summary and the before/after comparison report `firstRowClick`
and `subsequentRowClicks` alongside `rowClicks` and `clickDeliveryMs`.
The split happens within each completed trial before pooling. For
example, three journeys with five clicks each contribute three first
clicks and twelve later clicks. Mixed repetition counts are rejected.
Missing samples and inconsistent maxima count as incomplete trials.

One before and one after journey per profile ran sequentially on the
isolated NAS, using 100,000 synthetic contacts, the same local API
process, 1.5 browser CPUs and an 800 MiB browser limit. Each journey
measured seven selections after scrolling. Elapsed times are in ms.

| Profile     | Median selection before → after | Slowest selection before → after | Clicks under 50 ms before → after | Cold before → after | Return before → after |
| ----------- | ------------------------------: | -------------------------------: | --------------------------------: | ------------------: | --------------------: |
| Desktop     |                     40.1 → 30.3 |                      69.8 → 42.9 |                             5 → 7 |       3,307 → 3,480 |             157 → 191 |
| Mobile      |                     14.4 → 20.3 |                     21.0 → 193.5 |                             7 → 6 |       3,002 → 3,628 |             118 → 152 |
| Slow mobile |                     21.2 → 20.4 |                      30.6 → 38.6 |                             7 → 7 |       6,203 → 6,144 |             810 → 133 |

The third mobile click took 28.5 ms to reach the listener and another
165 ms until the visible check. The probe cannot isolate the cause of
that delay. A long frame overlapped 769 ms of the baseline slow mobile
return, with 752 ms attributed to script intervals. These outliers and
shared host pressure limit inference from the navigation times. None
of the six starts or returns reached their targets. The 1,221 navigation
and 720 scroll samples contained no blank frames. Scroll intervals above
50 ms increased from one to three. No browser hit its memory cap. Admin
type checking and build gates passed, as did 1,398 component and Studio
tests and 50 navigation tests. Preview and production were untouched.

### Private startup and validation boundaries

The public release has no compiled extensions. Its empty registry now uses
the same lookup methods as populated registries without importing the
manifest parser. Populated registries still validate their entries. Studio
sidebar summaries check the section tuple and Lucide allowlist directly.
A parity test compares these guards with schema validation, including the
entire generated icon list. The membership client loads its response schema
before sending a grant and cancels the operation if the session changes
while loading. A chunk failure therefore occurs before the write.

The private startup graph dropped from 52 to 49 assets and from 397,091 to
370,168 gzip bytes. CI now caps that graph at 385,000 bytes and checks for
a separate grant validator. Routes that still need schema validation save
less. The Studio records graph went from 648,640 to 647,130 gzip bytes
and Pages home from 424,331 to 422,854.

In three fresh local Chromium contexts per build with Brotli quality 5,
150 ms simulated latency and 200,000 bytes/s download, median private
module evaluation finished at 2,607 ms, down from 2,718 ms. The local
`measure-shell-start.mjs` probe returns HTTP 401. It measures when the
private module has executed, before authenticated data is available.
Each trial requested refresh once and the public route loaded no private
entry. The local median still misses two seconds.

Each cell below gives cold and return times in ms, separated by a slash.
Each arrow compares one baseline run with one updated run on the isolated
NAS using 100,000 synthetic contacts, the same API process, 1.5 browser
CPUs and 800 MiB for Chromium. Mobile profiles emulate a 390 × 844 display.

| Journey            |             Desktop |              Mobile |         Slow mobile |
| ------------------ | ------------------: | ------------------: | ------------------: |
| Office             |   1743/44 → 2073/45 |   1563/44 → 1800/33 |   4068/43 → 4203/51 |
| Pages              |   1685/76 → 1930/76 |   1749/41 → 1945/61 |   4176/51 → 4349/87 |
| Flows              |   2249/56 → 2254/82 |   2339/54 → 2225/71 |   5860/94 → 5609/59 |
| Studio via My Day  | 3756/188 → 3768/184 |  2963/95 → 3343/207 | 6504/190 → 6868/147 |
| Studio via Request | 2840/247 → 3194/205 | 2812/252 → 3473/214 | 6206/150 → 6513/213 |
| Request            |  2208/91 → 2853/123 |  2273/66 → 2058/161 |   4286/50 → 4025/38 |

All 36 journeys completed. The comparison gate failed. Cold starts below
two seconds fell from 4/18 to 3/18, returns below 100 ms from 13/18 to
10/18 and measured control or row responses below 50 ms from 23/24 to
19/24. The updated build showed no blank frames in 3,744 navigation and
720 scroll samples. Scroll intervals above 50 ms dropped from six to three.
No browser hit its memory limit. Host memory pressure varied during the
runs, including full memory stalls above 4% over ten seconds. One sample
per combination cannot separate host contention from build effects.
The smaller graph and local module timing do not establish a speedup for
authenticated journeys. All six Studio returns still exceeded 100 ms.
The isolated NAS runs used loopback only. Preview and production were
untouched.

The build gate, TypeScript checks across Admin, API, Studio server,
Studio shared and release catalog, 160 targeted package tests and 52
build and navigation tests passed. These checks verify behavior and bundle
limits separately from the failed browser timing gate.

### Studio sync indicator during a return

The Studio status indicator used to read the outbox both for counters
and for recovery actions, then read two individual sync keys in addition
to the entire sync state. Its separate change observer also counted
records and read three tables before triggering a refresh. The indicator
now reads outbox, sync state, collections and conflicts once in a single
read-only transaction. Counters and recovery actions describe the same
committed data. Hydration checks use a set of ready collection names.

The observer listens for committed changes to those four tables in the
current database and for in-memory sync state changes. It does not count
records. A record-only commit cannot change these indicators. The plugin
subscription remains separate. During an in-flight read, subsequent
notifications invalidate that result and schedule one follow-up read.
Cleanup detaches both listeners. Tests cover another connection to the
same database, unrelated scopes, conflict-only writes, revoked access,
quarantined mutations, read failure and a burst of 20 notifications.

The before and after tests below each opened Studio, visited My Day and
returned to the same 100,000-contact list. Chromium on the isolated NAS
had 1.5 CPUs and 800 MiB. Each profile ran once per build. Browser CPU
includes the whole browser container during the measured return, so it can
exceed wall time and includes work beyond first useful content. All timing
values are in ms.

| Profile     | Cold before → after | Return before → after | Browser CPU before → after | Selection before → after |
| ----------- | ------------------: | --------------------: | -------------------------: | -----------------------: |
| Desktop     |       3,089 → 4,221 |             109 → 116 |                  197 → 210 |              74.1 → 63.4 |
| Mobile      |       2,760 → 3,252 |             105 → 132 |                  147 → 207 |              27.6 → 27.7 |
| Slow mobile |       6,525 → 6,412 |             152 → 141 |                  204 → 196 |              18.3 → 20.6 |

The reduced storage work did not yield a consistent navigation speedup.
All returns missed 100 ms. No blank frames appeared across 1,199 navigation
and 720 scroll samples, but scroll intervals over 50 ms increased from
three to seven. The browser never reached its memory cap. The host had
less than 1 GiB of free swap during part of this comparison.

A separate desktop recovery run on the new build rejected the first local
write and dropped the first acknowledgement after retry. The draft
survived rejection. Visible feedback took 53.8 ms on rejection and 34.2 ms
on retry. The retry committed locally after 72 ms. Replay was confirmed,
the outbox cleared and the saved value survived a reload. The Admin build,
type check and 262 local data and Studio page tests passed. Only the
isolated NAS instance was updated.

### Studio menu construction and return diagnostics

Each visible link used to search the entire source catalog twice to check
membership. All visible objects come directly from that catalog. Building
the link and removal URL now takes one pass over the visible entries.
The sidebar keeps these entries within the current authorized snapshot,
tenant and locale. Only the management destination follows the active
collection. The current Studio query is parsed once for matching links.
The selected object still has to match the target tenant.

A local Vitest diagnostic measured five builds per size with ordinary
objects named item0 through itemN, a fixed tenant and item1 selected. The
table shows median elapsed time to create the child links, excluding React
and DOM work. Catalog size here counts screens, independently of how many
records a screen contains.

| Screens | Before (ms) | After (ms) |
| ------: | ----------: | ---------: |
|     100 |        0.27 |       0.21 |
|   1,000 |        4.32 |       0.50 |
|   3,000 |       17.26 |       0.87 |

A deterministic test bounds name reads for 1,000 entries including 500
hidden screens. Another test switches collections in the same workspace,
checks reference reuse and verifies the new management URL. The Admin
type check, build gates and 125 Studio and sidebar tests passed.

For the NAS diagnostic, a temporary copy of the navigation runner timed
IndexedDB requests, observed table cell creation and marked insertion of
the first record row. The probe recorded store names and timings without
keys or record contents. The underlying app bundle had no tracing code.
The browser still required a visible scrollable table with actual records.
The table below gives elapsed ms from the start of a return from My Day
to Studio with 100,000 contacts. The profile column measures the start of
the first profile read. The database column gives the duration of the
IndexedDB open request, rounded at each endpoint. The other columns
show elapsed time to row insertion and usable content.

| Scenario    | Profile read before → after | Database open before → after | Row inserted before → after | Useful before → after |
| ----------- | --------------------------: | ---------------------------: | --------------------------: | --------------------: |
| Desktop     |                     42 → 47 |                        1 → 5 |                   194 → 134 |             237 → 169 |
| Mobile      |                     30 → 16 |                        0 → 3 |                     80 → 72 |             120 → 102 |
| Slow mobile |                     45 → 15 |                        5 → 0 |                    143 → 76 |             201 → 102 |

Each build ran once per scenario with 1.5 browser CPUs and 800 MiB for
Chromium. These instrumented runs show where time elapsed. They cannot
establish a causal speedup given the small sample and variable host memory
pressure. After the change, creating the table cells spanned 18, 9 and
9 ms. Another 35, 30 and 26 ms elapsed between row insertion and the
readiness check, including layout and browser sampling. These intervals
are distinct from the time to open the database.

All three returns still missed 100 ms. Cold loads changed from 3,370 to
3,779 ms on desktop, 3,077 to 2,981 ms on mobile and 6,288 to 6,163 ms
on slow mobile. Selection feedback regressed from 47.5 to 54.8 ms, 25.7 to
39.2 ms and 25.2 to 29.1 ms respectively. Across both builds, 1,245
navigation and 720 scroll samples had no blank frames. Scroll intervals
above 50 ms rose from two to three. The temporary tracing scripts were
removed from the isolated NAS after the run. No public environment changed.

### Opening a direct Studio link after online session verification

A private entry at `/#/studio?tenantId=…` or its CRM alias can now start
the session-scoped workspace catalog immediately after an online session
proof and profile capture. The optimization accepts platform administrators
and active tenant or agency administrators for the requested tenant.
Users who rely on granular grants still follow the regular route checks.
The existing route remains responsible for authorizing the workspace,
opening its replica and requesting records.

The first verified profile triggers at most one warmup. The sidebar and
Studio use the existing pending request and cache. The read starts only
if the session generation and URL still match, reads are enabled and
network preferences permit preloading. A failed warmup leaves
the normal retry path available. Restoring an offline lease does not invoke
the callback. No new persistent data or tokens are stored.

Cold navigation reports now also include `identity`, `sessionProfile`,
`workspaceOptions` and `officeAvailability`
when Resource Timing observes the corresponding fetches. As with
`sessionRefresh` and `workspaceCatalog`, these fields contain only start,
duration and first-byte timings. They do not establish whether the server
accepted a request.

The first candidate skipped all URLs with a query before the hash,
including the navigation runner's cache-busting parameter. That series
exercised the original scheduling and is excluded from the optimized
comparison. The corrected version accepts ordinary query parameters and
continues to skip authentication and share-resume parameters. Both builds
use the same browser entry URL.

A second candidate started Studio imports in the task after the early
catalog request. In the slow mobile sample, workspace options finished at
5,101 ms instead of 3,357 ms and Office availability at 5,154 ms instead
of 3,369 ms. Useful records arrived at 6,265 ms instead of 6,248 ms.
Desktop and mobile took 2,988 and 3,297 ms for useful records. The final
implementation leaves those imports with the existing authorized route
to avoid putting them ahead of the shell's settings requests.

The final comparison used one fresh Chromium context per profile per
build on the isolated NAS, 1.5 browser CPUs and 800 MiB of browser RAM.
The baseline permitted up to 400 MiB of browser swap. The final run
disabled browser swap due to low host swap availability. No browser hit
its memory cap. The shared NAS had just 26 MiB of free swap at the end
of the run. These single observations under variable memory pressure
do not establish a general speedup. The contacts fixture had 100,000
records. All timings are in ms.

| Profile     | Profile response to catalog start before → final | Catalog complete before → final | Useful cold before → final | Return before → final | Row feedback before → final |
| ----------- | -----------------------------------------------: | ------------------------------: | -------------------------: | --------------------: | --------------------------: |
| Desktop     |                                          313 → 8 |                   1,390 → 1,138 |              2,975 → 3,370 |             158 → 161 |                 62.4 → 60.2 |
| Mobile      |                                          266 → 8 |                     1,769 → 970 |              3,351 → 3,192 |             148 → 138 |                 30.4 → 17.9 |
| Slow mobile |                                          205 → 5 |                   3,613 → 3,128 |              6,248 → 5,977 |             112 → 125 |                 18.9 → 29.2 |

All six cold loads issued exactly one workspace catalog GET. In the
final slow mobile run, workspace options finished at 3,371 ms and
Office availability at 3,400 ms. No cold load or return met its budget.
No blank frames were sampled in 1,213 navigation frames and 720 scroll
frames. Scroll intervals above 50 ms fell from five to one. Admin type
checking, the build gates, 189 application tests and 51 navigation tests
passed. The browser was stopped and the isolated application kept running.
Preview and production were untouched.

### Studio list and editor translation delivery

The Studio records list and its static dependencies use 225 of the
529 records messages. The full catalog imports these shared entries
and supplies 304 additional messages. A key-by-key comparison against
the previous module verified all 529 Spanish, English and Portuguese
tuples. Form preloading on pointer entry and keyboard focus remains
subject to the existing connection preferences.

Vite can give both the grid and the full message catalog a
`records-<hash>.js` name. The build measurement identifies the grid
through the private shell's dynamic preload metadata and follows all
static imports. When preload metadata is absent it conservatively
counts every candidate. A regression test adds the full catalog as
a static import and verifies that it returns to the measured graph.
The gate checks that the editor catalog is separate, that the records
chunks are in the offline manifest and that the startup graph fits
645,000 gzip bytes. Both builds were evaluated with the updated script.

| Studio list graph |  Before |   After |
| ----------------- | ------: | ------: |
| Static assets     |      98 |      98 |
| Gzip bytes        | 647,571 | 637,614 |
| Brotli bytes      | 609,991 | 600,450 |

A local Chromium diagnostic served the two production builds on loopback
with Brotli quality 5. After the invalid public form route settled, the
probe directly imported the compiled grid and then the collection form.
All six baseline contexts requested the full messages during the grid
import. All six updated contexts first requested the full messages
during the form import and fetched them exactly once. Service workers
were blocked. These are module fetch and evaluation times with the
public shell already loaded. They exclude authenticated routing, record
fetching, rendering and pointer or focus preloads.

| Median of three fresh mobile contexts per build | Grid before → after (ms) | Form before → after (ms) |
| ----------------------------------------------- | -----------------------: | -----------------------: |
| Loopback                                        |                  33 → 30 |                  32 → 34 |
| 150 ms latency, 200,000 bytes/s down            |            2,766 → 2,729 |            2,208 → 2,289 |

The smaller list graph shifts work to the first editor request. These
samples do not establish an overall navigation improvement. Admin type
checking, build gates, 1,232 Studio engine and locale tests and 54 build
and navigation tests passed. Admin and Flows HTML hashes were verified
on the isolated NAS. The browser stayed stopped during the build checks
because the shared host had under 40 MiB of swap free.

### Authenticated Studio list follow-up on the isolated NAS

One desktop pass per build used the same app process with 100,000 contacts,
25 visible records and a Studio → My Day → Studio journey. The browser had
1.5 CPUs, no swap and an 800 MiB baseline or 700 MiB candidate memory cap.
The candidate fetched the list messages (8,103 transferred bytes) instead of
the full records catalog (17,641 bytes in the baseline). The records grid
itself transferred about 19.5 KB in both runs.

| Metric                      | Baseline | List messages |
| --------------------------- | -------: | ------------: |
| Cold Studio (ms)            |    3,370 |         4,699 |
| My Day (ms)                 |      405 |         1,603 |
| Return to Studio (ms)       |      161 |           124 |
| Selection feedback (ms)     |     60.2 |          39.5 |
| Blank navigation samples    |    0/184 |         0/188 |
| Scroll p95 (ms)             |     16.8 |          16.8 |
| Scroll intervals over 50 ms |    1/120 |         0/120 |

Neither run showed a blank scroll sample over 1,041 px. Cold starts and
returns missed their targets. The host ran out of free swap during testing.
The browser stopped after the pass with no OOM kills. These single runs
verify delivery under different resource conditions and cannot establish
a speedup. They precede the store metadata query change. No Preview or
production deployment was performed.

### Studio after extension lookups and synchronization changes

The next authenticated desktop pass used the same 100,000-contact fixture,
1.5 browser CPUs and a 700 MiB browser limit with swap disabled. The
earlier list-messages run is the reference. Both the D1 visibility query
and the client synchronization changes were present. The local Chromium
benchmark in [Record read performance](record-read-performance.md#unchanged-workspace-synchronization)
covers the separate case of a current workspace with many collections.

| Metric                      | List messages | Updated instance |
| --------------------------- | ------------: | ---------------: |
| Cold Studio (ms)            |         4,699 |            4,425 |
| My Day (ms)                 |         1,603 |              466 |
| Return to Studio (ms)       |           124 |              263 |
| Selection feedback (ms)     |          39.5 |             52.1 |
| Blank navigation samples    |         0/188 |            0/132 |
| Scroll p95 (ms)             |          16.8 |             33.3 |
| Scroll intervals over 50 ms |         0/120 |            0/120 |

The updated browser peaked at 485 MiB with no OOM kills. The cold load
still performed three contacts pulls, so this was not the unchanged
replica benchmark. The return included a 207 ms long frame with 191 ms
of script work. The browser cgroup reported 126 ms of CPU pressure over
the return measurement and no throttled periods. The shared NAS had
16 MiB of free swap after the run. Single passes under variable contention
cannot isolate a change in route performance. All three latency targets
were missed in the latest run. Neither scroll run had blank samples.

### Studio table startup and large pages

A 25-row Studio page no longer initializes the virtualizer or looks for
the generic column picker portal. Studio has a separate column picker.
Other tables retain the generic picker by default. For larger page sizes,
Studio starts fetching the virtualizer while the records load. When the
module is still pending, only the table body shows a skeleton. The build
checks that the dynamic entry is outside the default Studio graph and
included in the service worker manifest. Its scroll listener uses the
table body ref so the initial layout effect can locate the scroll viewport.

| Default Studio dependency graph |  Before |   After |
| ------------------------------- | ------: | ------: |
| Static assets                   |      98 |      98 |
| Gzip bytes                      | 637,698 | 630,492 |
| Brotli bytes                    | 600,475 | 593,429 |

A local Chromium probe imported the built grid in three fresh mobile
contexts per build and network condition. As in the list translation probe,
the public shell was already loaded, service workers were blocked and the
server used Brotli quality 5. The grid median changed from 43 to 41 ms on
loopback and 2,696 to 2,680 ms at 150 ms latency and 200,000 bytes/s down.
None of the six updated grid loads fetched the large-page module. Importing
it separately afterward took a median of 1 ms and 201 ms respectively.
The serial diagnostic excludes data loading, rendering and any overlap
from page-size preloading. It does not measure a complete navigation.

The final build passed type checking, the asset checks and 1,235 tests.
The 35 focused checks passed three consecutive runs after the scroll
listener fix. Admin and Flows HTML checksums matched on the isolated NAS.
The slow mobile baseline with 100,000 contacts recorded 6,065 ms cold,
165 ms to return and 46.7 ms selection feedback. During the candidate
run the host reached zero free swap and the memory guard stopped the
browser. Its report has zero completed journeys and is excluded. The
app stayed running with zero restarts or OOM kills. No authenticated
before/after timing conclusion is available for this split.

### Isolated NAS runner footprint

The local test stack now launches the same Auth, Request, Hook Executor,
Flows, API and Admin commands directly in their package directories
instead of keeping a package-manager process around each command.
This is a harness change confined to the separate NAS instance.
The repository's normal development launcher and other apps are unchanged.

The original nine bun processes accounted for 321 MiB anonymous RSS and
355 MiB swap. One bun process remained after restarting the test stack,
with 77 MiB anonymous RSS and no swap. The full container changed from
2,968 MiB RAM plus 992 MiB swap to 2,556 MiB RAM and zero swap in separate
snapshots. The previous process had been running much longer, so those
container totals are not a controlled comparison. An experimental 128 MiB
Go heap target caused the idle build services to use approximately 1.9
CPU cores over five seconds and was removed. The NAS still showed memory
pressure after the restart. A guarded slow mobile run stopped before it
produced a completed journey.

### Prioritizing session refresh over parser-discovered hints

Vite's static module preload links now use low fetch priority. The script
entry and styles retain their default priority. The online private page
still imports the same early session module once. Public routes do not
start the session. The build checks emitted preload tags so a change to
Vite's HTML formatting cannot silently disable this optimization.

Local Chromium medians below use three fresh contexts per build, profile
and route via `scripts/navigation-perf/measure-shell-start.mjs`. The
loopback server used Brotli quality 5 and a synthetic 401 refresh response.
The slow mobile profile used 150 ms latency, 200,000 bytes/s downstream and
93,750 bytes/s upstream. The comparison verified one private refresh and
one app entry request per trial, and neither on the public invalid link.

| Profile     | Refresh start (ms) | Refresh duration (ms) | Shell evaluation (ms) | Public alert (ms) |
| ----------- | -----------------: | --------------------: | --------------------: | ----------------: |
| Desktop     |            34 → 13 |                 1 → 2 |               40 → 40 |           56 → 52 |
| Mobile      |            34 → 14 |                 0 → 2 |               40 → 40 |           45 → 46 |
| Slow mobile |        1,200 → 558 |             193 → 160 |         2,605 → 2,598 |     1,479 → 1,483 |

The session request started sooner. Shell evaluation still exceeded two
seconds on slow mobile. These measurements exclude login, tenant data and
route rendering. The isolated NAS served the updated HTML and worker.
Its guarded authenticated rerun stopped under memory pressure with zero
completed journeys, despite over 1 GiB free swap after shutdown. There is
no new end-to-end result for that run. No hosted environment was changed.

### Building and preparing the translation dictionaries

Admin builds use the browser's native `Object.entries` in Polyglot's
phrase enumeration. The transform is restricted to the dependency's
specific CommonJS binding. A changed source shape falls back to the
package implementation. A Vite test checks the installed library, the
absence of its entries shim and the translated values of all built-in
keys in Spanish, English and Portuguese with counts 0, 1 and 2.

The app now prepares the selected language's dictionary on first use.
The other languages remain available synchronously, including offline.
A regression test compares all three dictionaries with the former
Lodash merge, including nested English fallback strings. Another checks
that switching back to a language reuses the prepared dictionary.
The default provider export is marked pure so the production app can
omit the unused provider created for consumers of that export.

| Startup graph  | Requests before and after | Gzip bytes before → after | Brotli bytes before → after |
| -------------- | ------------------------: | ------------------------: | --------------------------: |
| Boot           |                        12 |         203,172 → 196,124 |           191,353 → 184,452 |
| Private shell  |                        49 |         370,411 → 363,351 |           347,113 → 340,235 |
| Pages home     |                        64 |         423,090 → 416,043 |           397,481 → 390,615 |
| My Day         |                        81 |         488,142 → 481,088 |           457,339 → 450,463 |
| Studio records |                        98 |         630,492 → 624,140 |           593,429 → 587,207 |

The same Chromium shell probe as the priority comparison ran with three
fresh contexts per route, profile and version. Medians are in milliseconds.

| Profile     | Shell evaluation before → after | Public alert before → after |
| ----------- | ------------------------------: | --------------------------: |
| Desktop     |                         41 → 38 |                     52 → 47 |
| Mobile      |                         41 → 38 |                     48 → 44 |
| Slow mobile |                   2,584 → 2,596 |               1,466 → 1,481 |

The smaller payload did not improve the slow mobile median. This probe
uses a synthetic refresh response and cannot measure authenticated
readiness. Type checking, production asset checks and 194 focused tests
passed. The isolated NAS served matching Admin and Flows HTML. Host
memory pressure prevented a paired authenticated baseline, so the
browser remained stopped after the update.

### Reducing private shell requests

Group the private client, workspace hooks and React Admin contexts by exact
module path. Keep their transitive imports separate so public controls do
not bring in private code. The build checks the static dependency graphs of
registration, forms, pages, quotes and both booking routes for the app, session hooks and
private contexts. The combined public graph is a regression check, not a
per-visitor download size. The browser diagnostic checks that every private
shell asset is requested once and the invalid public URL only needs boot.

| Graph          | Requests before → after | Gzip bytes before → after |
| -------------- | ----------------------: | ------------------------: |
| Private shell  |                 49 → 32 |         363,351 → 358,242 |
| Studio records |                 98 → 81 |         624,140 → 618,351 |

Local Chromium medians in milliseconds over three fresh contexts per
profile and build, using HTTP/1 on loopback, Brotli quality 5 and a simulated
401 refresh. The private marker measures module evaluation. The public
marker requires the invalid form alert and language selector.

| Profile     | Private evaluation |  Public alert |
| ----------- | -----------------: | ------------: |
| Desktop     |            43 → 37 |       44 → 46 |
| Mobile      |            40 → 37 |       49 → 49 |
| Slow mobile |      2,586 → 2,311 | 1,462 → 1,483 |

Slow mobile refresh duration moved from 157 to 162 ms. Moving private
hints ahead of the main stylesheet raised it to 350 ms in a separate
experiment, so the hint order is unchanged. Slow mobile still exceeded
the two-second target before any authenticated data or rendering.

The isolated NAS served the matching Admin and Flows HTML. Memory
pressure stopped the browser in both authenticated runs with zero
completed journeys. The app remained up without restarts. No paired
authenticated result is available for this change. Preview and production
were untouched.

### Authenticated Studio after grouping private requests

A later retry completed all three profiles in the separate NAS instance
before the scroll change below. Chromium had 1.5 CPUs, 700 MiB RAM and
no browser swap. Each profile used a new context for one Studio → My Day
→ Studio journey with 100,000 synthetic contacts. Mobile profiles use
emulation. Results are milliseconds unless indicated.

| Profile     | Cold Studio | My Day | Studio return | Selection | Blank SPA samples | Scroll p95 | Scroll intervals over 50 ms |
| ----------- | ----------: | -----: | ------------: | --------: | ----------------: | ---------: | --------------------------: |
| Desktop     |       3,463 |    414 |           184 |      37.1 |             0/193 |       33.4 |                       3/120 |
| Mobile      |       2,716 |    274 |           131 |      19.0 |             0/191 |       16.8 |                       0/120 |
| Slow mobile |       5,695 |    914 |            94 |      25.6 |             0/214 |       16.8 |                       0/120 |

The table remounted on all three returns. Each return included a long
frame with 92, 92 and 60 ms of script work respectively. These durations
include measurement work. No scroll sample was blank. Cold document
startup is outside the SPA blank-frame sampler. All three selection
measurements met the 50 ms target. Only slow mobile met the return
target in this sample. All cold visits exceeded two seconds. The shared
host was under variable pressure, so single runs cannot establish a
difference attributable to the build.

### Studio table scroll controls

The records viewport compares its horizontal offset before reading the
scrollable width or scheduling a state update. A resize of either the
table or its container recomputes overflow even at an unchanged offset.
Outer scroll events share one pending animation frame and a single bounds
read for the scroll parent. The regression test recorded two width reads
for two vertical scroll events before the change and zero afterward. It
also checks horizontal navigation and removal of the controls when the
table fits. The Admin build, type check and 195 focused tests passed.

The new build served matching Admin and Flows HTML on the separate NAS.
The host memory guard stopped the subsequent desktop browser run before
a complete journey was recorded. The app stayed up with zero restarts.
The three authenticated rows above therefore remain the pre-scroll
reference. A local slow mobile repeat of the synthetic 401 diagnostic
measured 2,308 ms median module evaluation over three trials. It excludes
the records grid. No Preview or production environment was updated.

### Studio stylesheet deduplication

The Studio engine imported the global stylesheet again, duplicating the
Tailwind utilities, base styles and theme when opening a collection.
Using a Tailwind reference preserves the generated color fallbacks.
Removing the reference entirely changed 14 serialized CSS rules in
Chromium. With the reference, the combined stylesheets retained every
previous rule. Computed styles for 116 elements and full-page screenshots
matched for a synthetic 25-row table at 1440 and 390 CSS pixels in both
light and dark themes. This comparison covers a fixture, not every page.

| Resource                                  |  Before |   After |
| ----------------------------------------- | ------: | ------: |
| Additional Studio CSS, uncompressed bytes | 240,906 |  56,119 |
| Additional Studio CSS, gzip bytes         |  39,246 |  11,543 |
| Additional Studio CSS, Brotli bytes       |  35,410 |  11,025 |
| Studio records graph, gzip bytes          | 618,433 | 590,683 |
| Studio records graph, Brotli bytes        | 582,295 | 557,909 |

Local Chromium loaded the three additional stylesheets in parallel after
the shell styles were present. The timer ended after stylesheet load and
a layout read on a synthetic 25-row table. Three fresh contexts per build
and profile alternated builds over loopback HTTP/1 with Brotli quality 5.
Median times were 4 → 2 ms on desktop and emulated mobile and 345 → 228 ms
on emulated mobile at 150 ms latency and 200,000 bytes/s down. This
isolates CSS delivery and application. The measurement excludes script
evaluation, authentication and data access.

The previous build failed the new CSS budget. The updated build passed
and the isolated NAS returned byte-identical Brotli files for all three
stylesheets. Low host swap headroom prevented a new authenticated browser
comparison. No Preview or production environment changed.

### Studio drawer loading

The records grid and Studio engine share a single on-demand drawer import.
Focus and pointer entry on the configuration controls prepare it. Record
creation and editing also prepare it when the configured surface uses a
drawer. On a coarse pointer without hover, the committed grid schedules
idle preparation and cancels it on exit. Offline mode, data saving and
2G connections suppress speculative work. The service worker still includes
the drawer and its dependencies. A cold open shows a dismissible status
dialog. An import failure offers a retry. Only the module is cached.

The Studio records graph changed from 81 to 80 files and from 590,683 to
582,297 gzip bytes (557,909 to 549,841 Brotli bytes). The new guard rejected
the previous eager build and accepted the deferred build. In six fresh
Chromium contexts on the new build the grid import never fetched the drawer.
A subsequent direct import requested it exactly once per context.

| Local module diagnostic   | Grid before | Grid after | Separate drawer after |
| ------------------------- | ----------: | ---------: | --------------------: |
| Mobile viewport           |       27 ms |      26 ms |                  1 ms |
| Throttled mobile viewport |    2,141 ms |   2,126 ms |                208 ms |

Medians use three contexts per build and profile over loopback HTTP/1 with
Brotli quality 5. The throttled profile used 150 ms latency and 200,000
bytes/s down. The test imports the grid after the public bootstrap without
mounting a workspace. Another throttled trial with the intermediate build
measured 2,125 → 2,134 ms. The difference is too small to establish a
reliable reduction in grid load time.

A separate Chromium fixture bundled the real drawer component and delayed
its module by 220 ms. One desktop activation without hover reached the
first animation frame after the pending status appeared in 29 ms. The
second opening reached the field in 5 ms. With touch emulation and a
550 ms pause before activation to allow idle preparation, the field
appeared in 7 and 9 ms. Each context requested the module once. These
single observations measure a synthetic click to the next animation
frame after insertion, excluding input hardware and paint completion.
They do not establish full authenticated performance. The NAS host had
low swap headroom, so these runs used local Chromium. No Preview or
production environment was changed.

### Request editor transactions

Request reuses the editor setup, equivalent completion names and the
change handler across draft updates. The handler forwards edits to the
latest committed callback. A changed variable list still updates the
completion extension. The workspace deduplicates names with a set and
reuses the formatted run input while its source is unchanged.

The editor is keyed by session, workspace scope, flow, step and pane.
This isolates CodeMirror's pending text updates and undo history when a
user switches fields immediately after typing. Each field retains its
draft in the workspace. Switching fields starts a new editor history.
Regression tests count actual reconfiguration transactions, check the
latest callback and change variable names. A separate workspace test
switches between the body and both scripts immediately after edits and
checks each value on return.

A local Chromium fixture used the production React bundle of the Request
code editor in JavaScript mode with 150 synthetic variable names. Each
parent update supplied an equivalent array and a fresh callback. Three
fresh contexts per version alternated builds. The first probe sent 95
characters without deliberate delay and checked the final draft and a
subsequent edit with a changed callback.

| Measurement                                          | Before | After |
| ---------------------------------------------------- | -----: | ----: |
| Document changes per burst                           |     95 |    95 |
| Reconfigurations per burst                           |     95 |     0 |
| Median burst duration including automation (ms)      |     91 |    66 |
| Median keydown to next frame with updated draft (ms) |   15.4 |  15.6 |
| p95 keydown to next frame with updated draft (ms)    |   17.3 |  17.2 |

The frame probe waited for the next animation frame with the updated
draft after each of 38 inputs per context, or 114 samples per version.
No sample reached 50 ms. Individual frame latency was effectively
unchanged. The frame probe excludes physical input and paint completion.
Neither probe measures workspace navigation, server persistence or the
full authenticated application. Type checking, the asset checks and
157 Request tests passed. The isolated NAS served the matching compressed
editor module. Low host swap headroom precluded another NAS browser run.
Preview and production were unchanged.

### Authenticated NAS test grid after the Request editor change

The isolated local stack used the built Admin and Flows assets, local D1
and 100,000 synthetic contacts. Chromium had 1.5 CPUs, 700 MiB of RAM
and no browser swap. Service workers were blocked. Both mobile profiles
emulated a 390 × 844 touch viewport at 2×. Slow mobile added 150 ms of
latency and limited download/upload to 200,000/93,750 bytes per second.
Each cell shows one cold visit and one return in milliseconds. The
intermediate route was My Day unless otherwise indicated.

| Journey            |     Desktop |      Mobile | Slow mobile |
| ------------------ | ----------: | ----------: | ----------: |
| Office             |  1,979 / 89 |  1,868 / 55 |  4,026 / 43 |
| Pages              |  3,895 / 62 |  1,750 / 56 |  4,115 / 38 |
| Flows              |  2,132 / 71 |  1,869 / 82 |  5,343 / 80 |
| Studio             | 4,325 / 130 | 2,762 / 144 | 6,084 / 120 |
| Studio via Request | 3,050 / 233 | 2,501 / 140 | 5,920 / 144 |
| Request            |  2,231 / 82 |  2,353 / 64 |  4,247 / 59 |

Four cold visits met the two-second target. Twelve returns met the
100 ms target. All six Studio returns missed, including the first
cached view (119–233 ms on desktop and slow mobile, 139–141 ms on
mobile). There were zero blank samples across 3,815 SPA frames and
720 Studio scroll intervals. The SPA sampler excludes cold document
startup. Scroll p95 was 16.7–16.8 ms. Three desktop intervals exceeded
50 ms. Neither mobile profile recorded an interval over 50 ms.

| Time to visible control feedback (ms)    |     Desktop |      Mobile | Slow mobile |
| ---------------------------------------- | ----------: | ----------: | ----------: |
| Office, first / return                   |  11.6 / 9.7 |  12.4 / 7.0 |   8.3 / 9.8 |
| Pages, first / return                    | 38.1 / 49.8 | 39.2 / 22.7 | 35.6 / 15.3 |
| Flows, workflow / template search        |     68 / 25 |     38 / 16 |     51 / 26 |
| Studio, selection after My Day / Request | 45.0 / 44.8 | 21.0 / 20.9 | 18.7 / 18.6 |
| Request, first / return                  | 24.3 / 13.8 |  20.8 / 9.7 | 16.3 / 10.2 |

Workflow search missed the strict 50 ms target twice. On slow mobile,
identity reads began 1,741–1,892 ms after token refresh completed.
This gap overlaps private application loading. A settled identity
response cannot replace fresh server verification for offline lease
renewal. The gap is not a measurement of recoverable server time.

For this benchmark only, the isolated launcher disabled file watching
for Auth, Request and Hook Executor and stopped their build services
after HTTP readiness. These three workers require a manual restart
after a source edit. API and connectors retained their shared local
runtime. The older instance used 2,120 MiB RAM plus 991 MiB swap.
After the desktop run the new instance used 2,565 MiB RAM and no swap.
Uptime and host pressure differed. These snapshots do not isolate the
effect of the launcher.

The host pressure guard stopped an initial browser before any journey
completed and interrupted the next mobile pass during Request. Five
completed mobile journeys were retained. The local API process exited
with status 1 following socket errors and the isolated stack restarted
once. The full slow mobile pass and the separate mobile Request retry
ran after restart. Both Admin and Flows HTML hashes matched the local
build. Reports used the leanwarm and leanrequest prefixes. These
single observations provide a baseline under a different memory cap
and CPU instrumentation from earlier runs. They cannot establish an
editor change effect on navigation. Preview and production were untouched.

### Save recovery on the same local build

The synthetic Studio row was edited after a round trip. The fixture
rejected the first local insert and dropped the first server
acknowledgement on retry. Desktop and mobile both retained the draft,
replayed the same mutation and version, cleared the outbox and displayed
the persisted value after reload. Rejection / retry feedback was
65.8 / 49.1 ms on desktop and 29.5 / 46.9 ms on mobile. Desktop
rejection missed the 50 ms target. The pressure guard interrupted
slow mobile during startup, before the save probe. The original report
is incomplete and excluded from the totals.
A second attempt waited two minutes without reaching the host memory
threshold for launching Chromium. Slow mobile save recovery on this
build remains unverified.

### General workflow catalog rendering

The general catalog renders at most 12 cards at a time. Previous and
Next move through the alphabetically ordered results. Searching or
changing the trigger returns to the first page. Both filters operate
on the full general list. The trigger controls move above the results
on narrow screens. The separate Savia data workflow catalog retains its
own cursor pagination. The underlying general workflow request still
fetches the whole list, so network and initial sorting costs depend on
catalog size.

The page sorts once per workflow array and defers only search text.
Organization data and management permissions come from the current
render. The regression test originally observed 120 mounted cards for
120 workflows. The final test uses 100,000 synthetic workflows and checks
the card bound, paging, scroll reset, filtering, search focus and a match
on the last page.

A local Chrome probe used production-mode component bundles, React
Compiler, a memory router, and synthetic in-memory data with two triggers.
It excluded authentication, network reads, the native catalog and the
parent Admin shell. Each version ran three times at each viewport using
120 workflows. The probe began on an animation frame and recorded the
first subsequent frame with cards. After two settling frames, it entered
a unique query and waited for the matching card. Times are medians in ms.

| Viewport   | First cards, before → after | Search result, before → after | Mounted cards, before → after |
| ---------- | --------------------------: | ----------------------------: | ----------------------------: |
| 1280 × 844 |                     30 → 15 |                       17 → 17 |                      120 → 12 |
| 390 × 844  |                     30 → 16 |                       16 → 17 |                      120 → 12 |

At 390 px the document overflowed horizontally before the change and
fit afterward. Focus remained on the input. A separate single run per
width with 100,000 reverse-ordered records on the updated component
observed 17 ms to cards and 18 ms to the last matching record at both
widths. Fixture construction was outside the timer. The probes
measure frame callbacks, not completed paint or end-to-end dashboard
navigation. The Admin build and asset checks, Flows type check and
161 Flows tests passed.

A second local browser probe included the actual Savia data workflow
catalog with 30 synthetic entries and 120 general workflows. Its styles
previously shipped only with the native editor. Before the layout fix,
the native section occupied 1,322 px on the 390 × 844 viewport and
the general results region collapsed to zero height. The catalog now
loads its own 2,055-byte stylesheet with the workflow route and scrolls
within 30% of viewport height. The general results region measured 150 px
on mobile and 295 px at 1280 × 844. At both widths the browser scrolled
to the last native entry, reached the bottom of the general results,
advanced through all ten pages and verified the last card, disabled Next
button and scroll reset.

The isolated NAS served matching Admin and Flows HTML and the new
workflow stylesheet. The host had insufficient available memory to
launch the authenticated Chromium repeat during the two-minute check.
The component measurements do not establish a new dashboard-to-search
latency. Preview and production remained unchanged.

### Early private styles and smaller startup dictionaries

On the online home entry, the build walks only the static imports of
the private shell. It adds low-priority style preloads for stylesheets
outside the boot graph. Vite still attaches the actual stylesheets at
import time. The build check compares the hints with the independently
measured shell asset graph. Shared styles must appear once and dynamic
editor styles must stay out of the preloads.

The assistant button, sidebar, close labels and tenant loading indicator
use ten UI messages. The Office availability guard uses three. The full
catalogs include those same entries and load with their other consumers.
An exact object comparison against the previous sources matched all 125
UI and 72 Office keys and their three translations. The private shell
limit is now 357,000 gzip bytes. The former build exceeded this limit.

| Gzip bytes                   |  Before |   After |
| ---------------------------- | ------: | ------: |
| Boot                         | 195,795 | 190,741 |
| Private shell including boot | 358,255 | 350,249 |
| Studio records               | 582,281 | 579,509 |
| Pages home                   | 410,629 | 402,620 |
| My Day                       | 475,640 | 472,850 |

The local Chromium shell diagnostic ran five fresh contexts per route,
profile and build over loopback HTTP/1 with Brotli quality 5. Slow mobile
used 150 ms latency, 200,000 bytes/s down and 93,750 bytes/s up. It
verified one request per private asset and one synthetic 401 refresh.
The invalid public form requested neither private dependencies nor a
refresh. The styles column measures the last private stylesheet response
end. The probe also checks that the browser attached each stylesheet.
All times below are medians in ms, before → after.

| Profile     | Styles downloaded | Shell evaluated | Refresh start | Refresh duration |  Public alert |
| ----------- | ----------------: | --------------: | ------------: | ---------------: | ------------: |
| Desktop     |            27 → 9 |         36 → 37 |       13 → 14 |            3 → 2 |       49 → 46 |
| Mobile      |           27 → 11 |         37 → 38 |       14 → 15 |            3 → 3 |       48 → 46 |
| Slow mobile |       2,287 → 862 |   2,307 → 2,298 |     551 → 549 |        163 → 163 | 1,484 → 1,482 |

With only the new hints the slow mobile shell median was 2,315 ms.
Removing the two hints from a copy of the final HTML while keeping
the smaller dictionaries gave 2,326 ms over five additional trials.
The early downloads moved CSS off the critical path, but overall shell
times were close. Slow mobile still missed two seconds before login,
workspace reads and route rendering. The Admin build, type check,
144 focused tests and 58 navigation and build measurement tests passed.

Admin and Flows HTML and all 32 private shell assets returned by the
isolated NAS matched the local build byte for byte after decompression.
Available host memory remained below the browser launch threshold.
There is no new authenticated NAS timing for this build. Preview and
production were untouched.

### Studio record list and source form startup

A Chromium trace of a direct source form link showed the records module
finishing at 16 ms. The drawer request began at 327 ms and the three
control imports started at 353–376 ms. Nested loading boundaries left
the placeholder visible even after the modules had downloaded.

The record list now displays its existing loading indicator locally
while waiting for the shared import. A ready module renders on the first
commit. A pending import uses the latest props when it resolves and a
failed import reaches the enclosing error boundary. Leaving the screen
cancels the component update. For direct form settings, Studio can also
prepare the drawer, layout picker, labels and options together. Focus
or pointer entry on the form tab prepares the controls. The existing
offline, data saver and slow connection exclusions apply to speculative
imports. Only code is prepared. The catalog query still requires the
authorized editor to mount.

Table settings are rendered only on their tab. Switching tabs preserves
the column search and the form draft. The grid indexes selected keys in
a set and counts the resulting visible columns. It avoids rebuilding
defaults for the same schema and serializing identical field objects.
With 100 fields, opening form settings mounted zero hidden column rows
instead of 100. The settings area contained 746 elements instead of 2,674.

The local Chromium comparison used production-mode esbuild component
bundles, built Admin styles, Studio's embedded root and a synthetic
transport. The table response contained 25 rows with four visible fields
and a reported total of 100,000. The form test used a separate empty list
with the same schema. Checks waited for the second row's button or the
layout preview to have positive height at a frame callback. Each version
had two fresh contexts per width and scenario, with five remounts per
context. The delayed variant added 150 ms to each request for the records,
drawer and form control JavaScript modules. It had no throughput limit.
Widths are CSS pixels at 844 px height. Times are in ms.

| Surface       | Width | First mounts before → after | First mounts with delay before → after | Median remount before → after |
| ------------- | ----: | --------------------------: | -------------------------------------: | ----------------------------: |
| Records       |  1280 |           340, 334 → 52, 46 |                    336, 338 → 205, 206 |                   18.5 → 18.5 |
| Records       |   390 |           335, 337 → 52, 52 |                    335, 339 → 202, 191 |                     19 → 18.5 |
| Form settings |  1280 |           688, 669 → 56, 57 |                  1,002, 996 → 211, 208 |                       27 → 23 |
| Form settings |   390 |           678, 677 → 55, 56 |                1,021, 1,009 → 217, 214 |                   26.5 → 22.5 |

The initial module wait improved substantially. Warm list remounts changed
little. These measurements exclude parent navigation, authentication,
replica opening and D1. A reported total does not exercise a real
100,000-row data store. Use the authenticated NAS journey to assess the
complete return path. Its baseline attempt did not launch during the
two-minute memory check.

The Admin type check, production asset checks and 186 focused tests
passed. The records graph grew from 579,509 to 579,596 gzip bytes.
The isolated NAS served matching Admin and Flows HTML and matching
Studio, records, drawer and form control modules. Preview and production
were unchanged.

### Private startup through the identity request

The private entry used to wait for a Suspense retry after its JavaScript
had evaluated. The entry now renders the existing splash until the shared
module promise resolves and mounts the application on resolution. The outer
boundary still handles suspension by descendants. The bootstrap can load
the small page helper independently of the session hooks. The helper
caches code only. Session refresh, membership checks and tenant selection
still use the normal application path.

Run the following against each built directory with Playwright available.
Without the last flag the diagnostic still tests a refresh returning 401.

```sh
for profile in desktop mobile slow-mobile; do
  node scripts/navigation-perf/measure-shell-start.mjs apps/admin/dist "$profile" 5 --identity
done
```

Each cell gives the median in ms before and after the entry change across
five fresh Chromium contexts per version and route. Times start at navigation
except for the last column, which measures the interval in each trial.
The local HTTP/1 server used Brotli quality 5 and synthetic session responses
without memberships. Mobile emulated a 390 × 844 touch viewport. Slow mobile
also used 150 ms latency and 200,000 B/s down, 93,750 B/s up.

| Profile     | Private module evaluated | Identity request started | Evaluation to request |
| ----------- | -----------------------: | -----------------------: | --------------------: |
| Desktop     |                  35 → 41 |                 350 → 56 |              315 → 15 |
| Mobile      |                  36 → 39 |                 347 → 53 |              311 → 15 |
| Slow mobile |            2,292 → 2,286 |            2,408 → 2,304 |              124 → 19 |

The diagnostic checks a single refresh and identity request, shell asset
request counts and applied styles. It also opens an invalid public form
link to check that private startup stays off that path. Bootstrap tests
cover the splash transition and chunk tests protect the helper placement.
The boot graph grew by 219 gzip bytes and the private graph by 20.

These results cover the start of the identity request. They exclude real
login, tenant data, D1 and the time to an interactive workspace. Slow
mobile already exceeds the two-second target at this point. This comparison
ran locally. Preview and production were unchanged.

Set `SAVIA_MAX_SHELL_TO_IDENTITY_MS=100` with `--identity` to fail the
command if the median interval exceeds 100 ms. This optional regression
check targets the delay after code evaluation. It leaves the JSON report
on stdout even when the check fails. A second five-trial run caught the
previous desktop build at 302 ms. The updated build passed at 14 ms on
desktop, 14 ms on mobile and 18 ms on slow mobile.

The isolated NAS served matching HTML for Admin and Flows and all 32
private shell assets matched the local build by SHA-256. The two-minute
memory check ended with 2,118 MiB available, below the 2,300,000 KiB
launch threshold. The authenticated browser did not start. The previous
100,000-contact journey results therefore predate this change.

### Studio catalog scheduling on the isolated NAS

The test instance now builds the local API and connectors once, with file
watching disabled in the local multi-worker launcher. A process-local Node
loader injects the watch setting into the installed Wrangler CLI at runtime.
This is specific to the test harness and its Wrangler version. It leaves
the installed package and repository launchers unchanged. Request and Hook
Executor share one Node controller with separate Worker instances, ports
and persistence paths. Auth runs separately. The harness releases build
services after readiness and requests a single startup garbage collection
in the Auth, Request and Flows controllers. Restart the test stack after
editing worker code. These launcher changes are confined to the isolated
NAS copy. Host memory and CPU pressure varied throughout the runs.

With the previous frontend and the single-build API, a desktop run finished
Office and Pages before the browser stopped under host memory pressure.
Office took 1,676 ms cold and 52 ms on return. Pages took 1,730 and 47 ms,
with 70 ms for its first control response. Office needed a login retry.
A separate Studio run took 4,502 and 150 ms. These are partial observations,
not a new full suite.

The navigation report now includes `studioReads` for completed fetches on
the selected Studio route. It matches the requested tenant and collection
and reports fixed operation labels without copying query strings or IDs
into those entries. Times start at navigation, including on SPA returns.
`beforeRequestMs` is the interval from resource start to request start.
It can include connection setup and browser scheduling. The interval from
request start to response start includes network and server time. Missing
browser timing values produce null. Reads still pending when the report
is collected are absent.

With 100,000 synthetic contacts on local D1, the authenticated Chromium
probe used a 700 MiB browser limit, 1.5 CPUs and no browser swap. Each
Studio → My Day → Studio journey ran separately. The first instrumented
pass used the shared Request controller and the previous frontend.
All times below are in ms. The heading and scrollable rows are separate
readiness checks. Row feedback measures selection after return.

| Profile     | Heading |  Rows | Return | Row feedback | First records refresh on return |
| ----------- | ------: | ----: | -----: | -----------: | ------------------------------: |
| Desktop     |   2,267 | 3,061 |    126 |         40.4 |                             527 |
| Mobile      |   4,998 | 5,491 |    111 |         19.5 |                             180 |
| Slow mobile |   5,381 | 5,885 |    100 |         66.3 |                             168 |

No blanks were sampled across 587 SPA frames or 360 scroll intervals.
Scroll p95 was 16.7–16.8 ms. Each return used zero new module bytes.
The table was visible before records refresh began. One long animation
frame per return included 64–68 ms of script time before readiness.
The strict return budget is below 100 ms, so all three missed.

#### Lowering the priority of bulk Studio module hints

The build gives low fetch priority to dynamic script hints for the app,
records and workspace runtime on the Studio hash route. It leaves
stylesheet loading, access checks, import execution and public routes
unchanged. The transform checks the expected Vite helper statement.
Recheck the generated helper and entry names when upgrading Vite.

In a controlled local HTTP/1 Chromium comparison, the two built helpers
preloaded the same 46 Studio JavaScript files outside the shell. The server
delayed each Brotli response by 55 ms and the synthetic catalog by 80 ms.
The catalog fetch began 20 ms after the hints. Over four alternating fresh
contexts per helper, median wait before sending fell from 389 to 36 ms.
Increasing the request priority alone had left about 409 ms of wait in a
separate probe. These controlled timings exclude authentication and D1.

The authenticated NAS comparison used one completed journey per build
and profile. Mobile emulated 390 × 844 touch at 2×. Slow mobile added
150 ms latency and 200,000 B/s down, 93,750 B/s up. Times are in ms.

| Profile     | First catalog wait before send | First catalog duration |       Heading |          Rows |    Return | Row feedback |
| ----------- | -----------------------------: | ---------------------: | ------------: | ------------: | --------: | -----------: |
| Mobile      |                      1,387 → 8 |            1,473 → 209 | 3,832 → 1,320 | 4,496 → 1,648 |   93 → 86 |  22.7 → 23.7 |
| Slow mobile |                    1,835 → 221 |            2,007 → 382 | 4,925 → 4,733 | 5,175 → 5,161 | 103 → 100 |  15.6 → 18.3 |

The guard stopped the first updated mobile attempt before it saved a
journey. The table uses the complete retry. Both baseline reports finished
around a memory stop. Variation in host load and initial identity timing
prevents attributing the full mobile difference to script priority.
Both updated journeys had a second catalog fetch. On slow mobile the last
table script finished at 4,829 ms and the first records read began at
4,926 ms. The shorter initial catalog wait barely changed time to rows.
The two updated mobile journeys showed no blank samples in 422 SPA frames
or 240 scroll intervals. Both had 16.7 ms p95 scroll intervals.

The private graph grew from 350,356 to 350,480 gzip bytes. The Admin
type check, asset build, 226 focused Admin tests and 56 navigation tests
passed. Five fresh synthetic identity trials per profile measured median
post-evaluation gaps of 14, 14 and 15 ms for desktop, mobile and slow
mobile. All measurements were local. Preview and production were unchanged.

The updated desktop journey took 1,982 ms to scrollable rows, 99 ms
to return and 20.2 ms to show selection. The first catalog fetch waited
12 ms before sending and took 118 ms overall. There were no blank samples
in 196 SPA frames or 120 scroll intervals. Scroll p95 was 33.3 ms.
The earlier desktop pass lacked the request-start split. All 81 served
assets in the Studio records graph matched the local build by SHA-256.
One pass near both thresholds is insufficient to establish repeatability.

### Fewer Studio requests on high-latency connections

Nine static Lucide imports used together by Studio now share a file.
The build keeps the configurable icon modules lazy. Alert, badge, card
and textarea share a second file. Neither file enters public startup
or the private shell. The build checks the cold Studio graph against
a 72-file limit, including the shell, in addition to the existing byte,
offline and deferred-entry checks. The previous build failed the new
check at 81 files. The new build passed at 70.

| Graph          | Files before → after | Gzip bytes before → after |
| -------------- | -------------------: | ------------------------: |
| Private shell  |              32 → 32 |         350,480 → 350,241 |
| Pages home     |              47 → 46 |         402,846 → 403,267 |
| My Day         |              65 → 61 |         473,082 → 472,534 |
| Studio records |              81 → 70 |         579,718 → 577,521 |

Pages transfers 421 more gzip bytes because it uses a subset of the icons.
The public route union stayed at 36 files and grew by 5 gzip bytes.

The local transfer diagnostic took the Studio graph minus the private
shell and requested every remaining stylesheet and low-priority
JavaScript module preload in parallel. It used an HTTP/1 loopback server
with Brotli quality 5 and five fresh Chromium contexts per build and
profile, reversing the order on alternating trials. Time from appending
the links to the last load event fell from 23 to 21 ms on desktop, 40 to
29 ms on mobile and 1,894 to 1,560 ms on slow mobile (medians). This
isolates transfer and preload work. It excludes JS execution, login,
worker requests and rendering.

On the isolated NAS with local D1 and 100,000 contacts, the individual
slow-mobile Studio journey used Chromium with 1.5 CPUs, 700 MiB of RAM,
no browser swap, a 390 × 844 touch viewport at 2×, 150 ms latency and
200,000 B/s down, 93,750 B/s up. Both builds started the identity read
at 2,384 ms. The table scroll module finished at 4,829 → 4,489 ms.
The heading appeared at 4,733 → 4,616 ms and scrollable rows at
5,161 → 4,915 ms. The return was slower at 100 → 122 ms, with no new
module transfer on return. Row selection took 18.3 → 20.3 ms.
No blank samples occurred in the updated journey's 235 SPA frames or
120 scroll intervals. One trial per build cannot establish repeatability.
The cold and return targets remain unmet on this profile.

Run the transfer-only check against each build directory with Playwright
available. A three-trial repeat with the checked-in diagnostic returned
medians of 1,911 → 1,584 ms. The default 401 and synthetic identity modes
also passed. The latter's five-trial median delays from private module
evaluation to the identity request were 13, 13 and 22 ms on desktop,
mobile and slow mobile.

```sh
node scripts/navigation-perf/measure-shell-start.mjs apps/admin/dist slow-mobile 5 --studio-assets
```

The previous build completed all six desktop journeys in a single browser
run. The first updated desktop attempt hit the host memory guard before
saving a complete journey. In the previous slow-mobile run the guard
stopped the browser during Flows after Office and Pages completed.
Incomplete runs are excluded from the timings below. The instance was
restarted before the next attempt. The data store was preserved.

The desktop comparison used one cold visit and one return per journey,
with the same browser limits as the isolated slow-mobile run and no
network throttling. Times are in ms. The intermediate destination was
My Day except for the Studio round trip through Request.

| Journey                  | Cold before → after | Return before → after | Updated control feedback |
| ------------------------ | ------------------: | --------------------: | -----------------------: |
| Office                   |       1,087 → 1,047 |               24 → 40 |              10.5 / 13.5 |
| Pages                    |         940 → 1,167 |               30 → 27 |              31.1 / 22.3 |
| Flows                    |       1,218 → 1,429 |               57 → 66 |                  52 / 34 |
| Studio                   |       1,863 → 1,704 |              82 → 108 |                     34.7 |
| Studio via Request       |       1,970 → 1,652 |              119 → 81 |                     41.8 |
| Request (separate retry) |       1,210 → 1,346 |               87 → 57 |                31.5 / 16 |

The updated run timed out opening Request when the local API process
exited with status 1 after socket errors. The stack restarted automatically
and the separate Request retry passed. The original report retains the
failed journey. Feedback covers first visit / return for Office, Pages
and Request, workflow / template search for Flows, and selection on return
for Studio. Of the completed observations, 6/6 cold visits, 5/6 returns
and 9/10 control responses met the targets. No blanks were sampled in
1,178 SPA frames or 240 scroll intervals. Both Studio scroll runs recorded
a 33.3 ms p95. The browser never sampled the initial document for blanks.
Use these as individual observations under variable load, not a passing
full run or evidence of a speedup for the other applications.

The save diagnostic now checkpoints each stage before it runs. An abrupt
process exit used to leave the startup marker even if login or a later
step had begun. Older interrupted reports cannot identify the final
stage. A test process exiting during login and again during load left the
corresponding incomplete reports. Only the final report after reload
contains the successful save result.

The authenticated NAS probe edited the dedicated synthetic Studio row
after returning, rejected the first outbox insert, then dropped the
acknowledgement for a committed retry. All three completed trials
retained the draft, replayed the same mutation and version, cleared the
outbox and showed the stored value after reload. Visual feedback and
local transaction completion are distinct measurements, both in ms.

| Profile     | Rejection feedback | Retry feedback | Retry local commit |
| ----------- | -----------------: | -------------: | -----------------: |
| Desktop     |               31.4 |           26.5 |               65.5 |
| Mobile      |               26.1 |           17.7 |               32.2 |
| Slow mobile |               34.7 |           36.5 |               55.9 |

The first checkpointed desktop attempt stopped in the edit stage under
memory pressure. Desktop values come from its retry. Before checkpoints,
two slow-mobile attempts ended with login timeouts during local HTTP 503
responses and two were interrupted by the host guard. No partial evidence
counts as success. These trials cover Studio's local outbox only.

The production asset build, Admin type check, 345 focused Admin tests and
59 navigation and build measurement tests passed. All 70 served Studio
assets matched the local build by SHA-256. The local NAS app used the
isolated test stack. Preview and production were unchanged.

### Mobile Flows actions above the workflow list

The six mobile journeys on the compact Studio build measured the
following cold and return times before the Flows layout fix. These are
single runs with the desktop harness limits and mobile viewport above.

| Destination        | Cold ms | Return ms | Feedback ms |
| ------------------ | ------: | --------: | ----------: |
| Office             |   1,223 |        32 | 12.3 / 10.0 |
| Pages              |   1,095 |        40 | 29.9 / 18.9 |
| Flows              |   1,293 |        57 |  Incomplete |
| Studio             |   1,625 |        75 |        28.3 |
| Studio via Request |   1,563 |       103 |        26.5 |
| Request            |   1,050 |        52 | 10.9 / 11.0 |

The Flows dashboard returned, but the subsequent click to open Templates
timed out. A separate run classified the center of the Templates link
as covered inside the iframe. The navigation probe now checks the frame
and parent hit targets only on failed clicks. It reports fixed categories
without logging DOM text or URLs. No forced clicks are used.

The workflow page's action row now retains the space taken by all wrapped
buttons. In a local Chromium comparison at 510 CSS pixels high, a memory
router mounted the actual page with the built stylesheet, twelve synthetic
workflows, administrator controls and a 360 px stand-in for the native
catalog. At both 360 and 390 px wide another button had intercepted the
center of Browse Templates. The search input started at y=173 while the
link occupied y=237–273. With the fix, search starts at y=289 and the
link receives the click. Normal clicks also passed at 768 and 1,280 px
before and after the fix. This component check covers layout and click
delivery. The authenticated journey additionally checks destination
readiness.

The isolated NAS served the rebuilt workflow module with the expected
SHA-256. The same authenticated slow-mobile dashboard journey now opened
both Workflows and Templates using the original click selectors. Search
appeared after 44 and 21 ms, with destination-ready frames at 54 and
252 ms respectively. The dashboard opened cold in 5,125 ms and returned
in 58 ms with the same iframe document. There were zero blank samples
across 253 SPA frames. The cold visit missed the target. Both
unthrottled mobile attempts were interrupted under host memory pressure.

The Flows type check, four focused workflow tests and 60 navigation and
build measurement tests passed. The layout regression test failed against
the old toolbar. The production asset build passed and the dashboard graph
increased by 21 gzip bytes. The Admin document hash was unchanged during
the Flows fix. Only the isolated local instance was updated.

### Bounded Flows template rendering

Templates now mounts at most 12 cards and their icons per page. Search
and tag filters use the whole catalog and reset the page and scroll
position. Small screens place the filters above the list. The API still
returns the full catalog. The change bounds DOM work, while sorting and
filtering still depend on catalog size.

Local Chromium compared the previous and updated components with 500
synthetic templates already in memory, a stub icon, a memory router and
the built Flows stylesheet. Each median covers three fresh pages at a
height of 600 CSS pixels. Timing starts immediately before the React
render and stops at the first animation frame following link insertion.
It excludes network, authentication and icon downloads.

| Width | Previous median | Updated median | Visible card width before / after |
| ----: | --------------: | -------------: | --------------------------------: |
|   360 |           50 ms |          21 ms |                      141 / 296 px |
|   390 |           50 ms |          22 ms |                      141 / 326 px |
|   768 |           50 ms |          15 ms |                      400 / 400 px |
| 1,280 |           49 ms |          16 ms |                      912 / 912 px |

Each updated run advanced a page, searched for the final template and
clicked its link. The regression test also covers tag changes, a partial
last page and backward navigation. It failed against the previous grid.
Seven focused Flows tests, 60 navigation and build measurement tests,
the Flows type check and the asset build passed.

The earlier unthrottled mobile retry on the isolated NAS completed
before the template change. The dashboard opened in 1,308 ms and
returned in 39 ms. Workflows search appeared after 85 ms and Templates
search after 28 ms. The Workflows result missed the 50 ms target.

After verifying the served template module hash, the isolated NAS
completed one authenticated run per mobile profile. A previous attempt
was discarded after the host memory guard stopped the browser. The
complete Flows suite passed all 162 tests.

| Profile     | Cold / return | Workflows search / ready | Templates search / ready | Blank SPA frames |
| ----------- | ------------: | -----------------------: | -----------------------: | ---------------: |
| Mobile      | 1,252 / 27 ms |               41 / 41 ms |              15 / 121 ms |          0 / 196 |
| Slow mobile | 5,256 / 58 ms |               50 / 50 ms |              24 / 238 ms |          0 / 252 |

Slow mobile missed cold readiness and the strict sub-50 ms Workflows
feedback threshold. Search visibility and destination readiness are
separate measurements. The dashboard opens before the template list,
so changes in dashboard startup cannot be attributed to pagination.
These samples exclude cold document frames from blank detection.

Five alternative preload schedules tested on loopback with synthetic
identity and slow mobile showed no clear startup improvement over the
existing schedule. The two baseline shell samples were 2,289 and
2,294 ms. Candidate samples ranged from 2,278 to 2,320 ms and started
session refresh later. The existing preload order remains in place.

### Studio record helpers and CRM logos

The initial record list now groups the storage and column helpers with
collection capabilities, and the two small list hooks together. Canonical
JSON stays independent because Pages uses it without the record helpers.
CRM links remain usable with an external-link glyph while the provider
logos load or if their module fails. The service worker precaches that
module for offline use. The build checks for this separation and limits
the Studio graph to 67 assets. The old graph failed the new limit.

| Dependency graph | Files before → after | Gzip bytes before → after |
| ---------------- | -------------------: | ------------------------: |
| Private shell    |              32 → 32 |         350,241 → 350,216 |
| Pages home       |              46 → 46 |         403,267 → 403,200 |
| Studio records   |              70 → 66 |         577,521 → 570,956 |

The local Chromium transfer diagnostic used five fresh contexts per build
and profile with the same HTTP/1 and Brotli settings as above. Beyond the
private shell, the list fetched 34 files instead of 38. Slow mobile fell
from 1,581 to 1,448 ms and mobile from 18 to 15 ms. Desktop rose from
14 to 21 ms during concurrent local checks. A separate nine-run desktop
repeat in reverse build order after the checks finished measured 14 to
13 ms. Desktop results do not establish a consistent speedup. These
medians cover transfers only and exclude rendering, authentication and D1.

The asset build, Admin type check, 1,276 Studio and build tests and 60
navigation and measurement tests passed. The isolated NAS served the
expected Admin and Flows HTML hashes. Host memory pressure stopped both
the baseline and first updated slow-mobile browser runs before either
completed a journey.
A retry also stopped before the journey report was complete. All three
attempts are excluded from navigation and scroll results.

### Authenticated Studio measurements after deferring CRM logos

The navigation runner writes an atomic snapshot after each route step
and between the Studio scroll, row selection and hint checks. The
`inProgress` field holds unfinished steps separately from `journeys`.
The existing budget checks continue to report an incomplete journey
until the required probes finish. Snapshots are written outside timed
interactions. Keep raw snapshots private, like the final report.

On the isolated NAS the first desktop attempt stopped under host memory
pressure after all three navigation steps and before the scroll sample
was saved. Its snapshot retained the timings. Combining that file with
the completed retry counted two trials, one incomplete and only one
timing sample. All 60 navigation and build measurement tests passed.

The following are individual complete authenticated visits to 100,000
synthetic contacts via local D1. Each returned from My Day. The browser
used 1.5 CPUs, 700 MiB of memory, no browser swap and blocked service
workers. Both mobile profiles used 390 × 844 at 2×. Slow mobile added
150 ms latency, 200,000 B/s down and 93,750 B/s up. All times are in ms.

| Profile     | Cold rows | Return | Row selection | Scroll p95 | Blank SPA frames |
| ----------- | --------: | -----: | ------------: | ---------: | ---------------: |
| Desktop     |     1,969 |     71 |          48.9 |       33.3 |          0 / 188 |
| Mobile      |     1,492 |     79 |          15.7 |       16.7 |          0 / 197 |
| Slow mobile |     5,061 |     96 |          12.6 |       16.7 |          0 / 208 |

All returns transferred zero new JavaScript bytes. No blank samples or
intervals over 50 ms occurred across 360 scroll intervals. SPA sampling
excludes the cold document. Desktop and mobile passed the journey checks
in these runs. Desktop selection was only 1.1 ms below the limit.

Slow mobile missed the cold budget. Identity started at 2,390 ms, the
last table script finished at 4,564 ms, and the first records request
ran from 4,773 to 4,985 ms. The table became useful 76 ms later. The
records request includes network time and server work. Even eliminating
its full duration would leave startup above the target. The measurements
support investigating delivery of the shell and record modules first.
Host pressure varied and the matching baseline was interrupted, so these
samples cannot establish a causal improvement or sustained compliance.

### Common controls and route-specific entry forms

The public and private entries now share one file for the Radix primitives
that both used across three files. Optional menu and collection modules
stay outside that group. Password reset and the booking workspace picker
load only on their own routes, with a local loading state. The booking
route still checks workspace availability and tenant selection before
mounting the picker. Both entries remain in the offline manifest.

At this stage the build rejected a private shell above 31 files and
checked that deferred pages remained available offline. The previous shell failed the
new limit. A browser check also rejects requests for either module during
the Studio shell or invalid public form probe.

| Graph         | Files before → after | Gzip bytes before → after |
| ------------- | -------------------: | ------------------------: |
| Common boot   |              12 → 10 |         191,070 → 190,398 |
| Private shell |              32 → 30 |         350,216 → 347,704 |
| Pages home    |              46 → 44 |         403,200 → 400,669 |
| My Day        |              61 → 59 |         472,529 → 469,998 |
| Studio list   |              66 → 65 |         570,956 → 568,602 |

Chromium ran five fresh contexts per build and profile against the
loopback HTTP/1 server with Brotli quality 5, synthetic refresh and
identity responses, and no tenant membership. Slow mobile used 150 ms
latency and 200,000/93,750 B/s download/upload. Medians are in ms.

| Profile     | Shell evaluation | Identity request start | Invalid public form alert |
| ----------- | ---------------: | ---------------------: | ------------------------: |
| Desktop     |          37 → 35 |                51 → 48 |                   49 → 47 |
| Mobile      |          37 → 36 |                51 → 50 |                   48 → 48 |
| Slow mobile |    2,282 → 2,255 |          2,299 → 2,270 |             1,462 → 1,469 |

The slow profile still exceeded two seconds before the identity read.
Its refresh started at 542 → 558 ms. These measurements stop short of
an authenticated workspace. Separate local checks at 390 and 1,280 px
opened the password form and expired-link recovery, verified one reset
module request on each, opened and closed the consent dialog and toggled
an optional switch. Neither the public form nor home requested either
deferred page. The checks used fixture URLs and submitted no passwords.

The asset build, Admin type check, 139 focused tests and 60 navigation
and measurement tests passed. Admin and Flows documents and all three
new chunks matched the isolated NAS responses after decompression.
The NAS memory guard did not admit a new authenticated slow-mobile
browser within its two-minute window. The previous authenticated test grid
belongs to the preceding build.

### Precompressed transport for the isolated local server

The NAS fixture negotiates Brotli from a separate directory on local disk.
For text and Wasm files between 4 KiB and 1 MiB it now keeps the smaller
of Brotli qualities 5 and 11. All other eligible files use quality 5.
The fixture skips files under 256 bytes and encodings larger than or equal
to the source. Preparation checks every compressed file by decoding it
before writing. It runs on the development host before copying the
fixture, with no compression work on the request path.

Run the following from the repository root. The first command prints the
temporary directory for the local fixture. Keep that directory separate
from the build. No extra assets are packaged for Cloudflare.

```sh
SAVIA_PERF_BROTLI_QUALITY=11 node scripts/navigation-perf/local-compression.mjs apps/admin/dist
for quality in 5 11; do
  for mode in --identity --studio-assets; do
    SAVIA_PERF_BROTLI_QUALITY=$quality node scripts/navigation-perf/measure-shell-start.mjs apps/admin/dist slow-mobile 5 "$mode"
  done
done
```

Static payload bytes below include raw files when the NAS skips
compression. These are overlapping JS and CSS dependency sets. Flows
covers its separate document's dependencies. HTML, headers, images and
API traffic are excluded. The application build stayed identical.

| Dependency set  | Quality 5 | Adaptive | Bytes saved |
| --------------- | --------: | -------: | ----------: |
| Common boot     |   179,222 |  162,851 |      16,371 |
| Private shell   |   326,197 |  298,340 |      27,857 |
| Pages home      |   377,191 |  345,459 |      31,732 |
| My Day          |   441,253 |  404,778 |      36,475 |
| Studio records  |   537,728 |  493,359 |      44,369 |
| Flows dashboard |   211,946 |  190,954 |      20,992 |

Local Chromium medians in ms across five fresh contexts per profile and
encoding used the same synthetic identity fixture and HTTP/1 settings
as above. The diagnostic encodes every served resource, including small
assets, in both runs. Its default remains quality 5.

| Profile     | Shell evaluation | Identity request start | Invalid public form alert |
| ----------- | ---------------: | ---------------------: | ------------------------: |
| Desktop     |          36 → 36 |                49 → 50 |                   43 → 43 |
| Mobile      |          36 → 36 |                49 → 49 |                   43 → 43 |
| Slow mobile |    2,241 → 2,119 |          2,254 → 2,130 |             1,458 → 1,469 |

The separate slow-mobile transfer probe for the 35 additional Studio
assets measured 1,532 → 1,453 ms. It excludes execution and may overlap
other work in the app. Do not add that delta to the shell improvement.
Even at 200,000 B/s with no latency, 493,359 bytes would take 2.47 s
to transfer in full. Reaching useful rows within two seconds requires
reducing or deferring more of the initial dependency set.

The isolated NAS returned the expected hashes for all 101 checked files
after decoding. All 87 negotiated compressed responses also matched
the prepared byte streams. The build checks and 62 navigation and build
measurement tests passed. Preview and production transport are unchanged.
The NAS host stayed below the available-memory threshold for the
authenticated slow-mobile attempt. No new journey sample was recorded.

## Studio grid and history settings

Studio now uses the shared grid directly. Its own column picker and
selection actions remain in place. The general Admin table supplies its
default toolbar, column selector and number formatting separately. Tests
exercise hiding and restoring columns in the general table and fail if
the bare grid imports either control.

The history dialog opens with its title and a localized loading message.
Authorized users can preload the form code on pointer entry or focus
when connection settings permit. The settings request starts only when
the dialog opens. The build checks that the form stays outside the initial
records dependencies and appears in the offline worker. The previous
build failed this new check. The records limit is now 565,000 gzip bytes.

| Studio records | Before | After |
| --- | ---: | ---: |
| Initial files including private shell | 65 | 64 |
| Gzip bytes | 568,602 | 562,151 |
| Isolated NAS adaptive transport bytes | 493,359 | 488,876 |

Local Chromium transfer medians in ms for the additional Studio files
used five fresh contexts per build and profile, HTTP/1 and Brotli quality
11. The slow profile used 150 ms latency and 200,000 bytes/s downstream.
This probe excludes authentication, execution, data access and rendering.

| Profile | Before | After |
| --- | ---: | ---: |
| Desktop | 24 | 19 |
| Mobile | 21 | 22 |
| Slow mobile | 1,442 | 1,407 |

The desktop and mobile sample ranges overlap. On slow mobile the
transfer saved 35 ms at the median. Even without latency, the full
488,876 bytes take at least 2.44 s at that throughput if all files must
arrive before first use. The two-second cold-start target remains open.

The Admin type check, asset checks, 1,407 Admin tests and 62 measurement
tests passed. On the isolated NAS, all 100 decoded files matched the
local build and all 86 compressed responses matched their prepared bytes.
The two-minute NAS memory check did not admit the authenticated browser.
The earlier 100,000-contact journey predates this build. Preview and
production were untouched.

## Consent preferences and common startup

The banner keeps both direct choices available. Pointer entry and focus
can prepare the preferences code when connection settings permit. The
first click shows a localized status while the dialog downloads. A
failed import leaves consent undecided and the direct actions usable.
Closing and reopening retains the unsaved selection. Only an explicit
choice or save persists consent.

The build checks that the dialog is outside private startup and inside
the offline worker. The browser probe also rejects unsolicited dialog
requests on the public and private test routes. The old build failed the
dialog check. The common boot limit is now 180,000 gzip bytes. Small
label and size helpers share a chunk with the existing primitives so
private pages can still use their own switches and dialogs without
additional requests.

| Dependency set | Files before → after | Gzip bytes before → after |
| --- | ---: | ---: |
| Common boot | 10 → 8 | 190,404 → 175,244 |
| Public routes combined | 34 → 33 | 293,714 → 283,757 |
| Private shell | 30 → 30 | 347,691 → 347,734 |
| Studio records | 64 → 64 | 562,151 → 562,158 |

Local Chromium used five fresh contexts per build and profile, loopback
HTTP/1, Brotli quality 11, synthetic refresh and identity responses, and
no tenant membership. Slow mobile used 150 ms latency, 200,000 B/s down
and 93,750 B/s up. Medians are in ms.

| Profile | Invalid public form alert | Private shell evaluation | Identity request start |
| --- | ---: | ---: | ---: |
| Desktop | 44 → 48 | 37 → 36 | 50 → 50 |
| Mobile | 44 → 43 | 38 → 36 | 51 → 49 |
| Slow mobile | 1,478 → 1,484 | 2,127 → 2,137 | 2,142 → 2,153 |

The smaller common download did not produce a measurable startup win.
The slow mobile medians increased by 6–11 ms. The private shell still
needs dialog controls for other screens. These checks stop before
authenticated tenant data or rows are available.

Chromium at widths 390 and 1,280 px also exercised a delayed dialog
response (300 ms), loading feedback, analytics selection, Escape,
reopening, saving and reloading the public page. Each test requested
the preferences module once. The failure path was tested in Vitest.

The Admin type check, build checks, 313 focused Admin tests and 62
measurement tests passed. The isolated NAS returned 101 matching
decoded files and 87 matching compressed responses. Its adaptive common
boot payload fell from 162,884 to 149,509 bytes. The private shell went
from 298,419 to 298,637 bytes. Host memory remained below the browser
admission threshold. Preview and production were untouched.

## Realtime retry deadlines with local Chromium and the isolated NAS

Both builds used a local Chromium process and the same private NAS test
instance, isolated D1 databases, tenant and 100,000 synthetic contacts.
The browser connected through a temporary, process-restricted loopback
test adapter. HTTP responses and realtime subscriptions traveled over
SSH. The fixture used its existing sign-in and second factor on the NAS.
No public endpoint was created. This removes the Chromium memory demand
from the NAS and adds transport and host overhead. Compare within this
setup only. The reports are labeled `local-browser-nas`.

Each build ran the same six journeys once per profile, slow mobile first,
then desktop and mobile. Each cold visit started with cookies only and
a cleared HTTP cache. Service workers were blocked. Both mobile profiles
used a 390 × 844 CSS viewport at 2× with touch. Slow mobile added 150 ms
latency and 200,000/93,750 B/s down/up after authentication. The before
build includes deferred consent preferences. The after build adds a
per-room ticket retry deadline scoped to the client and session. A route
change previously discarded that deadline. No API limits were changed.

The table shows cold and return times in ms, before → after. Feedback
is for the updated build in ms, first visit / return for Office, Pages
and Request, Workflows / Templates search for Flows, and row selection
on return for Studio. The intermediary is My Day unless indicated.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 896 → 665 | 16 → 16 | 14.7 / 17.1 |
| Desktop | Pages | 667 → 648 | 6 → 7 | 37.6 / 13.8 |
| Desktop | Flows | 903 → 813 | 9 → 27 | 57.0 / 31.0 |
| Desktop | Studio via My Day | 899 → 850 | 31 → 24 | 35.7 |
| Desktop | Studio via Request | 837 → 803 | 39 → 33 | 31.6 |
| Desktop | Request | 816 → 771 | 12 → 12 | 34.8 / 16.7 |
| Mobile | Office | 680 → 666 | 10 → 18 | 13.6 / 13.9 |
| Mobile | Pages | 905 → 764 | 8 → 15 | 44.6 / 16.3 |
| Mobile | Flows | 835 → 845 | 22 → 16 | 49.0 / 32.0 |
| Mobile | Studio via My Day | 870 → 806 | 25 → 20 | 36.2 |
| Mobile | Studio via Request | 911 → 859 | 28 → 21 | 36.0 |
| Mobile | Request | 536 → 688 | 20 → 14 | 34.3 / 13.4 |
| Slow mobile | Office | 2955 → 2916 | 7 → 5 | 15.6 / 15.5 |
| Slow mobile | Pages | 3244 → 3278 | 8 → 4 | 33.3 / 15.6 |
| Slow mobile | Flows | 4609 → 4640 | 16 → 24 | 50.0 / 32.0 |
| Slow mobile | Studio via My Day | 4371 → 4358 | 28 → 27 | 32.5 |
| Slow mobile | Studio via Request | 4370 → 4317 | 23 → 28 | 36.6 |
| Slow mobile | Request | 3254 → 3248 | 7 → 17 | 37.7 / 13.4 |

The comparison exited with status 1. Both builds passed 12/18 cold starts
and 18/18 returns. Seven journeys in each build missed at least one gate.
After the change, all six slow mobile cold starts missed two seconds.
Workflows search missed the strict 50 ms threshold on desktop and slow
mobile (57 and 50 ms). The other 28 feedback checks were below 50 ms.
There were zero blank frames in 3,699 → 3,695 SPA samples and zero blank
rows or intervals above 50 ms in 720 scroll samples per build. Scroll
p95 was 16.7–16.8 ms on the updated build. These checks sample visible
pages in the 100,000-contact collection and exclude cold document frames.

On slow mobile the updated build started the identity read at 2,139–2,171
ms across the six journeys. For Studio via My Day the last initial script
finished at 4,066 ms and the records read started at 4,139 ms. Even before
records were requested, the two-second target had already been missed.

Completed HTTP 429 responses for realtime tickets went from 43 to 17.
The server's rate limit spans journeys and its remaining allowance varied.
These single trials cannot attribute the timing or error-count differences
to the change. Three HTTP 404 responses per test grid were for the optional
Request example bundle status. The server returns 404 without a compiled
bundle and the client hides the row when status is unavailable.

The first HTTP-only trial could not carry realtime subscriptions. A later
trial stopped after three journeys when the local API exited and its
container restarted automatically. The comparison uses two complete
matrices collected after recovery with WebSocket support. One preliminary
save probe was interrupted at reload when the adapter lost a request.
The adapter now handles cancelled requests. All partial reports were
excluded from the completed samples.

A separate controlled desktop test opened Studio, visited Request and
returned to Studio. Playwright served each corresponding local build
and forced every realtime ticket request to return HTTP 429 with a
60-second Retry-After. The two rooms requested 1 and 7 tickets before,
then 1 and 1 after. This isolates the retry behavior. The controlled run
does not contribute to the navigation timings.

### Synthetic save after a round trip

Both builds used the isolated save fixture after returning from My Day.
The probe rejected the first local insert, then dropped the first server
acknowledgement. All six complete runs retained the draft, replayed the
same mutation at the same version, cleared the outbox and displayed the
saved value after reload. Times below measure visual feedback in ms.

| Profile | Rejection before → after | Retry before → after |
| --- | ---: | ---: |
| Desktop | 14.4 → 16.5 | 12.8 → 16.0 |
| Mobile | 15.9 → 15.8 | 18.0 → 17.9 |
| Slow mobile | 16.3 → 17.2 | 15.4 → 15.9 |

The Admin type check, asset checks, 190 focused Admin tests and 66
measurement tests passed. The isolated server returned matching hashes
for 101 decoded files and 87 compressed responses. Preview and production
were untouched.

## Flows dashboard navigation and host startup

The dashboard now uses the DOM router's synchronous navigation option
for an ordinary View Workflows activation when the destination module
is already loaded. Cold links and modified clicks retain the default
link behavior. A memory router test checks the committed destination
before the event handler returns, history navigation and modifier keys.

In a separate instrumented mobile run, the search control entered the
DOM 16.0 ms after activation and the frame probe observed it at 48.1 ms.
With synchronous navigation those times were 4.9 and 31.9 ms. These
are browser observations, not display hardware timestamps. The embedded
dashboard graph grew from 228,950 to 229,137 gzip bytes.

Admin now renders the Flows route's loading state while it imports the
host. The host uses nine messages and no longer downloads the full
automation catalog. All 997 compiled catalog entries matched the previous
build. Pending and denied access tests verify that neither the tenant
request nor the editor starts before authorization.

The host added 38,861 → 4,776 gzip bytes beyond the private shell
(33 → 32 total assets including 30 shared assets). This measures the
static dependency graph, not Brotli bytes on the wire. For builds with
an embedded dashboard, the build check requires the host graph, rejects
the full automation catalog in it and caps additional host dependencies
at 12,000 gzip bytes.

### Isolated Flows measurements

The same local Chromium and isolated NAS setup ran Flows → My Day →
Flows, followed by Workflows and Templates. Times are in ms. Each pair
represents two trials. The middle column isolates the navigation change.
Catalog start is relative to the cold document navigation.

| Profile | Workflows before | Navigation only | Both changes | Catalog start before → both | Cold useful before → both |
| --- | ---: | ---: | ---: | ---: | ---: |
| Desktop | 48 | 31 / 34 | 35 / 39 | 606 → 304 / 233 | 963 → 732 / 578 |
| Mobile | 48 | 29 / 39 | 30 / 32 | 608 → 241 / 234 | 856 → 545 / 550 |
| Slow mobile | 50 | 30 / 31 | 32 / 36 | 2721 → 2577 / 2578 | 4553 → 4404 / 4682 |

All six final returns took 6–12 ms. Templates feedback took 29–32 ms.
No blank frames appeared in 1,257 sampled SPA frames across these six
trials. Three realtime ticket requests returned HTTP 429 in the first
set and none in the second. Slow mobile started the catalog request
earlier, but its cold useful times varied on either side of the baseline.

### Full local browser comparison after both Flows changes

The baseline is the previous complete run with per-room ticket deadlines.
The same six journeys ran once per profile with the same settings. Cold
and return values show before → after in ms. Feedback shows updated
first / return times, Workflows / Templates for Flows, and row selection
on return for Studio. Each screen uses My Day unless otherwise indicated.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 665 → 665 | 16 → 6 | 14.6 / 14.7 |
| Desktop | Pages | 648 → 732 | 7 → 6 | 37.7 / 16.9 |
| Desktop | Flows | 813 → 632 | 27 → 17 | 36.0 / 29.0 |
| Desktop | Studio via My Day | 850 → 821 | 24 → 30 | 32.2 |
| Desktop | Studio via Request | 803 → 952 | 33 → 20 | 33.0 |
| Desktop | Request | 771 → 784 | 12 → 14 | 35.9 / 17.8 |
| Mobile | Office | 666 → 681 | 18 → 10 | 16.1 / 15.1 |
| Mobile | Pages | 764 → 729 | 15 → 10 | 33.8 / 15.8 |
| Mobile | Flows | 845 → 545 | 16 → 15 | 37.0 / 31.0 |
| Mobile | Studio via My Day | 806 → 872 | 20 → 25 | 36.1 |
| Mobile | Studio via Request | 859 → 874 | 21 → 30 | 31.2 |
| Mobile | Request | 688 → 684 | 14 → 18 | 45.0 / 12.3 |
| Slow mobile | Office | 2916 → 2958 | 5 → 7 | 15.4 / 13.5 |
| Slow mobile | Pages | 3278 → 3257 | 4 → 8 | 35.0 / 13.7 |
| Slow mobile | Flows | 4640 → 4573 | 24 → 7 | 31.0 / 32.0 |
| Slow mobile | Studio via My Day | 4358 → 4610 | 27 → 13 | 32.4 |
| Slow mobile | Studio via Request | 4317 → 4383 | 28 → 24 | 35.7 |
| Slow mobile | Request | 3248 → 3246 | 17 → 9 | 33.4 / 15.4 |

Feedback passed 28/30 → 30/30. Workflows improved from 57 / 49 / 50 ms
to 36 / 37 / 31 ms on desktop, mobile and slow mobile. All 18 returns
passed in both builds. The updated run recorded zero blank frames in
3,688 SPA samples. Scrolling visible pages of the 100,000-contact
collection produced 720 samples, no blank rows, no intervals over 50 ms
and a p95 of 16.7 ms for each return.

The comparison still exited with status 1. Both builds passed 12/18
cold starts. All six slow mobile starts exceeded two seconds. Identity
reads began at 2,158–2,177 ms on that profile. The final run recorded
16 HTTP 429 responses for realtime tickets and three HTTP 404 responses
for optional Request bundle status. Single samples and shared host load
limit comparisons, especially for screens outside Flows.

Checks passed for 164 Flows tests, 162 focused Admin tests, 66 measurement
tests, both app type checks and builds, and the SPA asset budgets.
The isolated NAS served 102 matching decoded assets and 89 matching
compressed responses. No Preview or production deployment was performed.

## Private navigation and branding requests

The private shell already needs the sidebar icon identifiers, section
validators, tenant branding provider, branding parser and color themes.
They now travel with the session hooks. The grouping rule matches those
specific files and leaves the full schema, configurable icon loaders and
branding editor outside the group. The private shell limit is now 27 files.
The previous build failed this check with 30 files. The new build passed.
These are static dependency counts. The main saving is three requests,
with a negligible change in compressed bytes.

| Graph | Files before → after | Gzip bytes before → after |
| --- | ---: | ---: |
| Public routes combined | 33 → 33 | 283765 → 283716 |
| Early refresh | 4 → 4 | 6443 → 6443 |
| Private shell | 30 → 27 | 347884 → 347881 |
| Pages home | 44 → 41 | 400847 → 400780 |
| My Day | 59 → 56 | 470156 → 470080 |
| Studio records | 63 → 60 | 562214 → 561901 |
| Flows host | 32 → 29 | 352660 → 352655 |

The navigation summary and comparison now include `coldStartup` when a
completed journey reports session or workspace timings. Start times are
relative to the document. Each distribution includes its own sample count.
The refresh-to-identity gap uses paired readings from the same cold visit.
It excludes missing, invalid or overlapping observations. It includes
application loading and browser scheduling. It does not measure server
latency. Reports expose only the selected numeric fields.

### Isolated NAS with local Chromium

The previous complete run is the baseline. Each build used one cold
cookie-only context per journey and profile with the same browser,
transport, compression, synthetic data and network settings as the Flows
comparison above. The table shows milliseconds. Feedback uses first /
return for Office, Pages and Request, Workflows / Templates for Flows
and row selection on return for Studio.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 665 → 665 | 6 → 17 | 16.6 / 13.2 |
| Desktop | Pages | 732 → 663 | 6 → 11 | 38.4 / 14.1 |
| Desktop | Flows | 632 → 564 | 17 → 24 | 32.0 / 32.0 |
| Desktop | Studio via My Day | 821 → 840 | 30 → 26 | 33.3 |
| Desktop | Studio via Request | 952 → 742 | 20 → 36 | 32.9 |
| Desktop | Request | 784 → 757 | 14 → 22 | 40.0 / 15.5 |
| Mobile | Office | 681 → 649 | 10 → 16 | 13.4 / 13.7 |
| Mobile | Pages | 729 → 762 | 10 → 9 | 38.9 / 15.5 |
| Mobile | Flows | 545 → 546 | 15 → 15 | 37.0 / 32.0 |
| Mobile | Studio via My Day | 872 → 814 | 25 → 26 | 35.3 |
| Mobile | Studio via Request | 874 → 856 | 30 → 19 | 33.3 |
| Mobile | Request | 684 → 518 | 18 → 7 | 32.9 / 14.4 |
| Slow mobile | Office | 2958 → 2938 | 7 → 13 | 16.6 / 11.6 |
| Slow mobile | Pages | 3257 → 3241 | 8 → 10 | 37.5 / 13.7 |
| Slow mobile | Flows | 4573 → 4438 | 7 → 20 | 31.0 / 31.0 |
| Slow mobile | Studio via My Day | 4610 → 4466 | 13 → 27 | 32.9 |
| Slow mobile | Studio via Request | 4383 → 4275 | 24 → 28 | 39.3 |
| Slow mobile | Request | 3246 → 3195 | 9 → 8 | 32.5 / 14.3 |

Both builds passed 12/18 cold starts, 18/18 returns and 30/30 feedback
checks. All six slow mobile cold starts still missed two seconds, so the
comparison exited with status 1. The updated build recorded no blank
frames across 3,690 SPA samples. The 100,000-contact collection returned
720 scroll samples with no missing rows or intervals over 50 ms and
p95 values of 16.7–16.8 ms. HTTP 429 responses on realtime tickets
went from 16 to 14. Both runs observed three HTTP 404 responses for
optional Request bundle status.

The six slow mobile cold starts improved by 16–144 ms. Identity reads
started 30–42 ms earlier. With the updated build, 1,400–1,414 ms elapsed
between refresh completion and the identity request, which itself took
169–182 ms. These are single samples per journey. The timing differences
include variation in server load and network scheduling.

### Separate local startup diagnostic

Three fresh Chromium trials per build used the slow mobile profile,
synthetic refresh and identity responses, loopback HTTP/1 and Brotli
quality 11. The NAS was outside this path. Median shell evaluation moved
from 2,148 to 2,114 ms and median identity request start from 2,163 to
2,128 ms. Median evaluation-to-identity time was 13 → 14 ms. All six
invalid public form probes passed the private request isolation check.
These trials measure startup scheduling and exclude useful authenticated
content. The remaining delay overlaps the private shell transfer.

The Admin build, type check, 110 focused Admin tests and 67 measurement
tests passed. The separate NAS instance returned matching hashes for 99
decoded assets and 86 compressed responses. Preview and production were
untouched.

## Overlap the first identity request with private startup

For an online, same-origin private home entry, Admin reads the persisted
lease owner and revocation marker while refreshing the token. After a
successful refresh it can start the identity and profile requests while
the browser is still downloading the private application. The early
identity response is held in memory, separate from the identity cache.
It does not grant permissions or write a lease.

Only the first verification can use this response, and only if it starts
within five seconds of the early request with a matching session generation,
owner and revocation marker. Token replacement, logout and identity changes
discard it. A missing IndexedDB scope disables the optimization. The normal
identity validator handles the response, including server errors. The
existing transaction checks revocation again before writing the lease.
Subsequent renewals still require fresh server verification. Public routes,
offline starts and OAuth callbacks do not enter this path.

The measured early refresh graph grew from 6,443 to 9,054 gzip bytes
across four files. The private shell grew from 347,881 to 348,215 gzip
bytes and still includes 27 assets. These graphs overlap.

### Local synthetic verification

The local Chromium diagnostic uses a synthetic principal without tenant
memberships. It observes the committed IndexedDB profile transaction in
the test page before checking the identity request count. This catches a
second request issued after the application mounts. A negative
`shellToIdentityMs` means the request started before shell evaluation.

```sh
SAVIA_PERF_BROTLI_QUALITY=11 SAVIA_MAX_REFRESH_TO_IDENTITY_MS=100 \
  node scripts/navigation-perf/measure-shell-start.mjs apps/admin/dist slow-mobile 3 --identity
```

Each build ran three times over loopback HTTP/1 with mobile emulation,
150 ms latency and 200,000 / 93,750 B/s down / up. The table shows medians
in ms. Each private trial completed one refresh, one identity request and
a lease write. Each public control avoided private requests.

| Event | Before | After |
| --- | ---: | ---: |
| Private module evaluated | 2101 | 2119 |
| Identity request started | 2116 | 716 |
| Refresh end to identity start | 1403 | 1 |
| Lease transaction committed | 2292 | 2134 |

The request moved earlier by 1,400 ms. The lease became ready 158 ms
earlier because its validation and persistence still require the app to
load. These measurements exclude authenticated tenant content.

### Authenticated NAS comparison

The previous private navigation build and the updated build used the
same isolated NAS stack, a local Chromium client and the existing
synthetic account. Login was outside the timing window. Each journey
started with a fresh HTTP cache and cookies only. The client used
HTTP/1, Brotli quality 11 and blocked service workers. Mobile profiles
used a 390 × 844 viewport, touch and 2× scale. The slow network settings
matched the local diagnostic. The table shows one observation per route
and profile in ms, before → after. Updated feedback is first / return,
except Workflows / Templates in Flows and return row selection in Studio.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 665 → 747 | 17 → 6 | 15.4 / 15.1 |
| Desktop | Pages | 663 → 668 | 11 → 7 | 34.4 / 17.0 |
| Desktop | Flows | 564 → 595 | 24 → 19 | 33.0 / 29.0 |
| Desktop | Studio via My Day | 840 → 857 | 26 → 26 | 33.6 |
| Desktop | Studio via Request | 742 → 851 | 36 → 25 | 33.2 |
| Desktop | Request | 757 → 837 | 22 → 13 | 34.8 / 15.2 |
| Mobile | Office | 649 → 667 | 16 → 5 | 14.4 / 15.5 |
| Mobile | Pages | 762 → 834 | 9 → 10 | 37.6 / 14.7 |
| Mobile | Flows | 546 → 564 | 15 → 7 | 33.0 / 28.0 |
| Mobile | Studio via My Day | 814 → 824 | 26 → 20 | 39.9 |
| Mobile | Studio via Request | 856 → 872 | 19 → 18 | 33.6 |
| Mobile | Request | 518 → 614 | 7 → 7 | 36.4 / 15.7 |
| Slow mobile | Office | 2938 → 2825 | 13 → 5 | 14.4 / 16.6 |
| Slow mobile | Pages | 3241 → 3100 | 10 → 7 | 36.3 / 15.4 |
| Slow mobile | Flows | 4438 → 4212 | 20 → 16 | 36.0 / 31.0 |
| Slow mobile | Studio via My Day | 4466 → 4392 | 27 → 15 | 34.4 |
| Slow mobile | Studio via Request | 4275 → 4138 | 28 → 16 | 38.5 |
| Slow mobile | Request | 3195 → 3158 | 8 → 8 | 37.0 / 16.1 |

Each of the 18 updated cold visits made one refresh and one identity
request, with 0–1 ms between them. On slow mobile, median identity start
across the six journeys moved from 2,133 to 718.5 ms and median workspace
catalog start from 2,345 to 2,158.5 ms. Cold readiness improved by 37–226
ms on each slow journey, still outside two seconds. The comparison exited
with status 1. Both builds passed 12/18 cold starts, 18/18 returns and
30/30 feedback checks. The latest run recorded no blank SPA frames in
3,694 samples. The 100,000-contact collection produced zero blank rows or
intervals over 50 ms in 720 scroll samples, with p95 of 16.7–16.8 ms.

Desktop cold visits took 5–109 ms longer and regular mobile took 10–96 ms
longer. Median refresh duration rose from 96.5 to 110.5 ms on desktop and
94 to 108.5 ms on mobile. Realtime ticket HTTP 429 responses increased
from 14 to 19. Each build observed three HTTP 404 responses for the
optional Request bundle status. NAS memory pressure varied and swap
availability reached 85 MiB after the last profile. These trials do not
isolate the cause of the slower visits.

Five more local synthetic trials per build on each unthrottled profile
measured median lease commit of 50 → 55 ms on desktop and 55 → 54 ms on
mobile. Those trials exclude the NAS, authentication service and tenant
content. They cannot rule out a regression in the full journey.

A separate check with the refresh-to-identity budget set to 100 ms failed
the previous build at 1,404 ms and passed the updated build at 1 ms in
all three slow mobile trials. The gate measures request scheduling only.

After a Studio round trip through My Day, the synthetic save fixture
rejected a local write and dropped the first server acknowledgement on
retry. All three profiles retained the draft, confirmed replay, cleared
the outbox and displayed the saved value after reload. Visual feedback
for rejection / retry took 14.2 / 15.3 ms on desktop, 13.9 / 13.9 ms on
mobile and 16.9 / 15.1 ms on slow mobile. Realtime ticket throttling
continued during this separate probe.

The Admin type check, build, 162 focused Admin tests and 67 measurement
tests passed. These include revocation by a second tab between early
fetch and verification, logout, failed requests and expired proofs.
The isolated server returned 99 matching decoded assets and 86 matching
compressed responses. Preview and production were untouched.

## Load sidebar menus on intent

The account trigger still displays the current identity and workspace
and listens for account changes. The account actions, language picker,
appearance controls and installation menu item load on pointer entry,
focus or activation. The Pages creation button uses the same behavior
for both top-level and nested pages. Activation displays a busy indicator
while the module loads. Escape, Tab or an outside pointer press cancels
the pending opening. The loaded dropdown handles subsequent activations
and focus restoration. A failed import shows an error and allows a retry.

The layout imports the installation banner directly. Going through the
shared PWA entry also brought the installation menu button into startup.
The private React Admin group includes the resource definition, data
provider and undo registration contexts used by both the app and menu.
The service worker precaches both menus and their static dependencies.
The build checks the offline manifest, keeps both menu entries and the
dropdown module out of private startup, and limits the private shell to
26 files and 340,000 gzip bytes. The previous build exceeded both limits.

| Static graph | Assets before → after | Gzip bytes before → after |
| --- | ---: | ---: |
| Private shell | 27 → 26 | 348215 → 337970 |
| Pages home | 41 → 43 | 401103 → 400619 |
| My Day | 56 → 58 | 470407 → 469933 |
| Studio records | 60 → 62 | 562253 → 556730 |
| Flows host | 29 → 28 | 352988 → 342746 |

Pages and My Day still use dropdowns within their own content. Studio
uses the shared focus and collection primitives. Loading those modules
after the shell moves requests onto the first visit to these screens.

Three local Chromium trials per build used synthetic identity responses,
loopback HTTP/1, Brotli quality 11 and the slow mobile profile. Median
private module evaluation moved from 2,126 to 2,080 ms. Median profile
transaction completion moved from 2,142 to 2,095 ms. The diagnostic
checks both private startup and the invalid public form control for
unexpected menu imports. It excludes authenticated tenant content.

### Local Chromium with the isolated NAS

The baseline includes the early identity request. The updated build
adds the deferred menus. The same six journeys ran once per profile
using the network and browser settings above. Values are in ms. Feedback
shows the updated first / return times, Workflows / Templates for Flows
and return row selection for Studio.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 747 → 719 | 6 → 6 | 16.0 / 14.1 |
| Desktop | Pages | 668 → 681 | 7 → 6 | 34.1 / 14.2 |
| Desktop | Flows | 595 → 670 | 19 → 9 | 32.0 / 29.0 |
| Desktop | Studio via My Day | 857 → 883 | 26 → 23 | 38.2 |
| Desktop | Studio via Request | 851 → 835 | 25 → 19 | 49.4 |
| Desktop | Request | 837 → 770 | 13 → 13 | 34.7 / 17.6 |
| Mobile | Office | 667 → 713 | 5 → 5 | 15.2 / 13.1 |
| Mobile | Pages | 834 → 729 | 10 → 5 | 39.8 / 15.6 |
| Mobile | Flows | 564 → 597 | 7 → 8 | 30.0 / 29.0 |
| Mobile | Studio via My Day | 824 → 815 | 20 → 14 | 32.3 |
| Mobile | Studio via Request | 872 → 801 | 18 → 24 | 41.6 |
| Mobile | Request | 614 → 713 | 7 → 7 | 33.4 / 15.6 |
| Slow mobile | Office | 2825 → 2750 | 5 → 10 | 15.3 / 13.1 |
| Slow mobile | Pages | 3100 → 3204 | 7 → 22 | 34.1 / 16.6 |
| Slow mobile | Flows | 4212 → 4190 | 16 → 7 | 35.0 / 26.0 |
| Slow mobile | Studio via My Day | 4392 → 4556 | 15 → 17 | 30.4 |
| Slow mobile | Studio via Request | 4138 → 4143 | 16 → 21 | 33.6 |
| Slow mobile | Request | 3158 → 3137 | 8 → 11 | 34.4 / 15.2 |

Both builds passed 12/18 cold starts, 18/18 returns and 30/30 feedback
checks. All six slow mobile cold visits exceeded two seconds, so the
comparison exited with status 1. The workspace catalog request started
29–53 ms earlier on every slow visit. Useful content timing was mixed.
Office, Flows and Request improved by 75, 22 and 21 ms respectively.
Pages took 104 ms longer. Studio via My Day took 164 ms longer and
Studio via Request took 5 ms longer. Single trials, different request
ordering and variable NAS pressure limit attribution. Free swap fell
to 1 MiB while the local browser exercised the isolated server.

The updated build recorded zero blank frames in 3,723 SPA samples.
In the 100,000-contact fixture, 720 scroll samples showed no missing
rows or intervals above 50 ms. Scroll p95 was 16.7–16.8 ms.
Realtime ticket HTTP 429 responses went from 19 to 17. Both runs
observed three HTTP 404 responses for optional Request bundle status.

### Sidebar interaction checks

A separate Pages → My Day → Pages pass per profile checked that neither
menu entry had loaded, then opened each menu twice using a mouse on
desktop and touch on mobile. Each trial checked the destination link,
closed with Escape and confirmed focus returned to the trigger. The
table gives ms from pointer down to the first observed frame with a busy
indicator or open menu, then to the first open menu with nonzero height.
The last column measures the open menu on the second activation.

| Profile | Menu | First feedback | First open | Reopen |
| --- | --- | ---: | ---: | ---: |
| Desktop | Account | 38 | 56 | 14 |
| Desktop | Create | 15 | 32 | 14 |
| Mobile | Account | 40 | 64 | 33 |
| Mobile | Create | 31 | 48 | 33 |
| Slow mobile | Account | 35 | 250 | 32 |
| Slow mobile | Create | 34 | 187 | 34 |

First feedback and final availability are distinct. A cold touch can
still wait for the menu code, especially on slow connections. The
additional slow Pages journey also missed its cold readiness target.
The account and page menu measurements are separate from the 30
standard control probes.

The Admin build, type check, 247 focused tests and 67 measurement tests
passed. The private instance served 104 matching decoded files and 90
matching compressed responses. Preview and production were untouched.

## Pages list and document startup on the isolated NAS

The list now loads the document pane on keyboard focus, pointer down,
creation or a direct document visit. Document reads and the pane import
can run together. The title, save queue, sharing controls, draft
fingerprinting and recovery validation stay together. The body editor
remains a separate import. Folder links skip the body editor. A local
status message covers a pending import. Leaving the route discards the
pending mount. The build includes the pane in the offline manifest.

The first document visit can incur an extra request. Static Pages icons
share a chunk, as do the collection and focus helpers used by menus and
tabs. Configurable icons remain lazy. The build rejects a Pages home
graph above 36 assets or 375,000 gzip bytes and checks for eager document,
schema, editor, metadata and history chunks.

| Static graph | Assets before → after | Gzip bytes before → after |
| --- | ---: | ---: |
| Private shell | 26 → 26 | 337970 → 337882 |
| Pages home | 43 → 34 | 400619 → 365558 |
| My Day | 58 → 58 | 469933 → 469713 |
| Studio records | 62 → 62 | 556730 → 556482 |
| Flows host | 28 → 28 | 342746 → 342654 |

### Local Chromium with the isolated NAS

The baseline is the deferred menu build above. Each build ran once per
journey and profile with synthetic authentication outside the timer,
a fresh browser context, service workers blocked, HTTP/1 and Brotli
quality 11. Mobile uses a 390 × 844 touch viewport at DPR 2. Slow mobile
also applies 150 ms latency, 200,000 B/s down and 93,750 B/s up without
CPU throttling. Times are in ms. Feedback covers the current build's
first and return controls, Workflows and Templates for Flows, and row
selection on return for Studio. Single runs include network and host
variation.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 719 → 796 | 6 → 11 | 14.6 / 12.4 |
| Desktop | Pages | 681 → 647 | 6 → 6 | 39.7 / 14.6 |
| Desktop | Flows | 670 → 532 | 9 → 18 | 37.0 / 31.0 |
| Desktop | Studio via My Day | 883 → 868 | 23 → 34 | 37.0 |
| Desktop | Studio via Request | 835 → 820 | 19 → 33 | 36.4 |
| Desktop | Request | 770 → 797 | 13 → 11 | 41.6 / 17.7 |
| Mobile | Office | 713 → 835 | 5 → 11 | 14.8 / 15.9 |
| Mobile | Pages | 729 → 746 | 5 → 11 | 36.9 / 14.8 |
| Mobile | Flows | 597 → 548 | 8 → 11 | 30.0 / 33.0 |
| Mobile | Studio via My Day | 815 → 881 | 14 → 14 | 31.5 |
| Mobile | Studio via Request | 801 → 918 | 24 → 30 | 36.6 |
| Mobile | Request | 713 → 654 | 7 → 18 | 39.1 / 12.6 |
| Slow mobile | Office | 2750 → 2788 | 10 → 5 | 16.1 / 15.2 |
| Slow mobile | Pages | 3204 → 2845 | 22 → 4 | 33.5 / 17.7 |
| Slow mobile | Flows | 4190 → 4208 | 7 → 22 | 34.0 / 31.0 |
| Slow mobile | Studio via My Day | 4556 → 4670 | 17 → 20 | 37.0 |
| Slow mobile | Studio via Request | 4143 → 4199 | 21 → 21 | 32.3 |
| Slow mobile | Request | 3137 → 3155 | 11 → 16 | 33.0 / 15.5 |

The comparison returned status 1. All 12 desktop and unthrottled mobile
cold starts were under two seconds. All six slow mobile cold starts
missed that target. On slow mobile Pages improved by 359 ms, while the
other five visits took 18–114 ms longer. Pages gained 34 ms on desktop
and lost 17 ms on unthrottled mobile. The static reduction did not
produce a consistent speedup across screens.

All 18 returns took 4–34 ms. All 30 control checks were below 50 ms.
There were no blank frames in 3,728 navigation samples. Both Studio
journeys used 100,000 contacts. The 720 scroll samples had no missing
rows or intervals above 50 ms, with a p95 of 16.7–16.8 ms. Realtime
ticket requests returned HTTP 429 fifteen times, down from seventeen.
The optional Request bundle status returned HTTP 404 three times in
each build. No server limits changed.

A separate browser check on each profile used synthetic read responses
for the Pages list and one document. After a round trip via My Day, no
document pane or body editor request had completed. Selecting the link
displayed the expected title and original body on all three profiles.
On both mobile profiles the title appeared before the editor download
finished. This checks the load sequence with real browser assets and
does not measure the document API. The slow mobile list still exceeded
the cold threshold in this check.

The Admin build, type check, 435 focused tests and 67 measurement tests
passed. The isolated server returned matching hashes for 98 decoded files
and 89 compressed responses. Preview and production were untouched.

### Synthetic Studio save recovery

After returning from My Day, each profile rejected a local insert and
lost the first server acknowledgement on retry. All retained the draft,
replayed the same mutation at the same version, cleared the outbox and
showed the saved value after reload. These times measure visible feedback
and exclude server confirmation.

| Profile | Rejection (ms) | Retry (ms) |
| --- | ---: | ---: |
| Desktop | 14.2 | 15.9 |
| Mobile | 16.3 | 16.3 |
| Slow mobile | 15.7 | 12.9 |

## Tenant subscription batching and ticket counts

A desktop trace on the isolated NAS showed a settings subscription
followed by a second ticket for records, settings and Studio after
17–166 ms on several cold starts. Some first requests were already
cancelled by the time the server replied. Both ticket issuance and
the WebSocket upgrade use the realtime routes. The API configuration
allows 30 realtime attempts per principal per minute. Separate room
capacity limits also exist. Status codes alone cannot identify which
limit fired.

The tenant room now waits up to 250 ms for more topics when its first
subscription is settings alone. A new topic cancels the pending timer
and immediately requests the current set. Settings-only screens may
start receiving hints up to 250 ms later. This does not delay the
opening data read. Changes to an established subscription still take
effect immediately. No unrequested topics are added. Platform and
personal subscriptions, authorization checks, ticket expiry and rate
limits are unchanged. Tests exercise unmount, tenant switch and principal
rotation during the wait.

The navigation summary and comparison now include `realtimeTickets`
for each journey and profile. The totals pair request counts with
completed HTTP 429 responses for the ticket endpoint. Requests include
failures observed in a step. Login, WebSocket upgrades and requests
outside capture windows are excluded. `observedSteps` counts steps with
both maps and valid counters. Missing historical observations are
omitted. The comparison exposes no ticket values, topic lists or URLs.

### Local Chromium with the isolated NAS

This compares the Pages document split with the new batching window
under the same browser, network and fixture settings above. Each build
ran one pass per profile in slow mobile, desktop and mobile order.
Profiles shared a synthetic principal, so the server's rate window can
span runs. Timings are in ms. Feedback uses the updated build.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 796 → 648 | 11 → 6 | 15.8 / 13.6 |
| Desktop | Pages | 647 → 665 | 6 → 6 | 36.1 / 15.1 |
| Desktop | Flows | 532 → 533 | 18 → 8 | 31.0 / 29.0 |
| Desktop | Studio via My Day | 868 → 819 | 34 → 16 | 32.1 |
| Desktop | Studio via Request | 820 → 922 | 33 → 23 | 38.7 |
| Desktop | Request | 797 → 785 | 11 → 13 | 35.6 / 15.2 |
| Mobile | Office | 835 → 731 | 11 → 5 | 14.6 / 15.2 |
| Mobile | Pages | 746 → 749 | 11 → 4 | 35.7 / 14.7 |
| Mobile | Flows | 548 → 530 | 11 → 7 | 31.0 / 32.0 |
| Mobile | Studio via My Day | 881 → 890 | 14 → 18 | 37.1 |
| Mobile | Studio via Request | 918 → 920 | 30 → 18 | 32.4 |
| Mobile | Request | 654 → 598 | 18 → 16 | 36.0 / 14.5 |
| Slow mobile | Office | 2788 → 2779 | 5 → 10 | 15.5 / 14.5 |
| Slow mobile | Pages | 2845 → 3362 | 4 → 9 | 32.6 / 15.0 |
| Slow mobile | Flows | 4208 → 4209 | 22 → 17 | 33.0 / 32.0 |
| Slow mobile | Studio via My Day | 4670 → 4427 | 20 → 26 | 37.0 |
| Slow mobile | Studio via Request | 4199 → 4133 | 21 → 15 | 35.6 |
| Slow mobile | Request | 3155 → 3082 | 16 → 7 | 32.1 / 15.6 |

| Profile | Observed steps per build | Ticket requests | Ticket HTTP 429 |
| --- | ---: | ---: | ---: |
| Desktop | 18 | 21 → 13 | 4 → 9 |
| Mobile | 18 | 24 → 18 | 8 → 3 |
| Slow mobile | 18 | 26 → 28 | 3 → 0 |
| Total | 54 | 71 → 59 | 15 → 12 |

Desktop Office issued two tickets instead of three with no throttling
in either run. On slow mobile the Pages sidebar joined after the window
and the settings request was cancelled. Pages took 517 ms longer in this
trial. Both Studio slow starts improved, by 243 and 66 ms. With one
trial per journey, active cooldowns and only 133 MiB of NAS swap free
at the end, the aggregate drop in requests cannot be attributed solely
to batching. Throttling remains unresolved. There were three HTTP 404
responses for optional Request bundle status.

All 12 desktop and unthrottled mobile starts met the two-second target.
The comparison exited with status 1 because all six slow mobile starts
missed it. All 18 returns took 4–26 ms. The 30 control responses took
13.6–38.7 ms. No blank frames appeared in 3,729 navigation samples or
720 scroll samples on the 100,000-contact fixture. Scroll p95 was
16.7–16.8 ms and no interval exceeded 50 ms.

The Admin build and type check, 96 focused Admin tests, 21 API tests
and 68 measurement tests passed. The isolated NAS served 98 matching
decoded assets and 89 matching compressed responses. No Preview or
production changes were made.

## Studio list startup and offline filters

Studio list rendering now imports field label and map value helpers
separately from their configuration schemas. The map reader trims and
bounds labels and addresses, validates coordinate ranges and drops
unrelated keys. Differential tests compare the synchronous reader with
the existing schema. Record validation compiles Zod's offset-aware
datetime pattern once. The menu schemas remain available to the layout
editor, and unused schema initializers can be removed from list code.

Local list and summary reads take a snapshot of the query parameters.
A request with a filter loads the parser and validates the conditions
once before cache lookup and before starting an IndexedDB transaction.
All index lookups use that same snapshot. The first filtered read may
need an extra import. The service worker precaches the parser and its
dependencies for offline use.

After building Admin, run `node scripts/navigation-perf/check-offline-filters.mjs`
with Playwright available through the navigation runner's usual lookup.
This local check serves the built worker and assets over loopback with
HTTP caching disabled. Chromium installs the worker, goes offline and
imports the filter parser for the first time. It must accept a valid
equality condition and reject an unknown operator. No API or credentials
are required. This tests the installed worker and module graph. The
IndexedDB tests separately exercise transactions, filtering, pagination
and invalidation.

The Studio build check now enforces a 540,000 byte gzip ceiling, excludes
the schema and query filter chunks from startup, and requires the filter
chunk in the offline manifest. The previous build failed the new check.

| Static graph | Assets before → after | Gzip bytes before → after |
| --- | ---: | ---: |
| Private shell | 26 → 26 | 337926 → 337955 |
| Studio records | 62 → 61 | 556538 → 530742 |
| Pages home | 34 → 34 | 365609 → 365649 |
| My Day | 58 → 59 | 469760 → 470087 |
| Public routes | 33 → 34 | 283707 → 284019 |

The Studio graph served with Brotli quality 11 fell from 484,615 to
461,894 bytes. This saves 22,721 bytes. At 200,000 B/s the graph alone
takes roughly 2.31 seconds to transfer on an empty cache, even before
latency and API work. The static graph is a size estimate. Browser
timings below measure useful content.

### Local Chromium with the isolated NAS

The baseline is the tenant subscription batching build. The same
18 journeys ran once per build with the synthetic account, 100,000
contacts, HTTP/1, Brotli quality 11, service workers blocked and the
three browser profiles described above. Times are in ms. Feedback
shows first / return for Office, Pages and Request, Workflows / Templates
for Flows and return row selection for Studio.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 648 → 699 | 6 → 6 | 15.7 / 16.1 |
| Desktop | Pages | 665 → 713 | 6 → 6 | 35.2 / 15.1 |
| Desktop | Flows | 533 → 545 | 8 → 8 | 35.0 / 29.0 |
| Desktop | Studio via My Day | 819 → 887 | 16 → 26 | 33.6 |
| Desktop | Studio via Request | 922 → 809 | 23 → 31 | 36.1 |
| Desktop | Request | 785 → 836 | 13 → 16 | 35.4 / 17.3 |
| Mobile | Office | 731 → 680 | 5 → 6 | 16.2 / 14.7 |
| Mobile | Pages | 749 → 730 | 4 → 6 | 33.4 / 14.3 |
| Mobile | Flows | 530 → 511 | 7 → 22 | 33.0 / 32.0 |
| Mobile | Studio via My Day | 890 → 851 | 18 → 17 | 32.9 |
| Mobile | Studio via Request | 920 → 902 | 18 → 23 | 30.6 |
| Mobile | Request | 598 → 687 | 16 → 7 | 41.0 / 14.9 |
| Slow mobile | Office | 2779 → 2752 | 10 → 5 | 13.8 / 15.4 |
| Slow mobile | Pages | 3362 → 2828 | 9 → 5 | 35.3 / 15.8 |
| Slow mobile | Flows | 4209 → 4146 | 17 → 18 | 32.0 / 29.0 |
| Slow mobile | Studio via My Day | 4427 → 4073 | 26 → 18 | 34.4 |
| Slow mobile | Studio via Request | 4133 → 4082 | 15 → 27 | 36.7 |
| Slow mobile | Request | 3082 → 3124 | 7 → 9 | 34.7 / 15.4 |

The isolated API exited during the first slow mobile pass and the
container restarted. The host had only 1 MiB of free swap shortly before
the incident. This does not establish the cause. The interrupted pass
had HTTP 500 and 502 responses and is excluded. After recovery both
HTML entries and 100 decoded and 91 compressed assets matched the build.
A read-only count in the isolated local D1 SQLite file confirmed 100,000
active contacts under the fixture's tenant key. The first-page ID
selection ordered by updated time descending and ID ascending used the
covering index `studio_records_active_updated_order` without a temporary
sort. This plan check does not measure hosted D1 or the complete HTTP
request.

### Studio first record request

The table below compares the browser's cold JavaScript bytes and the
start and duration of the first records request in ms. Timing includes
browser scheduling, transport and server work. A restart between builds
and one run per scenario limit causal attribution.

| Profile | Via | JS bytes | Request start | Request duration |
| --- | --- | ---: | ---: | ---: |
| Desktop | My Day | 466579 → 443558 | 678 → 670 | 123 → 190 |
| Desktop | Request | 466579 → 443558 | 754 → 626 | 153 → 167 |
| Mobile | My Day | 466579 → 443558 | 703 → 560 | 172 → 273 |
| Mobile | Request | 466579 → 443558 | 694 → 678 | 211 → 208 |
| Slow mobile | My Day | 466579 → 443558 | 3988 → 3880 | 422 → 176 |
| Slow mobile | Request | 466579 → 443558 | 3939 → 3865 | 178 → 199 |

All six Studio cold visits transferred 23,021 fewer JavaScript bytes
and started reading records 8–143 ms earlier. Neither the full schema
chunk nor the query parser appeared in those visits. Five visits showed
useful content earlier. Desktop via My Day took 68 ms longer. On slow
mobile Studio improved by 354 ms via My Day and 51 ms via Request.
The comparison exited with status 1 because all six slow mobile cold
starts exceeded two seconds. All 12 other cold starts passed.

All 18 returns took 5–31 ms and all 30 controls responded in 13.8–41 ms.
The 3,741 navigation frames and 720 scroll samples had no blanks. Scroll
p95 was 16.7–16.8 ms with no interval above 50 ms. Realtime ticket
requests rose from 59 to 63 and HTTP 429 responses from 12 to 13. The
three optional Request status HTTP 404 responses persisted.

The build, Admin and shared type checks, 425 Admin tests, 465 shared
tests, 68 measurement tests and the offline Chromium check passed.
Preview and production were untouched.

### Save recovery with the updated local data layer

Each synthetic Studio save after a round trip via My Day retained the
draft on a failed local insert, replayed the same mutation and version
after losing the acknowledgement, cleared the outbox and showed the
saved value after reload. These are visual feedback times.

| Profile | Rejection (ms) | Retry (ms) |
| --- | ---: | ---: |
| Desktop | 15.1 | 14.2 |
| Mobile | 12.7 | 13.8 |
| Slow mobile | 13.8 | 14.8 |

## Flows catalog overlap and dashboard dependencies

On entry to Flows, Admin starts the workspace catalog request while the
host module downloads. This requires a resolved list permission, enabled
Flows and active session reads. The host checks access again and uses
the same session-scoped client. It joins a pending request or reads the
fresh result. The host still handles errors and tenant selection. The
existing session and workspace invalidations apply. A delayed-import test
checks that denied, pending, disabled and paused states start no read and
that resuming produces one request across both components.

The embedded router previously constructed standalone management routes
and discarded them at runtime. Removing those 25 declarations and 21
lazy loaders keeps their dependencies out of the build. A source comparison
against the previous filtered array found the same 59 route definitions
in the same order. The runtime filter remains. Tests cover excluded paths,
retained organization pages and public forms. Build verification rejects
standalone administration chunks and caps the dashboard at 215,000 gzip
bytes, down from 300,000.

| Static graph | Assets before → after | Gzip bytes before → after |
| --- | ---: | ---: |
| Private shell | 26 → 26 | 337955 → 338023 |
| Flows host including shell | 28 → 28 | 342729 → 342804 |
| Embedded dashboard | 2 → 2 | 229123 → 205024 |

At Brotli quality 11 the dashboard dropped from 190,985 to 173,506
bytes. The host grew by 111 bytes to 294,769. Together these graphs
still require about 2.34 seconds at 200,000 B/s with an empty cache,
before accounting for latency or API work. The size estimate does not
include every browser request.

### Local browser comparison

The baseline is the Studio offline filters build above. Each build ran
once per journey in Chromium against the isolated NAS with local D1,
a synthetic account and 100,000 contacts. Each journey used a fresh
context with sign-in outside the timer, service workers blocked, HTTP/1
and Brotli quality 11. Mobile used a 390 × 844 touch viewport at DPR 2.
Slow mobile added 150 ms latency, 200,000 B/s down and 93,750 B/s up
without CPU throttling. These observations are local only. They do not
measure hosted D1, Preview or production.

The next table shows the host module download and the workspace request
relative to navigation start in ms. The last column checks whether the
same iframe document survived the trip to My Day and back.

| Profile | Host start | Host end | Catalog start | Catalog end | Catalog requests | Cold | Reused frame |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Desktop | 218 → 298 | 230 → 311 | 235 → 314 | 316 → 408 | 1 → 1 | 545 → 667 | true → true |
| Mobile | 209 → 218 | 218 → 238 | 220 → 226 | 309 → 335 | 1 → 1 | 511 → 547 | true → true |
| Slow mobile | 2111 → 2095 | 2318 → 2303 | 2320 → 2106 | 2482 → 2430 | 1 → 1 | 4146 → 4028 | true → true |

On slow mobile the request started 214 ms earlier and finished 52 ms
earlier. It overlapped the host transfer by 197 ms. Mobile saw 12 ms
of overlap. On desktop the request started 3 ms after the host finished.
The dashboard became useful 118 ms earlier on slow mobile but took
122 ms longer on desktop and 36 ms longer on mobile. A single sample
per build cannot establish a consistent end-to-end speedup.

Times below are in ms. Feedback is the candidate's first / return
interaction for Office, Pages and Request, Workflows / Templates for
Flows and return row selection for Studio.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 699 → 688 | 6 → 6 | 15.5 / 14.5 |
| Desktop | Pages | 713 → 664 | 6 → 6 | 35.9 / 15.5 |
| Desktop | Flows | 545 → 667 | 8 → 20 | 33.0 / 31.0 |
| Desktop | Studio via My Day | 887 → 809 | 26 → 47 | 40.8 |
| Desktop | Studio via Request | 809 → 873 | 31 → 44 | 43.8 |
| Desktop | Request | 836 → 790 | 16 → 35 | 51.2 / 15.8 |
| Mobile | Office | 680 → 704 | 6 → 13 | 14.3 / 13.6 |
| Mobile | Pages | 730 → 734 | 6 → 5 | 42.1 / 16.9 |
| Mobile | Flows | 511 → 547 | 22 → 21 | 33.0 / 30.0 |
| Mobile | Studio via My Day | 851 → 885 | 17 → 15 | 34.5 |
| Mobile | Studio via Request | 902 → 784 | 23 → 19 | 42.7 |
| Mobile | Request | 687 → 533 | 7 → 7 | 33.2 / 16.5 |
| Slow mobile | Office | 2752 → 2765 | 5 → 5 | 15.8 / 15.2 |
| Slow mobile | Pages | 2828 → 2852 | 5 → 5 | 40.6 / 16.2 |
| Slow mobile | Flows | 4146 → 4028 | 18 → 6 | 34.0 / 30.0 |
| Slow mobile | Studio via My Day | 4073 → 4575 | 18 → 14 | 35.5 |
| Slow mobile | Studio via Request | 4082 → 4122 | 27 → 25 | 35.5 |
| Slow mobile | Request | 3124 → 3101 | 9 → 7 | 33.6 / 14.9 |

The comparison exited with status 1. All 12 unthrottled cold visits
finished in under a second. All six slow mobile visits exceeded two
seconds, including a 502 ms increase for Studio via My Day. All 18
returns took 5–47 ms. No blanks appeared in 3,756 navigation frames
or 720 scroll samples. Studio scroll p95 was 16.7–16.8 ms with no
interval over 50 ms. Realtime ticket attempts fell from 63 to 60,
but HTTP 429 responses rose from 13 to 16. Three optional Request
bundle status checks returned HTTP 404 again.

Of 30 control interactions, 29 met the 50 ms target. The first desktop
Request interaction took 51.2 ms. Three additional isolated desktop
runs measured 36.3, 34.6 and 33.4 ms for that interaction. These runs
do not replace the original miss or count toward the test grid.

The production asset build, size checks, Admin and Flows type checks,
165 Flows tests and 68 measurement tests passed. Two Admin UI lookups
failed during concurrent work. Both passed in isolation and the entire
selected Admin suite passed on a serial rerun (109 tests). The NAS
served matching hashes for 100 decoded and 91 encoded responses.

## Reusing a tenant subscription on quick returns

A Studio → My Day → Studio trace showed three tenant tickets for the
initial Studio topics, the smaller sidebar subscription and the original
Studio topics again. Each replacement also required a WebSocket upgrade.

Admin now waits five seconds before reducing a live, acknowledged
subscription for an explicit tenant while some listeners remain. The
original socket may still receive change hints for removed topics during
this window. Only currently mounted listeners for each topic receive the
hints. No new ticket adds topics on speculation. Returning to the full
set cancels the timer. A topic outside the authorized set requires a new
ticket immediately. If the smaller set persists, the timer replaces the
socket using the latest listener set.

Leaving the last listener, changing tenants or rotating the principal
does not extend the old connection. A disconnect cancels the timer and
reconciles the reduced set after reconnect backoff. A policy close does
not retry. Personal, platform and implicit tenant rooms are unchanged.
There is no ticket reuse across sockets and no change to API rate limits.
The private shell increased by 120 gzip bytes to 338,143.

The navigation comparison includes `realtimeTickets.byStep` in journey
order. Each entry counts observed steps, ticket attempts and completed
HTTP 429 responses for that endpoint across trials. An unobserved step
is null. A valid empty map counts as an observed zero. Earlier failures
and room cooldowns can also reduce subsequent attempts. Check all three
steps and throttling before interpreting a reduction.

### Isolated NAS browser measurements

The baseline is the Flows catalog overlap build. The same 18 journeys
ran once per build with the local synthetic account and 100,000 contacts
under the Chromium profiles above. The last column shows first visit /
intermediate screen / return. Counts are browser requests, including
cancelled attempts. They exclude WebSocket upgrades.

| Profile | Screen | Ticket attempts | HTTP 429 | Attempts by step |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 2 → 2 | 2 → 0 | 2/0/0 → 2/0/0 |
| Desktop | Pages | 2 → 3 | 2 → 1 | 2/0/0 → 2/1/0 |
| Desktop | Flows | 2 → 3 | 2 → 0 | 2/0/0 → 2/1/0 |
| Desktop | Studio via My Day | 2 → 3 | 2 → 0 | 2/0/0 → 3/0/0 |
| Desktop | Studio via Request | 7 → 3 | 0 → 0 | 3/2/2 → 3/0/0 |
| Desktop | Request | 5 → 3 | 0 → 0 | 3/1/1 → 3/0/0 |
| Mobile | Office | 2 → 2 | 0 → 0 | 2/0/0 → 2/0/0 |
| Mobile | Pages | 2 → 2 | 0 → 1 | 2/0/0 → 2/0/0 |
| Mobile | Flows | 2 → 2 | 2 → 2 | 2/0/0 → 2/0/0 |
| Mobile | Studio via My Day | 2 → 2 | 2 → 2 | 2/0/0 → 2/0/0 |
| Mobile | Studio via Request | 2 → 2 | 2 → 2 | 2/0/0 → 2/0/0 |
| Mobile | Request | 2 → 3 | 2 → 0 | 2/0/0 → 3/0/0 |
| Slow mobile | Office | 3 → 3 | 0 → 0 | 3/0/0 → 3/0/0 |
| Slow mobile | Pages | 3 → 3 | 0 → 0 | 3/0/0 → 3/0/0 |
| Slow mobile | Flows | 4 → 3 | 0 → 0 | 2/1/1 → 2/1/0 |
| Slow mobile | Studio via My Day | 5 → 3 | 0 → 0 | 3/1/1 → 3/0/0 |
| Slow mobile | Studio via Request | 7 → 3 | 0 → 0 | 3/2/2 → 3/0/0 |
| Slow mobile | Request | 6 → 4 | 0 → 0 | 4/1/1 → 4/0/0 |

Ticket attempts changed from 60 to 49 overall. First visits rose from
44 to 46, intermediate screens fell from 8 to 3 and returns fell from
8 to 0. HTTP 429 responses fell from 16 to 8. On slow mobile neither
build saw throttling, and both Studio journeys together went from 12
attempts to 6. Desktop and mobile shared a principal rate limit with
other journeys. In particular, both mobile Studio visits had two ticket
rejections each, so their zero return counts do not demonstrate reuse.
Three optional Request status checks still returned HTTP 404.

Times are in ms. Feedback uses the same candidate controls and order
as in the preceding section.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 688 → 756 | 6 → 12 | 13.8 / 17.1 |
| Desktop | Pages | 664 → 712 | 6 → 17 | 31.2 / 16.4 |
| Desktop | Flows | 667 → 512 | 20 → 19 | 32.0 / 31.0 |
| Desktop | Studio via My Day | 809 → 846 | 47 → 25 | 32.7 |
| Desktop | Studio via Request | 873 → 805 | 44 → 32 | 29.9 |
| Desktop | Request | 790 → 819 | 35 → 18 | 33.8 / 15.9 |
| Mobile | Office | 704 → 678 | 13 → 7 | 14.2 / 16.0 |
| Mobile | Pages | 734 → 794 | 5 → 7 | 36.6 / 16.6 |
| Mobile | Flows | 547 → 567 | 21 → 13 | 36.0 / 33.0 |
| Mobile | Studio via My Day | 885 → 965 | 15 → 21 | 29.6 |
| Mobile | Studio via Request | 784 → 799 | 19 → 21 | 32.1 |
| Mobile | Request | 533 → 583 | 7 → 15 | 38.2 / 15.2 |
| Slow mobile | Office | 2765 → 3367 | 5 → 6 | 16.8 / 13.7 |
| Slow mobile | Pages | 2852 → 2853 | 5 → 10 | 36.1 / 14.3 |
| Slow mobile | Flows | 4028 → 4028 | 6 → 20 | 34.0 / 33.0 |
| Slow mobile | Studio via My Day | 4575 → 4358 | 14 → 23 | 30.7 |
| Slow mobile | Studio via Request | 4122 → 4062 | 25 → 19 | 31.9 |
| Slow mobile | Request | 3101 → 3120 | 7 → 8 | 37.9 / 15.1 |

All 18 returns took 6–32 ms and all 30 interactions took 13.7–38.2 ms.
There were no blanks in 3,737 sampled navigation frames or 720 scroll
frames. Studio scroll p95 was 16.7–16.8 ms with no interval over 50 ms.
The 12 unthrottled starts took 512–965 ms. The comparison still exited
with status 1 because all six slow mobile starts took 2,853–4,358 ms.
Office took 602 ms longer on slow mobile. One pass cannot establish a
repeatable change in startup latency.

The asset build, Admin type check, 73 focused Admin tests and 69
measurement tests passed. The isolated server matched 100 decoded and
91 compressed response hashes. No Preview or production deployment was
performed.

## Fewer private shell requests and deferred install instructions

The private shell reads the release registry and plugin API together.
The build groups their four modules without recursively including
optional solution packages. The static download icon joins the existing
loading controls. Configurable icon imports stay independent. The shell
check now allows at most 24 files, down from 26.

The PWA install dialog renders the heading, description and close controls
immediately. Only opening the dialog loads the platform steps and their
16 message keys. An import failure leaves the dialog open with a retry
button. A successful import is reused. A source comparison verified all
48 translations against the earlier Spanish, English and Portuguese
dictionaries. The service worker precaches the module and its static
dependencies. Build verification requires the instructions outside the
private shell and inside the offline manifest.

Run `node scripts/navigation-perf/check-offline-filters.mjs` after the
asset build. Chromium installs the built worker, switches offline and
imports the instructions before importing other application modules.
This checks availability of the module and dependencies. Component tests
separately check the displayed instructions, initial loading, failure and
retry.

| Static graph | Assets before → after | Gzip bytes before → after | Brotli quality 11 bytes before → after |
| --- | ---: | ---: | ---: |
| Boot | 8 → 8 | 175204 → 174228 | 149490 → 148558 |
| Private shell | 26 → 24 | 338143 → 336088 | 290684 → 288801 |
| Pages home | 34 → 32 | 365836 → 363759 | 315415 → 313484 |
| My Day | 59 → 57 | 470275 → 468185 | 406219 → 404323 |
| Studio records | 61 → 59 | 530937 → 528790 | 462161 → 460180 |
| Flows host | 28 → 26 | 342924 → 340869 | 294970 → 293078 |

The private shell saves 1,883 bytes on the local transport, about 9 ms
of transfer at 200,000 B/s. Fewer requests can also affect scheduling.
The Studio graph alone still needs about 2.30 seconds at this bandwidth.

### Local shell diagnostic

Three fresh Chromium contexts per route and build used the slow mobile
profile, loopback HTTP/1, synthetic session responses and Brotli quality
11. The diagnostic verifies one fetch per private dependency, one refresh,
no private startup on the invalid public form path and no request for
install instructions on either path. Medians in ms measure the combined
build change, including the two fewer requests. Shell evaluation precedes
usable screen content.

| Metric | Previous | Candidate |
| --- | ---: | ---: |
| Private shell evaluation | 2091 | 2067 |
| Profile transaction complete | 2113 | 2085 |
| Identity request start | 716 | 721 |
| Shell styles ready | 819 | 827 |
| Invalid public form alert | 1491 | 1520 |

### Local Chromium against the isolated NAS

The previous build retained live tenant subscriptions on quick returns.
Each version ran the 18 journeys once with local D1, 100,000 contacts,
fresh contexts, service workers blocked and the same three network and
viewport profiles. Times are in ms. Feedback is the candidate first /
return control for Office, Pages and Request, Workflows / Templates for
Flows and return row selection for Studio.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 756 → 666 | 12 → 7 | 14.5 / 13.3 |
| Desktop | Pages | 712 → 657 | 17 → 17 | 41.0 / 16.1 |
| Desktop | Flows | 512 → 688 | 19 → 15 | 42.0 / 29.0 |
| Desktop | Studio via My Day | 846 → 857 | 25 → 31 | 44.0 |
| Desktop | Studio via Request | 805 → 909 | 32 → 42 | 52.1 |
| Desktop | Request | 819 → 877 | 18 → 20 | 39.1 / 15.6 |
| Mobile | Office | 678 → 682 | 7 → 5 | 14.5 / 14.6 |
| Mobile | Pages | 794 → 882 | 7 → 7 | 40.4 / 16.0 |
| Mobile | Flows | 567 → 616 | 13 → 23 | 47.0 / 26.0 |
| Mobile | Studio via My Day | 965 → 1076 | 21 → 21 | 47.4 |
| Mobile | Studio via Request | 799 → 902 | 21 → 62 | 59.1 |
| Mobile | Request | 583 → 695 | 15 → 11 | 70.4 / 13.4 |
| Slow mobile | Office | 3367 → 2760 | 6 → 5 | 14.3 / 15.7 |
| Slow mobile | Pages | 2853 → 2835 | 10 → 7 | 40.7 / 14.6 |
| Slow mobile | Flows | 4028 → 4011 | 20 → 8 | 38.0 / 29.0 |
| Slow mobile | Studio via My Day | 4358 → 4120 | 23 → 15 | 36.2 |
| Slow mobile | Studio via Request | 4062 → 4319 | 19 → 19 | 37.8 |
| Slow mobile | Request | 3120 → 3117 | 8 → 16 | 40.7 / 15.3 |

The comparison exited with status 1. The 12 ordinary cold visits passed
in 616–1,076 ms. All six slow mobile starts exceeded two seconds. On
slow mobile, Studio via My Day improved by 238 ms while Studio via Request
took 257 ms longer. One sample per journey cannot establish a repeatable
end-to-end change. All 18 returns passed in 5–62 ms. There were no blank
frames among 3,758 navigation and 720 scroll samples. Scroll p95 was
16.7–16.8 ms with no interval over 50 ms. Ticket attempts rose from 49
to 51 and HTTP 429 responses fell from 8 to 7. The three optional
Request status HTTP 404 responses persisted.

Of 30 control interactions, 27 passed. Studio row selection via Request
took 52.1 ms on desktop and 59.1 ms on mobile. The first mobile Request
control took 70.4 ms.

Two additional Studio via Request journeys sampled ten selections each.
The first was slowest at 40.0 ms on desktop and 43.4 ms on mobile.
The remaining 18 took 13.1–16.9 ms. Three separate mobile Request
journeys measured 37.6, 35.9 and 33.7 ms for the first control. These
extra samples do not replace the misses in the original test grid.

The asset build, Admin type check, 148 focused Admin tests, 69 measurement
tests and the offline browser probe passed. The preceding build failed
the new 24-file limit. The isolated NAS matched 99 decoded and 91
encoded responses. No Preview or production deployment was performed.

## Studio selection controls and pagination startup

Studio supplies its own select-all and bulk delete actions. Its selection
toolbar now imports only the shared selection count and clear button.
The generic admin toolbar still supplies its default select-all, export
and delete actions when no children are passed. The clear button now
uses the localized React Admin label. Tests load the records module with
the generic action modules instrumented and exercise both toolbar variants.

The pagination component uses six existing English, Spanish and Portuguese
message tuples in a small catalog. The shared UI catalog no longer enters
Studio through pagination. Record label and map value helpers join the
other small record helpers without collecting their transitive imports.
No object, record or permission requests were moved or removed. In
particular, a realtime catch-up may still need a second object read.

| Static graph | Assets before → after | Gzip bytes before → after |
| --- | ---: | ---: |
| Private shell | 24 → 24 | 336088 → 336059 |
| My Day | 57 → 56 | 468185 → 463074 |
| Studio records | 59 → 57 | 528790 → 521176 |
| Pages home | 32 → 32 | 363759 → 363726 |
| Flows host | 26 → 26 | 340869 → 340840 |

Build verification limits Studio records to 57 files and 526,000 gzip
bytes. It also checks for an eager broad UI catalog. The preceding
build failed the new size limit.

### Studio cold visits on the isolated NAS

The preceding private shell build and the updated records build ran
once per journey in fresh Chromium contexts. Both used the synthetic
account, 100,000 contacts in local D1, HTTP/1, Brotli quality 11 and
blocked service workers. The last asset and the first records GET
start are measured from navigation start. The GET duration includes
browser scheduling, network and server work. All times are in ms.

| Profile | Via | JS bytes | Assets | Last asset | GET start | GET duration | Useful |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | My Day | 441244 → 434105 | 59 → 57 | 543 → 457 | 675 → 650 | 164 → 234 | 857 → 902 |
| Desktop | Request | 441244 → 434105 | 59 → 57 | 506 → 449 | 711 → 646 | 156 → 201 | 909 → 869 |
| Mobile | My Day | 441244 → 434105 | 59 → 57 | 571 → 485 | 740 → 653 | 320 → 159 | 1076 → 834 |
| Mobile | Request | 441244 → 434105 | 59 → 57 | 460 → 469 | 646 → 642 | 227 → 178 | 902 → 836 |
| Slow mobile | My Day | 441244 → 434105 | 59 → 57 | 3857 → 3772 | 3881 → 3869 | 216 → 481 | 4120 → 4368 |
| Slow mobile | Request | 441244 → 434105 | 59 → 57 | 3850 → 3769 | 3863 → 3858 | 439 → 190 | 4319 → 4061 |

All six Studio starts transferred 7,139 fewer JavaScript bytes and
started the records request 4–87 ms earlier. On slow mobile the last
asset arrived 81–85 ms earlier, but the records request moved forward
by only 5–12 ms. Its duration changed from 216 to 481 ms via My Day
and 439 to 190 ms via Request. One run per build cannot establish a
consistent improvement in time to useful content.

### Five-area comparison

The three profiles use the same conditions as the previous comparison.
Feedback is first / return for Office, Pages and Request, Workflows /
Templates for Flows and return row selection for Studio. Times are in ms.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 666 → 766 | 7 → 5 | 15.0 / 15.2 |
| Desktop | Pages | 657 → 696 | 17 → 10 | 37.0 / 15.5 |
| Desktop | Flows | 688 → 582 | 15 → 18 | 34.0 / 30.0 |
| Desktop | Studio via My Day | 857 → 902 | 31 → 31 | 32.9 |
| Desktop | Studio via Request | 909 → 869 | 42 → 28 | 32.9 |
| Desktop | Request | 877 → 814 | 20 → 22 | 39.2 / 15.7 |
| Mobile | Office | 682 → 734 | 5 → 14 | 16.0 / 15.7 |
| Mobile | Pages | 882 → 814 | 7 → 11 | 34.6 / 12.4 |
| Mobile | Flows | 616 → 547 | 23 → 15 | 35.0 / 32.0 |
| Mobile | Studio via My Day | 1076 → 834 | 21 → 25 | 30.4 |
| Mobile | Studio via Request | 902 → 836 | 62 → 23 | 33.8 |
| Mobile | Request | 695 → 800 | 11 → 8 | 39.4 / 16.8 |
| Slow mobile | Office | 2760 → 2763 | 5 → 8 | 16.1 / 15.1 |
| Slow mobile | Pages | 2835 → 2839 | 7 → 5 | 34.6 / 13.4 |
| Slow mobile | Flows | 4011 → 4038 | 8 → 15 | 33.0 / 33.0 |
| Slow mobile | Studio via My Day | 4120 → 4368 | 15 → 19 | 37.8 |
| Slow mobile | Studio via Request | 4319 → 4061 | 19 → 23 | 41.8 |
| Slow mobile | Request | 3117 → 3125 | 16 → 10 | 32.0 / 15.5 |

The comparison exited with status 1. All 12 desktop and ordinary mobile
cold visits took 547–902 ms. All six slow mobile visits exceeded two
seconds at 2,763–4,368 ms. All 18 returns took 5–31 ms. All 30 control
interactions took 12.4–41.8 ms. No blanks appeared in 3,717 navigation
frames or 720 Studio scroll samples. Scroll p95 was 16.7–16.8 ms with
no interval over 50 ms. Ticket attempts changed from 51 to 53 and
ticket HTTP 429 responses from 7 to 5. Three optional Request status
checks still returned HTTP 404.

### Transfer-only control and checks

Five fresh slow mobile Chromium contexts per build fetched only the
Studio assets beyond the private shell. The loopback HTTP/1 diagnostic
used Brotli quality 11 and did not mount the application or call the API.
The additional graph dropped from 35 to 33 files. Median transfer time
fell from 1,371 ms (1,360–1,381) to 1,324 ms (1,307–1,334). These times
do not include session verification or rendering.

The first run timed out on the 201-row partial deletion test. A targeted
rerun during compilation also timed out and missed an initial table
lookup. After compilation the entire records view suite passed with
its original timeouts, including the retry of the single unconfirmed
row. Across the focused runs, 210 Admin tests and 69 measurement tests
passed. The final asset build, Admin type check, formatting and diff
checks passed. The NAS matched 97 decoded and 89 encoded responses.
These measurements cover local services only. There was no Preview
or production deployment.

## Principal rate limits and independent realtime rooms

The local API rate limiter counts realtime requests by authenticated
principal. Ticket issuance and WebSocket upgrades both consume attempts.
The realtime hub separately enforces room capacity. Both paths previously
returned the same HTTP status and error code. The API now marks only the
principal limiter with `error.scope = principal`. There is no principal
identifier in this field. The 30-attempt limit per minute and the hub
capacity checks are unchanged.

On a ticket HTTP 429 with both the expected code and scope, the tab
defers new tickets across rooms for the current API client and session
generation. An unmarked capacity response still blocks only the affected
room. Existing sockets stay connected. In-flight requests can receive
their own rejection. Concurrent deadlines never shorten a longer wait.
A changed principal starts independently. The browser cannot inspect an
HTTP rejection body from a WebSocket upgrade, so this signal is used on
ticket responses only. The private shell grew by 71 gzip bytes.

### Local browser comparison

The baseline is the selection toolbar build. Only the isolated NAS
instance was restarted to load the local API. The first slow mobile
attempt encountered a 503 on authorization during startup. Office had
no measured steps. The incomplete report was set aside and the entire
profile ran again after recovery. The completed comparison uses desktop,
mobile and slow mobile, once each, after the restart. The baseline ran
slow mobile first. The same synthetic account, local D1, 100,000 contacts,
HTTP/1, Brotli quality 11 and blocked service workers were used. The
principal rate window spans separate browser contexts. Run order and
minute boundaries can change rejection counts independently of the client.

| Profile | Ticket attempts before → after | Ticket HTTP 429 before → after |
| --- | ---: | ---: |
| Desktop | 16 → 15 | 3 → 2 |
| Mobile | 18 → 12 | 2 → 6 |
| Slow mobile | 19 → 19 | 0 → 0 |
| Total | 53 → 46 | 5 → 8 |

The natural run did not establish a reduction in rejections. The
transport probe could not classify all response bodies. On mobile both
Studio journeys started two ticket requests before the first rejection
arrived. No subsequent requests for those journeys were observed.

Times below are in ms. Feedback is the candidate first / return control
for Office, Pages and Request, Workflows / Templates for Flows and return
row selection for Studio.

| Profile | Screen | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 766 → 729 | 5 → 5 | 15.0 / 14.0 |
| Desktop | Pages | 696 → 667 | 10 → 6 | 34.6 / 16.1 |
| Desktop | Flows | 582 → 632 | 18 → 10 | 31.0 / 30.0 |
| Desktop | Studio via My Day | 902 → 859 | 31 → 16 | 37.0 |
| Desktop | Studio via Request | 869 → 904 | 28 → 25 | 38.3 |
| Desktop | Request | 814 → 837 | 22 → 14 | 35.8 / 15.7 |
| Mobile | Office | 734 → 739 | 14 → 6 | 12.4 / 14.7 |
| Mobile | Pages | 814 → 734 | 11 → 5 | 39.7 / 16.5 |
| Mobile | Flows | 547 → 568 | 15 → 6 | 49.0 / 31.0 |
| Mobile | Studio via My Day | 834 → 804 | 25 → 23 | 38.0 |
| Mobile | Studio via Request | 836 → 813 | 23 → 25 | 56.4 |
| Mobile | Request | 800 → 594 | 8 → 7 | 37.4 / 14.5 |
| Slow mobile | Office | 2763 → 2759 | 8 → 5 | 15.5 / 15.2 |
| Slow mobile | Pages | 2839 → 2818 | 5 → 6 | 38.9 / 13.7 |
| Slow mobile | Flows | 4038 → 4036 | 15 → 20 | 45.0 / 30.0 |
| Slow mobile | Studio via My Day | 4368 → 4143 | 19 → 23 | 37.3 |
| Slow mobile | Studio via Request | 4061 → 4066 | 23 → 40 | 44.0 |
| Slow mobile | Request | 3125 → 3127 | 10 → 16 | 57.5 / 3.9 |

All 12 ordinary desktop and mobile starts passed in 568–904 ms. The six
slow mobile starts exceeded two seconds at 2,759–4,143 ms. All 18 returns
took 5–40 ms. Of 30 interactions, 28 passed. Returning to Studio from
Request took 56.4 ms for mobile row selection and the first slow mobile
Request control took 57.5 ms. The comparison exited with status 1.
There were no blanks in 3,736 navigation frames or 720 Studio scroll
samples. Scroll p95 was 16.7–16.8 ms with no interval over 50 ms. The
three optional Request status HTTP 404 responses persisted.

### Controlled ticket rejection

A separate loopback browser control served the baseline and candidate
Admin assets locally with NAS sign-in and data. The test proxy returned
HTTP 429 for each ticket request with the same error code, message and
60-second retry header, varying only the scope marker. The report entry
hashes confirmed each build. These synthetic responses were excluded
from the natural NAS test grid. Each cell represents one fresh desktop
Flows → My Day → Flows journey.

| Injected ticket response | Previous attempts | Candidate attempts |
| --- | ---: | ---: |
| Explicit principal limit | 2 | 1 |
| Unmarked room capacity limit | 2 | 2 |

The first principal denial prevented the subsequent settings request
only in the candidate. With an unmarked denial, both builds attempted
the independent room. All journeys completed. Workflows search feedback
exceeded 50 ms in both baseline controls (53 and 57 ms) and the candidate
room control (57 ms). The candidate principal control measured 38 ms.
These controls test request behavior and do not demonstrate faster input.

The API and Admin type checks, asset build, 16 API tests, 104 Admin
tests and 69 measurement tests passed. The NAS returned matching hashes
for 97 decoded and 89 compressed responses. The API test exercises the
actual route with a controlled binding decision. The Admin tests cover
the HTTP client, deadline expiry, concurrent limits, unrelated codes,
room isolation and principal rotation. No Preview or production deployment
was performed.

## Loading the requested Office or Pages module during availability checks

After sign-in, the Office and Pages route guards can start loading the
requested module while the corresponding availability request is pending.
This also covers a direct Pages document link. The separate Save Link
route does not warm Pages. The guards still decide whether to mount the
page and read its data. No new data cache or cross-tenant state is involved.
Session pauses, offline mode, Save-Data and 2G restrictions suppress this
early load. A failed preload leaves the normal import available for retry.

The local comparison used Chromium against the isolated NAS instance
with the same synthetic tenant and 100,000 contacts. Each journey used
a fresh browser context after sign-in with service workers blocked.
Mobile emulated touch at 390 × 844 and DPR 2. Slow mobile added 150 ms
latency and 200,000 / 93,750 bytes per second down / up with no CPU
throttling. The builds used the same compression settings. The private
shell stayed at 24 requests and grew from 336,130 to 336,203 gzip bytes.
The NAS matched 97 decoded and 89 compressed responses.

Three slow mobile samples per build and destination combined the test grid
run with two additional cold visits. Times are medians in milliseconds
from navigation start. Each visit requested the destination entry once.

| Destination | Module request start | Module transfer end | Time to useful |
| --- | ---: | ---: | ---: |
| Office | 2316 → 2122 | 2539 → 2336 | 2799 → 2659 |
| Pages | 2370 → 2106 | 2651 → 2328 | 2945 → 2753 |

The downloads began earlier in every candidate sample. Pages still
took 3004 ms in one repeat. Host load varied during the runs, so these
small samples cannot establish a stable improvement in total latency.

The test grid below shows one journey per build and profile in milliseconds.
Cold and return cells compare the previous build with the candidate.
Candidate feedback covers first and return controls, Workflows and
Templates search in Flows, and return row selection in Studio.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 729 → 363 | 5 → 5 | 16.8 / 16.1 |
| Desktop | Pages | 667 → 533 | 6 → 5 | 63.5 / 15.4 |
| Desktop | Flows | 632 → 547 | 10 → 23 | 35.0 / 28.0 |
| Desktop | Studio via My Day | 859 → 837 | 16 → 30 | 35.2 |
| Desktop | Studio via Request | 904 → 815 | 25 → 23 | 38.4 |
| Desktop | Request | 837 → 770 | 14 → 17 | 36.5 / 15.8 |
| Mobile | Office | 739 → 452 | 6 → 5 | 15.8 / 17.6 |
| Mobile | Pages | 734 → 452 | 5 → 7 | 33.4 / 14.2 |
| Mobile | Flows | 568 → 533 | 6 → 8 | 42.0 / 31.0 |
| Mobile | Studio via My Day | 804 → 866 | 23 → 27 | 38.1 |
| Mobile | Studio via Request | 813 → 905 | 25 → 21 | 35.6 |
| Mobile | Request | 594 → 601 | 7 → 8 | 36.1 / 15.6 |
| Slow mobile | Office | 2759 → 2659 | 5 → 10 | 12.9 / 13.4 |
| Slow mobile | Pages | 2818 → 2753 | 6 → 10 | 42.2 / 14.3 |
| Slow mobile | Flows | 4036 → 4054 | 20 → 21 | 32.0 / 28.0 |
| Slow mobile | Studio via My Day | 4143 → 4439 | 23 → 27 | 49.9 |
| Slow mobile | Studio via Request | 4066 → 4043 | 40 → 21 | 33.9 |
| Slow mobile | Request | 3127 → 3103 | 16 → 7 | 35.8 / 15.4 |

The comparison gate still failed. All six throttled starts exceeded
2 seconds and the first desktop Pages action took 63.5 ms. All 18 returns
were below 100 ms. No blank frames appeared in 3,726 navigation samples
or 720 scrolling samples. The six Studio scroll p95 values ranged from
16.7 to 16.8 ms. Five realtime ticket requests returned 429 and three
optional Request bundle status reads returned 404. Save recovery was
outside this navigation run.

Admin type checking, the asset build, 69 measurement tests and 83 Admin
tests passed. Two earlier Admin runs had varying timeouts under concurrent
load. The final run used unchanged timeouts. The new tests hold authentication
and availability pending separately, simulate a rejected preload and check
that unrelated modules and gated data stay untouched. All measurements
were local. No Preview or production deployment was performed.

## Studio page size selector and record list startup

List pagination uses a labeled native select on desktop. The operating
system controls the appearance of the open menu. The numeric page size,
localized label and per-collection choices remain in the list context.
A current size outside the menu remains displayed without adding it to
the choices. Mobile keeps its compact pagination. Editors can still use
the full select component on demand.

The Studio records graph changed from 57 assets and 521,322 gzip bytes
to 56 assets and 513,617 gzip bytes. The build now enforces a maximum
of 56 assets and 518,000 gzip bytes. The shared private shell stayed at
24 requests. The local NAS returned matching hashes for 96 decoded and
88 compressed responses.

The comparison used the isolated local NAS instance, synthetic sign-in
and 100,000 contacts. Chromium opened a fresh context per journey with
service workers blocked. Mobile emulated 390 × 844, touch and DPR 2.
Slow mobile added 150 ms of latency and 200,000 / 93,750 bytes per second
down / up without CPU throttling. Each row shows one run per build in
milliseconds. Feedback covers the candidate's first and return controls,
the Workflows and Templates search inputs for Flows, and row selection
on return for Studio. Other work was running on the test host.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 363 → 450 | 5 → 20 | 13.6 / 13.7 |
| Desktop | Pages | 533 → 517 | 5 → 37 | 61.8 / 14.4 |
| Desktop | Flows | 547 → 672 | 23 → 11 | 35.0 / 28.0 |
| Desktop | Studio via My Day | 837 → 913 | 30 → 24 | 48.3 |
| Desktop | Studio via Request | 815 → 896 | 23 → 37 | 49.7 |
| Desktop | Request | 770 → 1039 | 17 → 23 | 56.8 / 12.5 |
| Mobile | Office | 452 → 452 | 5 → 12 | 10.0 / 11.6 |
| Mobile | Pages | 452 → 483 | 7 → 16 | 41.7 / 11.9 |
| Mobile | Flows | 533 → 631 | 8 → 27 | 52.0 / 24.0 |
| Mobile | Studio via My Day | 866 → 864 | 27 → 43 | 58.6 |
| Mobile | Studio via Request | 905 → 1016 | 21 → 19 | 49.0 |
| Mobile | Request | 601 → 569 | 8 → 15 | 45.9 / 15.3 |
| Slow mobile | Office | 2659 → 2644 | 10 → 5 | 17.1 / 14.8 |
| Slow mobile | Pages | 2753 → 2969 | 10 → 5 | 34.1 / 16.5 |
| Slow mobile | Flows | 4054 → 3996 | 21 → 6 | 37.0 / 29.0 |
| Slow mobile | Studio via My Day | 4439 → 4071 | 27 → 13 | 34.8 |
| Slow mobile | Studio via Request | 4043 → 4065 | 21 → 15 | 34.8 |
| Slow mobile | Request | 3103 → 3135 | 7 → 23 | 36.1 / 9.9 |

The comparison gate failed. All six slow mobile starts exceeded two
seconds. Four interactions exceeded 50 ms, up from one in the previous
run. All 18 returns took 5–43 ms. There were no blanks in 3,770 navigation
frames or 720 Studio scroll samples. Scroll p95 was 16.7–16.8 ms.
Six ticket requests returned 429 and three optional Request bundle
status checks returned 404. These runs do not establish an overall
improvement in interaction latency.

Five additional fresh slow mobile Chromium contexts per build measured
just the Studio assets beyond the private shell on loopback HTTP/1 with
Brotli quality 11. Median transfer fell from 1,323 ms (1,319–1,334)
for 33 files to 1,304 ms (1,294–1,312) for 32 files. The diagnostic
excludes rendering and API calls. A separate desktop NAS check changed
the page size from 25 to 10 and back to 25 and verified the rendered
row count after both changes.

The initial records suite exposed a timing assumption in two 404/410
tests. The navigation effect runs separately from rendering the error.
Both tests now verify the published total first, clear the spy, then
wait for a new message withdrawing that total. The assertions for
immediate row and heading removal still run before that wait.

The second records run passed 116 of 117 cases. A bulk deletion test
timed out waiting for the busy state to clear. That case and both
navigation cases passed together on a targeted rerun with the original
timeouts. The seven pagination tests, 69 measurement tests, Admin type
check, asset build and formatting checks passed. There was no Preview
or production deployment.

## Collapsed navigation labels in the embedded Flows dashboard

The dashboard now renders one floating text label for the collapsed
desktop rail. Link and button names remain available through aria-label
when their visible text is hidden. Pointer hover and keyboard focus show
the label. Escape, scrolling, resizing, leaving the rail, losing focus or
activating an item dismiss it. The workflow example picker supplies its
own tooltip provider in the deferred editor. The dashboard no longer
loads the editor tooltip and positioning modules for each visit.

The two dashboard assets went from 205,024 to 192,377 gzip bytes.
The build ceiling is now 198,000 gzip bytes. The host remained at 4,778
additional gzip bytes and the shared shell stayed at 336,182 gzip bytes.
The build check, Flows type check, 166 Flows tests and 69 measurement
tests passed. The sidebar regression test fails if the menu imports
the editor tooltip module. It also checks accessible names, keyboard
focus, pointer hover, Escape, scroll and expansion.

### Local browser runs

Chromium used the isolated NAS instance and the synthetic tenant with
100,000 contacts over HTTP/1 with Brotli quality 11. Each journey used
a fresh context with service workers blocked and sign-in outside the
timer. Mobile emulated touch at 390 × 844 and DPR 2. Slow mobile added
150 ms latency, 200,000 bytes/s down and 93,750 bytes/s up without CPU
throttling. These are local results only. No Preview or production
deployment was performed.

The NAS matched 96 decoded and 88 compressed responses. An additional
desktop Chromium run collapsed the rail, hovered and focused the Workflows
link, dismissed the label with Escape, checked focus and reopened the rail.

The test grid run and two additional cold slow mobile visits per build
gave the following Flows medians. JavaScript transfer sizes come from
the embedded frame's Resource Timing entries and include transfer overhead.

| Metric | Previous | Candidate |
| --- | ---: | ---: |
| Cold useful (ms) | 4053 | 4000 |
| Frame JS at useful (bytes) | 157224 | 146515 |
| Frame JS after 1.5 more seconds (bytes) | 189044 | 191440 |
| Dashboard return (ms) | 19 | 21 |
| Workflows search first frame (ms) | 52 | 33 |
| Templates search first frame (ms) | 29 | 32 |
| Workflows ready (ms) | 104 | 38 |
| Templates ready (ms) | 271 | 310 |

Initial transfer fell by 10,709 bytes. After the dashboard warmed both
list routes, total transfer grew by 2,396 bytes. Templates readiness
varied from 308 to 810 ms in the candidate even though the search input
appeared within 33 ms. The three visits per build cannot establish a
stable change in end-to-end latency.

Each row below shows one journey per build and profile in milliseconds.
Feedback covers the candidate's first and return controls, Workflows and
Templates search inputs for Flows, and row selection on return for Studio.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 450 → 581 | 20 → 6 | 15.1 / 15.2 |
| Desktop | Pages | 517 → 480 | 37 → 6 | 33.9 / 15.6 |
| Desktop | Flows | 672 → 547 | 11 → 18 | 36.0 / 29.0 |
| Desktop | Studio via My Day | 913 → 900 | 24 → 24 | 33.3 |
| Desktop | Studio via Request | 896 → 901 | 37 → 22 | 33.3 |
| Desktop | Request | 1039 → 769 | 23 → 11 | 34.3 / 15.8 |
| Mobile | Office | 452 → 347 | 12 → 5 | 17.2 / 15.5 |
| Mobile | Pages | 483 → 461 | 16 → 5 | 32.3 / 15.4 |
| Mobile | Flows | 631 → 564 | 27 → 24 | 39.0 / 28.0 |
| Mobile | Studio via My Day | 864 → 939 | 43 → 32 | 31.9 |
| Mobile | Studio via Request | 1016 → 889 | 19 → 35 | 49.2 |
| Mobile | Request | 569 → 701 | 15 → 7 | 35.6 / 16.5 |
| Slow mobile | Office | 2644 → 2656 | 5 → 5 | 15.3 / 15.3 |
| Slow mobile | Pages | 2969 → 2987 | 5 → 7 | 48.7 / 15.4 |
| Slow mobile | Flows | 3996 → 4004 | 6 → 8 | 33.0 / 32.0 |
| Slow mobile | Studio via My Day | 4071 → 4041 | 13 → 21 | 33.4 |
| Slow mobile | Studio via Request | 4065 → 4039 | 15 → 16 | 43.4 |
| Slow mobile | Request | 3135 → 3100 | 23 → 10 | 39.9 / 15.5 |

The comparison gate failed on all six throttled starts. The 12 ordinary
starts took 347–939 ms. All 18 returns took 5–35 ms and all 30 feedback
samples took 15.1–49.2 ms. No blanks appeared in 3,728 navigation frames
or 720 Studio scroll frames. Scroll p95 was 16.7–16.8 ms. Six realtime
ticket requests returned 429 and three optional Request bundle status
checks returned 404. This run did not exercise save recovery.

## Retrying a rejected Studio update from the open record

After an edit commits locally, Studio returns to the record detail
dialog. A server validation error previously left the retry action
behind that modal. The dialog now shows a localized rejection notice
and a Retry button for the matching update. It reads the same committed
snapshot as the synchronization bar and makes no extra status query.
The change remains in the local outbox until retried or discarded.
An unsuccessful local retry leaves the button available.

The inline action requires update capability, a readable snapshot from
the current workspace and a matching collection and record. Pending,
quarantined, conflicting, create, delete and bundle entries are excluded.
The synchronization bar retains its existing recovery controls. A lost
acknowledgement still uses background replay with the original mutation
ID. Explicitly retrying a rejected update uses a new ID.

### Reproduction and checks

Use the disposable loopback fixture described in Save recovery. Each
successful run edits its synthetic row. Use a fresh report path per run.

```sh
node scripts/navigation-perf/measure-navigation.mjs --base http://127.0.0.1:15186 \
  --save-fixture --after-return --server-rejection --profile slow-mobile \
  --check --out /tmp/savia-server-rejection.json
```

The probe starts a fresh document after login, opens the synthetic row
after a round trip through My Day and rejects the first local outbox
insert. On resubmission, Playwright responds to the first matching push
with HTTP 422 without forwarding it. This simulates the server response
and does not exercise backend validation. The probe checks the record and
rejected outbox entry together in IndexedDB, then retries through the
open dialog. It checks the replacement ID and unchanged write content,
the actual NAS acknowledgement, removal of both IDs and the saved value
after reload. Reports contain neither the payload nor the mutation IDs.
Use the mutually exclusive `--lost-ack` flag for the replay scenario.

The original desktop build timed out waiting for the in-dialog action.
Separate attempts to use the background controls failed in all three
profiles while the dialog was open. A diagnostic interrupted by an
isolated NAS service restart is excluded. The final Studio records graph
kept 56 assets and went from 513,617 to 513,899 gzip bytes. The build
check, Admin type check, 104 focused Admin tests and 70 measurement
tests passed.

### Local browser evidence

The isolated NAS served 97 decoded and 89 compressed responses matching
the candidate build. Chromium used fresh browser contexts, blocked
service workers and signed in before timing. The synthetic save row is
separate from the 100,000-contact collection. Mobile used touch at
390 × 844 and DPR 2. Slow mobile added 150 ms latency and 200,000 /
93,750 bytes per second down / up without CPU throttling.

Each cell shows visual feedback in milliseconds for the failed local
insert and the next submit. The last column adds the in-dialog retry
after HTTP 422. The previous build had no such action. Each scenario
ran once per profile. The save probe now forces a fresh document after
login, so the replay columns are recovery checks with different startup
conditions. They cannot establish a speedup.

| Profile | Previous lost ack | Candidate lost ack | Candidate HTTP 422 |
| --- | ---: | ---: | ---: |
| Desktop | 14.9 / 15.3 | 16.5 / 15.5 | 13.3 / 10.6 / 15.1 |
| Mobile | 15.6 / 15.8 | 15.2 / 14.8 | 15.2 / 16.1 / 16.1 |
| Slow mobile | 15.5 / 15.7 | 15.5 / 15.7 | 15.1 / 15.7 / 15.3 |

All 15 candidate feedback samples were below 50 ms. All six saves
passed the draft, acknowledgement, outbox and reload assertions. The
three lost responses replayed the same mutation and committed version.
These feedback times exclude network confirmation and apply only to
the synthetic Studio update.

### Navigation after the recovery change

Each row shows one run per build and profile in milliseconds.
Feedback covers the candidate's first and return controls, Workflows and
Templates search inputs for Flows, and row selection on return for Studio.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 581 → 415 | 6 → 13 | 11.7 / 12.0 |
| Desktop | Pages | 480 → 532 | 6 → 22 | 52.6 / 14.5 |
| Desktop | Flows | 547 → 669 | 18 → 22 | 48.0 / 20.0 |
| Desktop | Studio via My Day | 900 → 898 | 24 → 61 | 42.0 |
| Desktop | Studio via Request | 901 → 839 | 22 → 68 | 70.8 |
| Desktop | Request | 769 → 926 | 11 → 36 | 57.0 / 7.2 |
| Mobile | Office | 347 → 467 | 5 → 6 | 2.5 / 11.7 |
| Mobile | Pages | 461 → 506 | 5 → 6 | 67.0 / 15.3 |
| Mobile | Flows | 564 → 538 | 24 → 13 | 38.0 / 30.0 |
| Mobile | Studio via My Day | 939 → 888 | 32 → 24 | 31.5 |
| Mobile | Studio via Request | 889 → 819 | 35 → 20 | 39.4 |
| Mobile | Request | 701 → 620 | 7 → 6 | 33.2 / 15.8 |
| Slow mobile | Office | 2656 → 2633 | 5 → 8 | 14.6 / 14.6 |
| Slow mobile | Pages | 2987 → 2725 | 7 → 8 | 41.8 / 15.1 |
| Slow mobile | Flows | 4004 → 3964 | 8 → 20 | 32.0 / 31.0 |
| Slow mobile | Studio via My Day | 4041 → 4386 | 21 → 26 | 39.4 |
| Slow mobile | Studio via Request | 4039 → 3905 | 16 → 16 | 46.8 |
| Slow mobile | Request | 3100 → 3092 | 10 → 19 | 41.4 / 14.2 |

The comparison gate failed. All 12 ordinary starts took 415–926 ms.
The six slow mobile starts took 2,633–4,386 ms. All 18 returns took
6–68 ms. Four of 30 feedback samples missed 50 ms, up from zero in
the prior test grid. They were the first Pages action on desktop and mobile,
the first Request action on desktop and the desktop Studio selection
after returning via Request. Single runs with varying host load cannot
attribute these differences to the recovery change. No blank frames
appeared in 3,759 navigation samples or 720 Studio scroll samples. Scroll
p95 was 16.7–16.8 ms. Four realtime ticket responses returned 429 and
three optional Request status checks returned 404. All measurements
were local. No Preview or production deployment was performed.

## Pages archive menu and pointer feedback

The Pages home heading now owns a two-action menu. Its state stays local
to the trigger and the two actions. The document menu and the import
dialog retain their existing controls. Opening archive actions requires
no additional data access. The anchor is positioned in the heading and
adjusted for viewport edges before paint. Mouse users can press the
trigger to open immediately. Touch users can scroll past it without
opening the menu before a tap completes.

The keyboard checks cover entry from either end, arrows, Home, End,
first-letter selection, Enter, Tab and Escape. Dismissal with Escape
restores focus to the trigger. Outside pointer actions can still follow
a folder link with a single click. The build limits Pages home to 29
assets and 360,000 gzip bytes, including the private shell.

### Local browser comparison

Chromium used the isolated NAS instance, a synthetic tenant and 100,000
contacts. Each journey had a fresh context with sign-in outside the
timer, service workers blocked, HTTP/1 and Brotli quality 11. Mobile
emulated touch at 390 × 844 and DPR 2. Slow mobile added 150 ms latency,
200,000 bytes/s down and 93,750 bytes/s up without CPU throttling. The
timed Pages check still uses a Playwright click in all profiles. It
measures from pointerdown to the first animation frame with an expanded
trigger and its visible menu in the viewport. Separate touch checks use
tap events. These are local observations only. No Preview or production
deployment was performed.

Pages home fell from 32 to 29 initial assets and from 363,854 to 355,050
gzip bytes, saving 8,804 bytes. The NAS checks verified 97 raw and 89
encoded responses. The dedicated touch run opened the menu in bounds,
reached the import dialog and verified keyboard focus restoration. All
49 Pages tests passed on an isolated rerun with the original timeout
limits. Earlier concurrent runs had intermittent editor and retry test
timeouts. The build, Admin type check and 70 navigation and asset tests
passed.

Each cell below shows the median before → after in milliseconds for
three fresh contexts per build and profile, including the test grid sample.

| Profile | Cold Pages | First menu | Reopened menu | Return to Pages |
| --- | ---: | ---: | ---: | ---: |
| Desktop | 515 → 618 | 45.8 → 53.8 | 15 → 10.8 | 7 → 23 |
| Mobile | 598 → 598 | 45.8 → 56.4 | 15.2 → 11.4 | 6 → 15 |

A separate diagnostic alternated original and candidate builds in the
order A B B A A B with uncompressed assets served on loopback and API
requests routed to the NAS. The desktop median time from pointerdown to
the expanded attribute change fell from 6.5 to 2.8 ms. The median first
visible frame went from 50.2 to 52.9 ms. The smaller download and faster
DOM update did not produce a measured first-open improvement. The
navigation runner now reports event delivery and observed ARIA state
change as `deliveryMs` and `controlActiveMs` for Pages and Request.
Only `feedbackMs` determines whether visual feedback passes.

### Full profile results

One journey per destination, build and profile. Cold and return columns
show before → after in milliseconds. Feedback shows candidate first and
return interactions for Office, Pages and Request, Workflow and Template
searches for Flows, and row selection on return for Studio.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 415 → 508 | 13 → 21 | 6.9 / 11.7 |
| Desktop | Pages | 532 → 569 | 22 → 14 | 53.8 / 10.8 |
| Desktop | Flows | 669 → 881 | 22 → 55 | 101.0 / 29.0 |
| Desktop | Studio via My Day | 898 → 1074 | 61 → 658 | 60.6 |
| Desktop | Studio via Request | 839 → 1084 | 68 → 89 | 121.0 |
| Desktop | Request | 926 → 1023 | 36 → 28 | 49.9 / 18.9 |
| Mobile | Office | 467 → 453 | 6 → 138 | 13.2 / 12.7 |
| Mobile | Pages | 506 → 994 | 6 → 120 | 111.8 / 11.4 |
| Mobile | Flows | 538 → 786 | 13 → 37 | 191.0 / 10.0 |
| Mobile | Studio via My Day | 888 → 1080 | 24 → 48 | 98.7 |
| Mobile | Studio via Request | 819 → 989 | 20 → 95 | 64.3 |
| Mobile | Request | 620 → 981 | 6 → 20 | 44.2 / 14.3 |
| Slow mobile | Office | 2633 → 2689 | 8 → 18 | 11.9 / 5.6 |
| Slow mobile | Pages | 2725 → 2659 | 8 → 9 | 39.0 / 10.8 |
| Slow mobile | Flows | 3964 → 4066 | 20 → 11 | 42.0 / 25.0 |
| Slow mobile | Studio via My Day | 4386 → 4141 | 26 → 40 | 47.9 |
| Slow mobile | Studio via Request | 3905 → 4050 | 16 → 35 | 62.1 |
| Slow mobile | Request | 3092 → 3148 | 19 → 27 | 39.4 / 14.3 |

The comparison failed its performance gate. Six of 18 cold starts missed
2 seconds, all on slow mobile. Three returns missed 100 ms, including
658 ms for desktop Studio via My Day. Nine of 30 interactions missed
50 ms. No blank frames were observed in 3,728 navigation samples or
720 scrolling samples. Studio scrolling p95 ranged from 16.7 to 16.8 ms
with one frame over 50 ms. Four realtime ticket requests returned 429
and three example Request bundle status checks returned 404. The shared
host and these errors limit attribution of cross-module variation to the
menu change. Slow-network startup and first-frame delays remain open.

## Combining the initial Studio and Request realtime subscriptions

The tenant sidebar can subscribe to records and Studio before the
screen mounts. On Studio and Request routes the screen often adds
integration or workflow topics a few hundred milliseconds later. This
previously replaced a newly opened socket, sometimes while its ticket
was still in flight. Each ticket and upgrade counts toward the same
principal limit.

The sidebar now opts into an initial batching window on Studio, its
CRM alias and Request. A settings-only room still waits up to 250 ms.
If the sidebar joins before the first ticket, the total window can reach
500 ms from the start of batching. A new topic beyond records, settings
and Studio ends the wait immediately. Only mounted listeners determine
the ticket payload. When the screen is slow or adds no topics, initial
hints can arrive later. Opening data reads continue independently. The
sidebar refreshes cached metadata on its first acknowledgement.

Only positive tenant IDs participate. Changing routes alone does not
resubscribe a live sidebar. Removing the last listener or changing the
principal clears the timer. Existing sockets, retry policy, server limits,
permissions and ticket expiry retain their prior behavior. The private
shell increased from 336,210 to 336,360 gzip bytes with 24 assets.

### Local browser and NAS checks

The comparison uses the preceding Pages menu build and the same isolated
NAS fixture with 100,000 synthetic contacts. Chromium ran slow mobile,
desktop and mobile in that order. Each destination used a new signed-in
context, blocked service workers, HTTP/1 and the same Brotli settings.
Mobile was emulated at 390 × 844 with DPR 2. Slow mobile added 150 ms
latency, 200,000 bytes/s downstream and 93,750 bytes/s upstream. Both
runs used one journey per destination per profile. The principal rate
window spans contexts, so minute boundaries and other requests can
affect 429 counts. The comparison counts ticket POSTs within measured
steps, excluding upgrades and sign-in. No Preview or production changes
were made.

The first pair of columns covers the two Studio round trips and the
Request round trip. The second pair covers all six journeys per profile.

| Profile | Studio + Request tickets | Studio + Request 429 | All tickets | All 429 |
| --- | ---: | ---: | ---: | ---: |
| Desktop | 9 → 6 | 0 → 1 | 17 → 13 | 1 → 2 |
| Mobile | 9 → 6 | 2 → 2 | 14 → 13 | 3 → 2 |
| Slow mobile | 10 → 10 | 0 → 0 | 19 → 19 | 0 → 0 |

Total ticket requests fell from 50 to 45. All four candidate rejections
had the principal scope. The total number of rejections stayed at four.
The slow profile still issued separate tickets when Studio added topics
more than a second after the sidebar. The 500 ms bound avoids holding
the sidebar offline for the entire slow screen load. Three optional
Request bundle status probes returned 404. The local Request service
returns 404 for this route when the example bundle is absent.

### Navigation and interaction results

Times are in ms. Cold and return show before → after. Candidate feedback
shows first and return controls for Office, Pages and Request, Workflow
and Template searches for Flows and row selection on return for Studio.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 508 → 401 | 21 → 7 | 15.0 / 13.6 |
| Desktop | Pages | 569 → 482 | 14 → 10 | 33.0 / 7.9 |
| Desktop | Flows | 881 → 650 | 55 → 13 | 37.0 / 31.0 |
| Desktop | Studio via My Day | 1074 → 791 | 658 → 26 | 37.0 |
| Desktop | Studio via Request | 1084 → 841 | 89 → 24 | 39.5 |
| Desktop | Request | 1023 → 827 | 28 → 12 | 37.2 / 15.7 |
| Mobile | Office | 453 → 370 | 138 → 6 | 14.6 / 15.5 |
| Mobile | Pages | 994 → 598 | 120 → 6 | 41.0 / 15.1 |
| Mobile | Flows | 786 → 583 | 37 → 8 | 35.0 / 31.0 |
| Mobile | Studio via My Day | 1080 → 805 | 48 → 14 | 34.3 |
| Mobile | Studio via Request | 989 → 802 | 95 → 19 | 36.4 |
| Mobile | Request | 981 → 573 | 20 → 8 | 35.4 / 15.1 |
| Slow mobile | Office | 2689 → 2642 | 18 → 6 | 15.1 / 15.5 |
| Slow mobile | Pages | 2659 → 2605 | 9 → 5 | 36.8 / 15.4 |
| Slow mobile | Flows | 4066 → 3955 | 11 → 6 | 34.0 / 31.0 |
| Slow mobile | Studio via My Day | 4141 → 4128 | 40 → 15 | 35.4 |
| Slow mobile | Studio via Request | 4050 → 3997 | 35 → 15 | 37.0 |
| Slow mobile | Request | 3148 → 3084 | 27 → 10 | 42.7 / 15.5 |

In this run all 18 returns took 5–26 ms and all 30 feedback measurements
took 7.9–42.7 ms. The 3,722 navigation and 720 scroll samples had no
blank frames. All six scroll runs had p95 of 16.7–16.8 ms and no frame
over 50 ms. The performance gate still failed. All six slow mobile cold
starts exceeded two seconds. Ordinary desktop and mobile starts ranged
from 370 to 841 ms. Other screens also improved, including those without
the batching hint. The timing changes cannot be attributed solely to
this patch or assumed repeatable on the shared host.

### Paired ticket checks

A separate desktop diagnostic served uncompressed original and candidate
assets over loopback with the NAS API in the order Studio before/after,
then Request after/before. No ticket returned 429. Studio used three
tickets and three upgrades before, two of each after. Request used three
tickets in both runs and upgrades fell from three to two. Its extra
topic arrived 94 ms after the intermediate ticket started. A longer
window would delay the first available hints for slower screens. The
500 ms cap remains in place. Studio cold and return times were 796 → 871
and 15 → 21 ms. Request recorded 815 → 1,101 and 13 → 45 ms. This
diagnostic corroborates lower connection churn on Studio. It does not
establish a startup speedup.

All 93 targeted realtime and sidebar tests passed, including route
selection, the shared deadline, cancellation, immediate expansion and
tenant isolation. Admin passed its build budgets. The NAS verification
checked 97 raw and 89 encoded responses.

## Fewer Studio downloads before the first records request

On slow mobile the previous Studio entry completed 56 same-origin Admin
script and style requests before the first list was usable. Several
small files arrived late in the HTTP/1 queue. The build now groups table
scrolling and canonical JSON with the record helpers, the two static
check icons with the list icons and pagination with the display controls.
Configurable icon imports remain separate. Five individual downloads
disappeared and the existing record history client now has a separate
chunk. No API read moved across an access check.

An initial build grouped recursive dependencies of the display controls,
moving the shared icon factory and adding 1,119 gzip bytes to boot. That
build was discarded. The final group explicitly includes pagination
messages and leaves transitive dependencies to their existing owners.
The build rejects list icons, display controls or record helpers in the
public or private shell graphs and caps the complete Studio records path
at 52 assets. Running the new check against the preceding build rejected
its 56 assets.

| Static dependency graph | Assets before → after | Gzip bytes before → after | Local Brotli bytes before → after |
| --- | ---: | ---: | ---: |
| Boot | 8 → 8 | 174,270 → 174,268 | 148,562 → 148,613 |
| Private shell | 24 → 24 | 336,360 → 336,292 | 288,947 → 289,073 |
| Pages home | 29 → 29 | 355,196 → 355,167 | 305,677 → 305,824 |
| My Day | 56 → 55 | 463,380 → 463,146 | 400,043 → 400,020 |
| Studio records | 56 → 52 | 514,051 → 513,388 | 447,116 → 446,575 |
| Flows host | 26 → 26 | 341,141 → 341,073 | 293,230 → 293,361 |

Public routes retained 34 assets and changed from 283,048 to 283,041
gzip bytes. The early refresh and embedded Flows dashboard graphs were
unchanged. The small Brotli increases outside Studio matter when
comparing transport sizes. Browser transfer sizes also include HTTP
overhead.

### Repeated Studio cold starts

The navigation summary and comparison now include three distributions
under `coldStartup`. The latest observed completion of a same-origin
Admin script or stylesheet is `lastAssetEndMs`. The first recorded list
read for the requested tenant and collection supplies `recordsStartMs`
and `recordsDurationMs`. These values can overlap. They do not include
raw file names, request URLs or tenant identifiers. Missing samples
stay out of the distributions. A later refresh cannot substitute for an
invalid first read.

Chromium used the isolated NAS fixture with 100,000 synthetic contacts,
fresh signed-in contexts, service workers blocked, HTTP/1 and local
Brotli quality 11. Slow mobile used a 390 × 844 touch viewport at DPR 2,
150 ms latency, 200,000 bytes/s down and 93,750 bytes/s up without CPU
throttling. Each build had two dedicated Studio → My Day → Studio trials
plus the corresponding test grid trial. The earlier build ran first.

| Median of three trials | Previous | Grouped |
| --- | ---: | ---: |
| Last Admin script or style completed | 3,705 ms | 3,600 ms |
| First records request started | 3,792 ms | 3,709 ms |
| First records request duration | 231 ms | 212 ms |
| Usable rows | 4,043 ms | 3,942 ms |
| Return to Studio | 25 ms | 23 ms |
| Row feedback | 41.8 ms | 41.5 ms |
| Admin script and stylesheet transfer | 463,916 bytes | 462,175 bytes |

The three cold times were 4,128, 4,043 and 4,026 ms before and 3,936,
4,046 and 3,942 ms after. All six missed the two-second target. The
first read started earlier in every candidate trial, while network and
server variation affected its duration. Even the 446,575 compressed
asset bytes alone take about 2.23 seconds at this bandwidth. Reaching
two seconds from a genuinely empty cache requires less code before
usable rows. In the slow profile, Office used one fewer asset. Request
transferred an extra 549 bytes across the same 37 assets.

### Local browser test grid

One complete journey per profile and destination per build. The same
fixture and browser settings were used on desktop and mobile without
the network throttle. Cold and return columns show before → after in
ms. Candidate feedback shows first and return controls for Office,
Pages and Request, Workflow and Template searches for Flows, and row
selection on return for Studio. The shared host can affect individual
trials. No Preview or production deployment was performed.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 401 → 730 | 7 → 7 | 15.2 / 14.2 |
| Desktop | Pages | 482 → 897 | 10 → 7 | 37.7 / 15.0 |
| Desktop | Flows | 650 → 702 | 13 → 22 | 35.0 / 31.0 |
| Desktop | Studio via My Day | 791 → 925 | 26 → 17 | 39.6 |
| Desktop | Studio via Request | 841 → 949 | 24 → 24 | 38.7 |
| Desktop | Request | 827 → 751 | 12 → 18 | 49.3 / 13.0 |
| Mobile | Office | 370 → 476 | 6 → 5 | 14.8 / 15.8 |
| Mobile | Pages | 598 → 642 | 6 → 5 | 45.5 / 15.6 |
| Mobile | Flows | 583 → 820 | 8 → 10 | 35.0 / 29.0 |
| Mobile | Studio via My Day | 805 → 937 | 14 → 21 | 38.5 |
| Mobile | Studio via Request | 802 → 1035 | 19 → 22 | 37.3 |
| Mobile | Request | 573 → 567 | 8 → 7 | 36.4 / 15.6 |
| Slow mobile | Office | 2642 → 2606 | 6 → 5 | 15.5 / 14.8 |
| Slow mobile | Pages | 2605 → 2601 | 5 → 5 | 36.2 / 11.5 |
| Slow mobile | Flows | 3955 → 3964 | 6 → 20 | 38.0 / 31.0 |
| Slow mobile | Studio via My Day | 4128 → 3936 | 15 → 17 | 41.7 |
| Slow mobile | Studio via Request | 3997 → 4211 | 15 → 22 | 52.9 |
| Slow mobile | Request | 3084 → 3189 | 10 → 7 | 37.3 / 15.6 |

The other slow Studio journey, via Request, had an earlier final asset
completion (3,704 → 3,607 ms) and earlier records request (3,765 →
3,710 ms). The read itself took 218 → 487 ms with the first byte at
209 → 482 ms. This offset the earlier start. The browser does not
separate network, server and D1 time within that first-byte measurement.

The build, Admin type check, 33 targeted tests and 71 navigation and
build script tests passed. Offline Chromium loaded the install steps
and evaluated the first valid and invalid filters without connectivity.
The NAS checks verified 93 raw and 88 encoded responses.

The first candidate mobile trial stopped during Studio via Request.
The fixture saw 502 responses, the API process exited and the isolated
container restarted. The underlying cause was not established. The
incomplete report was retained separately. After verifying service
health and both HTML hashes the entire mobile profile ran again. Only
that complete retry appears above. Most ordinary cold times increased,
though all remained below two seconds. These measurements do not
support a general speedup across profiles.

All 18 returns took 5–24 ms. One of 30 interactions missed 50 ms
(selection in slow Studio via Request at 52.9 ms). No blank frames
appeared in 3,729 navigation and 720 scrolling samples. Studio scroll
p95 was 16.7–16.8 ms with no frame above 50 ms. The complete runs had
two realtime ticket 429s and three optional Request status 404s. The
comparison gate failed for cold starts on all six slow journeys and
the single feedback miss.

## Record validation on first write

The Studio list can display rows without loading the record validator
and its date-time patterns. The editor resolves the form and validator
together. Its save handler receives the loaded function, so computing a
preview or a conflict patch does not wait for a dynamic import on click.
The first implementation awaited the module inside the save handler.
The regression test for navigating away during a save caught a delayed
PATCH, so that implementation was discarded.

Local creates and updates load validation before the IndexedDB write
transaction. Permission checks, record reads, validation and enqueueing
still share the same snapshot. Deletes do not need the module. A bundle
rebase resolves the validator before starting the outer transaction and
passes it into the nested write. This avoids leaving an open transaction
idle during a module fetch. The service worker caches the validator's
static dependency tree for first use offline.

The build limits the Studio records path to 50 assets and 511,000 gzip
bytes and checks that the validator is outside that path and present in
the offline manifest. Run `node scripts/navigation-perf/check-offline-filters.mjs`
after the build to check a cold import and valid and invalid inputs with
network access disabled. The first-write test uses a delayed module
factory, checks that a list read does not load the validator and verifies
that a rejected write leaves both records and outbox empty.

### Build and local browser conditions

Relative to the grouped Studio build, the records graph dropped from
52 to 50 assets, from 513,388 to 507,600 gzip bytes and from 446,575
to 441,089 bytes with local Brotli compression. The private shell
retained 24 assets and changed from 336,292 to 336,268 gzip bytes. The
NAS verification covered 95 raw and 90 encoded responses. The build,
Admin type check and 71 navigation and build script tests passed. All
308 targeted Admin tests passed in a serial run with the original time
limits. A previous concurrent check timed out waiting for the first
attachment in a new editor. It also passed separately.

Chromium used the isolated NAS fixture, a synthetic tenant and 100,000
contacts. Each journey used a fresh context with login outside the timer,
service workers blocked, HTTP/1 and the local quality 11 Brotli fixture.
Mobile was emulated at 390 × 844 and DPR 2. Slow mobile added 150 ms
latency, 200,000 bytes/s down and 93,750 bytes/s up without CPU
throttling. The offline import probe used a separate local browser
context with an installed worker. No Preview or production deployment
was performed.

### Save and recovery

The isolated save fixture uses a separate synthetic record after leaving
and returning to Studio. Each trial first rejects an IndexedDB write,
checks the retained draft and retries. One path then simulates a server
validation rejection and checks the replacement mutation. The other
loses the response after a successful server write and checks idempotent
replay. Both wait for the acknowledged mutation to leave the outbox and
verify the value on reload.

Times are in ms. The first three timing columns are visual feedback on
the initial failure, local retry and optional server retry. The last is
time from local retry click to IndexedDB transaction completion. It
does not measure server acknowledgement. Only the desktop baseline was
repeated for this change. Each scenario has one trial per build/profile.

| Build | Profile | Scenario | Initial | Retry | Server retry | Local commit |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Previous | Desktop | Server rejection | 23.8 | 12.0 | 13.4 | 19.7 |
| Previous | Desktop | Lost acknowledgement | 21.4 | 10.4 | — | 16.7 |
| Candidate | Desktop | Server rejection | 13.4 | 14.9 | 15.0 | 21.7 |
| Candidate | Mobile | Server rejection | 13.6 | 15.0 | 14.9 | 19.9 |
| Candidate | Slow mobile | Server rejection | 14.7 | 14.0 | 13.5 | 17.3 |
| Candidate | Desktop | Lost acknowledgement | 14.7 | 15.8 | — | 19.3 |
| Candidate | Mobile | Lost acknowledgement | 14.8 | 15.3 | — | 18.1 |
| Candidate | Slow mobile | Lost acknowledgement | 15.7 | 16.0 | — | 18.9 |

All six candidate trials preserved the draft, confirmed recovery,
cleared the outbox and displayed the change after reload. Feedback was
13.4–16.0 ms and local commits took 17.3–21.7 ms. The editor was already
open when timing started. These results do not measure editor startup.

### Studio opening on a slow connection

The Studio → My Day → Studio comparison used three cold visits per
build, two dedicated runs and one from the full test grid. The earlier
build ran first. Values below are medians.

| Metric | Previous | Candidate |
| --- | ---: | ---: |
| Script and stylesheet transfer including overhead | 462,175 bytes | 456,089 bytes |
| Last observed asset complete | 3,600 ms | 3,603 ms |
| First records request start | 3,717 ms | 3,680 ms |
| First records request duration | 200 ms | 207 ms |
| Usable rows | 3,943 ms | 3,903 ms |
| Return to Studio | 17 ms | 20 ms |
| Row feedback | 44.1 ms | 44.8 ms |

The 40 ms change in median startup is small compared with the variation
in the three candidate times (3,839, 4,383 and 3,903 ms). The 4,383 ms
trial included a 674 ms records read. All six visits missed the two
second target. At 200,000 bytes/s even the candidate's 441,089 compressed
asset bytes require more than two seconds. The download reduction is
measurable, but these trials cannot establish a consistent latency gain.

### Full local profile results

One journey per destination, profile and build. Cold and return columns
report before → after in ms. The final column shows candidate feedback
for first and return controls in Office, Pages and Request, Workflow and
Template searches in Flows and row selection on return in Studio.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 730 → 429 | 7 → 9 | 14.8 / 14.9 |
| Desktop | Pages | 897 → 499 | 7 → 6 | 40.9 / 15.8 |
| Desktop | Flows | 702 → 586 | 22 → 9 | 38.0 / 31.0 |
| Desktop | Studio via My Day | 925 → 907 | 17 → 29 | 36.9 |
| Desktop | Studio via Request | 949 → 842 | 24 → 21 | 49.4 |
| Desktop | Request | 751 → 770 | 18 → 15 | 37.5 / 15.8 |
| Mobile | Office | 476 → 382 | 5 → 6 | 14.8 / 15.3 |
| Mobile | Pages | 642 → 529 | 5 → 4 | 36.4 / 15.6 |
| Mobile | Flows | 820 → 579 | 10 → 14 | 37.0 / 31.0 |
| Mobile | Studio via My Day | 937 → 970 | 21 → 14 | 36.8 |
| Mobile | Studio via Request | 1035 → 867 | 22 → 23 | 36.1 |
| Mobile | Request | 567 → 557 | 7 → 8 | 38.5 / 15.6 |
| Slow mobile | Office | 2606 → 2615 | 5 → 7 | 15.7 / 15.3 |
| Slow mobile | Pages | 2601 → 2610 | 5 → 5 | 35.4 / 15.2 |
| Slow mobile | Flows | 3964 → 3934 | 20 → 9 | 36.0 / 31.0 |
| Slow mobile | Studio via My Day | 3936 → 3839 | 17 → 14 | 44.8 |
| Slow mobile | Studio via Request | 4211 → 3863 | 22 → 21 | 39.2 |
| Slow mobile | Request | 3189 → 3084 | 7 → 10 | 39.0 / 15.2 |

All six cold Studio traces recorded 50 Admin assets with no validator
or regex chunk. The test grid had 18 returns at 4–29 ms and 30 interactions
at 14.8–49.4 ms. No blank frames were observed in 3,715 navigation or
720 scroll samples. Studio scroll p95 was 16.7–16.8 ms with no frame
over 50 ms. Desktop and ordinary mobile cold starts took 382–970 ms.
The comparison gate failed on all six slow cold starts (2,610–3,934 ms).

The three optional Request example status checks returned 404. Realtime
tickets received five principal-scoped 429s, up from two. The candidate
save trials ran before the test grid and used the same synthetic principal.
Rate windows span contexts, so rejection counts are sensitive to trial
order. The shared machine also experienced heavy load during the builds.
The measurements do not establish a general speedup across modules.

## Administration translations on the isolated NAS

Account, user, tenant and service credential screens now import one
shared translation catalog. The account menu and language picker retain
their labels in the initial bundle. Password reset also keeps its public
translations. Components using the deferred keys must import
`@/i18n/locales/administration` before rendering. Registration is
synchronous and contains only static text. Each provider selects its own
language on every lookup, including after a locale change. The build
checks that the catalog stays outside public and private startup and
remains in the offline worker. The offline probe checks the cached
JavaScript response without starting a session.

The split preserved every original message in Spanish, English and
Portuguese. Coverage checks exercise key parity, interpolation arguments,
fallbacks and independent provider locales. The comparison uses the
previous lazy validation build and the same local Chromium profiles,
isolated NAS fixture, 100,000 synthetic contacts and compression settings
as above. Verification covered 99 raw and 94 encoded responses. No
Preview or production environment was involved.

| Graph | Assets in both builds | Gzip bytes before → after | Local Brotli bytes before → after |
| --- | ---: | ---: | ---: |
| Boot | 8 | 174,273 → 166,926 | 148,595 → 142,601 |
| Private shell | 24 | 336,268 → 328,983 | 288,918 → 282,982 |
| Pages | 29 | 355,142 → 347,847 | 305,670 → 299,739 |
| My Day | 55 | 463,124 → 455,826 | 399,818 → 393,893 |
| Studio records | 50 | 507,600 → 500,338 | 441,089 → 435,240 |
| Flows host | 26 | 341,050 → 333,758 | 293,202 → 287,263 |

Cold and return times show before → after in milliseconds for one run
per profile and destination. Feedback is for the candidate, with first
and return controls in Office, Pages and Request, the two search controls
in Flows and row selection on return in Studio.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 429 → 431 | 9 → 6 | 14.9 / 14.7 |
| Desktop | Pages | 499 → 454 | 6 → 5 | 35.8 / 15.6 |
| Desktop | Flows | 586 → 614 | 9 → 21 | 35.0 / 31.0 |
| Desktop | Studio via My Day | 907 → 890 | 29 → 15 | 34.8 |
| Desktop | Studio via Request | 842 → 780 | 21 → 34 | 31.6 |
| Desktop | Request | 770 → 886 | 15 → 12 | 35.5 / 17.8 |
| Mobile | Office | 382 → 430 | 6 → 4 | 15.7 / 15.6 |
| Mobile | Pages | 529 → 495 | 4 → 11 | 34.3 / 15.2 |
| Mobile | Flows | 579 → 531 | 14 → 19 | 33.0 / 31.0 |
| Mobile | Studio via My Day | 970 → 818 | 14 → 13 | 31.9 |
| Mobile | Studio via Request | 867 → 937 | 23 → 18 | 34.4 |
| Mobile | Request | 557 → 570 | 8 → 17 | 39.1 / 14.4 |
| Slow mobile | Office | 2615 → 2610 | 7 → 18 | 15.3 / 15.2 |
| Slow mobile | Pages | 2610 → 2611 | 5 → 4 | 34.4 / 15.5 |
| Slow mobile | Flows | 3934 → 3945 | 9 → 6 | 36.0 / 30.0 |
| Slow mobile | Studio via My Day | 3839 → 3980 | 14 → 14 | 41.3 |
| Slow mobile | Studio via Request | 3863 → 3897 | 21 → 14 | 34.4 |
| Slow mobile | Request | 3084 → 3103 | 10 → 6 | 36.2 / 17.3 |

The test grid produced 18 returns at 4–34 ms and 30 interactions at
14.4–41.3 ms. No blank frames were observed in 3,724 navigation samples
or 720 scroll samples. The six Studio scroll p95 values were 16.7–16.8 ms
with no frame over 50 ms. Cold desktop and ordinary mobile starts took
430–937 ms. All six slow cold starts missed the two-second target
(2,610–3,980 ms), so the comparison failed its performance gate. Three
realtime ticket requests returned 429 and the three optional Request
example checks returned 404. The unit suite ran alongside part of the
browser test grid. Individual differences in either direction can reflect
machine load and network variability.

Two additional slow Studio trials per build brought the sample to three
per build via My Day. The median cold time moved from 3,931 to 3,888 ms.
The median last asset completion was nearly unchanged (3,569 → 3,566 ms),
as was the start of the records read (3,659 → 3,665 ms). Median records
read duration changed from 238 to 210 ms. The smaller bundle alone does
not explain the timing difference. The 50 startup assets transferred
450,240 bytes after the change, down from 456,089. At 200,000 bytes/s
the asset transfer alone takes about 2.25 seconds if all 50 are required
before useful content. Further progress depends on reducing the assets
needed for first display or showing useful content earlier.

The 216 targeted Admin tests and 71 navigation and build tests passed.
The save and error recovery measurements above belong to the preceding
build and were not repeated in this translation experiment.

## Shared subscription deadline on the isolated NAS

The preceding build requested a settings ticket and then added the
Studio sidebar topics on slow Office and Pages visits. In two extra
runs per screen, the fixture received the requests just 49–64 ms apart.
Some responses were already obsolete when the API answered. A single
500 ms deadline now covers both the initial settings subscription and
a sidebar waiting for a route. A normal sidebar joining during the
window requests the combined topics immediately. This can delay the
first settings hint by up to 250 additional milliseconds on screens
without the sidebar. It does not delay initial reads, change permissions,
reuse tickets, relax the server limits or extend the wait for Studio.

The regression tests reproduce a sidebar joining after 320 ms. They
verify immediate dispatch for ordinary navigation, the original shared
deadline when waiting for route topics, and cancellation across tenant
and principal changes. All 94 targeted Admin tests and 72 navigation
and build tests passed. Type checking, the build and offline checks
passed. The private shell retained 24 files and changed from 328,983
to 328,995 gzip bytes. The NAS matched 99 raw and 94 encoded responses.

The browser settings, 100,000 contacts and isolated NAS tenant match
the preceding translation experiment. Each slow Office and Pages series
combines two extra visits and the corresponding test grid run. For Pages,
the three first visits went from three ticket POSTs each to two each.
Office still issued three on every first visit. None of those twelve
first visits received a ticket 429. Median cold times were 2,615 → 2,655 ms
for Pages and 2,621 → 2,647 ms for Office. Less connection churn did not
improve those medians. The extra trials omitted optional Pages control
probes and the baseline overlapped a local build.

The navigation report now records `realtimeTicketTimings` for each step.
The timings are relative to navigation start and separate time before
request dispatch from time to first byte after dispatch. Missing browser
timing fields remain null. The timing entries exclude URLs, payloads,
room identifiers and ticket values. Use Playwright counts for totals,
since Resource Timing can omit pending and aborted calls. This diagnostic
was added after the slow test grid started.

The following test grid uses the same first visit, return and feedback
definitions as the preceding experiment. Times are in milliseconds.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 431 → 367 | 6 → 13 | 17.0 / 13.6 |
| Desktop | Pages | 454 → 447 | 5 → 14 | 37.4 / 15.1 |
| Desktop | Flows | 614 → 547 | 21 → 7 | 31.0 / 31.0 |
| Desktop | Studio via My Day | 890 → 802 | 15 → 22 | 35.8 |
| Desktop | Studio via Request | 780 → 775 | 34 → 24 | 32.8 |
| Desktop | Request | 886 → 803 | 12 → 13 | 35.0 / 15.8 |
| Mobile | Office | 430 → 385 | 4 → 4 | 15.0 / 15.0 |
| Mobile | Pages | 495 → 496 | 11 → 4 | 32.1 / 15.8 |
| Mobile | Flows | 531 → 562 | 19 → 6 | 39.0 / 30.0 |
| Mobile | Studio via My Day | 818 → 839 | 13 → 14 | 36.6 |
| Mobile | Studio via Request | 937 → 782 | 18 → 23 | 34.8 |
| Mobile | Request | 570 → 532 | 17 → 7 | 37.3 / 15.9 |
| Slow mobile | Office | 2610 → 2629 | 18 → 9 | 15.6 / 13.6 |
| Slow mobile | Pages | 2611 → 2655 | 4 → 12 | 34.1 / 15.7 |
| Slow mobile | Flows | 3945 → 4003 | 6 → 17 | 35.0 / 31.0 |
| Slow mobile | Studio via My Day | 3980 → 4185 | 14 → 13 | 34.5 |
| Slow mobile | Studio via Request | 3897 → 3942 | 14 → 25 | 34.4 |
| Slow mobile | Request | 3103 → 3022 | 6 → 12 | 40.0 / 17.9 |

The test grid recorded 3,733 navigation samples and 720 scroll frames with
no blanks. All 18 returns (4–25 ms) and all 30 interactions (13.6–40 ms)
passed. Studio scroll p95 was 16.7–16.8 ms with no frame over 50 ms.
Desktop and mobile started in 367–839 ms. The six throttled cold starts
(2,629–4,185 ms) still failed the two-second comparison gate.

Measured ticket POSTs fell from 46 to 41. Slow mobile had 19 → 17,
desktop 14 → 13 and mobile 13 → 11. Principal-scoped 429s increased
from three to five (slow mobile 1 → 0, desktop 1 → 2, mobile 1 → 3).
Both the profile order and extra visits matter because the same synthetic
principal is used across otherwise fresh contexts. A rejected ticket can
also suppress later attempts, so the aggregate drop cannot all be credited
to batching. Three optional Request example status checks returned 404.

After the test grid, the isolated container restarted during a separate
Office diagnostic. The incomplete run was excluded and both HTML
entries were verified again. The initial diagnostic captured the cold
resource list too early for Office. Ticket timings now use the existing
1,500 ms settling interval for cold routes, just as for SPA navigation.
Startup asset measurements remain frozen at first useful content.

In the repeated slow Office diagnostic, the first ticket began at
2,117 ms and waited 358 ms before dispatch. The settings attempt started
at 2,627 ms and ended after 23 ms without visible response timing.
The combined tenant ticket began at 2,649 ms. The adapter only received
the first and combined tickets on this run. In the preceding Office
diagnostic it saw the intermediate request abort after 6 ms. Pages
recorded two tickets at
2,105 and 2,494 ms. These traces explain why Pages could combine its
subscriptions while Office missed the 500 ms deadline. They also show
why adapter arrival times alone cannot measure the client batching gap.

## Direct Office and Pages links on the isolated NAS

On a direct link to `#/office-suite` or `#/pages`, the browser can fetch
the requested screen's static dependencies during shell startup. The
trigger is a successful early identity HTTP response for the same session
generation. It carries no identity data. The existing verification still
consumes the response and checks ownership. These low-priority hints
neither execute the route nor request workspace data. Mounting and data
reads still require the normal session and workspace access checks.

The hints skip public paths, other screens, document links, changed
routes, offline starts, Save-Data and 2G. Without a readable verification
scope, a successful early response or a matching direct link, the normal
route loader remains in charge. The build compares each list with the
emitted dependency graph after subtracting the private shell. Unit tests
exercise conditional dispatch, rejected identity responses, sign-out
during verification, cycles, shared imports and exclusion of editors.

The isolated NAS matched 104 raw and 98 encoded responses. Admin type
checking, 163 targeted tests, 72 navigation and build tests, the build
budgets and the local offline checks passed. The HTML increased from
1,773 to 2,217 bytes at Brotli quality 11. The private shell went from
328,995 to 329,053 gzip bytes. Office went from 347,080 to 347,134 and
Pages from 347,861 to 347,921. Neither screen added an asset request.

The baseline used the shared subscription deadline. The same isolated
NAS tenant, 100,000 contacts and local Chromium profiles were used with
HTTP/1, Brotli quality 11 and service workers blocked. Slow mobile used
390 × 844, DPR 2, 150 ms latency and 200,000 / 93,750 bytes per second
down / up. No CPU throttling was applied. For each build and screen the
following medians combine two extra slow visits with the test grid visit.
Times are milliseconds from navigation start.

| Screen | Route entry start | Entry complete | Last route asset complete | Availability start | Useful |
| --- | ---: | ---: | ---: | ---: | ---: |
| Office | 2,115 → 990 | 2,327 → 1,966 | 2,591 → 2,359 | 2,121 → 2,205 | 2,631 → 2,528 |
| Pages | 2,116 → 983 | 2,351 → 1,967 | 2,459 → 2,161 | 2,121 → 2,223 | 2,655 → 2,552 |

All six candidate visits fetched each route asset once. The entry
requests began more than a second earlier. The median useful times
improved by 103 ms each, with later availability reads offsetting part
of the gain. Office had one slower candidate visit at 2,720 ms. These
small samples do not establish a general speedup. Availability still
starts after two seconds in the slow profile.

The full test grid uses one journey per destination and profile. The
first two numeric columns show before → after in milliseconds. Feedback
covers first and return controls for Office, Pages and Request, the
workflow and template searches in Flows and Studio row selection on return.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 367 → 378 | 13 → 6 | 16.6 / 15.4 |
| Desktop | Pages | 447 → 480 | 14 → 6 | 35.7 / 16.2 |
| Desktop | Flows | 547 → 530 | 7 → 8 | 35.0 / 31.0 |
| Desktop | Studio via My Day | 802 → 836 | 22 → 16 | 34.1 |
| Desktop | Studio via Request | 775 → 827 | 24 → 28 | 37.7 |
| Desktop | Request | 803 → 903 | 13 → 16 | 39.9 / 13.7 |
| Mobile | Office | 385 → 350 | 4 → 8 | 15.0 / 13.5 |
| Mobile | Pages | 496 → 529 | 4 → 4 | 33.0 / 17.5 |
| Mobile | Flows | 562 → 602 | 6 → 6 | 33.0 / 33.0 |
| Mobile | Studio via My Day | 839 → 896 | 14 → 26 | 34.0 |
| Mobile | Studio via Request | 782 → 821 | 23 → 14 | 33.9 |
| Mobile | Request | 532 → 520 | 7 → 18 | 37.9 / 13.9 |
| Slow mobile | Office | 2629 → 2472 | 9 → 10 | 15.9 / 15.2 |
| Slow mobile | Pages | 2655 → 2552 | 12 → 10 | 43.8 / 15.2 |
| Slow mobile | Flows | 4003 → 4032 | 17 → 14 | 31.0 / 33.0 |
| Slow mobile | Studio via My Day | 4185 → 3997 | 13 → 20 | 35.7 |
| Slow mobile | Studio via Request | 3942 → 3926 | 25 → 29 | 35.1 |
| Slow mobile | Request | 3022 → 3037 | 12 → 23 | 35.6 / 14.5 |

The 18 returns took 4–29 ms. All 30 interactions were within target
(13.5–43.8 ms). No blanks appeared in 3,741 navigation samples or 720
scroll frames. The six Studio scroll p95 values were 16.7–16.8 ms with
no frame over 50 ms. Ordinary mobile and desktop cold starts took
350–903 ms. Desktop Office and Pages were respectively 11 and 33 ms
slower on their individual runs. Mobile Office was 35 ms faster and
Pages was 33 ms slower. The six cold slow visits (2,472–4,032 ms) failed
the comparison gate. The isolated fixture recorded four principal-scoped
ticket 429s versus five previously, and three optional Request status
404s. There were 41 ticket POSTs in each test grid. No Preview or production
deployment was performed.

## Office startup dependencies on the isolated NAS

A local experiment started the destination availability GET after the
early identity response. Each slow route was sampled once. Office started
that read at 974 ms but became useful at 2,538 ms. Pages started it at
992 ms and became useful at 2,570 ms. A separate desktop Pages visit
received a 503 and timed out. The cause of the 503 was not established.
The experiment was removed before the final build. The session and
application service sources match the preceding build. There is no
additional speculative availability read or response cache.

Office home now groups its storage icon component with the two provider
marks and its blank file helper with the shared format module. These
groups exclude transitive dependencies and leave the editor and other
brand icons outside Office home. Office home went from 35 to 32 assets
(347,134 → 346,620 gzip bytes). My Day went from 55 to 53 assets
(455,898 → 455,518 gzip bytes). Both counts are checked at build time.
The standalone Office editor's HTML still references 11 scripts. Their
combined gzip size increased by 354 bytes because the format module now
includes blank file creation. The shell retained 24 assets and Studio
records retained 50.

The comparison uses the preceding direct-link hints build and the same
isolated NAS tenant with 100,000 synthetic contacts. Chromium used
HTTP/1, quality 11 Brotli, fresh signed-in contexts and blocked service
workers. The mobile profiles used 390 × 844 at DPR 2. Slow mobile added
150 ms latency and 200,000 / 93,750 bytes per second down / up, without
CPU throttling. The NAS matched 101 raw and 95 encoded responses.
Admin type checking, the build checks, the offline probe, 229 targeted
Admin tests and 73 navigation and build tests passed.

The summary and comparison now include the destination's first
availability read for Office and Pages. The field
`afterAvailabilityAndAssetsMs` measures the interval from the later of
that read's completion and the last observed Admin script or stylesheet
to useful content in the same visit. It excludes missing or invalid
observations and transfers ending after readiness. It does not establish
that every observed asset was necessary for rendering.

### Slow mobile availability and useful content

The Office medians use the test grid and two additional trials per build.
The Pages medians use only the two additional trials per build, since
the test grid also includes a Pages interaction probe. Times are in ms
from navigation start except the final interval. Medians are computed
independently for each column.

| Screen | Last asset complete | Availability start | Availability complete | Useful | Remaining interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Office | 2,346 → 2,226 | 2,216 → 2,199 | 2,459 → 2,368 | 2,472 → 2,377 | 13 → 9 |
| Pages | 2,189.5 → 2,200.5 | 2,229 → 2,237 | 2,391 → 2,394 | 2,571 → 2,577.5 | 180 → 183.5 |

Office transferred 309,719 → 308,274 bytes of scripts and styles and
issued one settings GET per first visit. The three candidate visits
took 2,367–2,388 ms, down from 2,471–2,488 ms. The format and provider
assets finished earlier, but the settings read still finished after the
last asset. Pages has a longer interval between the availability result
and the visible list or empty state. These samples are too small to
attribute all variation in API time to the bundle change.

### Navigation test grid with grouped Office dependencies

Each cell compares one journey per build, in milliseconds. Feedback
shows the candidate's first and return controls in Office, Pages and
Request, workflow and template searches in Flows and Studio selection
on return. These are local measurements. No Preview or production
deployment was performed.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 378 → 383 | 6 → 9 | 15.5 / 14.5 |
| Desktop | Pages | 480 → 449 | 6 → 10 | 38.9 / 15.6 |
| Desktop | Flows | 530 → 548 | 8 → 13 | 33.0 / 31.0 |
| Desktop | Studio via My Day | 836 → 786 | 16 → 26 | 31.6 |
| Desktop | Studio via Request | 827 → 850 | 28 → 23 | 32.9 |
| Desktop | Request | 903 → 817 | 16 → 12 | 35.0 / 15.4 |
| Mobile | Office | 350 → 375 | 8 → 10 | 17.5 / 15.1 |
| Mobile | Pages | 529 → 529 | 4 → 18 | 39.3 / 12.4 |
| Mobile | Flows | 602 → 547 | 6 → 10 | 30.0 / 32.0 |
| Mobile | Studio via My Day | 896 → 832 | 26 → 13 | 33.6 |
| Mobile | Studio via Request | 821 → 834 | 14 → 33 | 33.0 |
| Mobile | Request | 520 → 553 | 18 → 7 | 32.3 / 15.0 |
| Slow mobile | Office | 2472 → 2388 | 10 → 15 | 16.4 / 13.3 |
| Slow mobile | Pages | 2552 → 2578 | 10 → 9 | 38.2 / 13.5 |
| Slow mobile | Flows | 4032 → 4056 | 14 → 11 | 34.0 / 31.0 |
| Slow mobile | Studio via My Day | 3997 → 4062 | 20 → 17 | 33.0 |
| Slow mobile | Studio via Request | 3926 → 3992 | 29 → 23 | 38.6 |
| Slow mobile | Request | 3037 → 3038 | 23 → 14 | 38.8 / 16.4 |

All 18 returns took 7–33 ms and the 30 feedback samples took 12.4–39.3 ms.
No blank frames appeared in 3,709 navigation samples or 720 scroll
samples. Studio scroll p95 was 16.7–16.8 ms with no frame over 50 ms.
Cold desktop and ordinary mobile loads took 375–850 ms. Office was
5 ms slower on desktop and 25 ms slower on mobile in these single runs.
All six slow starts (2,388–4,062 ms) missed the two-second comparison
gate. Three optional Request example status checks returned 404 and two
realtime ticket calls returned principal-scoped 429s. The preceding
test grid recorded four such 429s. Ticket requests rose from 41 to 42 and
the same synthetic principal was used across visits, so this change in
rejections cannot be attributed to the Office grouping.

## Direct Studio, Flows and Request links on the isolated NAS

The private document can now hint the static imports of the requested
Studio page, Flows host or Request workspace after the existing successful
early identity response. This extends the Office and Pages behavior.
The build derives each list from the emitted modules, subtracts assets
already covered by the shell, and checks it against the independent ESM
graph measurement. It limits the additional files to five for Studio,
two for Flows and thirteen for Request. The Studio engine, replica and
records modules still follow their normal access checks. The Flows
iframe still mounts only for an authorized tenant. Request documentation,
other routes and nested paths receive no new hints.

The hints fetch static files at low priority. They do not run modules,
open local workspaces or start API requests. Public paths, offline mode,
Save-Data, slow 2G and 2G skip the hints. A route change before the
response suppresses them. Availability and permission checks are
unchanged. The dependencies and compressed sizes of JS and CSS stayed
identical to the preceding grouped Office build. At Brotli quality 11
the HTML grew from 2,183 to 2,405 bytes. The private shell still has 24
assets. The initial Studio page graph has 29 including the shell, while
the records view has 50. Flows host has 26 and Request home has 37.

The Admin build, type check and offline probe passed, along with 137
targeted Admin tests and 74 navigation and build tests. The isolated
NAS matched 109 raw and 100 encoded responses. The local browser ran
against the same synthetic tenant with 100,000 contacts, HTTP/1, quality
11 Brotli and service workers blocked. Mobile used 390 × 844 at DPR 2.
Slow mobile added 150 ms of latency and 200,000 / 93,750 bytes per second
down / up without CPU throttling. There was no Preview or production
deployment.

### Slow mobile route assets

Each time below is a median in milliseconds from navigation start.
Each build and route has two extra trials and the matching test grid
visit. The Studio journey returns via My Day. The first two columns
of times cover only the additional static dependencies for each route.
The last Admin asset excludes the Flows iframe. Measurements of
individual milestones are independent medians.

| Destination | First route asset starts | Last route asset ends | Last Admin asset ends | Workspace catalog starts | Useful |
| --- | ---: | ---: | ---: | ---: | ---: |
| Studio | 2,106 → 976 | 2,503 → 2,134 | 3,615 → 3,574 | 2,100 → 2,190 | 4,062 → 3,891 |
| Flows | 2,108 → 976 | 2,310 → 1,973 | 2,310 → 2,108 | 2,118 → 2,144 | 4,039 → 4,013 |
| Request | 2,089 → 975 | 2,799 → 2,720 | 2,799 → 2,720 | 2,101 → 2,218 | 3,038 → 2,901 |

All three screens started their route downloads over one second earlier.
The workspace catalog request started later in all three cases. Studio's
first records read started at 3,682 → 3,661 ms with a duration of
383 → 216 ms. That difference alone is close to the change in useful
time. The small samples and variable API timings preclude attributing
the full change in startup time to the hints.

The browser probe now reports the cold Flows iframe start, document
response end and last observed script response end on the parent
navigation clock. It records numbers only and skips retained frames on
return. The last script here is the last one visible in Resource Timing
at measurement time, excluding later background imports. The slow
test grid visit started the frame at 2,408 ms, finished the document
response at 2,573 ms and finished the observed scripts at 3,586 ms.
The dashboard was useful at 3,964 ms, another 378 ms later. Host startup
and iframe startup remain separate costs.

### Full direct-link test grid

Times are in ms for one journey per build, profile and destination.
Feedback is for the candidate's first and return controls in Office,
Pages and Request, workflow and template searches in Flows and row
selection on return in Studio.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 383 → 397 | 9 → 7 | 16.2 / 12.9 |
| Desktop | Pages | 449 → 447 | 10 → 6 | 43.1 / 15.5 |
| Desktop | Flows | 548 → 516 | 13 → 15 | 40.0 / 31.0 |
| Desktop | Studio via My Day | 786 → 909 | 26 → 27 | 31.0 |
| Desktop | Studio via Request | 850 → 806 | 23 → 15 | 33.4 |
| Desktop | Request | 817 → 738 | 12 → 26 | 39.8 / 14.4 |
| Mobile | Office | 375 → 333 | 10 → 9 | 17.0 / 14.8 |
| Mobile | Pages | 529 → 530 | 18 → 10 | 42.6 / 14.4 |
| Mobile | Flows | 547 → 497 | 10 → 17 | 32.0 / 32.0 |
| Mobile | Studio via My Day | 832 → 805 | 13 → 21 | 31.0 |
| Mobile | Studio via Request | 834 → 786 | 33 → 30 | 30.6 |
| Mobile | Request | 553 → 556 | 7 → 17 | 35.6 / 15.2 |
| Slow mobile | Office | 2388 → 2399 | 15 → 5 | 15.4 / 16.0 |
| Slow mobile | Pages | 2578 → 2553 | 9 → 5 | 32.4 / 16.8 |
| Slow mobile | Flows | 4056 → 3964 | 11 → 22 | 36.0 / 31.0 |
| Slow mobile | Studio via My Day | 4062 → 3877 | 17 → 14 | 33.5 |
| Slow mobile | Studio via Request | 3992 → 3829 | 23 → 15 | 37.9 |
| Slow mobile | Request | 3038 → 2901 | 14 → 7 | 32.8 / 17.9 |

Each of the 24 candidate cold traces (18 test grid visits and six additional
visits) contained a single entry for each hinted file for that route and
none of the other four page entries. All three Flows returns retained
the iframe. The 18 returns took 5–30 ms and all 30 feedback observations
took 12.9–43.1 ms. No blanks appeared in 3,707 navigation or 720 scroll
samples. Studio scroll p95 ranged from 16.7 to 16.8 ms without a frame
over 50 ms.

Desktop and ordinary mobile cold starts took 333–909 ms. Desktop Studio
via My Day was slower in the single test grid run (786 → 909 ms). The six
slow cold loads took 2,399–3,964 ms and still failed the comparison gate.
The test grid contained 39 ticket requests and four principal-scoped 429s
versus 42 requests and two 429s before. The same synthetic account was
used across fresh contexts. The rate window can span trials, and these
runs do not isolate the effect of the hints on rate limiting. The three
optional Request example checks still returned 404. Host swap space was
exhausted during part of the test grid, which may have affected timings.

## Flows catalog and execution code on the isolated NAS

The dashboard and workflow list now import their organization-scoped
catalog directly. The execution hooks, WebSocket client and execution
history dependencies load with the features that need them. Existing
service imports still work through re-exports. The dashboard still
warms the list, and creation still opens without waiting for a download.
The organization-specific SWR keys, requests and permission checks are
unchanged. Tests switch organizations while a read is pending, check
draft isolation and permission loss, and check that a failed create
does not issue a second POST.

An earlier trial deferred the creation dialog as well. In two slow
mobile visits, script bytes through dashboard readiness fell from
146,515 to 138,810, but the total after 1.5 seconds rose from 191,440
to 204,262 as the list loaded more shared chunks. We discarded that
variant. The isolated API exited during its subsequent test grid run.
We restarted only the test container and excluded the interrupted run.

| Flows dashboard measurement | Before | Retained build |
| --- | ---: | ---: |
| Static assets | 2 | 2 |
| Gzip bytes | 192,377 | 187,055 |
| NAS compressed bytes including CSS | 162,797 | 158,070 |
| Script bytes at readiness | 146,515 | 141,788 |
| Script bytes after another 1.5 s | 191,440 | 188,058 |

The build check caps the dashboard at 190,000 gzip bytes and checks that
the execution service stays outside its startup graph. Other measured
Admin graphs had identical sizes. SHA-256 verification covered 109 raw
and 100 encoded responses on the dedicated NAS instance.

Local Chromium used the HTTP/1 loopback adapter to the isolated NAS,
a synthetic tenant with 100,000 contacts, fresh authenticated browser
contexts and service workers blocked. Mobile used a 390 × 844 viewport
at DPR 2. Slow mobile added 150 ms latency, 200,000 B/s down and 93,750
B/s up. No CPU throttling was applied. All results here are local.
Preview and production were untouched.

Each build had two dedicated slow mobile Flows visits plus one from the
full test grid. Median milestones from navigation start in milliseconds
were as follows.

| Milestone | Before | Retained build |
| --- | ---: | ---: |
| Iframe request | 2,459 | 2,429 |
| Iframe document received | 2,621 | 2,591 |
| Last startup script received | 3,641 | 3,588 |
| Dashboard useful | 4,017 | 3,951 |
| Return from My Day | 19 | 13 |
| Workflow search visible after click | 32 | 32 |
| Template search visible after click | 31 | 31 |
| Template results ready after click | 198 | 199 |

The median cold visit improved by 66 ms. The iframe itself started 30 ms
earlier, so the bundle change cannot explain the entire difference. The
single test grid visit was 13 ms slower. The iframe still starts after the
two-second goal on this connection.

The test grid below reports one visit per build and scenario in milliseconds.
Feedback on the retained build covers first and return controls for Office,
Pages and Request, the workflow and template searches for Flows, and a
row action on return for Studio.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 397 → 486 | 7 → 14 | 14.9 / 14.8 |
| Desktop | Pages | 447 → 484 | 6 → 7 | 38.0 / 16.1 |
| Desktop | Flows | 516 → 616 | 15 → 18 | 32.0 / 31.0 |
| Desktop | Studio via My Day | 909 → 907 | 27 → 28 | 34.0 |
| Desktop | Studio via Request | 806 → 873 | 15 → 24 | 32.0 |
| Desktop | Request | 738 → 754 | 26 → 13 | 34.2 / 15.7 |
| Mobile | Office | 333 → 332 | 9 → 5 | 14.3 / 16.7 |
| Mobile | Pages | 530 → 465 | 10 → 5 | 32.4 / 14.2 |
| Mobile | Flows | 497 → 567 | 17 → 8 | 33.0 / 29.0 |
| Mobile | Studio via My Day | 805 → 804 | 21 → 14 | 31.0 |
| Mobile | Studio via Request | 786 → 871 | 30 → 20 | 32.6 |
| Mobile | Request | 556 → 550 | 17 → 10 | 35.2 / 15.5 |
| Slow mobile | Office | 2399 → 2385 | 5 → 6 | 14.9 / 15.2 |
| Slow mobile | Pages | 2553 → 2526 | 5 → 4 | 32.5 / 15.1 |
| Slow mobile | Flows | 3964 → 3977 | 22 → 18 | 36.0 / 31.0 |
| Slow mobile | Studio via My Day | 3877 → 4292 | 14 → 13 | 35.7 |
| Slow mobile | Studio via Request | 3829 → 3828 | 15 → 25 | 35.2 |
| Slow mobile | Request | 2901 → 2896 | 7 → 10 | 38.6 / 15.5 |

All 18 returns took 4–28 ms. All 30 feedback samples took 14.2–38.6 ms.
The three Flows returns reused the same document. There were no blank
frames in 3,703 navigation samples or 720 scroll samples. Studio scroll
p95 was 16.7–16.8 ms with no frame over 50 ms.

Desktop and mobile cold visits took 332–907 ms. Flows was slower in all
three individual test grid visits despite the smaller payload. On slow
mobile, Studio via My Day increased by 415 ms. The six slow mobile cold
visits took 2,385–4,292 ms and failed the comparison gate. The test grid
recorded 40 realtime ticket requests and four principal-scoped 429s,
compared with 39 and four previously. All four occurred on mobile.
The three optional Request example checks returned 404.

### Save feedback after returning from My Day

Six independent Studio checks used the synthetic save collection.
Each first rejected a local insert. The next attempt either lost a
server acknowledgement or received a server rejection. All six retained
the draft, cleared the outbox and displayed the saved value after reload.
The lost acknowledgements replayed the same mutation. The rejected edits
survived until the replacement was confirmed. None reused the original
table element on this save route. Numbers below measure visual feedback
in milliseconds, excluding server confirmation.

| Profile | Failure on retry | Initial refusal | Retry | Retry after server refusal |
| --- | --- | ---: | ---: | ---: |
| Desktop | Lost acknowledgement | 14.8 | 14.6 | — |
| Mobile | Lost acknowledgement | 14.1 | 14.8 | — |
| Slow mobile | Lost acknowledgement | 15.6 | 15.6 | — |
| Desktop | Server refusal | 14.1 | 15.3 | 14.7 |
| Mobile | Server refusal | 11.3 | 12.6 | 15.8 |
| Slow mobile | Server refusal | 15.9 | 16.6 | 13.8 |

A separate slow mobile Flows check observed the workflow name field
36.1 ms after the create click. Closing and reopening the dialog retained
the unsaved text. The check did not submit a workflow. A realtime ticket
was rate limited during this extra visit, outside the test grid.

## Switching among all five modules in one tab

The independent cold test grid repeatedly creates new authenticated browser
contexts. To measure another common pattern, the opt-in `workspace-loop`
journey opens Studio, Request, Office, Pages and Flows twice in that
order and ends in Studio. It uses one document and revisits each screen's
first normalized hash. The standard six journeys remain unchanged.

Use the existing login environment and point the runner at the local
test stack. The following example assumes the local contacts fixture.
Run the command separately for each profile. Keep those reports separate
from the independent cold test grid.

```sh
node scripts/navigation-perf/measure-navigation.mjs \
  --base http://127.0.0.1:5173 --journey workspace-loop \
  --route-studio '/studio?tenantId=18&object=contacts' \
  --route-flows '/savia-flows?tenantId=18' \
  --profile desktop --control-feedback --scroll --row-feedback \
  --check --out /tmp/savia-loop-desktop.json
node scripts/navigation-perf/summarize-runs.mjs workspace-loop \
  /tmp/savia-loop-desktop.json
```

The check applies the cold budget to the first step, the 100 ms budget
to all six returns and the 50 ms budget to the measured controls. It
checks SPA frame continuity throughout, requires request counts and fails
on a recorded ticket 429. First visits within the open document are
reported separately from cold starts and returns. Request measurements
include the 1.5 s settling interval per visit. They can omit activity
between probes. For these six runs the adapter's whole-session ticket
counts matched the browser step totals. The adapter also counted opened
WebSockets. A ticket can be cancelled before opening a socket.

### Reusing an authorized connection across several screens

The baseline narrowed a live tenant subscription after five seconds
away from Studio and expanded it again on return. In the desktop trace,
the first replacement lasted about 2.6 seconds. A later ticket was
aborted 13 ms after dispatch. The new deadline is 12 seconds from the
first reduction. Another subset of the same topics does not restart that
clock. Returning to the full set cancels the reduction. A new topic
outside the set still requires a new ticket immediately.

For up to seven additional seconds, the live socket can receive hints
for previously authorized topics with no current listener. Only active
listeners for the matching topic receive them. This applies to explicit
positive tenant IDs. The last listener leaving, a tenant or principal
change and a policy close still tear down the old connection. A retry
requests only the current topics. Initial connection timing, server
limits, ticket lifetime and authorization checks are unchanged.

Local Chromium used the same isolated NAS stack with 100,000 synthetic
contacts. Mobile emulation used 390 × 844 at DPR 2. Slow mobile added
150 ms latency, 200,000 B/s down and 93,750 B/s up. Service workers
were blocked and CPU was unthrottled. Each cell below compares one
run per build. No Preview or production environment was used.

| Profile | Ticket POSTs | Opened sockets | Cold Studio (ms) | Slowest return (ms) |
| --- | ---: | ---: | ---: | ---: |
| Desktop | 7 → 2 | 6 → 2 | 1,047 → 871 | 30 → 27 |
| Mobile | 7 → 2 | 6 → 2 | 901 → 884 | 30 → 26 |
| Slow mobile | 8 → 3 | 7 → 3 | 3,890 → 3,790 | 27 → 25 |

Across the three single-tab runs, ticket POSTs fell from 22 to seven
and opened sockets from 19 to seven. Neither build encountered a 429
in this scenario. The remaining third ticket on slow mobile appeared
when Studio added its topics after the initial sidebar subscription.
Two optional Request example checks returned 404 on desktop.

The 18 returns took 4–27 ms and the 21 feedback measurements took
13.1–42.0 ms on the new build. All three Flows returns reused the
iframe document. The Studio table was recreated on both returns in
each run. No blanks appeared in 3,061 navigation samples or 360 scroll
samples. Scroll p95 was 16.7–16.8 ms. Slow mobile still failed the
cold budget. Opening Flows for the first time within that tab took
1,694 ms, compared with 13 ms on return.

The private shell grew from 329,005 to 329,016 gzip bytes across 24
files. Verification matched 109 raw and 100 encoded NAS responses.
All 95 targeted Admin tests and 76 navigation and build tests passed,
along with Admin type checking, the build and offline checks.

### Independent cold visits on the same builds

The following table uses milliseconds. Feedback covers the first and
return controls for Office, Pages and Request, both Flows searches and
the Studio row action on return.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 486 → 417 | 14 → 6 | 15.7 / 14.2 |
| Desktop | Pages | 484 → 501 | 7 → 5 | 32.4 / 15.3 |
| Desktop | Flows | 616 → 531 | 18 → 18 | 32.0 / 31.0 |
| Desktop | Studio via My Day | 907 → 850 | 28 → 29 | 30.7 |
| Desktop | Studio via Request | 873 → 786 | 24 → 21 | 35.3 |
| Desktop | Request | 754 → 994 | 13 → 13 | 37.0 / 15.9 |
| Mobile | Office | 332 → 383 | 5 → 5 | 16.6 / 13.6 |
| Mobile | Pages | 465 → 548 | 5 → 5 | 36.7 / 16.0 |
| Mobile | Flows | 567 → 848 | 8 → 23 | 31.0 / 31.0 |
| Mobile | Studio via My Day | 804 → 856 | 14 → 13 | 32.3 |
| Mobile | Studio via Request | 871 → 756 | 20 → 23 | 36.9 |
| Mobile | Request | 550 → 556 | 10 → 7 | 40.0 / 15.6 |
| Slow mobile | Office | 2385 → 2404 | 6 → 6 | 17.0 / 17.4 |
| Slow mobile | Pages | 2526 → 2567 | 4 → 10 | 35.2 / 12.8 |
| Slow mobile | Flows | 3977 → 3952 | 18 → 16 | 36.0 / 27.0 |
| Slow mobile | Studio via My Day | 4292 → 3823 | 13 → 17 | 39.8 |
| Slow mobile | Studio via Request | 3828 → 3875 | 25 → 23 | 36.0 |
| Slow mobile | Request | 2896 → 2900 | 10 → 18 | 34.6 / 15.1 |

The 18 independent returns took 5–29 ms. The 30 feedback samples took
12.8–40.0 ms. No blank frames appeared in 3,702 navigation samples or
720 scroll samples. Scroll p95 was 16.7–16.8 ms. Cold desktop and
ordinary mobile visits took 383–994 ms. Desktop Request increased by
240 ms and mobile Flows by 281 ms in these single visits. The six slow
mobile cold starts took 2,404–3,952 ms and failed the comparison gate.
Three optional Request example checks returned 404.

The server-side adapter recorded 40 ticket requests and four principal
429s before, then 42 requests and six principal 429s after. Each context
started its own connections under the same synthetic principal. A
longer reduction delay cannot preserve sockets across fresh contexts.
The results do not establish a reduction in throttling under repeated
cold starts. Rate limits were unchanged.

### Ticket responses across navigation boundaries

The per-step capture recorded only 41 requests and five 429s on the
new build. In the mobile Studio trace a ticket started just before
navigation to My Day and returned 429 after the transition began.
Neither step owned the full request. A new separate `journeyTickets`
counter follows same-origin ticket POSTs from before the cold visit
through the last control probe. It counts requests at dispatch and
429s on response, including those crossing step boundaries. It stores
no URL, credential or topic. This counter overlaps the per-step
`realtimeTickets` and must never be added to it. Summaries count only
runs that provided each metric. Older reports remain comparable.

Three additional single-tab runs verified the new counter against the
adapter. Both recorded two tickets on desktop, two on mobile and three
on slow mobile, with no 429s. The slow cold start still failed. A unit
test covers a 429 arriving in a later step and verifies that unrelated
origins and query values are excluded. The final navigation and build
test suite passed 78 tests.

## Starting the private shell download before blocking CSS

The built HTML previously ran the private shell hint script immediately
after the main stylesheet. A classic inline script at that position
waits for the stylesheet. On the isolated NAS with slow mobile emulation,
the median start of the private app script across the six cold routes was
627.5 ms from navigation start. The early session import already ran
near the start of the document.

The build now emits the low-priority private hints just after the viewport
metadata and before the stylesheet. Session startup remains first. The
route-specific script registers its listener there as well, so a quick
identity response cannot arrive while it waits for CSS. It still only
requests the selected route's static files after the session reports a
successful identity response. Public, offline and data-saver behavior,
authorization, tenant selection, and when styles are applied are unchanged.
None of the measured module graphs changed size. The private shell still
has 24 assets and 329,016 gzip bytes.

A preliminary variant prepended both hint scripts to the entire head.
That pushed the character encoding declaration to byte offset 3,602.
The retained build keeps it at offset 507. A build check requires the
declaration within the first 1,024 bytes and both scripts between the
refresh import and the first blocking stylesheet. A regression test
checks metadata placement. The preliminary build's measurements are
excluded from the comparisons below.

### Controlled local checks

The synthetic identity diagnostic used three fresh Chromium contexts
per build and route over local HTTP/1 with Brotli quality 11 and slow
mobile emulation. A separate public invalid form check observed no
private startup. Times are medians from navigation start in milliseconds.

| Milestone | Before | After |
| --- | ---: | ---: |
| Session refresh starts | 560 | 590 |
| Identity request starts | 726 | 819 |
| Private styles received | 820 | 527 |
| Shell evaluates | 2,104 | 1,970 |
| Local session lease ready | 2,119 | 1,984 |
| Public invalid form alert | 1,468 | 1,464 |

The earlier downloads competed with the session requests. Identity
started later but still finished in time for the shell. In a separate
two-run diagnostic, explicitly raising the priority of session hints
still put identity at 832–833 ms. Delaying only the shell styles moved
identity to 710–713 ms but pushed shell evaluation back to 2,089–2,107
ms. Neither experiment was retained.

### Local browser against the dedicated NAS

The authenticated checks used the synthetic tenant with 100,000 contacts,
fresh contexts, blocked service workers and the HTTP/1 loopback adapter.
Mobile used 390 × 844 at DPR 2. Slow mobile added 150 ms latency, 200,000
B/s download and 93,750 B/s upload without CPU throttling. No Preview
or production changes were made. The test stack matched 109 raw and 100
encoded response hashes.

Office and Pages each had two focused visits and one test grid visit per
build. The table shows their slow mobile medians in milliseconds from
navigation start. Return time is measured from the SPA navigation back
to the first normalized URL.

| Milestone | Office before → after | Pages before → after |
| --- | ---: | ---: |
| Private app script requested | 630 → 169 | 626 → 171 |
| Session refresh starts | 556 → 606 | 547 → 603 |
| Identity starts | 720 → 830 | 710 → 839 |
| Private app script received | 2,182 → 2,012 | 2,185 → 2,036 |
| Workspace options requested | 2,212 → 2,042 | 2,219 → 2,068 |
| Last observed Admin asset received | 2,212 → 2,136 | 2,185 → 2,056 |
| First useful content | 2,404 → 2,252 | 2,567 → 2,411 |
| Return | 6 → 7 | 10 → 6 |

All three retained-build cold visits were faster than any baseline
visit for each of these two routes. Neither met the two-second cold
target. Their workspace option requests still started after that point.

The test grid below reports a single run per scenario and build in
milliseconds. Feedback on the retained build covers the first and
return controls for Office, Pages and Request, the workflow and
template searches for Flows, and a row action on return for Studio.

| Profile | Destination | Cold | Return | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 417 → 416 | 6 → 7 | 13.0 / 15.6 |
| Desktop | Pages | 501 → 430 | 5 → 8 | 39.9 / 11.6 |
| Desktop | Flows | 531 → 553 | 18 → 13 | 52.0 / 25.0 |
| Desktop | Studio via My Day | 850 → 853 | 29 → 45 | 65.6 |
| Desktop | Studio via Request | 786 → 828 | 21 → 18 | 38.6 |
| Desktop | Request | 994 → 787 | 13 → 12 | 34.0 / 16.5 |
| Mobile | Office | 383 → 382 | 5 → 5 | 16.1 / 15.0 |
| Mobile | Pages | 548 → 448 | 5 → 4 | 34.4 / 15.7 |
| Mobile | Flows | 848 → 577 | 23 → 8 | 32.0 / 29.0 |
| Mobile | Studio via My Day | 856 → 783 | 13 → 13 | 34.1 |
| Mobile | Studio via Request | 756 → 824 | 23 → 18 | 36.1 |
| Mobile | Request | 556 → 604 | 7 → 8 | 37.4 / 15.6 |
| Slow mobile | Office | 2404 → 2263 | 6 → 6 | 14.7 / 13.9 |
| Slow mobile | Pages | 2567 → 2396 | 10 → 4 | 37.1 / 16.4 |
| Slow mobile | Flows | 3952 → 3843 | 16 → 19 | 35.0 / 28.0 |
| Slow mobile | Studio via My Day | 3823 → 3711 | 17 → 14 | 37.4 |
| Slow mobile | Studio via Request | 3875 → 3706 | 23 → 15 | 34.9 |
| Slow mobile | Request | 2900 → 2751 | 18 → 7 | 33.0 / 13.5 |

The cold test grid had six improvements on slow mobile, ranging from 109
to 171 ms. All six still exceeded two seconds. Across these routes the
median private script request moved from 627.5 to 172 ms, receipt from
2,166 to 2,014 ms and workspace options from 2,199 to 2,044 ms. Identity
started later at 828.5 ms versus 713 ms. The Flows iframe started at
2,309 ms, before spending another 1,162 ms receiving the document and
startup scripts.

Desktop and ordinary mobile cold times ranged from 382 to 853 ms. Changes
on these connections were mixed. All 18 returns took 4–45 ms, and all
three Flows returns retained the iframe document. No blank frames appeared
in 3,706 navigation or 720 scroll samples. Studio scroll p95 ranged from
16.7 to 16.8 ms without a frame over 50 ms. All 22 candidate cold traces
including focused visits contained one request for each selected route
hint and none of the other four entry scripts.

Two of the 30 feedback observations missed 50 ms, both on desktop.
The workflow search appeared at 52 ms. A Studio row selection after
My Day took 65.6 ms, including 4.2 ms for event delivery. The comparison
gate failed for those clicks and the six slow cold starts. The earlier
discarded HTML variant also recorded one 50.3 ms Studio row selection.

The adapter counted 42 realtime tickets and six principal-scoped 429s
before, compared with 41 and three after. The new whole-journey browser
counter agreed with the adapter in each profile. Counting individual
steps alone missed one desktop ticket and its 429. The rate window can
span contexts, so the change in rejections cannot be attributed to the
HTML order. Three optional Request example checks still returned 404.

Three additional desktop visits per affected route produced 36–38 ms
for workflow search and 28–30 ms for template search. Each Studio visit
measured five row selections. The first took 39.3–44.7 ms and the next
four took 11.9–15.8 ms. All 21 follow-up observations passed. No ticket
429 appeared in these extra visits. The two original misses remain in
the test grid. The first Studio selection consistently took longer than
later clicks and deserves further investigation.

All 92 targeted Admin tests and 78 navigation and build tests passed.
Admin type checking, production asset generation, offline first-use
checks and formatting checks on the changed code also passed.

## First selection after returning to Studio

Local Chromium returned from My Day to the 100,000-contact Studio
collection on the isolated NAS. Each visit included a 120-frame scroll
and five selections of the first visible row, clearing it between
clicks. The timer ends at the animation frame that observes a checked
box. It does not measure physical display latency.

One experiment kept an empty, hidden bulk toolbar mounted. The browser
confirmed that the same element was reused and its buttons were removed
when the selection cleared. Three visits per profile produced these
first-click medians in milliseconds.

| Profile | Original | Hidden toolbar |
| --- | ---: | ---: |
| Desktop | 48.7 | 34.9 |
| Mobile | 36.1 | 32.6 |
| Slow mobile | 45.4 | 31.4 |

Build and test activity overlapped the original measurements. A second
desktop check alternated the original and experimental builds three
times without that load. The first clicks took 29.3, 31.0 and 32.3 ms
on the original and 31.5, 31.5 and 34.4 ms on the experiment. All 24
subsequent selections took at most 16.9 ms. The apparent benefit did
not repeat, so the original toolbar was restored. Both reporting tools
retain the separate first-click measurements and the strict 50 ms gate.

### Local NAS verification after restoring the toolbar

Both columns use the same application build. The first is the previous
private-shell run and the second is a fresh run on the isolated NAS.
This comparison measures variability. The restored build matched all
109 raw and 100 encoded response hashes. Chromium used fresh sessions,
blocked service workers and the authenticated HTTP/1 adapter. The mobile
viewport was 390 × 844 at DPR 2. Slow mobile added 150 ms latency and
200,000 B/s down, 93,750 B/s up, with no CPU throttling. No Preview or
production deployment was performed.

Times are in milliseconds. Feedback is from the fresh run. Office,
Pages and Request show first and return clicks, Flows shows workflow
and template search, and Studio shows one row selection on return.

| Profile | Journey | Cold previous → repeat | Return previous → repeat | Feedback |
| --- | --- | ---: | ---: | ---: |
| Desktop | Office | 416 → 365 | 7 → 6 | 14.1 / 16.1 |
| Desktop | Pages | 430 → 562 | 8 → 5 | 32.2 / 16.4 |
| Desktop | Flows | 553 → 564 | 13 → 16 | 28.0 / 27.0 |
| Desktop | Studio via My Day | 853 → 855 | 45 → 15 | 35.4 |
| Desktop | Studio via Request | 828 → 868 | 18 → 24 | 31.2 |
| Desktop | Request | 787 → 1019 | 12 → 13 | 32.7 / 15.9 |
| Mobile | Office | 382 → 563 | 5 → 9 | 16.4 / 11.0 |
| Mobile | Pages | 448 → 416 | 4 → 8 | 39.7 / 14.8 |
| Mobile | Flows | 577 → 515 | 8 → 17 | 28.0 / 31.0 |
| Mobile | Studio via My Day | 783 → 874 | 13 → 16 | 35.2 |
| Mobile | Studio via Request | 824 → 851 | 18 → 25 | 32.0 |
| Mobile | Request | 604 → 616 | 8 → 13 | 36.0 / 14.9 |
| Slow mobile | Office | 2263 → 2252 | 6 → 5 | 17.0 / 15.1 |
| Slow mobile | Pages | 2396 → 2419 | 4 → 7 | 31.8 / 15.2 |
| Slow mobile | Flows | 3843 → 3911 | 19 → 9 | 31.0 / 32.0 |
| Slow mobile | Studio via My Day | 3711 → 3709 | 14 → 14 | 30.6 |
| Slow mobile | Studio via Request | 3706 → 3812 | 15 → 22 | 30.5 |
| Slow mobile | Request | 2751 → 2674 | 7 → 8 | 37.1 / 15.8 |

All 18 returns took 5–25 ms. All 30 feedback observations took
11–39.7 ms. No blanks appeared in 3,707 navigation samples or 720
scroll frames. Studio scroll p95 was 16.7–16.8 ms. The comparison
still failed on all six slow mobile cold starts. The earlier two
feedback misses remain part of the evidence.

On slow mobile, each Studio cold visit transferred 413,641 bytes
across 44 JavaScript resources. Their encoded files totaled 400,441
bytes, about two seconds of payload alone at the configured rate.
Flows started its embedded document at 2,362 ms and its scripts
finished at 3,525 ms. Both the host startup and the embedded load
contribute to its 3,911 ms result.

The adapter saw 42 realtime ticket requests and three HTTP 429
responses. The browser journey counters captured 41 and two, missing
one mobile rejection. Use the adapter totals for this run. Three
optional Request example status checks also returned 404. All 79
navigation and build tests passed.

## Reconnecting after a principal rate limit

When the API explicitly returns a principal-scoped `REALTIME_LIMIT`
with a future retry deadline, an uninterrupted subscription now schedules
its retry after 60 seconds plus up to five seconds of jitter. Previously
the extra delay could approach another minute. The client checks the
latest room and principal deadlines again before sending. A later
deadline still wins. Room limits and responses without a usable deadline
retain the wider backoff. No quotas, authentication rules, tenant
boundaries or topic permissions changed.

With a fixed random sample of 0.9, the 60-second case retries after
64.5 seconds instead of 114 seconds. A 90-second deadline holds the
request until 90 seconds. Tests with the same random sample verify the
114-second schedule for room limits and missing deadlines.

### Isolated recovery check

In a separate desktop Chromium run, the test intercepted the first
personal ticket request on the authenticated Office journey and supplied
an HTTP 429 with principal scope and a 60-second Retry-After. The next
personal request reached the isolated NAS after 61,564 ms. The real API
returned 201 and the browser received a frame on the principal socket.
The injected rejection is excluded from the ordinary navigation test grid.
The private shell grew by 17 gzip bytes without adding requests.

### Accounting for the login page

Login opens a separate browser context before the timed journey. Its
landing page can start a subscription while the runner copies cookies.
The report now records `loginTickets` across login attempts and keeps
`journeyTickets` scoped to each measured context through teardown.
Each counter records browser attempts, HTTP 429 responses and
`noResponse` for requests with no observed response. A canceled attempt
may or may not have reached the server. Compare against the adapter log
before treating it as received. The summary omits the unanswered count
when a contributing ticket counter lacks valid response coverage.

### Navigation with normal API responses

Local Chromium ran against the isolated NAS with 100,000 synthetic
contacts, blocked service workers and the same HTTP/1 loopback adapter.
Mobile emulated 390 × 844 at DPR 2. Slow mobile added 150 ms of latency
and throughput limits of 200,000 B/s down and 93,750 B/s up. Asset
hashes matched for 109 raw and 100 encoded responses. No Preview or
production instance was changed.

Each build ran once per journey and profile. The new retry timer is
longer than the individual journeys. These runs check for regressions,
not recovery time. Host load and rate windows varied across trials.
Times are in milliseconds. Feedback on the new build shows first and
return clicks for Office, Pages and Request, both searches for Flows
and a selection after returning to Studio.

| Profile | Journey | Cold before → after | Return before → after | Feedback |
| --- | --- | ---: | ---: | ---: |
| desktop | Office | 332 → 335 | 6 → 6 | 15.1 / 15.2 |
| desktop | Pages | 464 → 497 | 6 → 6 | 33.5 / 15.6 |
| desktop | Flows | 533 → 1249 | 19 → 9 | 32.0 / 31.0 |
| desktop | Studio via My Day | 898 → 921 | 14 → 15 | 32.2 |
| desktop | Studio via Request | 854 → 855 | 18 → 24 | 31.0 |
| desktop | Request | 885 → 753 | 19 → 21 | 33.8 / 16.3 |
| mobile | Office | 462 → 331 | 8 → 8 | 16.6 / 15.5 |
| mobile | Pages | 445 → 447 | 9 → 8 | 28.4 / 13.6 |
| mobile | Flows | 566 → 547 | 8 → 16 | 30.0 / 33.0 |
| mobile | Studio via My Day | 872 → 836 | 24 → 23 | 34.0 |
| mobile | Studio via Request | 817 → 819 | 23 → 24 | 30.1 |
| mobile | Request | 518 → 552 | 6 → 7 | 38.7 / 15.9 |
| slow-mobile | Office | 2238 → 2246 | 5 → 6 | 5.2 / 15.3 |
| slow-mobile | Pages | 2424 → 2362 | 5 → 5 | 37.0 / 16.3 |
| slow-mobile | Flows | 3854 → 3853 | 10 → 6 | 34.0 / 31.0 |
| slow-mobile | Studio via My Day | 3721 → 3691 | 43 → 30 | 35.0 |
| slow-mobile | Studio via Request | 3690 → 3685 | 25 → 19 | 31.8 |
| slow-mobile | Request | 2750 → 2722 | 12 → 9 | 34.5 / 17.0 |

All 18 returns took 5–30 ms and the 30 feedback observations took
5.2–38.7 ms. There were no blank samples in 3,703 navigation frames
or 720 Studio scroll frames. The six scroll p95 values were 16.7–16.8 ms.
All six slow mobile starts still exceeded two seconds.

The adapter recorded 42 tickets and five principal rejections before,
then 40 and four after. The latter matched the journey counters in
each profile. The slow mobile browser saw no response to one journey
attempt. Each login also started one request without an observed
response. These trials cannot establish a reduction in rejection rate.
Three optional Request example status checks returned 404.

Desktop Flows took 716 ms longer in the repeat. The workspace options
request took 818 ms instead of 105 ms, all before the first byte. The
embedded document started two milliseconds after that response in
both runs. The measurements do not isolate network, API and database
time within the wait.
Three extra desktop visits took 647, 581 and 514 ms, with workspace
options taking 114, 65 and 80 ms respectively. All three passed.

All 49 focused realtime tests and 80 navigation and build tests passed.
Admin type checking, production asset generation, offline first-use
checks and formatting checks on the changed code also passed.

## Indexed workspace option availability

`GET /v1/workspace-options` previously joined every active commercial
tenant before filtering by membership or platform role. The optional
tenant predicate also forced a scan for a single tenant. The member
query now uses an inner join on active membership. Only platform
administrators retain the outer join. Scoped requests bind the tenant
ID directly. The unscoped platform view still enumerates all eligible
tenants by design. The API continues to check the active principal,
tenant, enabled roles and option rules in the same D1 batch.

### Local D1 regression

The route test adds 2,000 unrelated commercial tenants to the migrated
test database. These are separate from the NAS contact records. The
numbers below are the sum of D1 `meta.rows_read` across both statements
in the availability batch, with the same default settings in both runs.

| Access | Before | After |
| --- | ---: | ---: |
| Member without an explicit tenant | 4,014 | 11 |
| Member requesting own tenant | 2,013 | 11 |
| Member requesting another tenant | 2,013 | 10 |
| Platform administrator requesting one tenant | 2,013 | 11 |

The test requires fewer than 50 rows for bounded reads. It also checks
that other tenants are unavailable to members, inactive memberships and
tenants grant no scoped access, and an unscoped platform administrator
can still see the added tenants. No schema migration is required.

### Local browser and isolated NAS

The application assets stayed unchanged. Three focused desktop Flows
visits per build measured workspace options at 97, 61 and 98 ms before,
then 88, 136 and 83 ms after. Time to useful content was 701, 601 and
583 ms before, then 776, 886 and 617 ms after. The first repeat had
a 64 ms workflow search. The other five searches stayed below 50 ms.
These samples do not establish an end-to-end speedup. The NAS workload
uses a small number of tenants with 100,000 contacts in one collection.

After restarting the isolated stack, the first login attempt and its
retry received HTTP 503 before the local auth service was ready. That
incomplete run is separate from the three authenticated visits. During
the second completed visit the temporary adapter stopped mid-message
after writing the report. The complete timings above include that run.

### Full local navigation comparison

The previous run used the same browser bundle and fixture on the same
isolated NAS. Both runs used fresh Chromium contexts with service
workers blocked, an HTTP/1 loopback adapter, 390 × 844 mobile viewport
at DPR 2 and no CPU throttling. Slow mobile added 150 ms of latency
and 200,000 B/s down and 93,750 B/s up. No Preview or production
changes were made.

Each cell compares one observation per build in milliseconds. Feedback
on the updated API is the first and return click for Office, Pages and
Request, workflow and template search for Flows, and row selection
after returning to Studio. The comparison includes all trials in the
test grid, independent of the focused Flows checks.

| Profile | Journey | Cold before → after | Return before → after | Feedback |
| --- | --- | ---: | ---: | ---: |
| desktop | Office | 335 → 838 | 6 → 7 | 12.6 / 14.4 |
| desktop | Pages | 497 → 900 | 6 → 6 | 33.0 / 16.4 |
| desktop | Flows | 1249 → 583 | 9 → 21 | 31.0 / 31.0 |
| desktop | Studio via My Day | 921 → 1452 | 15 → 26 | 37.7 |
| desktop | Studio via Request | 855 → 905 | 24 → 19 | 37.3 |
| desktop | Request | 753 → 752 | 21 → 14 | 32.6 / 13.6 |
| mobile | Office | 331 → 466 | 8 → 6 | 16.4 / 15.2 |
| mobile | Pages | 447 → 463 | 8 → 5 | 33.7 / 15.0 |
| mobile | Flows | 547 → 547 | 16 → 6 | 33.0 / 31.0 |
| mobile | Studio via My Day | 836 → 836 | 23 → 13 | 27.9 |
| mobile | Studio via Request | 819 → 906 | 24 → 24 | 41.0 |
| mobile | Request | 552 → 838 | 7 → 7 | 36.8 / 14.7 |
| slow-mobile | Office | 2246 → 2273 | 6 → 5 | 15.0 / 16.5 |
| slow-mobile | Pages | 2362 → 2387 | 5 → 5 | 38.8 / 15.7 |
| slow-mobile | Flows | 3853 → 3818 | 6 → 9 | 37.0 / 29.0 |
| slow-mobile | Studio via My Day | 3691 → 3755 | 30 → 33 | 44.0 |
| slow-mobile | Studio via Request | 3685 → 3805 | 19 → 14 | 34.4 |
| slow-mobile | Request | 2722 → 2828 | 9 → 7 | 36.8 / 12.8 |

Median workspace option durations were 74 → 119.5 ms on desktop,
103.5 → 87.5 ms on mobile and 168.5 → 175.5 ms on slow mobile. The
database savings are measurable with a large tenant population. The
browser measurements vary in both directions. The six slow mobile
cold starts still failed the two-second gate. All 18 returns took 5–33 ms
and all 30 feedback samples in this test grid took 12.6–44 ms. No blank
frames appeared in 3,720 navigation samples or 720 scroll frames.
Studio scroll p95 ranged from 16.7 to 16.8 ms.

The adapter logged 41 realtime ticket requests including a slow mobile
login request aborted before the first journey. The measured journeys
recorded 40 attempts and four HTTP 429 responses. Three optional Request
example checks returned 404. The workspace options and tenant host
guard suites passed all 44 tests.

## Fewer private startup files across all five modules

The session hooks now share one script with the React Admin contexts and
extension contracts they already import. All use the same non-recursive
group. The query library stays in a separate script. The first experiment
assigned the same label to two different splitting rules, which emitted
two different hashes and saved only one request overall. It did not go
to the NAS. The new Vite fixture checks the actual output for a single
script. The production build requires exactly one session, query and app
script in private startup and none in any of the six public entry graphs.

The final local Vite build reused the embedded Flows assets just built
for the first experiment. The embedded document matched the previous
build. Package verification, 25 focused build tests and offline first use
of translations, validation, installation steps and filters passed.

| Static dependency graph | Requests before → after | Gzip bytes before → after |
| --- | ---: | ---: |
| Boot | 8 → 8 | 166,929 → 166,891 |
| Public routes combined | 34 → 34 | 275,716 → 275,683 |
| Early refresh | 4 → 4 | 9,109 → 9,109 |
| Private shell | 24 → 22 | 329,033 → 328,152 |
| Office | 32 → 30 | 346,653 → 345,776 |
| Pages | 29 → 27 | 347,901 → 346,972 |
| Studio records | 50 → 48 | 500,373 → 499,361 |
| Request | 37 → 35 | 350,024 → 349,092 |
| Flows host | 26 → 24 | 333,809 → 332,912 |
| Embedded Flows dashboard | 2 → 2 | 187,055 → 187,055 |
| My Day | 53 → 51 | 455,549 → 454,561 |

### Isolated NAS comparison

The private shell fell from 282,964 to 282,059 bytes with the local
quality 11 Brotli fixture. The browser used the same backend and
synthetic tenant with 100,000 contacts as the previous run. The served
bytes matched 107 raw and 98 encoded asset hashes. Chromium ran locally
with fresh contexts, blocked service workers and the HTTP/1 loopback
adapter. Mobile used 390 × 844 at DPR 2. Slow mobile added 150 ms
latency, 200,000 B/s download and 93,750 B/s upload with no CPU limit.
Preview and production were unchanged.

Times are in milliseconds, one observation per build and scenario.
Feedback on the new build is the first and return click for Office,
Pages and Request, workflow and template search for Flows, and the
first row selection on return for Studio.

| Profile | Journey | Cold before → after | Return before → after | Feedback |
| --- | --- | ---: | ---: | ---: |
| desktop | Office | 838 → 387 | 7 → 10 | 11.5 / 15.9 |
| desktop | Pages | 900 → 515 | 6 → 8 | 34.6 / 16.5 |
| desktop | Flows | 583 → 549 | 21 → 22 | 34.0 / 28.0 |
| desktop | Studio via My Day | 1452 → 1368 | 26 → 16 | 38.0 |
| desktop | Studio via Request | 905 → 939 | 19 → 25 | 29.2 |
| desktop | Request | 752 → 791 | 14 → 13 | 37.7 / 15.8 |
| mobile | Office | 466 → 462 | 6 → 6 | 16.4 / 15.6 |
| mobile | Pages | 463 → 647 | 5 → 4 | 34.2 / 14.8 |
| mobile | Flows | 547 → 657 | 6 → 8 | 30.0 / 31.0 |
| mobile | Studio via My Day | 836 → 1045 | 13 → 23 | 31.0 |
| mobile | Studio via Request | 906 → 936 | 24 → 20 | 33.1 |
| mobile | Request | 838 → 739 | 7 → 6 | 37.1 / 15.5 |
| slow-mobile | Office | 2273 → 2212 | 5 → 6 | 16.1 / 15.1 |
| slow-mobile | Pages | 2387 → 2395 | 5 → 4 | 32.2 / 15.0 |
| slow-mobile | Flows | 3818 → 3811 | 9 → 20 | 36.0 / 30.0 |
| slow-mobile | Studio via My Day | 3755 → 3825 | 33 → 23 | 35.0 |
| slow-mobile | Studio via Request | 3805 → 3994 | 14 → 24 | 38.1 |
| slow-mobile | Request | 2828 → 2783 | 7 → 7 | 33.7 / 15.4 |

All 18 fresh visits dropped both separate scripts and requested the new
session script once. All returns took 4–25 ms. The 30 feedback samples
took 11.5–38.1 ms. No blank samples appeared across 3,711 navigation
frames and 720 scroll frames. Studio scroll p95 was 16.7–16.8 ms.

The median cold load across six journeys changed from 869 to 670 ms
on desktop, 691.5 to 698 ms on mobile and 3,291.5 to 3,297 ms on slow
mobile. The layout of the downloads changed more than total load time.
In slow mobile the session script finished at a median 1,412.5 ms,
down from 1,742.5 ms. The main app script finished at 2,015.5 ms and
workspace option reads started at 2,052 ms, compared with 1,999.5 and
2,053 ms before. Identity completed at 1,125 ms. All six slow cold
loads missed the two-second target. The reduction in requests and bytes
is reproducible. These samples do not establish a general speedup.

The local API process exited during the first mobile attempt and the
isolated container restarted automatically. That report is preserved
separately. The table uses a fresh mobile run after the authentication
endpoint responded again. Host load and the restart affect comparability.
The adapter recorded 42 ticket attempts and one HTTP 429 in the completed
test grid. Three optional Request example status checks returned 404.
All 80 navigation and build tests passed.

## Office availability during direct startup

The initial Office settings check now overlaps the private application
download on same-origin direct visits to `#/office-suite`. Only a
successful early identity response with a readable verification scope
can start it. The server still authorizes the current host request.
Only a matching online renewal can hand the completed boolean to the
provider. The page still requires successful authentication and enabled
Office access before mounting or reading any document.

The read is single-use and expires after five seconds. It is skipped for
other routes, callback or share parameters, explicit tenant overrides,
offline mode and Save-Data. Navigation, logout, a principal or tenant
change, identity invalidation and a settings change invalidate the result.
A late response, failed read or malformed value leaves the normal
provider check in charge. Explicit tenant settings reads and subsequent
refreshes never consume the initial flag.

The first experiment rejected any document query string, which also
excluded the navigation runner's unique cold URL. Its three Office
settings reads started at 2,119, 2,070 and 2,047 ms. Accepting ordinary
query parameters moved the read earlier. The next three checks started
at 1,118, 1,138 and 1,159 ms, but the existing loading boundary still
took 107–123 ms after the final asset to show the controls. The final
build uses the shared `withLoading` wrapper for the Office module. It
keeps the route placeholder visible until the import resolves.

The navigation summary and comparison now report
`availabilityWaitAfterAssetsMs` for Office and Pages. It measures the
interval from the last observed Admin asset to the end of the first
availability request, floored at zero. Missing timings are excluded.

In three cold trials per version on the isolated NAS, slow mobile
Office reached its first usable control in 2,309, 2,212 and 2,212 ms
before and 2,114, 2,126 and 2,186 ms after. The median improved by
86 ms. The median settings wait after assets dropped from 156 ms to
zero. All six runs requested settings once and had zero blank samples.
The last asset still finished at 2,081–2,117 ms in the new trials,
already beyond the two-second budget.

These are local Chromium measurements over a loopback HTTP/1 connection
to the separate NAS instance with 100,000 synthetic contacts. Slow
mobile uses a 390 × 844 viewport at device scale 2, 150 ms latency,
200,000 bytes/s down and 93,750 bytes/s up. The full test grid below
has one journey per profile and version. Its Office comparison uses
one of the three baseline trials and an additional new trial. Timing
is in milliseconds. Feedback covers the first and returning controls
where available, Studio row selection and the two Flows searches.

| Profile     | Journey            | Cold before → after | Return before → after |     Feedback |
| ----------- | ------------------ | ------------------: | --------------------: | -----------: |
| desktop     | Office             |           387 → 446 |                10 → 9 |  13.8 / 14.4 |
| desktop     | Pages              |           515 → 590 |                 8 → 8 |  44.4 / 14.3 |
| desktop     | Flows              |          549 → 1088 |               22 → 12 |  64.0 / 23.0 |
| desktop     | Studio via My Day  |         1368 → 1573 |               16 → 36 |         46.9 |
| desktop     | Studio via Request |           939 → 973 |               25 → 53 |         61.7 |
| desktop     | Request            |           791 → 864 |               13 → 20 |  36.7 / 13.7 |
| mobile      | Office             |           462 → 462 |                6 → 12 |  11.5 / 13.4 |
| mobile      | Pages              |           647 → 510 |                4 → 15 |  40.8 / 13.9 |
| mobile      | Flows              |           657 → 677 |                8 → 19 |  44.0 / 21.0 |
| mobile      | Studio via My Day  |          1045 → 908 |               23 → 46 |         66.3 |
| mobile      | Studio via Request |           936 → 933 |               20 → 46 |         66.4 |
| mobile      | Request            |           739 → 690 |                6 → 19 |  35.3 / 13.2 |
| slow-mobile | Office             |         2212 → 2134 |                6 → 16 |  11.7 / 12.8 |
| slow-mobile | Pages              |         2395 → 2453 |                4 → 11 |  83.0 / 10.4 |
| slow-mobile | Flows              |         3811 → 3923 |               20 → 18 | 131.0 / 28.0 |
| slow-mobile | Studio via My Day  |         3825 → 3908 |               23 → 51 |         74.6 |
| slow-mobile | Studio via Request |         3994 → 3911 |               24 → 46 |         47.5 |
| slow-mobile | Request            |         2783 → 2874 |                7 → 29 |  54.7 / 11.7 |

The full test grid recorded one Office settings request per direct visit.
All 12 desktop and mobile starts passed. All six slow mobile starts
missed the target. Returns took 8–53 ms. No blank samples appeared in
3,800 navigation frames or 720 scroll frames. Studio scroll p95 was
16.7–16.8 ms. Eight of 30 feedback samples missed 50 ms, up from zero
in the baseline. The slowest was Flows workflow search at 131 ms.
These misses span several routes. This run cannot establish a cause
or a general improvement. The comparison gate failed and remains
enabled. The adapter recorded 45 ticket attempts with one HTTP 429.
Three optional Request example status checks returned HTTP 404.

The private shell stayed at 22 assets and added 576 gzip bytes. The
local Admin build reused the unchanged embedded Flows build. Build
verification, the offline first-use check, 179 application tests and
80 navigation and build tests passed. No Preview or production
deployment or measurement was performed.

## Workflow search with a populated catalog

The Flows route check measures the time from the dashboard click to a
visible input. It cannot tell whether typing stays responsive. The NAS
fixture has 100,000 contacts but no general workflows. A separate local
Chromium probe populated the empty general workflow response in memory
after the protected bridge returned success. It generated 100,000
reverse-ordered jobs named Job 099999 through Job 000000 with alternating
manual and scheduled triggers. This isolates browser work. It excludes
the cost of fetching or decoding 100,000 workflows from the server.

When a query changed from page two, pagination reset before the deferred
query caught up. React built 12 cards for the previous query on page one
and immediately replaced them. The input now updates synchronously and
the search and pagination reset commit together in a transition. Stable
callbacks and memoized cards and native catalog avoid rendering unchanged
results on the input update. Authorization and source records are never
part of the transition.

The regression test starts on page two, finds Job 099999 across all
100,000 workflows, clears the search and checks pagination, trigger
counts and focus. Date formatting ran 13 times for a single match
before the change and once afterwards. The test also checks that
the native catalog receives only the new query.

The extra probe pressed A and then Backspace on the first page. It
recorded the first animation frame after each input event and the first
frame when the results region stopped reporting busy. Values below
are medians across three fresh slow mobile journeys per build in ms.
The populated trials required 12 visible cards before typing. The
empty trials used the unmodified response.

| Catalog and build | Cold | Return | Open search | Type frame | Filter done | Clear frame | Reset done | Open templates |
| ----------------- | ---: | -----: | ----------: | ---------: | ----------: | ----------: | ---------: | -------------: |
| Empty before      | 3860 |     18 |          33 |        7.9 |        24.2 |         9.5 |         26 |             29 |
| Empty after       | 3868 |     15 |          38 |          4 |        20.8 |         8.5 |       25.1 |             30 |
| 100,000 before    | 3883 |     10 |          36 |        9.6 |        25.3 |        11.2 |       28.3 |             29 |
| 100,000 after     | 3841 |      7 |          44 |       15.6 |        30.7 |           8 |       26.9 |             30 |

The populated sample shows a lower median when clearing the query but a slower
median for typing and opening search. The observed improvement is fewer
redundant card renders. Three trials cannot establish a general speedup.
All populated runs after the change opened search in 37–48 ms and
finished updating the list within 32.4 ms of the input event. The cold
dashboard still missed two seconds. No blank navigation samples were
observed in the comparison.

All ten targeted Flows tests, the Flows type check, the full Admin and
embedded Flows Vite build and the asset budget checks passed. The new
dashboard graph is 187,060 gzip bytes. The files were served only in
the dedicated local NAS container.

## Overlapping Flows identity with the iframe download

After the host has checked access and selected an authorized tenant, a
new dashboard frame starts its tenant-bound user GET while the browser
loads the embedded app. The host accepts the result only for the first
matching GET through the existing origin, frame and channel checks.
Custom or conditional reads use the normal network path. No token or
session data is added to the frame URL or stored on disk.

A successful JSON response is available once for up to five seconds.
Changing the principal, identity, active tenant or authorized catalog
discards it. So do logout, page hide, detach and frame reload. The host
skips this optimization offline, while reads are paused or with Save-Data.
A late or failed response falls back to the usual request. The parked
dashboard never starts another speculative read.

Fresh Chromium contexts used the dedicated local NAS instance, the
unmodified general workflow catalog and 100,000 synthetic contacts.
Slow mobile used the 390 × 844 viewport at DPR 2, 150 ms latency,
200,000 bytes/s down and 93,750 bytes/s up. No CPU throttling was
applied. The embedded build was unchanged and reused for this comparison.
Times are in milliseconds. The final column measures the time from
the last startup script to the first useful dashboard control.

| Profile and version  | Frame start | Scripts complete | Useful | Return | After scripts |
| -------------------- | ----------: | ---------------: | -----: | -----: | ------------: |
| Slow mobile before 1 |        2299 |             3447 |   3825 |     10 |           378 |
| Slow mobile before 2 |        2325 |             3471 |   3835 |     11 |           364 |
| Slow mobile before 3 |        2286 |             3441 |   3813 |      7 |           372 |
| Slow mobile after 1  |        2292 |             3439 |   3670 |      7 |           231 |
| Slow mobile after 2  |        2286 |             3448 |   3661 |     16 |           213 |
| Slow mobile after 3  |        2309 |             3463 |   3684 |     17 |           221 |
| Desktop after        |         350 |              378 |    524 |      9 |           146 |
| Mobile after         |         390 |              420 |    599 |     22 |           179 |

Slow mobile median startup fell by 155 ms, from 3,825 to 3,670 ms.
The median wait after scripts fell from 372 to 221 ms. The frame itself
still started after two seconds on every slow visit. All eight journeys
recorded one user read on entry, none on return and zero blank navigation
samples. Both searches appeared within 39 ms across all eight journeys.

The additional host dependencies increased from 4,758 to 5,162 gzip
bytes. Admin type checking, the build budgets and the 34 focused Flows
tests passed. The local adapter verified 107 raw and 98 encoded responses.
No Preview or production changes were made.

## Shared shell controls and positioned labels

The desktop sidebar now requests the tooltip implementation when collapsed
or when a label is actually clipped. It keeps an accessible button during
loading and delays replacing a focused trigger until blur. A failed import
leaves the trigger usable with a native title. The offline worker includes
the tooltip implementation. The notification bell uses the existing
non-modal dialog primitive. Opening the bell requires no additional
download. The panel follows its anchor and stays inside the viewport.

The initial split added four requests to Request and Pages. Grouping the
positioning engine with its label controls avoids that waterfall. A second
candidate placed shared translations in the session module and failed the
public dependency check. The retained version groups the two small shared
catalogs with the shared input, outside the private session. The build
checks reject positioned labels in the private shell and cap that shell
at 20 assets and 318,000 gzip bytes.

| Dependency graph   | Assets before → after | Gzip bytes before → after | Difference |
| ------------------ | --------------------: | ------------------------: | ---------: |
| boot               |                 8 → 8 |           166886 → 166892 |          6 |
| publicRoutes       |               34 → 33 |           275675 → 275629 |        -46 |
| privateShell       |               22 → 20 |           328718 → 314383 |     -14335 |
| requestHome        |               35 → 33 |           349649 → 348473 |      -1176 |
| officeHome         |               30 → 28 |           346344 → 332018 |     -14326 |
| pagesHome          |               27 → 26 |           347534 → 346501 |      -1033 |
| studioRecords      |               48 → 48 |           499925 → 500820 |        895 |
| flowsHost          |               24 → 22 |           333880 → 319546 |     -14334 |
| authenticatedMyDay |               51 → 50 |           455119 → 454055 |      -1064 |

The largest reductions apply to Office and the Flows host. Pages, Request
and Studio still require positioned controls on their routes. Studio grew
by 895 gzip bytes while its asset count stayed unchanged. Public routes
are reported as a union of dependencies, not one navigation.

The local comparison used Chromium through the HTTP/1 loopback adapter
to the isolated NAS, a synthetic organization with 100,000 contacts,
fresh authenticated contexts and service workers blocked. Mobile used
390 × 844 at DPR 2. Slow mobile added 150 ms latency, 200,000 B/s down
and 93,750 B/s up. No CPU throttling was applied. The Admin builds used
the same embedded Flows output. Each cell compares one run per version
in milliseconds. Feedback is for the new build. It covers initial and
return controls, both Flows searches and Studio row selection on return.

| Profile     | Journey            | Cold before → after | Return before → after |    Feedback |
| ----------- | ------------------ | ------------------: | --------------------: | ----------: |
| desktop     | Office             |           370 → 473 |                 7 → 9 | 15.2 / 14.9 |
| desktop     | Pages              |           504 → 529 |                 8 → 5 | 38.7 / 15.4 |
| desktop     | Flows              |           582 → 516 |               20 → 23 | 32.0 / 31.0 |
| desktop     | Studio via My Day  |          1422 → 907 |               27 → 26 |        34.5 |
| desktop     | Studio via Request |          904 → 1045 |               19 → 24 |        37.1 |
| desktop     | Request            |           826 → 755 |               21 → 16 | 34.8 / 14.9 |
| mobile      | Office             |           353 → 379 |                 7 → 5 | 16.4 / 15.9 |
| mobile      | Pages              |           528 → 464 |                11 → 5 | 36.6 / 15.5 |
| mobile      | Flows              |           519 → 514 |                8 → 21 | 32.0 / 31.0 |
| mobile      | Studio via My Day  |           791 → 824 |               25 → 15 |        30.6 |
| mobile      | Studio via Request |           871 → 788 |               21 → 13 |        33.1 |
| mobile      | Request            |           569 → 551 |                 7 → 7 | 33.8 / 15.1 |
| slow-mobile | Office             |         2119 → 2067 |                 5 → 4 | 15.5 / 15.7 |
| slow-mobile | Pages              |         2393 → 2403 |                 4 → 4 | 38.5 / 13.8 |
| slow-mobile | Flows              |         3672 → 3594 |               15 → 17 | 35.0 / 30.0 |
| slow-mobile | Studio via My Day  |         3671 → 3702 |               28 → 25 |        32.9 |
| slow-mobile | Studio via Request |         3714 → 3731 |               14 → 25 |        33.5 |
| slow-mobile | Request            |         2733 → 2703 |                8 → 11 | 33.6 / 15.9 |

The median of six cold journeys changed from 704 to 642 ms on desktop,
548.5 to 532.5 ms on mobile and 3,202 to 3,148.5 ms on slow mobile.
The six slow mobile starts still exceeded two seconds, so the comparison
gate failed. Individual routes varied. These single runs do not establish
a general speedup. The new label bundle was absent from all Office and
Flows cold visits and present in the other four journeys per profile.
Office reached readiness before the workspace options timing was
available in both slow runs. No missing timing was counted as zero.

All 18 returns took 4–26 ms. All 30 feedback measurements took
13.8–38.7 ms. There were no blank samples across 3,715 navigation
frames and 720 scroll frames. Studio scroll p95 was 16.7–16.8 ms.
Three mobile realtime ticket requests returned HTTP 429. Three optional
Request example status checks returned HTTP 404.

Separate Chromium checks opened the notification panel by keyboard on
desktop and by touch on emulated mobile. The panel stayed inside the
viewport and started four pixels below the bell. Escape restored focus
in both cases. Hover on the collapsed desktop menu showed a tooltip and
Escape dismissed it. The build and type checks, 99 focused tests, 80
navigation and build tests and the offline first-use checks passed.
The NAS adapter verified 106 raw and 99 encoded responses. No Preview
or production deployment or measurement was made.

## Studio records startup dependencies and first read

The records list now reuses the spreadsheet icon already available in the
list controls for its CSV export action. The action, accessible name,
permission checks and export format are unchanged. Spreadsheet branding
remains available elsewhere. The Studio request client, path helpers and
history client share one script. The history panel still loads on demand.
The hydration helper travels with keyboard navigation. The screen actions
and list captions share a file with the existing static star icon, while
configurable icons remain independent.

The intermediate build grouped just the transport and hydration helpers.
It reduced the Studio graph to 46 files but the last two slow mobile
downloads still ended at 3,431 and 3,444 ms. The combined build reduces
the graph from 48 to 44 files and saves 2,632 gzip bytes. Build checks
reject the previous 48-file graph and spreadsheet branding on the startup
path. The offline worker still includes the record history form.

The browser summary reports two additional intervals per Studio visit.
`assetsToRecordsStartMs` measures the time from the last observed asset
to the start of the first list request, floored at zero when they overlap.
`afterRecordsAndAssetsMs` measures the interval from the later of asset
completion and the end of that first request to usability. Missing inputs
and negative intervals after completion are excluded. A later list refresh
cannot replace the first request. Neither interval isolates CPU time.

The local comparison used fresh Chromium contexts over the HTTP/1 loopback
adapter to the dedicated NAS, with 100,000 synthetic contacts, the same
embedded Flows build and service workers blocked. Mobile used 390 × 844
at DPR 2. Slow mobile added 150 ms latency, 200,000 B/s down and 93,750
B/s up. No CPU throttling was applied. The test grid compares one visit per
version and profile. Feedback in milliseconds covers the new build's first
and returning controls, the two Flows searches or a Studio row selection.

| Profile     | Journey            | Cold before → after | Return before → after |    Feedback |
| ----------- | ------------------ | ------------------: | --------------------: | ----------: |
| desktop     | Office             |           473 → 365 |                 9 → 6 | 14.6 / 15.4 |
| desktop     | Pages              |           529 → 496 |                 5 → 5 | 35.6 / 15.7 |
| desktop     | Flows              |           516 → 548 |               23 → 18 | 35.0 / 31.0 |
| desktop     | Studio via My Day  |           907 → 809 |               26 → 24 |        49.5 |
| desktop     | Studio via Request |          1045 → 855 |               24 → 31 |        34.9 |
| desktop     | Request            |           755 → 784 |               16 → 14 | 36.7 / 15.7 |
| mobile      | Office             |           379 → 399 |                 5 → 5 | 14.1 / 15.7 |
| mobile      | Pages              |           464 → 599 |                 5 → 6 | 36.9 / 14.4 |
| mobile      | Flows              |           514 → 448 |               21 → 21 | 36.0 / 33.0 |
| mobile      | Studio via My Day  |           824 → 774 |               15 → 17 |        34.1 |
| mobile      | Studio via Request |           788 → 858 |               13 → 22 |        33.6 |
| mobile      | Request            |           551 → 604 |                7 → 10 | 40.9 / 16.1 |
| slow-mobile | Office             |         2067 → 2085 |                 4 → 6 | 16.4 / 13.1 |
| slow-mobile | Pages              |         2403 → 2422 |                 4 → 8 | 40.5 / 15.6 |
| slow-mobile | Flows              |         3594 → 3656 |               17 → 18 | 30.0 / 32.0 |
| slow-mobile | Studio via My Day  |         3702 → 3751 |               25 → 25 |        31.7 |
| slow-mobile | Studio via Request |         3731 → 3692 |               25 → 18 |        31.3 |
| slow-mobile | Request            |         2703 → 2711 |               11 → 12 | 37.8 / 17.3 |

Two additional Studio via My Day trials per version on slow mobile
give three trials per version including the test grid. Median milestones
and intervals are shown below. Each interval is calculated per visit
before taking its median.

| Studio via My Day                       | Before (ms) | After (ms) |
| --------------------------------------- | ----------: | ---------: |
| Last observed asset complete            |        3442 |       3315 |
| Last asset to first list request        |          65 |        188 |
| First list request start                |        3505 |       3509 |
| First list request duration             |         204 |        200 |
| Both list and assets complete to useful |          14 |         22 |
| First useful list                       |        3747 |       3724 |
| Return                                  |          24 |         18 |

The last transfer finished 127 ms earlier, but the list request started
at nearly the same time. These samples do not establish a general
speedup. The interval before the first request remains the next target
for tracing. All six visits recorded two object catalog reads. The
sidebar refreshes metadata on the initial realtime connection when
local data is enabled. The build changes preserve that catch-up and
do not bypass authorization or local replica checks.

All 12 desktop and mobile starts passed. All six slow mobile starts
missed the target and the comparison gate failed. All 18 returns took
5–31 ms and all 30 feedback samples took 13.1–49.5 ms. No blanks were
sampled in 3,720 navigation frames or 720 scroll frames. Studio scroll
p95 was 16.7 ms. Four mobile realtime ticket requests returned HTTP 429.
Three optional Request example status reads returned HTTP 404.

The Admin build, type check, 169 focused tests, 81 navigation and build
tests and offline first-use checks passed. The isolated NAS matched
102 raw and 95 encoded responses. Preview and production were untouched.

## Studio replica download order and bootstrap latency

When local data is enabled, Studio now starts downloading the local
workspace runtime before the engine. The shell, engine and list imports
still start in the same turn. This gives the replica scripts earlier
access to browser connections while the table loads. Route permissions,
replica invalidation and the tenant bootstrap POST keep their existing
order. Remote workspaces skip the local import. The Studio dependency
graph stayed at 44 files (498,188 → 498,173 gzip bytes).

Two extra slow mobile visits per build traced the cold Studio list via
My Day. Times are milliseconds from navigation start. Bootstrap measures
the interval between calling fetch and receiving headers, including
browser queuing and network time. It does not isolate database time.

| Build    | Replica open → ready | Bootstrap start → headers | List request start | Useful list |
| -------- | -------------------: | ------------------------: | -----------------: | ----------: |
| Before 1 |          3287 → 3290 |               3298 → 3455 |               3468 |        3725 |
| Before 2 |          3335 → 3337 |               3346 → 3519 |               3546 |        3782 |
| After 1  |          3008 → 3010 |               3019 → 3342 |               3388 |        3622 |
| After 2  |          2949 → 2951 |               3256 → 3419 |               3434 |        3675 |

Opening IndexedDB took 2–3 ms. The first list became useful 103 and
107 ms earlier in the paired probes. The bootstrap request itself took
longer in the first new sample, so the improvement depends on overlap.

The separate comparison below used the standard runner without fetch
or IndexedDB probes. Each cell covers one visit per build to the isolated
NAS with 100,000 synthetic contacts through the Chromium HTTP/1 loopback
adapter. Service workers were blocked. Mobile used 390 × 844 at DPR 2.
Slow mobile added 150 ms latency, 200,000 B/s down and 93,750 B/s up,
without CPU throttling. All timings are in milliseconds. Feedback covers
the updated build's first and returning controls, the two Flows searches
or a Studio row selection.

| Profile     | Journey            | Cold before → after | Return before → after |    Feedback |
| ----------- | ------------------ | ------------------: | --------------------: | ----------: |
| desktop     | Office             |           365 → 503 |                6 → 15 | 14.8 / 14.6 |
| desktop     | Pages              |           496 → 500 |                5 → 16 | 38.1 / 14.0 |
| desktop     | Flows              |           548 → 581 |               18 → 22 | 32.0 / 31.0 |
| desktop     | Studio via My Day  |           809 → 968 |               24 → 15 |        31.8 |
| desktop     | Studio via Request |           855 → 837 |               31 → 21 |        32.6 |
| desktop     | Request            |           784 → 818 |               14 → 11 | 34.2 / 16.6 |
| mobile      | Office             |           399 → 363 |                 5 → 7 | 16.2 / 17.2 |
| mobile      | Pages              |           599 → 546 |                 6 → 4 | 37.2 / 15.6 |
| mobile      | Flows              |           448 → 488 |                21 → 8 | 25.0 / 31.0 |
| mobile      | Studio via My Day  |           774 → 986 |               17 → 24 |        40.4 |
| mobile      | Studio via Request |           858 → 991 |               22 → 34 |        30.8 |
| mobile      | Request            |           604 → 566 |               10 → 11 | 37.7 / 16.2 |
| slow-mobile | Office             |         2085 → 2054 |                 6 → 9 | 14.0 / 13.7 |
| slow-mobile | Pages              |         2422 → 2454 |                8 → 10 | 39.7 / 15.6 |
| slow-mobile | Flows              |         3656 → 3656 |               18 → 22 | 35.0 / 32.0 |
| slow-mobile | Studio via My Day  |         3751 → 4079 |               25 → 27 |        35.0 |
| slow-mobile | Studio via Request |         3692 → 3653 |               18 → 13 |        35.0 |
| slow-mobile | Request            |         2711 → 2726 |                12 → 8 | 37.7 / 17.0 |

All 12 unthrottled starts passed. All six slow mobile starts exceeded
2,000 ms, so the comparison gate failed. All 18 returns took 4–34 ms and
all 30 feedback samples took 13.7–40.4 ms. No blank frames were observed
in 3,784 navigation frames and 720 scroll frames. Studio scroll p95
was 16.7–16.8 ms. One slow mobile realtime ticket returned HTTP 429.
Three optional Request example status reads returned HTTP 404.

In the slow mobile Studio via My Day test grid visit, the list request
started 158 ms earlier but took 686 ms instead of 200 ms. The first byte
arrived after 681 ms. The browser trace cannot attribute that delay to
D1, the adapter or the network. Desktop and mobile list requests in
this journey also took longer (149 → 253 ms and 132 → 385 ms).

Two more isolated Studio via My Day visits took 818 and 905 ms on
desktop, 871 and 874 ms on mobile and 3,621 and 3,639 ms on slow
mobile. The desktop and mobile samples remain slower than the single
baseline visits. More runs are needed to establish a regression.

Including the test grid visit and the two additional standard runs per
build on slow mobile, the median delay from the last asset to the list
request fell from 188 to 12 ms. The median request started at 3,432 ms
instead of 3,509 ms. Median time to a useful list fell from 3,724 to
3,639 ms. Even the earliest request started well past the two-second
target. Reducing the cold download remains necessary.

Admin build checks, type checking, 209 focused tests, 81 navigation
and build tests and offline first-use checks passed. The isolated NAS
matched 102 raw and 95 encoded responses. No Preview or production
deployment was made.

## On-demand validation of Studio sidebar icons

The private shell used to download every Lucide identifier before
rendering the workspace, even with no custom icons. Navigation sections
remain synchronous. A visible screen with a plausible icon name now
triggers a separate allowlist import. The sidebar renders its authorized
links with the default icon in the meantime. Unknown names, load failures
and malformed values keep the fallback. The validator contains no tenant
state and cannot restore an earlier tenant's links. The server and editor
still validate against the same complete set.

An initial split also imported the private hooks through the section
exports. A first-use test in an empty offline document caught the resulting
Admin mount. The final validator imports only the ID list and a module
helper. The offline Chromium check exercises it against one valid name,
an unknown name and a path traversal string.

The private graph shrank from 314,341 to 305,581 gzip bytes at 20 files.
Studio records fell from 498,173 to 489,502 gzip bytes at 44 files.
The new 310,000 and 496,000 byte limits leave room for small changes
and reject the previous sizes.

The table compares the preceding build against the final isolated
validator, with one visit per profile and journey in fresh Chromium
contexts. The dedicated NAS served 100,000 synthetic contacts through
the local HTTP/1 adapter. Service workers were blocked. Mobile used
390 × 844 at DPR 2. Slow mobile added 150 ms latency, 200,000 B/s down
and 93,750 B/s up. CPU speed was unchanged. Times are in milliseconds.
Feedback covers the updated build's first and returning controls,
the two Flows searches or a Studio row selection.

| Profile     | Journey            | Cold before → after | Return before → after |    Feedback |
| ----------- | ------------------ | ------------------: | --------------------: | ----------: |
| desktop     | Office             |           503 → 514 |               15 → 16 | 16.6 / 15.5 |
| desktop     | Pages              |           500 → 379 |               16 → 11 | 37.0 / 16.3 |
| desktop     | Flows              |           581 → 582 |               22 → 22 | 30.0 / 29.0 |
| desktop     | Studio via My Day  |           968 → 853 |               15 → 16 |        40.8 |
| desktop     | Studio via Request |           837 → 869 |               21 → 23 |        37.0 |
| desktop     | Request            |           818 → 735 |               11 → 12 | 35.9 / 16.9 |
| mobile      | Office             |           363 → 382 |                 7 → 4 | 15.3 / 15.9 |
| mobile      | Pages              |           546 → 564 |                 4 → 6 | 41.9 / 14.7 |
| mobile      | Flows              |           488 → 547 |                8 → 23 | 35.0 / 33.0 |
| mobile      | Studio via My Day  |           986 → 833 |               24 → 24 |        36.0 |
| mobile      | Studio via Request |           991 → 822 |               34 → 26 |        32.9 |
| mobile      | Request            |           566 → 586 |               11 → 17 | 33.2 / 14.5 |
| slow-mobile | Office             |         2054 → 2029 |                 9 → 6 | 15.0 / 13.7 |
| slow-mobile | Pages              |         2454 → 2405 |                10 → 5 | 37.3 / 15.0 |
| slow-mobile | Flows              |         3656 → 3592 |                22 → 7 | 31.0 / 30.0 |
| slow-mobile | Studio via My Day  |         4079 → 3599 |               27 → 25 |        37.4 |
| slow-mobile | Studio via Request |         3653 → 3588 |               13 → 18 |        34.9 |
| slow-mobile | Request            |         2726 → 2804 |                8 → 11 | 36.9 / 15.1 |

The browser recorded neither icon module in the startup assets of any
of the 18 final visits. Slow mobile transferred 6,985–7,155 fewer bytes
of Admin scripts and styles per visit. Desktop Request included two
additional files in the final sample, the progressive code editor and
a helper (14,796 bytes together). The capture stops at usability, so
optional imports can change which files are counted.

All 12 unthrottled starts took 379–869 ms. All six slow mobile starts
missed the two-second target and the comparison gate failed. Request
took 78 ms longer despite transferring fewer bytes. For Studio via My
Day, the list request took 686 → 188 ms and started 18 ms later. This
accounts for the entire 480 ms improvement in that sample. A single
trial per journey cannot establish a general latency improvement.

All 18 returns took 4–26 ms. The 30 feedback samples took 13.7–41.9 ms.
No blanks were observed in 3,711 navigation frames or 720 scroll frames.
Studio scroll p95 was 16.7–16.8 ms. Three mobile realtime ticket requests
returned HTTP 429. Three optional Request example status reads returned
HTTP 404.

Admin and shared type checks, 90 focused tests, 81 navigation and build
tests, offline first-use checks and build limits passed. The dedicated
NAS matched 104 raw and 97 encoded responses. Preview and production
were untouched.

## Combining Request and sidebar tickets at startup

On slow mobile, Request sometimes subscribed to integrations before the
sidebar had resolved its tenant. The first two baseline traces show the
combined tenant ticket starting just 44 and 49 ms after an integrations
and settings ticket. Both superseded attempts reached the server.

Request now opts into startup batching for its integration listener.
Only a positive tenant room that has not sent its first ticket can wait.
The wait ends when the sidebar joins, after 200 ms from Request mounting,
or at the original 500 ms startup deadline, whichever comes first.
Only mounted subscriptions contribute topics. An incoming realtime hint
can be delayed or missed before the first connection. Initial reads,
editing protections, reconnects, live subscription changes, server
authorization and rate limits are unchanged.

Three isolated Request → My Day → Request visits per build used fresh
Chromium contexts with slow mobile emulation. The table counts ticket
attempts throughout each journey, excluding login.

| Metric                                |           Before |            After |
| ------------------------------------- | ---------------: | ---------------: |
| Ticket attempts                       |          3, 3, 2 |          2, 2, 2 |
| Attempts without an observed response |                2 |                0 |
| HTTP 429 responses                    |                0 |                0 |
| Cold Request (ms)                     | 2689, 2671, 2671 | 2735, 2674, 2686 |
| Return (ms)                           |       11, 11, 12 |          9, 7, 7 |

The three new visits each opened one personal and one combined tenant
connection. Median cold readiness increased 15 ms. These samples show
less connection churn, with no demonstrated cold speedup or reduction
in rate limiting.

The separate 11-step workspace loop visited all five modules twice
and returned to Studio in one document. Each completed run used three
tickets with no throttling or missing responses. The six returns took
4–17 ms before and 4–31 ms after, with zero sampled blank frames. Cold
Studio took 3,543 → 3,542 ms. During an earlier baseline attempt the
isolated API exited and restarted. The interrupted run is excluded.
The repeat used the same baseline HTML hash after service recovery.

The independent test grid below uses one visit per journey, build and
profile. Local Chromium accessed the isolated NAS through the HTTP/1
loopback adapter with 100,000 synthetic contacts. Service workers were
blocked. Mobile used 390 × 844 at DPR 2. Slow mobile added 150 ms latency,
200,000 B/s down and 93,750 B/s up without CPU throttling. All timings
are in milliseconds. Feedback covers the new build's first and returning
controls, Flows searches or Studio row selection.

| Profile     | Journey            | Cold before → after | Return before → after |    Feedback |
| ----------- | ------------------ | ------------------: | --------------------: | ----------: |
| desktop     | Office             |           514 → 399 |                16 → 7 | 15.2 / 10.3 |
| desktop     | Pages              |           379 → 493 |               11 → 21 | 58.4 / 13.5 |
| desktop     | Flows              |           582 → 593 |               22 → 22 | 38.0 / 28.0 |
| desktop     | Studio via My Day  |          853 → 1058 |               16 → 22 |        45.9 |
| desktop     | Studio via Request |           869 → 955 |               23 → 20 |        49.9 |
| desktop     | Request            |           735 → 840 |               12 → 15 | 41.5 / 13.8 |
| mobile      | Office             |           382 → 370 |                 4 → 5 | 15.8 / 15.2 |
| mobile      | Pages              |           564 → 482 |                 6 → 4 | 37.6 / 13.8 |
| mobile      | Flows              |           547 → 531 |                23 → 6 | 32.0 / 32.0 |
| mobile      | Studio via My Day  |           833 → 781 |               24 → 13 |        32.3 |
| mobile      | Studio via Request |           822 → 833 |               26 → 23 |        33.3 |
| mobile      | Request            |           586 → 540 |                17 → 7 | 34.5 / 15.1 |
| slow-mobile | Office             |         2029 → 2014 |                 6 → 5 | 16.3 / 16.3 |
| slow-mobile | Pages              |         2405 → 2375 |                 5 → 4 | 35.4 / 12.8 |
| slow-mobile | Flows              |         3592 → 3633 |                7 → 18 | 49.0 / 29.0 |
| slow-mobile | Studio via My Day  |         3599 → 3581 |               25 → 29 |        36.2 |
| slow-mobile | Studio via Request |         3588 → 3574 |               18 → 27 |        36.2 |
| slow-mobile | Request            |         2804 → 2756 |                11 → 6 | 31.8 / 16.7 |

Across the 18 independent journeys, excluding login, browser attempts
fell from 40 to 39. Both versions recorded three principal-scoped 429
responses on mobile and one attempt without an observed response.
Slow mobile Request used two tickets instead of three. Desktop Request
used three instead of two. In that visit the sidebar ticket started
502 ms after the personal ticket and Request added integrations 19 ms
later. This order falls outside the new batching case. Three optional
Request example status reads returned HTTP 404.

All 12 unthrottled starts passed. All six slow mobile starts failed.
All 18 returns took 4–29 ms. Of 30 feedback samples, 29 passed. Desktop
Pages received the pointer event at 3.1 ms and reported an expanded
control at 5.9 ms, but its first visible menu frame took 58.4 ms. Three
additional desktop openings took 40.7, 37.7 and 35.6 ms. Returns took
15.4, 15.0 and 15.5 ms. The original miss remains in the failed gate.
No blank frames were sampled in 3,725 navigation frames or 720 scroll
frames. Studio scroll p95 was 16.7–16.8 ms.

Three new unit cases reproduced early dispatch before the fix. The final
239 realtime and Request tests, 81 navigation and build tests, Admin
type check, build limits and offline first-use checks passed. The NAS
matched 104 raw and 97 encoded responses. No Preview or production
deployment was made.

## Loading notification rendering with the first consumer

The private shell no longer imports Sonner just to mount an empty host.
Features that call toast directly register the renderer as a static
dependency of that feature. Existing direct calls are synchronous. The
shared store holds a module reference and subscriptions, with all pending
messages and mutations left in the original notification context.

On the first React Admin notification, the shell displays the message
and any Undo action immediately while loading the renderer. If the
import fails the pending action still works and the user can retry or
close the message. The unload guard also applies during this wait.
Failure to save the sidebar layout continues to restore the confirmed
layout and display its inline error. The offline smoke check requires
the notification chunk to be in the service worker cache.

The first split made Studio request 45 files. All four consumers of the
standalone React Admin shallow equality helper already used the shared
hooks, so the build now groups this small function with those hooks.
The private graph dropped from 305,657 to 297,033 gzip bytes at 20 files,
with a new 301,000 byte limit. Studio still needs Sonner and grew from
489,569 to 490,163 gzip bytes at 44 files.

The following comparison uses fresh Chromium contexts with service
workers disabled, an HTTP/1 loopback adapter and the separate NAS
instance with 100,000 synthetic contacts. Mobile used 390 × 844 at DPR 2.
Slow mobile added 150 ms latency, 200,000 B/s down and 93,750 B/s up.
There was no CPU throttling. Other build and test processes were active
on the browser host. Each cell covers one visit per build and profile.
Times are in milliseconds. Feedback covers the new build's first and
returning controls, the two Flows searches or a Studio row selection.

| Profile     | Journey            | Cold before → after | Return before → after |    Feedback |
| ----------- | ------------------ | ------------------: | --------------------: | ----------: |
| desktop     | Office             |           399 → 384 |                 7 → 6 | 13.5 / 14.5 |
| desktop     | Pages              |           493 → 485 |                21 → 6 | 39.7 / 14.2 |
| desktop     | Flows              |           593 → 533 |               22 → 21 | 33.0 / 25.0 |
| desktop     | Studio via My Day  |          1058 → 818 |               22 → 24 |        31.6 |
| desktop     | Studio via Request |           955 → 843 |               20 → 20 |        36.3 |
| desktop     | Request            |           840 → 670 |               15 → 14 | 33.3 / 10.7 |
| mobile      | Office             |           370 → 475 |                5 → 11 | 10.3 / 11.4 |
| mobile      | Pages              |           482 → 636 |                4 → 11 |  40.3 / 9.4 |
| mobile      | Flows              |           531 → 647 |                6 → 16 | 42.0 / 28.0 |
| mobile      | Studio via My Day  |           781 → 952 |               13 → 39 |        44.0 |
| mobile      | Studio via Request |           833 → 828 |               23 → 41 |        59.9 |
| mobile      | Request            |           540 → 565 |                7 → 19 | 50.2 / 14.6 |
| slow-mobile | Office             |         2014 → 1966 |                 5 → 5 | 15.3 / 15.1 |
| slow-mobile | Pages              |         2375 → 2484 |                 4 → 5 | 36.6 / 13.2 |
| slow-mobile | Flows              |         3633 → 3533 |               18 → 14 | 39.0 / 29.0 |
| slow-mobile | Studio via My Day  |         3581 → 3556 |               29 → 33 |        42.8 |
| slow-mobile | Studio via Request |         3574 → 3626 |               27 → 15 |        40.6 |
| slow-mobile | Request            |         2756 → 2758 |                 6 → 9 | 44.7 / 14.5 |

The final slow mobile captures transferred 6,788–6,822 fewer bytes
of scripts and styles outside Studio (6,788 for Request). Studio
transferred 1,456 more bytes. Only the Studio starts fetched the toast
module by readiness. All 12 desktop and normal mobile starts passed.
Office took 1,966 ms on slow mobile. Two more slow mobile Office starts took 1,979 and 1,984 ms, leaving little margin. The remaining five slow mobile
starts exceeded two seconds. All 18 returns took 5–41 ms. Of 30
feedback samples, 28 passed. Mobile Studio row selection after Request
took 59.9 ms and the initial mobile Request tab change took 50.2 ms.
The comparison gate failed. No blanks were observed in 3,730 navigation
frames or 720 scroll frames. Studio scroll p95 was 16.7–16.8 ms. Three
realtime tickets returned HTTP 429 and three optional Request example
status reads returned HTTP 404.

The first browser test grid, before adjusting notification CSS, recorded
six feedback misses out of 30, including 57.7 ms on a mobile Studio
return from Request. Ten extra selections on that return took 4.0–45.3
ms. The isolated API exited during an earlier slow mobile attempt.
The stack restarted and the full slow profile was repeated after matching
the HTML hashes. The interrupted attempt is excluded from the figures.

Separate desktop probes on Pages measured from a direct error toast call,
after the module import, to the first frame with the notification fully
inside the viewport at 95% opacity or higher. This excludes the network
wait for the module. With the original transition, the two probes took
310.9 and 315.4 ms. Injecting the candidate CSS into the same build
reduced them to 10.0 and 17.1 ms. The rule only targets the front toast
before mount. It leaves subsequent stack movement and dismissal to
Sonner.

With the compiled CSS served by the NAS, the same probe took 14.6 ms
on Pages and 9.6 ms on Studio. Pages imported the renderer for this
probe and Studio had already loaded it. Neither measurement includes
the import, so they do not measure a complete save.

The final build passed its budget and offline checks, including the
cached renderer. Type checking, 297 Admin tests and 81 navigation and
build tests passed. The NAS matched 104 raw and 97 encoded responses.
Preview and production were untouched.

## Pages index hint and verified availability

The Pages landing view now anchors its indexing explanation to the search
field. Hover, focus and tap expose the same description. Escape, blur and
outside interaction dismiss it. This removes the positioning library from
the initial graph. The build guard rejects eager loading of that chunk,
more than 25 files or more than 320,000 gzip bytes on this route. The
graph changed from 26 files and 329,138 bytes to 25 and 316,098. The
shared private shell grew by 162 gzip bytes.

On a direct same-origin visit to `#/pages`, a successful identity
response can start the current host's workspace options read. Only a
matching verified session can consume it. It expires after five seconds
or when the route, identity, session or tenant changes. The initial
query ignores it for explicit tenant reads, paused reads and previously
populated queries. A missing, malformed, late or failed response falls
back to the provider. The early request never fetches document content.

When the opening query consumes a confirmed enabled option on the
index route, it starts the ordinary list read before the next render.
The sidebar and route use the same session-scoped Pages client cache,
including its pending request, invalidation and access-denial handling.
The navigation probe records queue and first-byte times for the initial
list, excluding nested routes and nonempty searches. It emits no URL
or search text.

Three independent slow mobile openings per variant gave these times in
milliseconds. The heading is an intermediate milestone. The cold gate
uses the useful list.

| Build                  | Median heading | Useful list samples   | Median useful list |
| ---------------------- | -------------: | --------------------- | -----------------: |
| Previous               |          2,203 | 2,383 / 2,384 / 2,369 |              2,383 |
| Local hint             |          2,140 | 2,313 / 2,302 / 2,307 |              2,307 |
| Plus early options     |          1,970 | 2,328 / 2,298 / 2,316 |              2,316 |
| Plus shared index read |          1,972 | 2,152 / 2,138 / 2,153 |              2,152 |

A separate trace with early options showed 159 ms before dispatch.
Setting high fetch priority still took 165 ms. The final three runs
measured 0 / 1 / 1 ms before dispatch. In the diagnostic trace the
workspace catalog instead waited 145 ms. This ordering favors the
visible index on a constrained HTTP/1 connection. The median useful
list improved by 231 ms and still missed the target by 152 ms.

The following local comparison used one fresh Chromium context per
journey, service workers blocked and an HTTP/1 loopback adapter to the
isolated NAS app with 100,000 synthetic contacts. Mobile emulated
390 × 844 at DPR 2. Slow mobile added 150 ms latency, 200,000 B/s down
and 93,750 B/s up. There was no CPU throttling. Tests also ran on the
browser host during part of the comparison. Individual changes can
include host load and network variation. All times are milliseconds.
Feedback measures the final build's first and returning controls,
two Flows searches or a returning Studio row selection.

| Profile     | Journey            | Cold before → after | Return before → after |    Feedback |
| ----------- | ------------------ | ------------------: | --------------------: | ----------: |
| desktop     | Office             |           384 → 383 |                 6 → 6 | 16.3 / 16.2 |
| desktop     | Pages              |           485 → 467 |                 6 → 5 | 36.2 / 15.7 |
| desktop     | Flows              |           533 → 485 |               21 → 11 | 30.0 / 32.0 |
| desktop     | Studio via My Day  |          818 → 1071 |               24 → 23 |        38.6 |
| desktop     | Studio via Request |           843 → 831 |               20 → 20 |        34.6 |
| desktop     | Request            |           670 → 788 |               14 → 11 | 34.2 / 15.6 |
| mobile      | Office             |           475 → 379 |                11 → 7 | 15.3 / 15.6 |
| mobile      | Pages              |           636 → 480 |                11 → 8 | 36.5 / 14.1 |
| mobile      | Flows              |           647 → 548 |               16 → 19 | 33.0 / 32.0 |
| mobile      | Studio via My Day  |           952 → 796 |               39 → 25 |        34.7 |
| mobile      | Studio via Request |           828 → 913 |               41 → 20 |        31.1 |
| mobile      | Request            |           565 → 586 |               19 → 12 | 35.4 / 14.9 |
| slow-mobile | Office             |         1966 → 1987 |                 5 → 8 | 14.9 / 14.7 |
| slow-mobile | Pages              |         2484 → 2161 |                 5 → 4 | 39.5 / 16.7 |
| slow-mobile | Flows              |         3533 → 3578 |               14 → 20 | 32.0 / 32.0 |
| slow-mobile | Studio via My Day  |         3556 → 3634 |               33 → 22 |        34.9 |
| slow-mobile | Studio via Request |         3626 → 3635 |               15 → 25 |        36.0 |
| slow-mobile | Request            |         2758 → 2762 |                 9 → 7 | 35.3 / 15.3 |

All 12 unthrottled openings and slow mobile Office met the cold target.
The other five slow openings failed, so the comparison gate remains
red. All 18 returns took 4–25 ms. All 30 feedback samples took
14.1–39.5 ms. No blank frames were observed in 3,717 navigation
samples or 720 scroll samples. Studio scroll p95 was 16.7–16.8 ms
across six probes. This measures a window into 100,000 contacts,
not a simultaneous rendering of all records.

Across journeys excluding login, the browser attempted 39 realtime
tickets. Six hit the principal limit, five on mobile and one on slow
mobile, up from three in the previous test grid. One desktop request
had no observed response. Three optional Request example status reads
returned 404. The back-to-back visits use a shared synthetic principal.
Rate limits were left in place. The scroll and visual samples do not
establish that every live subscription connected.

The isolated build matched 104 raw and 97 encoded responses. A separate
browser check on the hint-only build verified hover and focus at 1280 × 720
and tap at 390 × 844 and 320 × 640. The test supplied an enabled indexing
status after checking the real status endpoint and did not trigger indexing.
The description fit all three viewports. The build budgets, offline smoke
checks, Admin type check, 490 Admin tests and 81 navigation and build
tests passed. Preview and production were untouched.

### Studio recovery after returning from My Day

The following probes used a separate synthetic save collection in the
same isolated app. Times measure visible feedback in milliseconds,
excluding server confirmation.

| Failure          | Profile     | Local rejection | Retry | Retry after server rejection |
| ---------------- | ----------- | --------------: | ----: | ---------------------------: |
| lost-ack         | desktop     |            15.7 |  16.5 |                            — |
| lost-ack         | mobile      |            14.7 |  16.0 |                            — |
| lost-ack         | slow-mobile |            16.4 |  15.8 |                            — |
| server-rejection | desktop     |            14.1 |  14.3 |                         16.4 |
| server-rejection | mobile      |            15.6 |  15.7 |                         14.9 |
| server-rejection | slow-mobile |            15.7 |  14.4 |                         16.3 |

All six probes retained the draft on local failure, confirmed the edit,
cleared the outbox and showed the saved value after reload. Lost
acknowledgements replayed the same mutation at the committed version.
Server rejections preserved the attempted edit and the subsequent
replacement was confirmed. These checks cover Studio only.

## Keeping one tenant subscription during Studio startup

On three direct slow mobile Studio visits, the sidebar subscribed to
records, settings and Studio. The engine added integrations and workflows
750–996 ms later. This replaced an already opened tenant socket every
time. A personal connection is separate. Each successful ticket and each
WebSocket upgrade count against the same principal limit. The test used
a single synthetic principal across isolated contexts.

The first experiment placed a listener in the engine's Suspense fallback.
The fallback could disappear before the engine mounted its realtime
bridge. This version issued five tickets per visit and was discarded.

The selected Studio workspace now holds the engine topics across replica
startup, loading and rendering. It uses the tenant from the authorized
catalog and excludes the plugin editor and platform tenant. The existing
bridge still performs initial catch-up and owns query invalidation.
A late bridge receives an initial connection callback even if the
shared socket is already live. The existing room handles principal and
tenant changes, disposal and retries. No ticket, cookie or data is
shared across browser contexts. Server permissions and rate limits
are unchanged.

Starting the complete room as soon as the workspace mounted brought
the ticket count down to two but moved the second metadata read into
the script download. The initial median changed from 3,628 to 3,686 ms.
The next version waits only within the original 500 ms tenant startup
window for the engine bridge. A mounted bridge ends that wait
immediately. A later bridge joins the authorized room. This window
does not apply to a live socket or hold up the initial data reads.

The following probes used local Chromium via HTTP/1 to the isolated NAS
with 100,000 synthetic contacts, service workers blocked and Brotli
assets. Slow mobile used 390 × 844 at DPR 2, 150 ms latency, 200,000 B/s
down and 93,750 B/s up. CPU was unthrottled. Build and test processes
also ran on the browser host. Results are individual observations, not
estimates for Preview or production.

Each row below contains three independent Studio → My Day → Studio
journeys on slow mobile. Ticket counts exclude login. Each probe
included a scroll and selection in the 100,000-contact collection.

| Build                           | Tickets per journey | Cold (ms)          | Return (ms)  | Row feedback (ms)  |
| ------------------------------- | ------------------- | ------------------ | ------------ | ------------------ |
| Previous                        | 3 / 3 / 3           | 3723 / 3602 / 3628 | 21 / 20 / 20 | 37.9 / 37.4 / 37.5 |
| Discarded fallback              | 5 / 5 / 5           | 3791 / 3656 / 3634 | 13 / 39 / 39 | 37.1 / 52.5 / 56.8 |
| Workspace listener              | 2 / 2 / 2           | 3719 / 3686 / 3663 | 14 / 20 / 19 | 40.2 / 43.1 / 37.2 |
| Workspace with startup batching | 2 / 2 / 2           | 3698 / 3609 / 3606 | 86 / 38 / 37 | 55.0 / 59.5 / 56.6 |

All 12 probes missed the cold budget. The batched variant's median
was 3,609 ms. All three of its row feedback samples exceeded 50 ms.
The host was also under heavy load during these samples. No ticket
was missing or throttled in these independent probes, including the
baseline. Fewer ticket attempts do not prove that a sustained burst of
new sessions will avoid HTTP 429. The paired build graphs kept 44
Studio requests and changed from 490,328 to 490,420 gzip bytes.
The private shell grew by 19 gzip bytes.

The isolated API exited during a slow mobile workspace loop on the
intermediate listener build. Wrangler logged broken pipes around that
time. The cause was not established. After restarting only the isolated
container and verifying the same HTML hash, the repeated loop returned
to Studio in 147 ms and missed the Request feedback target at 61.6 ms.
The interrupted run is excluded.

### Five modules in a single document

Each final loop visited Studio, Request, Office, Pages and Flows twice,
then returned to Studio again. The table shows the initial Studio start,
all six returns in order and the first Request control feedback, in ms.
Two tickets per loop were issued, one personal and one tenant. All six
tickets received responses and none was throttled. This covers a single
document per profile. It does not repeat the 18 independent contexts
that previously produced six throttled ticket responses.

| Profile     | Cold Studio | Returns                     | First Request feedback |
| ----------- | ----------: | --------------------------- | ---------------------: |
| Desktop     |         873 | 59 / 60 / 12 / 25 / 36 / 64 |                   67.0 |
| Mobile      |         881 | 102 / 26 / 9 / 12 / 16 / 74 |                   65.2 |
| Slow mobile |        3602 | 66 / 25 / 15 / 10 / 22 / 57 |                   49.5 |

17 of 18 returns and 19 of 21 control samples met their budgets. No
blank frame was observed in 3,088 navigation samples. Studio scroll p95
was 16.7 ms across the three profiles. Every profile still had at least
one failed gate. No Preview or production changes were made.

The build guard passed and 104 raw and 97 encoded responses matched the
NAS. Admin type checking passed for the workspace listener before the
last batching adjustment. The final test selection covered 240 cases.
The first run had seven failures across two files under high load.
Both files then passed all 70 cases with one worker, file parallelism
disabled and unchanged timeouts. This includes the Request actions
editor and six App cases. The realtime tests cover both sides of the
500 ms deadline, delayed bridge mount, inaccessible tenants and exit
during replica startup. This pass did not repeat save recovery.

### Independent sessions after Studio subscription batching

The separate 18-journey run used the same isolated NAS, tenant, 100,000
contacts, browser profiles and network settings as the Pages comparison.
One fresh Chromium context per journey kept the server's principal limit
shared across sessions. The initial build is the previous Pages result.
The new build includes Studio subscription batching. Times are milliseconds.
Feedback covers opening and returning controls, both Flows searches or
selection of a Studio row after returning.

| Profile     | Journey            | Cold before → after | Return before → after |    Feedback |
| ----------- | ------------------ | ------------------: | --------------------: | ----------: |
| desktop     | Office             |           383 → 401 |                 6 → 9 |  5.9 / 13.8 |
| desktop     | Pages              |           467 → 474 |                 5 → 6 |  39.0 / 5.0 |
| desktop     | Flows              |           485 → 554 |               11 → 21 | 59.0 / 24.0 |
| desktop     | Studio via My Day  |          1071 → 929 |               23 → 53 |        65.4 |
| desktop     | Studio via Request |           831 → 921 |               20 → 36 |        59.5 |
| desktop     | Request            |           788 → 763 |               11 → 35 | 61.2 / 12.4 |
| mobile      | Office             |           379 → 472 |                 7 → 8 | 10.2 / 14.2 |
| mobile      | Pages              |           480 → 618 |                 8 → 8 | 37.0 / 13.2 |
| mobile      | Flows              |           548 → 609 |               19 → 28 | 46.0 / 28.0 |
| mobile      | Studio via My Day  |           796 → 861 |               25 → 24 |        36.0 |
| mobile      | Studio via Request |           913 → 847 |               20 → 21 |        39.8 |
| mobile      | Request            |           586 → 632 |                12 → 9 | 42.6 / 13.2 |
| slow-mobile | Office             |         1987 → 1966 |                 8 → 5 | 15.8 / 13.9 |
| slow-mobile | Pages              |         2161 → 2139 |                 4 → 4 | 35.5 / 11.8 |
| slow-mobile | Flows              |         3578 → 3567 |               20 → 13 | 34.0 / 27.0 |
| slow-mobile | Studio via My Day  |         3634 → 3656 |               22 → 17 |        33.7 |
| slow-mobile | Studio via Request |         3635 → 3645 |               25 → 24 |        36.7 |
| slow-mobile | Request            |         2762 → 2688 |                 7 → 8 | 36.1 / 17.2 |

Excluding login, the browser issued 38 tickets compared with 39 before.
Three mobile requests hit the principal limit, compared with six
rejections in the earlier run. One desktop request had no observed
response. The shared rate window and variable spacing between visits
prevent attributing the rejection count to batching alone. The optional
Request example status endpoint still returned 404 three times.

All 18 returns met the budget (4–53 ms). Four of 30 feedback samples
missed it, all on desktop. All five slow mobile starts outside Office
still exceeded two seconds. Studio scrolling p95 was 16.7–16.8 ms.
No blank frames were observed in 3,761 navigation samples or 720 scroll
samples. The comparison gate failed.

## Earlier storage library download for direct Studio record lists

On direct Studio list links, the build adds the Dexie module to the
low-priority hints after the identity response. The route must still
match the original hash, with a positive tenant ID, an object, the
records view or no explicit view and no record parameter. Offline,
Save-Data and 2G sessions skip the hint. The browser downloads static
code. Only the authorized workspace opens IndexedDB and requests data.
The five ordinary Studio page hints and their budget remain unchanged.

The build check locates the library in the measured Studio records
graph, excludes it from the private shell and rejects an early workspace
runtime hint. It failed against the preceding build. The new graph
still has 44 assets and 490,420 gzip bytes. The HTML grew from 2,371 to
2,564 bytes with Brotli quality 11.

### Choosing the download order

Three interleaved slow mobile probes per variant used local HTML served
by the loopback adapter and all other assets and APIs from the isolated
NAS. The first setup round did not match the runner's cold query string
and was excluded after checking actual request start times. The three
valid rounds used fresh contexts with the same 100,000 contacts, 150 ms
latency, 200,000 B/s down, 93,750 B/s up and no CPU throttling. The table
shows milliseconds since navigation and includes all three useful times.

| Variant                          | Median Dexie end | Median first manifest start | Useful list        | Median useful |
| -------------------------------- | ---------------: | --------------------------: | ------------------ | ------------: |
| Original                         |             2963 |                        3227 | 3645 / 3645 / 3673 |          3645 |
| Replica runtime and dependencies |             2138 |                        2451 | 3582 / 3573 / 3621 |          3582 |
| Dexie only                       |             2052 |                        2762 | 3454 / 3491 / 3529 |          3491 |

The full runtime variant started the manifest earliest but also started
two background pulls before the list in each trace. With Dexie alone
one pull started before the list. The median useful time improved by
154 ms compared with the original. One of the Dexie-only row clicks
missed the feedback target at 53.8 ms. The timings do not isolate D1
latency or prove the cause of every difference.

### Isolated NAS verification

With the generated HTML served by the NAS instead of the local adapter
override, three fresh Studio → My Day → Studio runs loaded the list in
3,522 / 3,582 / 3,595 ms. The preceding batched build's three runs
measured 3,698 / 3,609 / 3,606 ms. This 27 ms median difference is small
relative to run-to-run variation. The larger controlled result did not
fully carry over. The cold budget still fails. Dexie started at
1,126 / 977 / 988 ms. The three returns took 13 / 14 / 18 ms and the
first visible row selection took 36.1 / 34.0 / 33.2 ms. Each journey
used two tickets with no missing responses or HTTP 429.

The final loop in each profile opened Studio, Request, Office, Pages and
Flows twice and ended in Studio. Times are milliseconds and returns
appear in visit order.

| Profile     | Cold Studio | Six returns               | Slowest control | Scroll p95 |
| ----------- | ----------: | ------------------------- | --------------: | ---------: |
| Desktop     |         838 | 22 / 13 / 6 / 5 / 12 / 17 |            39.0 |       16.7 |
| Mobile      |         842 | 21 / 9 / 4 / 5 / 10 / 27  |            34.7 |       16.7 |
| Slow mobile |        3475 | 21 / 12 / 5 / 5 / 10 / 16 |            37.3 |       16.8 |

All 18 returns and 21 control samples met their targets. There were no
blank frames among 2,996 navigation and 360 scroll samples. The loops
used two tickets each with no throttling or missing responses. Two
optional Request example status reads returned 404. Only the slow
mobile cold gate failed in these loops. The browser host had less
concurrent work than in the previous loop comparison. The independent
18-session test grid above predates the storage hint. Its three rejections
remain an open issue.

The isolated NAS matched 104 raw and 97 encoded responses. The final
Admin build reused the unchanged embedded Flows output. No Preview or
production changes were made.

Admin type checking, six startup tests, 81 navigation and build tests
and the offline browser checks passed. The latter covered cached
translations and notifications, sidebar icons, record validation,
installation instructions and first-use filters.

## Flows dashboard script and first statistics read

The local comparison uses Chromium with fresh contexts, blocked service workers
and the isolated NAS fixture over HTTP/1. The route is Flows → My Day → Flows
with `--flows-routes` and synthetic tenant 18. Mobile emulates 390 × 844 at
DPR 2. Slow mobile adds 150 ms latency and 200,000 / 93,750 B/s down / up.
There is no CPU throttling. These are local observations only. Neither
Preview nor production was changed.

A direct Flows link with a positive tenant ID hints the fingerprinted
dashboard script at low priority after the startup identity response.
Offline, Save-Data, 2G and route changes suppress the hint. Disabled
builds omit it. The host timeline now counts the same-origin script.
The 141,847-byte transfer moved from the frame into the host. The frame
still recorded a 300-byte revalidation. The gain comes from overlapping
work, without reducing the script size.

Only an authorized mount starts the user read. A matching organization
and valid user allow the statistics GET to begin while the frame loads.
The validated bridge can consume each read once, in order, within five
seconds. A pending request transfers cancellation to the frame. A failed
speculative read falls back to the normal request. Session and tenant
changes, writes, custom requests for these resources and frame detachment
discard unclaimed reads. No response is persisted.

An intermediate version reused only completed statistics reads. It made
two dashboard requests on both unthrottled profiles. The final version
also shares the in-flight GET.

| Slow mobile build          | Cold to useful (ms) | Median (ms) | Median from frame scripts ending to useful (ms) |
| -------------------------- | ------------------- | ----------: | ----------------------------------------------: |
| Before                     | 3598 / 3590 / 3613  |        3598 |                                             224 |
| Script hint alone          | 2986 / 2980 / 3021  |        2986 |                                             297 |
| Hint and shared statistics | 2821 / 3020 / 2971  |        2971 |                                             148 |

The final median improved by 627 ms (17.4%). The frame started later in
two final runs. The 15 ms difference in overall medians between the two
optimizations is too small to attribute reliably to the statistics change.
All three slow starts exceeded 2 s.

| Final profile | Cold (ms) | Flows return (ms) | Workflow search feedback (ms) | Template search feedback (ms) |
| ------------- | --------: | ----------------: | ----------------------------: | ----------------------------: |
| Desktop       |       556 |                21 |                            30 |                            31 |
| Mobile        |       479 |                22 |                            36 |                            32 |
| Slow mobile   | 2821–3020 |             15–20 |                         31–36 |                         29–32 |

Each of the five final visits made one user and one statistics request.
No blank frames appeared in 1,135 navigation samples. The first Templates
route frame still took 82–198 ms, separately from search feedback.
All 15 journey tickets returned without throttling. Each login recorded one
ticket without an observed response. These short runs do not resolve the
earlier multi-session throttling results.

The build reused unchanged embedded Flows assets. Verification matched
104 raw and 97 encoded NAS responses. Admin type checking, 57 focused
Admin tests, 81 navigation and build tests and offline browser checks passed.

## Request editor subscriptions and repeated cold visits

A fresh Request visit could open the sidebar connection and immediately
replace it when the lazy editor subscribed to integrations. In the first
desktop test grid the second request started 2 ms after the first. The
provider now joins the tenant room when access and scope are confirmed
on the editor route. The sidebar can include integrations in its first
ticket. The workspace retains its own event filtering, refresh and draft
handling. The 500 ms deadline, server permission checks, hub capacity
and principal limit are unchanged.

Three separate Request → My Day → Request desktop visits per build
used the same isolated NAS, synthetic principal and fresh Chromium
contexts. Timing values are milliseconds.

| Build                | Cold visits     | Returns      | Ticket requests | No observed response |
| -------------------- | --------------- | ------------ | --------------: | -------------------: |
| Before               | 822 / 740 / 836 | 20 / 20 / 13 |               9 |                    2 |
| Earlier subscription | 861 / 773 / 652 | 11 / 24 / 18 |               6 |                    0 |

All six visits finished without ticket throttling. The two missing
responses corresponded to canceled requests. All 12 feedback samples
were below 50 ms. The cold samples overlap and do not establish a
repeatable loading improvement.

The navigation gate now fails independent journeys as well as the
workspace loop on a realtime ticket HTTP 429. It checks the whole
journey so rejections between steps count. An observed step rejection
is reported at that step only. Login counts remain separate.
Historical reports can be compared again with the updated gate.

### Five-module comparison

Both matrices used desktop, mobile and slow mobile in that order with
the same local setup as the Flows comparison. Each profile started
six fresh contexts. Studio used the 100,000-contact collection. The
initial candidate run lost its local API process during mobile Office.
The adapter returned HTTP 502. That incomplete attempt is retained
separately. The dedicated container restarted automatically. The API
and auth health checks and the served HTML hashes were verified before
repeating all three profiles. The cause of the process exit is unknown.

With the earlier subscription alone, slow mobile Request made five
ticket requests. The first tenant ticket lacked the sidebar topics.
The sidebar joined 97 ms later. Subsequent navigation replaced the
connection again. This intermediate test grid recorded 40 journey ticket
requests and three principal rejections, versus 39 and five before.

The final version removes the separate 200 ms Request deadline. It
uses the existing 500 ms window from the first eligible listener,
including time spent waiting for branding. A complete topic set
ends the wait immediately. Without a sidebar the first hint can arrive
up to 300 ms later than with the intermediate version. Data reads
proceed independently. No live addition or reconnect waits for this timer.

Three independent slow mobile Request visits with the shared deadline
used two tickets each, one personal and one combined tenant ticket.
All six received responses without throttling. Cold visits took 2,709,
2,767 and 2,706 ms. Returns took 9, 13 and 8 ms.

The following table compares the original build with the final version.
Times are milliseconds. Feedback covers the two search inputs in Flows,
row interaction on return in Studio, and opening and return controls
elsewhere. The cold budget applies to each first visit.

| Profile     | Route              | Cold before → after | Return after | Feedback after |
| ----------- | ------------------ | ------------------: | -----------: | -------------: |
| desktop     | Office             |           817 → 350 |            6 |    16.3 / 14.7 |
| desktop     | Pages              |           533 → 452 |            6 |    32.4 / 17.4 |
| desktop     | Flows              |           567 → 450 |           21 |    27.0 / 32.0 |
| desktop     | Studio via My Day  |           981 → 907 |           23 |           35.5 |
| desktop     | Studio via Request |           817 → 850 |           22 |           31.4 |
| desktop     | Request            |           971 → 788 |           15 |    35.8 / 15.7 |
| mobile      | Office             |           421 → 397 |            9 |    15.1 / 15.4 |
| mobile      | Pages              |           480 → 531 |            7 |    41.4 / 15.6 |
| mobile      | Flows              |           463 → 419 |           17 |    34.0 / 32.0 |
| mobile      | Studio via My Day  |           836 → 889 |           21 |           36.9 |
| mobile      | Studio via Request |           859 → 808 |           20 |           36.2 |
| mobile      | Request            |           538 → 619 |           10 |    48.7 / 15.6 |
| slow-mobile | Office             |         1998 → 2002 |            8 |    14.2 / 14.6 |
| slow-mobile | Pages              |         2162 → 2154 |            5 |    37.5 / 16.2 |
| slow-mobile | Flows              |         3023 → 2980 |           13 |    32.0 / 32.0 |
| slow-mobile | Studio via My Day  |         3480 → 3465 |           26 |           37.2 |
| slow-mobile | Studio via Request |         3459 → 3482 |           17 |           32.8 |
| slow-mobile | Request            |         2709 → 2760 |           13 |    36.7 / 13.9 |

All 18 returns took 5–26 ms and all 30 controls met the feedback target
(maximum 48.7 ms). The six Studio scroll samples had p95 frame intervals
of 16.7–16.8 ms. There were no blank frames in 3,719 navigation samples
or 720 scroll samples. All six slow mobile cold starts missed the budget,
including Office by 2 ms. Three optional Request example status calls
returned HTTP 404.

Journey ticket counts changed from 39 to 37. The final 37 had three
principal rejections and no missing responses. Two rejections occurred
on mobile Office and one on slow mobile Flows. Each profile also had one
login attempt without an observed response. The API counts both issuance
and upgrades toward 30 attempts per minute per principal. The shared
window, restart and timing differences preclude attributing the change
in rejections to the patch. An early rejection can also suppress later
attempts. The comparison gate failed on seven of 18 journeys, down from
nine when evaluating both sets with the updated gate. No limit changed.

### Studio save recovery

Six additional browser runs on the intermediate build used the disposable
Studio row after returning from My Day. All six preserved the draft
through an injected local failure, confirmed the retry, cleared the
outbox and showed the value after reload. Lost acknowledgements replayed
the original mutation. Simulated HTTP 422 responses retained the edit
and the explicit replacement succeeded against the NAS. The probes
simulate failure responses and do not validate server rejection logic.
The timings below measure visual feedback in milliseconds. They exclude
server persistence time.

| Failure          | Profile     | Local rejection | Retry | Retry after server rejection |
| ---------------- | ----------- | --------------: | ----: | ---------------------------: |
| lost-ack         | desktop     |            15.8 |  15.7 |                            — |
| lost-ack         | mobile      |            13.6 |  14.3 |                            — |
| lost-ack         | slow-mobile |            14.2 |   7.7 |                            — |
| server-rejection | desktop     |            13.9 |  14.4 |                         15.0 |
| server-rejection | mobile      |            15.4 |  16.3 |                         15.2 |
| server-rejection | slow-mobile |            16.3 |  15.7 |                         16.9 |

The final Admin build reused the embedded Flows output. Type checking,
246 Request and realtime tests, 82 navigation and build tests, build
budgets and the offline browser checks passed. The isolated NAS matched
104 raw and 97 encoded responses. All results are local. No Preview or
production deployment took place.

## Loading administration providers on first use

The shared Admin shell used to instantiate the tenant and identity
providers for every route. It now imports the provider factory on the
first users or tenants operation. Each API client owns its providers.
An owner change, logout or active tenant change while loading cancels
the queued operation before it can use different credentials. Public
document reads still use the ordinary API directly. The build checks
both deferred files against the private shell, Studio and My Day graphs.
The service worker keeps their static dependencies available offline.

In a local desktop browser, Office requested neither provider file.
Navigating to Users downloaded each once and rendered a user row without
a page exception. Both identity list GETs returned 200. The user list
retains its initial realtime catch-up. The separate offline test verifies
cached JavaScript responses without opening an authenticated session.

An earlier diagnostic tried four React preload order and priority
variants by changing only the cold HTML in the loopback adapter. Each
moved React's download earlier but Office took 2,063–2,104 ms compared
with 1,968 ms in the control. No priority change was retained.

### Paired NAS observations

The private shell fell from 297,238 to 295,022 gzip bytes. The isolated
NAS served the built HTML for both versions in the following alternating
Office and Pages visits. Each visit used a fresh slow mobile Chromium
context with blocked service workers, a 390 × 844 viewport at DPR 2,
150 ms latency, 200,000 B/s down and 93,750 B/s up over HTTP/1.
There was no CPU throttle. The host was also building and running local
checks during part of the baseline. Times are milliseconds.

| Route  | Before             | After              | First visit JS transfer before → after (bytes) |
| ------ | ------------------ | ------------------ | ---------------------------------------------: |
| Office | 1993 / 1965 / 2022 | 1995 / 2005 / 1972 |                                254305 → 252430 |
| Pages  | 2152 / 2160 / 2135 | 2145 / 2153 / 2134 |                                254436 → 252544 |

Office's median moved by +2 ms and Pages by −7 ms. The smaller transfer
is reproducible. The timings overlap. One Office and three Pages cold
visits missed the target in each build. All twelve returns took 4–12 ms
with no blank frames or rejected tickets.

### Independent test grid

The baseline is the final Request subscription build above. The candidate
repeated its six journeys per profile with the same isolated NAS, tenant
and 100,000-contact collection. All times are milliseconds. Feedback
uses the same controls and row probes as the previous comparison.

| Profile     | Route              | Cold before → after | Return after | Feedback after |
| ----------- | ------------------ | ------------------: | -----------: | -------------: |
| desktop     | Office             |           350 → 431 |            7 |    13.7 / 15.6 |
| desktop     | Pages              |           452 → 464 |            6 |    38.8 / 15.6 |
| desktop     | Flows              |           450 → 498 |           16 |    39.0 / 31.0 |
| desktop     | Studio via My Day  |          907 → 1000 |           15 |           33.4 |
| desktop     | Studio via Request |           850 → 902 |           24 |           40.6 |
| desktop     | Request            |           788 → 753 |           23 |    37.7 / 15.1 |
| mobile      | Office             |           397 → 447 |            7 |    15.2 / 15.8 |
| mobile      | Pages              |           531 → 512 |            4 |    40.4 / 15.3 |
| mobile      | Flows              |           419 → 512 |           15 |    31.0 / 31.0 |
| mobile      | Studio via My Day  |           889 → 776 |           12 |           33.6 |
| mobile      | Studio via Request |           808 → 760 |           13 |           42.2 |
| mobile      | Request            |           619 → 574 |            9 |    32.4 / 15.7 |
| slow-mobile | Office             |         2002 → 1988 |            7 |    15.0 / 16.4 |
| slow-mobile | Pages              |         2154 → 2146 |            9 |    41.8 / 15.4 |
| slow-mobile | Flows              |         2980 → 2814 |           12 |    33.0 / 33.0 |
| slow-mobile | Studio via My Day  |         3465 → 3459 |           25 |           37.8 |
| slow-mobile | Studio via Request |         3482 → 3605 |           24 |           31.4 |
| slow-mobile | Request            |         2760 → 2754 |           11 |    38.3 / 17.5 |

The candidate passed 13 cold checks versus 12 previously. All 18 returns
took 4–25 ms. All 30 feedback samples passed with a maximum of 42.2 ms.
Studio scroll p95 was 16.7–16.8 ms. There were no blank frames in 3,711
navigation and 720 scroll samples. The single slow mobile Office result
below 2 s is borderline given the paired observations.

Both sets issued 37 journey tickets with three HTTP 429 responses and
no missing responses. The candidate rejections were on mobile Studio
and Request. Three optional Request example reads returned HTTP 404.
The gate failed on eight journeys versus seven previously because the
throttling and slow starts affected different journeys. The measurements
do not establish that the smaller shell improved every route. Studio via
Request on slow mobile took 123 ms longer than the previous observation.
All measurements were local. Neither Preview nor production was changed.

Admin type checking, 190 focused tests, 82 navigation and build tests,
build budgets and offline Chromium checks passed. The build reused the
unchanged embedded Flows output. The NAS matched 106 raw and 99 encoded
responses.

## Studio sync requests during foreground refresh

A foreground refresh can finish scanning the outbox before an edit
commits. If the immediate background timer fires during the pull, the
foreground owner still holds the Web Lock. On completion a full refresh
previously scheduled the next check 60 seconds later. The coordinator
now schedules an immediate pass when a request is pending. The lock,
authorization checks, durable mutation IDs and ordinary idle intervals
are unchanged. A long foreground pull can still delay delivery until
the lock is available.

The regression in `src/local-data/sync.test.ts` holds a pull open,
commits an edit and lets the scheduled wake-up run before releasing
the pull. Before the fix the transport saw no push within the one-second
assertion window. After the fix it saw the expected mutation once and
the queue drained. The 60 seconds come from the scheduler code.
The browser recovery runs below exercise separate failure scenarios.

### Isolated NAS measurements

Local Chromium used the separate NAS fixture and the 100,000-contact
tenant. Studio → My Day → Studio used a fresh context per run with
service workers blocked, 390 × 844 CSS pixels, DPR 2, 150 ms latency,
200,000 bytes/s down, 93,750 bytes/s up and no CPU throttling.
The previous build ran first. Local compilation and checks overlapped
part of the baseline. Each cell gives three observations in milliseconds.

| Build  |               Cold |       Return |       Row feedback |         Scroll p95 |
| ------ | -----------------: | -----------: | -----------------: | -----------------: |
| Before | 3434 / 3490 / 3625 | 21 / 22 / 14 | 42.4 / 43.8 / 35.4 | 16.7 / 16.7 / 16.7 |
| After  | 3587 / 3461 / 3459 | 13 / 25 / 19 | 40.4 / 37.0 / 33.2 | 16.8 / 16.8 / 16.8 |

All six cold starts missed the target. There were no sampled blank
frames or ticket rejections in these six visits. The change addresses
pending writes. These observations do not demonstrate a cold-start gain.

Two exploratory local adapter experiments were discarded. In eight
interleaved visits the existing hints took 3453–3458 ms and the three
additional table preload variants took 3459–3533 ms. In six more visits
moving the initial idle check from 250 to 1000 ms gave 3408–3532 ms
versus 3457–3588 ms. The ranges overlapped and delaying initial sync
would postpone collecting remote changes.

### Save recovery

| Failure          | Profile     | Local rejection | Retry | Retry after server rejection |
| ---------------- | ----------- | --------------: | ----: | ---------------------------: |
| lost-ack         | desktop     |            13.8 |  15.9 |                            — |
| lost-ack         | mobile      |            14.7 |  14.8 |                            — |
| lost-ack         | slow-mobile |            15.8 |  15.7 |                            — |
| server-rejection | desktop     |            14.3 |  15.5 |                         13.2 |
| server-rejection | mobile      |            15.1 |  14.8 |                         15.9 |
| server-rejection | slow-mobile |            13.9 |  15.9 |                         14.3 |

Times are visual feedback in milliseconds following the return to
Studio. The first desktop attempt encountered HTTP 500 during login
when the dedicated local API exited with status 1. The container
restarted automatically. API and auth checks passed and both HTML
files matched the build before repeating that case. The underlying
exit cause is unresolved. The interrupted attempt is excluded above.

All six completed scenarios retained the draft after simulated local
storage failure, cleared the outbox after acknowledgment and showed
the saved value after reload. A lost acknowledgment replayed the same
mutation. An injected HTTP 422 preserved the rejected edit for a
replacement. Feedback measures the UI response, not server latency.

### Five-module rerun after the queue change

The previous provider build is the baseline. The new build reused
the unchanged embedded Flows output. Admin type checking, 263 local
data tests and the build budgets passed. The isolated server matched
106 raw and 99 encoded responses. Conditions and route order follow
the preceding five-module comparison. Times are in milliseconds.

| Profile     | Route              | Cold before → after | Return after | Feedback after |
| ----------- | ------------------ | ------------------: | -----------: | -------------: |
| desktop     | Office             |           431 → 368 |           11 |    15.7 / 15.0 |
| desktop     | Pages              |           464 → 469 |            7 |    38.3 / 15.1 |
| desktop     | Flows              |           498 → 481 |            8 |    32.0 / 27.0 |
| desktop     | Studio via My Day  |          1000 → 923 |           15 |           36.2 |
| desktop     | Studio via Request |           902 → 806 |           25 |           32.8 |
| desktop     | Request            |           753 → 893 |           22 |    37.6 / 15.7 |
| mobile      | Office             |           447 → 346 |            7 |    16.9 / 15.4 |
| mobile      | Pages              |           512 → 450 |            4 |    31.4 / 15.4 |
| mobile      | Flows              |           512 → 481 |           16 |    29.0 / 31.0 |
| mobile      | Studio via My Day  |           776 → 783 |           14 |           37.3 |
| mobile      | Studio via Request |           760 → 826 |           21 |           34.5 |
| mobile      | Request            |           574 → 550 |            8 |    36.9 / 17.7 |
| slow-mobile | Office             |         1988 → 1966 |            4 |    15.6 / 15.0 |
| slow-mobile | Pages              |         2146 → 2136 |            5 |    35.6 / 15.3 |
| slow-mobile | Flows              |         2814 → 2955 |            7 |    35.0 / 28.0 |
| slow-mobile | Studio via My Day  |         3459 → 3614 |           23 |           34.4 |
| slow-mobile | Studio via Request |         3605 → 3483 |           25 |           34.8 |
| slow-mobile | Request            |         2754 → 2709 |           12 |    39.7 / 14.6 |

In both matrices 13 of 18 cold starts passed. On slow mobile only
Office passed with 34 ms to spare in the new run. The new build had
18 returns in 4–25 ms and all 30 control feedback samples at or below
39.7 ms. No blank frames were observed in 3,718 navigation and 720
scroll samples. No scroll frame exceeded 50 ms.

The new test grid recorded five HTTP 429 responses across four mobile
journeys out of 35 realtime ticket requests, versus three out of 37
previously. No ticket responses were missing. Three optional Request
example reads returned HTTP 404. Nine journeys failed the combined
gate including the five slow cold starts. The runs used the same
synthetic principal across successive sessions. They do not establish
the incidence of throttling in normal use. All evidence here is local.
Neither Preview nor production was changed.

## Realtime cooldown after leaving a screen

A ticket rejection can reach the subscriber after navigation has
disposed it. The coordinator previously discarded that HTTP 429 and
another room could ask for a ticket immediately. It now remembers a
parsed rejection until the applicable deadline even when the original
room has gone away. Only an explicitly principal-scoped limit applies
to other rooms. The disposed room stays stopped. Logout and owner
changes invalidate the scope. This does not recover a response that
was canceled before the client received the error.

A regression test disposes a platform listener, delivers a late
principal rejection with a 75-second deadline, then mounts a tenant
listener. Before the fix the mock saw two calls before expiry instead
of one. Afterward the second request waited until expiry. Changing
the principal before delivering the old failure allowed the new
session to connect immediately. The 121 realtime and API client tests,
Admin type check and bundle budgets passed.

The local API applies its existing 30 attempts per 60 seconds per
principal to both ticket requests and WebSocket upgrades. Each browser
context has its own in-memory cooldown. Six journeys with fresh
contexts use the same synthetic account and can approach the limit in
a single profile. The independent sessions below are intentionally
kept separate from the continuous navigation test.

### Continuous navigation on the isolated NAS

Each profile used one authenticated document for Studio, Request,
Office, Pages and Flows in order, then the same five screens and a
final return to Studio. Studio used the 100,000-contact collection.
Times are in milliseconds.

| Profile     | First Studio before → after |        Six returns before |         Six returns after |
| ----------- | --------------------------: | ------------------------: | ------------------------: |
| Desktop     |                  867 → 1056 | 31 / 13 / 9 / 8 / 15 / 26 | 35 / 13 / 9 / 9 / 16 / 26 |
| Mobile      |                   868 → 852 | 17 / 10 / 6 / 4 / 20 / 29 |  25 / 8 / 8 / 6 / 15 / 23 |
| Slow mobile |                 3575 → 3447 |   18 / 9 / 5 / 4 / 6 / 15 |  16 / 9 / 4 / 5 / 15 / 26 |

Each completed loop made two ticket requests with two responses and
no throttling. The separate login context in each run closed with one
ticket request outstanding. No blank frames were sampled. All 18
returns per build met the threshold. The first Studio visit on slow
mobile missed two seconds on both builds. These healthy loops do not
exercise the late HTTP 429 branch. The automated regression covers it.

The first candidate attempt failed during login. The Wrangler API
log at 21:45:32 UTC on December 12 recorded a ProxyController error
from ProxyWorker with cause `Network connection lost.` just before
exit status 1. The local frontend then reported connection resets
and a refused connection to port 8787. This establishes the immediate
error, not the underlying reason for the disconnect. The isolated
container restarted automatically. Health checks and the two HTML
hashes passed before repeating the run. The interrupted attempt is
kept separately.

### Independent sessions after the cooldown change

The prior queue fix is the baseline. Both builds used the same profile
order, Studio data, browser and isolated local topology. Each profile
created six measured contexts. Control feedback and readiness are in
milliseconds. The local candidate matched 106 raw and 99 encoded assets.

| Profile     | Route              | Cold before → after | Return after | Feedback after |
| ----------- | ------------------ | ------------------: | -----------: | -------------: |
| desktop     | Office             |           368 → 330 |            8 |    14.7 / 15.7 |
| desktop     | Pages              |           469 → 504 |            7 |    34.1 / 15.5 |
| desktop     | Flows              |           481 → 515 |           25 |    34.0 / 31.0 |
| desktop     | Studio via My Day  |           923 → 768 |           16 |           38.0 |
| desktop     | Studio via Request |           806 → 902 |           21 |           41.1 |
| desktop     | Request            |           893 → 760 |           16 |    38.7 / 15.3 |
| mobile      | Office             |           346 → 381 |            8 |    13.6 / 15.5 |
| mobile      | Pages              |           450 → 397 |            7 |    35.8 / 15.2 |
| mobile      | Flows              |           481 → 513 |           19 |    34.0 / 31.0 |
| mobile      | Studio via My Day  |           783 → 886 |           24 |           33.0 |
| mobile      | Studio via Request |           826 → 876 |           27 |           31.5 |
| mobile      | Request            |           550 → 619 |           14 |    36.5 / 15.3 |
| slow-mobile | Office             |         1966 → 1985 |           18 |    15.5 / 15.0 |
| slow-mobile | Pages              |         2136 → 2146 |            9 |    38.0 / 15.0 |
| slow-mobile | Flows              |         2955 → 2972 |            7 |    34.0 / 32.0 |
| slow-mobile | Studio via My Day  |         3614 → 3606 |           21 |           32.7 |
| slow-mobile | Studio via Request |         3483 → 3575 |           14 |           39.1 |
| slow-mobile | Request            |         2709 → 2702 |           10 |    35.9 / 15.4 |

The candidate passed 13 of 18 cold starts, matching the prior count.
Only Office was under two seconds on slow mobile, by 15 ms. All 18
returns took 7–27 ms. All 30 control responses took at most 41.1 ms.
No blank frames were observed across 3,724 navigation and 720 scroll
samples. No scroll frame exceeded 50 ms.

The adapter observed two principal-scoped ticket rejections out of
38 requests, compared with five out of 35 previously. No ticket
responses were missing in the measured journeys. Mobile Pages and
slow mobile Flows hit the limit. Three optional Request example
reads returned HTTP 404. Six journeys failed the gate because one
slow start also hit the ticket limit. The quota window and previous
requests differed across runs. The observed rejection counts do not
establish a causal improvement. All measurements were local. Neither
Preview nor production was changed.

## Loading the default CSV encoder on first export

The Studio records route inherited the default CSV encoder through
the list controller even though Studio also has its own export action.
The existing ra-core 5.15.2 patch now defers the browser ESM encoder
until the default exporter runs. The CommonJS entry is unchanged.
Using the callback API left the returned promise pending after the
download. The ESM exporter now awaits the encoder's promise API before
calling the original download helper. No tenant, record or permission
reads changed.

The build check requires a separate CSV module outside the static
Studio records graph and in the service worker precache. This defers
the work on the first route while preserving offline exports. An
installed worker still downloads the module when filling its cache.
The export test checks the resource filename and CSV quoting with a
comma, accented text and double quotes. The Chromium offline check
loads the built encoder after disconnecting and verifies the same
content. The type check, bundle budgets, 53 focused tests and offline
checks passed. The build reused the unchanged embedded Flows output.

| Static dependency graph | Gzip bytes before → after | Brotli bytes before → after | Requests |
| ----------------------- | ------------------------: | --------------------------: | -------: |
| Studio records          |           488213 → 485846 |             463595 → 461307 |       44 |
| Private shell           |           295018 → 295029 |             277669 → 277673 |       20 |
| Office                  |           312650 → 312658 |             294484 → 294483 |       28 |
| Pages                   |           313920 → 313932 |             295949 → 295955 |       25 |
| Request                 |           329117 → 329129 |             310397 → 310408 |       33 |

### Local browser comparison

The baseline was the build with the late realtime cooldown fix.
Both runs used the isolated NAS application with the same 100,000
synthetic contacts and six independent Chromium contexts per profile.
The slow mobile profile used 150 ms latency and 200,000 bytes/s
downstream. Service workers were blocked in these timing runs. Values
are in milliseconds.

| Profile     | Route              | Cold before → after | Return after | Feedback after |
| ----------- | ------------------ | ------------------: | -----------: | -------------: |
| desktop     | Office             |           330 → 408 |           11 |    15.0 / 15.9 |
| desktop     | Pages              |           504 → 498 |            5 |    37.0 / 15.6 |
| desktop     | Flows              |           515 → 516 |           16 |    33.0 / 31.0 |
| desktop     | Studio via My Day  |           768 → 878 |           29 |           30.6 |
| desktop     | Studio via Request |           902 → 867 |           21 |           38.0 |
| desktop     | Request            |           760 → 636 |           16 |    38.4 / 14.8 |
| mobile      | Office             |           381 → 448 |            7 |    15.6 / 14.7 |
| mobile      | Pages              |           397 → 501 |            4 |    40.3 / 13.6 |
| mobile      | Flows              |           513 → 531 |           20 |    40.0 / 32.0 |
| mobile      | Studio via My Day  |           886 → 772 |           23 |           31.7 |
| mobile      | Studio via Request |           876 → 837 |           19 |           41.1 |
| mobile      | Request            |           619 → 554 |           12 |    37.0 / 15.6 |
| slow-mobile | Office             |         1985 → 1991 |            7 |    17.0 / 15.1 |
| slow-mobile | Pages              |         2146 → 2137 |            7 |    37.7 / 14.6 |
| slow-mobile | Flows              |         2972 → 2820 |           21 |    30.0 / 32.0 |
| slow-mobile | Studio via My Day  |         3606 → 3516 |           24 |           33.1 |
| slow-mobile | Studio via Request |         3575 → 3480 |           21 |           37.4 |
| slow-mobile | Request            |         2702 → 2702 |            7 |    38.9 / 14.7 |

None of the 18 cold asset lists included the CSV encoder. All six
Studio cold observations used 400505 module JS bytes versus 402585
previously. Both slow Studio samples improved by 90–95 ms, while
desktop via My Day took 110 ms longer. The byte reduction alone would
account for about 10 ms at the configured downstream rate. One sample
per case cannot establish a consistent timing improvement.

Both builds passed 13 of 18 cold starts. Only Office passed on slow
mobile with 9 ms to spare. All 18 returns took 4–29 ms and all 30
control feedback samples took at most 41.1 ms. No blank frames were
observed in 3,724 navigation and 720 scroll samples. No scroll frame
exceeded 50 ms. The new run recorded three mobile HTTP 429 responses
out of 37 journey tickets versus two out of 38 previously. No ticket
responses were missing. Three optional Request example reads returned
HTTP 404. Eight journeys failed the gate, including the five slow
starts. The 82 measurement and build tests passed. The isolated NAS
matched 107 raw and 100 encoded responses including the encoder.
No Preview or production changes were made.

## Pages query cost and shared Admin startup

### Listing visible pages

The previous query combined ownership with a correlated grant check
under an OR. In SQLite the tenant/owner/update index only constrained
the tenant. The new query limits the owner's branch and the shared
branch separately to the newest 200 matches, merges the two sets, then
loads summaries for the newest 200. Each branch applies title and body
search before its limit. An owned page with a redundant grant is
included once as owner. Shared rows require an active principal,
membership and tenant, a grant on the root and a matching tenant on
the page. There is no new access cache. No migration is needed.

A local SQLite plan before ANALYZE showed that an ordinary join could
still start with every page in the tenant. CROSS JOIN keeps the
grant lookup before the page lookup on SQLite. The local plan used
`pages_tenant_owner_updated` for the owner, `page_shares_principal`
for the grants and `pages_root` for each granted root. A large shared
subtree can still require scanning its descendants. Substring search
can still visit every visible page. The cutoff remains 200 and equal
timestamps have no specified secondary ordering.

The regression in `apps/api/test/pages.test.ts` uses the D1 emulator
with project migrations and 100,000 synthetic pages in one tenant.
The actor owned 10,000 pages and had editor grants on another 100
roots plus a redundant grant on an owned page. The measurements below
come from D1 statement metadata. They exclude the prior tenant
resolution. They are not remote D1 observations.

| Operation       | Previous rows read | New rows read | Regression ceiling |
| --------------- | -----------------: | ------------: | -----------------: |
| Latest 200      |             110901 |          1009 |              <3000 |
| Search for 9999 |             100001 |         10310 |             <20000 |

The test also checks order, unique IDs, ownership, the shared role
and removal from search and browsing after revocation. All 66 Pages
API tests and API type checking passed. An independent in-memory SQLite
probe with seven runs per query and a simplified identity schema
returned identical rows. Without ANALYZE, median list time changed from
34.39 to 0.52 ms and search from 17.10 to 2.23 ms. These timings do
not represent HTTP latency.

### Assistant bar

The bar now imports only the provider store. The public plugin
assistant entry re-exports that same store. Plugin input validation
stays with its consumers and remains in the offline shell. The build
gate checks that validation stays out of the Studio records and My Day
startup graphs. The private shell changed from 295029 to 293541 gzip
bytes and Studio records from 485846 to 484371. This is a small
transfer reduction. The change preserves the configured inference
provider and model.

The shared package passed 26 tests, including replacement and stale
close through both import paths. Admin passed 202 assistant and
plugin frame tests. Both type checks, bundle budgets and the offline
browser smoke test passed. The build reused unchanged embedded Flows
output. The dedicated NAS matched 108 raw and 101 encoded responses.

### Browser comparison on the isolated NAS

The first test grid compares the CSV build with the smaller assistant
bar using the same previously compiled API. Source file checksums
matched, but the NAS launcher had released the compiler and its active
worker artifact still contained the older SQL. The runs therefore
isolate the frontend change. The conditions match the previous CSV
comparison, including 100,000 synthetic Studio contacts, six fresh
contexts per profile and no service worker. Values are in milliseconds.

| Profile     | Route              | Cold before → after | Return after | Feedback after |
| ----------- | ------------------ | ------------------: | -----------: | -------------: |
| desktop     | Office             |           408 → 417 |           24 |    13.9 / 16.0 |
| desktop     | Pages              |           498 → 481 |            8 |    40.9 / 16.7 |
| desktop     | Flows              |           516 → 497 |           19 |    29.0 / 29.0 |
| desktop     | Studio via My Day  |          878 → 1001 |           27 |           37.3 |
| desktop     | Studio via Request |           867 → 887 |           21 |           35.9 |
| desktop     | Request            |           636 → 792 |           17 |    40.3 / 17.1 |
| mobile      | Office             |           448 → 382 |            5 |    16.4 / 14.3 |
| mobile      | Pages              |           501 → 430 |            7 |    41.8 / 13.8 |
| mobile      | Flows              |           531 → 432 |           22 |    32.0 / 32.0 |
| mobile      | Studio via My Day  |           772 → 929 |           25 |           41.0 |
| mobile      | Studio via Request |           837 → 910 |           19 |           31.7 |
| mobile      | Request            |           554 → 607 |           15 |    43.0 / 15.7 |
| slow-mobile | Office             |         1991 → 1964 |            6 |    13.6 / 13.9 |
| slow-mobile | Pages              |         2137 → 2135 |            5 |    36.9 / 15.3 |
| slow-mobile | Flows              |         2820 → 2804 |           10 |    34.0 / 31.0 |
| slow-mobile | Studio via My Day  |         3516 → 3356 |           15 |           33.2 |
| slow-mobile | Studio via Request |         3480 → 3466 |           22 |           33.8 |
| slow-mobile | Request            |         2702 → 2961 |           10 |    40.0 / 14.3 |

Cold module transfer decreased by 852–1386 bytes across the 18
observations. Timings moved in both directions. Both builds passed
13 of 18 cold starts. Slow mobile Office had 36 ms to spare. The
candidate's 18 returns took 5–27 ms and its 30 control interactions
took at most 43 ms. No blanks were observed in 3,721 navigation and
720 scroll samples. No scroll frame exceeded 50 ms. Both builds
recorded 37 journey ticket requests with three HTTP 429 responses
and no missing responses. The new run had one rejection in mobile
Pages and two in slow mobile Flows and Studio. Three optional Request
example reads returned HTTP 404. Six journeys failed the combined gate.

### Pages after reloading the API

Only the dedicated NAS test container was restarted. The latest
compiled worker then contained the new owned and shared query.
The first login and retry returned HTTP 503 during startup even
though basic API and auth probes already returned HTTP 200.
That incomplete attempt is kept separately. After the authorization
endpoint returned its expected redirect, all three new sessions
completed. Each made one initial GET to `/v1/pages` without an HTTP
error on that endpoint. No ticket rejections or blank frames were
observed in these three sessions.

| Profile     | Cold with previous API | Cold with new API | Return | First / return feedback |
| ----------- | ---------------------: | ----------------: | -----: | ----------------------: |
| Desktop     |                    481 |               534 |      7 |             40.2 / 13.1 |
| Mobile      |                    430 |               567 |      8 |             36.3 / 14.9 |
| Slow mobile |                   2135 |              2136 |      8 |             38.3 / 14.9 |

The independent Pages check followed a service restart and did not
replay the previous journeys. These times do not show faster initial
rendering. The browser used the regular NAS Pages fixture. The 100,000
pages were in the separate D1 emulator test, while the NAS scale
fixture has 100,000 Studio contacts. PostgreSQL, Preview and production
were not exercised. Nothing was published.

## Overlapping the Pages index with shell startup

The earlier availability-only behavior is superseded for a direct
same-origin visit to `/#/pages`. While the UI downloads, a successful
identity response and enabled workspace option can now start the
ordinary authenticated GET for the first 200 summaries. The optional
read requires read scope, an active identity with one active membership
and no global roles. The endpoint still applies its tenant and page
grant checks. The request uses no-store and refuses redirects. It never
requests a document, a search or an explicit tenant.

The request can run before local lease renewal finishes. Only the
normal verified handoff can release its result to the app. The original
identity response remains available to the renewal. The startup value
expires within five seconds and is discarded on route, tenant, owner
or session changes. Disabled Pages, malformed responses, access errors
and unfinished reads do not populate the index. Taking the option
aborts any outstanding startup request. The ordinary client then owns
the read and its errors. A response that arrives during handoff could
therefore lead to a canceled request and a fresh one.

The layout consumes the summaries separately from the workspace
options query. Only a previously unused API client can initialize
its in-memory Pages cache this way. A denied index cannot be restored
from the initial result. Sidebar and workspace use the same cache.
The previous static shell was 293541 gzip bytes and this one was 293914. The bundle budgets, Admin type check and offline Chromium
checks passed. The local NAS matched 108 raw and 101 encoded files.

### Direct Pages visits

The baseline already had the optimized Pages API. Chromium ran against
the same isolated NAS through the HTTP/1 loopback adapter. Each visit
used a fresh context with service workers blocked. Slow mobile used
390 × 844 CSS pixels, DPR 2, 150 ms latency, 200000 bytes/s down and
93750 bytes/s up, without CPU throttling. The baseline ran first.
Times are in milliseconds. The gate measures the useful list.

| Build  | List request start |            Heading |        Useful list |     Return |
| ------ | -----------------: | -----------------: | -----------------: | ---------: |
| Before | 1953 / 1933 / 1959 | 1968 / 1953 / 1979 | 2134 / 2119 / 2144 | 10 / 9 / 6 |
| After  | 1437 / 1318 / 1224 | 1960 / 1951 / 1973 | 1961 / 1951 / 1973 |  4 / 5 / 5 |

The median improved by 173 ms. The fastest and slowest candidate
observations left only 49 and 27 ms of margin. Separate desktop
and mobile visits took 480 and 430 ms. An extra adapter counter
observed exactly one list request with HTTP 200 in each of three
additional visits. Desktop, mobile and slow mobile took 422, 581 and
1970 ms respectively. These probes used the ordinary NAS Pages fixture.
The separate 100,000-page database experiment above measured statement
cost only.

### Five-module comparison

The prior assistant bar test grid ran before the Pages backend restart.
The candidate test grid includes both changes. Both runs used 100,000
Studio contacts and six fresh browser contexts per profile. The rows
below are single observations, in milliseconds.

| Profile     | Route              | Cold before → after | Return after | Feedback after |
| ----------- | ------------------ | ------------------: | -----------: | -------------: |
| desktop     | Office             |           417 → 408 |           22 |    14.9 / 14.7 |
| desktop     | Pages              |           481 → 531 |            8 |    41.5 / 15.5 |
| desktop     | Flows              |           497 → 649 |           21 |    35.0 / 33.0 |
| desktop     | Studio via My Day  |         1001 → 1056 |           23 |           34.2 |
| desktop     | Studio via Request |           887 → 931 |           22 |           36.3 |
| desktop     | Request            |           792 → 770 |           17 |    39.3 / 15.8 |
| mobile      | Office             |           382 → 362 |            9 |    15.1 / 16.6 |
| mobile      | Pages              |           430 → 481 |            7 |    37.3 / 15.8 |
| mobile      | Flows              |           432 → 506 |           17 |    32.0 / 30.0 |
| mobile      | Studio via My Day  |           929 → 940 |           23 |           34.5 |
| mobile      | Studio via Request |           910 → 820 |           16 |           36.7 |
| mobile      | Request            |           607 → 605 |           13 |    41.7 / 15.0 |
| slow-mobile | Office             |         1964 → 1963 |            5 |    15.6 / 16.9 |
| slow-mobile | Pages              |         2135 → 1973 |            4 |    32.1 / 15.3 |
| slow-mobile | Flows              |         2804 → 2985 |           14 |    33.0 / 30.0 |
| slow-mobile | Studio via My Day  |         3356 → 3590 |           24 |           28.5 |
| slow-mobile | Studio via Request |         3466 → 3583 |           23 |           35.1 |
| slow-mobile | Request            |         2961 → 2655 |            7 |    35.2 / 14.0 |

The candidate passed 14 of 18 cold starts, up from 13. Office and
Pages were under two seconds on slow mobile. Flows, both Studio
journeys and Request missed. All 18 returns took 4–24 ms and all 30
control samples took at most 41.7 ms. No blanks were observed in
3,719 navigation and 720 scroll samples. No scroll frame exceeded
50 ms. One of 38 ticket requests returned HTTP 429 in mobile Request,
versus three of 37 previously. Neither test grid lost a ticket response.
Three optional Request example reads returned HTTP 404. Five journeys
failed the overall gate. The ticket counts depend on the shared
principal's rate window. No rate limits changed.

The focused Admin suite passed 524 tests. A subsequent startup test
for unfinished summaries also passed in a rerun of the 34 startup
tests. All measurements were local. Neither Preview nor production
was changed.

## Request opening flow and editor detail

Cold workers check the shipped flow IDs in groups of 50 and batch inserts
only for missing entries. When the standalone seed also appears in the
catalog, new installations use the catalog definition. A cold start never
replaces a stored definition or restores variables removed by an editor.
The bundle sidebar reads the installed version once and joins effective
definitions with the selected scope's installation history in groups of
50. A tenant deletion still hides the shared definition.

Solution setup receives the authorized workspace ID, including `tenant:0`
for platform workspace data. Bundle installation in a workspace only adds
missing flows. Each new flow, its baseline and variable placeholders share
a transaction. Retrying setup preserves edits, removals and credentials.
Use the explicit bundle sync action to review upgrades to installed flows.

The bare Request editor asks for `GET /v1/savia-request/api/flows?include=first`
within the selected tenant. The worker already reads the scoped definitions
to build summaries. It returns summaries and the first visible editor
definition, or `first: null` for an empty collection. The detail handler
and the opening response share variable masking, version reads and platform
default detection. The unqualified list keeps its array contract. Explicit
flow links, the secrets view and background refreshes still use the original
reads. An older worker returning an array, or a mismatched first ID, triggers
the regular detail read. Folders remain independent.

Measurements use the isolated NAS container and synthetic tenant through
the private local browser adapter. The slow profile uses a 390 × 844 viewport,
DPR 2, 150 ms latency, 200,000 B/s down and 93,750 B/s up with no CPU
throttling. Each session starts with a fresh browser context. The journey is
Request → My Day → Request. Times are milliseconds. No Preview or production
deployment was made.

In the diagnostic run the only changed dependency of the read effect
was the router's navigate callback. Changing this callback while keeping
the same location used to start both reads twice on slow mobile. A
layout effect now updates the current navigator without restarting the
read. Tenant, location, principal, authorization and retry guards remain
in place. The regression test replaces the navigator during a deferred
read, checks the two original calls and verifies which navigator handles
the eventual URL replacement. It reproduced four calls before the fix.

The first isolated restart returned HTTP 503 at the authorization endpoint
even after the health probes were green. Measurements resumed after the
endpoint redirected successfully. Instrumented diagnostics are excluded.

| Slow mobile variant                       | Cold samples     | Median | List / folders / separate detail calls per opening |
| ----------------------------------------- | ---------------- | -----: | -------------------------------------------------: |
| Previous                                  | 2670, 2677, 2747 |   2677 |                                          2 / 2 / 1 |
| Included first flow                       | 2570, 2531, 2527 |   2531 |                                          2 / 2 / 0 |
| Included first flow and stable navigation | 2349, 2344, 2405 |   2349 |                                          1 / 1 / 0 |

The final median was 328 ms lower (12.3%) and still 349 ms above
two seconds. The separate run-history read is outside those three counts.
All three final slow-mobile returns took 8–19 ms. Feedback ranged from
13.2 to 47.2 ms. Separate final desktop and mobile openings took 825 and
603 ms, with 13 and 7 ms returns. No blank samples or ticket rejections
were recorded in these focused sessions. The host was also running local
checks during some of the probes. The samples establish request counts,
but the timing differences are estimates from three trials per variant.

### Five-module check after the Request change

The previous column uses the Pages index test grid above. Each cell is a
single observation. The browser used the 100,000-contact Studio fixture.

| Profile     | Route              | Cold before → after | Return after | Feedback after |
| ----------- | ------------------ | ------------------: | -----------: | -------------: |
| desktop     | Office             |           408 → 356 |            6 |    15.1 / 14.1 |
| desktop     | Pages              |           531 → 503 |            6 |    34.1 / 13.5 |
| desktop     | Flows              |           649 → 570 |           15 |    33.0 / 32.0 |
| desktop     | Studio via My Day  |         1056 → 1054 |           16 |           36.6 |
| desktop     | Studio via Request |           931 → 830 |           21 |           39.7 |
| desktop     | Request            |           770 → 708 |           13 |    34.2 / 15.6 |
| mobile      | Office             |           362 → 391 |            6 |    13.6 / 14.5 |
| mobile      | Pages              |           481 → 500 |            4 |    32.8 / 15.4 |
| mobile      | Flows              |           506 → 501 |           16 |    38.0 / 32.0 |
| mobile      | Studio via My Day  |           940 → 871 |           25 |           34.6 |
| mobile      | Studio via Request |           820 → 886 |           22 |           30.1 |
| mobile      | Request            |           605 → 568 |            7 |    38.7 / 15.6 |
| slow-mobile | Office             |         1963 → 1998 |            5 |    15.3 / 14.8 |
| slow-mobile | Pages              |         1973 → 1957 |            5 |    34.2 / 16.6 |
| slow-mobile | Flows              |         2985 → 2805 |            6 |    35.0 / 32.0 |
| slow-mobile | Studio via My Day  |         3590 → 3539 |           28 |           36.2 |
| slow-mobile | Studio via Request |         3583 → 3598 |           24 |           35.2 |
| slow-mobile | Request            |         2655 → 2350 |           11 |    37.9 / 15.8 |

All 12 desktop and ordinary mobile cold starts were under two seconds.
On slow mobile only Office and Pages met that target, and Office had
just 2 ms to spare. All 18 returns took 4–28 ms. All 30 feedback
samples were under 50 ms, with a maximum of 39.7 ms. No blanks were
observed in 3,715 navigation frames and 720 scroll frames. Studio scroll
p95 was 16.7–16.8 ms and no scroll frame exceeded 50 ms.

Two of 36 realtime ticket requests returned HTTP 429 in the ordinary
mobile Flows and Studio via My Day journeys. No ticket response was
lost. Three optional Request example reads returned HTTP 404. Six
journeys failed the overall gate. No rate limits changed. The test grid
measures initial reads and interactions. It does not establish save
latency or recovery from a failed mutation across the five modules.

The build size checks and Admin and Request type checks passed.
The Request service passed 121 tests and the related API suites passed 60. Of 322 targeted Admin tests, three integration checks failed to
find UI elements during concurrent compilation and testing. All 70
tests in that file passed on a separate rerun. The other 252 passed in
the combined run.

## Removing the last separate list hook download

In the previous slow-mobile Studio → My Day → Studio trace, the final
680-byte script finished at 3,254 ms and the records read started at
3,267 ms. It contained only retry deadlines and debounced search.
These hooks now travel with the shared input controls. The chunk
contains no tenant, authentication or replica logic. Retry intervals,
search timing and permission checks do not change.

### Choosing between earlier hints and fewer files

The isolated NAS served all scripts and data. For the ordering
experiments only, the local adapter substituted a compressed copy of the
same HTML with different low-priority module hints. The first group
compared 3,474 ms without extra hints with 3,597 ms for the grid and
records modules, 3,545 ms for five large modules and 3,524 ms for nine
smaller modules. The next group measured 3,458 ms without extra hints,
3,473 ms with the hooks and 3,473 ms with the hooks, checkbox and popover.
These single observations do not justify adding hints.

Two other diagnostic sessions failed during login and are excluded.
The local Wrangler API exited twice and the dedicated container restarted.
Worker logs showed disconnected writes and the container did not report
an out-of-memory kill. The cause of the exits was not established.

The build regression check for 43 assets rejected the previous build.
The chunk test also failed before regrouping. All 40 tests across chunk
selection, early session loading, offline assets, retained lists and
debounced search passed after the change. The build passed its budgets.
The table shows requests and gzip bytes for static dependency graphs.

| Graph              |   Files |      Gzip bytes | Change |
| ------------------ | ------: | --------------: | -----: |
| boot               |   8 → 8 | 166943 → 166905 |    -38 |
| publicRoutes       | 33 → 32 | 275636 → 275421 |   -215 |
| privateShell       | 20 → 20 | 293961 → 294230 |    269 |
| requestHome        | 33 → 33 | 328065 → 328335 |    270 |
| officeHome         | 28 → 28 | 311592 → 311865 |    273 |
| pagesHome          | 25 → 25 | 312865 → 313128 |    263 |
| studioRecords      | 44 → 43 | 484806 → 484594 |   -212 |
| flowsHost          | 22 → 22 | 299344 → 299613 |    269 |
| authenticatedMyDay | 49 → 48 | 433444 → 433256 |   -188 |

### Verification on the isolated NAS

The 43-file Studio graph saves one transfer and 212 gzip bytes. The
shared private shell grows by 269 gzip bytes. The 107 original and
100 encoded resources in the delivery check matched the local build.
For the test grid and final Studio probes, the NAS served the actual HTML.
The browser used fresh Chromium contexts, service workers disabled,
the local HTTP/1 adapter and the synthetic 100,000-contact tenant.
Slow mobile uses 390 × 844 at DPR 2, 150 ms latency, 200,000 B/s down,
93,750 B/s up and no CPU throttling. Each row compares one observation
from the Request test grid above with one from this build, in milliseconds.

| Profile     | Route              | Cold before → after | Return after | Feedback after |
| ----------- | ------------------ | ------------------: | -----------: | -------------: |
| desktop     | Office             |           356 → 432 |           10 |    14.8 / 13.7 |
| desktop     | Pages              |           503 → 513 |            8 |    43.6 / 13.6 |
| desktop     | Flows              |           570 → 651 |           12 |    32.0 / 32.0 |
| desktop     | Studio via My Day  |          1054 → 988 |           26 |           32.0 |
| desktop     | Studio via Request |           830 → 878 |           22 |           33.1 |
| desktop     | Request            |           708 → 822 |           12 |    37.9 / 15.8 |
| mobile      | Office             |           391 → 347 |            4 |    14.1 / 14.6 |
| mobile      | Pages              |           500 → 468 |            7 |    37.8 / 16.6 |
| mobile      | Flows              |           501 → 514 |            9 |    32.0 / 30.0 |
| mobile      | Studio via My Day  |           871 → 886 |           25 |           34.2 |
| mobile      | Studio via Request |           886 → 799 |           13 |           31.5 |
| mobile      | Request            |           568 → 551 |            8 |    39.3 / 14.9 |
| slow-mobile | Office             |         1998 → 1972 |            7 |    17.1 / 17.1 |
| slow-mobile | Pages              |         1957 → 1971 |            6 |    36.0 / 14.5 |
| slow-mobile | Flows              |         2805 → 2817 |            6 |    32.0 / 31.0 |
| slow-mobile | Studio via My Day  |         3539 → 3441 |           25 |           32.0 |
| slow-mobile | Studio via Request |         3598 → 3405 |           17 |           35.2 |
| slow-mobile | Request            |         2350 → 2340 |            8 |    35.4 / 15.4 |

Fourteen of 18 cold starts were below two seconds. Slow mobile missed
in Flows, Request and both Studio journeys. The Studio list started
98 and 193 ms sooner in those two rows. All 18 returns took 4–26 ms
and all 30 feedback samples took at most 43.6 ms. No blank samples were
observed across 3,700 navigation and 720 scroll frames. Studio scroll
p95 was 16.7–16.8 ms with no frame over 50 ms.

The two ordinary mobile principal limits recurred in Flows and Studio
via My Day. Two of 36 tickets received HTTP 429, with no lost responses.
Three optional Request example reads returned HTTP 404. Six journeys
failed the overall gate. No rate limits were changed.

Three additional slow-mobile Studio visits via My Day took 3,454,
3,448 and 3,457 ms. Returns took 17–22 ms, with row feedback at
33.1–35.8 ms. All six tickets succeeded. No further API restart occurred
during the full test grid and these repeats. The earlier ordering controls
took 3,474 and 3,458 ms. The small difference from those controls means
the single test grid deltas should not be treated as a guaranteed speedup.
The first records request still started at 3,248–3,277 ms, well beyond
the cold target even before its response. These checks were local only.
