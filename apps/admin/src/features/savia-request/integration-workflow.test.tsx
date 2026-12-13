import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { workflowDefinitionSchema } from "@savia/studio-shared/workflows";
import type { ApiClient } from "@/api/api-client";
import { IntegrationWorkflow } from "./integration-workflow";
import type { FlowSummary, RequestFlow } from "./types";

const flow: RequestFlow = {
  id: "quote-service",
  name: "Cotizar",
  description: "",
  input: { "postal.code": "do-not-copy" },
  variables: [{ key: "api_secret", value: "secret-value", secret: true }],
  versions: [{ id: "version-published", created_at: "2026-01-01" }],
  steps: [],
};
const summaries: FlowSummary[] = [
  flow,
  { ...flow, id: "other-flow", name: "Otro" },
];
afterEach(cleanup);

describe("IntegrationWorkflow", () => {
  it("builds a webhook upsert draft with an explicit unique-key conflict policy", async () => {
    let createBody: { definition: unknown } | undefined;
    const apiClient = {
      get: vi.fn(async (path: string) =>
        path.endsWith("/api/objects")
          ? {
              data: [
                {
                  name: "customers",
                  label: "Customers",
                  config: {
                    fields: {
                      external_id: {
                        type: "Textbox",
                        config: { unique: true },
                      },
                      display_name: { type: "Textbox" },
                    },
                  },
                },
              ],
            }
          : { input: { "postal.code": "snapshot-only" } },
      ),
      post: vi.fn(async (_path: string, body: { definition: unknown }) => {
        createBody = body;
        return { data: { id: "upsert-draft" } };
      }),
    } as unknown as ApiClient;
    render(
      <IntegrationWorkflow
        flows={summaries}
        flow={flow}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Crear workflow en Savia Studio" }),
    );
    fireEvent.change(screen.getByLabelText("Inicio"), {
      target: { value: "webhook" },
    });
    fireEvent.click(screen.getByLabelText("Ejecutar flujos de Savia Request"));
    fireEvent.click(
      screen.getByLabelText(
        "Crear o sincronizar registros por clave externa única",
      ),
    );
    fireEvent.change(screen.getByLabelText("Colección"), {
      target: { value: "customers" },
    });
    await screen.findByRole("option", { name: "external_id" });
    fireEvent.change(screen.getByLabelText("Campo único externo"), {
      target: { value: "external_id" },
    });
    fireEvent.change(screen.getByLabelText("Política de conflicto"), {
      target: { value: "update" },
    });
    fireEvent.change(
      screen.getByLabelText("Ruta del evento para external_id"),
      { target: { value: "trigger.customer_id" } },
    );
    fireEvent.change(
      screen.getByLabelText("Ruta del evento para display_name"),
      { target: { value: "trigger.name" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Crear borrador" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("upsert-draft"),
    );
    const parsed = workflowDefinitionSchema.parse(createBody?.definition);
    expect(parsed.trigger).toEqual({ type: "webhook" });
    expect(parsed.nodes).toEqual([
      expect.objectContaining({
        type: "create",
        collection: "customers",
        matchField: "external_id",
        conflictPolicy: "update",
        values: {
          external_id: { ref: "trigger.customer_id" },
          display_name: { ref: "trigger.name" },
        },
      }),
    ]);
  });

  it("creates a tenant-scoped native draft with pinned version input references", async () => {
    let createBody: { definition: unknown } | undefined;
    const apiClient = {
      get: vi.fn(async (path: string) => {
        expect(path).toContain("/versions/version-published?");
        return { input: { "postal.code": "snapshot-only" } };
      }),
      post: vi.fn(async (path: string, body: { definition: unknown }) => {
        expect(path).toBe("/v1/studio/101/api/workflows");
        createBody = body;
        return { data: { id: "native-draft" } };
      }),
    } as unknown as ApiClient;
    render(
      <IntegrationWorkflow
        flows={summaries}
        flow={flow}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Crear workflow en Savia Studio" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Crear borrador" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("native-draft"),
    );
    const parsed = workflowDefinitionSchema.parse(createBody?.definition);
    expect(parsed.trigger).toEqual({ type: "manual" });
    expect(parsed.nodes).toEqual([
      expect.objectContaining({
        type: "savia_request",
        flowId: "quote-service",
        versionId: "version-published",
        input: { "postal.code": { ref: "trigger.input_1_1" } },
      }),
    ]);
    expect(JSON.stringify(createBody)).not.toContain("do-not-copy");
    expect(JSON.stringify(createBody)).not.toContain("secret-value");
    expect(apiClient.get).toHaveBeenCalledTimes(2);
  });

  it("builds a record-created workflow with explicit request mappings and optional write-back", async () => {
    let createBody: { definition: unknown } | undefined;
    const apiClient = {
      get: vi.fn(async () => ({ input: { "postal.code": "snapshot-only" } })),
      post: vi.fn(async (_path: string, body: { definition: unknown }) => {
        createBody = body;
        return { data: { id: "created-event" } };
      }),
    } as unknown as ApiClient;
    render(
      <IntegrationWorkflow
        flows={summaries}
        flow={flow}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Crear workflow en Savia Studio" }),
    );
    fireEvent.change(screen.getByLabelText("Inicio"), {
      target: { value: "created" },
    });
    fireEvent.change(screen.getByLabelText("Colección"), {
      target: { value: "requests" },
    });
    fireEvent.change(
      await screen.findByLabelText("Origen de Cotizar: postal.code"),
      { target: { value: "trigger.postal_code" } },
    );
    fireEvent.click(
      screen.getByLabelText("Guardar campos de respuesta en el registro"),
    );
    fireEvent.change(screen.getByLabelText("Campo de registro destino"), {
      target: { value: "response_code" },
    });
    fireEvent.change(screen.getByLabelText("Ruta de respuesta"), {
      target: { value: "steps.request_1.result.code" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Añadir otro campo" }));
    fireEvent.change(screen.getByLabelText("Campo de registro destino"), {
      target: { value: "city" },
    });
    fireEvent.change(screen.getByLabelText("Ruta de respuesta"), {
      target: { value: "steps.request_1.result.city" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crear borrador" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("created-event"),
    );
    const parsed = workflowDefinitionSchema.parse(createBody?.definition);
    expect(parsed.trigger).toEqual({ type: "created", collection: "requests" });
    expect(parsed.nodes).toEqual([
      expect.objectContaining({
        type: "savia_request",
        input: { "postal.code": { ref: "trigger.postal_code" } },
        next: "update_source",
      }),
      expect.objectContaining({
        type: "update",
        collection: "requests",
        recordId: { ref: "trigger.id" },
        expectedVersion: { ref: "trigger._version" },
        values: {
          response_code: { ref: "steps.request_1.result.code" },
          city: { ref: "steps.request_1.result.city" },
        },
      }),
    ]);
  });

  it("creates native schedule triggers", async () => {
    let createBody: { definition: unknown } | undefined;
    const apiClient = {
      get: vi.fn(async () => ({ input: { "postal.code": "snapshot-only" } })),
      post: vi.fn(async (_path: string, body: { definition: unknown }) => {
        createBody = body;
        return { data: { id: "scheduled" } };
      }),
    } as unknown as ApiClient;
    render(
      <IntegrationWorkflow
        flows={summaries}
        flow={flow}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Crear workflow en Savia Studio" }),
    );
    fireEvent.change(screen.getByLabelText("Inicio"), {
      target: { value: "schedule" },
    });
    fireEvent.change(screen.getByLabelText("Frecuencia en minutos"), {
      target: { value: "15" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crear borrador" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("scheduled"),
    );
    const parsed = workflowDefinitionSchema.parse(createBody?.definition);
    expect(parsed.trigger).toMatchObject({
      type: "schedule",
      intervalMinutes: 15,
    });
    expect(parsed.nodes[0]).toMatchObject({
      input: { "postal.code": { ref: "trigger.scheduledAt" } },
    });
    expect(
      Number.isNaN(
        Date.parse(
          parsed.trigger.type === "schedule" ? parsed.trigger.startAt : "",
        ),
      ),
    ).toBe(false);
  });

  it("builds a paginated scheduled sync with a durable cursor and row mappings", async () => {
    let createBody: { definition: unknown } | undefined;
    const pagedFlow = { ...flow, input: { cursor: "", "postal.code": "" } };
    const apiClient = {
      get: vi.fn(async (path: string) =>
        path.endsWith("/api/objects")
          ? {
              data: [
                {
                  name: "orders",
                  label: "Orders",
                  config: {
                    fields: {
                      external_key: {
                        type: "Textbox",
                        config: { unique: true },
                      },
                      title: { type: "Textbox" },
                    },
                  },
                },
              ],
            }
          : { input: { cursor: "", "postal.code": "snapshot-only" } },
      ),
      post: vi.fn(async (_path: string, body: { definition: unknown }) => {
        createBody = body;
        return { data: { id: "paged-sync" } };
      }),
    } as unknown as ApiClient;
    render(
      <IntegrationWorkflow
        scheduledSource
        flows={[pagedFlow]}
        flow={pagedFlow}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    fireEvent.change(screen.getByLabelText("Colección"), {
      target: { value: "orders" },
    });
    fireEvent.change(screen.getByLabelText("Modo de sincronización"), {
      target: { value: "paginated" },
    });
    fireEvent.change(screen.getByLabelText("Entrada de cursor"), {
      target: { value: "cursor" },
    });
    await screen.findByRole("option", { name: "external_key" });
    fireEvent.change(screen.getByLabelText("Campo único externo"), {
      target: { value: "external_key" },
    });
    fireEvent.change(
      screen.getByLabelText("Ruta de respuesta para external_key"),
      {
        target: { value: "id" },
      },
    );
    fireEvent.change(screen.getByLabelText("Ruta de respuesta para title"), {
      target: { value: "label" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crear borrador" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("paged-sync"),
    );
    const parsed = workflowDefinitionSchema.parse(createBody?.definition);
    expect(parsed.trigger.type).toBe("schedule");
    expect(parsed.nodes).toEqual([
      expect.objectContaining({
        type: "savia_request_sync",
        flowId: "quote-service",
        versionId: "version-published",
        collection: "orders",
        cursorInput: "cursor",
        rowsPath: "items",
        cursorPath: "nextCursor",
        matchField: "external_key",
        values: { external_key: "id", title: "label" },
      }),
    ]);
    expect(JSON.stringify(createBody)).not.toContain("snapshot-only");
  });

  it.each(["updated", "created_or_updated"] as const)(
    "supports %s sync and excludes output fields from changedFields",
    async (triggerType) => {
      let createBody: { definition: unknown } | undefined;
      const apiClient = {
        get: vi.fn(async (path: string) =>
          path.endsWith("/api/objects")
            ? {
                data: [
                  {
                    name: "requests",
                    label: "Requests",
                    config: {
                      fields: {
                        status: {},
                        response_code: {},
                        city: {},
                      },
                    },
                  },
                ],
              }
            : { input: { "postal.code": "snapshot-only" } },
        ),
        post: vi.fn(async (_path: string, body: { definition: unknown }) => {
          createBody = body;
          return { data: { id: "sync-draft" } };
        }),
      } as unknown as ApiClient;
      render(
        <IntegrationWorkflow
          flows={summaries}
          flow={flow}
          tenant="tenant:101"
          working={false}
          apiClient={apiClient}
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Crear workflow en Savia Studio" }),
      );
      fireEvent.change(screen.getByLabelText("Inicio"), {
        target: { value: triggerType },
      });
      fireEvent.change(screen.getByLabelText("Colección"), {
        target: { value: "requests" },
      });
      fireEvent.click(
        screen.getByLabelText("Guardar campos de respuesta en el registro"),
      );
      await screen.findByText("status, response_code, city");
      fireEvent.change(screen.getByLabelText("Campo de registro destino"), {
        target: { value: "response_code" },
      });
      fireEvent.change(screen.getByLabelText("Ruta de respuesta"), {
        target: { value: "steps.request_1.result.code" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Añadir otro campo" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Crear borrador" }));
      await waitFor(() =>
        expect(screen.getByRole("status")).toHaveTextContent("sync-draft"),
      );
      const parsed = workflowDefinitionSchema.parse(createBody?.definition);
      expect(parsed.trigger).toEqual({
        type: triggerType,
        collection: "requests",
        changedFields: ["status", "city"],
      });
      expect(parsed.nodes.at(-1)).toMatchObject({
        type: "update",
        collection: "requests",
        recordId: { ref: "trigger.id" },
        expectedVersion: { ref: "trigger._version" },
        values: { response_code: { ref: "steps.request_1.result.code" } },
      });
    },
  );

  it("creates an inbound webhook workflow that maps the payload into a version-guarded Studio update", async () => {
    let createBody: { definition: unknown } | undefined;
    const apiClient = {
      get: vi.fn(async (path: string) =>
        path.endsWith("/api/objects")
          ? {
              data: [
                {
                  name: "requests",
                  config: { fields: { status: {} } },
                },
              ],
            }
          : { input: { "postal.code": "snapshot-only" } },
      ),
      post: vi.fn(async (_path: string, body: { definition: unknown }) => {
        createBody = body;
        return { data: { id: "webhook-draft" } };
      }),
    } as unknown as ApiClient;
    render(
      <IntegrationWorkflow
        flows={summaries}
        flow={flow}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Crear workflow en Savia Studio" }),
    );
    fireEvent.change(screen.getByLabelText("Inicio"), {
      target: { value: "webhook" },
    });
    fireEvent.click(screen.getByLabelText("Ejecutar flujos de Savia Request"));
    fireEvent.click(
      screen.getByLabelText(
        "Actualizar un registro existente con el evento entrante",
      ),
    );
    fireEvent.change(screen.getByLabelText("Colección"), {
      target: { value: "requests" },
    });
    fireEvent.change(screen.getByLabelText("Campo de registro destino"), {
      target: { value: "status" },
    });
    fireEvent.change(screen.getByLabelText("Ruta de respuesta"), {
      target: { value: "trigger.new_status" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Añadir otro campo" }));
    fireEvent.click(screen.getByRole("button", { name: "Crear borrador" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("webhook-draft"),
    );
    const parsed = workflowDefinitionSchema.parse(createBody?.definition);
    expect(parsed.trigger).toEqual({ type: "webhook" });
    expect(parsed.nodes).toEqual([
      expect.objectContaining({
        type: "update",
        collection: "requests",
        recordId: { ref: "trigger.id" },
        expectedVersion: { ref: "trigger._version" },
        values: { status: { ref: "trigger.new_status" } },
      }),
    ]);
    expect(screen.getByRole("status")).toHaveTextContent(
      "crea la URL y el secreto",
    );
  });

  it("adds a pinned live connector only after explicit confirmation", async () => {
    let createBody: { definition: unknown } | undefined;
    const connector = {
      id: "live-connector",
      name: "Live requests",
      revision: "70a11a90-c0a7-42a7-9e77-7daedc6402a0",
      actions: [{ flowId: "quote-service", versionId: "version-published" }],
      allowLive: true,
      allowAutomation: true,
      permission: "manage",
    };
    const apiClient = {
      get: vi.fn(async (path: string) =>
        path.startsWith("/v1/savia-request/api/connectors?")
          ? [connector]
          : { input: { "postal.code": "snapshot-only" } },
      ),
      post: vi.fn(async (_path: string, body: { definition: unknown }) => {
        createBody = body;
        return { data: { id: "live-draft" } };
      }),
    } as unknown as ApiClient;
    render(
      <IntegrationWorkflow
        flows={summaries}
        flow={flow}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Crear workflow en Savia Studio" }),
    );
    fireEvent.click(
      screen.getByLabelText("Usar un conector para ejecución real"),
    );
    fireEvent.change(await screen.findByLabelText("Conector en vivo"), {
      target: { value: connector.id },
    });
    fireEvent.click(
      screen.getByLabelText(
        "Confirmo que el workflow puede enviar solicitudes reales al publicarse",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Crear borrador" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("live-draft"),
    );
    const parsed = workflowDefinitionSchema.parse(createBody?.definition);
    expect(parsed.nodes[0]).toMatchObject({
      type: "savia_request",
      liveConnector: { id: connector.id, revision: connector.revision },
    });
  });
});
