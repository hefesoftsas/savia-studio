# My Day widgets

Owner: Platform UI team. Reviewed: 2026-10-03.

My Day combines assigned Savia appointments, personal calendar events, personal mail, and quick views of
collections. Each collection widget links to its full screen. Layout changes
save automatically to the backend and support drag, keyboard, and menu ordering.
If the saved layout cannot be read, **Retry** reloads it before enabling layout
changes. A temporary refresh failure keeps an already loaded layout visible.
Returning to My Day during a save waits for it before rereading the layout.
If a save is interrupted, My Day reads the layout from the server before allowing
further edits. When that read also fails, use **Retry** to recover the current
layout.

## Widget types

| Kind                      | Content                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `agenda`                  | Day, week and month views of assigned Savia appointments, Google Calendar, Outlook and shared iCalendar sources. |
| `quick_task`              | Create a time block or a Google Meet/Teams call in a connected calendar.                                         |
| `mail`                    | Recent inbox messages from connected Gmail and Outlook accounts, with an editable mail composer.                 |
| `office_documents`        | Up to five recent private Savia and connected-drive documents, shown only while Office suite is enabled.         |
| `summary`                 | Record total, counts by status, and optional amount sum.                                                         |
| `items`                   | Recent records with title, status, and date.                                                                     |
| `chart`                   | Counts and optional sums grouped by status.                                                                      |
| `actions`                 | Overdue records and records due today or in the next seven days.                                                 |
| `plugin:<extension>:<id>` | An enabled extension's collection widget.                                                                        |

New layouts include agenda, quick task, and mail. Mail is visible only when a
personal Gmail or Outlook connection is connected. Existing saved layouts are
preserved; use **Add widget → Personal → Mail inbox** to restore
mail when connected. Removing or disconnecting a provider does not rewrite the
saved layout. Hidden mail still counts toward the twelve-widget limit.

Office documents can be added from **Add widget → Personal → Office documents**.
The widget merges private Savia files and connected-drive links by their update
or creation time, opens each document in a new tab, and links to the Office
suite to create a document. It reads no document lists while Office suite is
disabled for the active tenant, and stores no document data in browser storage.
The widget shows documents from each source as soon as that source responds.
It keeps a loading indicator until both sources finish.
If one document source fails, the widget shows up to five documents with a
notice that the list is incomplete and a retry action. A temporarily unavailable
source retains its recent links and **View all documents** when older files are
known. An access denial removes links from the affected source while the other
source finishes loading.

Plugin widgets are offered only when their collection matches and their
extension is enabled. If an extension becomes unavailable, its card explains
how to restore it. A temporary catalog refresh failure keeps an open plugin
widget running and offers **Retry**. Switching workspace or account, losing
access, or removing the installation hides the previous widget.

## Add and arrange widgets

Use **My Day → My dashboard → Add widget**. Choose a workspace and an authorized,
visible collection, then a summary, items, chart, or actions view. Hidden screens
and request pages are excluded. Status, amount, and date fields are detected
from the collection schema and can be adjusted where applicable.

The collection picker reads only catalogs your current role can access. If your
role cannot read collection catalogs in a workspace, choose a Personal widget;
the picker skips the restricted catalog requests and explains the missing access.

The Personal tab restores system widgets. At most twelve widgets can be saved.
Collection widgets show at most ten items. System cards omit the redundant
collection/kind subtitle. Drag handles support keyboard
ordering; the card menu also offers Move before, Move after, and Remove. Hidden
mail entries retain their saved positions when visible cards are reordered.
Saving or syncing the arrangement keeps existing data reads for unchanged cards.
Use **Refresh** to reload collection data and labels from the dashboard.

## Calendar views and shared sources

Use **Day / Week / Month** in the agenda. Weeks begin on Monday; months include
the full weeks touching their boundary. Previous/Next moves by the selected unit
and **Today** returns to today without changing the view. The display timezone
comes from the browser. Week/month use the full dashboard width. On mobile,
weeks stack vertically and month cells show event counts; select a date/count
to open its complete day list. Narrow cards keep the view selector and calendar
settings in one row; settings retain their accessible name while showing only
the icon. Mobile cards use compact spacing, a short date and touch-sized
navigation. Day and week events use neutral cards with a small source marker,
separate time and title, and compact copy/share controls with accessible labels.
Google Calendar and Outlook use their provider icons beside the time. View,
navigation, calendar settings, and meeting actions use icons with tooltips and
accessible names. Join links show the Meet, Teams, Zoom, or Jitsi logo; added
calendar sources retain their visible names and color markers. Compact all-day
entries show the all-day marker once alongside the event title, with the source
name on its own line.
The join link stays visible; deletion is in event details. A failed day read offers a retry directly in the agenda. Desktop
month cells show three events and a
**more** action for additional events. Multi-day events appear on every
overlapping date, with exclusive ends handled internally.

Confirmed Savia appointments assigned to your signed-in user appear in all three
views, without connecting an external calendar. The agenda includes your
appointments across commercial workspaces where you still have active
membership. Administrators see their own assigned appointments here; use the
workspace **Bookings → Reservations** page to review the team. Unpublishing a
booking page or disabling a service does not hide existing confirmed appointments.
Cancelled appointments disappear, and rescheduled appointments move to the new
time on the next refresh.

The native appointment feed accepts the browser's authenticated OAuth access
token with `savia.api.read`, as well as an authenticated cookie session. Tokens
without the read scope and personal API keys cannot access the feed. In either
case, results stay limited to the user's own appointments and current memberships.

Select a Savia appointment to see its service, customer, professional, workspace
and business time zone. Where the current deployment supports tenant hostnames,
**Open bookings in tenant** opens that workspace's authenticated reservations
page for the appointment date. **Show upcoming reservations** returns to the
usual upcoming list.
Private customer management links are never included in this personal feed.
Your other calendar events can also block appointment slots. In the workspace,
use **Bookings → Availability → My Day availability** to authorize your current
calendar sources for conflict checks. Only busy intervals are used; private
meeting details are not exposed on the public booking page. Update this access
when adding or reconnecting sources. See [Tenant booking](guides/tenant-booking.md).
When Savia has the exact event identity for the currently connected Google or
Outlook account, its calendar copy is omitted from the agenda; unrelated events
with similar names or times remain visible.

**Manage calendars** accepts public HTTPS and `webcal://` iCalendar subscriptions
or UTF-8 `.ics` files. A subscription updates from its feed; an imported copy
persists the file's events and does not receive later upstream changes. Re-import
creates another copy, which can replace the old one by deleting the old source.
No OAuth connection is required to read these sources. Authenticated CalDAV and
publishing or editing feed events are not provided. Existing OAuth integrations
still read Google's primary calendar and Outlook's default calendar.

Assign a source name, color and fallback IANA timezone such as `Europe/Madrid`.
The fallback applies to floating times; explicit UTC, IANA TZID and embedded
VTIMEZONE values retain their timezone semantics. Recurrence rules, additions,
exclusions and detached moved/cancelled instances are expanded for the requested
range. Unsupported `RANGE=THISANDFUTURE` exceptions or unresolvable timezones
produce a source error. All-day dates retain their original calendar dates.
Colors are accompanied by source names; selecting a feed event opens its details.
Safe native HTTPS links open in another tab. Feed text is never rendered as HTML.
Events from your connected Google Calendar or Outlook account can be removed
from their detail view after a second confirmation. The confirmation names the
affected calendar. Once the provider confirms deletion, the event disappears
from the day, week, and month views while the agenda refreshes. Copies in other
calendars remain visible. A failed provider request leaves the event visible
and offers a retry. Imported and subscribed calendar events are read-only.
Savia appointments linked to provider events stay under the **Bookings**
cancellation flow so reservation history and calendar delivery remain consistent.
Recurring series masters are protected from deletion in My Day.

Source names/colors/visibility and imported content persist privately per
principal. Toggle Google/Outlook visibility without disconnecting the account.
Hide, rename, recolor or delete added sources from the manager. If a deletion
interrupts synchronization, the remaining sources resume updating. Subscriptions
can refresh from their upstream feeds and show their last successful update time.
The full subscription URL is not returned by the source list or displayed after
saving, because feed URL tokens may grant access to private calendars.

**Synchronize** refreshes assigned Savia appointments, connected providers and visible added sources.
Returning to the visible calendar or regaining connectivity triggers a refresh. Feed bodies
younger than five minutes are reused on ordinary reads; manual synchronization
bypasses freshness. Last successful rows remain visible with a source-specific
notice after transient failures. When a refresh fails, Savia keeps the last
appointment result and displays a retry notice until a later read succeeds.

Limits are 20 added sources per principal, 1 MiB per file/feed, 62 days per query,
2,000 occurrences per source/range, 2,000 assigned appointments per range, and 20 upstream pages per provider read.
Exceeded limits produce errors instead of silently truncated calendars. No
background scheduler runs after My Day closes. Quick tasks continue to create
today's event in connected OAuth calendars, and show that date explicitly even
when the agenda is displaying another period.
If a quick task succeeds in only some calendars, the confirmation lists the
remaining destinations for a retry. Retries reuse the original request in those
calendars so they can recover an event whose creation response was lost.
If a connection changes during creation, the retry includes only failed
calendars that still match the original confirmation.

### Video calls from quick tasks

Enable **Video call** when creating a quick task, then choose one connected
calendar: Google Calendar for Google Meet, or Outlook for Microsoft Teams.
Choose the call date, time and duration; calls can be scheduled for future days.
The confirmation identifies the date and destination. A call creates one event in that
calendar, even when both accounts are connected. Ordinary quick tasks retain
their existing behavior across connected calendars.

Savia checks whether the selected calendar supports the meeting provider before
requesting a call. An unsupported calendar receives an ordinary event with an
explicit unavailable status. A ready meeting displays **Join** in the agenda;
pending or failed provisioning is shown separately from event creation. Refresh
the agenda to retrieve the provider's latest link without creating another event.
Ready participant links also offer **Copy meeting link** and **Share meeting link**
in the agenda and event details. Sharing uses the device's share sheet when
available and otherwise copies the link. If clipboard access fails, a selectable
URL is shown for manual copying. Pending, cancelled and invalid links cannot be
shared. These controls never share a Zoom host/start URL.

Meeting links remain stored with the provider's calendar event. Savia also stores
a conference-request marker on that event so pending or unsupported
results survive later agenda reloads. Events with unrelated conference providers
are not labeled as account capability failures.

Google's Nango integration needs `calendar.events`, `calendar.calendars.readonly`
and `calendar.events.freebusy` (each prefixed with
`https://www.googleapis.com/auth/`). Outlook uses `Calendars.ReadWrite`.
Updating Nango scopes does not upgrade existing OAuth tokens: reconnect an
account if it lacks the newly required permissions. Teams availability depends
on the actual calendar capability, not merely on having an Outlook connection.
Zoom is a separate personal connection. Connect it in **Connections**, then
choose **Video call platform → Zoom** in Quick Task and select the Google or
Outlook destination calendar. The confirmation includes both choices. Savia
stores the attendee link in the calendar event and displays **Join Zoom** after
refresh. The connected Zoom account owns the meeting; Google/Outlook remains the
calendar destination. Deleting a Savia-created personal Zoom event also deletes
its associated Zoom meeting. Imported Zoom URLs alone never authorize deleting a
meeting.

A creation retry retains its request identifier. The backend stores the meeting
identity before linking the calendar event. If a Zoom create response is lost,
Savia blocks a second create for that request until the uncertain result is
reconciled, avoiding duplicate meetings. Reconnecting to another Zoom account
does not transfer control over meetings created with the old connection.
See [Zoom setup](guides/zoom-integration.md) for the required OAuth configuration.
Jitsi remains available as a separate choice without a Zoom connection. See
[Jitsi meetings](guides/jitsi-meetings.md) for its public room behavior and guest
invitations.

Deployment requires D1 migration `0023_personal_calendars.sql`; self-hosted
PostgreSQL uses its matching native migration and source manifest. Both use the
existing `SAVIA_MCP_SHARED_SECRET` for calendar-specific AES-GCM payload encryption. With
the key unavailable, private feed storage fails closed. Permit the configured
public feed destinations and `cloudflare-dns.com` under the runtime's outbound
network policy for subscriptions. Local verification uses controlled feeds and
does not establish live connectivity to arbitrary calendar hosts.

On phones (below 640 px), the page synchronization button, dashboard toolbar,
and empty-agenda actions show only icons with accessible names and 44 px touch
targets. Their text labels remain visible on larger screens. There is no
separate **Show mail** action; add the inbox through the Personal tab.

## Personal inbox

Mail uses the current user's Savia personal integration connections. It does
not use Codex connectors or another user's mailbox. One active account per
provider is supported. With both providers connected, messages are merged by
received date, newest first, and can be filtered to All, Gmail, or Outlook.
The widget uses shadcn tabs for account filters and pagination controls, showing
ten messages per page. **Previous** returns to a loaded page; **Next** loads older
messages when needed using Gmail and Outlook continuation cursors. Each provider
request retrieves at most twenty-five messages. Outlook continuations accept
Microsoft Graph's canonical Inbox path while retaining the fixed mailbox, host,
and query validation. The merged inbox checks each
provider's loaded boundary before showing the next page so older messages from
one account do not hide unseen newer messages from the other. Exhausted accounts
stop requesting pages. If a provider's page request fails, the inbox stays on
the current page and lets you retry. Paging one provider preserves warnings
from the other provider.

Changing the account filter starts at page one. Refresh updates the latest inbox
and announces new messages, but keeps the currently displayed historical page
stable. Return to page one to see the latest messages. Loaded pages and cursors
stay in memory for the current session; account disconnection, denied access, or
identity changes clear the relevant history. This is not full mailbox
synchronization.

While My Day is visible and online, the inbox refreshes automatically every
sixty seconds after the previous read finishes. Returning to the tab or
regaining connectivity triggers a fresh read. Hidden or offline pages pause
periodic reads. Existing Savia integration events also trigger refreshes;
direct Gmail/Outlook incoming-message push subscriptions are not configured.

Manual, timed, focus, and event-triggered reads share one pending request.
Previously loaded messages remain visible during refresh and transient failures.
Failed providers retain their last successful rows alongside a recovery notice;
the next successful read replaces them. Repeated failures increase the interval
from two to four minutes, capped at five minutes, then recovery restores sixty
seconds. A connection explicitly marked disconnected/reconnect-required removes
that account's messages; denied access and identity changes clear cached state.

The first successful read per account establishes a baseline. Later reads with
new message IDs display **There are new emails in the inbox**, with an explicit
dismiss action. The bounded inbox window can also discover a message newly moved
into Inbox. Initial loading and account/session changes do not trigger this notice.
Notifications are shown inside My Day while open; there are no operating-system
notifications or background checks after the page closes. Automatic reads do not
reset a composer draft or send mail.

Each message shows its subject, sender, timestamp, and source account. Gmail
metadata is loaded through bounded header-only requests. A failed provider
shows a recovery notice while the other provider's messages remain available.
Reconnect unavailable accounts through Personal integrations.

Clicking anywhere in a linked message row opens its provider in another browser
tab. Outlook uses its native message link. Gmail uses a browser permalink from
the thread ID, falling back to the message ID when needed. The base `/mail/`
route preserves the message destination during account selection. A bounded profile read
verifies the Gmail address before selecting that account in the link; Savia's
identity and saved display labels are not used for account selection. If the
profile cannot be verified, the link omits account selection and the user may
need to choose the correct account in Gmail. Gmail's web URL format is not an
API contract and may change; the browser must be signed in to the mailbox.
Unsafe or missing links remain unavailable.
Savia does not render email HTML, bodies, or attachments in the widget.

## Compose with record context

Choose **New email**, select the connected sending account, and enter recipients,
subject, and a plain-text message. Switching accounts preserves the draft.
Recipients are entered manually, with commas or semicolons between addresses.
Sending requires an explicit **Send email** action; merely selecting a record
or inserting context does not send anything.

**Add record context** lets the user select an authorized workspace, collection,
and record. The picker requests up to twenty-five records per page and follows
the source's pagination when available. Select readable
fields and review the preview, then **Insert context** to append labeled values
without replacing existing prose. Long field values are limited in the preview.
The user can edit all inserted text. Removing context and clearing the message
removes references so a stale/deleted context can be discarded deliberately.

The server rechecks the selected collection, record, and fields before sending.
Revoked access, deleted records, and unavailable context stop the provider write.
Visibility alone never grants access. The message text remains user-authored;
context validation governs Savia's record insertion feature.

Limits: twenty recipients, 2,000 subject characters, 10,000 message characters,
ten context records, and fifty unique fields per record. Header injection is
rejected. No AI provider is required. Attachments, replies, forwarding, mailbox
mutations, saved drafts, and multiple accounts per provider are outside scope.

Failed sends preserve the draft. For an unknown provider outcome, check Sent
mail before retrying; Savia does not automatically retry a write. Pending sends
prevent duplicate submissions. Successful sends close and clear the composer.
Drafts and mailbox data are transient memory, cleared on identity/session changes;
closing and reopening a composer in the same session preserves an unsent draft.

## Data and authorization

Layout is private per principal and saved by
`PUT /v1/user-preferences/my-day-widgets`. Shared Zod schemas validate it. Mail
listing and sending use the generated personal integrations OpenAPI contracts.
Credentials and provider writes stay on the server; sends use existing audits.

Collection widgets read authorized tenant record and summary endpoints. If
loading the collection fails, the widget lets the user retry. If the collection
is no longer available, the widget displays that state. Extension widgets
receive the same limited runtime and effective permissions as extension screens;
errors are contained within their cards.
After a rate-limit response, manual retries and live record updates wait until
the server's retry deadline. If the response has no usable deadline, widgets
wait 15 seconds and show when **Retry** becomes available.

HubSpot summary widgets use the live collection total and status breakdown.
Summaries support up to 1,000 records and show a recovery state if the query
exceeds that limit.
If refreshing the collection schema or its summary times out, the widget
keeps the last successful total visible and offers **Retry**.
When a group amount cannot be verified, summaries and charts keep its record
count and show **Amount unavailable** for that group. Valid amounts, including
zero, are displayed for the other groups.

A local collection summary keeps a freshly verified total visible when its
status breakdown is unavailable. It offers a retry for temporary failures and
reports a full read error when access is denied.

For linked collections without status summaries, the summary widget reads the
record list for a total. It shows a total only when the returned rows and
pagination are consistent with that count. An incomplete response offers a
retry. Summary and item widgets omit ordering when the source cannot sort records.
Status charts require grouping support, and action widgets require sorting by
due date. The widget picker explains when a source lacks either capability.

## Implementation

- Shared layout contract: `packages/studio-shared/src/my-day-widgets.ts`.
- Mail payload contract: `packages/studio-shared/src/mail-contracts.ts`.
- Layout persistence: user-preferences repository/routes and migration `0060`.
- Admin widgets, inbox, and composer: `apps/admin/src/features/my-day-widgets/`.
- Personal integration API: `apps/api/src/routes/personal-integrations.ts` and
  `apps/api/src/personal-integrations/`.
- Plugin contribution contract: `packages/release-catalog/src/index.ts`.

To contribute a plugin widget, export a React widget and a contribution with extension ID, widget ID, collection, and localized title.
Register it through the extension's admin entry and release catalog. Use the
provided collection/service APIs and effective permissions.
