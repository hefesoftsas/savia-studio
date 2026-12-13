import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { exampleSequence, FirstIntegration } from "./first-integration";

afterEach(cleanup);

it("keeps the guided default as a two-step fictitious example", () => {
  const onConfirm = vi.fn();
  render(<FirstIntegration disabled={false} onConfirm={onConfirm} />);
  fireEvent.click(screen.getByText("Mi primera integración"));
  fireEvent.click(screen.getAllByText("Siguiente paso")[0]);
  fireEvent.click(screen.getAllByText("Siguiente paso")[0]);
  expect(
    screen.getByText(/ambos pasos usan respuestas ficticias/i),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Añadir ejemplo al borrador" }),
  );
  expect(onConfirm).toHaveBeenCalledOnce();
  expect(onConfirm.mock.calls[0][0]).toMatchObject([
    { name: "Consultar pedido", method: "GET" },
    { name: "Comprobar estado", method: "GET" },
  ]);
  expect(exampleSequence()).toHaveLength(2);
});
