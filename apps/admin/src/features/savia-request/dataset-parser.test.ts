import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  DATASET_LIMITS,
  orderFlowsByDependencies,
  parseDatasetCsv,
  parseDatasetFile,
  parseDatasetJson,
  parseDependencyMappings,
  readResultPath,
} from "./dataset-parser";

describe("dataset parser", () => {
  it("parses quoted CSV, JSON rows and preserves values as strings", () => {
    expect(
      parseDatasetCsv(
        'id,name\n1,"Ada, Lovelace"\n2,"Grace ""Amazing"" Hopper"',
      ),
    ).toEqual([
      { id: "1", name: "Ada, Lovelace" },
      { id: "2", name: 'Grace "Amazing" Hopper' },
    ]);
    expect(
      parseDatasetJson('{"rows":[{"id":2,"enabled":true,"blank":null}]}'),
    ).toEqual([{ id: "2", enabled: "true", blank: "" }]);
  });

  it("rejects malformed rows, duplicate columns, and unsafe object keys", () => {
    expect(() => parseDatasetCsv("id,id\n1,2")).toThrow(/duplicados/);
    expect(() => parseDatasetCsv("id,name\n1")).toThrow(/número distinto/);
    expect(() => parseDatasetJson('[{"__proto__":"unsafe"}]')).toThrow(
      /no está permitida/,
    );
  });

  it("accepts the configured row limit and rejects a large dataset", () => {
    const accepted = Array.from({ length: DATASET_LIMITS.rows }, (_, id) => ({
      id,
    }));
    expect(parseDatasetJson(JSON.stringify(accepted))).toHaveLength(
      DATASET_LIMITS.rows,
    );
    accepted.push({ id: DATASET_LIMITS.rows });
    expect(() => parseDatasetJson(JSON.stringify(accepted))).toThrow(/límite/);
  });

  it("reads values from an Excel workbook without executing formulas", async () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([
        ["id", "name"],
        [1, "Ada"],
      ]),
      "Cases",
    );
    const bytes = XLSX.write(book, { type: "array", bookType: "xlsx" });
    const file = new File([bytes], "cases.xlsx");
    await expect(parseDatasetFile(file)).resolves.toMatchObject({
      format: "excel",
      rows: [{ id: "1", name: "Ada" }],
    });
  });

  it("orders large flow batches by explicit mappings and reads nested outputs safely", () => {
    const flows = Array.from({ length: 2_000 }, (_, index) => ({
      id: `flow-${index}`,
    }));
    const mappings = parseDependencyMappings(
      JSON.stringify([
        {
          sourceFlowId: "flow-1999",
          sourcePath: "auth.token",
          targetFlowId: "flow-0",
          targetInput: "token",
        },
      ]),
      flows.map(({ id }) => id),
    );
    const ordered = orderFlowsByDependencies(flows, mappings);
    expect(ordered[0].id).toBe("flow-1");
    expect(ordered.at(-1)?.id).toBe("flow-0");
    expect(readResultPath({ auth: { token: "abc" } }, "auth.token")).toBe(
      "abc",
    );
    expect(readResultPath({ auth: {} }, "auth.token")).toBeUndefined();
  });

  it("rejects missing selections and cyclic dependencies", () => {
    const ids = ["first", "second"];
    expect(() =>
      parseDependencyMappings(
        '[{"sourceFlowId":"other","sourcePath":"id","targetFlowId":"first","targetInput":"id"}]',
        ids,
      ),
    ).toThrow(/no está seleccionado/);
    const cyclic = parseDependencyMappings(
      JSON.stringify([
        {
          sourceFlowId: "first",
          sourcePath: "id",
          targetFlowId: "second",
          targetInput: "id",
        },
        {
          sourceFlowId: "second",
          sourcePath: "id",
          targetFlowId: "first",
          targetInput: "id",
        },
      ]),
      ids,
    );
    expect(() =>
      orderFlowsByDependencies(
        ids.map((id) => ({ id })),
        cyclic,
      ),
    ).toThrow(/ciclo/);
  });
});

it("rejects ambiguous and oversized datasets before preview", async () => {
  for (const csv of ['id\n"x"y', 'id\nx"y', "id\n" + ",".repeat(101)])
    expect(() => parseDatasetCsv(csv)).toThrow();
  expect(parseDatasetCsv('id\r\n"a\nb"')).toEqual([{ id: "a\nb" }]);
  for (const source of [
    "[{}]",
    '[{"id":1," id":2}]',
    '[{"id":1e999}]',
    JSON.stringify(Array.from({ length: 101 }, (_, i) => ({ [i]: i }))),
  ])
    expect(() => parseDatasetJson(source)).toThrow();
  expect(parseDatasetJson('\uFEFF[{"id":1}]')).toEqual([{ id: "1" }]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["id", " id "],
      [1, 2],
    ]),
    "Data",
  );
  const bytes = XLSX.write(book, { type: "array", bookType: "xlsx" });
  await expect(
    parseDatasetFile(new File([bytes], "rows.xlsx")),
  ).rejects.toThrow(/duplicados/);
});
it("rejects invalid result paths and non-string mappings", () => {
  for (const sourcePath of [["id"], "a..b", "  "])
    expect(() =>
      parseDependencyMappings(
        JSON.stringify([
          {
            sourceFlowId: "a",
            targetFlowId: "b",
            sourcePath,
            targetInput: "id",
          },
        ]),
        ["a", "b"],
      ),
    ).toThrow();
});

it("retains explicit blank CSV cells while skipping empty lines", () => {
  expect(parseDatasetCsv('id\n1\n\n""\n""')).toEqual([
    { id: "1" },
    { id: "" },
    { id: "" },
  ]);
  expect(parseDatasetCsv("id,name\n,")).toEqual([{ id: "", name: "" }]);
});
