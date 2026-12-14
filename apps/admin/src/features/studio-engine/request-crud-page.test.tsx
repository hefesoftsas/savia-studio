import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { CoreAdminContext, memoryStore } from "ra-core";
import { dataProvider } from "./api";
import userEvent from "@testing-library/user-event";
import { render } from "./test/locale-test-render";
import RequestPage from "./request-page";
import { setStudioRuntime } from "./runtime";
import { requestPageSchema } from "@savia/studio-shared/request-page";
import type { StudioObject } from "@savia/studio-shared/metadata";

afterEach(() => {
  cleanup();
  setStudioRuntime({ embedded: false });
});

describe("request page CRUD runtime", () => {
  it("loads records, edits mapped values, binds the external id, and refreshes after writes", async () => {
    const user = userEvent.setup();
    const page: StudioObject = {
      name: "people",
      label: "People",
      description: "",
      config: {
        version: 2,
        fields: {
          name: { type: "Textbox", label: "Name", required: true },
          age: { type: "Number", label: "Age" },
          product_id: { type: "Textbox", label: "Product ID" },
          record_id: { type: "Textbox", label: "External ID" },
          provider_status: {
            type: "Textbox",
            label: "Provider status",
            readOnly: true,
          },
        },
        fieldOrder: [
          "provider_status",
          "name",
          "age",
          "product_id",
          "record_id",
        ],
        studio: {
          requestPage: requestPageSchema.parse({
            version: 1,
            source: "savia-request",
            resultColumns: [],
            crud: {
              list: "list",
              create: "create",
              update: "update",
              delete: "delete",
              idField: "record_id",
              rowIdKey: "id",
              rowsPointer: "/people",
              responseFields: { provider_status: "providerStatus" },
            },
            actions: [
              {
                id: "list",
                label: "List",
                operationId: "list",
                kind: "submit",
                input: {},
              },
              {
                id: "create",
                label: "Create",
                operationId: "create",
                kind: "submit",
                input: {
                  person_name: "name",
                  person_age: "age",
                  productId: "product_id",
                },
              },
              {
                id: "update",
                label: "Update",
                operationId: "update",
                kind: "submit",
                input: {
                  person_name: "name",
                  person_age: "age",
                  productId: "product_id",
                  person_id: "record_id",
                },
              },
              {
                id: "delete",
                label: "Delete",
                operationId: "delete",
                kind: "submit",
                input: { person_id: "record_id" },
              },
            ],
          }),
        },
      },
    };
    let rows = [
      {
        id: "external-1",
        name: "Ada",
        age: 32,
        productId: "P-1",
        providerStatus: "Active",
      },
    ];
    const actionCalls: Array<{
      actionId: string;
      values: Record<string, unknown>;
    }> = [];
    let markSessionCreateStarted: (() => void) | undefined;
    let finishSessionCreate: (() => void) | undefined;
    const sessionCreateStarted = new Promise<void>((resolve) => {
      markSessionCreateStarted = resolve;
    });
    const sessionCreateResponse = new Promise<void>((resolve) => {
      finishSessionCreate = resolve;
    });
    const transport = vi.fn(async (_path: string, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      actionCalls.push({ actionId: request.actionId, values: request.values });
      if (request.actionId === "list") {
        return Response.json({
          id: request.id,
          status: "complete",
          result: { status: "success", data: rows },
        });
      }
      if (request.actionId === "create") {
        if (request.values.name === "Session switch") {
          markSessionCreateStarted?.();
          await sessionCreateResponse;
        }
        rows.push({
          id: "external-2",
          name: request.values.name,
          age: request.values.age,
          productId: request.values.product_id,
          providerStatus: "Pending",
        });
      }
      if (request.actionId === "delete") {
        rows = rows.filter((row) => row.id !== request.values.record_id);
      }
      if (request.actionId === "update") {
        expect(request.values.record_id).toBe("external-1");
        rows = [
          {
            ...rows[0],
            name: request.values.name,
            age: request.values.age,
            productId: request.values.product_id,
          },
        ];
      }
      return Response.json({
        id: request.id,
        status: "complete",
        result: { status: "success", data: [] },
      });
    });
    const runtime = {
      embedded: true,
      tenantId: 15,
      requestTransport: transport,
      transport: vi.fn(async (path) => {
        if (path.endsWith("/views/people")) return Response.json({ data: [] });
        throw new Error("Unexpected collection transport: " + path);
      }),
    };
    setStudioRuntime(runtime);

    render(
      <CoreAdminContext
        dataProvider={dataProvider}
        store={memoryStore({ locale: "es" })}
      >
        <RequestPage object={page} />
      </CoreAdminContext>,
    );
    await screen.findByText("Ada");
    expect(screen.getAllByRole("columnheader")[0]).toHaveTextContent(
      "Provider status",
    );
    expect(screen.getByRole("cell", { name: "Active" })).toBeInTheDocument();
    const search = screen.getByRole("textbox", { name: "Buscar en people" });
    expect(screen.getByRole("button", { name: "Filtros" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Configurar vista" }),
    ).toBeVisible();
    await user.type(search, "missing");
    await screen.findByText("No hay registros para mostrar");
    await user.clear(search);
    await screen.findByText("Ada");
    await user.click(screen.getByRole("button", { name: "Filtros" }));
    await user.click(screen.getByRole("button", { name: "Añadir filtro" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Operador del filtro 1" }),
      "startsWith",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Valor del filtro 1" }),
      "Pending",
    );
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    await screen.findByText("No hay registros para mostrar");
    await user.click(screen.getByRole("button", { name: "Filtros" }));
    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    await screen.findByText("Ada");
    await user.click(screen.getByRole("button", { name: "Editar Ada" }));
    expect(
      screen.queryByRole("textbox", { name: "Provider status" }),
    ).not.toBeInTheDocument();
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Ada Lovelace");
    await user.click(screen.getByRole("button", { name: "Guardar registro" }));
    await screen.findByText("Ada Lovelace");
    await waitFor(() =>
      expect(
        actionCalls.filter((call) => call.actionId === "list"),
      ).toHaveLength(2),
    );
    expect(
      actionCalls.find((call) => call.actionId === "update")?.values,
    ).toEqual({
      name: "Ada Lovelace",
      age: 32,
      product_id: "P-1",
      record_id: "external-1",
    });

    await user.click(screen.getByRole("button", { name: "Nuevo" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Grace");
    await user.click(screen.getByRole("button", { name: "Guardar registro" }));
    await screen.findByText("Grace");
    expect(
      actionCalls.find((call) => call.actionId === "create")?.values.name,
    ).toBe("Grace");
    await user.click(screen.getByRole("button", { name: "Eliminar Grace" }));
    await user.click(
      screen.getByRole("button", { name: "Eliminar permanentemente" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Grace")).not.toBeInTheDocument(),
    );
    expect(
      actionCalls.find((call) => call.actionId === "delete")?.values,
    ).toEqual({ record_id: "external-2" });

    await user.click(screen.getByRole("button", { name: "Nuevo" }));
    await user.type(
      screen.getByRole("textbox", { name: "Name" }),
      "Session switch",
    );
    await user.click(screen.getByRole("button", { name: "Guardar registro" }));
    await sessionCreateStarted;
    setStudioRuntime({ ...runtime, sessionGeneration: 1 });
    finishSessionCreate?.();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(
        "Session switch",
      ),
    );
    expect(
      screen.getByRole("button", { name: "Guardar registro" }),
    ).toBeVisible();
  });
});
