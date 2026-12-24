import { mockPhoneViewport } from "@/test/phone-viewport";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  AssistantMarkdown,
  AssistantPresentationCard,
  presentationFrom,
} from "./assistant-response-ui";

describe("assistant response UI", () => {
  afterEach(cleanup);

  it("renders a Markdown table as a semantic table", () => {
    render(
      <AssistantMarkdown
        text={"| Proveedor | Oferta |\n| --- | ---: |\n| Savia | 128000 |"}
      />,
    );

    const table = screen.getByRole("table");
    expect(table).toBeVisible();
    expect(table).not.toHaveAttribute("node");
    expect(
      screen.getByRole("columnheader", { name: "Proveedor" }),
    ).toBeVisible();
    expect(screen.getByRole("cell", { name: "128000" })).toBeVisible();
  });

  it("renders a bounded data table returned by the presentation tool", () => {
    const presentation = presentationFrom({
      title: "Ofertas por proveedor",
      visualization: {
        kind: "table",
        columns: ["Proveedor", "Valor"],
        rows: [["Savia", 128000]],
      },
    });

    expect(presentation).not.toBeNull();
    render(<AssistantPresentationCard presentation={presentation!} />);

    expect(
      screen.getByRole("heading", { name: "Ofertas por proveedor" }),
    ).toBeVisible();
    const table = screen.getByRole("table", {
      name: "Ofertas por proveedor",
    });
    expect(table).toBeVisible();
    expect(within(table).getByRole("cell", { name: "Savia" })).toBeVisible();
  });

  it("keeps rich text and the correct column names in each phone result", () => {
    mockPhoneViewport();
    const { container } = render(
      <>
        <AssistantMarkdown
          text={
            "| Account | **Open** orders |\n| --- | ---: |\n| [North](https://example.test) | 4 |\n| South | 0 |"
          }
        />
        <AssistantPresentationCard
          presentation={{
            kind: "table",
            title: "Team results",
            columns: ["Member", "Hours"],
            rows: [
              ["Ada", 0],
              ["Sam", null],
            ],
          }}
        />
      </>,
    );
    const [markdown, results] = within(container).getAllByRole("table");
    expect(markdown).toHaveAttribute("data-stack-on-mobile");
    expect(
      within(markdown).getByRole("link", { name: "North" }),
    ).toHaveAttribute("href", "https://example.test");
    expect(
      within(markdown)
        .getAllByRole("cell")
        .map((cell) => cell.querySelector(".stacked-table-label")?.textContent),
    ).toEqual(["Account", "Open orders", "Account", "Open orders"]);
    expect(results).toHaveAttribute("data-stack-on-mobile");
    expect(
      within(results)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["MemberAda", "Hours0", "MemberSam", "Hours—"]);
  });

  it("renders a labelled line chart from numeric series", () => {
    const presentation = presentationFrom({
      title: "Cotizaciones por día",
      description: "Últimos tres días",
      visualization: {
        kind: "line",
        valueLabel: "Cotizaciones",
        series: [
          { label: "Lun", value: 3 },
          { label: "Mar", value: 7 },
          { label: "Mié", value: 5 },
        ],
      },
    });

    expect(presentation).not.toBeNull();
    render(<AssistantPresentationCard presentation={presentation!} />);

    expect(
      screen.getByRole("img", {
        name: "Cotizaciones por día. Cotizaciones: Lun 3, Mar 7, Mié 5.",
      }),
    ).toBeVisible();
    expect(screen.getByText("Últimos tres días")).toBeVisible();
  });

  it("keeps the zero baseline inside a bar chart with only negative values", () => {
    const presentation = presentationFrom({
      title: "Variación diaria",
      visualization: {
        kind: "bar",
        valueLabel: "Variación",
        series: [
          { label: "Lun", value: -5 },
          { label: "Mar", value: -3 },
        ],
      },
    });

    render(<AssistantPresentationCard presentation={presentation!} />);

    const chart = screen.getByRole("img", { name: /Variación diaria/ });
    const baseline = chart.querySelector("line");
    expect(baseline).not.toBeNull();
    expect(Number(baseline?.getAttribute("y1"))).toBeGreaterThanOrEqual(0);
    expect(Number(baseline?.getAttribute("y1"))).toBeLessThanOrEqual(144);
  });

  it.each(["line", "bar"] as const)(
    "shows readable labels and values for a phone %s chart",
    (kind) => {
      mockPhoneViewport();
      render(
        <AssistantPresentationCard
          presentation={{
            kind,
            title: "Change by region",
            valueLabel: "Change in reservations",
            series: [
              { label: "Northern district", value: -12 },
              { label: "Southern district", value: 0 },
              { label: "Eastern district", value: 25 },
            ],
          }}
        />,
      );
      const graphic = screen.getByRole("figure", { name: "Change by region" });
      expect(graphic.querySelector("text")).toBeNull();
      expect(screen.getByText("Change in reservations")).toBeVisible();
      expect(
        screen.getByText("Northern district").nextElementSibling,
      ).toHaveTextContent("-12");
      expect(
        screen.getByText("Southern district").nextElementSibling,
      ).toHaveTextContent("0");
      expect(
        screen.getByText("Eastern district").nextElementSibling,
      ).toHaveTextContent("25");
      if (kind === "bar") {
        const bars = graphic.querySelectorAll("rect");
        expect(bars).toHaveLength(3);
        const [negative, zero, positive] = Array.from(bars, (bar) => ({
          x: Number(bar.getAttribute("x")),
          width: Number(bar.getAttribute("width")),
        }));
        expect(negative.x).toBe(0);
        expect(negative.width).toBeGreaterThan(0);
        expect(negative.width).toBeCloseTo(zero.x);
        expect(zero.width).toBe(0);
        expect(positive.x).toBeCloseTo(zero.x);
        expect(positive.x + positive.width).toBeCloseTo(100);
      } else {
        expect(graphic.querySelectorAll("circle")).toHaveLength(3);
      }
    },
  );

  it("does not render malformed presentation data", () => {
    expect(
      presentationFrom({
        title: "Datos no válidos",
        visualization: {
          kind: "table",
          columns: ["A"],
          rows: [["valor", "columna adicional"]],
        },
      }),
    ).toBeNull();
  });
});
