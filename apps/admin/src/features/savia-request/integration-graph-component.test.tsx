import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiClient } from "@/api/api-client";
import { IntegrationGraph } from "./integration-graph";
import type { FlowSummary, RequestFlow } from "./types";

const { chat } = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock("@/features/pages/selection-ai-request", () => ({
  requestSelectionAI: chat,
}));
vi.mock("@/features/assistant/assistant-context", () => ({
  useAppServices: () => ({ apiClient: {} }),
}));

const flow: RequestFlow = {
  id: "quote-service",
  name: "Cotizar",
  description: "",
  input: { query: "" },
  variables: [],
  versions: [{ id: "version-published", created_at: "2026-01-01" }],
  steps: [],
};
const flows: FlowSummary[] = [
  flow,
  { ...flow, id: "status-service", name: "Consultar estado" },
];
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderGraph(apiClient: ApiClient) {
  render(
    <IntegrationGraph
      flow={flow}
      flows={flows}
      run={null}
      tenant="tenant:101"
      working={false}
      apiClient={apiClient}
    />,
  );
}

describe("IntegrationGraph", () => {
  it("reviews an AI proposal and saves a pinned native draft without publishing", async () => {
    chat.mockResolvedValue(
      JSON.stringify({
        nodes: [
          {
            id: "check_status",
            kind: "condition",
            label: "¿Está listo?",
            left: "trigger.status",
            operator: "eq",
            right: "ok",
            next: "quote",
            otherwise: "status",
          },
          {
            id: "quote",
            kind: "request",
            flowId: "quote-service",
            label: "Cotizar",
          },
          {
            id: "status",
            kind: "request",
            flowId: "status-service",
            label: "Consultar estado",
          },
        ],
      }),
    );
    const apiClient = {
      get: vi.fn(async () => ({
        actions: flows.map((f) => ({
          flowId: f.id,
          versionId: "version-published",
          inputs: ["query"],
        })),
      })),
      post: vi.fn(async () => ({ data: { id: "graph-draft" } })),
    } as unknown as ApiClient;
    renderGraph(apiClient);
    fireEvent.change(screen.getByLabelText("¿Qué debe hacer la integración?"), {
      target: { value: "cotizar y revisar estado token=private-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proponer gráfico" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Aplicar al lienzo" }),
    );
    await waitFor(() =>
      expect(screen.getByText(/Propuesta recibida/)).toBeInTheDocument(),
    );
    expect(chat.mock.calls[0]?.[1].text).not.toContain("private-123");
    expect(chat.mock.calls[0]?.[1].text).toContain("cotizar y revisar estado");
    expect(
      screen.getByRole("list", { name: "Nodos del workflow" }),
    ).toHaveTextContent("Consultar estado");
    expect(
      screen.getByRole("button", { name: "Añadir solicitud" }),
    ).toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Guardar borrador en Studio" }),
    );
    await waitFor(() =>
      expect(
        screen.getByText(/Borrador guardado en Savia Studio/),
      ).toHaveTextContent("graph-draft"),
    );
    expect(
      screen.getByRole("link", { name: /Abrir el borrador/ }),
    ).toHaveAttribute(
      "href",
      "#/savia-flows?tenantId=101&workflowId=graph-draft",
    );
    expect(
      screen.getByRole("button", { name: "Añadir solicitud" }),
    ).toBeDisabled();
    expect(apiClient.post).toHaveBeenCalledWith(
      "/v1/studio/101/api/workflows",
      expect.objectContaining({
        definition: expect.objectContaining({
          nodes: expect.arrayContaining([
            expect.objectContaining({
              type: "condition",
              next: "quote",
              otherwise: "status",
            }),
            expect.objectContaining({
              type: "savia_request",
              flowId: "quote-service",
              versionId: "version-published",
            }),
            expect.objectContaining({
              type: "savia_request",
              flowId: "status-service",
              versionId: "version-published",
            }),
          ]),
        }),
      }),
    );
    expect(screen.getByText("query ← trigger.quote_1")).toBeInTheDocument();
    expect(screen.getByText("query ← trigger.status_1")).toBeInTheDocument();
    expect(
      vi
        .mocked(apiClient.post)
        .mock.calls.some(([path]) => String(path).includes("publish")),
    ).toBe(false);
  });

  it("rejects malformed AI output and never saves it", async () => {
    chat.mockResolvedValue('{"nodes":[]}');
    const apiClient = { get: vi.fn(), post: vi.fn() } as unknown as ApiClient;
    renderGraph(apiClient);
    fireEvent.change(screen.getByLabelText("¿Qué debe hacer la integración?"), {
      target: { value: "revisar" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proponer gráfico" }));
    await waitFor(() =>
      expect(screen.getByText(/entre 1 y 20 nodos/)).toBeInTheDocument(),
    );
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("provides a zoomable canvas and keyboard-accessible node inspector", async () => {
    renderGraph({ get: vi.fn(), post: vi.fn() } as unknown as ApiClient);
    fireEvent.click(screen.getByRole("button", { name: "Añadir solicitud" }));
    expect(
      screen.getByRole("region", { name: "Mapa de rutas" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Acercar mapa" }));
    expect(screen.getByText("110%")).toBeInTheDocument();
    const first = within(
      screen.getByRole("list", { name: "Nodos del workflow" }),
    ).getByRole("button", {
      name: "Seleccionar paso 1: Cotizar",
    });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(screen.getByLabelText("Nombre del paso 2")).toHaveValue(
      "Nueva solicitud",
    );
    expect(screen.getByLabelText("Nombre del paso 2")).toHaveFocus();
    expect(
      screen.getByRole("region", { name: "Minimapa" }),
    ).toBeInTheDocument();
  });

  it("allows structural edits and successive proposals to be undone", async () => {
    chat
      .mockResolvedValueOnce(
        JSON.stringify({
          nodes: [
            {
              id: "first",
              kind: "request",
              flowId: flow.id,
              label: "First",
              next: "second",
            },
            {
              id: "second",
              kind: "request",
              flowId: "status-service",
              label: "Second",
            },
          ],
        }),
      )
      .mockResolvedValueOnce('["quote-service"]');
    renderGraph({ get: vi.fn(), post: vi.fn() } as unknown as ApiClient);
    fireEvent.change(screen.getByLabelText("¿Qué debe hacer la integración?"), {
      target: { value: "crear dos pasos" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proponer gráfico" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Aplicar al lienzo" }),
    );
    await screen.findByRole("button", { name: "Deshacer cambio" });
    expect(chat.mock.calls[0]?.[1].text).toContain('"currentGraph"');
    fireEvent.change(screen.getByLabelText("Nombre del paso 1"), {
      target: { value: "Paso editado" },
    });
    expect(screen.getByLabelText("Nombre del paso 1")).toHaveValue(
      "Paso editado",
    );
    fireEvent.click(screen.getByRole("button", { name: "Añadir condición" }));
    expect(
      screen.getByRole("list", { name: "Nodos del workflow" }),
    ).toHaveTextContent("condition_1");
    fireEvent.change(screen.getByLabelText("¿Qué debe hacer la integración?"), {
      target: { value: "simplifica el flujo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proponer gráfico" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Aplicar al lienzo" }),
    );
    await waitFor(() => expect(chat).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(chat.mock.calls[1]?.[1].text).toContain("condition_1"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Deshacer cambio" }));
    expect(screen.getByLabelText("Nombre del paso 1")).toHaveValue(
      "Paso editado",
    );
    expect(
      screen.getByRole("list", { name: "Nodos del workflow" }),
    ).toHaveTextContent("Second");
  });

  it("saves a reordered linear path in its new execution order", async () => {
    const apiClient = {
      get: vi.fn(async () => ({
        actions: flows.map((item) => ({
          flowId: item.id,
          versionId: "version-published",
          inputs: ["query"],
        })),
      })),
      post: vi.fn(async () => ({ data: { id: "reordered-draft" } })),
    } as unknown as ApiClient;
    renderGraph(apiClient);
    fireEvent.click(screen.getByRole("button", { name: "Añadir solicitud" }));
    fireEvent.click(screen.getByRole("button", { name: "Subir paso 2" }));
    expect(screen.getByLabelText("Solicitud del paso 1")).toHaveValue(flow.id);
    fireEvent.click(
      screen.getByRole("button", { name: "Guardar borrador en Studio" }),
    );
    await screen.findByRole("link", { name: /Abrir el borrador/ });
    const body = vi.mocked(apiClient.post).mock.calls[0]?.[1] as {
      definition: { nodes: Array<{ id: string; next?: string }> };
    };
    expect(body.definition.nodes.map((node) => node.id)).toEqual([
      "request_2",
      "request_1",
    ]);
    expect(body.definition.nodes[0]?.next).toBe("request_1");
  });

  it("reconnects a linear path when deleting its middle step", () => {
    renderGraph({ get: vi.fn(), post: vi.fn() } as unknown as ApiClient);
    fireEvent.click(screen.getByRole("button", { name: "Añadir solicitud" }));
    fireEvent.click(screen.getByRole("button", { name: "Añadir solicitud" }));
    fireEvent.click(
      within(
        screen.getByRole("list", { name: "Nodos del workflow" }),
      ).getByRole("button", { name: "Seleccionar paso 2: Cotizar" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Eliminar paso 2" }));
    expect(screen.getByLabelText("Siguiente del paso 1")).toHaveValue(
      "request_3",
    );
    expect(
      screen.getByRole("list", { name: "Nodos del workflow" }),
    ).toHaveTextContent("request_3");
  });

  it("undoes and redoes node edits and route connections", () => {
    renderGraph({ get: vi.fn(), post: vi.fn() } as unknown as ApiClient);
    fireEvent.click(screen.getByRole("button", { name: "Añadir solicitud" }));
    const name = screen.getByLabelText("Nombre del paso 2");
    fireEvent.change(name, { target: { value: "Segundo" } });
    fireEvent.click(screen.getByRole("button", { name: "Deshacer cambio" }));
    expect(screen.getByLabelText("Nombre del paso 2")).toHaveValue(
      "Nueva solicitud",
    );
    fireEvent.click(screen.getByRole("button", { name: "Rehacer" }));
    expect(screen.getByLabelText("Nombre del paso 2")).toHaveValue("Segundo");

    fireEvent.change(screen.getByLabelText("Siguiente del paso 2"), {
      target: { value: "request_1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Deshacer cambio" }));
    expect(screen.getByLabelText("Siguiente del paso 2")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Rehacer" }));
    expect(screen.getByLabelText("Siguiente del paso 2")).toHaveValue(
      "request_1",
    );
    fireEvent.click(screen.getByRole("button", { name: "Deshacer cambio" }));
    fireEvent.change(screen.getByLabelText("Nombre del paso 2"), {
      target: { value: "Otro" },
    });
    expect(screen.getByRole("button", { name: "Rehacer" })).toBeDisabled();
  });
});

it("does not create a draft if the editor closes during catalog resolution", async () => {
  let finish!: (value: unknown) => void;
  const catalog = new Promise((resolve) => {
    finish = resolve;
  });
  const get = vi.fn(() => catalog);
  const post = vi.fn();
  renderGraph({ get, post } as unknown as ApiClient);
  fireEvent.click(
    screen.getByRole("button", { name: "Guardar borrador en Studio" }),
  );
  expect(get).toHaveBeenCalledOnce();
  cleanup();
  finish({
    actions: [
      { flowId: flow.id, versionId: "version-published", inputs: ["query"] },
    ],
  });
  await catalog;
  expect(post).not.toHaveBeenCalled();
});

it("jumps from the graph map to the predicate and retains its local literal across a refinement", async () => {
  renderGraph({ get: vi.fn(), post: vi.fn() } as unknown as ApiClient);
  fireEvent.click(screen.getByRole("button", { name: "Añadir condición" }));
  fireEvent.click(screen.getByRole("button", { name: /Ir al paso 2/ }));
  await waitFor(() =>
    expect(screen.getByLabelText("Nombre del paso 2")).toHaveFocus(),
  );
  fireEvent.change(screen.getByLabelText("Valor del paso 2"), {
    target: { value: "sensitive-example" },
  });
  chat.mockResolvedValueOnce(
    JSON.stringify({
      nodes: [
        {
          id: "request_1",
          kind: "request",
          label: "Edited",
          flowId: flow.id,
          next: "condition_1",
        },
        {
          id: "condition_1",
          kind: "condition",
          label: "Check",
          left: "trigger.id",
          operator: "eq",
          right: "__KEEP__",
        },
      ],
    }),
  );
  fireEvent.change(screen.getByLabelText("¿Qué debe hacer la integración?"), {
    target: { value: "Rename the request" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Proponer gráfico" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Aplicar al lienzo" }),
  );
  await screen.findByRole("button", { name: "Deshacer cambio" });
  expect(chat.mock.calls[0][1].text).not.toContain("sensitive-example");
  expect(screen.getByLabelText("Nombre del paso 1")).toHaveValue("Edited");
  fireEvent.click(
    within(screen.getByRole("list", { name: "Nodos del workflow" })).getByRole(
      "button",
      { name: "Seleccionar paso 2: Check" },
    ),
  );
  expect(screen.getByLabelText("Valor del paso 2")).toHaveValue(
    "sensitive-example",
  );
});
it("keeps AI changes staged, checks pinned versions without writing a draft and resubmits only normalized errors", async () => {
  chat
    .mockResolvedValueOnce('["quote-service","status-service"]')
    .mockResolvedValueOnce('["quote-service"]');
  const post = vi
    .fn()
    .mockResolvedValueOnce({ success: true, steps: 1 })
    .mockResolvedValueOnce({
      success: false,
      httpStatus: 422,
      private: "sensitive-output",
    });
  const get = vi.fn(async () => ({
    actions: flows.map((f) => ({ flowId: f.id, versionId: "v1", inputs: [] })),
  }));
  renderGraph({ get, post } as unknown as ApiClient);
  fireEvent.change(screen.getByLabelText("¿Qué debe hacer la integración?"), {
    target: { value: "probar" },
  });
  fireEvent.click(screen.getByText("Proponer gráfico"));
  await screen.findByText("Aplicar al lienzo");
  expect(screen.queryByLabelText("Mapa de rutas")).toBeNull();
  expect(screen.getByText("Guardar borrador en Studio")).toBeDisabled();
  fireEvent.click(screen.getByText("Simular integración"));
  await screen.findByText(/Fallida HTTP 422/);
  expect(post.mock.calls.map(([url]) => url)).toEqual(
    flows.map(
      (f) =>
        "/v1/savia-request/api/flows/" +
        f.id +
        "/versions/v1/preview?tenant=tenant%3A101",
    ),
  );
  fireEvent.click(screen.getByText("Proponer corrección"));
  await waitFor(() => expect(chat).toHaveBeenCalledTimes(2));
  expect(chat.mock.calls[1][1].text).toContain("422");
  expect(chat.mock.calls[1][1].text).not.toContain("sensitive-output");
  fireEvent.click(screen.getByText("Descartar propuesta"));
  expect(screen.queryByLabelText("Mapa de rutas")).toBeNull();
});
it("restores the user's private layout and preserves focus while expanding", async () => {
  const request = vi.fn(async () => ({
    value: {
      nodes: [
        {
          id: "one",
          kind: "request",
          flowId: flow.id,
          label: "First",
          next: "two",
        },
        { id: "two", kind: "request", flowId: flow.id, label: "Second" },
      ],
      points: { one: { x: 110, y: 25 }, two: { x: 42, y: 200 } },
    },
  }));
  renderGraph({ request } as unknown as ApiClient);
  fireEvent.click(screen.getByText("Abrir lienzo"));
  await screen.findByText("Lienzo recuperado.");
  fireEvent.click(screen.getByText("Pantalla completa"));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByText("Pantalla completa")).toHaveFocus();
  fireEvent.click(screen.getByText("Guardar lienzo"));
  await screen.findByText(/Lienzo guardado/);
  expect(request).toHaveBeenLastCalledWith(
    "/v1/savia-request/api/workspace/canvas%3Aquote-service?tenant=tenant%3A101",
    expect.objectContaining({
      method: "PUT",
      body: expect.stringContaining('"x":110'),
    }),
  );
});

it("confirms before restoring over an unsaved one-node position change", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const request = vi.fn(async () => ({
    value: {
      nodes: [
        { id: "saved", kind: "request", flowId: flow.id, label: "Saved" },
      ],
      points: { saved: { x: 120, y: 80 } },
    },
  }));
  renderGraph({ request } as unknown as ApiClient);
  fireEvent.click(screen.getByRole("button", { name: "Pantalla completa" }));
  const card = await screen.findByRole("button", {
    name: "Ir al paso 1 · Cotizar",
  });
  fireEvent.keyDown(card, { key: "ArrowRight", shiftKey: true });
  fireEvent.click(screen.getByRole("button", { name: "Abrir lienzo" }));
  expect(confirm).toHaveBeenCalledWith(
    "¿Reemplazar el diseño actual por tu lienzo guardado?",
  );
  await screen.findByText("Lienzo recuperado.");
  expect(screen.getByLabelText("Nombre del paso 1")).toHaveValue("Saved");
});

it("reports edits made while the canvas save was in flight", async () => {
  let finish!: (value: unknown) => void;
  const pendingWrite = new Promise((resolve) => {
    finish = resolve;
  });
  const request = vi.fn(() => pendingWrite);
  renderGraph({ request } as unknown as ApiClient);
  fireEvent.click(screen.getByRole("button", { name: "Guardar lienzo" }));
  fireEvent.change(screen.getByLabelText("Nombre del paso 1"), {
    target: { value: "Edited during save" },
  });
  finish({});
  await screen.findByText(
    "Lienzo guardado. Los cambios hechos durante el guardado todavía no están guardados.",
  );
  expect(screen.getByLabelText("Nombre del paso 1")).toHaveValue(
    "Edited during save",
  );
});
