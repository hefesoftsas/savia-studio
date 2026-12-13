import { it, expect, vi } from "vitest";
import { accessDatabase } from "../src/access-authorization";
function guarded(batch: ReturnType<typeof vi.fn>) {
  const target = {
    prepare: (sql: string) => ({
      bind: (...parameters: unknown[]) => ({ sql, parameters }),
    }),
    batch,
  } as unknown as D1Database;
  return accessDatabase(target, {
    scope: "tenant:3",
    revision: 19,
    principalId: "worker",
    grants: [],
  });
}
it("replays the whole guarded batch only after a rolled-back PostgreSQL conflict", async () => {
  const batch = vi
    .fn()
    .mockRejectedValueOnce({ code: "40001" })
    .mockRejectedValueOnce({ code: "40P01" })
    .mockResolvedValue([{}, { results: [1] }, {}]);
  const db = guarded(batch);
  const change = db
    .prepare("UPDATE studio_records SET version=version+1 WHERE version=?")
    .bind(3);
  expect(await db.batch([change])).toEqual([{ results: [1] }]);
  expect(batch).toHaveBeenCalledTimes(3);
  const first = batch.mock.calls[0][0];
  expect(first[0].parameters.slice(1)).toEqual([19, "tenant:3"]);
  expect(first[1]).toBe(change);
  expect(first[2].parameters[0]).toBe(first[0].parameters[0]);
  expect(batch.mock.calls[2][0]).toEqual(first);
});
it("does not retry a version or access guard rejection or unknown commit state", async () => {
  for (const code of ["23514", "23505", "08006"]) {
    const batch = vi.fn().mockRejectedValue({ code });
    await expect(guarded(batch).batch([])).rejects.toMatchObject({ code });
    expect(batch).toHaveBeenCalledOnce();
  }
});

it("queues history mutations by PostgreSQL database and tenant and releases the slot on failure", async () => {
  const { historyDatabase } = await import("../src/record-history-storage");
  const { registerDialect } = await import("@savia/db/dialect");
  const { postgresDialect } = await import("@savia/db/postgres-dialect");
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const batch = vi
    .fn()
    .mockImplementationOnce(async () => {
      await pending;
      throw new Error("rolled back");
    })
    .mockImplementation(async (statements) =>
      statements.map(() => ({ results: [] })),
    );
  const target = {
    prepare: (sql: string) => ({
      sql,
      bind: (...parameters: unknown[]) => ({ sql, parameters }),
    }),
    batch,
  } as unknown as D1Database;
  registerDialect(target, postgresDialect);
  function app(tenant: "tenant:3" | "tenant:4", id: string) {
    const scoped = accessDatabase(target, {
      scope: tenant,
      revision: 1,
      principalId: id,
      grants: [],
    });
    return historyDatabase(scoped, tenant, { kind: "user", id });
  }
  const a = app("tenant:3", "a"),
    b = app("tenant:3", "b"),
    c = app("tenant:4", "c");
  const sql = "UPDATE studio_records SET version=version+1 WHERE id=?";
  const first = a.batch([a.prepare(sql).bind("a")]);
  const second = b.batch([b.prepare(sql).bind("b")]);
  await c.batch([c.prepare(sql).bind("c")]);
  await b.batch([b.prepare("SELECT 1")]);
  expect(batch).toHaveBeenCalledTimes(3);
  release();
  await expect(first).rejects.toThrow("rolled back");
  await second;
  expect(batch).toHaveBeenCalledTimes(4);
  expect(batch.mock.calls[3][0][1].parameters).toEqual([
    "tenant:3",
    "user",
    "b",
    null,
  ]);
});
