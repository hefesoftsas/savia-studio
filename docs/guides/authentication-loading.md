# Authentication loading

The application boot splash, login redirect, OAuth callback and OAuth form
submission share the logo, loading bar, dimensions, colors and message
defined in `packages/tenant-host/src/loading.ts`. The admin's `PwaSplash` renders
the same presentation used by the authentication worker's server-rendered
loading state. Vite inlines the markup and CSS into `apps/admin/index.html`
for first paint. The installed app keeps the mark centered while the loading
bar appears below it. Embedded plugin screens retain their compact spinner.
If the OAuth callback fails, Admin uses the sign-in layout. On the canonical
host, a verified transaction can supply the initiating workspace's public
branding. Admin falls back to the current host's branding or the Savia logo.
The message and **Sign in again** link follow the selected language. API
and provider messages stay out of the page.

While the private application is downloading, the bar shows the percentage of
its preloaded JavaScript and CSS that is ready, weighted by each file's build
size. It counts each finished asset once, including cache hits. React resumes
the same measurement when it takes over from the HTML. Optional routes,
session requests and workspace data are excluded. The bar returns to an
indeterminate state once those assets are ready or a preload fails. Waiting
for sign-in has no reliable duration, so it never shows a guessed percentage.

On an online load of the same-origin Admin home, the entry point starts the
existing session refresh while the application modules load. The session check
joins that refresh and handles its result, including a failure that arrives
before the application loads. Identity, workspace permissions, and the offline
lease still go through the normal checks before the workspace opens. Public
links, password reset, OAuth callback, and cross-origin API configurations use
their usual entry flows. On the first identity verification, the optional
profile-photo request runs alongside the identity request. The lease and
workspace can open as soon as identity and permissions are verified. The
profile menu joins the same photo request when it needs the image.

The build keeps the private shell preloads at low priority. It hints
the application entry first, followed by the small scripts in the same
graph. This frees HTTP/1 connections for the refresh request while the
larger modules download. The scheduling change adds no requests and
leaves module evaluation, styles and the public entry unchanged.

On a direct link, the profile menu or a permission check can mount before
the route guard. They start or join the same in-flight identity verification
for that account, permission set and revocation marker. The guard still
performs a fresh check after that verification settles. A different owner,
permission set or revocation marker prevents reuse of a startup response.
An older tab cannot overwrite a newer profile or revoke it with a late error.
An explicit denial of the permission read also stops offline access.

An interrupted HTTP 4xx response still carries its original status even if the
JSON body stalls or contains a network error message. A transport timeout
without a server decision can reuse an unexpired offline lease. It cannot
renew that lease. During a disconnected cold start, callers can share a failed
refresh for up to two seconds. An explicit session check or an online request
can retry immediately. See [offline access](../local-first-collections.md#offline-access-and-recovery)
for the additional checks when reopening a prepared Studio collection.

## Phone and tablet sign-in

The sign-in and recovery screens keep one form per step. Work sign-in,
password visibility, recovery and verification controls have touch targets
that also work with a keyboard. Tablets keep touch targets at least 44 pixels
high in both the single-column layout and the wider two-column layout.
Two-step verification shows a QR code and
scanning instructions when an image is available. Otherwise, it directs the
user to the manual setup instructions. Both paths use the same verification
form and account protections.

## Admin navigation

When opening the My Day agenda with an access token, Admin starts loading
its page code alongside widget preferences. The agenda stays mounted while
Admin checks access to Studio. Showing the Tasks link preserves the widget
layout and any edits in progress. A direct link to
`#/my-day?view=day-tasks` waits for Studio access and skips the agenda
preload. An allowed visit opens Tasks. If access is denied, the user sees
the agenda without the Tasks link.

In the local browser check, an empty dashboard, a disabled extension and
an enabled widget ran against both the original and current releases in
Chromium and WebKit. All 12 visits made one widget preference request.
Before preserving the agenda mount, the six WebKit visits made two
requests each. A direct Tasks visit needed none of the agenda manifest,
screen script or layout until the user selected Agenda. The regression
test in `apps/admin/src/features/personal-plugins/route-registry.test.tsx`
holds the permission result while typing into the mounted page.

Inside the authenticated layout, focusing or pressing an internal link
starts loading the destination module. Hovering with
a mouse or pen does the same after 90 ms. Moving across links cancels the
pending timer. These hints are skipped offline, in data saver mode and on
connections reported as 2G or slower. Scheduled Studio and Savia Request
preloads check again before reading permissions and immediately before
starting the imports. Disconnecting during either wait drops the work.

Navigation shares an in-flight import. User and organization list links
also prepare their modules on intent. This does not read the directory or
the selected user. The normal access checks still gate content. A failed
speculative import can be retried on navigation.

Admin routes, personal workspaces, Studio panels and the Savia Request
editor keep their loading state local to the panel. An already prepared
page can render on the first commit. A pending import mounts the screen
with its latest props as soon as the code arrives. Leaving the route
before that point prevents the abandoned screen from starting data reads.
Nested content can still suspend and use the route's accessible fallback.

Focusing the assistant launcher or pressing it can prepare the panel
module. Conversation code starts loading when the panel opens. Preparing
the launcher does not read conversations, create a thread or send a
message. Closing the general assistant can keep one unsent plain-text
draft in memory for the current thread and session. Reopening restores
the draft into an empty composer only after the existing workspace check
confirms the same tenant. Switching threads, replacing a session or
reloading the document discards the slot. Attachments and drafts without
a verified workspace are excluded. This does not save text in browser
storage or send it to a provider.

For a personal workspace release, Admin validates the manifest, module ID,
version and complete list of host imports before starting asset requests.
The integrity-checked script and optional stylesheet then load alongside
the host dependencies. The module factory runs only when all three are
ready. A failed load removes the stylesheet and clears the failed request.
Sidebar slots keep their existing fallback while the module loads.

## OAuth form

OAuth keeps its form mounted while a request is pending. It shows the loading
state until navigation begins, or restores the form when credentials fail,
second-factor input is needed, or MFA enrollment requires another step. Existing
tenant branding remains on the form. On mobile, the logo stays above the
active step and the decorative animation is hidden. Android can resize the
layout when the keyboard opens. The loading indicator exposes an accessible
status and respects reduced motion.

Opening the authentication worker's login page directly can omit the signed
OAuth request. After successful authentication (including any second factor),
the page returns to the configured admin login route to start a fresh
authorization. The same recovery applies after social or SSO authentication.
It does not call the OAuth continuation endpoint without a signed request;
normal signed requests keep their original continuation and destination.

The API forwards the optional signed `oauth_query` on password sign-in, TOTP
verification and recovery-code verification. Better Auth validates this context
and uses it when creating the session to complete the requested authorization.
Dropping the query at the API boundary leaves `prompt=login` pending: a valid
second factor then returns to login instead of the application's callback.

If a second-factor challenge expires or exhausts its permitted attempts, the
login page starts a fresh authorization through the configured admin login
route, preserving the tenant host. MFA challenges expire after five minutes
and are single-use. An incorrect authenticator code keeps the form available
while the challenge still permits another attempt. Account lockout messages
remain visible. Both authenticator and recovery-code sign-in use this recovery
path. The client reads Better Auth's `code` field as well as OAuth's `error` field
to identify a challenge that needs to be restarted.
If the authenticator or its recovery-code configuration is removed while an
MFA form is open, the form restarts sign-in and keeps the requested destination.
If the session expires before MFA setup can generate the authenticator code,
the setup form starts a fresh sign-in through that same Admin route.
An incorrect password keeps the active setup form available for correction.
If the response lacks the authenticator setup URI, the form remains available
for retry. When the setup details appear, focus moves to the verification code.

The shared loading style is delivered through the existing authentication CSS
route; it does not require a new script or animation library. It represents
pending work and does not add a minimum display time or delay navigation.

Admin API requests preserve the HTTP status when an error response has
an empty, invalid, interrupted, or stalled JSON body. If the server already sent a
`Retry-After` deadline with HTTP 429, the client preserves it even when the
response body times out.
Admin queries handle HTTP 401 and 403 on the first failure and clear any
protected data they previously cached. HTTP 429 is also reported on the first
failure so the client does not automatically repeat a rate-limited request.
The client also reads JSON media types such as JSON:API and uses the problem
detail or title when an error arrives as `application/problem+json`.
Successful no-content responses are accepted even if they declare a JSON media type.
The JSON client rejects an HTML page returned by an API route, even if its
HTTP status indicates success. Callers that need HTML use the raw response API.
For JSON writes, the client preserves caller-supplied request headers, including
an explicit content type, and adds authentication headers to a copy.
Admin API requests allow up to 15 seconds to obtain an access token, then start
the request's separate deadline. The standard request deadline is 15 seconds
and covers the body for JSON and OAuth session requests. Requests that callers
cancel before they start never reach the network. Cancelling a request in
progress preserves the caller's cancellation reason. Reaching the deadline
reports a timeout even if the transport returns its own abort error. Page-file
uploads and companion recording uploads allow five minutes for larger files and
slower connections. If the application splash or a route fallback remains
visible for 15 seconds, it replaces the spinner or skeleton with
actions to retry or return to sign-in. The users list also shows a retry action
when its data request fails, including when it reaches the request deadline.

The OAuth sign-in and second-factor forms restore the failed form after 15
seconds if the authentication request stalls, including while reading its
response. The form recovers even when the transport ignores cancellation.
The form discards late responses and lets the user explicitly retry.
The pinned OAuth provider decodes URL-encoded exchanges from their original
UTF-8 bytes in Workers. The parser still validates repeated client fields and
preserves the ordered list of resource values.
The SSO connection lookup has the same deadline and restores its form on timeout.
Editing the SSO email or starting another lookup clears the previous connection
choices. Only results for the current email are offered.
Choosing one of several SSO connections blocks additional selections while
the sign-in request is pending. If it fails, the choices become available again.
When sign-in requires a second factor, keyboard focus moves to the
authenticator code after its form appears, including after returning from SSO.
After a failed code verification, focus returns to the current code field
so the user can correct it and retry.
If the second factor succeeds and OAuth continuation fails, **Continue to
Savia** retries only the continuation. If the verified session has ended, the
login page starts a fresh authorization.
After social sign-in or SSO, **Continue to Savia** also retries a failed
continuation with the original signed request. If the SSO session has ended,
the login page restarts authorization for the original destination.
Tenant discovery on the sign-in email field only remembers confirmed results.
It helps the user find the right sign-in options. The server determines the
workspace again from the authenticated account after password, SSO or social
sign-in, even when the email lookup never ran.
A dedicated workspace redirect requires a configured tenant domain. Sign-in
on the local development host or an isolated branch Preview continues on the
current origin.
A later blur can try again after an unconfirmed or timed-out lookup.
If tenant navigation stalls, the same email can trigger a new lookup while the
manual continuation link remains available until the next navigation begins.
Submitting the sign-in form or choosing a social provider cancels any pending
tenant redirect. A late lookup cannot interrupt the sign-in attempt or replace
its response.
If the browser does not finish navigating to a social provider, the page
restores the sign-in controls along with the manual continuation link.

The Admin OAuth bridge waits up to four seconds for the authentication client
metadata and up to ten seconds for authorization, code exchange, or session
renewal, including reading the provider response.
A branch Preview allows eight seconds for the metadata lookup. The initial
authorization GET can retry that lookup once after a transport failure or a
502, 503 or 504 without a Retry-After header. The retry needs at least 250 ms
left in the original deadline. Transaction creation, authorization redirects,
code exchanges and token refreshes are never automatically repeated by this
recovery path.

If authorization cannot start, an HTML navigation receives an uncached 503
page with a manual retry link to the same URL and destination. The first
Accept-Language preference selects Spanish, English or Portuguese, with
Spanish as the fallback. API clients receive the structured
`AUTHENTICATION_UNAVAILABLE` response. Neither response exposes provider
errors or request parameters.

Clearing the browser session cancels pending OAuth token exchanges and renewals.
Responses from those requests cannot restore the old session after sign-out.
An avatar request can only update the cache while it remains current, so an
older response cannot overwrite the profile photo after a profile refresh.
An invalidated identity request cannot replace the current principal or clear a
newer identity result, even if the previous request fails.
A permission lookup still in progress at sign-out returns signed-out permissions
and cannot repopulate the session's offline cache.
Explicit logout waits for the server sign-out and workspace cleanup before
clearing mounted queries and redirecting to authorization. Clearing auth queries
while asynchronous cleanup is still pending can trigger another authentication
check and repeated logout, leaving the current tab blank. Query cleanup still
runs if workspace cleanup fails.

Logout still rotates the session read generation to invalidate protected reads,
but only principal replacement changes the application subtree key. Keep React
Admin mounted during logout so its active logout hook can finish cleanup and
redirect. Office availability starts after the authenticated layout mounts.
Clearing the session discards pending results and stops Office availability
requests while logout finishes.

If the browser does not finish an OAuth redirect within ten seconds, the page
restores its content and exposes **Continue to Savia** as a normal link to the
same server-provided destination. It preserves the authorization, PKCE and MFA
requirements; the link does not create a different session or grant.

Profile refresh and background route reads do not re-enter the application boot
splash. Actual principal replacement rotates the authenticated subtree and
discards previous-owner state. Before authentication, the page title uses
public branding or the hostname. It observes the authenticated layout's
workspace lookup without starting its own private request. Dedicated tenant
lookup has a separate boundary:
its initial failure offers retry and prevents protected default-scope reads while
keeping sign-in available. See [stable background refresh](background-refresh.md)
for read retention and authorization-denial rules.

Explicit sign-out immediately shows a branded “Signing out…” transition and
makes the workspace inert while server sign-out and cleanup finish. The workspace
stays mounted so pending auth work can complete. The transition adds no artificial
delay, respects reduced motion, and releases its busy state if sign-out fails.
Automatic access failures do not display this explicit sign-out transition.
If the signed-out route mounts during sign-out, the original action owns the
redirect and starts only one authorization request.

## Completing sign-in

The signed login request and the Admin transaction each have a ten-minute
lifetime. Previously the transaction expired after five minutes, so a user
could finish a valid sign-in form and reach an expired callback. The time
starts when authorization begins, including time spent away from the form.
The separate five-minute MFA challenge and token lifetimes are unchanged.

The API consumes a transaction once, before exchanging its code. An expired
or repeated request cannot sign anyone in. For five minutes after expiry,
an unused transaction can still supply the original workspace and an allowed
destination for **Sign in again**. Without a matching transaction, the link
starts a fresh authorization on the current host. The callback never recovers
a destination from an unverified state or a shared return cookie.

Admin removes the callback parameters from browser history before posting
them. Early access-token reads share that exchange, including a failed result.
They cannot repeat the exchange or renew a session against the canonical
callback origin while signing in to a tenant. Protected workspace lookups
wait for completion. An app update also defers its reload and update notice
until the callback has left the screen. If completion takes longer than
15 seconds, the recovery action starts a new authorization.

## Session and request diagnostics

For `INVALID_OAUTH_STATE`, the API logs a reason under
`Savia admin OAuth callback rejected`. An `expired` transaction is still in the
recovery window. A `binding_mismatch` means the original workspace origin is
missing or the client or redirect URI changed. A `not_found` result can mean
that the transaction was already used, is too old to recover or never existed.
This event omits the URL, state, code, cookies and account details.

If the verified workspace is on another host, the
browser replaces the callback URL and verifies the session on that host before
saving a local identity. A route from another tenant is discarded. During
impersonation, the browser never saves an offline identity for the target.
Entering and exiting impersonation invalidate outstanding reads, then reload
the document so renewal can verify the new owner and host. While that redirect
is pending, React Admin's automatic logout cannot start a competing sign-in.
Browsers with Web Locks serialize renewals across tabs on the same origin.
Each tab waits for the preceding response to update the shared cookie before
renewing. The wait counts toward the existing request deadline. Tabs in the
same impersonation share an opaque revocation marker. Each tab still verifies
its own identity online.

A browser visiting another workspace receives a `TENANT_HOST_MISMATCH` response
with its assigned hostname when the API can verify a live session binding.
The browser replaces the incorrect URL within the same deployment. It discards
record identifiers and query parameters from the previous workspace. A request
without a usable session receives 401. Other cross-origin clients retain
configured-client CORS validation.
This avoids a provider initialization delay before an inevitable login redirect.

The auth worker reports `auth_schema`, `auth_bootstrap` and `auth_dispatch`
durations in its `Server-Timing` response header. Compare those phases with the
request's total time before attributing a delay to schema or bootstrap work; a
slow response alone does not identify which phase is responsible.

API `GET /api/auth/admin/authorize` redirects and unavailable responses report
completed phases in `Server-Timing`. These can include `oauth_client`
(admin OAuth client metadata lookup), `oauth_transaction` (PKCE transaction
creation and persistence), and `oauth_authorize` (the authorization redirect
service call). These values are durations only. The header omits request
URLs, state, tokens and cookies.

Protected API requests without an `Authorization` header or any `Cookie` are
rejected before the API calls the internal session service. Requests with
cookies still validate their session with the auth worker. A transport
failure or an HTTP 500, 502, 503 or 504 without `Retry-After` can trigger
one retry of the private session GET within a shared five-second budget.
This also covers the first load of an embedded Store screen. A signed-out
response, caller cancellation or an invalid response stops the lookup.
The API never repeats the original plugin request or an OAuth exchange.

## Deployment preparation

Managed preview and production releases prepare Auth before opening application
traffic. The frozen Auth configuration includes `SAVIA_AUTH_DEPLOYMENT_REVISION`,
set to the exact source commit. After publishing Auth, the managed publisher runs
`scripts/initialize-auth-deployment.mjs` through a short-lived authenticated service
binding. The initialization endpoint requires the internal bridge credential and
an exact revision match. Credentials are never written into the probe configuration
or command arguments.

Preparation performs schema migrations, bootstrap client reconciliation and OAuth
resource seeding, then records readiness in Auth D1. Readiness includes the revision,
a SHA-256 configuration fingerprint and public client metadata. Normal managed
requests load this record once per handler and do not rerun migrations or bootstrap
writes. `auth_readiness` measures this lookup; managed requests omit
`auth_schema` and `auth_bootstrap` because those phases ran at deployment. Missing or mismatched readiness returns 503 instead of preparing Auth during
login. A failed preparation blocks API publication and uses the existing release
recovery path. Previous readiness records remain available for rollback. Local and
branch environments without the managed revision retain lazy initialization.

Preparation also completes Better Auth's explicit schema validation before
recording readiness. Managed request handlers disable its automatic background
schema check. A short metadata request must not start request-owned introspection
that later authentication requests would await after the first request has ended.
Runtime handlers rely on the validated readiness record; deployment and local
initialization retain schema validation.

The backup write barrier exempts conservative, single-statement `SELECT` reads.
Previously, even tenant and login-policy reads acquired and released durable
write permits, adding two coordinator calls per query. Writes, ambiguous SQL,
batches, and `exec` still acquire permits; `UPDATE ... RETURNING` remains guarded
even when executed through a read-shaped method such as `first()`. Policy reads
remain current on every request and are not replaced with a cross-request cache.
The gate client also cancels unused response bodies after successful permit
release and before retrying failed coordinator responses. This prevents
unneeded internal response streams from accumulating. It is a resource-lifecycle
hardening change; current live evidence does not establish it as the cause of
the reported pending Auth requests.

The API login proxy also reports tenant-context lookup, registration preflight and
the final Auth round-trip in `Server-Timing`, alongside Auth's own phases. Tenant
resolution is reused within the request; branding, tenant validation and registration
availability keep their existing checks. Use these measurements to distinguish
remaining database/network time from deployment preparation.

The public login context resolves the tenant and its optional branding in one
database query, preserving canonical-slug priority, aliases and active commercial
tenant filtering. Registration preflight and the Auth login page run independent
settings, email availability and password-policy reads concurrently, and internal
OAuth client metadata endpoints (`/_internal/oauth/admin-client` and
`/_internal/oauth/scalar-client`) return directly from the readiness bootstrap
before awaiting the Better Auth database adapter. These reads remain scoped to
the request, so policy changes do not wait for a cross-request cache to expire.

A temporary OAuth renewal failure (timeout, network error, rate limit, provider
server error or malformed token response) returns `503 AUTHENTICATION_UNAVAILABLE`
and preserves the renewal cookie and origin record. A later retry can reuse that
session. Only a confirmed `invalid_grant` or `invalid_token` from the provider
clears renewal state and returns 401. The browser stops trying to renew only
when it receives HTTP 401. A rate-limit response from the edge remains
retryable. When an unmated or expired refresh cookie
triggers session cleanup, the API reuses the single `admin_oauth_session_origins`
lookup instead of issuing a redundant `DELETE` write when no row exists, and
cancels unconsumed internal Auth service response streams. Deployment
unavailability must not sign users out permanently.

## Studio query ownership

After access is confirmed, Studio can use the authorized catalog immediately
within its existing 30-second lifetime. The client, session generation and
logout state must match. An invalidation discards the catalog.

The local workspace verifies identity and permissions in parallel and rejects
a principal change during opening. Studio uses the same verified principal
for the replica and its in-memory query cache. No local workspace opens
without an identity. Standalone transports verify the owner independently.
If that verification fails, a temporary query owner prevents the next mount
from reusing those rows even in the same session generation.

The sidebar and Studio use the same IndexedDB object catalog only for an
exact match on environment, principal, API path and permissions. Legacy
navigation entries without the permission scope are ignored. A cold,
offline browser with only a legacy entry needs one authorized online
read to populate the scoped catalog. The existing one-minute background
revalidation window is shared inside a workspace manager. When the sidebar
has already started a cold catalog read, a matching default Studio catalog
GET can join it until it settles. Each subscriber can leave independently.
The last cancellation aborts the fetch. A reported access denial cancels
the shared read for both consumers. Explicit
`no-store` checks, live updates and reconnects still reach the server.
A newer read, session replacement or object mutation supersedes an older
pending sidebar response before it can repopulate the catalog.

Synchronous session checks share one IndexedDB profile read per session
generation. Sharing ends at the next microtask. A later entry reads storage
again and offline fallback always rechecks the revocation marker.

Studio also matches the full local replica scope, including the API path and
permissions, before reusing queries or bootstrap state. Opening a blocked
replica clears the retained tenant client and shows the access warning on
the first render. Only an authenticated tenant manifest with a matching
principal can resume that replica. Bootstrap responses arriving after
unmount cannot mark the next workspace as ready.

## In-app navigation

Route and workspace skeletons and embedded plugin splashes appear after
one second. Finishing earlier cancels the indicator. Requests and recovery
timers start immediately. Cold start and authentication keep their
continuous splash.
