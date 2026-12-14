import { describe, expect, it } from "vitest";
import {
  generateRequestPage,
  importRequestCrudDefinition,
  importRequestCrudFields,
  requestCrudRows,
  requestPageSchema,
} from "../src/request-page";

const flows = {
  list: {},
  create: { title: { type: "string" } },
  update: { recordId: { type: "string" }, title: { type: "string" } },
  delete: { id: { type: "string" } },
};
const document = {
  paths: Object.fromEntries(
    Object.entries(flows).map(([role, properties]) => [
      `/api/flows/${role}/runs`,
      {
        post: {
          operationId: `execute_${role}`,
          requestBody: {
            content: {
              "application/json": {
                schema: { properties: { input: { properties } } },
              },
            },
          },
        },
      },
    ]),
  ),
};
const crud = {
  list: "list",
  create: "create",
  update: "update",
  delete: "delete",
  idField: "record_id",
  rowIdKey: "id",
  rowsPointer: "/products",
};
const options = {
  name: "demo_products",
  label: "Products",
  operationIds: [],
  crud,
};

describe("Request CRUD screens", () => {
  it("derives response columns from a schema and preserves write-only fields", () => {
    const object = importRequestCrudFields(
      generateRequestPage(document, options),
      [{ id: "first", title: "Original", price: "10" }],
    );
    const result = importRequestCrudDefinition(object, {
      type: "object",
      properties: {
        products: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              price: { type: "number" },
              active: { type: ["boolean", "null"] },
              available: { type: "string", format: "date" },
            },
          },
        },
      },
    });
    expect(result.config.fields).toMatchObject({
      price: { type: "Number", label: "price", readOnly: true },
      active: { type: "Toggle", readOnly: true },
      available: { type: "DateControl", readOnly: true },
    });
    expect(result.config.fields.title?.readOnly).toBeUndefined();
    expect(result.config.studio?.requestPage?.crud?.responseFields).toEqual({
      record_id: "id",
      title: "title",
      price: "price",
      active: "active",
      available: "available",
    });
  });

  it("uses a typed List response in OpenAPI and drops stale column mappings", () => {
    const catalog = structuredClone(document);
    Object.assign(catalog.paths["/api/flows/list/runs"].post, {
      responses: {
        "200": {
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  products: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        id: { type: "string" },
                        quantity: { type: "integer" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const generated = generateRequestPage(catalog, options);
    expect(generated.config.fields.quantity?.type).toBe("Number");
    const draft = importRequestCrudFields(generated, [
      { id: "demo", retired: "old column" },
    ]);
    const refreshed = importRequestCrudDefinition(draft, {
      type: "object",
      properties: {
        products: {
          type: "array",
          items: { properties: { id: { type: "string" } } },
        },
      },
    });
    expect(refreshed.config.studio?.requestPage?.crud?.responseFields).toEqual({
      record_id: "id",
    });
    expect(refreshed.config.fields.retired?.label).toBe("retired");
  });
  it("binds the four roles and maps differing edit and delete inputs to the same row ID", () => {
    const object = generateRequestPage(document, options);
    const config = requestPageSchema.parse(object.config.studio?.requestPage);
    expect(config.crud).toEqual(crud);
    expect(
      config.actions.find((action) => action.id === "delete")?.input,
    ).toEqual({
      id: "record_id",
    });
  });

  it("rejects a reused flow across roles", () => {
    expect(() =>
      generateRequestPage(document, {
        ...options,
        crud: { ...crud, create: "update" },
      }),
    ).toThrow();
  });

  it("selects rows and rejects response shapes without a unique external identifier", () => {
    const rows = [
      { id: 1, title: "One" },
      { id: "2", title: "Two" },
    ];
    expect(requestCrudRows({ products: rows }, crud)).toEqual(rows);
    expect(requestCrudRows(rows, { ...crud, rowsPointer: "" })).toEqual(rows);
    expect(() => requestCrudRows({ items: rows }, crud)).toThrow();
    expect(() =>
      requestCrudRows({ products: [{ id: 1 }, { id: "1" }] }, crud),
    ).toThrow();
    expect(() =>
      requestCrudRows({ products: [{ title: "Missing ID" }] }, crud),
    ).toThrow();
  });
});
