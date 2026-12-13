import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { workflowDefinitionSchema } from "@savia/studio-shared/workflows";
import type { ApiClient } from "@/api/api-client";
import { IntegrationButton } from "./integration-button";
import { IntegrationWorkflow } from "./integration-workflow";
import { ContractWatch } from "./contract-watch";
import type { SaviaRequestApi } from "./savia-request-api";
import type { RequestFlow } from "./types";
afterEach(cleanup);
const flow: RequestFlow = {
  id: "probe",
  name: "Probe",
  input: { code: "PRIVATE" },
  description: "",
  versions: [{ id: "v1", created_at: "2026-01-01" }],
  steps: [],
  variables: [],
};
const objects = {
  data: [
    {
      name: "orders",
      label: "Orders",
      config: {
        fields: {
          code: { type: "Textbox", config: { unique: true } },
          title: { type: "Textbox" },
          api_key: { type: "Textbox" },
          internal: { type: "Textbox", hidden: true },
        },
      },
    },
  ],
};
const connector = {
  id: "connector",
  name: "Connector",
  permission: "execute",
  revision: "r1",
  actions: [{ flowId: "probe", versionId: "v1", inputs: ["code"] }],
};
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
it.each([false, true])(
  "creates a private mock button only if grants remain valid (revoked=%s)",
  async (revoked) => {
    let reads = 0;
    const get = vi.fn(async (path: string) =>
      path.endsWith("/objects")
        ? objects
        : path.includes("/workspace/")
          ? { value: null }
          : ++reads === 2 && revoked
            ? [{ ...connector, permission: "read" }]
            : [connector],
    );
    const put = vi.fn();
    render(
      <IntegrationButton
        tenant="tenant:101"
        apiClient={{ get, put } as unknown as ApiClient}
        flow={flow}
        working={false}
      />,
    );
    await screen.findByText("Orders");
    change("Tabla de destino", "orders");
    expect(screen.queryByText("api_key")).toBeNull();
    expect(screen.queryByText("internal")).toBeNull();
    change("Entrada · code", "code");
    fireEvent.click(screen.getByText("Guardar botón personal"));
    await screen.findByText(revoked ? /No se guardó/ : /Botón guardado/);
    if (revoked) expect(put).not.toHaveBeenCalled();
    else
      expect(put).toHaveBeenCalledWith(
        "/v1/savia-request/api/workspace/buttons%3Aorders?tenant=tenant%3A101",
        [
          expect.objectContaining({
            mode: "mock",
            connectorRevision: "r1",
            inputMappings: [{ input: "code", field: "code" }],
          }),
        ],
      );
    expect(JSON.stringify(put.mock.calls)).not.toContain("PRIVATE");
  },
);
it("builds a scheduled native source only from validated response paths", async () => {
  const get = vi.fn(async (path: string) =>
    path.endsWith("/objects") ? objects : { input: {} },
  );
  const post = vi.fn(async (_path: string, _body: { definition: unknown }) => ({
    data: { id: "draft" },
  }));
  render(
    <IntegrationWorkflow
      scheduledSource
      tenant="tenant:101"
      flow={flow}
      flows={[flow]}
      apiClient={{ get, post } as unknown as ApiClient}
      working={false}
    />,
  );
  change("Colección", "orders");
  await screen.findByLabelText("Ruta de respuesta para code");
  change("Campo único externo", "code");
  change("Ruta de respuesta para code", "trigger.invalid");
  change(
    "Ruta de respuesta para title",
    "steps.request_1.result.response.label",
  );
  fireEvent.click(screen.getByText("Crear borrador"));
  expect(post).not.toHaveBeenCalled();
  change("Ruta de respuesta para code", "steps.request_1.result.response.id");
  fireEvent.click(screen.getByText("Crear borrador"));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(post.mock.calls[0][0]).toBe("/v1/studio/101/api/workflows");
  const parsed = workflowDefinitionSchema.parse(
    post.mock.calls[0][1].definition,
  );
  expect(parsed.trigger.type).toBe("schedule");
  expect(parsed.nodes).toMatchObject([
    { type: "savia_request", versionId: "v1", next: "sync_external" },
    {
      type: "create",
      matchField: "code",
      collection: "orders",
      values: { code: { ref: "steps.request_1.result.response.id" } },
    },
  ]);
});
it("detects OpenAPI type drift and loads affected consumers without rendering examples", async () => {
  const get = vi.fn(async (path: string) =>
    path.includes("dependencies")
      ? { workflows: [], forms: ["affected_form"], connectors: [] }
      : {
          paths: {
            "/api/flows/probe/runs": { post: { operationId: "execute_probe" } },
          },
          components: {
            schemas: {
              Input_probe: {
                type: "object",
                properties: {
                  order_request_body: {
                    type: "string",
                    examples: ["PRIVATE"],
                    contentSchema: {
                      type: "object",
                      properties: { id: { type: "number" } },
                    },
                  },
                },
              },
            },
          },
        },
  );
  const api = {
    readFlow: async () => flow,
    readVersion: async () => ({
      input: { order_request_body: '{"id":"PRIVATE"}' },
    }),
  };
  render(
    <ContractWatch
      tenant="tenant:101"
      flowId="probe"
      api={api as unknown as SaviaRequestApi}
      client={{ get } as unknown as ApiClient}
    />,
  );
  expect(await screen.findByText("string → number")).toBeVisible();
  expect(await screen.findByText(/affected_form/)).toBeVisible();
  expect(document.body.textContent).not.toContain("PRIVATE");
});
it("reports denied source access without creating a workflow", async () => {
  const get = vi.fn().mockRejectedValue(new Error("Forbidden"));
  const post = vi.fn();
  render(
    <IntegrationWorkflow
      scheduledSource
      tenant="tenant:101"
      flow={flow}
      flows={[flow]}
      apiClient={{ get, post } as unknown as ApiClient}
      working={false}
    />,
  );
  await screen.findByText(/No se pudieron cargar las tablas/);
  fireEvent.click(screen.getByText("Crear borrador"));
  expect(post).not.toHaveBeenCalled();
});
