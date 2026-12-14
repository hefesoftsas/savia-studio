import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { render } from "./locale-test-render";
import { afterEach, expect, it, vi } from "vitest";
import RequestPageGenerator from "../request-page-generator";
import { configSchema } from "@savia/studio-shared/metadata";

const request = vi.hoisted(() => vi.fn());
const requestCrud = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => vi.fn());

vi.mock("../api", () => ({ api }));

vi.mock("../request-page-api", () => ({
  requestPageApi: request,
  requestCrudCatalog: requestCrud,
}));

afterEach(() => {
  cleanup();
  request.mockReset();
  requestCrud.mockReset();
  api.mockReset();
});

const catalog = {
  paths: {
    "/api/flows/quote/runs": {
      post: {
        operationId: "execute_quote",
        summary: "Cotizar auto",
        "x-savia-kind": "request",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                properties: {
                  input: {
                    properties: {
                      "sample_request.vehicle.plate": { type: "string" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/api/flows/vehicle-by-plate/runs": {
      post: {
        operationId: "execute_vehicle_by_plate",
        summary: "Consultar vehículo por placa",
        "x-savia-kind": "lookup",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                properties: {
                  input: {
                    properties: {
                      plate: {
                        type: "string",
                        "x-savia-field": {
                          bind: "sample_request.vehicle.plate",
                          output: { year: "/data/vehicle/year" },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/api/flows/list-runs/runs": {
      post: {
        operationId: "list_rows",
        summary: "Listar registros",
        "x-savia-kind": "crud_list",
      },
    },
    "/api/flows/create-runs/runs": {
      post: {
        operationId: "create_row",
        summary: "Crear registro",
        "x-savia-kind": "crud_create",
      },
    },
    "/api/flows/update-runs/runs": {
      post: {
        operationId: "update_row",
        summary: "Actualizar registro",
        "x-savia-kind": "crud_update",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                properties: {
                  input: { properties: { id: { type: "string" } } },
                },
              },
            },
          },
        },
      },
    },
    "/api/flows/delete-runs/runs": {
      post: {
        operationId: "delete_row",
        summary: "Eliminar registro",
        "x-savia-kind": "crud_delete",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                properties: {
                  input: { properties: { id: { type: "string" } } },
                },
              },
            },
          },
        },
      },
    },
  },
};

it("keeps lookups out of submit operations and reports the selected operation", async () => {
  request.mockResolvedValue(catalog);

  render(<RequestPageGenerator onCreated={vi.fn(async () => undefined)} />);

  const submitOperations = await screen.findByRole("group", {
    name: "Operaciones al enviar el formulario",
  });
  const lookups = screen.getByRole("group", {
    name: "Consultas para completar campos",
  });

  expect(
    within(submitOperations).queryByText("Consultar vehículo por placa"),
  ).not.toBeInTheDocument();
  expect(
    within(lookups).getByText("Consultar vehículo por placa"),
  ).toBeInTheDocument();
  expect(submitOperations.querySelector(".max-h-52")).toBeInTheDocument();
  expect(screen.getByRole("status").parentElement).not.toHaveClass("sticky");

  fireEvent.click(
    within(submitOperations).getByText("Cotizar auto").closest("label")!,
  );

  expect(screen.getByRole("status")).toHaveTextContent(
    "1 operación seleccionada",
  );
  expect(screen.getByRole("button", { name: "Generar página" })).toBeEnabled();
});

it("shows explicit CRUD flow and row mapping controls in CRUD mode", async () => {
  request.mockResolvedValue(catalog);
  requestCrud.mockResolvedValue(catalog);

  render(<RequestPageGenerator onCreated={vi.fn(async () => undefined)} />);

  fireEvent.click(await screen.findByRole("radio", { name: "CRUD" }));

  expect(
    screen.getByRole("group", { name: "Acciones de la pantalla" }),
  ).toBeInTheDocument();
  const list = screen.getByRole("combobox", { name: "Listar registros" });
  const create = screen.getByRole("combobox", { name: "Crear registro" });
  const update = screen.getByRole("combobox", { name: "Actualizar registro" });
  const remove = screen.getByRole("combobox", { name: "Eliminar registro" });
  expect(list).toHaveValue("");
  expect(create).toHaveValue("");
  expect(update).toHaveValue("");
  expect(remove).toHaveValue("");
  expect(
    await within(list).findByRole("option", {
      name: "Listar registros",
    }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("textbox", { name: "Campo ID de Savia" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Ajustes avanzados"));
  expect(
    screen.getByRole("textbox", { name: "Campo ID de Savia" }),
  ).toHaveValue("record_id");
  expect(
    screen.getByRole("textbox", { name: "Propiedad ID en la fila" }),
  ).toHaveValue("id");
  expect(
    screen.getByRole("textbox", { name: "Ruta de filas JSON Pointer" }),
  ).toHaveValue("");
  const generate = screen.getByRole("button", { name: "Generar página" });
  expect(generate).toBeDisabled();
  fireEvent.change(list, { target: { value: "list-runs" } });
  fireEvent.change(create, { target: { value: "create-runs" } });
  fireEvent.change(update, { target: { value: "update-runs" } });
  fireEvent.change(remove, { target: { value: "delete-runs" } });
  expect(generate).toBeEnabled();

  api.mockResolvedValue({ data: { name: "cotizador" } });
  fireEvent.click(screen.getByText("Usar una respuesta JSON"));
  fireEvent.change(
    screen.getByRole("textbox", { name: "Usar una respuesta JSON" }),
    {
      target: {
        value: JSON.stringify([
          { id: "1", unitPrice: 9, version: 1 },
          { id: "2", inStock: false },
        ]),
      },
    },
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Detectar desde el JSON" }),
  );
  await screen.findByText("unitPrice");
  fireEvent.click(generate);
  await waitFor(() => expect(api).toHaveBeenCalled());
  const saved = api.mock.calls[0][2];
  expect(configSchema.safeParse(saved.config).success).toBe(true);
  expect(saved.config.studio.requestPage.crud.responseFields).toEqual({
    record_id: "id",
    unit_price: "unitPrice",
    request_version: "version",
    in_stock: "inStock",
  });
  expect(saved.config.fields.unit_price).toMatchObject({
    type: "Number",
    readOnly: true,
  });
  expect(saved.config.fields.in_stock).toMatchObject({
    type: "Toggle",
    readOnly: true,
  });
});

it("requires a selected operation that provides the lookup field", async () => {
  request.mockResolvedValue(catalog);

  render(<RequestPageGenerator onCreated={vi.fn(async () => undefined)} />);

  const submitOperations = await screen.findByRole("group", {
    name: "Operaciones al enviar el formulario",
  });
  const lookup = screen
    .getByText("Consultar vehículo por placa")
    .closest("label")!
    .querySelector("input") as HTMLInputElement;

  expect(lookup).toBeDisabled();

  const quote = within(submitOperations)
    .getByText("Cotizar auto")
    .closest("label")!;
  fireEvent.click(quote);
  expect(lookup).toBeEnabled();

  fireEvent.click(lookup);
  expect(lookup).toBeChecked();
  fireEvent.click(quote);

  await waitFor(() => expect(lookup).not.toBeChecked());
});

it("edits existing CRUD mappings without resetting screen metadata or fields", async () => {
  request.mockRejectedValue(new Error("form catalog should not load"));
  requestCrud.mockResolvedValue({
    paths: {
      "/api/flows/list-runs/runs": {
        post: {
          operationId: "list_rows",
          summary: "Listar registros",
          "x-savia-kind": "crud_list",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  properties: {
                    input: {
                      properties: { customer_name: { type: "string" } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/flows/create-runs/runs": {
        post: {
          operationId: "create_row",
          summary: "Crear registro",
          "x-savia-kind": "crud_create",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  properties: {
                    input: {
                      properties: { customer_name: { type: "string" } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/flows/update-runs/runs": {
        post: {
          operationId: "update_row",
          summary: "Actualizar registro",
          "x-savia-kind": "crud_update",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  properties: {
                    input: {
                      properties: {
                        id: { type: "string" },
                        customer_name: { type: "string" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/flows/delete-runs/runs": {
        post: {
          operationId: "delete_row",
          summary: "Eliminar registro",
          "x-savia-kind": "crud_delete",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  properties: {
                    input: { properties: { id: { type: "string" } } },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  api.mockResolvedValue({
    data: { name: "customers", label: "Clientes", version: 5 },
  });
  const existing = {
    name: "customers",
    label: "Clientes",
    description: "Existing description",
    version: 4,
    config: {
      version: 2,
      fields: {
        customer_name: {
          type: "Textbox",
          label: "Nombre personalizado",
          required: false,
          config: { placeholder: "Nombre" },
        },
        legacy_note: { type: "Textarea", label: "Nota", required: false },
      },
      fieldOrder: ["legacy_note", "customer_name"],
      studio: {
        columns: 2 as const,
        screen: { icon: "users", section: "crm" },
        requestPage: {
          version: 1,
          source: "savia-request",
          submitLabel: "Guardar",
          actions: [],
          resultLayout: "cards",
          resultColumns: [{ key: "customer_name", label: "Cliente" }],
          crud: {
            list: "list-runs",
            create: "create-runs",
            update: "update-runs",
            delete: "delete-runs",
            idField: "record_id",
            rowIdKey: "id",
            rowsPointer: "/data/items",
            responseFields: { customer_name: "customer_name" },
          },
        },
      },
    },
  } as any;

  render(
    <RequestPageGenerator
      embedded
      existing={existing}
      onCreated={vi.fn(async () => undefined)}
    />,
  );

  expect(
    await screen.findByRole("combobox", { name: "Listar registros" }),
  ).toHaveValue("list-runs");
  expect(
    screen.queryByRole("radio", { name: "Formulario" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("textbox", { name: "Nombre de la página" }),
  ).not.toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
  expect(screen.getByText("Nombre personalizado")).toBeVisible();

  const list = screen.getByRole("combobox", { name: "Listar registros" });
  fireEvent.change(list, { target: { value: "list-runs" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));

  await waitFor(() => expect(api).toHaveBeenCalled());
  const [path, method, saved] = api.mock.calls[0];
  expect(path).toBe("/objects/customers");
  expect(method).toBe("PUT");
  expect(saved.version).toBe(4);
  expect(saved.label).toBe("Clientes");
  expect(saved.description).toBe("Existing description");
  expect(saved.config.studio.columns).toBe(2);
  expect(saved.config.studio.screen).toEqual({ icon: "users", section: "crm" });
  expect(saved.config.studio.requestPage.resultLayout).toBe("cards");
  expect(saved.config.studio.requestPage.resultColumns).toEqual([
    { key: "customer_name", label: "Cliente" },
  ]);
  expect(saved.config.fields.customer_name).toEqual(
    existing.config.fields.customer_name,
  );
  expect(saved.config.fields.customer_name.label).toBe("Nombre personalizado");
  expect(saved.config.fields.legacy_note).toEqual(
    existing.config.fields.legacy_note,
  );
  expect(saved.config.fieldOrder).toEqual([
    "legacy_note",
    "customer_name",
    "record_id",
  ]);
});
