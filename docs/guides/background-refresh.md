# Stable background refresh

Savia distinguishes initial loading from refreshing a read model that is already visible. Use an initial skeleton only when the current authorized scope has no successful data. Successful empty results are loaded data. Retain mounted content while a same-scope read is pending or fails transiently; show localized `ReadRefreshStatus` near that content and allow retry.

## Scope and cache ownership

Admin server reads use the existing memory-only TanStack Query client. `createAdminQueryClient` preserves a 30-second freshness window, five-minute unused-query lifetime, no window-focus refetch, at most one read retry and no mutation retry. React Admin and Studio retain their established query keys and specialized lifecycle.

New domain queries use `readKey` with session generation, principal/tenant/platform/public scope, resource and parameters. Never use previous-scope data as placeholder when a tenant, authenticated principal, record or public link changes. Keep raw tokens and credentials out of keys, logs and status copy. Public routes use opaque identifiers.

`useCurrentTenant` shares one read per authenticated generation and hostname and forwards cancellation to the API. Normal app consumers share the app's QueryClient; standalone consumers have an in-memory client partitioned by API client. Its `scopeStatus` distinguishes platform, loading, resolved, error and unavailable scopes. A failed dedicated-host lookup must not enable a default/personal tenant read. The authenticated layout blocks unresolved protected route content and offers retry; sign-in remains available.

A same-principal account/profile change emits `savia:identity-changed` for identity display and `savia:account-changed` for preferences. It does not dispose unrelated editors or caches. Actual principal replacement or logout rotates the session generation and emits `savia:principal-changed`. Logout retains `savia:session-cleared` cleanup. Protected queries, old sockets and previous-owner permissions cannot survive owner replacement. Offline fallbacks must never reuse a different principal's permissions.

## Realtime read policy

Connection callbacks distinguish `initial`, `subscription-change` and `recovered`. Deliberately changing a room's topic set does not require all existing read models to reload. Surviving listeners recovering after a real connection loss catch up; cached opening reads can explicitly request initial catch-up. The principal room subscribes to its authorized personal topic set once and filters events per listener.

Explicit sign-out stops realtime room connections and cancels pending ticket requests. Notification reads and Studio sidebar metadata refreshes remain paused through cleanup and navigation to sign-in. A subsequent verified session can resume these reads.

`useRealtimeQuery` invalidates exact scope-aware keys. Its scheduler coalesces hints for 200 ms across consumers of a QueryClient/key. A hint received during an active read waits for that read to finish and makes one authoritative follow-up, rather than joining an opening read that might predate the change. Removed/inactive views do not start additional reads. Specialized manual loaders can retain `useRealtimeRefresh`, which serializes same-scope refreshes and defers dirty drafts.

Use domain-specific invalidation. Account hints invalidate permissions and identity display without invalidating every auth/session check. Realtime refresh only reads state; it must never send provider messages, authorize a connection, publish resources or repeat a mutation.

## Editing and failure handling

Keep draft state independent of server read models. Clean forms may adopt fresh values. Dirty/submitting forms defer refresh/reset and surface the existing remote-change notice. Revision conflicts, deleted records and revoked permissions retain explicit domain handling.

In Assistant Configuration, retrying a failed background read preserves unsaved
fields. Once a save returns, older background results and temporary errors
cannot replace its state. An authorization failure still clears the settings.

In **Connections → Accounts and Connections**, Savia reads the provider catalog
and the signed-in user's connections separately. If the catalog fails, saved
accounts stay visible. If the account list fails, enabled services show an
unverified status until the read succeeds. Retry repeats only the failed reads.
A successful empty account list lets the user start connecting services.

The **Connected** filter shows the number of connected services and hides
unlinked and expired accounts. **All** restores the catalog. If the last
connected account goes away, the list returns to **All**. **Refresh connections**
rechecks both lists without opening an authorization window. A service omitted
from the catalog or awaiting setup can still have a saved account. Its account
status stays visible, with management actions disabled until the service is
available. Opening another integration tab does not start these reads.

Disconnecting requires confirmation for the specific account shown. Replacing
an account closes the prompt even if the connection ID stays the same. Leaving
the tab or changing users closes the prompt and cancels any pending provider
window. A completed authorization is accepted once, even when the provider
sends duplicate notifications. After a successful change, the confirmed result
replaces the previous account state immediately. A failed verification read
keeps that result visible until the user retries. If a change is rejected with
a 401 or 403, the page clears cached data and rechecks read access without
repeating the change.

During deployment maintenance, the page shows a maintenance notice and pauses
connection actions. It retries each affected read once after the server's
`Retry-After` delay, or after one minute if the header is missing. If maintenance
continues, the user can retry manually. The retry never opens an authorization
window or repeats a disconnect. A 401 or 403 clears both lists for the session.

**My Day** shares the connection inventory across the calendar and inbox.
Local connection changes refresh mounted calendars immediately. A realtime
change arriving during an inventory read triggers a fresh check, so a late
response cannot restore a removed account. Logout and account replacement
cancel pending personal connection requests and discard the prior session's
cached inventory.

When disabling MFA in **My account** succeeds, the account page cancels
any earlier account read before showing the saved MFA status.

In Service Credentials, retrying a workspace list failure keeps the existing
workspace and its draft visible. Removing access to a workspace closes its
credential editor. Selecting a different workspace starts a fresh Geoapify
draft, and the badge and editor read that workspace's saved status together.

The Admin and Studio QueryClient factories use `createProtectedReadCache`, which discards a denied query's cached data while preserving its error. Specialized manual loaders apply the same `isReadAccessDenied` check.

Transient errors preserve the last successful data. Initial errors show a load error rather than a false empty success. A 401/403 or logout removes protected content; background error retention never overrides access checks. Scope/request generation guards prevent late completions from committing into a newer scope. A later action result takes precedence over older background errors.

## New read models

Use the application's QueryClient and a stable scope key. For example, a tenant detail reader can use the existing API client:

```tsx
const sessionGeneration = useSessionGeneration();
const queryKey = readKey(
  { sessionGeneration, kind: "tenant", id: String(tenantId) },
  "tenant-details",
);
const read = useQuery({
  queryKey,
  enabled: scopeReady,
  queryFn: ({ signal }) => apiClient.get(`/v1/tenants/${tenantId}`, { signal }),
});
useRealtimeQuery({
  topics: ["tenants"],
  tenantId,
  enabled: scopeReady,
  queryKeys: [queryKey],
  blocked: dirty || saving,
});
```

Render an initial skeleton only while there is no successful data. Keep the loaded subtree in place during `read.isFetching` and show `ReadRefreshStatus` beside it. Keep mutation feedback and read errors separate. When a refresh starts clean but the user edits before it finishes, compare the edit/request revision before adopting server values, as the branding editor does. A scope switch or denied read clears protected content.

## Verification and rollout

For each domain verify loaded → pending → success/error → retry, empty success, draft/focus/DOM identity preservation, scope change with an old request pending, and current action feedback. Shared tests also cover duplicate consumers, hint bursts, in-flight follow-up, actual recovery and principal replacement.

The migration is tracked in [the coverage inventory](app-refresh-inventory.md) and [the implementation plan](../superpowers/plans/2026-10-08-app-refresh-stability.md). An inventoried candidate is not yet verified compliant; the final gate includes all first-party feature groups, desktop/mobile-width browser checks, full CI and the exact deployed preview commit.
