import { it, expect } from "vitest";
import { flattenResult, convert } from "./record-mapper";
it("handles arrays without exposing sensitive subtrees or combining partial columns", () => {
  const paths = flattenResult({
    items: [{ a: 1, b: 2 }, { a: 3 }],
    credentials: { name: "private" },
    tags: ["x", "y"],
    "a/b~c": 2,
  });
  expect(paths.map((x) => x.pointer)).toContain("list:/items/a");
  expect(paths.map((x) => x.pointer)).not.toContain("list:/items/b");
  expect(paths.map((x) => x.pointer)).toContain("/a~1b~0c");
  expect(JSON.stringify(paths)).not.toContain("private");
  expect(convert(["x", "y"], "join")).toBe("x, y");
  expect(convert([1, "2"], "sum")).toBe(3);
  expect(convert(["x", "y"], "count")).toBe(2);
  expect(convert(["x", "y"], "first")).toBe("x");
  expect(convert("  20 ", "number")).toBe(20);
  expect(() => convert(["", 2], "sum")).toThrow();
  expect(() => convert([], "first")).toThrow();
  expect(() => convert("1e500", "number")).toThrow();
  expect(convert("1.234,50", "localized_number")).toBe(1234.5);
  expect(convert("1,234.50", "localized_number")).toBe(1234.5);
  expect(convert("1234,50", "localized_number")).toBe(1234.5);
  expect(() => convert("12,34,56", "localized_number")).toThrow();
  expect(convert("2026-04-03", "iso_date")).toBe("2026-04-03");
  expect(convert("2026-04-03T10:30:00-05:00", "iso_date")).toBe(
    "2026-04-03T15:30:00.000Z",
  );
  expect(() => convert("03/04/2026", "iso_date")).toThrow();
  expect(() => convert("2026-02-31T10:00:00Z", "iso_date")).toThrow();
});
