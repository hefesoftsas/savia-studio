import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { render } from "./locale-test-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Workflows from "../workflows";
import { api } from "../api";
import { setStudioRuntime } from "../runtime";
import { createStudioQueryClient } from "../studio-query-cache";
import { StepEditor, TriggerEditor } from "../workflow-editor";
import { TriggerConditions } from "../workflow-trigger-conditions";
import { makeConfig } from "@savia/studio-shared/metadata";
import {
  workflowDefinitionSchema,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowTriggerCondition,
} from "@savia/studio-shared/workflows";
vi.mock("../api", () => ({ api: vi.fn() }));

it("shows a comparison value only for operators that use it", () => {
  function Editor() {
    const [node, setNode] = React.useState<WorkflowNode>({
      id: "check",
      type: "condition",
      operator: "eq",
      left: { ref: "trigger.id" },
      right: "target",
    });
    return (
      <StepEditor
        node={node}
        definition={{ trigger: { type: "manual" }, nodes: [node] }}
        objects={[]}
        onChange={(patch) =>
          setNode((current) => ({ ...current, ...patch }) as WorkflowNode)
        }
      />
    );
  }
  render(<Editor />);
  const operator = screen.getByLabelText("Operador");
  expect(screen.getByLabelText("Comparar con")).toHaveValue("target");

  fireEvent.change(operator, { target: { value: "empty" } });
  expect(screen.queryByLabelText("Comparar con")).not.toBeInTheDocument();

  fireEvent.change(operator, { target: { value: "eq" } });
  expect(screen.getByLabelText("Comparar con")).toHaveValue("target");
});

it("preserves partial numeric input and only accepts complete numeric filters", () => {
  let saved: WorkflowTriggerCondition[];
  function Editor() {
    const [conditions, setConditions] = React.useState<
      WorkflowTriggerCondition[]
    >([{ field: "amount", operator: "gte", value: 0 }]);
    saved = conditions;
    return (
      <TriggerConditions
        conditions={conditions}
        mode="all"
        fields={[{ name: "amount", label: "Amount" }]}
        onChange={setConditions}
        onModeChange={() => {}}
      />
    );
  }
  render(<Editor />);
  const input = screen.getByLabelText("Valor de condición 1");
  fireEvent.change(input, { target: { value: "-" } });
  expect(input).toHaveValue("-");
  expect(
    workflowDefinitionSchema.safeParse({
      trigger: { type: "created", collection: "requests", conditions: saved! },
      nodes: [{ id: "done", type: "transform", values: {} }],
    }).success,
  ).toBe(false);
  for (const value of ["-1", "-1.", "-1.5"]) {
    fireEvent.change(input, { target: { value } });
    expect(input).toHaveValue(value);
  }
  expect(saved![0].value).toBe(-1.5);
});
it("edits collection filters and clears fields when switching collections", () => {
  let saved: WorkflowDefinition;
  function Editor() {
    const [definition, setDefinition] = React.useState<WorkflowDefinition>({
      trigger: { type: "created", collection: "requests" },
      nodes: [{ id: "done", type: "transform", values: {} }],
    });
    saved = definition;
    return (
      <TriggerEditor
        definition={definition}
        onChange={setDefinition}
        objects={
          [
            {
              name: "requests",
              label: "Requests",
              config: makeConfig({
                status: { type: "Textbox", label: "Status" },
              }),
            },
            {
              name: "others",
              label: "Others",
              config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
            },
          ] as any
        }
      />
    );
  }
  render(<Editor />);
  fireEvent.change(screen.getByLabelText("Disparador"), {
    target: { value: "created_or_updated" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Añadir condición" }));
  fireEvent.change(screen.getByLabelText("Valor de condición 1"), {
    target: { value: "approved" },
  });
  expect(saved!.trigger).toMatchObject({
    type: "created_or_updated",
    conditions: [{ field: "status", operator: "eq", value: "approved" }],
  });
  fireEvent.change(screen.getByLabelText("Colección"), {
    target: { value: "others" },
  });
  expect(saved!.trigger).toMatchObject({
    collection: "others",
    changedFields: [],
    conditions: [],
  });
  fireEvent.change(screen.getByLabelText("Disparador"), {
    target: { value: "deleted" },
  });
  expect(
    screen.queryByLabelText("Campos que deben cambiar"),
  ).not.toBeInTheDocument();
  expect(screen.getByText(/registro eliminado/)).toBeInTheDocument();
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
  setStudioRuntime({ embedded: false });
});
function setup() {
  vi.mocked(api).mockImplementation(async (url, method, data: any) => ({
    data:
      method === "POST" ? { id: "flow", revision: 1, enabled: 0, ...data } : [],
  }));
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );
}
it("creates a general draft, saves it on the backend, and keeps publication explicit", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Nuevo flujo" }));
  fireEvent.change(screen.getByLabelText("Nombre del flujo"), {
    target: { value: "Request review" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/workflows",
      "POST",
      expect.objectContaining({
        name: "Request review",
        definition: expect.objectContaining({ trigger: { type: "manual" } }),
      }),
    ),
  );
  expect(
    vi.mocked(api).mock.calls.some(([url]) => url.includes("publish")),
  ).toBe(false);
});
it("does not poll the workflow inbox while the page is idle", async () => {
  setup();
  await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalled());
  const initialCalls = vi.mocked(api).mock.calls.length;
  vi.useFakeTimers();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(vi.mocked(api)).toHaveBeenCalledTimes(initialCalls);
});
it("keeps a cleared schedule start blank until a valid UTC time is entered", async () => {
  let flow = {
    id: "scheduled",
    name: "Scheduled workflow",
    revision: 1,
    enabled: 0,
    definition: {
      trigger: {
        type: "schedule",
        intervalMinutes: 60,
        startAt: "2032-11-06T01:00:30.000Z",
      },
      nodes: [{ id: "done", type: "transform", values: {} }],
    },
  };
  vi.mocked(api).mockImplementation(async (url, method, body) => {
    if (url === "/workflows/scheduled" && method === "PUT") {
      flow = {
        ...flow,
        ...(body as Pick<typeof flow, "name" | "definition">),
        revision: flow.revision + 1,
      };
      return { data: flow };
    }
    return { data: url === "/workflows" ? [flow] : [] };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /Scheduled workflow/ }),
  );
  const start = screen.getByLabelText("Inicio (UTC)");
  expect(start).toHaveValue("2032-11-06T01:00");
  fireEvent.change(start, { target: { value: "" } });
  expect(start).toHaveValue("");
  const save = screen.getByRole("button", { name: "Guardar borrador" });
  fireEvent.click(save);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Invalid ISO datetime",
  );
  expect(api).not.toHaveBeenCalledWith(
    "/workflows/scheduled",
    "PUT",
    expect.anything(),
  );

  fireEvent.change(start, { target: { value: "2032-11-06T04:25" } });
  fireEvent.click(save);
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/workflows/scheduled",
      "PUT",
      expect.objectContaining({
        definition: expect.objectContaining({
          trigger: {
            type: "schedule",
            intervalMinutes: 60,
            startAt: "2032-11-06T04:25:00.000Z",
          },
        }),
      }),
    ),
  );
});
it("opens an older workflow after retrying its catalog page", async () => {
  const recent = {
    id: "recent",
    name: "Recent workflow",
    revision: 1,
    enabled: 0,
    definition: {
      trigger: { type: "manual" },
      nodes: [{ id: "finish", type: "transform", values: {} }],
    },
  };
  const older = { ...recent, id: "older", name: "Older workflow" };
  const nextCursor = "page+/=";
  let pageRequests = 0;
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/workflows") return { data: [recent], nextCursor };
    if (url === `/workflows?${new URLSearchParams({ cursor: nextCursor })}`) {
      if (++pageRequests === 1)
        throw new Error("Could not load older workflows");
      return { data: [older], nextCursor: null };
    }
    return { data: [] };
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Cargar más flujos" }),
  );
  const catalog = within(
    screen.getByRole("complementary", { name: "Flujos guardados" }),
  );
  await catalog.findByText("Could not load older workflows");
  expect(screen.getByRole("button", { name: /Recent workflow/ })).toBeEnabled();
  fireEvent.click(catalog.getByRole("button", { name: "Reintentar" }));
  fireEvent.click(
    await screen.findByRole("button", { name: /Older workflow/ }),
  );
  expect(screen.getByLabelText("Nombre del flujo")).toHaveValue(
    "Older workflow",
  );
  expect(
    screen.queryByRole("button", { name: "Cargar más flujos" }),
  ).not.toBeInTheDocument();
});
it.each([
  { action: "create", button: "Guardar borrador", revision: 1 },
  { action: "save", button: "Guardar borrador", revision: 2 },
  { action: "publish", button: "Publicar", revision: 1 },
  { action: "disable", button: "Desactivar", revision: 1 },
])(
  "keeps edits made during a workflow $action request",
  async ({ action, button, revision }) => {
    const initial = {
      id: "saved",
      name: "Request review",
      revision: 1,
      enabled: action === "disable" ? 1 : 0,
      published_version: action === "disable" ? "saved:1" : null,
      definition: {
        trigger: { type: "manual" },
        nodes: [{ id: "step_1", type: "transform", values: {} }],
      },
    };
    let persisted = action === "create" ? null : initial;
    const pending = Promise.withResolvers<{ data: typeof initial }>();
    const write = vi.fn().mockImplementationOnce(() => pending.promise);
    vi.mocked(api).mockImplementation(async (url, method, body) => {
      if (method === "POST" || method === "PUT") {
        const first = write();
        if (first) return first;
        persisted = {
          ...persisted!,
          ...(body as Pick<typeof initial, "name" | "definition">),
          revision: revision + 1,
        };
        return { data: persisted };
      }
      if (url === "/workflows") return { data: persisted ? [persisted] : [] };
      return { data: [] };
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Workflows objects={[]} />
      </QueryClientProvider>,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: action === "create" ? "Nuevo flujo" : /Request review/,
      }),
    );
    const name = screen.getByLabelText("Nombre del flujo");
    if (action === "create" || action === "save")
      fireEvent.change(name, { target: { value: "Submitted name" } });
    fireEvent.click(screen.getByRole("button", { name: button }));
    expect(write).toHaveBeenCalledTimes(1);
    fireEvent.change(name, { target: { value: "Still editing" } });
    fireEvent.change(screen.getByLabelText("Etiqueta"), {
      target: { value: "Updated step" },
    });
    persisted = {
      ...initial,
      name:
        action === "create" || action === "save"
          ? "Submitted name"
          : initial.name,
      revision,
      enabled: action === "publish" ? 1 : 0,
      published_version:
        action === "publish" ? "saved:1" : initial.published_version,
    };
    await act(async () => pending.resolve({ data: persisted! }));

    expect(name).toHaveValue("Still editing");
    expect(screen.getByLabelText("Etiqueta")).toHaveValue("Updated step");
    const save = screen.getByRole("button", { name: "Guardar borrador" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    expect(api).toHaveBeenCalledWith("/workflows/saved", "PUT", {
      name: "Still editing",
      revision,
      definition: expect.objectContaining({
        nodes: [expect.objectContaining({ label: "Updated step" })],
      }),
    });
    expect(
      await screen.findByText("Borrador guardado. Publica cuando esté listo."),
    ).toBeInTheDocument();
  },
);
it("applies a late destination response to the current draft revision and step", async () => {
  const receiver = {
    id: "45dc1bf1-3cb9-4e85-9f32-960aecf4dc73",
    name: "Original receiver",
    revision: 1,
    enabled: true,
    url: "https://receiver.example/first",
    authType: "none",
    hasSecret: false,
  };
  const updatedReceiver = {
    ...receiver,
    id: "cad46231-3ef3-4ce2-bf50-62120aa44528",
    name: "New receiver",
    url: "https://receiver.example/next",
  };
  const pending = Promise.withResolvers<{ data: typeof receiver }>();
  let destinations = [receiver];
  let flow = {
    id: "hook-flow",
    name: "Webhook flow",
    revision: 1,
    enabled: 0,
    definition: {
      trigger: { type: "manual" },
      nodes: [
        {
          id: "hook",
          type: "webhook",
          destinationId: receiver.id,
          destinationRevision: receiver.revision,
          values: {},
        },
      ],
    },
  };
  vi.mocked(api).mockImplementation(async (url, method, body) => {
    if (url === "/workflow-webhook-destinations")
      return method === "POST" ? pending.promise : { data: destinations };
    if (url === "/workflows") return { data: [flow] };
    if (url === "/workflows/hook-flow" && method === "PUT") {
      flow = {
        ...flow,
        ...(body as Pick<typeof flow, "name" | "definition">),
        revision: flow.revision + 1,
      };
      return { data: flow };
    }
    return { data: [] };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Webhook flow/ }));
  await screen.findByRole("option", { name: "Original receiver" });
  fireEvent.click(screen.getByRole("button", { name: "Nuevo destino" }));
  fireEvent.change(screen.getByLabelText("Nombre del destino"), {
    target: { value: updatedReceiver.name },
  });
  fireEvent.change(screen.getByLabelText("URL HTTPS"), {
    target: { value: updatedReceiver.url },
  });
  fireEvent.click(screen.getByRole("button", { name: "Guardar destino" }));
  fireEvent.change(screen.getByLabelText("Nombre del flujo"), {
    target: { value: "Renamed workflow" },
  });
  fireEvent.change(screen.getByLabelText("Etiqueta"), {
    target: { value: "Renamed step" },
  });
  const save = screen.getByRole("button", { name: "Guardar borrador" });
  fireEvent.click(save);
  await screen.findByText("Borrador guardado. Publica cuando esté listo.");

  destinations = [receiver, updatedReceiver];
  await act(async () => pending.resolve({ data: updatedReceiver }));
  await waitFor(() =>
    expect(screen.getByLabelText("Destino HTTPS")).toHaveValue(
      updatedReceiver.id,
    ),
  );
  fireEvent.click(save);
  expect(api).toHaveBeenCalledWith(
    "/workflows/hook-flow",
    "PUT",
    expect.objectContaining({
      name: "Renamed workflow",
      revision: 2,
      definition: expect.objectContaining({
        nodes: [
          expect.objectContaining({
            label: "Renamed step",
            destinationId: updatedReceiver.id,
          }),
        ],
      }),
    }),
  );
  await screen.findByText("Borrador guardado. Publica cuando esté listo.");
});
it("removes cached workflow history and execution details after a 403 refresh", async () => {
  const flow = {
    id: "flow-1",
    name: "Protected flow",
    revision: 2,
    enabled: 1,
    published_version: "version-2",
    definition: {
      trigger: { type: "manual" as const },
      nodes: [{ id: "step_1", type: "transform" as const, values: {} }],
    },
  };
  const run = {
    id: "run-1",
    status: "running",
    created_at: "2026-10-09T12:00:00.000Z",
    version_id: "version-2",
    node_id: "step_1",
    jobs: [
      {
        node_id: "step_1",
        type: "transform",
        attempts: 1,
        output: { marker: "private-workflow-output" },
      },
    ],
  };
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/workflow-bundles" || url === "/workflow-inbox")
      return { data: [] };
    if (url === "/workflows") return { data: [flow] };
    if (url === "/workflows/flow-1/executions") return { data: [run] };
    if (url === "/workflow-executions/run-1") return { data: run };
    throw new Error(`Unexpected workflow request: ${url}`);
  });
  const queryClient = createStudioQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );

  fireEvent.click(
    await screen.findByRole("button", { name: /Protected flow/ }),
  );
  fireEvent.click(await screen.findByRole("button", { name: /En ejecución/ }));
  expect(
    await screen.findByText(/private-workflow-output/),
  ).toBeInTheDocument();

  vi.mocked(api).mockImplementation(async (url) => {
    if (url.includes("/executions") || url.startsWith("/workflow-executions/"))
      throw Object.assign(new Error("Workflow access revoked"), {
        status: 403,
      });
    if (url === "/workflow-bundles" || url === "/workflow-inbox")
      return { data: [] };
    if (url === "/workflows") return { data: [flow] };
    throw new Error(`Unexpected workflow request: ${url}`);
  });

  void queryClient.invalidateQueries({ queryKey: ["workflow-history"] });
  await waitFor(() =>
    expect(
      queryClient.getQueryCache().findAll({ queryKey: ["workflow-history"] })[0]
        ?.state.data,
    ).toBeUndefined(),
  );
  void queryClient.invalidateQueries({ queryKey: ["workflow-execution"] });
  await waitFor(() =>
    expect(
      queryClient
        .getQueryCache()
        .findAll({ queryKey: ["workflow-execution"] })[0]?.state.data,
    ).toBeUndefined(),
  );
  expect(screen.queryByText(/private-workflow-output/)).not.toBeInTheDocument();
});
it("shows invalid configuration without sending it to the API", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Nuevo flujo" }));
  fireEvent.change(screen.getByLabelText("Nombre del flujo"), {
    target: { value: "" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Revisa");
  expect(
    vi.mocked(api).mock.calls.some(([, method]) => method === "POST"),
  ).toBe(false);
});
it("saves selected variables as typed references rather than interpolated strings", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Nuevo flujo" }));
  fireEvent.click(screen.getByRole("button", { name: "Añadir valor" }));
  fireEvent.change(screen.getByLabelText("Tipo de Valor 1"), {
    target: { value: "ref" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/workflows",
      "POST",
      expect.objectContaining({
        definition: expect.objectContaining({
          nodes: [
            {
              id: "step_1",
              type: "transform",
              values: { value_1: { ref: "system.owner" } },
            },
          ],
        }),
      }),
    ),
  );
});
it("clears an unsaved draft when the tenant changes", async () => {
  vi.mocked(api).mockResolvedValue({ data: [] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const element = () => (
    <QueryClientProvider client={client}>
      <Workflows objects={[]} />
    </QueryClientProvider>
  );
  setStudioRuntime({ embedded: true, tenantId: 1 });
  const view = render(element());
  fireEvent.click(await screen.findByRole("button", { name: "Nuevo flujo" }));
  fireEvent.change(screen.getByLabelText("Nombre del flujo"), {
    target: { value: "Private tenant draft" },
  });
  setStudioRuntime({ embedded: true, tenantId: 2 });
  view.rerender(element());
  expect(
    screen.queryByDisplayValue("Private first-domain draft"),
  ).not.toBeInTheDocument();
});
it("preserves a workflow draft and offers an explicit reload after a remote revision", async () => {
  const original = {
    id: "flow-1",
    name: "Shared flow",
    revision: 1,
    enabled: 0,
    definition: {
      trigger: { type: "manual" as const },
      nodes: [{ id: "step_1", type: "transform" as const, values: {} }],
    },
  };
  let serverFlow = original;
  vi.mocked(api).mockImplementation(async (url) => ({
    data:
      url === "/workflows"
        ? [serverFlow]
        : url === "/workflow-bundles"
          ? []
          : [],
  }));
  setStudioRuntime({ embedded: true, tenantId: 7, apiBasePath: "/tenant/7" });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchInterval: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Shared flow/ }));
  const name = screen.getByLabelText("Nombre del flujo");
  fireEvent.change(name, { target: { value: "My local draft" } });

  serverFlow = { ...original, name: "Remote flow", revision: 2 };
  await act(() => client.invalidateQueries({ queryKey: ["workflows"] }));

  expect(name).toHaveValue("My local draft");
  expect(await screen.findByText("Remote flow")).toBeInTheDocument();
  expect(
    await screen.findByText(/Tus ediciones se conservan/),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Recargar y descartar borrador" }),
  );
  expect(await screen.findByLabelText("Nombre del flujo")).toHaveValue(
    "Remote flow",
  );
});
it("reflects remote publication and activation changes without discarding a draft", async () => {
  const original = {
    id: "shared",
    name: "Shared flow",
    revision: 1,
    enabled: 0,
    published_version: null as string | null,
    definition: {
      trigger: { type: "manual" },
      nodes: [{ id: "step_1", type: "transform", values: {} }],
    },
  };
  let serverFlow = original;
  vi.mocked(api).mockImplementation(async (url) => ({
    data: url === "/workflows" ? [serverFlow] : [],
  }));
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Shared flow/ }));
  const run = screen.getByRole("button", {
    name: "Ejecutar versión publicada",
  });
  expect(run).toBeDisabled();

  serverFlow = { ...original, enabled: 1, published_version: "shared:1" };
  await act(() => client.invalidateQueries({ queryKey: ["workflows"] }));
  await waitFor(() => expect(run).toBeEnabled());
  expect(screen.getByRole("button", { name: "Desactivar" })).toBeEnabled();

  const name = screen.getByLabelText("Nombre del flujo");
  fireEvent.change(name, { target: { value: "Unsaved changes" } });
  serverFlow = { ...serverFlow, enabled: 0 };
  await act(() => client.invalidateQueries({ queryKey: ["workflows"] }));
  expect(name).toHaveValue("Unsaved changes");
  expect(await screen.findByRole("button", { name: "Activar" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Guardar borrador" }),
  ).toBeEnabled();
  expect(
    screen.queryByRole("button", { name: "Recargar y descartar borrador" }),
  ).not.toBeInTheDocument();
});
it("retains a confirmed publication when the list refresh fails", async () => {
  const original = {
    id: "saved",
    name: "First publication",
    revision: 1,
    enabled: 0,
    published_version: null,
    definition: {
      trigger: { type: "manual" },
      nodes: [{ id: "step_1", type: "transform", values: {} }],
    },
  };
  let published = false;
  let reads = 0;
  const staleRead = Promise.withResolvers<{ data: (typeof original)[] }>();
  vi.mocked(api).mockImplementation(async (url, method) => {
    if (url === "/workflows/saved/publish" && method === "POST") {
      published = true;
      return {
        data: { ...original, enabled: 1, published_version: "saved:1" },
      };
    }
    if (url === "/workflows") {
      if (published) throw new Error("Could not refresh workflows");
      if (++reads > 1) return staleRead.promise;
      return { data: [original] };
    }
    return { data: [] };
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /First publication/ }),
  );
  void client.invalidateQueries({ queryKey: ["workflows"] });
  await waitFor(() => expect(reads).toBe(2));
  fireEvent.click(screen.getByRole("button", { name: "Publicar" }));
  await screen.findByText("Could not refresh workflows");
  await act(async () => staleRead.resolve({ data: [original] }));
  expect(
    await screen.findByRole("button", { name: "Desactivar" }),
  ).toBeEnabled();
  expect(
    screen.getByRole("button", { name: /First publication\s*Activo/ }),
  ).toBeEnabled();
});
it("keeps the published webhook settings available after changing the draft trigger", async () => {
  let flow = {
    id: "shared",
    name: "Published webhook",
    revision: 2,
    enabled: 1,
    published_version: "shared:1",
    published_trigger: { type: "webhook" },
    definition: {
      trigger: { type: "manual" },
      nodes: [{ id: "done", type: "transform", values: {} }],
    },
  };
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/workflows") return { data: [flow] };
    if (url === "/workflows/shared/webhook")
      return { data: { id: "endpoint" } };
    return { data: [] };
  });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /Published webhook/ }),
  );
  expect(
    await screen.findByRole("button", { name: "Rotar secreto del webhook" }),
  ).toBeEnabled();
  const url = screen.getByLabelText<HTMLInputElement>("URL del webhook");
  expect(new URL(url.value).pathname).toBe(
    "/api/public/workflow-webhooks/endpoint",
  );

  flow = {
    ...flow,
    published_version: "shared:2",
    published_trigger: { type: "manual" },
  };
  await act(() => client.invalidateQueries({ queryKey: ["workflows"] }));
  await waitFor(() =>
    expect(screen.queryByLabelText("URL del webhook")).not.toBeInTheDocument(),
  );
});
it("runs the published manual trigger with its collection even after the draft trigger changes", async () => {
  let flow = {
    id: "saved",
    name: "Published manual",
    revision: 2,
    enabled: 1,
    published_version: "saved:1",
    definition: {
      trigger: { type: "webhook" },
      nodes: [{ id: "done", type: "transform", values: {} }],
    },
  };
  let collection: string | undefined = "published";
  vi.mocked(api).mockImplementation(async (url, method) => {
    if (url === "/workflows")
      return {
        data: [{ ...flow, published_trigger: { type: "manual", collection } }],
      };
    if (url === "/workflows/saved/start" && method === "POST")
      return { data: { id: "execution" } };
    return { data: [] };
  });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <Workflows
        objects={[
          {
            name: "published",
            label: "Published collection",
            description: "",
            config: makeConfig({
              title: { type: "Textbox", label: "Published input" },
            }),
          },
        ]}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /Published manual/ }),
  );
  fireEvent.change(await screen.findByLabelText("Published input"), {
    target: { value: "Published value" },
  });
  const run = screen.getByRole("button", {
    name: "Ejecutar versión publicada",
  });
  fireEvent.click(run);
  expect(api).toHaveBeenCalledWith(
    "/workflows/saved/start",
    "POST",
    expect.objectContaining({
      data: { title: "Published value" },
      expectedVersion: "saved:1",
    }),
  );
  await waitFor(() => expect(run).toBeEnabled());

  collection = undefined;
  flow = {
    ...flow,
    revision: 3,
    published_version: "saved:3",
    definition: { ...flow.definition, trigger: { type: "manual" } },
  };
  await act(() => client.invalidateQueries({ queryKey: ["workflows"] }));
  await waitFor(() =>
    expect(screen.queryByLabelText("Published input")).not.toBeInTheDocument(),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Ejecutar versión publicada" }),
  );
  expect(api).toHaveBeenCalledWith(
    "/workflows/saved/start",
    "POST",
    expect.objectContaining({ data: {}, expectedVersion: "saved:3" }),
  );
});
it("reuses the manual delivery key after an uncertain network failure", async () => {
  const flow = {
    id: "saved",
    name: "Manual test",
    revision: 1,
    enabled: 1,
    published_version: "saved:1",
    definition: {
      trigger: { type: "manual" },
      nodes: [{ id: "done", type: "transform", values: {} }],
    },
  };
  vi.mocked(api).mockImplementation(async (url) => {
    if (url.endsWith("/start")) throw new Error("Network interrupted");
    return { data: url === "/workflows" ? [flow] : [] };
  });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Manual test/ }));
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar versión publicada" }),
  );
  await screen.findByText("Network interrupted");
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar versión publicada" }),
  );
  await waitFor(() =>
    expect(
      vi.mocked(api).mock.calls.filter(([url]) => url.endsWith("/start")),
    ).toHaveLength(2),
  );
  const starts = vi
    .mocked(api)
    .mock.calls.filter(([url]) => url.endsWith("/start"));
  expect((starts[0][2] as any).key).toBe((starts[1][2] as any).key);
});

it("prepares a contributed bundle without publishing or replacing a draft", async () => {
  vi.mocked(api).mockImplementation(async (url, method) => ({
    data:
      url === "/workflow-bundles"
        ? [
            {
              id: "example.links",
              label: "Related requests",
              description: "Add real links",
              missing: [],
              workflows: ["Create case"],
            },
          ]
        : method === "POST"
          ? { workflows: [] }
          : [],
  }));
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <Workflows objects={[]} />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Preparar Related requests" }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/workflow-bundles/example.links/prepare",
      "POST",
    ),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Relaciones preparadas",
  );
  expect(
    vi.mocked(api).mock.calls.some(([url]) => url.endsWith("/publish")),
  ).toBe(false);
});

it("offers incoming webhooks without requiring a collection", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Nuevo flujo" }));
  fireEvent.change(screen.getByLabelText("Disparador"), {
    target: { value: "webhook" },
  });
  expect(
    screen.getByText("Guarda el borrador para crear la URL del webhook."),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText("Colección")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/workflows",
      "POST",
      expect.objectContaining({
        definition: expect.objectContaining({ trigger: { type: "webhook" } }),
      }),
    ),
  );
});
import {
  WorkflowWebhookSettings,
  WorkflowDestinationPicker,
} from "../workflow-webhooks";
it("reveals an incoming secret transiently and never puts it in the query cache", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  vi.mocked(api).mockImplementation(async (_url, method) => ({
    data: method === "POST" ? { id: "endpoint", secret: "reveal-once" } : null,
  }));
  render(
    <QueryClientProvider client={client}>
      <WorkflowWebhookSettings workflowId="test" />
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Crear URL y secreto" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Crear URL y secreto" }));
  expect(await screen.findByDisplayValue("reveal-once")).toBeInTheDocument();
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    ),
  ).not.toContain("reveal-once");
  fireEvent.click(screen.getByRole("button", { name: "Ocultar secreto" }));
  expect(screen.queryByDisplayValue("reveal-once")).not.toBeInTheDocument();
});
it("selects an immutable destination revision for an outgoing step", async () => {
  const onChange = vi.fn();
  vi.mocked(api).mockResolvedValue({
    data: [
      {
        id: "receiver",
        name: "Receiver",
        revision: 3,
        enabled: true,
        url: "https://hooks.hefesoft.com",
        authType: "none",
        hasSecret: false,
      },
    ],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkflowDestinationPicker
        value={{ destinationId: "", destinationRevision: 1 }}
        onChange={onChange}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "Receiver" });
  fireEvent.change(screen.getByLabelText("Destino HTTPS"), {
    target: { value: "receiver" },
  });
  expect(onChange).toHaveBeenCalledWith({
    destinationId: "receiver",
    destinationRevision: 3,
  });
});
