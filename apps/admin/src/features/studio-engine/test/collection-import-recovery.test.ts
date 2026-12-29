import { describe, expect, it } from "vitest";
import { parseCsv, CSV_IMPORT_MAX_LENGTH } from "@savia/studio-shared/csv";
import {
  collectionImportReport,
  planCollectionImport,
  readCollectionImportResult,
} from "../collection-import-recovery";

describe("collection import recovery", () => {
  it("keeps source positions through batches and oversized rows", () => {
    const rows = Array.from({ length: 1002 }, (_, i) => ({
      position: i * 2 + 3,
      values: [i === 500 ? "x".repeat(CSV_IMPORT_MAX_LENGTH) : String(i)],
    }));
    const plan = planCollectionImport(["Name"], rows);
    expect(plan.batches.map((b) => b.rows.length)).toEqual([1000, 1]);
    expect(plan.oversized.map((r) => r.position)).toEqual([1003]);
    const batch = plan.batches[1];
    const result = readCollectionImportResult(batch, "batch", {
      importId: "batch",
      total: 1,
      data: [{ row: 2, status: "error", error: "Invalid" }],
      summary: { created: 0, skipped: 0, errors: 1 },
    });
    expect(result?.failures[0]).toMatchObject({
      position: 2005,
      status: "error",
      reason: "Invalid",
    });
  });

  it("rejects incomplete, duplicated and inconsistent commit results", () => {
    const batch = planCollectionImport(
      ["Name"],
      [
        { position: 2, values: ["A"] },
        { position: 3, values: ["B"] },
      ],
    ).batches[0];
    const summary = { created: 2, skipped: 0, errors: 0 };
    expect(
      readCollectionImportResult(batch, "batch", {
        importId: "batch",
        total: 2,
        data: [],
        summary,
      }),
    ).toBeUndefined();
    expect(
      readCollectionImportResult(batch, "batch", {
        importId: "batch",
        total: 2,
        data: [
          { row: 2, status: "created" },
          { row: 2, status: "created" },
        ],
        summary,
      }),
    ).toBeUndefined();
    expect(
      readCollectionImportResult(batch, "batch", {
        importId: "batch",
        total: 2,
        data: [
          { row: 2, status: "created" },
          { row: 3, status: "created" },
        ],
        summary: { ...summary, errors: 1 },
      }),
    ).toBeUndefined();
  });

  it("requires confirmation of the expected batch and exact row count", () => {
    const batch = planCollectionImport(
      ["Name"],
      [{ position: 3, values: ["Ana"] }],
    ).batches[0];
    const receipt = {
      importId: "batch",
      total: 1,
      data: [{ row: 2, status: "created" }],
      summary: { created: 1, skipped: 0, errors: 0 },
    };
    expect(readCollectionImportResult(batch, "batch", receipt)).toEqual({
      created: 1,
      failures: [],
    });
    for (const change of [
      { importId: undefined },
      { importId: "old" },
      { total: 0 },
      { total: undefined },
    ])
      expect(
        readCollectionImportResult(batch, "batch", { ...receipt, ...change }),
      ).toBeUndefined();
  });

  it("exports UTF-8 and escapes formulas in values, headers and reasons", () => {
    const report = collectionImportReport(
      ["=header"],
      [{ position: 9, status: "error", values: ["  =1+1"], reason: "@bad" }],
      ["Row", "Status", "Reason"],
      (f) => f.status,
      (f) => f.reason!,
    );
    expect(report.charCodeAt(0)).toBe(0xfeff);
    const { headers, rows } = parseCsv(report);
    expect(headers[3]).toBe("'=header");
    expect(rows[0]).toEqual(["9", "error", "'@bad", "'  =1+1"]);
  });
});
