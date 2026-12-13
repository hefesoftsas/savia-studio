import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { JsonDiff } from "./json-diff";

afterEach(cleanup);

describe("JsonDiff", () => {
  it("shows changed, added, and removed paths", () => {
    render(
      <JsonDiff
        before={{ user: { name: "Ana", age: 30 }, items: ["old"] }}
        after={{
          user: { name: "Ana María", active: true },
          items: ["new", "extra"],
        }}
      />,
    );

    expect(screen.getByText("5 cambios")).toBeVisible();
    expect(
      screen.getByRole("row", { name: /\$\.user\.name/ }),
    ).toHaveTextContent("Ana María");
    expect(
      screen.getByRole("row", { name: /\$\.user\.age/ }),
    ).toHaveTextContent("eliminado");
    expect(
      screen.getByRole("row", { name: /\$\.items\[1\]/ }),
    ).toHaveTextContent("extra");
  });

  it("identifies equal JSON values regardless of object key order", () => {
    render(<JsonDiff before={{ a: 1, b: 2 }} after={{ b: 2, a: 1 }} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Los valores JSON son iguales",
    );
  });

  it("shows an explicit empty state when path search has no matches", () => {
    render(<JsonDiff before={{ first: 1 }} after={{ first: 2 }} />);
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Buscar ruta JSON" }),
      {
        target: { value: "missing" },
      },
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "No hay cambios que coincidan con estos filtros.",
    );
  });
});

it("paginates large comparisons and escapes keys containing dots", () => {
  render(
    <JsonDiff
      before={{ "a.b": [] }}
      after={{ "a.b": Array.from({ length: 101 }, (_, index) => index) }}
    />,
  );
  expect(screen.getByText("101 cambios")).toBeVisible();
  expect(screen.getByText('$["a.b"][0]')).toBeVisible();
  expect(screen.queryByText('$["a.b"][100]')).toBeNull();
});
it("flags removed fields and type drift without treating list length or value edits as contract changes", () => {
  render(
    <JsonDiff
      checkContract
      before={{ id: 1, old: true, list: [1, 2], name: "a" }}
      after={{ id: "1", list: [1], name: "b", extra: true }}
    />,
  );
  expect(
    screen.getByText("Posibles incompatibilidades de contrato (2)"),
  ).toBeVisible();
  expect(screen.getByText(/number → string/)).toBeVisible();
  expect(screen.getByText(/Campo retirado/)).toBeVisible();
});
