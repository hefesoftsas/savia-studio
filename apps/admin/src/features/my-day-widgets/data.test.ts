import { describe, expect, it, vi } from "vitest";
import {
  describeWidgetCollection,
  listWidgetCollections,
  normalizeCollections,
  normalizeSchema,
  widgetDeepLink,
  type ObjectsResponse,
} from "./data";
import type { MyDayWidget } from "@savia/studio-shared/my-day-widgets";
import type { ApiClient } from "@/api/api-client";
import { rotateSessionScope } from "@/auth/session-scope";
import { prefetchWidgetCatalogs } from "../workspace-catalog/catalog-read";

const response: ObjectsResponse = {
  data: [
    {
      name: "contracts",
      label: "Contratos",
      count: 42,
      config: {
        fields: { estado: { type: "Dropdown", label: "Estado" } },
        studio: {},
      },
    },
    {
      name: "hidden_one",
      label: "Oculta",
      hidden: true,
      config: { fields: {} },
    },
    {
      name: "form_only",
      label: "Formulario",
      config: { fields: {}, studio: { requestPage: {} } },
    },
    { label: "Sin nombre", config: { fields: {} } },
  ],
};

it("shares a pending collection catalog without cancelling another widget", async () => {
  let resolve!: (result: ObjectsResponse) => void;
  const request = new Promise<ObjectsResponse>((done) => {
    resolve = done;
  });
  const get = vi.fn().mockReturnValueOnce(request).mockResolvedValue(response);
  const client = { get } as unknown as ApiClient;
  const controller = new AbortController();
  const path = "/v1/studio/0";
  const first = describeWidgetCollection(client, path, "contracts", {
    signal: controller.signal,
    shareOpeningRead: true,
  });
  const second = listWidgetCollections(client, path, {
    shareOpeningRead: true,
  });
  const cancelled = expect(first).rejects.toMatchObject({ name: "AbortError" });
  controller.abort();
  resolve(response);
  await cancelled;
  await expect(second).resolves.toHaveLength(1);
  expect(get).toHaveBeenCalledTimes(1);
  await expect(
    describeWidgetCollection(client, path, "contracts"),
  ).resolves.toMatchObject({ name: "contracts" });
  expect(get).toHaveBeenCalledTimes(2);
});

it("reuses a completed startup catalog only for opening widgets in the same session", async () => {
  const get = vi.fn().mockResolvedValue(response);
  const client = { get } as unknown as ApiClient;
  const apiBasePath = "/v1/studio/0";
  const widget = {
    id: "contracts",
    kind: "items",
    apiBasePath,
    collection: "contracts",
  } as const;
  await prefetchWidgetCatalogs(client, [widget, { ...widget, id: "other" }]);
  await expect(
    describeWidgetCollection(client, apiBasePath, "contracts", {
      shareOpeningRead: true,
    }),
  ).resolves.toMatchObject({ name: "contracts" });
  await expect(
    listWidgetCollections(client, apiBasePath, { shareOpeningRead: true }),
  ).resolves.toHaveLength(1);
  expect(get).toHaveBeenCalledTimes(1);

  rotateSessionScope("principal-change");
  await listWidgetCollections(client, apiBasePath, { shareOpeningRead: true });
  expect(get).toHaveBeenCalledTimes(2);
});

describe("normalizeCollections", () => {
  it("shows catalog counts for local collections only", () => {
    const collections = normalizeCollections("/v1/studio/0", {
      data: [
        { name: "Local", count: 0 },
        {
          name: "Salesforce",
          count: 0,
          config: {
            studio: { collection: { kind: "crm", sourceId: "salesforce" } },
          },
        },
        {
          name: "PostgreSQL",
          count: 4,
          config: {
            studio: { collection: { kind: "postgres", sourceId: "db" } },
          },
        },
      ],
    });
    expect(
      collections.find((collection) => collection.name === "Local")?.count,
    ).toBe(0);
    expect(
      collections.find((collection) => collection.name === "Salesforce")?.count,
    ).toBeUndefined();
    expect(
      collections.find((collection) => collection.name === "PostgreSQL")?.count,
    ).toBeUndefined();
  });

  it("keeps visible collections sorted by label", () => {
    const collections = normalizeCollections("/v1/studio/0", response);
    expect(collections.map((entry) => entry.name)).toEqual(["contracts"]);
    expect(collections[0]).toMatchObject({
      apiBasePath: "/v1/studio/0",
      label: "Contratos",
      count: 42,
    });
  });
});

describe("normalizeSchema", () => {
  it("extracts typed fields", () => {
    expect(normalizeSchema("/v1/studio/0", response, "contracts")).toEqual({
      apiBasePath: "/v1/studio/0",
      name: "contracts",
      label: "Contratos",
      fields: [{ name: "estado", label: "Estado", type: "Dropdown" }],
    });
  });

  it("returns undefined for hidden or unknown collections", () => {
    expect(
      normalizeSchema("/v1/studio/0", response, "hidden_one"),
    ).toBeUndefined();
    expect(
      normalizeSchema("/v1/studio/0", response, "missing"),
    ).toBeUndefined();
  });

  it.each([
    "jsonapi",
    "postgres",
    "mysql",
    "mssql",
    "mongodb",
    "mcp",
    "domain",
  ])("marks bound %s collections as list-only for widget summaries", (kind) => {
    const metadata = {
      data: [
        { name: "contacts", config: { studio: { collection: { kind } } } },
      ],
    };
    expect(
      normalizeSchema("/v1/studio/14", metadata, "contacts"),
    ).toMatchObject({
      summarySupported: false,
    });
  });
});

describe("widgetDeepLink", () => {
  it("links tenant widgets to the studio screen", () => {
    expect(
      widgetDeepLink({
        id: "w_1",
        apiBasePath: "/v1/studio/0",
        collection: "contracts",
        kind: "summary",
      } as MyDayWidget),
    ).toBe("/studio?tenantId=0&object=contracts");
  });

  it("links legacy dynamic CRM widgets with tenantId", () => {
    expect(
      widgetDeepLink({
        id: "w_2",
        apiBasePath: "/v1/dynamic-crm/101",
        collection: "clientes",
        kind: "items",
      } as MyDayWidget),
    ).toBe("/studio?tenantId=101&object=clientes");
  });

  it("links tenant widgets on the canonical /v1/studio base", () => {
    expect(
      widgetDeepLink({
        id: "w_3",
        apiBasePath: "/v1/studio/101",
        collection: "clientes",
        kind: "items",
      } as MyDayWidget),
    ).toBe("/studio?tenantId=101&object=clientes");
  });
});
