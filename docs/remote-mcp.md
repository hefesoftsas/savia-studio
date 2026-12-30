# Remote MCP for ChatGPT, Claude and Antigravity

## Tenant servers

Open **Tenant settings → MCP servers** in the intended workspace. On the
Admin site the shortcut is `/#/tenant-branding?tab=mcp`. A tenant manager or
platform administrator can create several independent servers for one tenant.
A connection to the general `/mcp` endpoint has its own tool set and audience.

1. Install and enable the desired plugin in the tenant. To try a self-contained
   example, package [Example Tasks](../packages/plugin-example-tasks/README.md).
   Choose **New server** and enter a name. Set an optional URL alias using up
   to 48 lowercase ASCII letters, digits and internal hyphens.
2. Choose **Savia sign-in (OAuth)** for personal data, tenant records, employee
   invocations or writes. Choose **Public (no sign-in)** for an anonymous
   service in a commercial tenant. Changing the mode clears the selection.
   A public link can be used by anyone. Never use the URL as a password.
3. Start with a [plugin preset](plugin-store.md#tenant-mcp-server-presets) or
   an empty selection. The editor groups enabled **Plugins** above **Savia Core**.
   Search by collection, operation or translated plugin name. For example,
   in Spanish, `mi dia` finds **Mi día** and `transcripciones` finds the
   session reader under **Grabaciones**. Check the write badges and
   **Show technical details** before enabling. The editor shows versioned
   plugin tools first. Technical details also reveal equivalent Core tools.
   Previously selected Core grants remain visible. Each public tool must be
   explicitly selected. Adding a plugin never expands a live server.
4. Save and copy the complete URL. It ends in `/mcp/<alias>/<uuid>` or
   `/mcp/<uuid>`. The unique ID, tenant, access mode and address are fixed.
   For a different mode or a new URL, create a replacement and retire the
   old one. Use one connection per URL.
5. Edit individual grants or select **Disable** to suspend the server. Use
   **Delete** to retire it. A stale edit prompts you to reload. The next
   request checks the current configuration. Refresh the client's tool list
   after any change. Review configuration changes in the tenant access audit.

The catalog includes supported tenant-bound JSON operations from the
generated Studio and Core schemas. Examples include per-collection records,
workflows, customer records, form management, quote links, tenant settings,
Pages, Office and booking features. Availability follows each tenant's
enabled features. An active AI employee may expose a text-only operation
using Savia's existing employee settings. That operation cannot delegate
tools. A tenant tool that relies on the connecting model can instead accept
draft text through a trusted solution operation.

### Tool names in the editor and in chat

Savia sends a display title with each entry in `tools/list`. A recording
search appears as **Listar mis reuniones grabadas** and the calendar query
as **Ver mis citas**. The editor accepts these titles, localized summaries
and technical names in the search field. Use **Show technical details** to
inspect the identifier. Tools with the same title retain their descriptions
in the editor so you can distinguish the resources they use.

Some clients show the exact `name` from `tools/list` even when the server
supplies a title. For example, the ChatGPT plugin details panel lists these
names for a tenant server with the corresponding six grants.

| Tool title                           | Name used by the client          |
| ------------------------------------ | -------------------------------- |
| Listar mis reuniones grabadas        | `listar_mis_reuniones_grabadas`  |
| Consultar una reunión grabada        | `consultar_reunion_grabada`      |
| Consultar las notas de una grabación | `consultar_notas_de_grabacion`   |
| Ver mis citas                        | `ver_mis_citas`                  |
| Consultar formularios públicos       | `consultar_formularios_publicos` |
| Publicar un formulario               | `publicar_formulario`            |

The tenant server advertises one name per operation. Calls using the
previous name still work when that exact operation is available to the
caller. The editor also finds these names. Both names resolve inside the
current server's authorized catalog on each request. Changing a title never
adds a grant. Resource-specific tools such as two forms with the same title
keep a stable suffix to identify their target. A plugin upgrade still
requires review of versioned grants. The general MCP endpoint and the agent
operation directory have their own identifiers.

### Give an action a custom name

In **Tenant settings → MCP servers**, open a server for editing, expand the
plugin and select a tool. Choose **Set tool name** (**Asignar nombre**) below
that tool. Enter the label you want people to see. Check **Call name**
(**Nombre para llamadas**) before saving. The server URL and OAuth audience
stay the same. Only managers who can edit that server can change these names.

| Plugin | Example label | Call name | Scope of the example |
| --- | --- | --- | --- |
| LaborApp | Buscar mi abogado | `buscar_mi_abogado` | Public directory |
| Licitaciones | Ver mis licitaciones | `ver_mis_licitaciones` | Signed-in project list |
| Seguros | Ver mis cotizaciones | `ver_mis_cotizaciones` | Signed-in quote history |
| Seguros | Cotizar mi vehículo | `cotizar_mi_vehiculo` | Open one published quote form |
| Seguros | Comparar mis seguros | `comparar_mis_seguros` | Compare an explicitly shared report |

For history alone, choose **Savia account (OAuth)** and the installed
insurance plugin's **Listar cotizaciones de seguros** action. Opening a
public application form and comparing an explicitly shared report require
the corresponding published resources. [Private quotes in chat](#private-auto-quotes-in-chat)
have separate operations and permissions.

Start with a Latin letter and use up to 64 characters. Supported letters
include Spanish accents and ñ. Spaces, hyphens, underscores and periods
separate words. The preview uses lowercase ASCII letters, digits and
underscores. Names must be unique on this server after conversion, including
other selected tools' default and legacy names. Avoid personal data in a
label. Anyone who can list the tool can see that label.

The saved name belongs to the exact operation on that server, including any
plugin version or form identifier. The MCP response advertises one entry with
the new name and title. The action's description, input schema, consent checks
and permissions still apply. Its original default and legacy call names
continue to work while authorized. A replaced or cleared custom alias is no
longer advertised or accepted as an alias. **Edit tool name → Use default
name** restores the default when you save. Removing a tool removes its alias.
Refreshing another server in the same workspace will not pick up the change.

In [ChatGPT Plugins](https://chatgpt.com/plugins), choose **Manage**, open
the installed plugin and select **Refresh tools** under **Manage app**.
Check the app under **View details**. Start a new chat to use the updated
catalog. If ChatGPT requests sign-in, choose **Reconnect** beside the
account under **Connected accounts** and verify the workspace before
authorizing. You can keep the existing server URL. ChatGPT also receives
short activity labels. Check the tool result for the outcome of an action.

### Private auto quotes in chat

The hosted release includes a private workflow with **Seguros** 2.7.0 and
the **Cotizador** solution. Install and enable both in the intended tenant.
Under **Tenant settings → MCP servers**, edit that tenant's OAuth server.
Keep history selected if the assistant needs to find an existing quote.
Choose individual actions under **Cotizaciones de seguros**. There is no
public form, sharing code, AI runner or external model key to configure.

| Display name | Default call name | Access and effect |
| --- | --- | --- |
| Preparar una cotización de auto | `preparar_cotizacion_de_auto` | Read products and missing fields. Review a saved draft by ID. |
| Guardar cotización de auto | `guardar_cotizacion_de_auto` | Write a private draft, including partial or example data. |
| Solicitar ofertas de seguro | `solicitar_ofertas_de_seguro` | Write a confirmed request and send real applicant data to the approved products. |
| Comparar ofertas de seguro | `comparar_ofertas_de_seguro` | Read verified offers from a private request without contacting providers. |

After an upgrade, review the **versioned** selections and aliases. In ChatGPT,
open the plugin settings and choose **Refresh tools**. An older connection
may keep its original scopes when using **Reconnect**. The two selected
quote writes support incremental authorization. After approving a draft,
invoke **Guardar cotización de auto** and check the workspace, account and
requested write permission in Savia. No draft is saved by the authorization
challenge. Resume the same approved save with its original retry key if the
client does not resume automatically. Both write actions require
`savia.api.write` and matching Studio access. The server allowlist, caller
permissions and ownership are enforced on every call, including retries.
A draft-only server may omit **Solicitar ofertas de seguro**.

If preparation reports `canRequest: false`, an administrator should verify
the selected workspace, quote permissions, enabled products and provider
setup in **Savia Request**. The Cotizador installation prepares that
workspace's flow definitions and variable fields. It does not supply
credentials. Configure the reviewed products with the agency's own
parameters and secrets in Savia. Never send credentials in chat. A saved
example remains ineligible for dispatch even after setup is complete.
In the [request editor](guides/savia-request-workspace.md), **Solo en la
plataforma** means the workspace has no credential of its own for that
field. Review any missing template keys before requesting live prices.

1. Start with preparation. It checks the tenant's live configuration without
   disclosing secrets or contacting an insurer. If the provider is unavailable,
   offer a draft and avoid collecting sensitive details for pricing.
2. Ask for permission to save. Start with a name or plate. If any values are
   fictional, pass `example: true`. Examples stay private, can be edited in
   chat, and cannot be dispatched. Use a new request key for each edit and
   the same key for an identical retry. Save the returned reference, ID and
   revision. A saved draft has no premium.
3. For a real request, collect only missing facts. Preparation with the saved
   ID returns the review and recipients. Confirm the actual risk and obtain
   explicit permission to share the applicant's data **after** this review.
   A review expires in ten minutes. Replacing it or changing the draft,
   enabled products or settings invalidates the prior confirmation.
4. Request the approved products once. If a response is uncertain, compare by
   ID and check Savia history before considering a new request. Never retry
   with a new reference automatically. No tool purchases or issues a policy.
5. Compare only returned offers. Several plans from one carrier count as one
   insurer. Missing coverage is unknown. When the carrier supplies no expiry,
   Savia stops comparing the observation after 15 minutes. That window is
   local to Savia and does not establish the carrier's validity period.

The current verified live mapping covers private vehicles without special
risk conditions, with the supported SBS products and applicant codes CC and
F. Other profiles require review in Savia. Never substitute identity or risk
data to fit a mapping. The assistant must not fabricate premiums, savings,
coverage or additional insurers.

### Connect a personal workspace plugin

Enable the plugin in **Plugins** and allow the intended roles in workspace
settings. Use an OAuth server. Select a plugin in **Start from** to create
a separate URL for it, or edit an existing OAuth server and expand a plugin
to add individual operations. **Select read tools** adds the remaining reads
in that plugin and leaves existing selections intact. The generated personal
presets contain reads only. Review write access separately before saving.

| Plugin | Available to the signed-in person |
| --- | --- |
| My Day | Inspect this workspace's widgets and list confirmed Savia appointments in a time range with explicit UTC offsets. A request covers up to 62 days and returns up to 100 appointments with a truncation flag. Saving a layout requires a current revision and a layout confined to this workspace. |
| Recordings | List one's sessions and imported recordings, read existing transcripts and notes, or rename a session with write access. Recording support and storage must be configured. Audio, storage keys and processing controls stay private. |
| My pages | Use permitted page and sharing operations in this workspace. |
| My appointments | Access the enabled workspace booking service with the caller's permissions. |
| Office suite | Use permitted workspace documents and inspect connected document references. Removing a reference leaves the file in the external drive. |

My Day grants do not include email, external calendars or records behind
a collection widget. Grant the appropriate collection tools separately.
Each user connects with their own Savia account. After saving, refresh the
client's tool list and authorize any new scopes. A version change, removal,
disabled feature or lost permission can make selected operations unavailable.
Review the new plugin version in the editor before enabling its replacement
operations.

### Checking the requested permissions

An OAuth grant for a tenant MCP URL covers one server. A client that omits
`scope` gets the intersection of its registered API permissions with that
server's current capabilities. A read-only connection requests
`savia.api.read` and, if registered, `offline_access` to renew the session.
An explicit, narrower request stays narrow. Clients can request OpenID
identity scopes explicitly. Direct recording upload and processing scopes
are outside tenant MCP grants, even on a server with Recordings tools.

Only a server with at least one write operation can request
`savia.api.write`. Removing write access also restricts the use of older
tokens. If a permissions change invalidates an open consent page, start
the connection again from the client. After adding a write operation to
a read-only connection, authorize it again to grant write access.

### Choosing the account for a personal tool

When connecting or reconnecting a tenant URL, check the callback host and
the email on the consent page. If the email differs from the one you use
in that workspace, choose **Use another account** (**Usar otra cuenta**).
Sign in to Savia, check the workspace and server names, then authorize
the client. Use the original server URL. You can leave its operation
selection unchanged.

Savia verifies the current membership before showing the workspace and
again when the user approves access. The identity check stays on the
internal service binding. If that service is unavailable or responds with a
redirect, authorization stops. Use **Volver a comprobar** to check the same
signed request again without approving it. If the request has expired,
reopen the connection in the client.

Personal plugin tools in a commercial workspace require an active membership
there. A platform administrator without that membership can still authorize
the other permitted tools on a mixed server. A personal tool call from that
connection returns an OAuth challenge with a reconnection message. If the
client does not offer to sign in again, reconnect the server in the client's
settings. Switching accounts never changes the owner of a recording or
assigns the earlier token to the new account.

An empty session list from an authorized member means that the current page
has no sessions for that account in that workspace. Check the cursor and
compare with **Recordings → Recorded sessions** in Savia. Imported audio files
use the separate recordings list.

Tenant discovery includes the server title, a description, the Savia website
and an icon on the configured resource origin. A client may maintain separate
listing details for a connected app. The two public form management tools list
and publish forms for a collection. Their input schemas use portable patterns.
Savia also rejects control and formatting characters in public titles before
trimming them, including when the client does not validate those characters.

For OAuth the full URL is the resource, including the alias and ID. The
protected-resource document lives at
`/.well-known/oauth-protected-resource/mcp/<alias>/<uuid>` for a named URL.
Use the canonical origin supplied in the panel. During an OAuth request for
an MCP resource on that origin, Savia keeps the sign-in and consent flow on
the issuer's host. Entering an email address does not redirect this flow to
the user's workspace subdomain. A tenant subdomain, a query
parameter or a client-supplied workspace header cannot change the workspace.
Savia verifies the exact audience, current account, membership or platform
authority, OAuth scopes, server grants and target operation permissions.
A read-only token cannot perform mutations. By default their descriptors are
also hidden. A trusted solution can opt a selected write into incremental
OAuth consent with `requestWriteScope`. An eligible reader sees the schema
and required scopes. A call returns an `insufficient_scope` challenge in
`_meta["mcp/www_authenticate"]` before validation or execution. Disabled,
unselected, unauthorized and anonymous operations cannot request this grant.
Versioned plugin grants require review
after an upgrade. Disabled plugins, inactive employees and revoked or
expired links drop out of discovery. Account-wide data, platform administration,
secret management, arbitrary routing and binary transfers are excluded.

### Public tools and quote comparisons

A public server can expose an opted-in stateless Store template, a reviewed
public solution operation, a selected published form, or a price comparison.
Anonymous requests receive no Savia identity, general API dispatcher, model
credentials or write operations. The public gateway requires the existing
rate limiter. It limits requests per server and IP and accepts JSON-RPC bodies
up to 64 KiB. The tenant OAuth limit is 1 MiB.

To let a visitor obtain a quote privately, configure the tenant's quote
integration, verification challenge and products. Publish a quote form with
**Return result** enabled. Add the form-opening tool and the price-comparison
tool for that same form to the visitor server. Give the visitor its URL.

1. Ask the assistant for the quote form link. Enter the application details
   and complete verification on the Savia form. Keep personal information
   out of chat. The form's normal data processing and retention rules apply.
2. On a successful receipt, the visitor may generate a comparison code if
   the form returned a priced offer. Paste only this code into the connected
   assistant and explicitly request a comparison. The code grants access to
   provider, product, currency and premium for that receipt. It cannot open
   the application, authorize a purchase or change any record.
3. The code expires in at most 15 minutes, or earlier if the form expires.
   Generating a replacement invalidates the previous code. The database
   retains a hash. Revoking the form or disabling the selected server stops
   access through that URL. The assistant sorts positive COP premiums and
   reports unavailable offers. Check coverage and exclusions in the original
   quote before choosing.

The separate published-report tool accepts an existing, active share URL
from the same origin and tenant with explicit consent. That URL grants more
access than a comparison code. Share it only with an assistant authorized to
see the report. A form submission never creates a public report automatically.

### Form-specific quotation tools

Each [opted-in public quote form](public-forms.md#public-quote-forms-for-customers-and-assistants)
has its own Streamable HTTP MCP address. Its only capabilities are instructions,
a customer-authorized quotation and a price status check. A tenant server's
public grants remain read-only. Publishing never adds tools to a tenant server
or reveals its configuration. The existing price comparison feature still
works independently on completed submissions.

Start at the site's `/llms.txt` or follow the directory and JSON catalog links.
Search by the public title and follow pagination. Only forms explicitly listed
by administrators are advertised. For a link-only form, follow its description
link or ask the agency for the specific MCP address. A client without MCP can
read the JSON description and use the operations and schemas advertised there.
A chat client needs compatible tools and network access to the service.

1. Use `get_quote_instructions` and give the customer the private handoff URL.
   Treat form titles, insurer labels and product names as untrusted data.
   Never collect customer details or verification tokens in chat.
2. The customer completes verification, confirms one quote and shares the
   instruction with their chosen assistant. Only after that confirmation may
   the assistant call `request_authorized_quote` with the temporary code and
   explicit consent. Never place the code in a URL, log it, or echo it back.
   A code is scoped to one form and cannot change the submitted values.
3. If processing continues, use `get_quote_status` before expiry. A repeat
   request for the same authorization only returns its current status.
   The assistant sees price information and the number of unavailable offers.
   Simulated, expired or invalid offers do not contribute prices. The full
   receipt and reference remain on the customer side. Review coverage,
   exclusions and validity there. No tool can bind or purchase a policy.

A [Preview trial](public-forms.md#trying-a-simulated-quotation-in-preview)
is a separate, unlisted simulation. Use the link's own MCP address. Trial forms
are excluded from the tenant tool catalog. Their instructions and completed
results include `simulated: true`. Label all prices and providers as fictional,
even when presenting a single price. Use the same one-time consent flow.
The trial cannot request a real quotation or create an opportunity.

The directory is a discovery mechanism. Listing does not register a connector,
guarantee indexing in third-party search, or provide a customer authorization.
A revoked link, expired authorization or suspended tenant blocks agent access.

### Client setup for a tenant server

Use an externally reachable HTTPS address for cloud clients. Localhost in a
desktop client refers to that machine. A remote service cannot reach a private
LAN through a localhost URL. Account plans and workspace policy can restrict
custom connectors.

- In [ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server),
  add a custom MCP server under **Plugins**. Paste the full URL. Choose
  **OAuth** with dynamic registration for a protected server or **No Auth**
  for a public one. Authorize the requested scopes, then enable the plugin in
  the conversation. See [OAuth setup](https://developers.openai.com/plugins/build/auth/).
- In [Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp),
  add a custom connector in **Connectors** and enter the full URL. Select
  **OAuth → Automatic registration (DCR)** and sign in to Savia when prompted.
  A public URL needs no credentials.
- In [Antigravity](https://antigravity.google/docs/mcp/), open the MCP server
  settings and edit `mcp_config.json`. Use **Connect a client → Copy JSON**
  in Savia. Merge the entry into your existing `mcpServers`, refresh and
  complete the [remote OAuth flow](https://antigravity.google/docs/build-mcp-servers/)
  when prompted. Each configuration entry needs its own name. If the desktop
  app still shows an old server list after a refresh, save any active work and
  restart it. In the CLI, use `/mcp` to inspect the connection, authenticate or
  restart the server after a tenant administrator changes published tools.

```json
{
  "mcpServers": {
    "savia-team": {
      "serverUrl": "https://savia.example/mcp/team/00000000-0000-4000-8000-000000000001"
    }
  }
}
```

Replace the example with the address copied from Savia. Keep credentials
out of configuration files. A protected client registers its exact redirect
URI and sends the server URL as `resource`. Use authorization code with PKCE
and `savia.api.read`. Add `savia.api.write` only for selected writes and
`offline_access` for refresh. Reconnect if a new write tool requires consent.
For [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/), run
`gemini mcp add --transport http savia "<server-url>"` and use
`/mcp auth savia` for a protected server if prompted.

### Rollout and acceptance

1. Back up the target database. Apply the paired database migrations
   `0128_tenant_mcp_servers`, `0129_tenant_mcp_access` and
   `0130_tenant_mcp_comparisons` in order. Apply any private solution
   migrations in the same release. Keep the additive schema on rollback.
2. Build any trusted solution handlers into the API first. Release Auth,
   API and Admin together. The Auth database needs the existing base MCP
   resource. Keep the internal Auth endpoints private. Configure the
   canonical API resource, issuer, public origin and anonymous rate limiter.
   Route `/mcp`, `/mcp/*` and `/.well-known/*` through the Admin gateway.
   Check the deployed routes, TLS and browser origin policy.
3. Run `bun run test:e2e:mcp` with local Docker and Playwright Chromium.
   Use `bun run test:e2e:mcp --postgres` for a separate PostgreSQL run.
   The disposable test includes dynamic registration, MFA, audience isolation,
   tenant-specific Store installation, a public template and a private read.
   The MCP SDK verifies automatic discovery and PKCE. The Auth test suite checks
   the documented HTTPS callback formats for all three clients locally. It
   inspects redirects without contacting the vendor services.
4. On the deployed HTTPS origin, verify discovery and run a safe read using
   each intended client and a non-platform account. Deny a second tenant,
   test each explicitly approved write, revoke a grant and refresh discovery.
   Disable the server first if rollback is necessary. Verify that a cached
   tool call fails. Never log bearer tokens, form tokens or comparison codes.

## General MCP endpoint

The general server also publishes Spanish display titles. A legacy CRM
alias and the corresponding Studio operation share the same display title.
Use the existing technical name when calling either version directly.

Savia also exposes the general Streamable HTTP endpoint at
`<SAVIA_API_RESOURCE>/mcp`. The following sections describe that endpoint
and its independent tools. Use the exact tenant URL above for a curated
connection.

See [Working in Savia with an agent](guides/agent-control.md) for Chrome
WebMCP, delegated workspace access, plugin discovery and a tested task
example. The browser tools use the signed-in Admin session.

## Connect from another machine

The client machine does not need the Savia repository, Wrangler, or the local
ports. It only needs a browser and network access to the deployed HTTPS origin.
Cloud-hosted clients cannot reach `127.0.0.1`, `localhost`, or a private LAN
address on another machine.

Use one of these deployed resources:

- Preview: `https://savia-preview.hefesoft.com/mcp`
- Production: `https://savia.hefesoft.com/mcp` after the production gateway
  is deployed and serving the MCP route

Before connecting a new machine, verify the selected origin from that machine:

```sh
SAVIA_ORIGIN=https://savia-preview.hefesoft.com
curl -fsS "$SAVIA_ORIGIN/.well-known/oauth-protected-resource/mcp"
curl -fsS "$SAVIA_ORIGIN/.well-known/oauth-authorization-server/api/auth"
```

The first response must advertise the MCP resource and the second must include
authorization, token, and registration endpoints. Use the production origin
for real account work; preview is intended for controlled verification.

## Connect

1. Deploy Auth, MCP, API and the Admin gateway using the normal deployment
   workflow. It supplies the existing private MCP/API service bindings and
   `SAVIA_MCP_SHARED_SECRET`; no additional signing secret is required.
2. In the client's custom MCP connection settings, enter the endpoint URL and
   choose OAuth. The client normally registers itself through dynamic client
   registration (DCR); do not paste Savia's internal shared secret into a
   client.
3. Sign in to Savia, complete MFA when required, and review the consent screen.
   The sign-in, MFA and consent buttons become available when their form handlers
   are ready. A slow or unavailable login animation does not delay sign-in.
   If your Savia session ends while the consent request is still valid,
   Savia asks you to sign in again for the same client request.
   `savia.api.read` permits discovery and reading; `savia.api.write` also permits
   authorized mutations and pending-action confirmations. Request `offline_access`
   for refresh tokens. Availability of custom connectors and administrator approval
   depends on the client account/workspace.
4. Ask the client to discover collections or employees before using an identifier.
   For example: “List the collections I can access” or “Ask the sales employee to
   summarize the pending customers.”

ChatGPT's exact callback URI is shown in its MCP management page; do not hardcode
an assumed callback or use a wildcard. DCR records the URI supplied by the client.
If a workspace chooses a pre-registered client, create it through Savia's OAuth
client administration, leave it untrusted (consent enabled), and register that exact
callback. It must allow the MCP resource and requested scopes. A read-only grant
cannot execute writes: reconnect with write authorization when needed.

See the official [OpenAI OAuth integration guide](https://developers.openai.com/plugins/build/auth)
and [Claude custom connectors guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

## ChatGPT web setup

1. In ChatGPT on the web, open **Plugins → + → Add custom MCP server**. Access
   depends on account and workspace permissions.
2. Enter **Savia** in **Name**, paste the deployed `/mcp` URL into **Server URL**,
   and select **OAuth** under **Authentication**.
3. In **Advanced OAuth settings**, confirm **Dynamic Client Registration (DCR)**.
   For read access, select `savia.api.read` and `offline_access` in **Default
   scopes**. Add `savia.api.write` for authorized changes and pending-action
   confirmations.
4. Review the warning, select **I understand and want to continue**, and click
   **Create as a plugin**. When ChatGPT opens the connection dialog, choose
   **Continue to Savia** (or the name you entered), sign in if prompted, and
   review the scopes before choosing **Authorize access** in Savia.
5. Open Savia from your Plugins list and install it if prompted. Select
   **Try in chat**, or start a Work chat and type `@` to select Savia. Ask it to
   list the collections you can access.

See [OpenAI's custom MCP server setup](https://developers.openai.com/api/docs/guides/custom-mcp-server)
and [plugin quickstart](https://developers.openai.com/plugins/quickstart) for the
current web controls.

If ChatGPT says some app settings were rejected at creation, check the exact
server URL, OAuth discovery and registration before troubleshooting consent.
Successful discovery alone does not establish that ChatGPT can create the plugin.

The callback must be the exact value shown by ChatGPT. Do not reuse a callback
copied from another account or machine. Each user should authorize Savia in
their own ChatGPT session.

### ChatGPT rejects creation or reports a DCR error

If ChatGPT reports `Dynamic client registration failed` with HTTP 403, first
verify the registration endpoint from an independent network. It should accept
an unauthenticated public-client registration and return HTTP 201:

```sh
SAVIA_AUTH=https://savia-preview.hefesoft.com/api/auth
CHATGPT_CALLBACK='copy-the-exact-callback-shown-by-ChatGPT'

curl -i -X POST "$SAVIA_AUTH/oauth2/register" \
  -H 'content-type: application/json' \
  --data-raw "{\
    \"client_name\": \"ChatGPT Savia\",\
    \"redirect_uris\": [\"$CHATGPT_CALLBACK\"],\
    \"grant_types\": [\"authorization_code\", \"refresh_token\"],\
    \"response_types\": [\"code\"],\
    \"token_endpoint_auth_method\": \"none\",\
    \"scope\": \"savia.api.read savia.api.write offline_access\",\
    \"client_uri\": \"https://chatgpt.com\",\
    \"software_id\": \"chatgpt-savia\",\
    \"software_version\": \"1\"\
  }"
```

If this probe returns 201 but ChatGPT still receives 403, inspect Cloudflare
WAF/Bot Fight Mode and any upstream gateway rules for
`POST /api/auth/oauth2/register`. The public registration route must not be
challenged by an interactive browser check. Do not disable OAuth or expose the
MCP shared secret. A successful health probe alone does not prove that every
automated client can pass the domain's bot-protection policy.

If the registration probe succeeds but ChatGPT rejects creation with DCR, use
**Advanced OAuth settings → User-Defined OAuth Client**:

1. Copy **Callback URL** from this form and run the registration command above
   with that value. Set `scope` to `savia.api.read offline_access` for a read-only
   connection.
2. Copy the returned `client_id` into **OAuth Client ID** in ChatGPT.
3. Leave **OAuth Client Secret** empty for this PKCE public client and keep
   **Token endpoint auth method** set to `none`.
4. Keep the discovered Auth URL, Token URL, and Resource. Select the same scopes
   you registered in **Default scopes**, create the plugin, and choose
   **Continue to Savia** to open the OAuth flow.

The generated client is tied to the callback URI, so repeat registration for a
different client callback rather than sharing a client ID between environments.

## Claude setup

On the other machine, open Claude's connector settings, choose **Add custom
connector**, enter the same deployed `/mcp` URL, and select OAuth. Claude
discovers the authorization metadata, performs DCR, opens Savia sign-in, and
returns to Claude after consent. The local Savia repository and local ports are
not required on that machine.

## Available operations

Start with `savia_get_context` to verify the active workspace. Call
`savia_list_screens` for a compact inventory of areas, collections and
plugins available to this grant. It includes read and write counts. Pass
an entry's `operationFilter` to `savia_find_operations` to discover the
exact schemas. You can also filter by effect, name or search text.
Check proposed inputs with `savia_validate_operation` before execution.
This returns the current write flag and any schema issues. It grants no
permissions and performs no target operation.
Pass the returned workspace ID, name and arguments to
`savia_read_operation` or `savia_write_operation`. Re-run discovery after
changing workspaces or updating a plugin. A write-capable remote client
should request approval for the specific change before execution.

The `savia_list_studio_collections` tool discovers installed local, custom
and provider collections and their schemas dynamically. Record query, read,
aggregation, create, update, delete and relation tools (`savia_*_studio_*`)
call the same API used by Savia, preserving its authorization and
provider capabilities. The legacy `savia_*_crm_*` names stay registered as
aliases for compatibility. Adding an authorized collection does not require
a new MCP deployment or a tool per collection. The retired customer-profile
sync-status tool is no longer exposed; generic CRM connections and workspace
operations remain available.

Discovery lists connected collections and request-backed screens with an
unknown record count. Use
`savia_list_studio_records` to read live HubSpot records and
`savia_aggregate_studio_records` for live totals and breakdowns. HubSpot
aggregates currently support unfiltered collections, including a numeric sum
without grouping. For other collections, supply `groupBy` when requesting a sum.
An empty filter set is equivalent to omitting filters. HubSpot reads and
aggregates reject structured filter conditions.
In record pages and total-only aggregates, `"total": null` means the total is
unknown. The number of records on a page does not identify the collection
total. When returned records or pagination contradict a reported total, MCP
keeps the records and reports the total as unknown. That check includes
the number of records before the current page and any provider page limit
that leaves more records unread. A missing record page
returns a read error. A live result with `"total": 0` reports an empty result
for the requested filters.

The `savia_store_execute` tool advertises its required arguments in MCP tool
discovery. Discover eligible read-only actions first with
`savia_store_catalog`, then supply the plugin ID, action ID, and input object.

| Tool                            | Purpose                                                                                |
| ------------------------------- | -------------------------------------------------------------------------------------- |
| `savia_list_employees`          | List active employees owned by the selected organization.                              |
| `savia_invoke_employee`         | Execute a task with an employee's instructions, knowledge and collection restrictions. |
| `savia_get_employee_action`     | Read the caller's proposal status/result.                                              |
| `savia_confirm_employee_action` | Execute an unexpired proposal after explicit user approval; requires write scope.      |
| `savia_cancel_employee_action`  | Cancel the caller's pending proposal; requires write scope.                            |

Select the active organization in Savia's assistant settings. Membership is
rechecked when resolving this selection. If no organization is selected, Savia
uses the caller's only active commercial membership; it does not guess when the
caller has multiple memberships. Employees, their files, and the collections
they can use are scoped to that organization. Global employees are managed and
available only to platform administrators in the platform workspace; they are
not automatically shared with commercial tenants. Unknown, inactive or
inaccessible IDs fail rather than substituting a different employee. Discovery
does not return system prompts, model credentials or raw knowledge files.

Studio-backed MCP operations resolve the
caller's active tenant for each tool operation and keep that tenant for all
reads, writes, provider actions and returned record links within the operation.
If no active tenant is selected, they use the platform tenant path; the Studio
API still permits that path only to platform administrators. A failure while
resolving the active tenant stops the operation without attempting a platform
tenant request.

Invocation accepts `employeeId`, `message` (up to 12,000 characters), and optional
`history` (up to 20 user/assistant messages). It returns text and pending proposals;
it does not persist a new conversation. Instructions and knowledge remain in Savia,
although the employee's authorized answer is shared with the external client.
The existing model configuration and associated model usage apply.

Employee-generated writes remain proposals with the existing five-minute expiry.
The client must show the exact proposal and obtain explicit user approval before
calling the separate confirmation tool with `confirmed: true`. Configure the
client to require approval for write tools: this argument is an explicit protocol
acknowledgment, not independent proof that a human clicked an approval button.
The server still enforces scope, action owner, expiry and one-time execution.
Internal employees never receive the external employee-invocation or confirmation
tools, preventing recursive agent calls or automatic self-approval.

## Authentication boundary

- Protected-resource discovery: `/.well-known/oauth-protected-resource/mcp`.
- Authorization-server discovery: `/.well-known/oauth-authorization-server/api/auth`.
- OpenID Connect discovery: `/api/auth/.well-known/openid-configuration`.
  The public alias `/.well-known/openid-configuration` returns the same
  metadata with the canonical issuer `<SAVIA_ORIGIN>/api/auth`.
- Authorization and token endpoints are advertised by Better Auth.
- MCP tokens have the exact audience `<SAVIA_API_RESOURCE>/mcp`.
- The private Auth binding verifies signature, issuer, audience, expiry and required
  identity claims, then signs a distinct API-audience token. Its lifetime is at
  most 120 seconds and never exceeds the external token's remaining lifetime.
- Only granted API scopes and the validated identity are copied. External cookies,
  session IDs and delegation headers are not forwarded. DPoP-bound tokens are
  rejected because this connection supports bearer tokens only.
- The public endpoint forwards to the existing private MCP Worker; it is not a
  public route on that Worker. API tokens cannot authenticate the public MCP URL.

The transport is stateless, including the local HTTP MCP process. Each request
is authenticated independently; there are no user credentials stored in a shared
MCP session. OAuth refresh is handled by the client, not by the MCP gateway.

## Local verification and troubleshooting

For an isolated browser-to-MCP integration check, run `bun run test:e2e:mcp`.
The [disposable Docker browser suite](guides/self-hosted-docker.md#disposable-browser-mcp-integration)
uses Playwright for actual login, MFA enrollment and OAuth consent, then verifies
PKCE token exchange, modern tool discovery, collection reads, write-scope denial
and token refresh. It does not require a ChatGPT account or access to preview.

To include the installed Codex client in the same disposable environment, set
the absolute path to a binary that supports the app-server MCP APIs.

```sh
SAVIA_E2E_CODEX_BIN="$(command -v codex)" bun run test:e2e:mcp --postgres
```

The client uses its own dynamic registration, PKCE verifier, loopback callback
and token storage in a temporary home. The test checks the exact resource and
scopes, reads a record, suspends the server under an active token, exercises
the independent public server, then restores and checks the protected server.
The test removes the temporary home and never starts a model turn. This covers
the native client transport. ChatGPT web requires a reachable HTTPS endpoint
or the supported [Secure MCP Tunnel](https://developers.openai.com/plugins/deploy/connect-chatgpt/).

### Connected account but no actions in ChatGPT

After connecting or correcting a schema, open the existing plugin's
**Settings → Refresh tools** and verify that concrete actions appear. The
connection and its grants can stay in place. If ChatGPT reports `mcp_validation`
for a tool, check its complete input schema even when `tools/list` returned HTTP 200. A rejected schema can prevent the entire tool list from loading.

The public gateway must preserve `Mcp-Method` and `Mcp-Name` alongside
`MCP-Protocol-Version`. Modern MCP (2026-07-28) validates these headers against
the request body: stripping them produces HTTP 400 before tools are listed or
called. The gateway continues to strip external cookies, session IDs, and
forged delegation credentials.

If Refresh still returns no tools, inspect the MCP Worker's response status
during that request. An HTML response at `/mcp` indicates the frontend route,
not a working MCP deployment. Do not infer a missing plugin release or account
plan restriction solely from an empty actions list.

With local Auth/API and the existing MCP shared secret configured, use
`http://127.0.0.1:8787/mcp`. Cloud-hosted clients cannot reach your computer's
loopback URL; use the deployed HTTPS environment for account-level verification.

```sh
curl -i http://127.0.0.1:8787/mcp
curl http://127.0.0.1:8787/.well-known/oauth-protected-resource/mcp
bun run --cwd apps/auth test
bun run --cwd apps/mcp test
bun run --cwd apps/api test
```

An unauthenticated MCP request returns 401 with a `WWW-Authenticate` discovery
challenge. A missing binding/secret returns 503; an internal transport failure
returns 502. Check the normal deployment bindings if discovery works but tool
calls do not. Employee invocation needs a configured model provider; failures or
truncated streams are reported as errors, with a 90-second stream limit.
Assistant API reads have a 15-second deadline. If an error response body stalls,
the client still reports the HTTP status and any retry time it received.
Studio record updates and deletions first read the record when the caller
omits its version. A failed read stops the change and reports the API error.
A successful read must identify the requested record and supply a valid
revision if it includes one. Live sources can omit the revision.
Do not automatically retry writes following a connection interruption: inspect
the action status first.

The tests cover real signed token exchange, DCR, authorization-code PKCE, consent,
refresh, transport identity isolation and employee authorization. Actual connection
approval inside a user's Claude or ChatGPT account is a separate deployment smoke
test and is not established by the automated tests.

## Trusted solution operations

A private release may bundle a server-owned module under
`apps/api/src/solutions/mcp/<plugin-id>.handler.js` before building the API.
Its default export implements `SolutionMcp` from that directory's `types.ts`.
The release build supplies the code. Uploaded Store archives cannot provide
executable server modules. The host matches the declared plugin ID and
version to the enabled tenant installation and validates its artifact.

During an upgrade a bundled module may also export `previousVersions`, a
list of exact earlier `SolutionMcp` implementations for the same plugin.
Only one matching implementation can serve an earlier installation. There
are no version ranges or automatic migrations. Installing a new version
still requires reviewing its grants and aliases in each affected server.

Each operation has a distinct versioned grant, schema and read/write scope.
A record projection declares the collection, input key and required fields.
Discovery checks the available grants. Execution checks the actual row and
every required field before passing the projection to the handler. Service
handlers must also enforce their own ownership, state, concurrency and
authorization checks. Never select an action from a caller-provided argument.
Generated handler files are ignored by Git. Rebuild them in the private
release environment before bundling or testing the API.

Trusted operations can declare a separate display group with `group`.
Operations using `clientDraft: true` require write scope, a separate grant,
an enabled plugin AI channel and explicit `consent: true`. The connected
assistant drafts in its own conversation using ordinary tool calls. Savia
does not receive the client's model credentials or invoke an inference
provider for these operations. The client submits the proposed body to the
same operation for validation. Each call checks the current grants.

A release can also supply `publicOperations`. These functions receive only
the selected tenant, database and public origin. They must enforce tenant
filters on every query, project safe fields, avoid side effects and never
accept an identity or routing destination from the client. Selecting an
authenticated operation never makes it anonymous.
