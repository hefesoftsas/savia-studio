import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { flowStorageTest, type FetchStub } from "../../../../../scripts/bun-tests/workers/flow-storage-test";
import type { Bindings } from "../context";
import {
  assertPausedMaintenance, encodeKvValue, exportSqlPage, restoreSqlPage,
  restoreWorkflowBackupPage, type WorkflowBackupCursor, type WorkflowBackupPage,
  type SqlBackupPage,
} from "./durable-backup";

const bindings = env as Bindings;
const fresh = () => bindings.MAILBOX.get(
  bindings.MAILBOX.idFromName(`backup-${crypto.randomUUID()}`),
);
const workflow = () => bindings.WORKFLOW_AGENT.get(
  bindings.WORKFLOW_AGENT.idFromName(`backup-workflow-${crypto.randomUUID()}`),
);
type Stub = FetchStub;
type Statement = { query: string; values?: unknown[]; rows?: boolean };
const sql = (stub: Stub, statements: Statement[]) =>
  flowStorageTest<unknown[][]>(stub, "sql", { statements });
const exportSql = (stub: Stub, cursor?: SqlBackupPage["next"]) =>
  flowStorageTest<SqlBackupPage>(stub, "export-sql", { cursor });
const exportWorkflow = (stub: Stub, cursor?: WorkflowBackupCursor) =>
  flowStorageTest<WorkflowBackupPage>(stub, "export-workflow", { cursor });
const restoreSql = (stub: Stub, operations: object[]) =>
  flowStorageTest(stub, "restore-sql", { operations });
const restoreWorkflow = (stub: Stub, operations: object[]) =>
  flowStorageTest(stub, "restore-workflow", { operations });
async function put(stub: Stub, entries: [string, unknown][]) {
  return flowStorageTest(stub, "put", { entries: entries.map(([key, value]) => [key, encodeKvValue(value)]) });
}
async function get(stub: Stub, key: string) {
  return flowStorageTest(stub, "get", { key });
}
async function sqlPages(stub: Stub) {
  const pages: SqlBackupPage[] = [];
  let page = await exportSql(stub);
  pages.push(page);
  while (page.next) { page = await exportSql(stub, page.next); pages.push(page); }
  return pages;
}
async function workflowPages(stub: Stub) {
  const pages: WorkflowBackupPage[] = [];
  let cursor: WorkflowBackupCursor | undefined;
  do {
    const page = await exportWorkflow(stub, cursor);
    pages.push(page);
    cursor = page.next ?? undefined;
  } while (cursor);
  return pages;
}
describe("Durable Object backup", () => {
  it("requires both paused execution and maintenance", () => {
    for (const policy of [
      {}, { SAVIA_FLOWS_EXECUTION_ENABLED: "false" },
      { SAVIA_FLOWS_EXECUTION_ENABLED: "true", SAVIA_FLOWS_MAINTENANCE: "true" },
    ]) expect(() => assertPausedMaintenance(policy)).toThrow("paused");
    expect(() => assertPausedMaintenance({
      SAVIA_FLOWS_EXECUTION_ENABLED: "false", SAVIA_FLOWS_MAINTENANCE: "true",
    })).not.toThrow();
  });

  it("round trips paginated rows, blobs, indexes and triggers in real SQLite", async () => {
    const source = fresh();
    await sql(source, [
      { query: "CREATE TABLE records (id INTEGER PRIMARY KEY, label TEXT, data BLOB, score REAL)" },
      { query: "CREATE TABLE audit (id INTEGER)" },
      { query: "CREATE INDEX records_label ON records(label)" },
      { query: "CREATE TRIGGER records_audit AFTER INSERT ON records BEGIN INSERT INTO audit VALUES (new.id); END" },
      ...Array.from({ length: 300 }, (_, id) => ({
        query: "INSERT INTO records VALUES (?,?,?,?)",
        values: [id, `O'Reilly ${id}`, { $blob: [id % 256, 0, 255] }, id / 3],
      })),
    ]);
    const pages = await sqlPages(source);
    expect(pages.length).toBeGreaterThan(4);
    const target = fresh();
    await restoreSql(target, pages.map((page, i) => ({
      page: { ...page, ...(i === pages.length - 1 ? { schema: pages[0].schema } : {}) },
      first: i === 0, last: i === pages.length - 1,
    })));
    const rows = await sql(target, [
      { query: "SELECT count(*) AS n FROM records", rows: true },
      { query: "SELECT count(*) AS n FROM audit", rows: true },
      { query: "SELECT label,hex(data) AS data,score FROM records WHERE id=5", rows: true },
      { query: "INSERT INTO records VALUES (301,'new',NULL,NULL)" },
      { query: "SELECT count(*) AS n FROM audit", rows: true },
    ]);
    expect(rows[0]).toEqual([{ n: 300 }]);
    expect(rows[1]).toEqual([{ n: 300 }]);
    expect(rows[2]).toEqual([{ label: "O'Reilly 5", data: "0500FF", score: 5 / 3 }]);
    expect(rows[4]).toEqual([{ n: 301 }]);
    await expect(restoreSql(target, [{ page: pages[0], first: true, last: false }])).rejects.toThrow("empty");
  });

  it("round trips WorkflowAgent SQLite and typed KV pages in a real DO", async () => {
    const source = workflow();
    await sql(source, [
      { query: "CREATE TABLE gen_runs (id TEXT PRIMARY KEY, payload TEXT)" },
      { query: "INSERT INTO gen_runs VALUES (?, ?)", values: ["run-1", "persisted generation state"] },
    ]);
    const entries: [string, unknown][] = [
      ["execbuf:run-1", { startedAt: 123, result: new Uint8Array([0, 7, 255]) }],
      ["form:token-1:schema", { fields: ["name"] }],
      ["fform:token-1:config", new Map([["enabled", true]])],
      ...Array.from({ length: 135 }, (_, index): [string, unknown] => [
        `form:bulk:${index.toString().padStart(3, "0")}`, { index },
      ]),
    ];
    await put(source, entries);
    expect(JSON.stringify(await exportSql(source))).not.toContain("execbuf:run-1");
    const pages = await workflowPages(source);
    const sqlPages = pages.filter(p => p.storage === "sql");
    const kvPages = pages.filter(p => p.storage === "kv");
    expect(sqlPages.length).toBeGreaterThan(1);
    expect(kvPages.length).toBeGreaterThan(1);
    expect(kvPages.every(p => p.data.entries.length <= 128)).toBe(true);
    expect(kvPages.some(p => p.data.entries.some(e => e.key === "__ps_name"))).toBe(false);
    expect(pages.at(-1)?.storage).toBe("kv");
    expect(pages.slice(0, sqlPages.length).every(p => p.storage === "sql")).toBe(true);
    expect(sqlPages.at(-1)?.segmentLast).toBe(true);
    expect(sqlPages.at(-1)?.next).toEqual({ storage: "kv", page: 0 });
    expect(kvPages[0].segmentFirst).toBe(true);
    expect(pages.at(-1)?.segmentLast).toBe(true);
    expect(kvPages.map(p => p.segmentPage)).toEqual([0, 1]);
    for (const page of pages) if (page.storage === "sql" && page.segmentLast) {
      page.data.schema = sqlPages[0].data.schema;
      page.data.sqliteSequence = sqlPages[0].data.sqliteSequence;
    }
    const target = workflow();
    const operations = pages.map((page, index) => ({
      page, checkpoint: { snapshotId: "workflow-snapshot", page: index, sha256: (index ? "b" : "a").repeat(64) },
    }));
    await restoreWorkflow(target, operations);
    const rows = await sql(target, [{ query: "SELECT payload FROM gen_runs WHERE id=?", values: ["run-1"], rows: true }]);
    expect(rows[0]).toEqual([{ payload: "persisted generation state" }]);
    for (const [key, value] of entries.slice(0, 3))
      expect(await get(target, key)).toEqual(encodeKvValue(value));
    await expect(restoreWorkflow(target, [operations[0]])).resolves.toBe(true);
  });

  it("keeps mixed restore ordered and idempotent across the SQLite to KV transition", async () => {
    const source = fresh();
    await sql(source, [
      { query: "CREATE TABLE records (id INTEGER PRIMARY KEY)" },
      { query: "INSERT INTO records VALUES (1)" },
    ]);
    await put(source, [["form:one", { ok: true }]]);
    const first = await exportWorkflow(source);
    const second = await exportWorkflow(source, first.next!);
    const target = fresh();
    const checkpoint = (page: number, hash: string) => ({
      snapshotId: "ordered-workflow-snapshot", page, sha256: hash.repeat(64),
    });
    await expect(restoreWorkflow(target, [{ page: second, checkpoint: checkpoint(1, "b") }])).rejects.toThrow("order");
    const firstOp = { page: first, checkpoint: checkpoint(0, "a") };
    await restoreWorkflow(target, [firstOp, firstOp, { page: second, checkpoint: checkpoint(1, "b") }]);
    await expect(restoreWorkflow(target, [{ page: first, checkpoint: checkpoint(2, "c") }])).rejects.toThrow("KV");
  });
  it("does not change foreign-key mode when replaying completed first SQL pages", () => {
    const checkpoint = {
      snapshotId: "completed-snapshot",
      page: 0,
      sha256: "c".repeat(64),
    };
    const statements: string[] = [];
    const sql = {
      exec(statement: string) {
        statements.push(statement);
        return {
          toArray: () =>
            statement.includes("sqlite_master")
              ? [{ present: 1 }]
              : [{ sha256: checkpoint.sha256 }],
        };
      },
    };
    const storage = {
      sql,
      transactionSync: (operation: () => unknown) => operation(),
      kv: { list: () => [] },
    } as unknown as Parameters<typeof restoreSqlPage>[0];
    const sqlPage: SqlBackupPage = {
      version: 1,
      rows: [],
      next: { table: 0, offset: 1 },
    };
    restoreSqlPage(storage, sqlPage, true, false, checkpoint);
    expect(statements).not.toContain("PRAGMA foreign_keys = OFF");

    statements.length = 0;
    const workflowPage: WorkflowBackupPage = {
      version: 1,
      storage: "sql",
      segmentPage: 0,
      segmentFirst: true,
      segmentLast: false,
      data: sqlPage,
      next: {
        storage: "sql",
        page: 1,
        cursor: sqlPage.next!,
      },
    };
    restoreWorkflowBackupPage(storage, workflowPage, checkpoint);
    expect(statements).not.toContain("PRAGMA foreign_keys = OFF");
  });

  it("includes application names that only resemble SQLite or Cloudflare tables", async () => {
    const source = fresh();
    await sql(source, [
      { query: "CREATE TABLE sqlitexdata (id INTEGER)" },
      { query: "CREATE TABLE XcfYapp (id INTEGER)" },
    ]);
    expect((await exportSql(source)).schema?.map(({ name }) => name))
      .toEqual(expect.arrayContaining(["sqlitexdata", "XcfYapp"]));
  });

  it("resumes interrupted page restores and rejects changed or out-of-order replays", async () => {
    const source = fresh();
    await sql(source, [
      { query: "CREATE TABLE rows (id INTEGER PRIMARY KEY)" },
      ...Array.from({ length: 260 }, (_, id) => ({ query: "INSERT INTO rows VALUES (?)", values: [id] })),
    ]);
    const pages = await sqlPages(source);
    const target = fresh();
    const marker = (page: number) => ({ snapshotId: "snapshot-1", page, sha256: "a".repeat(64) });
    await restoreSql(target, [{ page: pages[0], first: true, last: false, checkpoint: marker(0) }]);
    await expect(restoreSql(target, [{ page: pages[2], first: false, last: false, checkpoint: marker(2) }])).rejects.toThrow("order");
    await expect(restoreSql(target, [{ page: pages[0], first: true, last: false, checkpoint: {
      ...marker(0), sha256: "b".repeat(64),
    } }])).rejects.toThrow("checksum");
    await restoreSql(target, pages.map((page, i) => ({
      page: { ...page, ...(i === pages.length - 1 ? { schema: pages[0].schema } : {}) },
      first: i === 0, last: i === pages.length - 1, checkpoint: marker(i),
    })));
    const rows = await sql(target, [{ query: "SELECT count(*) AS n FROM rows", rows: true }]);
    expect(rows[0]).toEqual([{ n: 260 }]);
    expect((await exportSql(target)).schema?.some(e => e.name === "__savia_backup_restore")).toBe(false);
  });

  it("refuses oversized rows and invalid cursors instead of truncating", async () => {
    const source = fresh();
    await sql(source, [
      { query: "CREATE TABLE records (data TEXT)" },
      { query: "INSERT INTO records VALUES (?)", values: ["a".repeat(600000)] },
    ]);
    await expect(exportSql(source)).rejects.toThrow("page limit");
    await expect(exportSql(source, { table: -1, offset: 0 })).rejects.toThrow("cursor");
  });

  it("bounds schema pages by encoded bytes for non-ASCII SQL", async () => {
    const source = fresh();
    await sql(source, Array.from({ length: 18 }, (_, id) => ({
      query: `CREATE TABLE records_${id} (data TEXT /* ${"\u00e9".repeat(15000)} */)`,
    })));
    await expect(exportSql(source)).rejects.toThrow("page limit");
  });
});
