---
name: unslop-ui
description: >-
  Removes common AI-generated UI anti-patterns ("slop") when designing, building,
  refactoring, or reviewing web interfaces, forms, lists, tables, modals, loading
  states, or UI copy. Use this skill whenever creating or polishing React/Tailwind
  views, Savia admin or plugin screens, or reviewing JSX/TSX/CSS/locale files for
  visual clutter, redundant text, nested modals, status-badge noise, layout shift,
  or fragmented loading skeletons.
---

# Unslop UI

Apply these 10 design-restraint rules to make interfaces read like calm,
purpose-built production software instead of generic AI output.

## When to Apply

- Designing or implementing new pages, lists, tables, dialogs, or forms.
- Polishing or refactoring existing Savia screens (`apps/admin/`, `packages/plugin-ui/`).
- Reviewing UI diffs, CSS changes, or i18n/locale copy (`apps/admin/src/i18n/`).

## The 10 Rules

1. **No colored left borders.** Do not put decorative `border-l-4` / colored accent stripes on cards or rows. Build hierarchy with spacing, alignment, typography weight, and subtle neutral borders/dividers.
2. **Delete extra text.** Remove redundant subtitles, self-explanatory helper paragraphs, and restatements of the heading or label.
3. **Never nest modals.** Do not open a dialog on top of another dialog (e.g., `New event` → `Add guests` → `Create group` → `Discard?`). Use inline expansion, a single-level view, or step navigation inside one surface.
4. **Write plain copy.** Replace poetic or marketing-style phrases ("Your files, finally free", "Room to breathe") with direct, literal labels and actions ("Add storage", "Back up now", "Share folder").
5. **Critique it, then delete more.** After the first working draft, run a subtraction pass removing every secondary field, wrapper border, divider, or chrome element that does not support the user's primary decision.
6. **Badges are for exceptions.** Do not render status pills on normal/expected rows (`Active`, `Delivered`, `On track`). Reserve badges strictly for exceptions needing attention (`Delayed`, `Overdue`, `Failed`).
7. **No layout shift (CLS).** Reserve explicit dimensions, `aspect-*`, or `min-h-*` for images, async headers, toolbars, and dynamic slots so content never jumps when loading or changing state.
8. **Make the full row clickable.** Make the entire list/table row the primary navigation/open target instead of a tiny `View` link. Keep keyboard accessibility (`<a>` / `<button>` / stretched link) and stop propagation on secondary actions.
9. **Study real apps.** Match density, spacing, alignment, and navigation to real production software and existing Savia styles (`apps/admin/src/styles/theme.css`, `globals.css`, `workspace.css`, `mobile-controls.css`) rather than generic AI card grids.
10. **Use one skeleton.** Render a single unified loading skeleton matching the target container footprint instead of multiple mismatched, independently flickering skeletons.

## 3-Step Workflow

### 1. Ground in Reference & Tokens (Rule #9)

Before writing markup:

- Inspect adjacent Savia screens and design tokens in `apps/admin/src/styles/` (`theme.css`, `globals.css`, `workspace.css`, `mobile-controls.css`).
- Pick the simplest proven layout for the task (clean list rows, direct checkout/export form, single-level detail view). Default to whitespace and neutral dividers over boxed cards.

### 2. Build with Restraint (Rules #1–#4, #6–#8, #10)

- Write literal headings, labels, and button text matching Savia's tone (see `./references/patterns-and-fixes.md` for English and Spanish examples).
- Omit helper text unless it prevents an irreversible mistake or explains a non-obvious constraint.
- Gate every status badge behind an exception predicate so normal rows stay quiet.
- Flatten multi-step flows into one surface; never stack a second dialog on top of an open one.
- Size async containers, media, and action bars upfront; render one layout-shaped skeleton while loading.
- Make list/table rows fully clickable with proper focus rings and keyboard support.

### 3. Subtraction & Verification Pass (Rule #5)

Before finishing:

1. Re-read the rendered screen (or screenshot/diff) and cut at least the weakest layer of text, wrappers, or badges that adds zero decision value.
2. Scan touched files for common tells:
   - Colored left borders: `border-l-2`, `border-l-4`, `border-left:`
   - Nested dialogs: a `<Dialog` / `<Modal` triggered inside another open dialog component
   - Always-on normal-state badges (`Active`, `Delivered`, `Completed`, `OK`, `Activo`, `Entregado`)
   - Multiple ad-hoc `<Skeleton` blocks with independent loading flags
   - Tiny trailing-only `View` / `Ver` links on non-clickable rows
3. Check keyboard focus, contrast, and responsive layout (`375px` phone + tablet + desktop) without horizontal overflow or layout jump.

## Detailed Examples

See [patterns-and-fixes.md](./references/patterns-and-fixes.md) for concrete Before → After TSX, CSS, and bilingual copy rewrites for all 10 rules.
