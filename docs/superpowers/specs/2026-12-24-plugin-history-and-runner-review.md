# Plugin Studio recovery and creation with Savia Runner

Initial review of Savia at `9c6ce21d` on 2026-12-24, updated after
implementing project history and Runner authoring. See the
[Studio guide](../../guides/plugin-development.md#create-and-try-a-plugin-with-runner)
for the author workflow.

## Decision

Keep a private timeline of saved source changes with **per-file diffs**.
Let the author try a proposal or a historical version with mock data and
restore an earlier version as a new draft. Release ZIPs and installations
stay independent. A draft restore cannot change the installed version,
rewrite published source, or roll back live data.

## Try the local comparison

The [pilot](../../../apps/admin/scripts/preview-plugin-diff.mts) takes two
Plugin Studio JSON exports, or a base export followed by an ordered chain of
[patches](../../../packages/studio-shared/src/plugin-draft-diff.ts). See the
[run instructions](../../guides/plugin-development.md#compare-drafts-locally).
It verifies each input against the preceding revision, reconstructs the
selected target, and compiles both sides with the editor compiler. The
standalone HTML lets an author switch between the original, the proposed
behavior and changed lines with mock data. Each view starts fresh. A compile
error on one side leaves the other side and the diff available. Only an
explicit `--export` writes the reconstructed project for reimport.

The demo changes the title and adds an urgent filter in one module of the
Tasks example. Both previews use the same four synthetic records. The filter
kept the two urgent rows in offline Chromium at 1280 and 390 pixels. The
following measurements use this checkout's 24 retained source files and a
compiled fallback. The fallback remains unchanged when editing a retained
module. Sizes can vary with the build and type of edit.

| Representation of this change                       |     Bytes |
| --------------------------------------------------- | --------: |
| Incremental JSON patch, assuming the base exists    |       512 |
| Source and metadata JSON without the fallback entry |   185,546 |
| Full IDE project export                             |   916,879 |
| ZIP produced by the IDE packager for publication    | 1,693,878 |

In a separate synthetic chain the same change was followed by 19 title
edits. One base and 20 patches occupied 922,687 bytes versus 19,254,367
bytes for 21 independent exports, a 95.2% reduction including the base.
Compressing each item independently with gzip yielded 215,843 and 4,432,474
bytes respectively. The restored export matched the final export byte for
byte. These comparisons exclude database metadata, the mutable autosave row
and disposable preview HTML. They measure potential history overhead. The original server implementation
stored a single mutable draft.
Rewrites and new binary assets can make a patch as large as a new base.

The [shared codec](../../../packages/studio-shared/src/plugin-draft-diff.ts)
uses SHA-256 digests of schema-ordered project files and UTF-16
offsets into the original text. Digests check content consistency. They
do not establish authorship. For a compact, order-preserving
`original-source.json`, it diffs each module separately. A different
serialization falls back to lossless text editing of the archive. The
command operates on local files without contacting a workspace or Runner.

## Findings from the original implementation

The original editor let a successful preview outlive a failed save. With the editor showing
**Could not save**, a simulated successful preview enabled **Publish and
activate**. The component issued both mocked requests. The browser uploads
the ZIP without an expected project version. It can publish code different
from what the author will recover by reopening the saved project. The test
did not publish anything to a workspace.

| User action                         | Observed behavior                                                                                                                                   | Consequence                                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Save A, then B, then C              | The project row advances to version 3 and holds C. A stale write receives 409.                                                                      | Concurrent changes are detected, but the author cannot reopen B.                                   |
| Reopen after receiving a proposal   | The saved conversation contains the reply. The actionable proposed files were held in component state.                                              | The author can read the answer and still have no way to apply it.                                  |
| Apply B, edit manually, then reopen | The next manual edit clears the one-step AI undo control. Reopening loads the saved files.                                                          | Even a working proposal can become unrecoverable before publication.                               |
| Make six successful requests        | The persisted transcript retains the last ten messages, normally five exchanges. Entries are limited to 4,000 characters.                           | Earlier intent falls out of the chat. A reply alone does not identify which code was applied.      |
| Select Runner, then reopen          | A fresh editor initializes the selector to OpenRouter. Reopening alone sent no chat request in the UI probe.                                        | A later prompt or inline completion may use a different provider unless the user reselects Runner. |
| Update an installed plugin          | The store shows older releases with **Use as base** and deletion. The installation service separately supports an explicit administrator downgrade. | Opening old source makes a new project. It leaves the running plugin unchanged.                    |

These are reproducible behaviors and risks. No incident logs or customer
projects were used to infer how frequently they occur.

## Implementation

### Private history

The [project service](../../../packages/studio-server/src/plugin-projects.ts)
keeps its optimistic save counter and mutable working copy. An authenticated
administrator can access only projects owned by their account in the
selected workspace. A transaction checks the expected version, current
source and enabled editor extensions. It commits the new working copy,
revision and pending proposal together. The PostgreSQL adapter serializes
competing transactions on a key scoped to this project. Migration 0131
adds the two scoped tables and provider column in D1 and PostgreSQL.
Standalone Studio uses migration 0083.

The [revision store](../../../packages/studio-server/src/plugin-project-revisions.ts)
seeds each project from its initial source. For a legacy project, the
latest saved files appear as a virtual base until the first write records
them. The service adds a revision whenever a save changes source. A chat
turn, proposal or editor preference alone can advance the project counter
without adding to the timeline. Source versions can therefore have gaps.
Source includes the entry, manifest, store, test fixtures and optional
retained source map. Incomplete files can be saved and restored.

- An edit records only the changed files and text ranges. A compact module
  map leaves unchanged assets and the compiled fallback out of the patch.
  Large payloads are gzip-encoded when the envelope saves space.
- A full source checkpoint starts a new chain after 20 patches, when the
  accumulated stored patches would exceed 1,800,000 bytes, or when a new
  patch is as large as its uncompressed target. Earlier chains stay readable.
- A list read returns 30 summaries and a cursor. A detail read verifies
  the parent links, base digest and each intermediate result, returning
  only the selected revision. Failure in a chain blocks its affected
  revisions. Independent checkpoints remain usable.
- The client requests a restore with the current project version, selected
  source version and digest of the reviewed files. The server rebuilds
  and checks that version and appends a new revision while keeping the
  current chat, provider and editor extensions. A stale request cannot
  displace a newer save. Deleting the project removes its private revisions
  and proposal. No periodic deletion of older drafts is scheduled.

### Runner and preview

The [workspace](../../../apps/admin/src/features/studio-engine/plugin-project-workspace.tsx)
opens **Create with Runner** with the same Companion adapter and model
configuration used by Savia. The provider and a verified pending diff are
stored on the backend. The latest ten chat messages give the authoring
service bounded context. Draft history does not depend on the chat window.
The existing browser recovery mechanism stays limited to unsaved source
and chat.

On a new project the model can generate the four editable files. Subsequent
requests can use [exact text edits](../../../apps/api/src/assistant/plugin-runner-edits.ts).
An edit must match exactly once and ranges cannot overlap. For a retained
source archive, the input includes the selected text module and project
metadata. Only that module can change. The server enforces request and
response budgets and permits one bounded repair. It cannot fall back to a
different model provider when Runner is unavailable.

The [editor](../../../apps/admin/src/features/studio-engine/plugin-ide.tsx)
compiles the proposed project using the real import graph and runs the
final successful proposal in an opaque sandbox. The author can test it,
compare it against the draft, refine it, or apply it explicitly.
[History](../../../apps/admin/src/features/studio-engine/plugin-revision-panel.tsx)
uses the same preview and comparison tools. Only a successfully tested
current draft without pending changes can enter publication. The editor
flushes the save queue before packaging and checks the current preview
again before upload.

[Visual editing](../../guides/plugin-development.md#edit-visually-in-studio)
uses the same pending patch, tests and acceptance flow. Each direct edit
targets a static literal. The workspace saves the patch separately from the
draft and records a visual revision upon acceptance. A restored version
keeps its fixtures and checks. Any previous test result expires when the
source or preview session changes.

## Verification and boundaries

The project tests exercise competing saves, damaged diffs, legacy recovery,
scope isolation, source archives and a 35-revision paginated history. The
Runner integration test uses the real model adapter, queue, authenticated
claim and completion routes with synthetic model output. Browser checks
use the editor, compiler and a disposable D1 database. The
[native PostgreSQL test](../../../apps/self-hosted/test/postgres-plugin-projects.test.ts)
stages a visual proposal, races two accept requests against the same save,
checks for one conflict and restores the base while retaining the diff.
It uses the self-hosted suite's dedicated `SAVIA_TEST_POSTGRES_URL` fixture.
These checks require no live model call or production deployment.

The earliest available version of a previously overwritten project is its
last surviving draft. Historical previews use the current compiler and
simulated data. A release downgrade, data migration and server-enforced
atomic binding between a later ZIP upload and a project save are separate
operations outside this draft workflow.
