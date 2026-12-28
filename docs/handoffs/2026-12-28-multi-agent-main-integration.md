# Multi-Agent Integration Handoff (2026-12-28)

Local `main` was fast-forwarded from `04533488` to `origin/main` (`a54d2682`, PR #275) and now contains **all five** previously unmerged multi-agent workstreams from `savia` as separate verified commits.

> **Status:** All five multi-agent workstreams, hosted-plugin compatibility fixes, and the final Cloudflare promotion preview-link update are integrated onto `main` and deployed to Preview. See the sections below for exact commit SHAs and workflow runs.

## Integrated Commits on Local `main`

| #   | Workstream                                                                                                                        | Source Worktree                                     | Commit     | Files | Verification                                                                                                                                                                                                                                                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ---------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| —   | Sync with `origin/main` (PR #275 responsive phone/tablet workspace)                                                               | `origin/main`                                       | `a54d2682` | 355   | Fast-forward merge                                                                                                                                                                                                                                                                                                              |
| 1   | Cloudflare Cost Guard (`/rearm`, `cpu_ms: 1000`, Dec 25 runbook)                                                                  | `f0457bf5`                                          | `a12fb131` | 4     | `pnpm run test:cost-guard`: 61/61 passed                                                                                                                                                                                                                                                                                        |
| 2   | Chrome WebMCP & unified tenant/agent MCP tools                                                                                    | `e5f0b4d3`                                          | `ef04b0b9` | 80    | `typecheck:core`, API agent tests (40/40), `@savia/mcp` (94/94), Admin WebMCP/sidebar/roles/branding/local-data/realtime (177/177), `test:e2e:mcp:runner`, `lint` all passed                                                                                                                                                    |
| 3   | Savia Companion redesign, direct desktop Chat & live agents                                                                       | `8fc71851`                                          | `8f1d6b84` | 163   | `typecheck`, `@savia/companion test` (68 node + 175 vitest), API companion/doc tests (37/37), Admin companion/selection-ai tests (10/10), `public-release-hygiene.test.mjs` (1/1), `lint` all passed                                                                                                                            |
| 4   | Desktop-speed loading, optimistic previews & offline-first reads                                                                  | `07867850`                                          | `ff7bad3c` | 105   | `typecheck:core`, Admin loading/offline/studio/sidebar/notifications tests (51/53 initial + fixed `assistant-bar.test.tsx` & `record-navigation.test.tsx` passing), API `dynamic-crm.test.ts`, `studio-server` `api.test.ts` (31/31), `personal-plugins.test.mjs` (5/5), `lint` all passed                                      |
| 5   | SPA route-styles & Pages lazy split, lazy guided-tour dialog, Request boundary, plugin fragment compression & certification tests | `83271b75` + `journey/current` (`module-loader.ts`) | `63556521` | 86    | `typecheck`, `studio-server` (`plugin-file-storage` + `plugin-projects`), `measure-spa-build.test.mjs`, `certification.test.mjs`, Admin tests (96/103 initial + all 7 remaining files 156/156 after fixes), `build:assets` (76.1 MB originals / 498 KB My Day gzip / 144.5 KB boot gzip / 0 unused sidecars), `lint` all passed |

### Final Cross-Repo Checks (after `63556521`)

- `pnpm run typecheck` (`typecheck:core`, `typecheck:plugins`, `typecheck:companion`): **passed**
- `pnpm run lint` (`sh -n scripts/dev-local.sh` + Prettier): **passed**
- `pnpm run test:contracts`: **1152 passed, 0 failed, 2 skipped** (Pulumi CLI not installed); boundary tests **11/11 passed**; `verify-preview-store.test.mts` **9/9 passed**
- `pnpm --filter @savia/admin run build:assets` (`vite build` + `check-spa-build.mjs`): **passed**
  - SPA originals: `76,091,884` bytes (max `85,000,000`)
  - My Day dependency payload (gzip): `498,032` bytes (max `2,000,000`)
  - Boot dependency payload (gzip): `144,538` bytes (max `1,500,000`)
  - Unused compression sidecars: `0` bytes

### Checks Not Run in This Session

- **Rust compilation and tests** for `apps/companion/src-tauri` and `apps/runner/native`: `cargo` is not installed locally (`/opt/homebrew/bin/cargo`, `/usr/local/bin/cargo`, `~/.cargo/bin/cargo` absent).
- **Full `pnpm test` suite** (all Admin/API/workspace/Flows unit tests beyond the targeted suites above).
- **Playwright E2E suites** (`apps/self-hosted/e2e/mcp-oauth.e2e.mjs`, `tenant-plugin.mjs`, `agent-tools.mjs`, `chrome-devtools.mjs`, offline navigation scripts in `scripts/navigation-perf/`).

### Key Integration Notes

- **Workstream 2 (`ef04b0b9`)**: Excluded 48 dirty files in `e5f0b4d3` byte-identical to `efd7b928` (older Amplify/Docker/Postgres snapshots already superseded by PRs #265, #269, #272). Resolved 6 single-hunk merge conflicts preserving PR #275 tablet navigation and PR #266 MFA/companion contracts (`"Activar y continuar"`). Adapted `savia_rename_companion_session` in `apps/api/src/tenant-mcp/companion-tools.ts` to project PR #266's `uploadSchema` (omits `job`, `markers`, `tasks`). Regenerated `apps/admin/src/api/generated/openapi.ts`.
- **Workstream 3 (`8f1d6b84`)**: Applied 115 new, 42 clean, and 4 auto-merged files with zero conflicts. Skipped stale `monaco.test.ts` and old `pnpm-lock.yaml`; updated `apps/companion/package.json` mtime (`touch`) so `pnpm install --no-frozen-lockfile` resolved its new dependencies (`+22 -2`) cleanly against `main`'s lockfile. Regenerated `apps/admin/src/api/generated/openapi.ts`.
- **Workstream 4 (`ff7bad3c`)**: Skipped 2 stale PR #275 snapshots (`packages/plugin-ui/src/phone-layout.ts` and `workbench.tsx`). Resolved 10 conflicts preserving PR #275 mobile/tablet UI, WebMCP, and `preloadablePage`/offline guards. Used `LabeledIconButton` in `calendar-view.tsx` (matching PR #275 layout/labels without pulling `ra-core` into the My Day module bundle so `personal-plugins.test.mjs` passes), restored `automationMessages` import in `records-command-toolbar.tsx`, and aligned `"Tenant activo"` → `"Espacio de trabajo activo"` in `assistant-bar.test.tsx`.
- **Workstream 5 (`63556521`)**: Applied only the 89 true `>= 12:00` files from `83271b75` (skipped all 48 stale `08:xx` copies of `07867850`) and pulled the newer 18:06 Pages import retry fix from `.savia-journey.HyVeu6Xn/current/apps/admin/src/features/personal-plugins/module-loader.ts`. Resolved 18 conflicts: kept newer PR #263 `plugin-editor-typescript-shared-worker` files, combined `plugin-file-storage.ts` (`compressIfSmaller` + `FRAGMENTS`/`splitRepeatedAssets`), combined `workspace-modules.ts` (`adminExports` + `bundled`/`compiledSlots`), combined `module-loader.ts` (`validateManifest`/`bundled`/`retryPages` + `style?.remove()` cleanup), kept PR #275 responsive/tablet + WebMCP in `app-sidebar.tsx`/`layout.tsx` wrapped in `RequestBoundary`, kept `savia-boot-splash` + `routeStyles`/`routerBundles` + `offlineShellManifest` in `vite.config.ts`, combined `theme.css` + `mobile-controls.css` + `workspace.css` in `globals.css`, and added missing `guide`/`More`/`automationMessages`/`"copy","share-2" -> "icons"` entries. Updated `module-loader.test.ts` (`2.1.0` → `${release.version}`) and `layout.test.tsx` (`findByText` for lazy `RequestBoundary`).

## Already Merged into `origin/main` (No Action Needed)

| Worktree ID | Topic                                                                    | Merged PR(s)                       | Notes                                                                                    |
| ----------- | ------------------------------------------------------------------------ | ---------------------------------- | ---------------------------------------------------------------------------------------- |
| `f6a276a7`  | Mobile & tablet responsive workspace and plugins                         | #275                               | 355/355 files identical to `origin/main`; companion `savia-plugins` PR #33 is still open |
| `d2b22e0f`  | Insurance public quotes & isolated Preview quote trials                  | #267, #274 (+ `savia-plugins` #31) | Also held an older `apps/companion/*` snapshot superseded by `8fc71851`                  |
| `7cdfa828`  | Licitaciones simplified bid workspaces + Runner/OpenAI                   | #271, #273                         | Companion `savia-plugins` PR #32 is still open                                           |
| `9de1062a`  | Studio visual layout editor, responsive preview, history & Runner checks | #263, #270                         | Merged                                                                                   |
| `efd7b928`  | Amplify, Cloudflare & Docker deploy buttons + Compose runner             | #265, #269, #272                   | Merged                                                                                   |
| `df610297`  | Android PWA splash screen, maskable icons & mobile sign-in               | #268                               | Merged                                                                                   |
| `243bb4a8`  | Recoverable web meetings, system audio & sound check                     | #260, #262, #266                   | Merged                                                                                   |
| `40663088`  | Early Companion draft                                                    | —                                  | 1 dirty file identical to `main`; superseded by `8fc71851`                               |

## Merged Pull Requests & Preview Deployment

### `savia-studio` (this repo)

- **PR #277** — **merged** (`80201859`): [feat: integrate multi-agent Cost Guard, WebMCP, Companion, offline loading and Pages/SPA updates](https://github.com/hefesoftsas/savia-studio/pull/277)
  - Fixed `Admin unit tests (shard 5/6)` (`apps/admin/src/features/access-control/access-tour.test.tsx`: awaited lazy `TourDialog`).
  - Fixed `Public source safety` (`.gitleaks.toml`: narrow exact-path/exact-secret allowlists for the synthetic RS256 test JWT in `apps/companion/src-tauri/src/chat_plan/oauth/jwt.rs` and the synthetic compatible provider ID fixture `compatible-0123456789abcdef0123456789abcdef` in `apps/companion/src/chat/catalog.test.ts`; removed the unneeded `portable-profiles.test.ts` allowlist).
  - Fixed all 9 `CodeQL` alerts: dynamic test nonces via `random_value(16)` in `apps/companion/src-tauri/src/chat_plan/oauth.rs` (6 critical), regex assertions replacing `.includes(...)` in `apps/companion/test/production-build.test.mjs` (2 high), and index-based `<script>...</script>` extraction replacing the HTML regex in `scripts/check-navigation-build.mjs` (1 high).
- **PR #278** — **merged** (`f6a7aceb`): updated `deployment/hosted-plugins.json` after refreshing `hosted/studio-compatibility.patch` (`fc06cb7`) in `savia-plugins`.
- **PR #279** — **merged** (`1f188b2f`): updated `deployment/hosted-plugins.json` to `caee18a67f0cdc6e6f7ffcb12f3f81f8133a668d` after refreshing `hosted/procurement/preview/runtime.patch` and syncing `hosted/packages/release-catalog/src/assistant-api-client.ts`.
- **Preview deployment**: [`Deploy Savia preview` #52318438124](https://github.com/hefesoftsas/savia-studio/actions/runs/52318438124) **succeeded** (`2026-12-28T14:53:43Z`) on `1f188b2f`.
- **Follow-up (`efd7b928`)**: integrated the 5 remaining Cloudflare promotion preview-link files (`.github/workflows/deploy-cloudflare.yml`, `scripts/github-workflows.test.mjs`, `docs/onboarding/04-workflow.md`, `docs/runbooks/preview-production.md` with `#release-cloudflare-with-pulumi` anchor fix, and `docs/runbooks/production-rebuild.md`) via `[no hosted preview]` PR.

### Sibling Repository — `/Volumes/Extend/Development/savia-plugins`

- **Status**: **Merged and synced** (`main...origin/main` at `caee18a67f0cdc6e6f7ffcb12f3f81f8133a668d`).
- **PR #34**: [feat: simplify LaborApp workflows on top of PRs #32 and #33](https://github.com/hefesoftsas/savia-plugins/pull/34) — **squash-merged** (`a2597e3`), remote branch deleted.
- **PR #32 & PR #33**: closed as superseded (all commits from both were included in PR #34).
- **Follow-up commits on `main`**:
  - `fc06cb7`: refreshed `hosted/studio-compatibility.patch` for `savia-studio` `80201859`.
  - `caee18a`: refreshed `hosted/procurement/preview/runtime.patch` (`acceptsModel?: true;` context) and synced `hosted/packages/release-catalog/src/assistant-api-client.ts` (preserving the 5 WebMCP/agent methods and `SaviaApiResponseError` alongside the 5 hosted insurance differences).
- **Note on `Verify Companion` check**: Failed on PRs #32, #33, and #34 due to GitHub Actions billing/spending limit on paid macOS/Windows runners (`build` and `verify` both passed on every PR).
- **Left untouched**: `.impeccable/` remains untracked locally.
- **Backup**: Copy of the original 78 LaborApp files retained in the conversation scratch directory.

## Worktree Cleanup Summary

- **`savia-plugins`**:
  - Pruned 2 dead `/tmp` worktrees (`aligned-plugins`, `plugins1`).
  - 3 worktrees remain (`main` + 2 detached/PR #32 preview worktrees under `.savia-bids-preview.VmfE977D`).
- **`savia`**:
  - Pruned 3 dead `/tmp` worktrees (`fork`, `full41`, `ready-host`).
  - Safely removed 7 clean, already-merged worktrees:
    - `/Volumes/Extend/Codex/dot-codex/worktrees/f6a276a7-2986-4dec-bf1e-fa211dec3634/savia`
    - `/Volumes/Extend/Codex/dot-codex/worktrees/efd7b928-66b1-4b4e-a220-e63ef95688cc/savia-deploy-buttons`
    - `/Volumes/Extend/Codex/worktree-recovery/savia-20261224/preview/budget-release`
    - `/Volumes/Extend/Development/.savia-bids-preview.VmfE977D/host-src`
    - `/Volumes/Extend/Development/savia-meeting.nCUZ1L8n/studio`
    - `/Volumes/Extend/Development/savia-preview-seguros.3Tu5L6qy/studio`
    - `/Volumes/Extend/Development/savia-visual-v2.bio6Es9x/studio`
  - **Retained as backups (20 total including `main`)**: the dirty Codex worktrees (`f0457bf5`, `e5f0b4d3`, `8fc71851`, `07867850`, `83271b75`, `243bb4a8`, `40663088`, `7cdfa828`, `9de1062a`, `d2b22e0f`, `df610297`, `efd7b928`) and `.savia-journey.HyVeu6Xn/*` / `.savia-bids-preview.VmfE977D/studio`. Note: `.savia-journey.HyVeu6Xn/lan` is preserved as an unmerged Dec 10–15 NAS/LAN experiment (`*-nas.tsx`, `licitaciones-sidebar.*`, `runner:execute` scope, `view: "filters"` panel). All other worktrees are confirmed integrated.
