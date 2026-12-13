import { afterEach, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StepDebugger } from "./step-debugger";
import type { RequestFlow } from "./types";
afterEach(cleanup);
const flow = {
  id: "orders",
  steps: [
    { id: "one", name: "Read" },
    { id: "two", name: "Verify" },
  ],
} as RequestFlow;
const first = {
  stepId: "one",
  status: "success",
  durationMs: 13,
  producedVariables: ["order"],
};
it("requires an explicit advance and stops after a failing step", async () => {
  const debug = vi
    .fn()
    .mockResolvedValueOnce({ status: "success", steps: [first] })
    .mockResolvedValueOnce({
      status: "failed",
      steps: [
        first,
        {
          stepId: "two",
          usedVariables: ["order"],
          status: "failed",
          httpStatus: 409,
          durationMs: 8,
        },
      ],
    });
  render(
    <StepDebugger
      api={{ debug }}
      flow={flow}
      input={() => ({ city: "test" })}
      inputText="fixture"
      environment="test"
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByText("Depurar paso a paso"));
  expect(debug).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Simular paso 1 de 2"));
  expect(await screen.findByText("Salidas: order")).toBeVisible();
  expect(debug).toHaveBeenCalledWith(
    "orders",
    1,
    { city: "test" },
    "test",
    expect.any(AbortSignal),
  );
  fireEvent.click(screen.getByText("Simular paso 2 de 2"));
  expect(await screen.findByText("Entradas: order")).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("detenida");
  fireEvent.click(screen.getByText("Reiniciar depuración"));
  expect(screen.queryByText("Salidas: order")).toBeNull();
});
it("aborts pending simulations when the input changes", () => {
  const debug = vi.fn((..._args: unknown[]) => new Promise<never>(() => {}));
  const view = (inputText: string) => (
    <StepDebugger
      api={{ debug }}
      flow={flow}
      input={() => ({})}
      inputText={inputText}
      environment={undefined}
      disabled={false}
    />
  );
  const { rerender } = render(view("before"));
  fireEvent.click(screen.getByText("Depurar paso a paso"));
  fireEvent.click(screen.getByText("Simular paso 1 de 2"));
  const signal = debug.mock.calls[0];
  rerender(view("after"));
  expect((signal[4] as AbortSignal).aborted).toBe(true);
  expect(screen.getByText("Simular paso 1 de 2")).toBeEnabled();
});
it("can run a mock-only scenario through a selected breakpoint", async () => {
  const debug = vi.fn().mockResolvedValue({
    status: "success",
    complete: true,
    steps: [
      first,
      {
        stepId: "two",
        status: "success",
        durationMs: 6,
        producedVariables: ["receipt"],
        inspectedVariables: ["receipt"],
      },
    ],
  });
  render(
    <StepDebugger
      api={{ debug }}
      flow={flow}
      input={() => ({})}
      inputText="fixture"
      environment="test"
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByText("Depurar paso a paso"));
  fireEvent.click(screen.getByLabelText("2. Verify"));
  fireEvent.click(
    screen.getByRole("button", {
      name: "Simular hasta punto de interrupción 2",
    }),
  );
  fireEvent.click(await screen.findByText("Inspeccionar salidas mapeadas"));
  expect(screen.getByText("Valor protegido")).toBeVisible();
  expect(debug).toHaveBeenCalledWith(
    "orders",
    2,
    {},
    "test",
    expect.any(AbortSignal),
  );
  fireEvent.click(screen.getByRole("button", { name: "Reiniciar depuración" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Simular escenario completo" }),
  );
  expect(debug).toHaveBeenCalledTimes(2);
  expect(debug.mock.calls[1][1]).toBe(flow.steps.length);
});
