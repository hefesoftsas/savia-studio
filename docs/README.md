# Documentation

- [External database sources](external-database-sources.md): PostgreSQL, MySQL, SQL Server, MongoDB, CRUD policies, and metadata synchronization.

Savia documentation hub. If you are new, follow the onboarding track in order.

[Companion mobile preview](companion/mobile.md) covers Flutter setup, native OAuth and device validation.

## Onboarding (new developers)

| #   | Doc                                                            | Time      | Outcome                                    |
| --- | -------------------------------------------------------------- | --------- | ------------------------------------------ |
| 1   | [onboarding/01-product.md](onboarding/01-product.md)           | 30 min    | What Savia is, users, product pieces       |
| 2   | [onboarding/02-architecture.md](onboarding/02-architecture.md) | 45 min    | Workers, data, flows between services      |
| 3   | [onboarding/03-local-setup.md](onboarding/03-local-setup.md)   | 1–2 h     | Stack running on your machine + login      |
| 4   | [onboarding/04-workflow.md](onboarding/04-workflow.md)         | 30 min    | Layout, commands, CI, conventions          |
| 5   | [onboarding/05-domains.md](onboarding/05-domains.md)           | reference | Entry points to each code domain           |
| 6   | [onboarding/06-glossary.md](onboarding/06-glossary.md)         | reference | Legacy terms so history makes sense        |
| 7   | [onboarding/07-lowcode.md](onboarding/07-lowcode.md)           | 30 min    | Metadata model, designer, generated API    |
| 8   | [onboarding/08-plugins.md](onboarding/08-plugins.md)           | 45 min    | Trusted extensions: screens, host API, MCP |

## Standing guides

- [Testing with Bun](guides/bun-testing.md) — frozen installs, focused tests, Worker fixtures and CI sharding.
- [Worker routes and dynamic screens](guides/worker-routes.md) — registration reuse, live plugin routes, public link revocation and navigation checks.

- [Preview release lanes](guides/preview-release-lanes.md) — compatible plugin publication, affected CI checks, recovery checkpoints and bounded backup concurrency.

- [Stable background refresh](guides/background-refresh.md) — scoped queries, initial versus background loading, session changes, draft preservation and migration coverage.
- [Browser connectivity](guides/connectivity.md) — verified offline hints, shared checks and reconnect behavior.

- [Savia Request workspace](guides/savia-request-workspace.md) — find flows, configure steps, run requests and inspect results.
- [Local API laboratory and simulated assistant](guides/request-laboratory.md)
- [Bidirectional local reconciliation](guides/request-reconciliation.md)
- [Savia Request monitoring](guides/savia-request-monitoring.md)
- [Debug a request safely](guides/request-debugging.md)
- [Design workflows from Savia Request](guides/request-graph.md) — review assistant proposals and open native workflow drafts.
- [Savia Request mapping](guides/request-mapping.md) — drag response paths to Studio fields and review records and relations before writing.
- [Savia Request shared connections](guides/request-connections.md) — store encrypted tenant credentials and authorize their use on exact HTTPS hosts.
- [Savia Request synchronization](guides/request-sync.md) — native record triggers, response write-back, inbound webhook provisioning and idempotency.
- [Request caching](guides/request-caching.md) — declarative server cache policies for reference reads, scopes, invalidation and execution traces.

- [Jitsi meetings](guides/jitsi-meetings.md) — schedule calls from My Day and Bookings and share the same room with attendees.
- [Slack and Teams sharing](guides/slack-teams-sharing.md) — personal Nango connections, channel selection, record sharing and OAuth setup.

- [Workspace layout](guides/workspace-layout.md) — phone navigation, common tasks, plugin layouts and accessibility checks.
- [Assistant active screen context](guides/assistant-screen-context.md) — in-app screen context lifecycle, untrusted reference semantics, and security boundaries.
- [Local personal plugin certification](guides/personal-certification.md) — [parity table](guides/personal-parity.md), version checks, keyboard navigation and endurance testing.
- [Runner recovery and personal plugin regression](guides/runner-resilience.md) — isolated NAS checks, desktop and mobile comparisons, and plugin lifecycle coverage.
- [Savia Companion](companion/README.md) — [desktop chat](companion/desktop-chat.md), Runner, meeting capture, architecture and cross-platform validation.
- [Savia Runner for Linux](guides/runner-linux.md) — install and operate a headless Runner for chat, documents and audio.

- [Codex orchestration](guides/codex-orchestration.md) — Astra coordination, Luna workers, and local permissions.

- [Core localization](localization.md) — ES/EN/PT coverage, translated labels, locale formatting and regression checks.

- [Deploy from GitHub](guides/deploy-from-github.md) — use the README buttons, set up Amplify OIDC and promote a Cloudflare preview through Pulumi.
- [AWS Amplify Basic](guides/aws-amplify.md) — build a Gen 3 release, test it on an isolated Docker host and review the limits before publishing.
- [PostgreSQL for Docker](guides/self-hosted-postgres.md) — optional database, offline SQLite import, backup and recovery.
- [Licensing](licensing.md): revenue threshold, commercial licensing, source redistribution, and mandatory attribution.

- [Deploy from GitHub](guides/deploy-from-github.md) — verify a fork without cloud credentials and publish to a separate AWS, Cloudflare or Docker environment.
- [Docker providers](guides/docker-providers.md) — install with Compose over SSH, update Render or publish a tested image for another container host.
- [AWS Amplify Basic](guides/aws-amplify.md) — build, local emulator, PostgreSQL, hosting limits and operations.
- [Self-hosted Docker](guides/self-hosted-docker.md) — optional native deployment alongside Cloudflare, setup, persistence and operational limits.

- [MCP collection sources](mcp-collection-sources.md): consume external read-only MCP tools as connected collections, with OAuth.
- [Remote MCP](remote-mcp.md) covers per-tenant public and OAuth connections for ChatGPT, Claude and Antigravity.
- [Working in Savia with an agent](guides/agent-control.md) covers the general MCP endpoint, Chrome WebMCP, plugin discovery and approvals.
- [Virtual AI employees](guides/virtual-employees.md) — tenant ownership, employee access, files and collection scope.
- [low-code-fields.md](low-code-fields.md) — field types, temporal values and consistent record display.

- [navigation.md](navigation.md) — sidebar grouping, hidden destinations, direct links, and personal preferences.

- [my-day-widgets.md](my-day-widgets.md) — My Day collection widgets, layout persistence and plugin seam.

- [workflows.md](workflows.md) — general-purpose workflow authoring, execution, permissions and recovery.
- [SPA build performance](guides/spa-build-performance.md) — asset budgets, catalog compaction and reproducible startup payload measurements.
- [Savia Flows](guides/savia-flows.md) — Dafthunk-based visual editor, local Miniflare runtime, tenant permissions and execution history.
- [notifications.md](notifications.md) — durable personal inbox for collection activity, assigned work, administrator messages and authentication events.
- [Direct Office editing](office-editing.md): WASM editor, revision storage, runtime setup and deployment.

- [record-history.md](record-history.md) — opt-in field change history, actor attribution, permission boundaries and bounded retention.
- [record-duplication.md](record-duplication.md) — duplicate safe scalar values into a new local record without copying identity, ownership or relations.
- [related-record-editing.md](related-record-editing.md) — related subforms, editable tables, atomic saves and recoverable drafts.

- [tenant-branding.md](tenant-branding.md) — tenant login pages, logos, colors and administrator permissions.
- [Record read performance](guides/record-read-performance.md) — exact counts, cursor pages, revisioned reads and indexed substring search.
- [Local D1 stress tests](guides/d1-local-stress.md) — isolated volume and concurrency probes.
- [Authentication loading](guides/authentication-loading.md) — shared app and OAuth pending states.
- [Tenant SAML SSO](guides/tenant-sso.md) — tenant identity providers, SSO-only access and account policy.
- [Keycloak SAML testing](guides/keycloak-saml-testing.md) — disposable real SAML integration tests.
- [Account email](guides/account-email.md) — email verification, password recovery, tenant SMTP settings and local Mailpit testing.
- [Social sign-in](guides/social-sign-in.md) — optional Google, Microsoft and ChatGPT sign-in, provider registration and tenant controls.

- [Zoom video meetings](guides/zoom-integration.md) — personal Zoom OAuth setup and calendar-backed meeting lifecycle.
- [Tenant booking](guides/tenant-booking.md) — native tenant services, availability, public reservations and optional personal calendars.

- [public-forms.md](public-forms.md) — optional public links, captcha, submission-only access and quotas.
- [cookie-consent.md](cookie-consent.md) — mandatory once-per-user cookie consent banner for the SPA and public forms.
- [permissions.md](permissions.md) — scoped roles, record and field permissions, revocation and rollout.

- [Studio publishing and recovery](guides/studio-reliability.md) — review schema changes, recover imports and interpret filters and task dates.
- [My Day task contributions](guides/plugin-my-day-tasks.md) — declare task fields, permissions, time zones and parent links.
- [local-first-collections.md](local-first-collections.md) — local replicas, synchronization, recovery and deployment.

- [realtime-cost-controls.md](realtime-cost-controls.md) — realtime limits, hibernation and cost controls.

- [Hosted plugins](runbooks/public-repository-operations.md) — private catalog and deployment workflow.
- [solution-packages.md](solution-packages.md) — installing/exporting solution packages.
- [plugin-store.md](plugin-store.md) — per-tenant ZIP plugin uploads, sandbox and activation.
- [legacy-api.md](legacy-api.md) — core API vs legacy API boundary.
- [custom-result-components.md](custom-result-components.md) — custom React result components.
- [runbooks/](runbooks/) — operational procedures (each states owner and review date).
- [Cloudflare spending circuit breaker](runbooks/cloudflare-cost-guard.md) — shutdown thresholds, AI limits, verification, and recovery.
- [Cloudflare daily data cleanup](runbooks/cloudflare-data-cleanup.md) — retention rules, protected releases, and initial cleanup evidence.
- [Personal dashboards in Studio](dashboard-layout.md) — data sources, widget configuration, export and release checks.
- [../apps/admin/src/features/studio-engine/DESIGN.md](../apps/admin/src/features/studio-engine/DESIGN.md) — Studio engine design.
- [../packages/studio-server/API.md](../packages/studio-server/API.md) · [../packages/studio-server/INTEGRATIONS.md](../packages/studio-server/INTEGRATIONS.md) — Studio engine contract.

## Rules that keep this from rotting

1. API reference is **generated** (OpenAPI + Scalar at `/docs`), never hand-written.
2. Every operational doc states owner and review date; without that it gets archived.
3. One-off applied work goes to `archive/` (migrations, validation reports).
4. A PR that changes behavior updates its guide or marks it obsolete.
5. Irreversible decisions go to `adr/` (1 page, immutable).

- [Automatic refresh coverage and remaining gaps](guides/realtime-coverage.md)
- [Identity email uniqueness](guides/identity-email-uniqueness.md)
- [Tenant user capacity](guides/tenant-user-capacity.md)

- [Documents and deliveries](guides/document-delivery.md): saved attachments, OneDrive copies and confirmed Outlook sends.
- [Personal pages](guides/pages.md): private and shared documents, collection views, history and attachments.
- [Jira, Linear, and GitHub issue links](guides/issue-links.md): read-only personal connections and safe transient previews.

- [Initial database baseline](guides/database-initial-baseline.md) — fresh installation and pre-production reset.

- [Shared private plugin registry](guides/plugin-registry.md): publish immutable releases once and import them across environments.

- [Tenant email registration](guides/tenant-registration.md): independent tenant opt-in, Turnstile/ALTCHA configuration, verified Viewer provisioning and quota handling.

- [Native VS Code plugin authoring](guides/vscode-plugin-development.md): source checkout, immutable publication, conflict recovery, and VSIX installation.
- [Plugin assistant integration](guides/plugin-assistant.md): open the native chat with a declared external conversation provider.
- [Plugin development kit](guides/plugin-development.md): scaffold, SDK, generic UI, local iframe development, and testing.

- [Personal API keys](guides/personal-api-keys.md) — create and revoke scoped credentials for Companion.
- [Test coverage](guides/test-coverage.md) — run the local coverage suite and inspect merged CI reports.
