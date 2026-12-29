# Test coverage

Savia measures instrumented JavaScript and TypeScript lines with Bun's native
LCOV reporter. Each workspace contributes only its own `src/` files when its
tests import them. Cross-workspace imports are credited in the owning
workspace's run. Files Bun never loads have no instrumented line map and appear
in the report as unmeasured. They are not included in the line percentage.
Code executed only inside workerd also has no Bun instrumentation.
Test files, type declarations, generated code, contract scripts, Rust, SQL and
the legacy `store-ports/` tree are outside this scope.

Bun's LCOV output supplies line data. Function, statement and branch percentages
are unavailable and are not estimated. The reported percentage describes
instrumented lines, not all source lines in the repository.

## Run coverage locally

From the repository root, run the full suite.

```sh
bun run test:coverage
```

The full command runs every workspace and merges the results automatically.
Use `bun run coverage:report` to merge separate runs or regenerate reports.

The test command can also run one group or one shard. Admin runs in six shards,
the API in three, and Studio in two. The `core` group covers the remaining
workspaces, and the `service` group covers service solution packages.

```sh
bun run test:coverage --group admin --shard 1/6
bun run test:coverage --group api --shard 1/3
bun run test:coverage --group core
bun run test:coverage --group service
bun run test:coverage --group studio --shard 1/2
```

Each run writes a normalized `coverage-final.json` and a `status.json` in
its own directory under `coverage/raw/`. Failed runs retain any native LCOV
data for diagnosis. The report command writes the following files.

- `coverage/index.html` for browsing instrumented line detail and unmeasured files.
- `coverage/lcov.info` for tools that consume LCOV.
- `coverage/coverage-summary.json` for machine-readable line totals.
- `coverage/summary.md` for a concise status and totals.

The merge fails when an expected project or shard is missing, duplicated,
failed, or lacks valid line coverage. Workspaces without a test command are
recorded separately. The merge checks report digests and the current source
fingerprint, including the Bun lockfile and test scripts. Results from different
source snapshots cannot be combined. Incomplete reports remain available for
diagnosis and their percentages are marked as such. After changing source or
dependencies, rerun the full command to replace old results. There are no
coverage thresholds.

## Continuous integration

The separate **Coverage** workflow runs only by manual dispatch, with no push,
pull request or scheduled trigger. Normal changes use the required **Savia CI**
tests and typechecks without repeating those suites under coverage instrumentation.
To measure a PR before merging, run **Coverage** manually and select its branch
in GitHub Actions.

Its 13 parallel lanes execute six Admin shards, three API shards, the remaining
core workspaces, service packages, and two Studio shards. Each lane uploads
raw reports even when tests fail. A final job downloads the reports, merges
them, adds `summary.md` to the workflow run, and uploads the complete
`coverage/` directory as the `coverage-report` artifact for 14 days.

Coverage describes the exact commit used by that workflow run. It is not a
live badge or a measure of whichever branch currently happens to be checked out.
