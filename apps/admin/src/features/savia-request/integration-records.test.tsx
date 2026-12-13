import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiClient } from "@/api/api-client";
import { IntegrationRecords } from "./integration-records";
import type { RequestFlow, RequestRun } from "./types";

afterEach(cleanup);

const flow: RequestFlow = {
  id: "claims-flow",
  name: "Claims",
  description: "Claims flow",
  input: { claimId: "sample-value" },
  variables: [],
  versions: [],
  steps: [],
};
const run: RequestRun = {
  id: "run-1",
  flowId: "claims-flow",
  mode: "mock",
  status: "success",
  createdAt: "2026-12-01T00:00:00.000Z",
  versionId: null,
  steps: [],
  result: {
    id: "response-id",
    authorization: "Bearer response-secret",
    token: "response-token",
    customer: { name: "Ada" },
    amount: 1200,
  },
};
const collection = {
  name: "claims",
  label: "Claims",
  description: "Claims",
  config: {
    fields: {
      customer_name: { type: "Textbox", label: "Customer name" },
      amount: { type: "Number", label: "Amount" },
      created_date: { type: "DateControl", label: "Created date" },
      id: { type: "Textbox", label: "ID" },
      authorization: { type: "Textbox", label: "Authorization" },
      token: { type: "Textbox", label: "Access token" },
    },
  },
};
function client() {
  return {
    get: vi.fn(async (path: string) =>
      path.endsWith("/objects")
        ? { data: [collection] }
        : {
            data: {
              id: "record-1",
              _version: 7,
              customer_name: "Old",
              token: "hidden-test-value",
              amount: 2,
            },
          },
    ),
    post: vi.fn(async () => ({ data: { id: "record-created" } })),
    patch: vi.fn(async () => ({ data: { id: "record-1" } })),
    request: vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === "GET") {
        return {
          value: {
            collection: "claims",
            mapping: { customer_name: "/customer/name" },
          },
        };
      }
      return { ok: true };
    }),
  } as unknown as ApiClient & {
    get: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
    request: ReturnType<typeof vi.fn>;
  };
}

describe("IntegrationRecords", () => {
  it("previews an array and creates one idempotent native bundle per item after confirmation", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    const arrayRun: RequestRun = {
      ...run,
      result: {
        items: [
          { customer_name: "Ada", amount: 1200 },
          { customer_name: "Grace", amount: 1500 },
        ],
      },
    };
    render(
      <IntegrationRecords
        flow={flow}
        run={arrayRun}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await screen.findByRole("option", { name: "Claims · claims" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    await user.click(
      screen.getByRole("radio", { name: "Crear varios desde una lista" }),
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Lista de registros" }),
      "/items",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Customer name" }),
      "list:/items/customer_name",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Amount" }),
      "list:/items/amount",
    );
    expect(screen.getByText(/"customer_name": "Ada"/)).toBeVisible();
    expect(screen.getByText(/"customer_name": "Grace"/)).toBeVisible();
    expect(apiClient.post).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Confirmar y crear 2 registros" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "2 registros creados",
      ),
    );
    expect(apiClient.post).toHaveBeenCalledTimes(2);
    expect(apiClient.post.mock.calls[0]).toMatchObject([
      "/v1/studio/101/api/record-bundles/claims",
      {
        record: { data: { customer_name: "Ada", amount: 1200 } },
        relations: [],
      },
      { headers: { "Idempotency-Key": expect.any(String) } },
    ]);
  });

  it("blocks the full batch when a later row has an invalid mapped value", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    const arrayRun: RequestRun = {
      ...run,
      result: {
        items: [
          { customer_name: "Ada", amount: 1200 },
          { customer_name: "Grace", amount: "not-a-number" },
        ],
      },
    };
    render(
      <IntegrationRecords
        flow={flow}
        run={arrayRun}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await screen.findByRole("option", { name: "Claims · claims" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    await user.click(
      screen.getByRole("radio", { name: "Crear varios desde una lista" }),
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Lista de registros" }),
      "/items",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Customer name" }),
      "list:/items/customer_name",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Amount" }),
      "list:/items/amount",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Transformar Amount" }),
      "number",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("fila 2");
    expect(
      screen.getByRole("button", { name: "Confirmar y crear 2 registros" }),
    ).toBeDisabled();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("creates each array item with a related row through its native relation", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    apiClient.get.mockImplementation(async (path: string) => {
      if (path.endsWith("/objects"))
        return {
          data: [
            collection,
            {
              name: "contacts",
              label: "Contacts",
              description: "Contacts",
              config: { fields: { contact_name: { type: "Textbox" } } },
            },
          ],
        };
      if (path.endsWith("/collection-relations"))
        return {
          data: [
            {
              id: "claims-contacts",
              sourceObject: "claims",
              targetObject: "contacts",
              sourceLabel: "Claims",
              targetLabel: "Contacts",
              cardinality: "one-to-many",
              storage: "native",
            },
          ],
        };
      return { data: { id: "record-1", _version: 7 } };
    });
    const arrayRun: RequestRun = {
      ...run,
      result: {
        items: [
          { customer_name: "Ada", contact_name: "Ada contact" },
          { customer_name: "Grace", contact_name: "Grace contact" },
        ],
      },
    };
    render(
      <IntegrationRecords
        flow={flow}
        run={arrayRun}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await screen.findByRole("option", { name: "Claims · claims" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    await user.click(
      screen.getByRole("radio", { name: "Crear varios desde una lista" }),
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Lista de registros" }),
      "/items",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Customer name" }),
      "list:/items/customer_name",
    );
    await user.click(await screen.findByLabelText(/Claims.*Contacts/));
    const related = screen.getByRole("combobox", {
      name: "Origen relacionado contacts: contact_name",
    });
    fireEvent.drop(related, {
      dataTransfer: { getData: () => "list:/other/secret" },
    });
    expect(related).toHaveValue("");
    fireEvent.drop(related, {
      dataTransfer: { getData: () => "list:/items/contact_name" },
    });
    expect(related).toHaveValue("list:/items/contact_name");
    expect(screen.getByText(/"relation": "contacts"/)).toBeVisible();
    expect(screen.getByText(/"contact_name": "Grace contact"/)).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Confirmar y crear 2 registros" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "2 registros creados",
      ),
    );
    expect(apiClient.post.mock.calls[0]?.[1]).toMatchObject({
      record: { data: { customer_name: "Ada" } },
      relations: [
        {
          relationId: "claims-contacts",
          rows: [{ data: { contact_name: "Ada contact" } }],
        },
      ],
    });
  });

  it("previews mapped values and creates only after explicit confirmation", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    render(
      <IntegrationRecords
        flow={flow}
        run={run}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    const collectionSelect = await screen.findByRole("combobox", {
      name: "Colección de Savia",
    });
    await user.selectOptions(collectionSelect, "claims");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Customer name" }),
      "/customer/name",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Amount" }),
      "/amount",
    );
    expect(
      screen.queryByRole("combobox", { name: "Valor para ID" }),
    ).toBeNull();
    expect(
      screen.queryByRole("combobox", { name: "Valor para Authorization" }),
    ).toBeNull();
    expect(
      screen.queryByRole("combobox", { name: "Valor para Access token" }),
    ).toBeNull();

    expect(screen.getByText(/"customer_name": "Ada"/)).toBeVisible();
    expect(
      screen.getByText(
        (_, element) =>
          (element?.tagName === "P" &&
            element.textContent?.includes(
              "Destino · Claims (claims). Se creará un registro con 2 campos mapeados.",
            )) ??
          false,
      ),
    ).toBeVisible();
    expect(screen.getByText(/Solo se guardan al confirmar/)).toBeVisible();
    expect(apiClient.post).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Confirmar y crear registro" }),
    );

    expect(apiClient.post).toHaveBeenCalledWith(
      "/v1/studio/101/api/records/claims",
      { customer_name: "Ada", amount: 1200 },
    );
    expect(JSON.stringify(apiClient.post.mock.calls[0]?.[1])).not.toContain(
      "response-secret",
    );
    expect(JSON.stringify(apiClient.post.mock.calls[0]?.[1])).not.toContain(
      "response-token",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Registro creado");
  });

  it("writes localized numbers and normalized ISO dates from the preview", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    const textRun: RequestRun = {
      ...run,
      result: {
        amount: "1.234,50",
        created_date: "2026-04-03T10:30:00-05:00",
      },
    };
    render(
      <IntegrationRecords
        flow={flow}
        run={textRun}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Amount" }),
      "/amount",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Transformar Amount" }),
      "localized_number",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Created date" }),
      "/created_date",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Transformar Created date" }),
      "iso_date",
    );
    expect(screen.getByText(/"amount": 1234.5/)).toBeVisible();
    expect(
      screen.getByText(/"created_date": "2026-04-03T15:30:00.000Z"/),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Confirmar y crear registro" }),
    );
    expect(apiClient.post).toHaveBeenCalledWith(
      "/v1/studio/101/api/records/claims",
      { amount: 1234.5, created_date: "2026-04-03T15:30:00.000Z" },
    );
  });

  it("loads a versioned target and confirms an update through the Studio API", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    render(
      <IntegrationRecords
        flow={flow}
        run={run}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    await user.click(
      screen.getByRole("radio", { name: "Actualizar registro" }),
    );
    await user.type(
      screen.getByLabelText("ID del registro existente"),
      "record-1",
    );
    await user.click(screen.getByRole("button", { name: "Cargar destino" }));
    expect(await screen.findByText(/Registro cargado/)).toBeVisible();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Customer name" }),
      "/customer/name",
    );
    expect(screen.getByText('"Old"')).toBeVisible();
    expect(screen.getByText('"Ada"')).toBeVisible();
    expect(screen.queryByText(/hidden-test-value/)).toBeNull();
    expect(apiClient.patch).not.toHaveBeenCalled();
    expect(screen.getByText(/"id": "record-1"/)).toBeVisible();
    expect(screen.getByText(/"_version": 7/)).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Confirmar y actualizar registro" }),
    );
    expect(apiClient.patch).toHaveBeenCalledWith(
      "/v1/studio/101/api/records/claims/record-1",
      { customer_name: "Ada", amount: 1200, _version: 7 },
    );
  });

  it("discards a target response after the requested record ID changes", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    let resolveTarget!: (value: { data: Record<string, unknown> }) => void;
    apiClient.get.mockImplementation((path: string) => {
      if (path.endsWith("/objects"))
        return Promise.resolve({ data: [collection] });
      return new Promise((resolve) => {
        resolveTarget = resolve;
      });
    });
    render(
      <IntegrationRecords
        flow={flow}
        run={run}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    await user.click(
      screen.getByRole("radio", { name: "Actualizar registro" }),
    );
    const idInput = screen.getByLabelText("ID del registro existente");
    await user.type(idInput, "record-1");
    await user.click(screen.getByRole("button", { name: "Cargar destino" }));
    expect(await screen.findByText("Cargando datos…")).toBeVisible();
    expect(apiClient.get).toHaveBeenCalledWith(
      "/v1/studio/101/api/records/claims/record-1",
    );
    await user.clear(idInput);
    await user.type(idInput, "record-2");
    await act(async () => {
      resolveTarget({
        data: { id: "record-1", _version: 7, customer_name: "Old" },
      });
    });
    expect(screen.queryByText(/Registro cargado/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Confirmar y actualizar registro" }),
    ).toBeDisabled();
  });

  it.each([
    { label: "a different ID", record: { id: "record-1", _version: 7 } },
    { label: "no ID", record: { _version: 7 } },
  ])("rejects a target response with $label", async ({ record }) => {
    const user = userEvent.setup();
    const apiClient = client();
    apiClient.get.mockImplementation(async (path: string) =>
      path.endsWith("/objects") ? { data: [collection] } : { data: record },
    );
    render(
      <IntegrationRecords
        flow={flow}
        run={run}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    await user.click(
      screen.getByRole("radio", { name: "Actualizar registro" }),
    );
    await user.type(
      screen.getByLabelText("ID del registro existente"),
      "record-2",
    );
    await user.click(screen.getByRole("button", { name: "Cargar destino" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "no coincide con el ID solicitado",
    );
    expect(
      screen.getByRole("button", { name: "Confirmar y actualizar registro" }),
    ).toBeDisabled();
  });

  it("does not restore a saved mapping over edits made while recovery is pending", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    let resolveRead!: (value: unknown) => void;
    apiClient.request.mockImplementation(
      async (_path: string, init?: RequestInit) => {
        if (init?.method === "GET")
          return new Promise((resolve) => {
            resolveRead = resolve;
          });
        return { ok: true };
      },
    );
    render(
      <IntegrationRecords
        flow={flow}
        run={run}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await screen.findByRole("option", { name: "Claims · claims" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Customer name" }),
      "",
    );
    await user.click(screen.getByRole("button", { name: "Recuperar mapeo" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Valor para Customer name" }),
      "/customer/name",
    );
    await act(async () => {
      resolveRead({
        value: {
          collection: "claims",
          mapping: { customer_name: "/amount" },
        },
      });
    });
    expect(
      screen.getByRole("combobox", { name: "Valor para Customer name" }),
    ).toHaveValue("/customer/name");
    expect(screen.queryByText(/Mapeo recuperado/)).toBeNull();
  });

  it("ignores a recovery error after the record ID changes", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    let rejectRead!: (reason: Error) => void;
    apiClient.request.mockImplementation(
      async (_path: string, init?: RequestInit) => {
        if (init?.method === "GET")
          return new Promise((_resolve, reject) => {
            rejectRead = reject;
          });
        return { ok: true };
      },
    );
    render(
      <IntegrationRecords
        flow={flow}
        run={run}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await screen.findByRole("option", { name: "Claims · claims" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    await user.click(
      screen.getByRole("radio", { name: "Actualizar registro" }),
    );
    await user.click(screen.getByRole("button", { name: "Recuperar mapeo" }));
    await user.type(
      screen.getByLabelText("ID del registro existente"),
      "record-2",
    );
    await act(async () => {
      rejectRead(new Error("stale recovery failure"));
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not call Studio when tenant scope is invalid", async () => {
    const apiClient = client();
    render(
      <IntegrationRecords
        flow={flow}
        run={run}
        tenant="tenant:0"
        working={false}
        apiClient={apiClient}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("tenant válido");
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("reuses collection write capabilities to disable disallowed creates", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    apiClient.get.mockResolvedValue({
      data: [
        {
          ...collection,
          config: {
            ...collection.config,
            studio: {
              capabilities: {
                list: true,
                read: true,
                create: false,
                update: true,
                delete: false,
                schema: false,
                customFields: false,
              },
            },
          },
        },
      ],
    });
    render(
      <IntegrationRecords
        flow={flow}
        run={run}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await screen.findByRole("option", { name: "Claims · claims" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    const confirm = screen.getByRole("button", {
      name: "Confirmar y crear registro",
    });
    expect(confirm).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("no permite crear");
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("recovers and stores only field pointers, never record data or IDs", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    render(
      <IntegrationRecords
        flow={flow}
        run={run}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Colección de Savia" }),
      "claims",
    );
    await user.click(screen.getByRole("button", { name: "Recuperar mapeo" }));
    expect(await screen.findByText(/Mapeo recuperado/)).toBeVisible();
    expect(screen.getByText(/"customer_name": "Ada"/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Guardar mapeo" }));
    const [path, init] = apiClient.request.mock.calls.find(
      ([, request]) => request?.method === "PUT",
    )!;
    expect(path).toContain("workspace/mapping%3Aclaims-flow");
    const saved = JSON.parse(String(init?.body));
    expect(saved).toEqual({
      collection: "claims",
      mapping: { customer_name: "/customer/name" },
    });
    expect(JSON.stringify(saved)).not.toContain("Ada");
    expect(JSON.stringify(saved)).not.toContain("1200");
    expect(JSON.stringify(saved)).not.toContain("record-1");
  });
});

it("transforms dropped lists and persists only the mapping recipe", async () => {
  const user = userEvent.setup(),
    apiClient = client();
  render(
    <IntegrationRecords
      flow={flow}
      tenant="tenant:101"
      working={false}
      apiClient={apiClient}
      run={{
        ...run,
        result: {
          items: [{ cost: 4 }, { cost: 6 }],
          credentials: { hidden: "private" },
          customer: { name: "Ada" },
        },
      }}
    />,
  );
  await user.selectOptions(
    await screen.findByLabelText("Colección de Savia"),
    "claims",
  );
  const target = screen.getByLabelText("Valor para Amount");
  const { fireEvent } = await import("@testing-library/react");
  fireEvent.drop(target, {
    dataTransfer: { getData: () => "list:/items/cost" },
  });
  expect(
    screen.getByRole("button", { name: "Confirmar y crear registro" }),
  ).toBeDisabled();
  await user.selectOptions(screen.getByLabelText("Transformar Amount"), "sum");
  await user.selectOptions(
    screen.getByLabelText("Valor para Customer name"),
    "/customer/name",
  );
  await user.selectOptions(
    screen.getByLabelText("Transformar Customer name"),
    "upper",
  );
  expect(screen.getByText(/"amount": 10/)).toBeVisible();
  expect(screen.queryByText(/private/)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Guardar mapeo" }));
  const payload = String(apiClient.request.mock.calls[0][1]?.body);
  expect(JSON.parse(payload).operations).toEqual({
    amount: "sum",
    customer_name: "upper",
  });
  expect(payload).not.toContain("Ada");
  await user.click(
    screen.getByRole("button", { name: "Confirmar y crear registro" }),
  );
  expect(apiClient.post).toHaveBeenCalledWith(
    "/v1/studio/101/api/records/claims",
    { customer_name: "ADA", amount: 10 },
  );
});
