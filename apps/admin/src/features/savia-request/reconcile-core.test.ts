import { describe, expect, it, vi } from "vitest";
import {
  applyReconcilePlan,
  buildReconcilePlan,
  rollbackReconcile,
  type ReconcileAdapter,
  type ReconcileJournal,
  type ReconcileRow,
} from "./reconcile-core";

describe("record reconciliation", () => {
  it("requires unique scalar keys and exposes reviewed conflicts", () => {
    expect(() =>
      buildReconcilePlan(
        [{ external_id: "x" }, { external_id: "x" }],
        [],
        "external_id",
      ),
    ).toThrow(/duplicate/);
    const plan = buildReconcilePlan(
      [{ external_id: "x", value: "local" }],
      [{ id: 4, _version: 8, external_id: "x", value: "studio" }],
      "external_id",
      { x: "local" },
    );
    expect(plan[0]).toMatchObject({ status: "conflict", choice: "local" });
  });

  it("stores recovery before writes, stops on a partial failure, and safely rolls back completed writes", async () => {
    const local: ReconcileRow[] = [
      { external_id: "a", value: "new" },
      { external_id: "b", value: "new" },
    ];
    const records = new Map<string, ReconcileRow>([
      ["a", { id: "studio-a", _version: 2, external_id: "a", value: "old" }],
      ["b", { id: "studio-b", _version: 5, external_id: "b", value: "old" }],
    ]);
    let saved: ReconcileJournal | null = null;
    let writes = 0;
    const adapter: ReconcileAdapter = {
      readLocal: async () => local,
      writeLocal: async (rows) => {
        local.splice(0, local.length, ...rows);
      },
      readStudio: async (key) => records.get(key) ?? null,
      createStudio: async (row) => ({ ...row, id: "created", _version: 1 }),
      updateStudio: async (id, row, version) => {
        writes++;
        if (writes === 2) throw new Error("later write failed");
        const current = records.get(String(row.external_id));
        if (!current || current._version !== version)
          throw new Error("version conflict");
        const next = { ...row, id, _version: version + 1 };
        records.set(String(row.external_id), next);
        return next;
      },
      deleteStudio: async () => {},
      saveJournal: async (journal) => {
        saved = journal ? structuredClone(journal) : null;
      },
    };
    const plan = buildReconcilePlan(
      local,
      [...records.values()],
      "external_id",
      { a: "local", b: "local" },
    );
    await expect(
      applyReconcilePlan(plan, "claims", "external_id", adapter, "run-1"),
    ).rejects.toThrow("later write failed");
    expect(saved).toMatchObject({
      state: "recovery-required",
      completed: 1,
      collection: "claims",
    });

    await rollbackReconcile(saved!, adapter);
    expect(local.map((row) => row.value)).toEqual(["new", "new"]);
    expect(records.get("a")?.value).toBe("old");
    expect(saved).toBeNull();
  });

  it("refuses rollback if Studio changed after a successful reconciliation", async () => {
    const local: ReconcileRow[] = [{ external_id: "a", value: "new" }];
    const record = {
      id: "studio-a",
      _version: 2,
      external_id: "a",
      value: "old",
    };
    let journal: ReconcileJournal | null = null;
    const adapter: ReconcileAdapter = {
      readLocal: async () => local,
      writeLocal: async (rows) => {
        local.splice(0, local.length, ...rows);
      },
      readStudio: async () => record,
      createStudio: async () => record,
      updateStudio: async (_id, row, version) => ({
        ...row,
        id: "studio-a",
        _version: version + 1,
      }),
      deleteStudio: vi.fn(async () => {}),
      saveJournal: async (next) => {
        journal = next ? structuredClone(next) : null;
      },
    };
    // An update response version is captured in the journal; simulate another editor advancing it.
    const plan = buildReconcilePlan(local, [record], "external_id", {
      a: "local",
    });
    await applyReconcilePlan(plan, "claims", "external_id", adapter, "run-2");
    const recovery = {
      ...(journal as unknown as ReconcileJournal),
      completed: 1,
      operations: [
        {
          key: "a",
          target: "studio" as const,
          before: record,
          after: { external_id: "a", value: "new" },
          applied: {
            id: "studio-a",
            _version: 3,
            external_id: "a",
            value: "new",
          },
        },
      ],
    };
    adapter.readStudio = async () => ({
      id: "studio-a",
      _version: 4,
      external_id: "a",
      value: "edited elsewhere",
    });
    await expect(rollbackReconcile(recovery, adapter)).rejects.toThrow(
      /rollback stopped/,
    );
  });
});

it("ignores Studio metadata and property order, including prototype-like key values", () => {
  const rows = buildReconcilePlan(
    [{ code: "A", title: "Title" }, { code: "constructor" }],
    [{ _version: 2, id: "id", title: "Title", code: "A", updated_at: "now" }],
    "code",
  );
  expect(rows[0]).toMatchObject({ status: "same", choice: "skip" });
  expect(rows[1]).toMatchObject({ status: "local-only", choice: "local" });
});
it("stops before deleting a replacement record with the same key and version", async () => {
  const deleteStudio = vi.fn();
  const adapter = {
    readStudio: async () => ({ id: "different", _version: 1, code: "x" }),
    deleteStudio,
  } as unknown as ReconcileAdapter;
  const journal: ReconcileJournal = {
    id: "one",
    collection: "demo",
    keyField: "code",
    completed: 1,
    state: "completed",
    originalLocal: [],
    operations: [
      {
        key: "x",
        target: "studio",
        after: { code: "x" },
        applied: { code: "x", id: "original", _version: 1 },
      },
    ],
  };
  await expect(rollbackReconcile(journal, adapter)).rejects.toThrow(
    /rollback stopped/,
  );
  expect(deleteStudio).not.toHaveBeenCalled();
  expect(journal.completed).toBe(1);
});
