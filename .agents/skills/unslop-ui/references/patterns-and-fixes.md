# Unslop UI — Patterns and Fixes

Concrete Before → After examples for the 10 rules in [SKILL.md](../SKILL.md).

> Source checklist adapted from **@gkurttech** (_"How to unslop your UI, Part 1"_), shared by **@midudev**.

---

## 1. No colored left borders

**Before (AI tell):**

```tsx
<div className="rounded-lg border border-l-4 border-l-blue-500 bg-card p-4">
  <div className="font-medium">Three tier wedding cake</div>
  <div className="text-muted-foreground">$420</div>
</div>
```

**After:**

```tsx
<div className="flex items-center justify-between border-b border-border py-3 last:border-b-0">
  <span className="font-medium text-foreground">Three tier wedding cake</span>
  <span className="tabular-nums text-foreground">$420</span>
</div>
```

---

## 2. Delete extra text

**Before:**

```tsx
<header>
  <h2>Export transactions</h2>
  <p>
    Download a copy of your account transactions for your records or accounting
    software. Choose the account, date range, and preferred file format below.
  </p>
</header>
```

**After:**

```tsx
<h2>Export transactions</h2>
```

Keep helper text only when it prevents an error or clarifies a non-obvious rule (e.g., `"Maximum range: 12 months."`).

---

## 3. Never nest modals

**Before:**

`Calendar` → Dialog(`New event`) → Dialog(`Add guests`) → Dialog(`Create group`) → Dialog(`Discard this group?`)

**After:**

- Keep **one** dialog/drawer level open at a time, switching internal views with a Back link (`← Back to event`) and preserving draft state.
- Or promote the workflow to a dedicated page/panel with inline sections and a single confirmation state.
- For discard protection, show an inline confirmation bar inside the active surface instead of spawning a second modal overlay.

---

## 4. Write plain copy

| Before (AI marketing slop)      | After (plain copy)    |
| ------------------------------- | --------------------- |
| `"Your files, finally free"`    | `"Files"`             |
| `"Room to breathe"`             | `"Add storage"`       |
| `"Sleep well tonight"`          | `"Back up now"`       |
| `"Better together, not apart"`  | `"Share folder"`      |
| `"Tus datos, siempre contigo"`  | `"Sincronizar ahora"` |
| `"Todo en orden, sin esfuerzo"` | `"Ver movimientos"`   |
| `"Empieza tu nueva etapa aquí"` | `"Crear proyecto"`    |

---

## 5. Critique it, then delete more

**Before:**

```tsx
<article className="rounded-xl border p-4 shadow-sm">
  <div className="flex items-center gap-2 text-xs text-muted-foreground">
    <CalendarIcon className="h-3.5 w-3.5" />
    <span>Upcoming reservation</span>
  </div>
  <h3 className="mt-1 font-semibold">Ines Carvalho</h3>
  <p className="text-sm text-muted-foreground">Property: Lake cabin</p>
  <p className="text-sm text-muted-foreground">
    Check-in: Jan 8 · Check-out: Jan 12
  </p>
  <span className="mt-2 inline-flex rounded-full bg-green-100 px-2 py-0.5 text-xs">
    Confirmed
  </span>
</article>
```

**After:**

```tsx
<div className="flex items-center justify-between gap-4 border-b border-border py-3">
  <div>
    <div className="font-medium">Ines Carvalho</div>
    <div className="text-sm text-muted-foreground">Lake cabin</div>
  </div>
  <div className="text-sm text-muted-foreground">Jan 8 to Jan 12</div>
</div>
```

---

## 6. Badges are for exceptions

**Before:**

```tsx
<Badge variant={status === "delayed" ? "destructive" : "secondary"}>
  {statusLabel[status]}
</Badge>
```

**After:**

```tsx
{
  status === "delayed" && <Badge variant="destructive">Delayed</Badge>;
}
```

Normal states (`Delivered`, `Active`, `On track`, `Entregado`, `Activo`) already read cleanly as plain text or silence.

---

## 7. No layout shift (CLS)

**Before:**

```tsx
{
  room && <img src={room.photoUrl} alt={room.name} />;
}
{
  error && <p className="text-sm text-destructive">{error}</p>;
}
```

**After:**

```tsx
<div className="aspect-[16/10] w-full overflow-hidden rounded-lg bg-muted">
  {room?.photoUrl && (
    <img
      src={room.photoUrl}
      alt={room.name}
      className="h-full w-full object-cover"
    />
  )}
</div>
<p className="min-h-5 text-sm text-destructive" role="alert">
  {error ?? ""}
</p>
```

Reserve space for media (`aspect-*`), counters (`tabular-nums`), and conditional validation messages (`min-h-*`) so controls like `Book room` never jump under the pointer.

---

## 8. Make the full row clickable

**Before:**

```tsx
<li className="flex items-center justify-between py-3">
  <div>
    <div className="font-medium">{patient.name}</div>
    <div className="text-sm text-muted-foreground">
      Next visit {patient.nextVisit}
    </div>
  </div>
  <a href={`/patients/${patient.id}`}>View</a>
</li>
```

**After (stretched link keeps native anchor semantics & allows secondary buttons):**

```tsx
<li className="relative flex items-center justify-between gap-4 rounded-md px-2 py-3 transition-colors hover:bg-muted/60">
  <div>
    <a
      href={`/patients/${patient.id}`}
      className="font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {patient.name}
    </a>
    <div className="text-sm text-muted-foreground">
      Next visit {patient.nextVisit}
    </div>
  </div>
  <button
    type="button"
    className="relative z-10 text-sm text-muted-foreground hover:text-foreground"
    onClick={() => openMenu(patient.id)}
  >
    More
  </button>
</li>
```

---

## 9. Study real apps

- Before inventing layout chrome, compare against real production apps in the same category (e.g., Stripe/Linear/Notion/Mercury for lists, checkout, and exports).
- In Savia, reuse existing tokens and primitives from `apps/admin/src/styles/theme.css`, `globals.css`, `workspace.css`, and `mobile-controls.css` instead of hardcoding new hex palettes or shadow stacks.

---

## 10. Use one skeleton

**Before:**

```tsx
<div className="space-y-4">
  {loadingAvatar && <Skeleton className="h-10 w-10 rounded-full" />}
  {loadingTitle && <Skeleton className="h-4 w-32" />}
  {loadingPreview && <Skeleton className="h-3 w-56" />}
</div>
```

**After:**

```tsx
if (isPending) {
  return (
    <div
      className="space-y-3 py-2"
      aria-busy="true"
      aria-label="Loading messages"
    >
      <div className="h-4 w-40 rounded bg-muted animate-pulse" />
      <div className="h-14 w-full rounded-md bg-muted animate-pulse" />
      <div className="h-14 w-full rounded-md bg-muted animate-pulse" />
      <div className="h-14 w-full rounded-md bg-muted animate-pulse" />
    </div>
  );
}
```

Wait for the primary view query as one unit (matching the container's approximate height to uphold Rule #7) instead of letting separate widgets pop in piecemeal.
