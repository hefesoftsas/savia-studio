import { afterEach, it, expect, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { RequestFlow } from "./types";
import { RequestLab } from "./request-lab";
import { SimulatedAssistant, proposeSequence } from "./simulated-assistant";
import { arrangeGraph } from "./integration-graph-map";
import { JsonDiff } from "./json-diff";
import { FlowTabs } from "./flow-tabs";
import type { SaviaRequestApi } from "./savia-request-api";

afterEach(cleanup);
const flow = {
  id: "a",
  name: "Orders",
  steps: [{ id: "s", name: "Select" }],
  variables: [],
  input: { demoId: "reserved" },
} as unknown as RequestFlow;
it("uses a bounded series with a final control and distinguishes unreachable failures", async () => {
  const scenario = vi.fn<SaviaRequestApi["scenario"]>(
    async (_, __, ___, option) => {
      const success = option.status === "baseline";
      return {
        status: success ? "success" : "failed",
        steps: [
          {
            stepId: "s",
            durationMs: 10,
            scenarioApplied: option.status !== 401,
            status: success ? "success" : "failed",
            httpStatus:
              typeof option.status === "number" ? option.status : undefined,
          },
        ],
      };
    },
  );
  render(
    <RequestLab
      api={{ scenario }}
      flow={flow}
      inputText="{}"
      initialIndex={0}
      input={() => ({})}
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByText("Laboratorio de API"));
  fireEvent.click(screen.getByText("Ejecutar 8 pruebas"));
  expect(await screen.findByText("7 de 8 pruebas correctas")).toBeVisible();
  expect(scenario.mock.calls.map((call) => call[3].status)).toEqual([
    "baseline",
    401,
    403,
    404,
    429,
    500,
    "timeout",
    "baseline",
  ]);
  expect(screen.getByText(/No se alcanzó/)).toBeVisible();
  fireEvent.click(screen.getByText("Limpiar resultados"));
  expect(screen.queryByText(/No se alcanzó/)).toBeNull();
  expect(scenario).toHaveBeenCalledTimes(8);
});
it("prevents malformed overrides and cancels the active series", async () => {
  const scenario = vi.fn<SaviaRequestApi["scenario"]>(
    () => new Promise(() => {}),
  );
  render(
    <RequestLab
      api={{ scenario }}
      flow={flow}
      inputText="{}"
      initialIndex={0}
      input={() => ({})}
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByText("Laboratorio de API"));
  fireEvent.change(screen.getByLabelText("Respuesta JSON simulada"), {
    target: { value: "{" },
  });
  fireEvent.click(screen.getByText("Probar escenario"));
  expect(scenario).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Ejecutar 8 pruebas"));
  fireEvent.click(screen.getByText("Cancelar prueba"));
  expect(scenario.mock.calls[0][4].aborted).toBe(true);
});
it("stages a multi-step synthetic plan and invalidates it after edits", () => {
  const apply = vi.fn();
  render(<SimulatedAssistant flow={flow} disabled={false} onApply={apply} />);
  fireEvent.click(screen.getByText(/Diseñar una secuencia/));
  const goal = screen.getByLabelText("Objetivo de la simulación");
  fireEvent.change(goal, { target: { value: "Crear pedido y ver estado" } });
  fireEvent.click(screen.getByText("Preparar secuencia local"));
  expect(screen.getByText("3 pasos en simulación")).toBeVisible();
  expect(apply).not.toHaveBeenCalled();
  fireEvent.change(goal, { target: { value: "Buscar productos" } });
  expect(screen.queryByText("Añadir secuencia al borrador")).toBeNull();
  fireEvent.click(screen.getByText("Preparar secuencia local"));
  fireEvent.click(screen.getByText("Añadir secuencia al borrador"));
  expect(apply.mock.calls[0][0]).toMatchObject([
    { outputs: [{ key: "demoId1" }] },
    { url: "https://example.invalid/products/{{demoId1}}" },
  ]);
});
it("isolates OpenAPI origins and rejects collisions with configured variables", () => {
  const source = JSON.stringify({
    openapi: "3.1.0",
    servers: [{ url: "https://outside.test" }],
    paths: { "/orders/{city}": { get: { responses: { "200": {} } } } },
  });
  const plan = proposeSequence("", source, flow);
  expect(plan.steps[0].url).toBe("https://example.invalid/orders/{{city}}");
  expect(plan.inputs).toEqual(["city"]);
  expect(() =>
    proposeSequence("", source, {
      ...flow,
      variables: [{ key: "city", secret: true, value: "" }],
    }),
  ).toThrow(/coincide/);
});
it("keeps branches on one row and places a join below both", () => {
  const request = { kind: "request", flowId: "a", label: "X" } as const;
  const p = arrangeGraph([
    {
      kind: "condition",
      id: "if",
      label: "?",
      left: "trigger.a",
      right: "b",
      operator: "eq",
      next: "a",
      otherwise: "b",
    },
    { ...request, id: "join" },
    { ...request, id: "a", next: "join" },
    { ...request, id: "b", next: "join" },
  ]);
  expect(p.a.y).toBe(p.b.y);
  expect(p.a.x).not.toBe(p.b.x);
  expect(p.join.y).toBeGreaterThan(p.a.y);
});
it("combines path and change filters", () => {
  render(<JsonDiff before={{ a: 0, b: 1 }} after={{ a: 1, c: 2 }} />);
  fireEvent.change(screen.getByLabelText("Filtrar cambios JSON"), {
    target: { value: "removed" },
  });
  expect(screen.getByText("$.b")).toBeVisible();
  expect(screen.queryByText("$.a")).toBeNull();
  fireEvent.change(screen.getByLabelText("Buscar ruta JSON"), {
    target: { value: "a" },
  });
  expect(
    screen.getByText("No hay cambios que coincidan con estos filtros."),
  ).toBeVisible();
  expect(screen.queryByRole("table")).toBeNull();
  fireEvent.click(screen.getByText("Limpiar filtros"));
  expect(screen.getByText("$.a")).toBeVisible();
  expect(screen.getByText("$.b")).toBeVisible();
  expect(screen.getByText("$.c")).toBeVisible();
});
it("moves focus between open tabs without loading a draft until activation", async () => {
  const select = vi.fn();
  const api = {
    readPrivate: async () => ({
      tabs: { b: 2 },
      favorites: [],
      recent: [],
      compact: false,
    }),
    writePrivate: vi.fn(),
  } as unknown as SaviaRequestApi;
  render(
    <FlowTabs
      api={api}
      flow={flow}
      flows={[flow, { ...flow, id: "b", name: "Other" }]}
      stepIndex={0}
      compact={false}
      setCompact={() => {}}
      working={false}
      select={select}
      onClose={() => {}}
    />,
  );
  const other = await screen.findByLabelText("Abrir pestaña Other");
  fireEvent.keyDown(screen.getByLabelText("Abrir pestaña Orders"), {
    key: "ArrowRight",
  });
  expect(other).toHaveFocus();
  expect(select).not.toHaveBeenCalled();
  fireEvent.click(other);
  expect(select).toHaveBeenCalledWith("b", 2);
});

it("keeps drafts separate and applies only the selected source", () => {
  const apply = vi.fn();
  render(<SimulatedAssistant flow={flow} disabled={false} onApply={apply} />);
  fireEvent.click(screen.getByText(/Diseñar una secuencia/));
  fireEvent.click(screen.getByText("Buscar clientes"));
  fireEvent.click(screen.getByText("OpenAPI"));
  expect(screen.getByText("Preparar secuencia local")).toBeDisabled();
  const source = JSON.stringify({
    openapi: "3.1.0",
    servers: [{ url: "https://outside.test" }],
    paths: { "/orders": { get: { responses: { "200": {} } } } },
  });
  fireEvent.change(screen.getByLabelText(/OpenAPI de prueba/), {
    target: { value: source },
  });
  fireEvent.click(screen.getByText("Preparar secuencia local"));
  expect(screen.getByText("1 paso en simulación")).toBeVisible();
  fireEvent.click(screen.getByText("Objetivo"));
  expect(screen.queryByText("Añadir secuencia al borrador")).toBeNull();
  expect(screen.getByLabelText("Objetivo de la simulación")).toHaveValue(
    "Buscar clientes",
  );
  fireEvent.click(screen.getByText("Preparar secuencia local"));
  fireEvent.click(screen.getByText("Añadir secuencia al borrador"));
  expect(apply).toHaveBeenCalledTimes(1);
  expect(apply.mock.calls[0][0][0].url).toBe(
    "https://example.invalid/customers",
  );
});

it("invalidates an in-flight series when the operation input changes", async () => {
  const scenario = vi.fn<SaviaRequestApi["scenario"]>(
    () => new Promise(() => {}),
  );
  const props = {
    flow,
    initialIndex: 0,
    disabled: false,
    api: { scenario },
    input: () => ({}),
  };
  const { rerender } = render(<RequestLab {...props} inputText="{}" />);
  fireEvent.click(screen.getByText("Laboratorio de API"));
  fireEvent.click(screen.getByText("Ejecutar 8 pruebas"));
  const signal = scenario.mock.calls[0][4];
  rerender(<RequestLab {...props} inputText='{"updated":1}' />);
  expect(signal.aborted).toBe(true);
  expect(screen.getByText("Probar escenario")).toBeEnabled();
  expect(screen.queryByText("Cancelar prueba")).toBeNull();
});
