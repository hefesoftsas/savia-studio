# Visual editing and browser checks for Plugin Studio

Research note, 2026-12-24. Tested against the Savia working tree based on
`9c6ce21d`, including the [draft history and Runner changes](2026-12-24-plugin-history-and-runner-review.md).
The original experiment informed the
[visual editor and browser checks now integrated in Studio](../../guides/plugin-development.md#edit-visually-in-studio).
The measurements below refer to the experiment.

## Decision

Build **select in preview → edit a literal or ask Runner → try → review →
apply** on top of [Studio's current workflow](../../guides/plugin-development.md#create-and-try-a-plugin-with-runner).
Start with headings, descriptions and button labels. A direct text change
can be deterministic and cost zero inference calls. A request such as
“show only urgent tasks when this filter is active” needs behavior changes.
Use the existing Companion Runner, provider settings, edit validator and
pending proposal for that case. Keep publication separate.

The useful reference points are Lovable's [preview toolbar](https://docs.lovable.dev/features/preview-toolbar),
[mapping from UI to JSX](https://lovable.dev/blog/visual-edits),
[plan approval](https://docs.lovable.dev/features/plan-mode) and
[browser checks](https://docs.lovable.dev/features/browser-testing).
The important distinction for Savia is **who owns the value**. The heading
rendered by [Workbench](../../../packages/plugin-ui/src/workbench.tsx)
gets its text from the [Tasks plugin](../../../packages/plugin-example-tasks/entry.tsx).
Patching the shared renderer or matching visible text across a project can
silently change the wrong behavior.

## What the experiment established

The test used the [Tasks example generator](../../../apps/admin/scripts/preview-plugin-diff.mts),
24 retained modules and four artificial records. A TypeScript syntax tree
identified the unique `Workbench` configuration, its string properties and
the JSX slots that display them. The experiment tagged a disposable copy
for selection, then recompiled the clean candidate in the
[normal preview](../../../apps/admin/src/features/studio-engine/plugin-ide-preview.ts)
with `sandbox="allow-scripts"` and network connections disabled. It used
[Studio's focused context and merge](../../../apps/admin/src/features/studio-engine/plugin-project-review.ts),
[Runner's exact edit validator](../../../apps/api/src/assistant/plugin-runner-edits.ts)
and the [actual draft patch codec](../../../packages/studio-shared/src/plugin-draft-diff.ts).
The edit inputs were deterministic. No prompt was sent to a model.

| Change from the same starting draft                                             | Target in the plugin      | JSON diff in bytes |
| ------------------------------------------------------------------------------- | ------------------------- | -----------------: |
| Heading to “Tareas del equipo”                                                  | `config.title`            |                303 |
| Description to “Revisa las tareas pendientes y organiza el trabajo del equipo.” | `config.description`      |                347 |
| Create button to “Nueva tarea”                                                  | `config.createLabel`      |                295 |
| Heading and button together                                                     | Both fields in one module |                348 |

The initial project export was **916,738 bytes**. The selected module was
1,183 bytes. The serialized initial `authoringContext` was **4,958 bytes**,
including the selected module and project metadata. This excludes the
prompt, conversation, instructions and job envelope. The incremental sizes
above assume a known base. They exclude database rows, periodic checkpoints
and the disposable preview. They are neither ZIP sizes nor token counts.

- Chromium rendered all three targets. Clicking a record, a stale event or
  an unknown ID could not select an edit location. A clean preview had no
  inspection attributes. The renamed button still opened the simulated panel.
- The test discarded changes, applied two revisions, previewed the original
  and restored both initial and intermediate versions while retaining newer
  ones. The restored source matched its fingerprint. The UI handled quotes,
  Unicode and markup as literal text. Widths from 320 to 1,366 pixels were
  checked. The browser made zero HTTP requests.
- The exported cumulative patch round-tripped through
  [`pnpm plugin:diff base.json cambios.json --export`](../../guides/plugin-development.md#compare-drafts-locally).
  The 23 other modules, project metadata and compiled fallback matched the
  base byte for byte. The comparison displayed both versions and the diff.
- A separate [new project](../../../packages/plugin-authoring/src/project.ts)
  test changed the static heading and button in `entry.tsx` in a 392-byte
  patch. The dynamic counter expression was excluded. Clicking the renamed
  button still incremented its value from zero to one. Duplicate elements
  and computed values were excluded from direct edits.

These are two known input shapes. Arbitrary components, translations,
loops and indirect data bindings need explicit resolution or manual review.
The experiment kept its timeline in memory. Studio's existing backend remains
responsible for durable versions and conflict checks.

## What to reuse

The license links refer to the inspected source. Review the exact version,
dependencies and required notices before vendoring any third-party code.
Hosting, inference and sandbox services can still have separate costs.

| Project                                                                                                                                                               | Reusable part                                                                                                                                                                                                                                                                                       | Fit for Savia                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Creable](https://github.com/totalumlabs/lovable-alternative/blob/main/README.md) · [MIT](https://github.com/totalumlabs/lovable-alternative/blob/main/LICENSE)       | Its [visual editor hook](https://github.com/totalumlabs/lovable-alternative/blob/8a6d644cb1c4021f2423a8d946c0d55f7af83645/src/components/workspace/visual-editor/use-visual-editor.ts) separates selection, undo, discard and apply.                                                                | Closest UI reference. Its [bridge](https://github.com/totalumlabs/lovable-alternative/blob/8a6d644cb1c4021f2423a8d946c0d55f7af83645/src/lib/visual-edit-agent.ts) expects a same-origin proxy and its full platform uses the Totalum API. Keep our opaque frame and proposal state.        |
| [Puter Builder](https://github.com/HeyPuter/builder) · [Apache-2.0](https://github.com/HeyPuter/builder/blob/main/LICENSE)                                            | The [picker](https://github.com/HeyPuter/builder/blob/4e5f15419d2811ea9544e5db8c1125bce5d1b0b4/src/runtime.js) arms only during selection. Its [version panel](https://github.com/HeyPuter/builder/blob/4e5f15419d2811ea9544e5db8c1125bce5d1b0b4/src/js/versions.js) exposes recovery after a turn. | Adapt the interaction. Avoid transmitting HTML, adopting Puter.js storage or copying its full-directory snapshot strategy.                                                                                                                                                                 |
| [bolt.diy](https://github.com/stackblitz-labs/bolt.diy/blob/main/public/inspector-script.js) · [MIT](https://github.com/stackblitz-labs/bolt.diy/blob/main/LICENSE)   | Pointer highlighting and [preview script injection](https://github.com/stackblitz-labs/bolt.diy/blob/main/app/lib/webcontainer/index.ts).                                                                                                                                                           | Use a preview-only bridge. [WebContainers](https://webcontainers.io/enterprise) requires a license for commercial, for-profit production use. Its [prompt diffs](https://github.com/stackblitz-labs/bolt.diy/blob/main/app/utils/diff.ts) serve a different purpose from stored revisions. |
| [Dyad](https://github.com/dyad-sh/dyad/blob/main/src/prompts/local_agent_prompt.ts) · [Apache-2.0 with exclusions](https://github.com/dyad-sh/dyad/blob/main/LICENSE) | Planning before edits and [checkpoints](https://github.com/dyad-sh/dyad/blob/main/src/ipc/services/git_service.ts) after a turn.                                                                                                                                                                    | Tie an accepted proposal to a source version. Avoid adding local Git or Electron. Exclude [`src/pro`](https://github.com/dyad-sh/dyad/blob/main/src/pro/LICENSE), whose FSL has competing-use restrictions.                                                                                |
| [Onlook](https://github.com/onlook-dev/onlook) · [Apache-2.0](https://github.com/onlook-dev/onlook/blob/main/LICENSE)                                                 | Responsive canvas and [source mapping](https://github.com/onlook-dev/onlook/blob/82402817babd73d42ae4ad4e7f1184424c708bb6/apps/studio/src/main/code/mapper/sources.ts).                                                                                                                             | Useful interaction model. Our in-memory modules do not expose the project's filesystem and development server.                                                                                                                                                                             |
| [VibeSDK](https://github.com/cloudflare/vibesdk/blob/main/README.md) · [MIT](https://github.com/cloudflare/vibesdk/blob/main/LICENSE)                                 | A browser error can feed a bounded repair and another check.                                                                                                                                                                                                                                        | Use the existing Runner and isolated preview. Keep its external deployment and inference stack out of the plugin flow.                                                                                                                                                                     |
| [Open Lovable](https://github.com/firecrawl/open-lovable/blob/main/README.md) · [MIT](https://github.com/firecrawl/open-lovable/blob/main/LICENSE)                    | URL-to-React generation using Firecrawl and a Vercel or E2B sandbox.                                                                                                                                                                                                                                | Low fit for editing Savia plugins with a local SDK, retained modules and mock data.                                                                                                                                                                                                        |

### Libraries tested or inspected

- **[React Grab](https://github.com/aidenybai/react-grab/blob/main/LICENSE), MIT.**
  Bundled the [primitives](https://github.com/aidenybai/react-grab/blob/25eae2a17c35439848135bff2bb44088e4e903d4/packages/react-grab/src/primitives.ts)
  from npm version 0.2.0 into a separate unmarked Tasks preview before
  React loaded. Hit testing and bounds worked on all three targets.
  `getElementContext` failed on all three. Its [CSS extraction](https://github.com/aidenybai/react-grab/blob/25eae2a17c35439848135bff2bb44088e4e903d4/packages/react-grab/src/utils/extract-element-css.ts)
  reads a nested iframe's `contentDocument`, which was null in the opaque
  sandbox. Our minified hit-test and bounds probe added 10,084 gzip bytes.
  The probe with context added 23,309 gzip bytes. Start with native hit
  testing and known targets. Keep the sandbox intact.
- **[`lovable-tagger` 1.3.10](https://registry.npmjs.org/lovable-tagger/1.3.10), MIT.**
  Inspected the [published JavaScript](https://cdn.jsdelivr.net/npm/lovable-tagger@1.3.10/dist/index.js).
  Its Vite hook intercepts `react/jsx-dev-runtime`. Both the
  [single-file compiler](../../../packages/plugin-authoring/src/project.ts)
  and the [archive compiler](../../../packages/plugin-authoring/src/source-compiler.ts)
  use Sucrase in classic production mode. The test emitted
  `React.createElement` calls, so installing the tagger on the admin Vite
  host would miss the plugin.
- **[Puck](https://puckeditor.com/docs/editor/overview), [MIT core](https://github.com/puckeditor/puck/blob/main/LICENSE)**,
  is the most relevant embeddable editor for new drag-and-drop templates.
  Register explicit Savia components and editable props. Existing arbitrary
  TSX cannot be assumed to round-trip through Puck data.
- **[json-render](https://github.com/vercel-labs/json-render), [Apache-2.0](https://github.com/vercel-labs/json-render/blob/main/LICENSE)**,
  constrains generated UI to a component and action catalog. Test it only
  if catalog-driven generation adds value over Savia's existing
  [dashboard schema](../../../packages/studio-shared/src/dashboard-layout.ts)
  and [builder](../../../apps/admin/src/features/studio-engine/dashboard-builder.tsx).
  Neither Puck nor json-render belongs in the plugin import allowlist by default.

## Implementation in Studio

- [Source analysis](../../../apps/admin/src/features/studio-engine/plugin-visual-source-analysis.ts)
  runs in a separate, lazy TypeScript worker. An inspection binds opaque IDs
  to an exact source snapshot and validated literal ranges. Studio discards
  the marked copy when it runs the proposal. This worker can stop without
  restarting the editor's language service.
- [The inspector](../../../apps/admin/src/features/studio-engine/plugin-visual-inspector.tsx)
  supports direct edits and focused Runner requests. A proposal contains one
  cumulative patch against the saved draft. It can target one retained module
  per Runner request. Acceptance and publication remain separate decisions.
- [The preview harness](../../../apps/admin/src/features/studio-engine/plugin-preview-check-runtime.ts)
  verifies rendering and optional bounded fixture actions in the browser.
  Runner needs no browser access. An explicit repair request preserves
  `preview.json` and reruns the checks on the resulting proposal.
- [History](../../../apps/admin/src/features/studio-engine/plugin-revision-panel.tsx)
  records visual origin, changed files, storage size and restoration lineage.
  The versioned source includes the test definitions. Pass results are local
  to a single clean preview to avoid trusting a previous compile or session.
- Run `pnpm plugin:check` for the Chromium checks and the
  [Studio integration exercise](../../../apps/admin/scripts/check-plugin-studio.mts).
  It uses the real compiler, authoring adapter and temporary D1 storage with
  synthetic model completions. The same suite runs on WebKit with
  `SAVIA_STUDIO_BROWSER=webkit pnpm plugin:check`.
