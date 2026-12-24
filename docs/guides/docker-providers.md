# Deploy Savia to a Docker provider

Use **Deploy to Docker** in [your fork's README](../../README.md#deploy).
Choose **Run workflow → main → verify** first. The default run builds a Linux
image, starts a temporary Compose project on GitHub, signs in with MFA and
tests forms, records, attachments and WebSockets. It restarts the app and
object storage, checks persisted data and removes the test volumes. SSH,
registry publication and Render calls are skipped. Provider calls are
simulated in the contract tests.

| Target     | What **deploy** does                                                                         | Linux CPU          | GitHub environment |
| ---------- | -------------------------------------------------------------------------------------------- | ------------------ | ------------------ |
| `compose`  | Installs or updates Savia and S3 storage on your existing server over SSH                    | `amd64` or `arm64` | `docker-compose`   |
| `registry` | Publishes an image to your GitHub Container Registry (GHCR) package for another host to pull | `amd64` or `arm64` | `docker-registry`  |
| `render`   | Publishes to GHCR and updates an existing image-backed Render web service                    | `amd64`            | `docker-render`    |

Each run builds one architecture on a [native GitHub runner](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).
Choose the server's architecture. Check hosting, storage, registry and Actions
limits before enabling publication. The workflow creates no provider accounts,
servers, DNS records or TLS certificates.

## Enable releases in your own fork

1. Follow [Deploy from GitHub](deploy-from-github.md#enable-publication-in-your-fork).
   Use a separately owned fork. Publication is disabled in the upstream
   repository and its organization. Protect `main` and create the environment
   for your chosen target **before** enabling it. Restrict it to `main` and
   add reviewers where supported. Reviewers must be configured in GitHub.
2. Complete the one-time setup below. Use dedicated credentials for your own
   installation. Keep application keys, S3 credentials and passwords on the
   destination. Never put secrets in a fork, build argument or workflow input.
3. Under **Settings → Secrets and variables → Actions → Variables**, set the
   **repository variable** `SELF_SERVICE_DOCKER_ENABLED` to `true`. Remove it
   to disable releases. Run **Savia CI** on `main` if this commit has no
   successful push or manual CI run in your fork.
4. Select **Deploy Savia to Docker → Run workflow**, choose `main`, **deploy**,
   your target and architecture. Review the build and approve the release
   where required. CI and the current tip of `main` are checked again after
   approval. Only the tested image is transferred. Its SHA-256 must match and
   the workflow artifact expires after one day.

## Compose on a Linux server

Use a dedicated server with a local Docker Engine, current Docker Compose
plugin, SSH, GNU coreutils, `flock` and enough space for the archive, unpacked
image and volumes. The SSH user must have a POSIX shell and Docker access.
Treat Docker access as administrative access to the host. Use a dedicated
non-root account and a separate SSH key for this deployment. Authorize its
public key on the host and disable agent, port and X11 forwarding for it.

Get the numeric repository ID from your fork with
`gh api 'repos/{owner}/{repo}' --jq .id`. Run the configuration helper on
the server as that SSH user, using a reviewed checkout and Node 22.16 or
newer. Replace the sample ID, email and HTTPS origins.

```sh
repo_id=123456789
umask 077
node scripts/configure-self-hosted.mjs \
  --email admin@example.com \
  --origin https://savia.example.com \
  --storage-origin https://files.example.com \
  --output "$HOME/.config/savia/savia-$repo_id/runtime.env"
```

Keep `runtime.env` owned by that user with mode `600` or `400`. The helper
refuses to overwrite it. Save the bootstrap password securely, sign in and
enroll MFA after the first install. Keep the generated secrets across upgrades.
This target uses the standard SQLite profile with local SeaweedFS. Use the
[manual installation](self-hosted-docker.md) for custom port mappings or a
different database profile.

In the **docker-compose** GitHub environment, configure these values.

| Kind     | Name                        | Value                                                                      |
| -------- | --------------------------- | -------------------------------------------------------------------------- |
| Variable | `SELF_HOST_DOCKER_HOST`     | Server DNS name or IP reachable from the runner                            |
| Variable | `SELF_HOST_DOCKER_PORT`     | Optional SSH port, default `22`                                            |
| Variable | `SELF_HOST_DOCKER_USER`     | Dedicated SSH account                                                      |
| Variable | `SELF_HOST_DOCKER_HOST_KEY` | The server's public Ed25519 host key, first two fields only                |
| Secret   | `SELF_HOST_DOCKER_SSH_KEY`  | Dedicated client private key for noninteractive SSH, including line breaks |

Obtain the server key through a trusted console with
`cut -d ' ' -f 1,2 /etc/ssh/ssh_host_ed25519_key.pub`. Verify it out of
band before setting the variable. A changed key stops the release. Do not
trust a key learned solely from an unauthenticated network scan.

The server checks the archive, CPU, non-root application user and revision.
It starts project `savia-<repository-id>` with its own network and persistent
volumes, verifies the running revision and checks database health. The app
binds to `127.0.0.1:8080` and the S3 gateway to `127.0.0.1:8333`. Reserve
both ports for the installation. Configure a [TLS reverse proxy](self-hosted-docker.md#public-domains-and-tls)
on the same host for both origins, WebSocket upgrades and tenant subdomains.
The workflow checks internal health. Check public DNS, TLS and file access
from a browser separately.

After a successful release, run this as the same server user to inspect it.

```sh
cd "$HOME/.config/savia/savia-$repo_id"
docker compose --env-file /dev/null -f compose.json ps
```

## Publish an image for another provider

Enable Actions write access to your fork's [container package](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).
The registry job authenticates with its temporary GitHub token. No personal
registry token is needed in Actions. Choose **registry** and copy the immutable
image reference from the release summary. It has the form
`ghcr.io/<owner>/<repo>-savia-<repository-id>@sha256:<digest>`.

Configure the receiving service to pull that reference. For a private package,
store a separate read-only pull credential with the receiving provider. A
registry run ends after publication. Automating an update on another platform
requires that platform's own release mechanism.

### Runtime for an image-only service

Run **one** application instance, keep the image's startup command, listen on
`0.0.0.0` and use the provider's `PORT` or the default `8080`. Set the health
path to `/health`. Mount persistent storage at `/data` writable by the
image's `node` user (UID 1000). Never share this SQLite volume across replicas.

Configure these values in the **service's runtime settings** using the
[example names](../../infra/self-hosted/env.example).

- Set `SAVIA_DATABASE_DRIVER=sqlite` and `SAVIA_PUBLIC_ORIGIN` to the service's
  public HTTPS origin. Generate separate, stable random values of at least
  32 characters for `SAVIA_AUTH_SECRET`, `SAVIA_ENCRYPTION_KEY` and
  `SAVIA_CAPTCHA_SECRET`. Set `SAVIA_BOOTSTRAP_EMAIL` and a unique strong
  `SAVIA_BOOTSTRAP_PASSWORD` for first login.
- Provide an existing, private, path-style S3-compatible bucket. Set
  `S3_ENDPOINT` for server access, `S3_PUBLIC_ENDPOINT` for signed browser
  requests, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and
  `S3_SECRET_ACCESS_KEY`. Use HTTPS and allow browser CORS for your Savia
  origins. The standalone image does not include Compose's bucket initializer.

## Update Render

1. Run **registry** with **amd64** once. Create a [Render web service from that image](https://render.com/docs/deploying-an-image).
   Keep the same GHCR repository path. Configure the runtime above and set
   `SAVIA_PUBLIC_ORIGIN` to the service's HTTPS `*.onrender.com` origin.
   Use a [persistent disk](https://render.com/docs/disks) for SQLite.
   Render requires a paid service for that disk. An ephemeral filesystem
   loses local data on replacement.
2. In the **docker-render** GitHub environment set the variable
   `SELF_HOST_RENDER_ORIGIN` to that same HTTPS origin with no path. Save the
   service's private [deploy hook](https://render.com/docs/deploy-hooks)
   as the secret `SELF_HOST_RENDER_DEPLOY_HOOK`. Use the original hook URL
   without extra parameters. Keep the service's `onrender.com` address active.
3. Run **render** with **amd64**. The release passes the tested image digest
   to the hook once. It checks `/health` and `/savia-docker-revision.txt`
   for the expected commit for up to five minutes. If Render queues the job
   or verification times out, check its dashboard before retrying. A release
   can finish after the workflow has stopped waiting.

## Upgrades and recovery

Back up the database, object storage, previous image reference and runtime
secrets together before each upgrade. Follow the [backup and recovery guide](self-hosted-docker.md#backup-upgrade-and-recovery).
For Compose, also keep the previous `compose.json`. A failed release can leave
services on a newer version. Inspect the host or provider before retrying.
Restore matching data and image versions for a rollback. The workflow neither
deletes persistent volumes nor reverses migrations.
