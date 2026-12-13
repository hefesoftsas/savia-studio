export type ReconcileRow = Record<string, unknown> & {
  id?: string | number;
  _version?: number;
};

export type ReconcileChoice = "local" | "studio" | "skip";
export type ReconcileEntry = {
  key: string;
  local?: ReconcileRow;
  studio?: ReconcileRow;
  status: "local-only" | "studio-only" | "same" | "conflict";
  choice: ReconcileChoice;
};

export function buildReconcilePlan(
  local: ReconcileRow[],
  studio: ReconcileRow[],
  keyField: string,
  choices: Record<string, ReconcileChoice> = {},
): ReconcileEntry[] {
  if (!keyField) throw new Error("Select a unique key field.");
  const index = (rows: ReconcileRow[], side: string) => {
    const map = new Map<string, ReconcileRow>();
    for (const row of rows) {
      const raw = row[keyField];
      if (typeof raw !== "string" && typeof raw !== "number")
        throw new Error(`${side} row is missing a scalar ${keyField}.`);
      const key = String(raw);
      if (!key || map.has(key))
        throw new Error(
          `${side} has a missing or duplicate ${keyField}: ${key}.`,
        );
      map.set(key, row);
    }
    return map;
  };
  const localByKey = index(local, "Local");
  const studioByKey = index(studio, "Studio");
  return [...new Set([...localByKey.keys(), ...studioByKey.keys()])]
    .sort()
    .map((key) => {
      const localRow = localByKey.get(key);
      const studioRow = studioByKey.get(key);
      const equal = Boolean(
        localRow &&
        studioRow &&
        JSON.stringify(stripVersion(localRow)) ===
          JSON.stringify(stripVersion(studioRow)),
      );
      const status = !localRow
        ? "studio-only"
        : !studioRow
          ? "local-only"
          : equal
            ? "same"
            : "conflict";
      return {
        key,
        ...(localRow ? { local: localRow } : {}),
        ...(studioRow ? { studio: studioRow } : {}),
        status,
        choice:
          (Object.hasOwn(choices, key) ? choices[key] : undefined) ??
          (status === "local-only"
            ? "local"
            : status === "studio-only"
              ? "studio"
              : status === "same"
                ? "skip"
                : "skip"),
      } as ReconcileEntry;
    });
}

function stripVersion(row: ReconcileRow): ReconcileRow {
  return Object.fromEntries(
    Object.entries(row)
      .filter(
        ([key]) =>
          ![
            "id",
            "_version",
            "created_at",
            "updated_at",
            "created_by",
            "updated_by",
          ].includes(key),
      )
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

export type ReconcileJournal = {
  id: string;
  collection: string;
  keyField: string;
  state: "applying" | "recovery-required" | "completed";
  originalLocal: ReconcileRow[];
  operations: Array<{
    key: string;
    target: "local" | "studio";
    before?: ReconcileRow;
    after: ReconcileRow;
    applied?: ReconcileRow;
  }>;
  completed: number;
  error?: string;
};

export type ReconcileAdapter = {
  readLocal(): Promise<ReconcileRow[]>;
  writeLocal(rows: ReconcileRow[]): Promise<void>;
  readStudio(key: string): Promise<ReconcileRow | null>;
  createStudio(row: ReconcileRow): Promise<ReconcileRow>;
  updateStudio(
    id: string,
    row: ReconcileRow,
    version: number,
  ): Promise<ReconcileRow>;
  deleteStudio(id: string, version: number): Promise<void>;
  saveJournal(journal: ReconcileJournal | null): Promise<void>;
};

/** Applies only reviewed rows, persisting a private recovery journal before each write. */
export async function applyReconcilePlan(
  plan: ReconcileEntry[],
  collection: string,
  keyField: string,
  adapter: ReconcileAdapter,
  journalId: string,
): Promise<void> {
  const originalLocal = await adapter.readLocal();
  const operations: ReconcileJournal["operations"] = [];
  for (const entry of plan) {
    if (entry.choice === "skip" || entry.status === "same") continue;
    if (entry.choice === "local" && entry.local) {
      operations.push({
        key: entry.key,
        target: "studio",
        ...(entry.studio ? { before: entry.studio } : {}),
        after: stripVersion(entry.local),
      });
    } else if (entry.choice === "studio" && entry.studio) {
      operations.push({
        key: entry.key,
        target: "local",
        ...(entry.local ? { before: entry.local } : {}),
        after: stripVersion(entry.studio),
      });
    }
  }
  const journal: ReconcileJournal = {
    id: journalId,
    collection,
    keyField,
    state: "applying",
    originalLocal,
    operations,
    completed: 0,
  };
  await adapter.saveJournal(journal);
  try {
    for (const operation of operations) {
      if (operation.target === "local") {
        const rows = await adapter.readLocal();
        const index = rows.findIndex(
          (row) => String(row[keyField]) === operation.key,
        );
        const next = [...rows];
        const exists = index >= 0;
        const version = exists ? Number(rows[index]?._version ?? 0) : 0;
        if (exists !== Boolean(operation.before))
          throw new Error(`Local key changed for ${operation.key}.`);
        if (
          operation.before &&
          version !== Number(operation.before._version ?? 0)
        )
          throw new Error(`Local version changed for ${operation.key}.`);
        const applied = { ...operation.after, _version: version + 1 };
        if (index >= 0) next[index] = applied;
        else next.push(applied);
        await adapter.writeLocal(next);
        operation.applied = applied;
      } else {
        const current = await adapter.readStudio(operation.key);
        if (operation.before) {
          if (
            !current ||
            current.id == null ||
            !Number.isSafeInteger(current._version)
          )
            throw new Error(
              `Studio record ${operation.key} is unavailable or unversioned.`,
            );
          if (
            String(current.id) !== String(operation.before.id) ||
            current._version !== operation.before._version
          )
            throw new Error(`Studio version changed for ${operation.key}.`);
          const currentVersion = current._version as number;
          operation.applied = await adapter.updateStudio(
            String(current.id),
            operation.after,
            currentVersion,
          );
        } else {
          if (current)
            throw new Error(`Studio key ${operation.key} already exists.`);
          operation.applied = await adapter.createStudio(operation.after);
        }
      }
      journal.completed++;
      await adapter.saveJournal(journal);
    }
    journal.state = "completed";
    await adapter.saveJournal(journal);
  } catch (cause) {
    journal.state = "recovery-required";
    journal.error =
      cause instanceof Error ? cause.message : "Reconciliation failed.";
    await adapter.saveJournal(journal);
    throw cause;
  }
}

/** Restores local data and rolls back Studio writes only when the applied version still matches. */
export async function rollbackReconcile(
  journal: ReconcileJournal,
  adapter: ReconcileAdapter,
): Promise<void> {
  while (journal.completed > 0) {
    const operation = journal.operations[journal.completed - 1];
    if (!operation) break;
    if (operation.target === "local") {
      const rows = await adapter.readLocal();
      const index = rows.findIndex(
        (row) => String(row[journal.keyField]) === operation.key,
      );
      const current = rows[index];
      if (
        !current ||
        !operation.applied ||
        current._version !== operation.applied._version ||
        JSON.stringify(stripVersion(current)) !==
          JSON.stringify(stripVersion(operation.applied))
      )
        throw new Error(
          `Local record ${operation.key} changed after reconciliation; rollback stopped.`,
        );
      const next = [...rows];
      if (operation.before) next[index] = operation.before;
      else next.splice(index, 1);
      await adapter.writeLocal(next);
    } else if (operation.applied) {
      const current = await adapter.readStudio(operation.key);
      if (
        !current ||
        current.id == null ||
        String(current.id) !== String(operation.applied.id) ||
        current._version !== operation.applied._version
      )
        throw new Error(
          `Studio changed after reconciliation for ${operation.key}; rollback stopped.`,
        );
      if (operation.before) {
        if (current.id == null || !Number.isSafeInteger(current._version))
          throw new Error(
            `Studio record ${operation.key} cannot be safely restored.`,
          );
        await adapter.updateStudio(
          String(current.id),
          operation.before,
          current._version as number,
        );
      } else {
        if (current.id == null || !Number.isSafeInteger(current._version))
          throw new Error(
            `Studio record ${operation.key} cannot be safely removed.`,
          );
        await adapter.deleteStudio(
          String(current.id),
          current._version as number,
        );
      }
    }
    journal.completed--;
    await adapter.saveJournal(journal);
  }
  await adapter.saveJournal(null);
}
