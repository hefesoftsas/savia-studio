# Shared private plugin registry

The registry stores published ZIP releases in a dedicated private R2 bucket, independently of local, preview, production, and Docker databases. It is an optional distribution service. Existing tenant uploads and installed plugin execution remain local and continue to work when the registry is unavailable.

## Storage and isolation

- `apps/plugin-registry` is a standalone Worker. Its `PLUGIN_REGISTRY` binding points to `savia-plugin-registry`, never to an environment document bucket.
- Each server credential selects exactly one namespace. Clients cannot choose another namespace in a request. Separate tokens may share a namespace across environments.
- `REGISTRY_CREDENTIALS` is a Worker secret containing an array of `{tokenSha256, namespace, permissions}`. Permissions are `read` and `publish`; use read-only tokens for catalog browsing/import. In-app publication requires a separate, explicitly configured publisher token. Use cryptographically random tokens of at least 32 characters. Only hashes are stored in registry credential configuration.
- The complete original ZIP is stored with its digest and release metadata in one conditional R2 write. Publishing different semantic contents under an existing version fails. New workspace store versions must be greater than that plugin's current latest semantic version; restoring historical files creates a new version. Repacking unchanged contents returns the original release and digest.
- There is no public bucket endpoint, anonymous download, or overwrite API. Authenticated release deletion requires its publisher credential. Removing a local installation does not remove its published release unless shared catalog deletion is explicitly selected.

Do not put credentials in plugin manifests, lockfiles, Git, frontend environment variables, or browser storage. Never embed tenant SMTP, OAuth, provider or database credentials in plugin source or `store.json`; publishing does not redact package contents. Per-tenant connection secrets and runtime settings remain in the existing environment database.

The registry can distribute packages that declare `hosted` and `runner` actions or use fixed, credential-free HTTP GET monitors. The consuming workspace still validates the package against its installed runtime. Deploy the compatible backend and Companion Runner before importing packages that require them.

## Provision the independent registry

The independent `infra/pulumi/shared-registry` project owns the protected bucket.
Adopt the existing bucket into its `shared` stack first, using the
[infrastructure runbook](../runbooks/pulumi-infrastructure.md#other-deployment-profiles).
A new account can explicitly set `adoptExisting: false` after reviewing the resource
plan. Never bootstrap an empty replacement state against an existing bucket.

From a trusted operator machine with the configured backend and Cloudflare credentials:

```sh
node infra/pulumi/shared-registry/render.mjs
bun run --cwd apps/plugin-registry wrangler deploy --config wrangler.production.jsonc
bun run --cwd apps/plugin-registry wrangler secret put REGISTRY_CREDENTIALS --config wrangler.production.jsonc
```

The last command reads the JSON secret interactively. Generate a separate random bearer token for each publisher/consumer and compute each token's lowercase SHA-256. Example secret structure (replace placeholders; the token itself is not the hash):

```json
[
  {
    "tokenSha256": "<64-character-publisher-token-hash>",
    "namespace": "savia",
    "permissions": ["read", "publish"]
  },
  {
    "tokenSha256": "<64-character-preview-reader-token-hash>",
    "namespace": "savia",
    "permissions": ["read"]
  },
  {
    "tokenSha256": "<64-character-production-reader-token-hash>",
    "namespace": "savia",
    "permissions": ["read"]
  }
]
```

The Worker denies all access before valid credentials exist. Use its HTTPS origin or attach a dedicated domain. Keep bucket lifecycle rules from expiring release objects. Configure an appropriate R2 bucket retention lock and independent scheduled backups of **both objects and custom metadata**; API immutability alone does not prevent a Cloudflare account operator from deleting the bucket. Back up credential configuration securely and test restoration with a pinned release. Retention and backup policies require operator configuration; this implementation does not silently create a retention lock or backup schedule.

`.github/workflows/deploy-plugin-registry.yml` provides a manual independent deployment. It accepts only dispatches from `main`, checks out the selected commit explicitly, and rejects a commit superseded on `main` after tests and immediately before the credential-bearing deployment step. It uses the protected `production` GitHub environment with its existing `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, plus `PLUGIN_REGISTRY_CREDENTIALS`. Credentials are available only in the deployment step; installation and tests run without them. The independent Worker and bucket remain outside preview teardown. The existing `shared` stack and production backend secrets must be configured before running it; the workflow fails closed if either is missing. Preview reset and teardown workflows do not manage this bucket. Credential changes take effect independently of Savia releases.

## Configure consumers

Set the API Worker secret `PLUGIN_REGISTRY_TENANTS` to a JSON object. Map the exact **local tenant key**, which can differ between environments, to the registry origin and a read-only token. Optionally add `publishToken` with a separate credential authorized to publish to the same namespace. Omitting it keeps in-app publication disabled; the read token is never reused for publishing:

```json
{
  "tenant:42": {
    "url": "https://registry.example.com",
    "token": "<preview-read-token-at-least-32-characters>",
    "publishToken": "<optional-separate-publisher-token-at-least-32-characters>"
  }
}
```

No wildcard or automatic inheritance exists. A tenant absent from this map has no shared catalog. Corresponding production/Docker tenants can point to the same namespace using different tokens. The server never sends those tokens to the browser. HTTPS is required, with HTTP allowed only for localhost/loopback development. Redirects are refused to prevent forwarding credentials.

- **Workers:** `wrangler secret put PLUGIN_REGISTRY_TENANTS --config apps/api/wrangler.preview.jsonc` (use the production config for production). The existing secret upload helper also accepts this optional value.
- **Local development:** add `PLUGIN_REGISTRY_TENANTS='{"tenant:42":{...}}'` to `infra/secrets/plugin-registry.dev.env`, then restart `bun run dev`.
- **Docker:** add the same environment variable to the file selected by `SAVIA_ENV_FILE`, then recreate the Savia service. Both SQLite and PostgreSQL use the same registry consumer. Tokens remain server-side.

A tenant administrator opens **My plugins → Shared catalog**, selects a
displayed version, and chooses **Add to workspace**. The backend verifies the
pinned ZIP digest and manifest identity, revalidates the package, checks local
quotas, then adds it to that tenant's local catalog. Importing preserves tenant
settings and credentials. If the workspace already has the same version with a
different ZIP digest, the import reports a conflict and preserves the existing
copy.

After import, **Install version** verifies the selected version and ZIP digest
against the workspace copy before activating it. If the copy changed, reload
the page and review the version in **My plugins** before trying again.
When a newer version is already installed, the shared catalog shows that
version beside the older copy and disables its install action.
The ordinary local store install button continues selecting the latest version.

From the Extensions tab, run one plugin change at a time. The upload,
installation, activation, deletion, connection settings, and shared catalog
import controls become available when the current operation and its refresh
finish. Connection settings keep the latest connection list after a save or
removal.

The shared catalog restores imported and active statuses from the current
workspace inventory when it finds the same version and ZIP digest. If a local
or shared catalog change succeeds and the inventory refresh fails, Studio
reports that the change was saved. **Refresh plugin list** reloads the
inventory and updates Studio without repeating the change. Plugin changes
are available again after refresh succeeds. If the workspace denies access,
Studio hides the previous inventory while offering the same recovery action.

## Publish once and promote identical bytes

Keep first-party plugin sources, release lockfiles, store ZIPs and their
checksums in the private repository or release storage. The public repository
contains the SDK and the source for the HTTP Echo example. Its release check
reviews staged and locally edited copies of tracked files.

Set `SAVIA_PLUGIN_REGISTRY_URL` and `SAVIA_PLUGIN_REGISTRY_TOKEN` in the publishing process environment. Use a publish-capable credential only in a trusted operator/CI job. Do not pass tokens on the command line.

```sh
bun store:pack store-ports/http-echo --output /tmp/http-echo.zip
# Use the actual id/version from that port's savia-extension.json:
bun run registry publish custom.http-echo 1.0.0 /tmp/http-echo.zip plugins.lock.json
```

`publish` creates or updates a lockfile containing one release per plugin ID, its exact version, byte size and SHA-256. Commit the lockfile to the application release. A semantic retry uses the already-published ZIP and digest.

Use a read-only credential to download the same releases into a fresh directory in every environment:

```sh
bun run registry pull plugins.lock.json /tmp/savia-release-plugins
```

All downloads are verified before any final ZIP is written; existing files are not overwritten. The ZIPs can be uploaded through the tenant UI or used by the existing release deployment runner. Do not combine source regeneration with locked ZIPs for the same ID: regeneration is not artifact promotion. The hosted plugin repository keeps its source-based release policy in `deployment/plugins/sources.json`; adopting lockfile promotion is deliberate, not automatic.

A lockfile is an auditable release input, not a digital signature. Trust depends on protected publishing credentials, registry storage, HTTPS and code review of lockfile changes. Do not promote a mutable `latest` alias.

## Existing packages, recovery, and rotation

Existing packages are not automatically copied to the shared registry or exposed to other tenants. Publish retained original ZIPs or rebuild the corresponding source under its original version only if contents are identical. Database-only artifacts remain covered by the environment database backup until exported/rebuilt and published; this feature does not claim to migrate them automatically. Review package contents before widening access to a namespace.

To roll back, import a previously published explicit version, then request the extension installation API with `{ "version": "1.0.0", "allowDowngrade": true }`. An explicit downgrade is available only to an authorized administrator; the UI does not silently downgrade an installation. Review any data/schema compatibility before rolling back a plugin that changed collections. Removing a local version preserves the central copy unless **Also delete from the shared catalog (R2)** is selected.

To rotate, add the new credential hash to `REGISTRY_CREDENTIALS`, update consumers/publishers, verify access, and remove the previous hash. Revoked tokens stop new downloads; installed plugins keep running from local storage.

## Verification

```sh
bun run --cwd apps/plugin-registry test
bun run --cwd packages/studio-server test test/plugin-store.test.ts
bun run --cwd apps/api test test/plugin-registry-config.test.ts
bun run --cwd apps/admin test src/features/studio-engine/test/plugin-registry.test.tsx
bun test --isolate --timeout=90000 scripts/plugin-registry.test.mjs scripts/dev-api-runtime.test.mjs
```

Registry tests exercise real emulated R2 through workerd. They do not assert that a remote bucket, retention policy, backup schedule, or deployment has been provisioned.

## Provisioned shared service (2026-09-30)

The shared service is deployed at `https://savia-plugin-registry.jose-douglas-dev.workers.dev` with the dedicated `savia-plugin-registry` R2 bucket. A 30-day retention rule covers every object. The `savia` namespace currently contains the 25 first-party release plugins, including both customer portal versions (26 releases total). The hosted plugin repository’s `deployment/plugins/registry.lock.json` pins the selected releases; it does not change the existing automatic deployment policy.

The initial publication reused 24 retained ZIPs after comparing their contents with the repository packages (the portal's earlier version differs only by its manifest version). The current portal and quotes releases were packaged from the repository. Tenant-authored packages were not shared. All six configured reader credentials (four preview tenants and two production tenants) were verified, read-only publication was rejected, and all 26 release ZIPs were downloaded with verified digests into a protected local recovery copy. Scheduled independent backups remain an operator follow-up.

The environment-specific tenant maps are stored in the API Worker secrets and GitHub environment secrets. They take effect in the UI when the consumer changes pass review and deploy through the existing preview/production gates. The central service is already active independently of that rollout.

In the plugin IDE, the shared catalog destination is shown only when the server reports a configured publisher. Publication requires workspace extension administration, validates the ZIP before forwarding it, rejects redirects, and preserves immutable-version conflicts. Neither registry credential reaches the browser. A shared release still requires import and installation in each consuming workspace.

## Delete a release from the UI

In **My plugins**, each release has a **Delete version** action; expand **Older versions** to select a historical release. The confirmation names the exact version. An active installed version must be disabled before deletion, while deleting another version preserves the current installation. Local deletion removes the artifact and its source files. Editable project drafts remain independent.

When a separate registry publisher credential is configured, **Also delete from the shared catalog (R2)** is selected by default. The confirmation explains that the ZIP will no longer be available to other workspaces. Uncheck it to remove only the workspace copy. Existing copies installed elsewhere remain available locally; future imports and pinned lockfile downloads of the deleted release fail.

The backend deletes the pinned R2 ZIP before committing local cleanup. If the registry rejects the request or is unavailable, the local version remains and the UI reports the failure. A missing remote ZIP is treated as already removed, allowing a retry after a partial failure. Deleting an entire inactive plugin applies the selected scope to every local version. R2 and the workspace database do not share a transaction: an interrupted multi-version deletion can remove some remote ZIPs while preserving local copies. Retry to finish cleanup. If a version becomes active while the remote request is in flight, the guarded database deletion preserves its local files and installation; the UI reports that the remote ZIP was already removed and asks to disable the plugin before retrying.

Registry deletion requires a publish-capable credential in the same namespace and the publisher hash stored on the release. A conditional, permanent coordinate claim binds the plugin ID/version to that publisher and semantic digest. Deleting the ZIP preserves only this ownership metadata, so another publisher cannot claim the deleted coordinate or race a second deletion. Changed contents require a new version even after the ZIP was deleted. Reader credentials cannot delete releases; legacy releases without publisher ownership metadata require operator handling and cannot be claimed by a subsequent publishing request. After publisher credential rotation, releases owned by the old credential cannot be deleted using the new credential. The registry Worker must be deployed independently to make its DELETE endpoint available.
