# Deploy Savia from GitHub

## Start without cloud credentials

1. [Fork Savia](https://github.com/hefesoftsas/savia-studio/fork). Review the
   workflow files, enable Actions in your fork and keep `main` as its default
   branch. You need write access to [start a manual run](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow).
2. Use the [README buttons](../../README.md#deploy) in your fork. Alternatively,
   go to **Actions** and select **Deploy Savia to AWS Amplify**, **Deploy
   Savia to Cloudflare** or **Deploy Savia to Docker**. Check that the
   address bar shows your fork.
3. Choose **Run workflow**, select `main` and leave **mode** on **verify**.
   The build uses the public source and disposable local services on the
   GitHub runner. It needs no provider credentials. No release archive is
   uploaded and all deployment jobs are skipped.

| Button                                                          | What verification exercises                                                                                                                          |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [AWS Amplify](../../.github/workflows/deploy-amplify.yml)       | Hosting package, isolated Amplify emulator, authentication, MFA, permissions, files and persistence after restart.                                   |
| [Cloudflare](../../.github/workflows/deploy-own-cloudflare.yml) | Pulumi resource mocks, seven bundled Workers, local D1 migrations, R2, gateway, independent first install and upgrade with simulated provider calls. |
| [Docker](../../.github/workflows/deploy-docker.yml)             | Native Linux image, disposable SQLite and S3 volumes, authentication, MFA, forms, files, WebSockets and recovery after restart.                      |

The buttons never start a deployment on click. Verification can run in the
upstream repository, where all self-service publication jobs are blocked. A passing test
does not establish your account's billing eligibility, quotas, IAM or network
access. Check costs before creating provider resources.

## Enable publication in your fork

Configure **one** target below. Protect `main` and the corresponding GitHub
environment. Use required reviewers and restrict deployments to `main` where
supported. An environment name alone does not enforce approval. Keep secrets
in the provider or in that fork's [environment secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).
Never put values in the README, workflow inputs, files or build variables.

Run **Actions → Savia CI → Run workflow** on `main` if a new fork has no
successful push run. Then open the chosen deployment workflow on `main` and
select **deploy**. Each release checks the latest push or manual CI result
for that exact commit before building and again after any approval. Only
the tested archive is transferred between jobs. Its checksum must match and
the artifact expires after one day. Start again if `main` moves.

## Choose a Docker provider

Use the [Docker provider setup](docker-providers.md) for a Linux server with
Compose, an image-backed Render service or a GitHub Container Registry image
for another provider. Choose the CPU architecture of the destination host.
The default verification uses a disposable Compose project on the runner.

## Set up Amplify once

1. Use a dedicated AWS account. Confirm the **Basic** plan, region and
   [usage limits](aws-amplify.md#scope-and-limits). Follow steps 1–3 of
   [the Amplify setup](aws-amplify.md#optional-publication-to-a-new-aws-account)
   to create `savia-basic` with its backend and configure the runtime secrets.
   Wait until the backend is ready. Keep Git-based automatic publishing off
   for this app so a push cannot bypass review.
2. In **Settings → Environments**, create `amplify-production`. Restrict
   deployments to the `main` branch, add required reviewers and prevent
   self-review where available. Do this before enabling publication. An
   environment name in YAML alone does not require approval.
3. Create a dedicated [GitHub OIDC role in AWS](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws).
   Require the audience `sts.amazonaws.com` and the exact environment subject.
   For repositories with [immutable subject claims](https://docs.github.com/en/actions/reference/security/oidc),
   use `repo:OWNER@OWNER-ID/REPO@REPO-ID:environment:amplify-production`.
   Get the IDs with `gh api repos/{owner}/{repo} --jq '[.owner.id,.id]'`
   inside the intended checkout. Older repositories may use
   `repo:OWNER/REPO:environment:amplify-production`. Check the configured
   subject format and avoid wildcards.
4. Follow the [AWS GitHub Actions policy](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html). Some deployment permissions reach every backend in the account. Use an account dedicated to this app. Grant the role access to read the app, its environments and aliases,
   create a source upload, submit a prebuilt production deployment and inspect
   its progress. Scope permissions to this app and production wherever the
   [Amplify IAM policy reference](https://docs.aws.amazon.com/amplify/latest/userguide/security_iam_backend.html)
   supports it. Keep app creation, IAM administration, backend deletion and
   runtime secret management outside the release role.
5. Add these two **environment variables** under `amplify-production`.
   Both are resource identifiers. Store the Savia runtime secrets only in
   Amplify. The workflow uses temporary AWS credentials.

   | Variable                  | Value                                                                                                                              |
   | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
   | `AMPLIFY_APP_ARN`         | Exact app ARN from `aws amplifygen3 app get --app savia-basic --query App.AppArn --output text` in the selected account and region |
   | `AMPLIFY_DEPLOY_ROLE_ARN` | ARN of the OIDC role in the same account                                                                                           |

6. Under **Settings → Secrets and variables → Actions → Variables**, set
   the **repository variable** `AMPLIFY_OPERATIONS_ENABLED` to `true` only
   when ready. Leave it unset to keep verification available without enabling
   releases. The workflow cannot confirm billing eligibility.

## Release and verify Amplify

Select **deploy** after Savia CI succeeds on `main`. Review the build summary
and approve the `amplify-production` job. The release job verifies the SHA-256
of the ZIP, checks the latest trusted CI run for the selected commit, and
rejects a superseded commit. The ZIP expires after one day. Start a fresh run
if it expires or `main` moves.

Only the release job can request an OIDC token. It checks the exact app ARN,
production environment and backend readiness, then uses the [Gen 3 prebuilt
deployment command](https://docs.aws.amazon.com/amplify/latest/userguide/build-with-amplifygen3-github-actions.html).
Savia runs its own PostgreSQL migrations on startup. A successful release
requires the deployment's `/health` endpoint to report `database: "ok"`.
If health fails after publishing, inspect the live app and its database before
retrying. There is no automatic rollback of database changes.

On first use, complete MFA and check access in a fresh session. Remove both
bootstrap settings in Amplify and run **deploy** again. Keep the three stable
secrets. Follow the [Amplify operations guide](aws-amplify.md) for limits
and backups.

## Set up Cloudflare once

1. Choose a separate Cloudflare account. Enable R2, D1 and a
   [workers.dev subdomain](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).
   Review the [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
   for bundle size, CPU and Durable Objects. Budget for a Workers Paid plan
   for this configuration. R2 activation may require a billing method.
2. Create a dedicated [Cloudflare API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)
   restricted to that account. Allow Workers Scripts edit, D1 edit,
   Workers R2 Storage edit and account settings read. Exclude Workers AI
   and AI Search inference permissions. No zone, DNS, S3 key pair or hosted
   Savia state bucket is needed.
3. Choose a separate [Pulumi Cloud organization and access token](https://www.pulumi.com/docs/pulumi-cloud/access-management/access-tokens/)
   with access to create and update the installation stack. Keep the same
   organization and state on subsequent runs. Protect the GitHub environment
   `cloudflare-self-service` and configure these entries in it.

   | Kind     | Name                            | Value                                                            |
   | -------- | ------------------------------- | ---------------------------------------------------------------- |
   | Variable | `SELF_HOST_CF_ACCOUNT_ID`       | Your 32-character Cloudflare account ID                          |
   | Variable | `SELF_HOST_PULUMI_ORG`          | Your Pulumi Cloud organization or username                       |
   | Secret   | `SELF_HOST_CF_API_TOKEN`        | Restricted Cloudflare token                                      |
   | Secret   | `SELF_HOST_PULUMI_ACCESS_TOKEN` | Pulumi Cloud token                                               |
   | Secret   | `SELF_HOST_ADMIN_PASSWORD`      | Unique, randomly generated initial password of 12–128 characters |

4. Under **Settings → Secrets and variables → Actions → Variables**, enable
   the repository variable `SELF_SERVICE_CLOUDFLARE_ENABLED=true`. Leave it
   unset to allow verification only.

## Release Cloudflare with Pulumi

Choose **deploy** as described above. The release checks the account and
its subdomain before using the stack
`<organization>/savia-standalone/fork-<repository-id>`. The stack creates
two protected D1 databases, an R2 bucket and seven Workers. Their names
include `preview-fork-<repository-id>` for compatibility with the public
runtime. Only the gateway is published on your workers.dev subdomain.
The release applies the saved Pulumi plan, checks Worker identities, binds
services, migrates the database and deploys the gateway last. Check the
workflow summary for your application URL after the health checks pass.

Sign in with `savia.admin@example.test` and your initial password, complete
MFA and secure the administrator account. Change the password in Savia.
The initial password is used only during bootstrap. New signing and
encryption keys are generated for that installation and sent directly to
the Workers. Subsequent releases reuse the set and refuse to replace an
incomplete set. Back up state, databases, files and access to the account.
A partial release requires investigation before retrying. Publication does
not roll back migrations or delete the protected resources.

Amplify and Cloudflare ship the public platform. Private hosted plugins, the managed
Preview and production stacks, and scheduled jobs are outside this setup.
Cloudflare's independent install also omits the separate Office runtime
upload and Flows deployment. Custom domains and optional integrations
require separate configuration.
