// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "./locale-test-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import RecordDetail from "../record-detail";
import { api } from "../api";
import { setStudioRuntime } from "../runtime";
import { makeConfig } from "@savia/studio-shared/metadata";
vi.mock("../api", () => ({
  api: vi.fn(),
  studioFetch: vi.fn(),
  downloadCrm: vi.fn(),
}));
vi.mock("../record-links", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../record-links")>();
  return { ...actual, default: () => <div>CRM relationships content</div> };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  setStudioRuntime({});
});
const hubspotDealRecord = { id: "deal-1", dealname: "Renovación anual" };
const hubspotContactRelation = {
  definition: { id: "contacts", storage: "native" },
  direction: "outgoing",
  targetObject: "contacts",
  targetLabel: "Contactos",
  label: "Contactos",
  records: [],
  total: 0,
  canEdit: false,
};
function hubspotDealConfig() {
  const config = makeConfig({
    dealname: { type: "Textbox", label: "Nombre" },
  });
  config.studio = {
    collection: {
      kind: "crm",
      sourceId: "hubspot",
      resource: "deals",
      capabilities: {
        list: true,
        read: true,
        create: false,
        update: false,
        delete: false,
        schema: false,
        customFields: false,
      },
    },
  };
  return config;
}
function renderHubSpotDealDetail() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RecordDetail
        object={{
          name: "deals",
          label: "Negocios",
          description: "",
          config: hubspotDealConfig(),
        }}
        record={hubspotDealRecord}
        onEdit={vi.fn()}
        onClose={vi.fn()}
        onRefresh={vi.fn()}
        onNavigate={vi.fn()}
      />
    </QueryClientProvider>,
  );
}
it("keeps CRM associations in their own tab and shows option labels in information", async () => {
  setStudioRuntime({ apiBasePath: "/v1/studio/5" });
  const record = { id: "1", dealname: "Renovación anual", pipeline: "default" };
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/record-links/")
      ? {
          data: [
            {
              definition: { id: "contacts", storage: "native" },
              direction: "outgoing",
              targetObject: "contacts",
              targetLabel: "Contactos",
              label: "Contactos",
              records: [],
              total: 1,
              canEdit: false,
            },
          ],
        }
      : { data: { record, relations: [] } },
  );
  const config = makeConfig({
    dealname: { type: "Textbox", label: "Nombre" },
    pipeline: {
      type: "Dropdown",
      label: "Pipeline",
      options: [{ value: "default", label: "Ventas" }],
    },
  });
  config.studio = {
    collection: {
      kind: "crm",
      sourceId: "hubspot",
      resource: "deals",
      capabilities: {
        list: true,
        read: true,
        create: false,
        update: false,
        delete: false,
        schema: false,
        customFields: false,
      },
    },
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordDetail
        object={{ name: "deals", label: "Negocios", description: "", config }}
        record={record}
        onEdit={vi.fn()}
        onClose={vi.fn()}
        onRefresh={vi.fn()}
        onNavigate={vi.fn()}
      />
    </QueryClientProvider>,
  );
  expect(
    await screen.findByRole("heading", { name: "Renovación anual" }),
  ).toBeVisible();
  expect(screen.queryByText("Ficha del registro")).not.toBeInTheDocument();
  expect(await screen.findByText("Ventas")).toBeVisible();
  expect(screen.queryByText("default")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Relaciones" }),
  ).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: /Contactos/ }));
  expect(await screen.findByText("CRM relationships content")).toBeVisible();
});

it("shows unreadable HubSpot relation metadata when no verified relation tabs exist", async () => {
  setStudioRuntime({ apiBasePath: "/v1/studio/5" });
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/record-links/")
      ? ({ data: [], hasUnavailableRelations: true } as never)
      : { data: { record: hubspotDealRecord, relations: [] } },
  );
  renderHubSpotDealDetail();

  fireEvent.click(await screen.findByRole("button", { name: "Relaciones" }));
  expect(
    (
      await screen.findByText(
        "No se pudieron verificar todas las relaciones en HubSpot.",
      )
    ).closest('[role="alert"]'),
  ).toBeVisible();
});

it("keeps verified HubSpot relation tabs when some relation metadata is unavailable", async () => {
  setStudioRuntime({ apiBasePath: "/v1/studio/5" });
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/record-links/")
      ? ({
          data: [hubspotContactRelation],
          hasUnavailableRelations: true,
        } as never)
      : { data: { record: hubspotDealRecord, relations: [] } },
  );
  renderHubSpotDealDetail();

  fireEvent.click(await screen.findByRole("button", { name: /Contactos/ }));
  expect(await screen.findByText("CRM relationships content")).toBeVisible();
  expect(
    (
      await screen.findByText(
        "No se pudieron verificar todas las relaciones en HubSpot.",
      )
    ).closest('[role="alert"]'),
  ).toBeVisible();
});

it("selects the first verified relation tab after retry clears a partial metadata result", async () => {
  setStudioRuntime({ apiBasePath: "/v1/studio/5" });
  let metadataReads = 0;
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.startsWith("/record-links/")) {
      if (path.includes("includeRecords=false")) {
        metadataReads += 1;
        return metadataReads === 1
          ? ({ data: [], hasUnavailableRelations: true } as never)
          : ({ data: [hubspotContactRelation] } as never);
      }
      return { data: [hubspotContactRelation] } as never;
    }
    return { data: { record: hubspotDealRecord, relations: [] } };
  });
  renderHubSpotDealDetail();

  fireEvent.click(await screen.findByRole("button", { name: "Relaciones" }));
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));

  expect(
    await screen.findByRole("button", { name: /Contactos/ }),
  ).toHaveAttribute("aria-current", "page");
  expect(await screen.findByText("CRM relationships content")).toBeVisible();
  expect(
    screen.queryByText(
      "No se pudieron verificar todas las relaciones en HubSpot.",
    ),
  ).not.toBeInTheDocument();
});

it("shows declarative quote details and opens the selected detail", async () => {
  setStudioRuntime({ apiBasePath: "/v1/studio/0" });
  const record = { id: "quote-1", name: "COT-20260917-P3ZJ" };
  const onNavigate = vi.fn();
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.startsWith("/record-links/")) return { data: [] } as never;
    if (path.startsWith("/record-detail/"))
      return {
        data: {
          record,
          relations: [
            {
              object: "cotizaciones_detalle",
              label: "Detalles de cotización",
              field: "cotizacion",
              fieldLabel: "Cotización",
              direction: "incoming",
              total: 1,
              records: [
                {
                  id: "detail-1",
                  name: "COT-20260917-P3ZJ · Example Gamma · Integral",
                },
              ],
            },
          ],
        },
      } as never;
    return { data: [] } as never;
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordDetail
        object={{
          name: "cotizaciones",
          label: "Cotizaciones",
          description: "",
          config: makeConfig({
            name: { type: "Textbox", label: "Nombre" },
          }),
        }}
        record={record}
        onEdit={vi.fn()}
        onClose={vi.fn()}
        onNavigate={onNavigate}
        onRefresh={vi.fn()}
      />
    </QueryClientProvider>,
  );

  fireEvent.click(
    await screen.findByRole("button", { name: /Detalles de cotización/ }),
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Abrir COT-20260917-P3ZJ · Example Gamma · Integral",
    }),
  );

  expect(onNavigate).toHaveBeenCalledWith("cotizaciones_detalle", "detail-1");
});

it("shows a right arrow when the record detail tabs overflow", async () => {
  setStudioRuntime({ apiBasePath: "/v1/studio/5" });
  const record = { id: "1", dealname: "Renovación anual" };
  const relations = Array.from({ length: 10 }, (_, index) => ({
    definition: { id: `relation-${index}`, storage: "native" },
    direction: "outgoing",
    targetObject: "contacts",
    targetLabel: "Contactos",
    label: `Relación ${index + 1}`,
    records: [],
    total: index,
    canEdit: false,
  }));
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/record-links/")
      ? { data: relations }
      : { data: { record, relations: [] } },
  );
  const config = makeConfig({ dealname: { type: "Textbox", label: "Nombre" } });
  config.studio = {
    collection: {
      kind: "crm",
      sourceId: "hubspot",
      resource: "deals",
      capabilities: {
        list: true,
        read: true,
        create: false,
        update: false,
        delete: false,
        schema: false,
        customFields: false,
      },
    },
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordDetail
        object={{ name: "deals", label: "Negocios", description: "", config }}
        record={record}
        onEdit={vi.fn()}
        onClose={vi.fn()}
        onRefresh={vi.fn()}
        onNavigate={vi.fn()}
      />
    </QueryClientProvider>,
  );

  const tabLabel = await screen.findByText("Relación 1", { exact: true });
  const tablist = tabLabel.closest(".op-tabs-scroll") as HTMLElement;
  Object.defineProperties(tablist, {
    scrollWidth: { configurable: true, value: 1200 },
    clientWidth: { configurable: true, value: 500 },
    scrollLeft: { configurable: true, writable: true, value: 0 },
  });
  const scrollBy = vi.fn();
  Object.defineProperty(tablist, "scrollBy", {
    configurable: true,
    value: scrollBy,
  });
  fireEvent.scroll(tablist);

  const rightArrow = await screen.findByRole("button", {
    name: "Ver tabs a la derecha",
  });
  expect(rightArrow).toBeVisible();
  fireEvent.click(rightArrow);
  expect(scrollBy).toHaveBeenCalledWith(
    expect.objectContaining({ left: expect.any(Number) }),
  );
});
it("reloads the source before duplication and refuses stale data after an access failure", async () => {
  const record = { id: "source", name: "Old" };
  const onDuplicate = vi.fn();
  vi.mocked(api).mockResolvedValue({ data: { record, relations: [] } });
  const object = {
    name: "local",
    label: "Local",
    description: "",
    config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
  };
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RecordDetail
        object={object}
        record={record}
        onEdit={vi.fn()}
        onDuplicate={onDuplicate}
        onClose={vi.fn()}
        onRefresh={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const button = await screen.findByRole("button", { name: "Duplicar" });
  vi.mocked(api).mockRejectedValueOnce(new Error("Acceso denegado"));
  fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("Acceso denegado");
  expect(onDuplicate).not.toHaveBeenCalled();
  vi.mocked(api).mockResolvedValue({
    data: { record: { ...record, name: "Current" }, relations: [] },
  });
  fireEvent.click(button);
  await waitFor(() =>
    expect(onDuplicate).toHaveBeenCalledWith({ ...record, name: "Current" }),
  );
  expect(record.name).toBe("Old");
  expect(vi.mocked(api).mock.calls.every((call) => !call[1])).toBe(true);
});
