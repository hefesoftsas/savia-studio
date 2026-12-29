# 03 — Local setup (1–2 h)

Choose the container environment below, or run `bun run dev` directly on your
machine. Both use `scripts/dev-local.sh` and the same local Worker topology.

## One-command container environment

Install Docker Desktop, or Docker Engine with the Compose plugin, and start
Docker. Recommended: allocate 4 CPUs and 8 GB of memory to Docker for the parallel Worker
runtimes and Vite dependency optimization. A 4 GB Docker VM showed a transient
Wrangler exit during the initial smoke test; a runtime retry restored the API. From a fresh checkout, run:

```sh
docker compose up --build --wait --wait-timeout 600
```

Prefix this command with `SAVIA_FLOWS_ENABLED=0` to start without Flows. For
Dev Containers, set `SAVIA_FLOWS_ENABLED=0` in the Compose `.env` file before
reopening the container.

The first start downloads Node 22 and Bun 1.5.0, installs dependencies with
the frozen lockfile, applies local migrations, and starts Admin, API, Auth,
Savia Request, the connector gateway, and the Studio scheduler. Subsequent starts
reuse the dependency cache. External integrations and MCP require the optional
secrets documented below; the core app starts without them.

Open **http://127.0.0.1:5173/** (use this exact hostname for local OAuth).
The API and Scalar reference are at **http://127.0.0.1:8787/docs**.
Admin and API ports 5173 and 8787 are bound to the host loopback interface.
Auth, MCP, Savia Request, and inspector ports remain private to the container.
PostgreSQL remains opt-in for legacy imports.

Mailpit starts automatically and receives development email, including account
verification and password recovery. Open its inbox at **http://127.0.0.1:8025/**.
Its SMTP port 1025 and inbox port 8025 are also bound to host loopback. Inside
the development container, Auth connects to `mailpit:1025`, using plain SMTP
for local development. Override `SAVIA_SMTP_*` through your environment or
`infra/secrets/auth.dev.env` to use another SMTP server; configure the matching
port, security mode, and credentials together.
The local Auth launcher passes its signing key, API bridge key, and SMTP
credentials to Wrangler as secret bindings from the backend process
environment. Keep these values in the local secrets files.

The initial local administrator is `savia.admin@example.test`, with password
`TestUser321!`, as configured by `BETTER_AUTH_BOOTSTRAP_*` in the local Auth
configuration. Complete the authentication setup requested by the app. These
are local development credentials only.

### Editor and daily workflow

In VS Code with the Dev Containers extension, choose **Dev Containers: Reopen
in Container**. The checked-in `devcontainer.json` starts the same Compose
service automatically, with the editor and terminal running as the `node` user.
Dev Containers adjusts this user's UID/GID to match the host on Linux and
forwards Admin, API, and the Mailpit inbox. Automatic forwarding of other ports
is disabled so the private Workers stay private. The post-start command waits
up to five minutes for the application, local database, Auth, private Request
Worker, and Mailpit to respond; it prints the local URLs when ready.
Do not run a second `bun run dev` inside that terminal.

After updating the Dockerfile or Compose volumes, choose **Dev Containers:
Rebuild and Reopen in Container** so the new image and mounts take effect.

Source files are bind-mounted, so edits reload immediately. Dependencies for
all workspace packages and the bun store live in Docker volumes, separate from
host dependencies. API/Auth/Request `.wrangler` state also lives in volumes and
survives container recreation. Request's generated `.dev.vars` stays in the
checkout (gitignored); retain it to decrypt existing local Request data.
Existing host Miniflare data is not imported into the container.

```sh
docker compose logs -f dev                 # startup and runtime output
docker compose exec dev node .devcontainer/verify.mjs # check all required services
docker compose exec dev node scripts/verify-better-auth-api.mjs # login and MFA checks
docker compose exec dev bun run test          # tests with container dependencies
docker compose exec dev bun run typecheck
docker compose restart dev                 # reinstall after dependency changes
docker compose down                        # stop; retain dependencies and data
```

If the MFA setup page detects an authenticator that is already configured, it
asks for the existing authenticator code and resumes authorization after
verification.

Avoid `docker compose down -v` unless you intend to delete this Compose
project's volumes, including local databases and any legacy PostgreSQL volume.
Optional files in `infra/secrets/` are read through the source mount; the image
build context contains only `.devcontainer`, so it does not copy those secrets.

### Container troubleshooting

- Stop an existing native `bun run dev` before starting Compose: both use ports
  5173 and 8787. Fixed ports preserve the local OAuth configuration.
- If Wrangler exits during the first Vite optimization, inspect the container
  logs, check Docker resources, then retry with `docker compose restart dev`.
- A cold dependency install can take several minutes. Inspect logs if the
  container is still starting; `docker compose ps` reports its health.
- If dependency installation fails, check registry/network access and lockfile
  consistency, then run `docker compose up --build` again.
- On Linux, the image uses UID/GID 1000 (`node`). If your checkout belongs to a
  different UID, use Dev Containers' UID adjustment or a local Compose override
  with your UID/GID and matching writable volume permissions. Do not recursively
  change ownership of the host checkout from inside the container.
- When adding a workspace package, add its `node_modules` volume to Compose and
  its writable directory to `.devcontainer/Dockerfile`. Run
  `bun test --isolate --timeout=90000 scripts/docker-compose.test.mjs scripts/devcontainer.test.mjs`
  to detect missing volumes and verify the readiness checks.
- On a corporate or managed network with a custom CA, keep TLS verification
  enabled. The Dockerfile accepts an optional BuildKit secret named `proxy_ca`
  for npm during the build. Mount that CA read-only and set
  `NODE_EXTRA_CA_CERTS` in the running container as well, using a local Compose
  override; do not commit network credentials or machine-specific certificates.

This environment runs the web platform and the JavaScript/TypeScript workspace.
Native Companion desktop/mobile builds still require the platform-specific
Rust/Tauri or Flutter toolchains described in their respective guides.

## Native development

## Prerequisites

- Node 22 (CI uses 22) and `bun@1.5.0` (`packageManager` in `package.json`).
- `bun install` at the root.

## Secrets (all optional, in `infra/secrets/*.dev.env`, ignored by Git)

| File                                          | For                            | Without it                                                   |
| --------------------------------------------- | ------------------------------ | ------------------------------------------------------------ |
| `auth.dev.env` (`BETTER_AUTH_SECRET=...`)     | local sessions                 | falls back to the local secret in `apps/auth/wrangler.jsonc` |
| `assistant-api.dev.env`                       | assistant's OpenRouter + Nango | assistant disabled                                           |
| `mcp.dev.env` (`SAVIA_MCP_SHARED_SECRET=...`) | MCP worker on `:8789`          | MCP does not start                                           |

The local API reads `assistant-api.dev.env`. The launcher passes an exported
`OPENROUTER_API_KEY` exclusively to the API. The file takes precedence when it
defines the key.

The API runtime creates a cryptographically random `STUDIO_INTEGRATION_KEY`
when neither the core `.dev.vars` nor local secret files or environment provide
one. It stores the key in `apps/api/.wrangler/local-runtime/` with private file
permissions and reuses it across restarts. This gives the local Studio iframe a
stable key; removing that ignored runtime directory rotates the local key. A
configured `STUDIO_INTEGRATION_KEY` or legacy `CRM_INTEGRATION_KEY` is kept.

## Start

```sh
bun run dev
```

This applies local D1 migrations, starts auth (`:8788`), savia-request
(`:8797`, after `setup:local` + `migrate:local`), API and the private connector gateway (`:8787`), and admin
Vite (`:5173`). Startup stages the VS Code extension so the download in the
local plugin catalog serves the same packaged file as a distribution build.
Startup checks the fixed backend ports before building or applying migrations.
The launcher reserves the local stack before checking ports or preparing data.
A second launch from the same user and temporary directory exits early, even
when the first stack is still starting. The lock releases when the launcher exits.
The launcher finishes local migrations and builds, including the Flows build when
enabled, before starting any service.
If another checkout already owns a backend port, use that stack or stop it
before starting a new one. Admin can use the next available port when no
explicit Admin port is configured, and OAuth uses that same port.
Set `SAVIA_DEV_HOST=localhost` to use `localhost` for the browser and OAuth,
including when setting a custom `SAVIA_ADMIN_PORT`. Vite forwards API
requests to `127.0.0.1:8787` in either case.
Admin starts after the API can query local D1 and the Request and hook executor
Workers answer their loopback probes. A maintenance response from the API keeps
Admin waiting. The private Workers retain their access rules during these checks.
If Wrangler exits with status 1, the API launcher retries just that runtime
up to three times in five minutes, waiting 2, 4 and 8 seconds. The web app
and Companion scheduler stay up. API requests may fail briefly during recovery.
A shutdown signal cancels any pending retry.
If retries run out or another local service exits on its own, the launcher reports the service and
its exit status and stops the rest of the stack, including children of exited
wrappers that can still hold ports. The supervisor keeps the startup lock while
the local processes shut down and forces unresponsive processes to stop after
two seconds.
The local API launcher also stops the detached runtime process group after a
terminal hangup or a Wrangler exit. It gives remaining processes one second
to shut down before forcing them to stop and release their ports.
When no bridge key or MCP secret is configured, startup generates a temporary
key shared by API and Auth so tenant user administration works locally.
The tenant form checks the administrator's email format and the name lengths
before submitting, and highlights fields that need correction.
If verification email delivery is unavailable, creating an unverified tenant
administrator returns HTTP 503 with `VERIFICATION_EMAIL_UNAVAILABLE` and rolls
back the tenant and account. The form keeps the entered values and shows the
delivery error next to the fields. For a disposable local account with a
temporary password, mark its email verified only if you control the test
identity. Clearing the temporary password field uses the password setup email
flow. If that email cannot be delivered, tenant creation returns HTTP 503 with
`PASSWORD_RESET_EMAIL_UNAVAILABLE` and rolls back the provisional tenant and
account. The form retains the entered values so you can provide a temporary
password or retry after fixing delivery.

## Verify

```sh
curl http://127.0.0.1:8787/health            # {"status":"ok","database":"ok"}
curl http://127.0.0.1:8788/_internal/session # {"user":null} when logged out
curl -i http://127.0.0.1:8797/api/health     # HTTP 403, {"error":"Acceso privado."}
```

The Request readiness check expects this JSON response from the private Worker.
Admin accesses Request through the authenticated API and its service binding.

Open the local Admin URL printed by Vite, which defaults to
`http://127.0.0.1:5173/`, and log in with the bootstrap admin
(`BETTER_AUTH_BOOTSTRAP_*` in `apps/auth/wrangler.jsonc`; see
`ensureBootstrapAdministrator` in `apps/auth/src/index.ts`). The interactive
API reference lives at `http://127.0.0.1:8787/docs` (Scalar).
You can also use the Admin port for `/docs`, `/openapi.json`, and `/health`.
Vite forwards those requests to the API.

To verify the API and the Admin proxy together, run the verifier with the
Admin URL printed by `bun run dev`.

```sh
ADMIN_URL=http://127.0.0.1:5173 sh scripts/verify-local-stack.sh
```

Set `API_URL` if the API is using a different port. The verifier uses Node.js
to check both JSON responses. It retries transient connection failures and a
`/health` response with `status: maintenance`. It reports unexpected content,
such as the Admin HTML shell returned for an API endpoint, immediately.

After editing the checked-in Wrangler configurations, regenerate the Worker
declarations from a checkout without local variable files. Use `--strict-vars=false`
so the declarations describe variable types instead of including their values.

```sh
for worker in api auth connector-gateway; do
  bun run --cwd "apps/$worker" wrangler types --config wrangler.jsonc --strict-vars=false
done
```

## Run local tests

Install the workspace and the separate Pulumi dependencies used by the release
contract tests. The Pulumi package has its own lockfile.

```sh
bun install --frozen-lockfile
bun install --cwd infra/pulumi --frozen-lockfile --ignore-scripts
```

Run the core unit tests and release contracts with the dedicated Flows tests
disabled by setting the same flag used by CI.

```sh
SAVIA_CI_FLOWS_ENABLED=false bun run test
```

`bun run test` includes the dedicated Flows tests by default. Use
`bun run flows:test` to run that suite directly.

## Typical issues

- **Port taken**: admin bumps its own port; pin it with `SAVIA_ADMIN_PORT`.
  Use a number from 1 to 65535. The launcher checks the port before
  building assets or applying migrations. Stop the stack with Ctrl-C
  before restarting. If the terminal sends a hangup signal, the launcher
  shuts down the local Workers.
- **Two Wrangers on the same state**: a single runtime owns
  `apps/api/.wrangler/state`; do not start another one over it.
- **Postgres**: only a source for legacy imports (`bun run legacy:postgres`).
- **Port stays busy after `bun run dev` exits**: use `lsof -nP -iTCP:8787 -sTCP:LISTEN`
  to identify the process holding the port.

Next: [04-workflow.md](04-workflow.md).
