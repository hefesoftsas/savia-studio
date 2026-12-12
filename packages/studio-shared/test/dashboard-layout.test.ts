import { describe, expect, it } from "vitest";
import { dashboardLayoutSchema } from "../src/dashboard-layout";

const widget = {
  id: "d9428888-122b-4de0-b391-832dd25be1e9",
  title: "Revenue",
  source: "collection:orders",
  dimension: "",
  measure: "total",
  aggregate: "sum",
  kind: "kpi",
  width: 1,
  height: 1,
  color: "green",
  format: "currency",
  filterField: "",
  secondary: "",
} as const;

describe("dashboard layout contract", () => {
  it("accepts the supported layout format and empty field strings", () => {
    expect(
      dashboardLayoutSchema.parse({
        version: 1,
        boards: [
          {
            id: "96b0d0a8-8273-4813-9cb2-9a341c24d805",
            title: "Sales",
            favorite: true,
            widgets: [widget],
          },
        ],
      }),
    ).toMatchObject({ version: 1, boards: [{ widgets: [widget] }] });
  });

  it("rejects invalid IDs, sources, and layouts over the limits", () => {
    expect(() =>
      dashboardLayoutSchema.parse({
        version: 1,
        boards: [{ id: "board", title: "x", favorite: false, widgets: [] }],
      }),
    ).toThrow();
    expect(() =>
      dashboardLayoutSchema.parse({
        version: 1,
        boards: Array.from({ length: 13 }, (_, index) => ({
          id: `96b0d0a8-8273-4813-9cb2-9a341c24d80${index}`,
          title: "x",
          favorite: false,
          widgets: [],
        })),
      }),
    ).toThrow();
    expect(() =>
      dashboardLayoutSchema.parse({
        version: 1,
        boards: [
          {
            id: "96b0d0a8-8273-4813-9cb2-9a341c24d805",
            title: "x",
            favorite: false,
            widgets: Array.from({ length: 25 }, (_, index) => ({
              ...widget,
              id: `d9428888-122b-4de0-b391-832dd25be1${String(index).padStart(2, "0")}`,
              source: "arbitrary",
            })),
          },
        ],
      }),
    ).toThrow();
  });
});
