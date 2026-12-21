# My Day loading and refresh behavior

My Day reads its widget layout and calendar events from the backend. The admin
keeps a short-lived, in-memory copy for the current signed-in session so that
returning to the page can show the last result while it refreshes from the
server. This copy is discarded when the session is cleared or the authenticated
identity changes; it is never written to browser storage.

On opening My Day, widgets that read the same workspace catalog share the
in-flight `/api/objects` request. Startup catalog results are kept briefly in
memory for the same API client and signed-in session; an aborted widget stops
waiting without cancelling a request another widget is using. Explicit catalog
refreshes read from the server. The add-widget dialog and plugin widget body
load only when needed. The Assistant conversation code also loads when the
Assistant opens.

Calendar providers load independently after the connected calendars are known.
As each provider responds, its events appear without waiting for slower
providers. The day view keeps its loading indicator while any calendar is still
being checked and reports an empty day only after the reads finish successfully.
A temporary provider failure leaves its last events visible and shows a retry
notice. If a calendar denies access, Savia removes its cached events across date
ranges and closes any open details for those events. If the connections list
denies access, the agenda clears the connected calendars and their cached events.
When a connection is disconnected or replaced, the next successful connection
read clears that calendar's old events across all cached ranges and refreshes
the ranges currently on screen. A pending read from the previous connection
cannot put them back.
Changing a connection also closes its open event details and deletion
confirmation, even if the replacement calendar returns the same event ID. The
API verifies the connection revision sent by Admin before deleting the event.
If the API detects the change first, the agenda closes the stale confirmation
and reloads the calendar. The user can open the updated event to confirm again.
For a linked Zoom meeting, the API rechecks the calendar after Zoom cancellation.
A connection change stops the calendar deletion. A completed Zoom cancellation
stays in effect.
An explicit refresh checks connections and events again, and events created from
the quick task form are added immediately so a later provider response cannot
hide a newly created task.
If a calendar connection changes before confirmation, the draft stays available
for a new confirmation. If the change is detected during creation, the agenda
shows results only for calendars that kept the same connection and asks the
user to review the agenda before retrying.
Each create request includes the connection ID and revision from its task
confirmation. If the API detects a changed connection before the agenda does,
the agenda refreshes and leaves the draft ready for a new confirmation.
If the connection changes while Zoom creates a meeting, Savia checks the
connection before using the meeting and attempts to cancel that unlinked
meeting. Existing linked meetings stay associated with their original events.

The mail inbox uses the active connection revision for saved pages and new-message
notices. When My Day detects a replacement or disconnection, it clears the
affected inbox history, restarts pagination, and ignores earlier page results.
The replacement inbox's first successful read establishes its notification
baseline.
Continuation cursors are bound to the connection revision. If the API detects
an obsolete cursor, My Day clears that inbox history and reloads the first page
with the current connection.
The composer preserves its draft when the selected sender disconnects or
changes. The user must select a connected sender again before sending.
The API checks the confirmed sender revision before sending. If the connection
changed, My Day reloads the available senders and keeps the draft open.

The server remains authoritative for widget layout, calendar data, and mail. The
in-memory copy is only a display aid between route mounts, and older in-flight
responses are discarded after a newer refresh or an identity change.

New widget IDs use the `w_` prefix followed by twelve uniformly selected
lowercase letters or digits.

The optional Office documents widget reads recent Savia and connected-drive
documents only while Office suite is enabled for the active tenant. It shows at
most five links ordered by their most recent update or creation time. It does
not cache document details in browser storage, and it refreshes when the
identity, active tenant, Office settings, or connected integrations change.
If a document source fails to refresh or returns an invalid list, the widget
shows a retry and keeps previously loaded links for the same identity and
tenant unless access was denied. It shows an empty list only after both
sources return valid lists.

If HubSpot rejects a grouped widget summary as unsupported for the requested
data, My Day still shows the collection count when a separate total is
available. The widget indicates that the status breakdown is unavailable.
It also preserves a valid total when a response contains an invalid status
count or omits a requested amount.
If HubSpot returns an invalid amount, Savia continues verifying the record
count and omits the affected group's amount. My Day shows the verified total
and marks the requested breakdown as unavailable.
When HubSpot returns the same record twice during a scan, Savia reports a
provider error instead of counting it twice.
It also rejects a provider total below the number of records already scanned.
Changing a widget's collection, grouping, or due-date field hides the
previous result until the new data is ready. This applies to summary, items,
chart, and actions widgets.
On a temporary data refresh failure, these widgets keep the latest result
for that selection and offer a retry. An authorization failure removes the
previous result.
When a collection source sends a retry time, My Day keeps the latest result
for the current selection in its summary, items, chart, or actions widget.
**Retry** becomes available at that time. Manual and live data refreshes wait
until then, even if the widget settings or collection metadata change.
Background collection metadata refreshes also keep the current widget visible
during a temporary failure. If reading collection metadata hits a rate limit,
manual and live metadata retries wait until the time provided by the API or
for 15 seconds if it supplies no retry time. Live notices received during
that wait trigger one metadata refresh when the delay ends. Reading the same
collection metadata again keeps the current results visible while data
refreshes or waits for the retry time.
A new collection version, a missing collection, or an authorization failure
hides those results until a new authorized data read succeeds.
Collection widgets hide the previous session's data as soon as the session
is cleared and skip new reads while explicit logout finishes.
Live refresh notices and queued events are discarded when the signed-in
account changes. Collection widgets also discard queued refreshes when they
switch collections, including within the same organization.
They cancel obsolete collection reads when the selection changes or the
widget closes. When the API receives the cancellation signal, it stops making
requests for that HubSpot summary.
The gateway and API opt into Cloudflare's
[incoming request cancellation flag](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#enable-requestsignal-for-incoming-requests).

Plugin widgets verify installation for the current organization and session
before loading plugin content. Changing scope or starting logout cancels the
previous verification. If verification fails, use **Retry** on the widget.

The add-widget dialog uses the current session's authorized workspaces and
clears the previous collection when the workspace changes. It loads collection
fields alongside the collection list. Workspace, collection, and plugin catalog
failures can be retried separately. Standard collection widgets remain
available when the plugin catalog is temporarily unavailable.
The workspace catalog cache is scoped to the API client and authenticated
session. Responses started before catalog invalidation are discarded.

The agenda now reads selected day/week/month ranges. OAuth caches are keyed by
the requested range; shared-source display caches also include the display
timezone and keep at most sixteen ranges per client. Switching ranges cannot
display a previous range's rows while the new range loads. Removing or modifying
a source invalidates cached source ranges. A confirmed addition or edit updates
the source list immediately, even when its next refresh fails. Hiding a source
removes its events as soon as the server confirms the change. When a refresh
finds that a shared source is hidden, removed, or no longer accessible, its
events are dropped from all cached ranges. Events from other sources remain
available. A confirmed Google Calendar or Outlook visibility change stays in
effect while an earlier preference request finishes. Calendar events from that
refresh can still update. Session/identity events clear private state and
obsolete responses cannot restore it. Timed events are ordered by their actual
start even when providers return different UTC offsets. All-day entries keep
their calendar dates and stay separate from timed entries that start at midnight.
Calendar entries supplied as dates are labeled all day in both agenda views.
Imported all-day events retain their four-digit calendar years, including
leading zeros. Their end remains exclusive in My Day and in booking availability.
Recurring imports use Gregorian month lengths and weekdays, including for
historical dates. Leap-day series count only February 29 dates in Gregorian
leap years.
Rules with `BYSETPOS` select positions within their recurrence period before
applying `COUNT` or `UNTIL`. Internal candidates count toward the same expansion
limit as returned occurrences. Periods are ranked as a whole, and expansion can
skip a period when its earliest candidate is beyond the requested range.
Recurrence keywords, date-time markers, and duration units accept either case.

Added iCalendar sources use an independent caller-owned D1 repository. Feed
bodies and URL tokens are encrypted; imported files are persisted snapshots.
Subscriptions use a five-minute freshness window, conditional HTTP validators,
and bounded server fetch/parsing. Ordinary range reads reuse fresh bodies and
expand only the requested occurrences. Manual Synchronize bypasses freshness
and updates the subscription without expanding occurrences for a date range.
Replacement responses store their own HTTP validators. A not-modified
response can renew the saved copy after a matching conditional request.
Revision checks stop old upstream responses from replacing edited/deleted rows.
Concurrent refreshes can share the committed copy when they verify the same
content with the same source timezone.
Before saving a feed, Savia validates the intervals of current event revisions
and explicit recurrence periods across the entire feed. A rejected refresh
keeps the last valid copy and its HTTP validators.
Imported event start and end times use their declared zones, including embedded
timezone definitions. A repeated wall time uses its first occurrence. A wall
time skipped when the clock moves forward uses the offset before the change,
including for recurring events. Recurrences with an explicit end time retain
the original event's elapsed duration. Events that specify a duration add weeks
and days in local calendar time before adding elapsed hours, minutes, and seconds.
For a zoned recurring event, a UTC `UNTIL` includes a recurrence whose original
start matches that instant. Explicit recurrence dates use their own timezone
and can extend the series beyond that limit. They retain the series duration
unless they specify a period with its own end or duration. An added date that
matches an existing occurrence shares its entry. A series made of explicit
dates also includes its original start unless that start is excluded.
Exclusions and detached changes match the original date or instant in their
series across timezone representations. A moved occurrence keeps its identity
when a range omits its original slot. The newest revision takes precedence.
When copies share a sequence number, `DTSTAMP` determines which copy wins.
Cancelling a whole series removes its moved occurrences from the agenda and
frees their time in Bookings. Cancellation status is case-insensitive. Imports
reject `RANGE=THISANDFUTURE` exceptions regardless of capitalization. Ongoing
series expand only as far as needed for the requested range. Timed UTC series
with a single rule at a fixed interval and no BY filters can also start near the
range, preserving occurrence limits, overlaps, and explicit changes.

Visible online pages refresh calendars every five minutes and refresh on focus
or connectivity recovery. Timers pause reads while hidden/offline and are removed
on unmount. There is no background job or provider push subscription. Pending
source reads share a request, and successes publish without waiting for slower
sources. Transient failures retain last successful rows with a stale/error notice;
denied access clears private rows. Google/Outlook follow bounded continuation
pages so a busy month does not stop after the first 25/50 events. Source/page/
occurrence limits fail explicitly rather than reporting a truncated success.

Native Savia appointments use one authenticated range read across the caller's
commercial workspace memberships, rather than a request per tenant or calendar
connection. The server fixes the principal to the session and checks current
persisted membership. Reads include overlapping confirmed appointments and reject
ranges above 62 days or results above 2,000 appointments. There is no OAuth
requirement and no management capability token in the response.

Native appointment state stays in memory. Range, client and session changes clear
private rows and invalidate pending responses. A successful empty result remains
visible during same-range reconciliation. Transient failures and invalid responses
keep the last valid result and show a retry notice until a refresh succeeds.
Denied access clears previously loaded results. Manual refresh and visible-tab
focus or connectivity recovery read updated booking state, so reschedules move
and cancellations disappear. Exact external event identities tied to the current
connection suppress provider copies.

## Tasks and workspace tools

Studio readers can open **My day → Tasks**. When My day is disabled,
Studio provides a Tasks shortcut. The shared status filter refreshes
native follow-ups and visible, readable task screens from enabled store
plugins. Each source keeps its own pagination and permissions. Plugin
collections named `tasks` or ending in `_tasks` must expose `title`,
`due_date` and `completed`. Open the source to update a plugin task.
Licitaciones links include the project and use Colombia's calendar date.

Open **Automations** for rules and workflows, or **Dashboards → Reports**
for pipeline results. Compatible record screens offer CSV tools for
the active collection. Existing Operations links retain their destination,
including the legacy cross-collection CSV picker.

My day keeps the Tasks tab on reload without selecting a default collection.
For a linked Licitaciones task, the title opens the project task list and
**Open project** opens the corresponding project overview.

For Licitaciones, users with update access can check or uncheck a linked
task in My day. The change uses the original record version and refreshes
the task filters after the server responds.
