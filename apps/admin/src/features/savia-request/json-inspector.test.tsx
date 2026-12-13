import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { JsonInspector } from "./json-inspector";
afterEach(cleanup);
it("pages through raw JSON and search matches without modifying the source", () => {
  const data = Array.from({ length: 222 }, (_, i) => "sample-" + i);
  render(<JsonInspector label="Details" value={data} />);
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  click("Details");
  click("Ver texto");
  expect(screen.getByText("1–100 de 224")).toBeVisible();
  click("Siguiente");
  expect(screen.getByText("101–200 de 224")).toBeVisible();
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "sample-" },
  });
  expect(screen.getByText("1–100 de 222")).toBeVisible();
  expect(screen.queryByText(/sample-221/)).toBeNull();
  click("Siguiente");
  click("Siguiente");
  expect(screen.getByText(/sample-221/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Siguiente" })).toBeDisabled();
});
