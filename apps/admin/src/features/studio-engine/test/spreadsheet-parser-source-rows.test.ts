// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseSpreadsheetFile } from "../spreadsheet-parser";

describe("spreadsheet source rows", () => {
  it("tracks physical CSV lines across empty lines and quoted newlines", async () => {
    const file = new File(
      ['\uFEFFName;Notes\r\n\r\nAna;"first\r\nsecond"\r\n;;\r\nLuis;ok\r\n'],
      "rows.csv",
      { type: "text/csv" },
    );
    const parsed = await parseSpreadsheetFile(file);
    expect(parsed.rows).toEqual([
      ["Ana", "first\r\nsecond"],
      ["Luis", "ok"],
    ]);
    expect(parsed.sourceRows).toEqual([3, 6]);
  });

  it("counts escaped quotes, blank records and mixed line endings once", async () => {
    const file = new File(
      ['\n\r\nName,Notes\r"",\nAna,"a""b\rc\nd"\r\nLuis,last'],
      "rows.csv",
    );
    const parsed = await parseSpreadsheetFile(file);
    expect(parsed.rows).toEqual([
      ["Ana", 'a"b\rc\nd'],
      ["Luis", "last"],
    ]);
    expect(parsed.sourceRows).toEqual([5, 8]);
  });

  it("reports the physical line of malformed rows after a multiline cell", async () => {
    const file = new File(['\nName,Notes\n\nAna,"a\nb"\nLuis'], "rows.csv");
    await expect(parseSpreadsheetFile(file)).rejects.toThrow("Fila 6:");
  });

  it("tracks actual Excel rows including leading and interior blanks", async () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      [],
      [],
      ["Name"],
      ["Ana"],
      [],
      ["Luis"],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "Sheet");
    const file = new File(
      [XLSX.write(workbook, { type: "array", bookType: "xlsx" })],
      "rows.xlsx",
    );
    const parsed = await parseSpreadsheetFile(file);
    expect(parsed.rows).toEqual([["Ana"], ["Luis"]]);
    expect(parsed.sourceRows).toEqual([4, 6]);
  });
});
