# Automatic refresh coverage

Last reviewed: 2026-11-05.

## Contract

Savia sends authenticated WebSocket change hints and reloads data through the normal authorized APIs. Messages never contain record bodies, credentials or notification contents. Platform administration uses the platform room; tenant data uses `tenant:<id>`; personal data uses a self-only `principal:<id>` room. Tenant 0 is the platform workspace, not a bypass for another tenant's authorization.

When a ticket request hits the principal rate limit, the admin client shares the server's
retry deadline across rooms for the same client and session. Without a usable
deadline the delay is 60 seconds. A small random delay spreads retries. Leaving
a screen keeps the deadline in memory. A different account or a full page
reload starts fresh. The first acknowledgement after the delay triggers one
recovery read for subscribed consumers. This leaves server limits unchanged.
Plugin list refresh on a browser online event is independent of this socket.

Branding subscriptions wait for a valid dedicated tenant ID. An unresolved or
failed tenant lookup must not fall back to tenant 0. On the shared platform host,
only platform administrators request tenant-0 branding hints; regular accounts
keep the opening branding read without sending an unauthorized settings ticket.
The server continues to check active membership and platform administration on
every ticket request.

For positive tenant IDs, an initial settings-only subscription and the
Studio sidebar share a single 500 ms deadline. The ordinary sidebar
triggers a combined ticket immediately when it joins. A sidebar waiting
for Studio or Request can use the remaining time for the page to mount.
Additional topics outside that group end the wait immediately. The timer
does not delay opening data reads. A settings-only screen can receive
its first branding hint later. The deadline does not apply to personal
or platform rooms, tenant zero, reconnects or live subscription additions.

The Request provider joins the integrations topic once the editor route,
list permission and tenant scope are confirmed. This lets the sidebar and
editor share the initial tenant ticket while the editor module loads.
The workspace still filters events and protects unsaved changes. The
documentation route does not start an editor subscription.

Components share a socket per room within each browser tab. The personal room subscribes to account, notifications, and personal integrations together, filtering events per listener. Opening or leaving a personal integration page does not replace that socket or trigger account refreshes. Tenant and platform topic changes rebuild their subscriptions with a distinct subscription-change acknowledgement; existing read models do not mistake that replacement for transport recovery. Actual reconnect acknowledgements refresh the subscribed read models to recover missed events. By default, the first connection acknowledgement does not refresh generic read models: each screen loads its data when opened. Cache-first consumers can opt into initial catch-up with `refreshOnInitialConnect`. Studio sidebar navigation uses it when local metadata caching is enabled, so cached objects and pages are replaced by an authoritative read after connecting. Real change hints and later reconnect acknowledgements still refresh them. This avoids a redundant account/identity refresh burst and loading flicker after opening a page. Studio workspace synchronization retains its separate connection catch-up behavior. Bursts are coalesced for 200 ms. Scoped query invalidation is shared across consumers; hints arriving during an active read cause one authoritative follow-up. Manual refresh hooks serialize reads and retain a bounded follow-up. See [stable background refresh](background-refresh.md) for scope, draft and error policy. The permanent “En vivo” badge has been removed. Absence of that badge does not disable automatic refresh.

A principal rate limit with a valid future `Retry-After` uses that deadline even when it is less than 60 seconds. Other ticket HTTP 429 responses defer new attempts for at least 60 seconds and honor a later server deadline. The API returns `error.code = REALTIME_LIMIT` and `error.scope = principal` when the authenticated principal has exhausted the shared realtime request limit. This marker contains no user identifier. Admin applies that deadline across rooms for the same API client and authenticated session in this tab. A room capacity response, an older API without the marker or an unrelated 429 only defers the affected room. Overlapping deadlines use the latest expiry.

A subscription replacement or remount respects the existing deadline. Active sockets keep receiving events. Requests already in flight may still complete. A new principal starts independently. Only timestamps survive unmounting. Tickets, event payloads and listeners are discarded. The API still enforces membership, per-room capacity and the principal rate limit on every new connection.

Assistant conversation and generated request-page hints use the self-only principal room. They contain only the thread/run identifier and, for request pages, the page name. Each consumer refetches its existing authenticated API; initial connection, change events, reconnects, and returning to the tab perform catch-up reads. The admin client sends no periodic WebSocket heartbeat. Transport close/error events still trigger exponential reconnect attempts.

A successful request-page history read clears a previous history error. A
submission error stays visible until the user starts another submission.
If the response to a quote submission is lost, retrying the same form values,
mode, and operations in the open page reuses the pending execution IDs, even
if another quote was submitted in between. The page skips executions it has
already confirmed and recovers known results from history when available.
Changing the order of fields in the payload preserves the retry ID, including
when the API compares values from older saved runs.
A history read started before a new receipt triggers a fresh read when it
returns. A delayed running receipt preserves any completed or failed result
already present in history for that execution.
Request-page history, catalog reads, and execution receipts use Studio's
15-second JSON body deadline. A timed-out receipt can still be recovered from
history or by retrying with the pending execution ID.
Authorization failures clear protected run results and invalidate responses
from work already in flight. A later authorized request can show results again.

These private writes now create transactional outbox rows in the same D1 commit as the thread or run change. The API tries the Durable Object immediately after commit, then scheduled repair retries pending rows every minute and marks them published only after the hub accepts them. `/v1/realtime/events?after=<cursor>&limit=1..100` returns events for the authenticated principal only. Consumers that use this replay API must advance `nextCursor` and deduplicate by `eventId`. The current assistant and request-page screens do not consume replay; they refetch authoritative state on change hints and reconnects. The WebSocket is a wakeup hint, not a receipt for every socket.

The API returns `durable: true` only when `REALTIME_OUTBOX_RECOVERY_ENABLED=true` is configured and `REALTIME_HUB` exists. That flag is an operator assertion that scheduled repair is enabled and monitored; it defaults to false. Older backends return 404. If the event cursor is older than retained history, the API returns 410 `REALTIME_CURSOR_EXPIRED` with `resyncRequired: true` and `resetCursor`; clients must refetch current state and then resume from that cursor.

Published rows are retained for 30 days; pending rows are never pruned. Cleanup is bounded to 5,000 expired rows per 15-minute run (up to 480,000/day). The scheduled repair sends up to 200 pending rows per minute (up to 288,000/day); this leaves room under the Worker subrequest cap because each event may require a DO publish and a D1 acknowledgement update. Normal writes attempt delivery immediately, so the sweep is a crash/failure repair path. Each `realtime_outbox_repair` log includes a bounded pending-row signal and the age of the oldest pending row (the query reads at most one row; no unbounded count). Configure a log-based alert when `pending=true` and `oldestPendingAgeMs > 300000` for five consecutive minutes; investigate D1/DO failures and scheduling, and keep `REALTIME_OUTBOX_RECOVERY_ENABLED` false until repair is healthy. The repository does not provision that external alert automatically. Each Durable Object room still caps at 1,000 concurrent sockets; larger room populations need a separately tested sharding design.

Administrative forms defer automatic refresh while you have unsaved edits. If you edit a user or tenant while its record reloads, the form keeps those edits and shows a reload option when another change arrives. Choosing to reload and discard the draft replaces the edits with the latest saved values.

Record edit dialogs keep their unsaved inputs while read models update. Designer sessions keep their starting schema until explicitly reloaded. Workflow and role editors retain their revision guards. Clean read models refresh automatically. The server authorizes every read and write, including those triggered by a change hint.

## Coverage

| Surface                                             | Implemented behavior                                                                                                                                                                                                                                     |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Users and tenants                                   | Lists and open administrative forms subscribe to platform hints. User-list refresh bypasses the identity client's short cache. Dirty forms retain their values.                                                                                          |
| Roles and assignments                               | Tenant-scoped role catalog, effective permissions and audit invalidate on policy/assignment changes. Assignment drafts offer explicit reload; deleted or stale roles cannot silently become new roles.                                                   |
| Studio records                                      | Tables, summaries, record detail, relations, activity, tasks and attachments refresh from scoped hints. Local workspace collections request synchronization and refresh auxiliary server read models.                                                    |
| Studio metadata                                     | Object/schema, views, sources, relations, audit and navigation read models invalidate by topic family. Designer drafts remain stable while remote changes are signaled.                                                                                  |
| Applications and plugins                            | Tenant installation/enable state and extension/store panels refresh. Configuration/upload drafts are retained until explicit reload. Extension connection/run panels reload their read models.                                                           |
| Workflows                                           | Definitions, execution detail/history and inbox subscribe to tenant hints, including durable asynchronous execution transitions. Query focus behavior and explicit mutations refresh state; no query interval is configured.                             |
| Notifications                                       | Recipient-only delivery/read/follow hints refresh inbox and unread count. Administrative delivery-status hints target the author separately. Event hints, focus, and explicit retry refresh state; no interval is configured.                            |
| Connections and Savia Request                       | Tenant connection/rule/run state and saved request flows refresh. Aggregate CRM administration additionally uses authorized tenant-0 hints. Personal connections/calendar actions use the principal room; fresh reads bypass the short connection cache. |
| Settings                                            | Branding, service credentials, assistant configuration and AI employees subscribe to settings hints. Secrets are never included in events.                                                                                                               |
| Account and My Day                                  | Account identity, active tenant, appearance, sidebar preferences and widget layout refresh on personal hints. Collection widgets also subscribe to their own tenant's data/schema; plugin widgets refresh installation state.                            |
| Assistant conversations and generated request pages | Thread saves/deletes and completed/failed page runs publish identifier-only hints to the owning principal. Open views refetch on events, initial/recovered connections, and focus. No periodic poll is used while connected or disconnected.             |

Resolving a workflow task from Studio, Savia Flows, or Notifications refreshes the workspace workflow inbox and the assignee's Notifications inbox through their existing rooms. The hints contain no task or notice content.

## Boundaries

- This browser policy disables recurring refresh requests and socket heartbeats. Worker cron schedules remain a separate backend concern: they run due workflows, repair durable outbox rows, and perform configured cleanup/recovery work. Removing those schedules would pause product functions and is separate from browser polling.
- Direct writes to external databases, calendars, CRMs or provider systems cannot generate Savia hints unless a Savia ingestion path observes and persists them. Provider-specific synchronization schedules still determine when those changes become visible.
- A platform-wide marketplace release outside the tenant installation API does not fan out to every tenant's open catalog. Reopening/refreshing the catalog fetches those releases; tenant install/enable changes do propagate.
- Third-party plugin iframe internals control their own data subscriptions. Savia refreshes their installation/catalog state; arbitrary custom plugin UI is not automatically made realtime by this transport.
- When the WebSocket service is unavailable, these read models update on focus, reconnect, explicit user refresh, or a later change event; there is no periodic fallback poll. Offline workspace synchronization has a separate lifecycle.
- A live but half-open WebSocket may not be detected until the transport reports closure or an event send fails because the client sends no heartbeat. This avoids periodic socket traffic; connection health can be added later through server-driven closure detection or a user initiated reconnect that does not send regular pings.
- Pending assistant provider jobs, request-page runs, workflow executions, notification delivery, recording transcription, quote submissions, and personal-integration reads do not poll in the background. They update from events where supported, on focus/online return, or through explicit status/refresh actions. If the user leaves a tab open without events or changes focus, visible progress can remain stale until they refresh. Restoring background progress without periodic traffic requires a durable event source for each surface.
- Generic read models without initial catch-up rely on their opening read until subscription is established. A change between that read and the first acknowledgement can be missed until the next hint, manual refresh or reconnection; this behavior remains for topics without a durable outbox.
- Private durable events replay only within their 30-day retention window. Cursor expiry requires a full refetch. A successful Durable Object response confirms hub acceptance, not receipt by every connected browser.
- Keep the durable capability false in environments where scheduled repair is paused, absent or unmonitored; a healthy WebSocket does not prove recovery is available.

## Implementation references

- Shared transport and deferred refresh: `apps/admin/src/realtime/use-realtime.ts`, `use-realtime-refresh.tsx`.
- Studio mapping and reconnect recovery: `apps/admin/src/features/studio-engine/studio-realtime.tsx`.
- Backend authorization: `apps/api/src/realtime/protocol.ts`, `routes.ts`.
- Transactional private event outbox and replay: `apps/api/src/realtime/outbox.ts`, `packages/db/migrations/0062_realtime_event_outbox.sql`, and its PostgreSQL equivalent.
- Successful mutation classification: `apps/api/src/realtime/mutation-hints.ts`.
- Event/focus-only admin refresh and pending-job status actions: `apps/admin/src/features/assistant/assistant-bar.tsx`, `apps/admin/src/features/assistant/use-assistant-threads.ts`, `apps/admin/src/features/studio-engine/request-page.tsx`, `apps/admin/src/features/studio-engine/workflows.tsx`, and `apps/admin/src/realtime/use-realtime.ts`.
- Durable workflow and notification publishers: `packages/studio-server` processors and their API runtime callbacks.
- External data behavior: `docs/external-database-sources.md`.

## Verification

Automated tests cover topic authorization, principal/tenant isolation, no publication after failed writes, durable workflow/notification callbacks, shared socket routing, reconnect, burst coalescing, scope cancellation, cache bypass and draft preservation. Local browser checks use two authenticated tabs and temporary fixtures; no real user creation, invitations or provider messages are required. See the implementation plan for the completed verification record.
