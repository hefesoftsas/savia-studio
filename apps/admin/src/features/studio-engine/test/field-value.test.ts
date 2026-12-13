import { expect, it } from "vitest";
import { currencyFormat, formatFieldValue } from "../field-value";
it("keeps date-only values on the same calendar day", () => {
  expect(
    formatFieldValue(
      "2026-09-19",
      { type: "DateControl", label: "Day" },
      "en-US",
    ),
  ).toBe("9/19/2026");
});
it("renders option labels, false and zero without treating them as empty", () => {
  expect(formatFieldValue(false, { type: "Toggle", label: "Active" })).toBe(
    "No",
  );
  expect(formatFieldValue(0, { type: "Number", label: "Count" })).toBe("0");
  expect(
    formatFieldValue(["a", "b"], {
      type: "Dropdown",
      label: "Options",
      options: [
        { value: "a", label: "Alpha" },
        { value: "b", label: "Beta" },
      ],
    }),
  ).toBe("Alpha, Beta");
});
it("formats temporal values and missing currency consistently", () => {
  expect(formatFieldValue("09:30", { type: "Time", label: "Time" })).toBe(
    "09:30",
  );
  expect(formatFieldValue(null, { type: "Currency", label: "Cost" })).toBe("—");
  const value = "2026-09-19T14:30:00Z";
  expect(
    formatFieldValue(value, { type: "DateTime", label: "Start" }, "en-US"),
  ).toBe(
    new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value)),
  );
});
it("formats numbers and booleans in the selected locale without translating user options", () => {
  const numeric = { type: "Number", label: "Count" };
  expect(formatFieldValue(1234.5, numeric, "en-US")).toBe("1,234.5");
  expect(formatFieldValue(1234.5, numeric, "pt-BR")).toBe("1.234,5");
  expect(
    formatFieldValue(true, { type: "Toggle", label: "Active" }, "en-US"),
  ).toBe("Yes");
  expect(
    formatFieldValue(false, { type: "Toggle", label: "Active" }, "pt-BR"),
  ).toBe("Não");
  expect(
    formatFieldValue(
      "yes",
      {
        type: "Dropdown",
        label: "Option",
        options: [{ value: "yes", label: "Sí" }],
      },
      "en-US",
    ),
  ).toBe("Sí");
});

it("shares formatters only within a batch and keeps currency, precision and locale separate", async () => {
  const cop = currencyFormat("es-CO", "COP", 0);
  expect(currencyFormat("es-CO", "COP", 0)).toBe(cop);
  expect(currencyFormat("es-CO", "USD", 0)).not.toBe(cop);
  expect(currencyFormat("es-CO", "COP", 2)).not.toBe(cop);
  expect(currencyFormat("en-US", "COP", 0)).not.toBe(cop);
  await Promise.resolve();
  expect(currencyFormat("es-CO", "COP", 0)).not.toBe(cop);
});

it("preserves values and options when alternating formats in one render", () => {
  for (const locale of ["es-CO", "en-US", "pt-BR"]) {
    for (const decimals of [0, 2, 1]) {
      const config = { decimals, currency: "USD" };
      for (const n of [0, 10.125, -12000.39]) {
        expect(
          formatFieldValue(
            n,
            { type: "Currency", label: "Amount", config },
            locale,
          ),
        ).toBe(
          new Intl.NumberFormat(locale, {
            style: "currency",
            currency: "USD",
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
          }).format(n),
        );
        expect(
          formatFieldValue(
            n,
            { type: "Percentage", label: "Ratio", config: { decimals } },
            locale,
          ),
        ).toBe(
          new Intl.NumberFormat(locale, {
            style: "percent",
            maximumFractionDigits: decimals,
          }).format(n / 100),
        );
      }
    }
    expect(
      formatFieldValue(
        "raw",
        { type: "Currency", label: "Amount", config: { currency: "invalid" } },
        locale,
      ),
    ).toBe("raw");
    expect(
      formatFieldValue("bad-date", { type: "DateTime", label: "Date" }, locale),
    ).toBe("bad-date");
  }
});
