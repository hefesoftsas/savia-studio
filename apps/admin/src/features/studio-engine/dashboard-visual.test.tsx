import { cleanup, fireEvent, screen } from "@testing-library/react";
import { render } from "./test/locale-test-render";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DashboardWidget } from "@savia/studio-shared/dashboard-layout";
import {
  aggregateRows,
  DashboardVisual,
  dimensionLabel,
} from "./dashboard-visual";

afterEach(cleanup);

const widget: DashboardWidget = {
  id: "1",
  title: "Ventas",
  source: "collection:orders",
  dimension: "region",
  measure: "amount",
  aggregate: "sum",
  kind: "bars",
  width: 1,
  height: 1,
  color: "green",
  format: "number",
  filterField: "region",
  secondary: "units",
};

describe("dashboard visuals", () => {
  it.each([
    ["en", "Ventas, bar chart"],
    ["pt", "Ventas, gráfico de barras"],
  ] as const)(
    "localizes the chart label in %s and preserves the title",
    (locale, name) => {
      render(
        <DashboardVisual
          widget={widget}
          rows={[{ region: "Norte", amount: 3 }]}
          onSelect={vi.fn()}
        />,
        { locale },
      );
      expect(screen.getByRole("group", { name })).toBeVisible();
    },
  );
  it("aggregates numeric strings, negatives, and secondary values using configured aggregate", () => {
    expect(
      aggregateRows(widget, [
        { region: "Norte", amount: "-4", units: 2 },
        { region: "Norte", amount: 9, units: "6" },
        { region: "Sur", amount: "bad", units: null },
      ]),
    ).toEqual([
      { dimension: "Norte", value: 5, secondary: 8, count: 2 },
      { dimension: "Sur", value: null, count: 1 },
    ]);
  });

  it("uses a blank dimension for KPI aggregation and keeps missing measures empty", () => {
    const kpi = { ...widget, kind: "kpi" as const, aggregate: "avg" as const };
    expect(aggregateRows(kpi, [{ amount: null }, { amount: "" }])).toEqual([
      { dimension: "", value: null, count: 2 },
    ]);
    expect(
      aggregateRows({ ...kpi, aggregate: "count" }, [{}, {}])[0].value,
    ).toBe(2);
  });

  it("renders a usable empty state and supports keyboard drill-down on KPI", async () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <DashboardVisual widget={widget} rows={[]} onSelect={onSelect} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Sin datos");
    rerender(
      <DashboardVisual
        widget={{ ...widget, kind: "kpi", format: "currency" }}
        rows={[{ amount: 0 }]}
        onSelect={onSelect}
      />,
    );
    const button = screen.getByRole("button", {
      name: /ver todos los registros/i,
    });
    expect(button).toHaveTextContent("$");
    await userEvent.setup().tab();
    await userEvent.setup().keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith("");
  });

  it("exposes normalized dimension labels for drill-down", () => {
    expect(dimensionLabel(null)).toBe("Sin categoría");
    expect(dimensionLabel(23)).toBe("23");
  });
});

describe("dashboard widget gallery", () => {
  it.each([
    "bars",
    "line",
    "donut",
    "stacked",
    "funnel",
    "scatter",
    "table",
    "kpi",
  ] as const)("drills into a %s widget", (kind) => {
    const onSelect = vi.fn();
    const { container } = render(
      <DashboardVisual
        widget={{ ...widget, kind }}
        rows={[
          { region: "Norte", amount: 30, units: 2 },
          { region: "Sur", amount: 20, units: 1 },
        ]}
        onSelect={onSelect}
      />,
    );
    const control = container.querySelector("button,[role=button]");
    expect(control).toBeTruthy();
    fireEvent.click(control!);
    expect(onSelect).toHaveBeenCalledWith(kind === "kpi" ? "" : "Norte");
  });
  it("compares contiguous months in chronological order and never divides by zero", () => {
    const { rerender } = render(
      <DashboardVisual
        widget={{ ...widget, kind: "line" }}
        rows={[
          { region: "2026-01", amount: 30 },
          { region: "2025-12", amount: 20 },
        ]}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText(/frente a/)).toHaveTextContent("+50");
    rerender(
      <DashboardVisual
        widget={{ ...widget, kind: "line" }}
        rows={[
          { region: "2026-01", amount: 30 },
          { region: "2025-12", amount: 0 },
        ]}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText(/frente a/)).toHaveTextContent("Sin base");
    rerender(
      <DashboardVisual
        widget={{ ...widget, kind: "line" }}
        rows={[
          { region: "2026-01", amount: 30 },
          { region: "2025-11", amount: 20 },
        ]}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByText(/frente a/)).toBeNull();
  });
});
