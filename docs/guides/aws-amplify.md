# Savia on AWS Amplify Basic

This optional target packages the React admin, API and Savia authentication
under one HTTPS origin. It uses **Amplify Gen 3** hosting compute (Node.js 24)
and a managed PostgreSQL branch. The existing Cloudflare and Docker targets
keep their own configurations. No AWS account, credentials or cloud resources
are needed to build and run the isolated test.

The [GitHub deployment guide](deploy-from-github.md) covers both README
buttons. The Amplify workflow defaults to `verify` and uses disposable local
containers on a GitHub-hosted runner. It needs no AWS credentials, GitHub
secrets or existing cloud resources. Opening the workflow does not start a
run. Choose `deploy` only in your own fork after the one-time setup and
GitHub environment review.

## Build from the repository root

Use a Git checkout, Node.js 22.18+ or 24, the repository's pinned bun version,
and a POSIX shell. The initial build needs the package registry and the Office
runtime downloads. The Office installer checks the pinned hashes before use.

```sh
bun install --frozen-lockfile
bun run amplify:build
bun run amplify:verify
bun run --cwd apps/amplify test
```

The publishable directory is **`apps/amplify/dist`**. The build uses a separate
admin output directory, disables developer environment files, bundles the Node
server with its SQL and hook runtime, and emits the AWS deployment manifest.
Static routes serve the admin and Office assets. Same-origin requests for
sessions, API operations and service discovery reach the server. The two large
Office assets are precompressed and served with their original media types.

Verification checks the AWS schema and routes, required runtime files, Office
hashes, unsafe entries, common credential patterns and
[deployment quotas](https://docs.aws.amazon.com/amplify/latest/userguide/quotas-chapter.html).
Build subprocesses receive a limited environment and do not inherit cloud
credentials or client configuration. The credential scan covers common
patterns and cannot identify every possible secret. Review any changes to
versioned public assets before publishing.
It rejects more than 10,000 files, individual files over 100 MB, extracted
output over 1 GB and compute over 512 MB. The build never publishes to AWS.

## Test on a workstation or NAS

For a local test, run `bun run amplify:smoke` after building. Docker, OpenSSL
and enough memory for two disposable containers are required. The first run
pulls two digest-pinned images. The package uses the official Amplify local
backend and hosting emulator. An emulator that implements only the older
`amplify` service cannot test the Gen 3 deployment manifest or database.

To test on a separate Docker host, run `bun run amplify:bundle` on the build
machine. Copy the two generated files from `apps/amplify/.amplify/` into a
new private directory on the host. Run these commands there.

```sh
sha256sum -c savia-amplify-basic.tar.gz.sha256
tar -xzf savia-amplify-basic.tar.gz
sh smoke.sh
```

The archive contains the release, configuration, guide and test harness. Keep
the test harness outside the published directory. Run `sh smoke.sh` again for
a clean database and fresh test credentials. Neither test container publishes
a port. They share a loopback-only network and use temporary storage. The test
checks routing, Office downloads, an isolated request hook, concurrent logins,
TOTP MFA, MCP discovery and OAuth tool access, tenant creation, access control,
record editing, synchronization and an attachment. It removes the bootstrap
settings, restarts compute and verifies the session, record and file again.
The script removes its containers and database on exit. It leaves no running
preview or reusable admin account.

## Scope and limits

- The [Basic plan](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html)
  has a zero monthly plan price. Current allowances include 5 vCPU-hours and
  400 GB-hours including builds, 100 GB of transfer, 100 BCU-hours per backend
  and up to 1 GB-month of storage per branch. Review the account's usage first.
  A backend can pause after seven idle days or when allowances run out.
  CloudWatch Logs, domains and optional services can incur separate charges.
- Savia uses `savia_core`, `savia_auth`, `savia_request` and `savia_objects` in
  the same database. The server uses the [Amplify database connector](https://docs.aws.amazon.com/amplify/latest/userguide/backend-database-connect.html)
  with short-lived credentials, verified TLS outside loopback and at most two
  pooled connections per application schema. Initialization runs Savia's own
  versioned migrations under a PostgreSQL deployment lock. The browser uses
  Savia's API exclusively. No database password, S3 bucket or browser backend
  key is required. Savia owns email/password and MFA.
- Files are private PostgreSQL objects. Savia caps individual objects at 5 MiB,
  combined object and part data at 128 MiB, objects and parts at 2,048 each,
  and unfinished uploads at 128. Writes clear uploads older than 24 hours.
  These are shared limits for the branch. Metadata, indexes, audit logs and
  records also consume database space. Monitor total storage separately.
  Presigned S3 URLs and large transfers are unavailable.
- Hosting compute has a 60-second request limit and a 6 MB request body
  limit. The admin uses HTTP reads and refreshes with WebSocket subscriptions
  disabled. This package
  runs the private MCP transport in the same Node.js process behind the
  OAuth gateway. Background schedulers and the Flows runtime are disabled.
  Optional SMTP, OAuth providers and external integrations need
  their own configuration. Before enabling commercial tenant sign-in on a
  public domain, configure DNS, TLS and routing for the canonical host and
  its tenant subdomains. The panel redirects members to their assigned host.

## Optional publication to a new AWS account

Perform this step only when a dedicated Savia account and its Basic plan have
been confirmed. The NAS test does not exercise AWS IAM, billing, the public
CDN, managed TLS or cloud database provisioning. Use a current AWS CLI v2
with `amplifygen3` support. The local tooling was checked with 2.44.8.

The self-service workflow refuses publication from the upstream repository
and its owner, even if deployment variables are enabled. Use your own fork,
AWS account and OIDC role. AWS documents that
[backend deployment permissions reach every backend in an account](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html).
Use a dedicated account and restrict the role's OIDC trust to the fork's
protected GitHub environment. No long-lived AWS keys are needed in GitHub.

1. Select the intended personal profile and supported region, verify the
   account identity locally, and check that the app name is unused. Stop if
   the account or plan differs from the intended one. Create the app in a
   separate directory with a copy of Savia's configuration. The
   [backend block](https://docs.aws.amazon.com/amplify/latest/userguide/yml-specification-syntax.html)
   tells the CLI to provision the database when creating the app.
   For a different name, update `apps/amplify/amplify.jsonc` and the commands
   below. The following commands provision cloud resources.

   ```sh
   # Set AWS_PROFILE and AWS_REGION to the selected Savia profile and region first.
   : "${AWS_PROFILE:?Select the Savia profile}" "${AWS_REGION:?Select the Savia region}"
   aws sts get-caller-identity
   ```

   After checking the account and plan, run from the repository root.

   ```sh
   (
     set -eu
     setup_dir="$(mktemp -d)"
     cp apps/amplify/amplify.jsonc "$setup_dir/"
     cd "$setup_dir"
     aws amplifygen3 create --name savia-basic
     aws amplifygen3 app get --app savia-basic
   )
   ```

2. Save independent high-entropy secrets in a password manager. Each of the
   first three values must have at least 32 characters. Use a real admin
   email and a unique bootstrap password of at least 12 characters. Set
   [runtime secrets](https://docs.aws.amazon.com/amplify/latest/userguide/environment-variables.html)
   through the hidden prompts. The default scope makes them available to the
   server. Keep them out of source, client variables and shell history.

   ```sh
   cd apps/amplify
   for key in SAVIA_AUTH_SECRET SAVIA_ENCRYPTION_KEY SAVIA_CAPTCHA_SECRET SAVIA_BOOTSTRAP_EMAIL SAVIA_BOOTSTRAP_PASSWORD; do
     aws amplifygen3 var set "$key" --secret --app savia-basic --env production || break
   done
   ```

3. Review all five settings. The runtime uses the production `AMPLIFY_APP_URL`
   as its trusted origin. Set `SAVIA_PUBLIC_ORIGIN` explicitly for a configured
   HTTPS custom domain. Preview environments need their own stable trusted
   origin, secrets and isolated database. Host headers cannot supply it.
4. To use the README button, finish [GitHub setup](deploy-from-github.md#set-up-amplify-once)
   and select **deploy** in the fork. If the initial main commit has no CI
   run, manually run **Savia CI** on main first. The workflow requires the
   latest successful push or manual CI run for the current main commit.
   For a [manual release](https://docs.aws.amazon.com/amplify/latest/userguide/manual-deploys.html)
   from `apps/amplify`, verify the existing target and publish the tested package.

   ```sh
   aws amplifygen3 app get --app savia-basic &&
     aws amplifygen3 deploy --app savia-basic --prebuilt dist --env production
   ```

   The browser bundle intentionally has no embedded Amplify backend URL.
   Leave the backend settings and database access to the server at runtime.
   If the CLI proposes destructive database changes, stop and inspect the plan.

5. Verify that `/health` reports a healthy database, sign in, complete TOTP
   enrollment and confirm access in a fresh session. Remove both bootstrap
   settings together and redeploy. Retain the three stable secrets across
   releases. Back up the branch before upgrades. A hosting rollback alone
   cannot reverse a schema change or recover lost records.
