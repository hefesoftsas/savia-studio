// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginApi } from "@savia/studio-shared/plugin-api";
import {
  AnalyticsDashboard,
  AnalyticsDates,
  readAnalyticsSources,
  validRange,
} from "../src/analytics";

afterEach(cleanup);
it("reads authorized server pages only and discards partial results on denial", async () => {
  const local = vi.fn();
  const list = vi.fn(async () => [{ name: "items" }, { name: "restricted" }]);
  const api = {
    localRecords: { collection: local },
    collections: {
      list,
      collection: (name: string) => ({
        describe: () => {
          throw Error("repeated catalog request");
        },
        list: async ({ page }: { page: number }) => {
          if (name === "restricted" && page === 2) throw Error("denied");
          return { total: 2, data: [{ id: String(page) }] };
        },
      }),
    },
  } as unknown as PluginApi;
  const result = await readAnalyticsSources(api, {
    items: "items",
    restricted: "restricted",
    absent: "absent",
  });
  expect(result).toEqual({
    data: { items: [{ id: "1" }, { id: "2" }] },
    unavailable: expect.arrayContaining(["restricted", "absent"]),
  });
  expect(list).toHaveBeenCalledTimes(1);
  expect(local).not.toHaveBeenCalled();
  await expect(
    readAnalyticsSources(api, { items: "items" }, AbortSignal.abort()),
  ).rejects.toThrow();
});
it("validates calendar dates including single days and exposes date errors", () => {
  expect(validRange({ from: "2024-02-29", to: "2024-02-29" })).toBe(true);
  expect(validRange({ from: "2025-02-29", to: "2025-03-01" })).toBe(false);
  const change = vi.fn();
  render(
    <AnalyticsDates
      range={{ from: "2025-01-02", to: "2025-01-01" }}
      labels={{ from: "Start", to: "End", invalid: "Invalid" }}
      onChange={change}
    />,
  );
  expect(screen.getByRole("alert").textContent).toBe("Invalid");
  fireEvent.change(screen.getByLabelText("End"), {
    target: { value: "2025-01-03" },
  });
  expect(change).toHaveBeenCalledWith({ from: "2025-01-02", to: "2025-01-03" });
});
it("keeps absent rates distinct from zero and preserves text for values above the chart scale", () => {
  render(
    <AnalyticsDashboard
      title="Activity"
      cards={[
        { id: "a", title: "A", value: "No data", percentage: null },
        { id: "b", title: "B", value: "0%", percentage: 0 },
        { id: "c", title: "C", value: "125%", percentage: 125 },
      ]}
    />,
  );
  expect(screen.getAllByRole("article")).toHaveLength(3);
  expect(screen.getByText("125%")).toBeTruthy();
  expect(
    [
      ...document.querySelectorAll<HTMLElement>(".savia-analytics-track span"),
    ].map((e) => e.style.width),
  ).toEqual(["0%", "100%"]);
});

it("groups visible primitive fields only and handles special category names", async () => {
  const { categoryCounts } = await import("../src/analytics-groups");
  expect(
    categoryCounts(
      [
        { id: "1", stage: "__proto__" },
        { id: "2", stage: " __proto__ " },
        { id: "3" },
        { id: "4", stage: null },
      ],
      "stage",
    ),
  ).toEqual([{ category: "__proto__", count: 2, percentage: 100 }]);
});
