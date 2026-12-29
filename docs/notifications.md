# Notifications

Durable, permission-aware personal inbox for collection activity, assigned work,
administrator messages, and supported authentication events.

## Device notifications

In **Notifications**, select **Device notifications → Enable** and allow
notifications in the browser. On iPhone or iPad, add Savia to the Home Screen
first and open it from there. Opening the inbox never prompts for permission.
During the first installation, you can keep using the inbox while Savia
prepares notifications. The control updates automatically when setup finishes.
If notifications are blocked, allow them in the site's browser settings.
Select **Disable** to stop delivery on this device. Other devices keep their
own preferences. **Reset** removes a stale browser subscription so that the
current account can opt in again.

A push shows Savia's icon and a short, localized message. The lock screen
does not display the notice title, body, actor or record. Tapping the alert
opens the signed-in inbox, focuses the matching notice and leaves it unread.
If the item has moved beyond the first page, Savia looks it up within the same
account and workspace permissions. An archived or inaccessible notice falls
back to the inbox. The notification never supplies a destination URL.

A subscription belongs to one principal and site origin, with the workspace
selected by the inbox. It covers new account notices and new notices in that
workspace. Savia does not replay earlier notices. Explicit sign-out attempts
to revoke the device and close Savia notifications before ending the session.
If the device is offline, browser notification settings remain available.

### Delivery and operations

- Apply `0142_notification_web_push.sql` to the domain database before
  releasing the API. Both D1 and PostgreSQL enqueue deliveries in the same
  transaction as the inbox insert. Removing a device also clears its queue.
- Configure an HTTPS `SAVIA_PUBLIC_ORIGIN` and the installation's existing
  `STUDIO_INTEGRATION_KEY` (at least 32 characters). Keep the key with
  database backups using the existing secret management process. The first
  settings request creates one VAPID key pair per installation. The private
  key and device subscriptions are encrypted at rest. Restore the matching
  integration key if the installation cannot open its signing key.
- Web Push requires outbound HTTPS to the browser's push service. Savia
  accepts known Google, Mozilla, Apple and Windows push endpoints, rejects
  redirects and encrypts the event reference and language before sending.
  A provider's acceptance does not guarantee display on a particular device.
- Managed Workers wake a reserved realtime Durable Object after writes with
  pending notices. It dispatches bounded batches and schedules another alarm
  only for outstanding work. The scheduled inbox worker also drains the
  device queue on deployments with scheduled processing. Sources such as
  authentication imports still depend on their existing producer schedules.
- Delivery checks the active account, current permissions, binding, unread
  state and expiry again. A provider response of 404 or 410 retires the
  registration. Timeouts, rate limits and server errors use bounded retries
  with at most five attempts. Push failure leaves the inbox delivery intact.
- For a smoke test, opt in on a test device, lock the screen, then create a
  notice for the same test account. Check the generic text, icon and inbox
  navigation. After disabling, a new notice should appear only in the inbox.

## Chrome's URL card on Android

When the installed app is open, Chrome can show a card with **Share** and
**Open in Chrome**. Tapping the card copies the current URL.
[Chrome creates the card](https://github.com/chromium/chromium/blob/main/chrome/android/java/src/org/chromium/chrome/browser/webapps/WebappActionsNotificationManager.java)
and chooses its icon and text. It disappears when Savia moves to the background.

To hide it while keeping Savia's standalone window, [press and hold the card
and open Settings](https://support.google.com/android/answer/9079661?hl=en).
Under **Chrome → Notification categories**, turn off only **Full screen site controls**.
This affects other installed web apps that use the same Chrome category.
Leave **Sites** and the main notification switch enabled.
Savia's inbox and unread counts are independent of this setting.

On [Samsung devices](https://www.samsung.com/us/support/answer/ANS10002521/)
that hide the category list, first enable **Settings → Notifications →
Advanced settings → Manage notification categories for each app**.
Go back to **App notifications → Chrome → Notification categories**.

## Sources

- **Collection activity** (`created`/`updated`/`deleted`, restore, purge): native
  database triggers in `0061_notification_collection_triggers.sql` /
  `0021_notification_collection_triggers.sql` /
  `0004_notification_collection_triggers.sql` capture writes and fan out to
  collection followers, excluding the acting user. Actor attribution reuses
  `crm_record_history_context`. Queued activity delivery considers follows
  already in effect when the activity was recorded.
- **Workflow tasks**: `processWorkflows` appends a notice alongside each task
  insertion in the same checkpoint transaction, so a failed checkpoint rolls
  back both. Delivery checks that the task is still assigned to the recipient
  in the originating workspace. `backfillWorkflowNotices` covers items created
  before capture, resumes by task ID and workspace, and reuses existing notices.
  A legacy checkpoint containing only a task ID restarts the scan to recover
  tasks skipped by the earlier cursor.
- **Administrator messages**: `sendAdminNotice` with idempotency keys, 10/min
  per actor/workspace quota (429), audit rows, and delivery status.
  Send keys support up to 200 characters.
  A retry of the same message reuses the original event without spending quota
  again. The event, quota increment, and audit entry commit together.
  A send with zero deliveries remains visible for the workspace's read
  retention period. Reusing its audited key after cleanup returns a conflict.
- **Authentication**: `apps/auth` persists `email-verified` and
  `two-factor-enabled` transitions as source events. Each activation has its
  own event ID, including repeated activations that share `updatedAt`.
  `apps/api` imports the events across the service boundary
  (`importAuthNoticeEvents`) with an explicit
  bridge key (`SAVIA_INTERNAL_BRIDGE_KEY`) and idempotent acknowledgement.
  Both scheduler modes import up to 100 events per tick when the private
  Auth bridge is configured. The import advances past accounts awaiting a
  principal mapping and revisits them after the last page. Auth bridge
  failures leave the delivery of previously queued notices running.

## Delivery

Events are captured transactionally; a bounded, leased dispatcher
(`processNotifications`, 60s leases, fencing tokens) fans out recipient rows.
Invalid queued events are marked failed so delivery can continue for later
events.
An event's expiry stops new deliveries, including when a permission check
finishes after the deadline. Previously committed deliveries stay in the inbox.
Retry schedule after a failed attempt: ~1, 5, 15, 60, 240 minutes with jitter;
five failures persist until a manual retry. A retry is cleared when the
recipient leaves the audience or the dispatcher confirms loss of access.
Temporary read failures during permission checks trigger retries.
Delivery checks the recipient's scope before reading any source-specific access
data, and loads the recipient's identity once per attempt.
If an audience lookup fails, the dispatcher saves progress, reschedules that
notice from the last recipient processed, and continues with other notices.
Due retries behind the audience cursor are revisited on a subsequent pass.
Ready recipients continue in subsequent batches while another recipient waits.
The dispatcher picks queued notices in ready-time order, so new activity cannot
continually overtake an unfinished notice or a due retry.
Member and follower audiences load one page of principal IDs at a time.
Budgets per tick: 50 events, 100 recipients per event, 1,000 recipient attempts,
20s soft budget. The dispatcher checks time between recipients and commits its
progress before exiting. A later tick resumes after the last recipient
processed. `runScheduledNotifications` runs on
both workflow scheduler paths. The retired customer-profile CRM synchronization
worker is no longer part of the scheduler.

## Inbox

- `GET /api/notifications?filter=all|unread|pending&cursor&limit` (default 30,
  max 100), opaque `(createdAt,id)` cursors, `GET /count`, read/archive/read-all
  (bulk reads are idempotent, capped at 100 with resumable cursors).
  Cursors support Unicode delivery IDs and remain compatible with earlier
  cursors. Invalid cursor contents return HTTP 400.
  The inbox follows Savia's workspace host checks. If a workspace URL does
  not match your membership, open your dedicated workspace URL or Savia's
  main site.
- On a workspace URL, the inbox, unread count, and read actions include that
  workspace and the signed-in account's personal notices. The main site uses
  the account's first active membership for workspace notices.
- **Mark all as read** follows every cursor and covers account notices and
  notices from the current workspace. While the inbox stays open, retrying
  after a partial failure resumes the failed batch from its saved cursor.
  Signing out pauses subsequent batches. If sign-out fails, repeat the action
  to resume from the last saved cursor.
  The API accepts an empty body for the first batch and rejects malformed or
  invalid JSON bodies before changing any notices.
- You can mark individual account or workspace notices as read or archive them
  from the same inbox. Archiving removes a notice from **All** and **Unread**
  and preserves it for the archive retention period. Actions on separate
  notices can run at the same time. Bulk read stays unavailable until all
  active inbox actions finish.
- Task notices stay pageable when the inbox contains more than 100 distinct
  tasks. A notice whose task is missing or assigned to someone else remains
  in **All** without a completion action. Task status and pending counts use
  the workspace that issued the notice and its current task assignment.
  Reading a task notice clears its unread status. It stays in **Pending**
  until you resolve the task or archive the notice.
- **Load older notifications** adds the next page in the current filter.
  If it fails, you can retry while the loaded notices stay visible.
  Reading, archiving, or resolving a notice while an older page loads lets
  that page finish before the inbox refreshes.
  Pending reads select matching notices before applying the page limit.
  The pending count also skips notices with incomplete content or a
  mismatched workspace or account.
- A notice with incomplete stored content appears as **Notification
  unavailable** and can still be marked read or archived. Direct action
  lookup reports no action for incomplete notices or a mismatched scope,
  and attempting to resolve one returns HTTP 409.
- Actions resolve only assigned workflow tasks and administrator
  acknowledgements. Retrying completion of an already completed assigned task
  returns success. Account security notices link to account settings.
- Administrators can require confirmation of receipt. Those messages stay in
  **Pending** after being read or archived, until the recipient confirms
  receipt or the notice reaches its retention limit.
- UI: notification bell in the header, `/notifications` route with
  all/unread/pending filters, and follow controls on collection pages.
  The unread count refreshes on realtime events and when a stale count is
  shown as the menu opens. The menu offers a retry when the count fails to
  refresh and keeps the most recent successful count visible. The retry stays
  paused while sign-out is in progress.
  A disconnected start skips the inbox, unread count and follow requests.
  If the connection drops, the inbox retains notices already in memory and
  explains that a connection is needed. Loading more and changing notices
  pause until reconnect. The server remains responsible for confirming
  each action. No notification writes enter the record outbox.
  When access is denied, Savia clears the unread count and every loaded inbox
  filter for that session. Inbox actions become available after a successful
  read. Temporary refresh failures keep previously loaded notices visible.
  Each notification request times out after 15 seconds, including while
  reading the response. The inbox offers **Retry** if loading fails.
  Collection follow controls offer a retry if the status cannot be checked.
  Once Savia confirms a follow or unfollow, the button keeps that change
  visible during a temporary refresh failure. Follow actions pause during
  sign-out.
  Follow requests require an existing collection in the current workspace.
  Studio uses its selected workspace for follow status and changes. Collections
  with the same name in different workspaces have independent follow settings.
  The selected workspace must be active and the user must have access to it.
  Deleting a collection removes its follows. Recreating a collection with the
  same name does not restore follows removed by the deletion.
- Failed deliveries: inspect `GET /api/notifications/admin/:eventId/status`,
  retry with `POST .../retry`. Both actions require administrator permission
  in the workspace that sent the notice. A manual retry reopens completed
  notices for failed recipients who are still eligible, even after earlier
  deliveries leave the inbox through retention. An unfinished notice keeps
  its place in the audience while its failed recipients are rescheduled.
  Retention: read/archived 90 days, unread
  180 days (configurable per workspace, unresolved tasks and pending security
  requests are protected). Bounded cleanup batches continue past protected
  notices and verify open tasks in their original workspace using only the
  current delivery batch. Migration `0064_notification_delivery_retention.sql`
  adds the cursor index in both SQLite and PostgreSQL. Cleanup rechecks the
  current workspace retention setting before deleting a notice. If the read
  state changes during cleanup, the next scan evaluates the notice again.
  Cleanup keeps
  events with recipient retry records so failed deliveries remain available
  for inspection and retry. Disabling dispatch pauses delivery without
  deleting committed events.

## Migration order

Apply host/standalone/auth schema changes before deploying producers
(`0060`/`0020`/`0003`, then `0061`/`0021`/`0004`). Deploy consumer APIs and
the dispatcher, then producers and UI; run the workflow backfill after capture
is active. Apply `0081_notification_audience_progress.sql` before upgrading
the dispatcher and administrator retry API. Rollback preserves new tables
and source events until compatible consumers resume.

For scheduled delivery, latency is roughly one scheduler interval plus up to 30s of UI polling.
Database capacity: recipient fan-out is bounded per tick; large audiences drain
over successive ticks (see dispatch report backlog).
