# Plugin Studio

Mode: Operate. This surface replaces the embedded store authoring form with a
workspace for writing, reviewing and running a Savia plugin. It extends the shared
Savia theme; it does not change the surrounding Studio/CRM design system.

Standard projects open code and a hierarchical file explorer. **Create with
Runner** opens the conversation with Runner selected. Reopening a saved
proposal also opens the conversation. The user's work fills the available area. Project actions
sit in a compact toolbar; save state belongs in the bottom status bar. No outer
card, page hero or separate explanatory heading competes with the editor.

Desktop uses Allotment's adjustable panes. The explorer is narrow, code receives
remaining space, and the assistant has enough width to read responses and review
changed files. History reuses the explorer pane. Below 720px of available
workspace width, navigation exposes one area at a time. Pane switches preserve mounted editors and preview.

The assistant reads as a conversation: user request, pending state, assistant
answer, proposed files and apply/discard. The composer stays at the bottom and
supports Enter to send and Shift+Enter for new lines. Proposed files open an inline
Monaco diff. Runner compiles and previews a successful proposal in the
center pane. The author chooses whether to apply it. A status strip identifies
an unaccepted proposal or a historical preview and offers a way back to the
draft. On narrow screens it also links back to the relevant panel.

**Visual** opens the preview with a source-backed element inspector. Keep one primary editor
selected in the navigation. At wide sizes, the inspector sits next to the
plugin. On narrow screens it moves below the preview with a scrollable field
area and the actions in view. A native selector provides keyboard access to
the same static fields that can be picked in the frame. Indicate the owning
source location, the renderer when different, and the combined draft diff.
Invalid or missing selections must leave unrelated labels untouched.
Expose text, style and structure controls only when the selected source
supports them. The sidebar order follows the rendered siblings. Pair drag
and drop with keyboard buttons, and keep test and discard actions visible.
Offer responsive, desktop, tablet and mobile widths in the preview toolbar.
The logical width is independent of the available pane width.

Use a disposable worker for syntax analysis and a disposable annotated copy
for selection. Keep the unmarked source and its exact ranges in Studio. The
iframe exchanges opaque selection IDs. The parent retains file paths and
source ranges. Re-inspect after structural changes. A clean preview can
report a bounded set of unique test IDs and tag names to generate checks.
Require the author's explicit send, then verify proposed checks in isolation.
Direct edits do not invoke a model. **Ask Runner** prepares the location in
the composer and waits for an explicit send. **Try changes** leaves selection
mode and compiles the clean proposal. The same proposal can be reviewed,
downloaded or reopened from the server.

Preview displays a compact checks summary. Expand it by default on failure.
Run interaction checks in a second isolated frame so the interactive view
keeps its initial state. Runner and visual proposals can be applied only
when the clean render and configured checks have passed for the exact source.
Reopening a proposal starts without a pass result. **Fix with Runner** names
the failing step and preserves the original fixtures and checks.

History loads summaries, then a single revision on demand. Each historical
file opens the same inline comparison with the current draft on the left.
The larger visual comparison puts the selected revision first and the chosen
comparison target second. Both frames share a width control. The code tab
in that comparison shows the same pair in the same order. Stack the frames
when space is limited.
Trying a version runs it in isolation. Restoration requires confirmation
and keeps subsequent versions. The preview gate only accepts the current
saved source. A tried proposal retains its preview when applied unchanged.

Monaco is bundled from npm (never a CDN) so the editor boots offline from the
app shell. The `entry.tsx` editor additionally offers ghost-text inline
completions (monacopilot) served by the tenant-scoped
`POST /api/assistant/plugin-completion` route: short, import-free continuations
from the workspace's configured model, best-effort and silent on failure.
Completion traffic carries no provider keys; the API key stays server-side
like the chat authoring route.

The assistant streams over SSE (`POST /api/assistant/plugin-authoring/stream`):
message deltas render live, a `usage` event reports input/output tokens (shown
as ↑/↓ beside the pending indicator and under the finished answer; usage is
client-side only and never persisted to the project), and the validated files
arrive as a final `result` event. Pre-stream failures (auth, configuration,
collection metadata) keep regular JSON error responses; mid-stream failures
arrive as `error` events. While a generation runs, the composer stays enabled
and further prompts join a visible capped queue that drains in order after
each successful generation; cancel stops only the running request.

Tokens derive from the active Savia palette:

- Canvas/ink: `--background`, `--foreground`.
- Dividers: foreground mixed at 13% against background (`--ide-line`).
- Secondary surface: foreground mixed at 4% (`--ide-soft`).
- Secondary text: foreground mixed at 68% (`--ide-secondary`).
- Selection/action/focus: `--primary`, `--ring`; errors: `--destructive`.
- Typeface: inherited `--font-sans`; code: Monaco's inherited monospace font.
- Dense labels: 11–12px; body: 13px; editor: 14px with a 22px line height; welcome title: 16px.
- Panel titles/tabs: 38px; mobile navigation and file rows: 44px.

Selection uses restrained tint and a tab rule. Plain copy uses neutral foreground
rather than the primary accent. Light/dark changes update editors and preview
without discarding the code, conversation or running plugin state.

The explorer displays folder hierarchy and basenames, with complete paths in
accessible labels and tooltips. Matching paths expand while filtering. Source
files and configuration files share closable tabs and preserve mounted Monaco
models when switching. Monaco bundles tokenizers and standalone contributions
for syntax colors, Find/Replace, folding, bracket guides and suggestions.

Retained archive source editors show syntax diagnostics; full semantic diagnostics require a
dependency/type environment that retained archives do not ship. Preview resolves
the actual import graph and reports compiler errors before publication. Standalone
entry files retain full semantic diagnostics.

The Search view complements the filename filter and Monaco's in-file Find. It
searches project source/configuration text with Ctrl/Cmd+Shift+F, groups matches by
path and shows line snippets. Selecting a result opens the file and selects the
match in its existing Monaco model. Keep search state across views; exclude binary
assets and compiled recovery bundles when original sources exist. Cap results at
500 and invite a narrower query.
