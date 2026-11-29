// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { render } from "./locale-test-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import RecordLinks from "../record-links";
import { api } from "../api";
import { createStudioQueryClient } from "../studio-query-cache";
import {
  makeConfig,
  type StudioObject,
  type StudioRecord,
} from "@savia/studio-shared/metadata";
vi.mock("../api", () => ({ api: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const object: StudioObject = {
  name: "clients",
  label: "Clientes",
  description: "",
  config: makeConfig({}),
};
const hubspotObject: StudioObject = {
  ...object,
  config: {
    ...object.config,
    studio: {
      collection: {
        sourceId: "hubspot",
        resource: "deals",
        kind: "crm",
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
    },
  },
};
const record = { id: "client/1" } as StudioRecord;
const group = {
  definition: { id: "rel1", storage: "local" },
  direction: "outgoing",
  targetObject: "agencies",
  targetLabel: "Agencias",
  label: "Agencia",
  records: [{ id: "a/1", label: "Agencia Norte" }],
  total: 1,
  canEdit: true,
};
function setup(studioObject: StudioObject = object) {
  const navigate = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RecordLinks
        object={studioObject}
        record={record}
        onNavigate={navigate}
      />
    </QueryClientProvider>,
  );
  return navigate;
}
it("navigates linked records and deletes only the association", async () => {
  vi.mocked(api).mockResolvedValue({ data: [group] });
  const navigate = setup();
  fireEvent.click(await screen.findByRole("button", { name: "Agencia Norte" }));
  expect(navigate).toHaveBeenCalledWith("agencies", "a/1");
  fireEvent.click(
    screen.getByRole("button", { name: "Desvincular Agencia Norte" }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/record-links/clients/client%2F1/rel1",
      "DELETE",
      { targetId: "a/1" },
    ),
  );
});
it("loads candidates without unsupported query filters and submits target id", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/records/")
      ? { data: [{ id: "a2", name: "Sur" }], total: 1 }
      : { data: [group] },
  );
  setup();
  fireEvent.click(
    await screen.findByRole("button", { name: "Vincular registro" }),
  );
  await screen.findByRole("option", { name: "Sur" });
  expect(api).toHaveBeenCalledWith(
    "/records/agencies?page=1&perPage=20",
    "GET",
    undefined,
    { signal: expect.any(AbortSignal) },
  );
  fireEvent.change(screen.getByLabelText("Registro de Agencias"), {
    target: { value: "a2" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Vincular", exact: true }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/record-links/clients/client%2F1/rel1",
      "POST",
      { targetId: "a2" },
    ),
  );
});
it.each(["missing from the refreshed page", "unavailable after disconnect"])(
  "requires a new selection when the link target is %s",
  async (scenario) => {
    const client = createStudioQueryClient();
    const previous = { id: "51", name: "Agencia anterior" };
    const current = { id: "52", name: "Agencia actual" };
    const disconnect = scenario === "unavailable after disconnect";
    const candidates = vi
      .fn()
      .mockResolvedValueOnce({ data: [previous], total: 21 });
    if (disconnect) {
      candidates.mockRejectedValueOnce(
        Object.assign(new Error("Connection unavailable"), {
          status: 409,
          code: "HUBSPOT_CONNECTION_UNAVAILABLE",
        }),
      );
    } else {
      candidates.mockResolvedValueOnce({ data: [current], total: 1 });
    }
    candidates
      .mockRejectedValueOnce(
        Object.assign(new Error("Temporary failure"), { status: 503 }),
      )
      .mockResolvedValueOnce({ data: [previous, current], total: 2 });
    vi.mocked(api).mockImplementation(async (path) =>
      path.startsWith("/records/") ? candidates() : { data: [group] },
    );
    render(
      <QueryClientProvider client={client}>
        <RecordLinks
          object={hubspotObject}
          record={{ id: "42" }}
          onNavigate={vi.fn()}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Vincular registro" }),
    );
    await screen.findByRole("option", { name: previous.name });
    const picker = screen.getByLabelText("Registro de Agencias");
    const submit = screen.getByRole("button", {
      name: "Vincular",
      exact: true,
    });
    fireEvent.change(picker, { target: { value: previous.id } });
    expect(submit).toBeEnabled();

    const { queryKey } = client
      .getQueryCache()
      .find({ queryKey: ["link-candidates"], exact: false })!;
    const savedPage = [...queryKey.slice(0, -1), 2];
    client.setQueryData(savedPage, { data: [previous], total: 21 });
    const refresh = () =>
      act(async () => client.invalidateQueries({ queryKey }));
    await refresh();
    if (disconnect) {
      expect(await screen.findByText("Connection unavailable")).toBeVisible();
      expect(client.getQueryData(savedPage)).toBeUndefined();
    } else {
      expect(
        await screen.findByRole("option", { name: current.name }),
      ).toBeInTheDocument();
    }
    expect(
      screen.queryByRole("option", { name: previous.name }),
    ).not.toBeInTheDocument();
    expect(picker).toHaveValue("");
    expect(submit).toBeDisabled();
    fireEvent.submit(picker.closest("form")!);
    expect(
      vi.mocked(api).mock.calls.some(([, method]) => method === "POST"),
    ).toBe(false);

    await refresh();
    expect(await screen.findByText("Temporary failure")).toBeVisible();
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(
      await screen.findByRole("option", { name: previous.name }),
    ).toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.change(picker, { target: { value: current.id } });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/record-links/clients/42/rel1",
        "POST",
        { targetId: current.id },
      ),
    );
  },
);
it("closes the selector when the relationship becomes read-only", async () => {
  const client = createStudioQueryClient();
  let canEdit = true;
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/records/")
      ? { data: [{ id: "51", name: "Agencia Norte" }], total: 1 }
      : { data: [{ ...group, canEdit }] },
  );
  render(
    <QueryClientProvider client={client}>
      <RecordLinks object={object} record={record} onNavigate={vi.fn()} />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Vincular registro" }),
  );
  await screen.findByRole("option", { name: "Agencia Norte" });
  fireEvent.change(screen.getByLabelText("Registro de Agencias"), {
    target: { value: "51" },
  });
  const refresh = () =>
    act(async () => client.invalidateQueries({ queryKey: ["record-links"] }));

  canEdit = false;
  await refresh();
  await waitFor(() =>
    expect(
      screen.queryByLabelText("Registro de Agencias"),
    ).not.toBeInTheDocument(),
  );
  expect(
    screen.queryByRole("button", { name: "Vincular registro" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Agencia Norte" })).toBeVisible();

  canEdit = true;
  await refresh();
  fireEvent.click(
    await screen.findByRole("button", { name: "Vincular registro" }),
  );
  expect(
    await screen.findByRole("option", { name: "Agencia Norte" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Vincular", exact: true }),
  ).toBeDisabled();
});
it("refreshes the picker after the server reports that the selected record is missing", async () => {
  const previous = { id: "51", name: "Agencia anterior" };
  const current = { id: "52", name: "Agencia actual" };
  let removed = false;
  let failedRefresh = false;
  const submitLink = vi.fn((values: unknown) => {
    if ((values as { targetId?: string }).targetId === previous.id) {
      removed = true;
      throw Object.assign(new Error("Target record is missing"), {
        status: 404,
      });
    }
    return { data: [group] };
  });
  vi.mocked(api).mockImplementation(async (path, method, data) => {
    if (method === "POST") return submitLink(data);
    if (path.startsWith("/records/")) {
      if (removed && !failedRefresh) {
        failedRefresh = true;
        throw Object.assign(new Error("Temporary refresh failure"), {
          status: 503,
        });
      }
      return { data: removed ? [current] : [previous], total: 1 };
    }
    return { data: [group] };
  });
  setup();
  fireEvent.click(
    await screen.findByRole("button", { name: "Vincular registro" }),
  );
  await screen.findByRole("option", { name: previous.name });
  const picker = screen.getByLabelText("Registro de Agencias");
  const submit = screen.getByRole("button", { name: "Vincular", exact: true });
  fireEvent.change(picker, { target: { value: previous.id } });
  fireEvent.click(submit);

  expect(await screen.findByText("Target record is missing")).toBeVisible();
  expect(await screen.findByText("Temporary refresh failure")).toBeVisible();
  expect(
    screen.queryByRole("option", { name: previous.name }),
  ).not.toBeInTheDocument();
  expect(submit).toBeDisabled();
  fireEvent.submit(picker.closest("form")!);
  expect(submitLink.mock.calls).toEqual([[{ targetId: previous.id }]]);
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(
    await screen.findByRole("option", { name: current.name }),
  ).toBeInTheDocument();
  fireEvent.change(picker, { target: { value: current.id } });
  fireEvent.click(submit);
  await waitFor(() =>
    expect(submitLink.mock.calls).toEqual([
      [{ targetId: previous.id }],
      [{ targetId: current.id }],
    ]),
  );
});
it("shows backend mutation errors without removing the record", async () => {
  vi.mocked(api).mockImplementation(async (_path, method) => {
    if (method === "DELETE") throw new Error("Relación administrada en origen");
    return { data: [group] };
  });
  setup();
  fireEvent.click(
    await screen.findByRole("button", { name: "Desvincular Agencia Norte" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Relación administrada en origen",
  );
  expect(screen.getByRole("button", { name: "Agencia Norte" })).toBeVisible();
});

it("keeps missing targets unlinkable without offering navigation", async () => {
  vi.mocked(api).mockResolvedValue({
    data: [
      {
        ...group,
        records: [
          { id: "gone", label: "Registro no disponible (gone)", missing: true },
        ],
      },
    ],
  });
  setup();
  expect(
    await screen.findByText("Registro no disponible (gone)"),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", {
      name: "Registro no disponible (gone)",
      exact: true,
    }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Desvincular Registro no disponible (gone)",
    }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/record-links/clients/client%2F1/rel1",
      "DELETE",
      { targetId: "gone" },
    ),
  );
});
it("shows the HubSpot empty state without suggesting local relationship configuration", async () => {
  vi.mocked(api).mockResolvedValue({ data: [] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordLinks
        object={hubspotObject}
        record={record}
        onNavigate={vi.fn()}
      />
    </QueryClientProvider>,
  );
  expect(
    await screen.findByText("No hay registros relacionados en HubSpot."),
  ).toBeVisible();
  expect(screen.queryByText(/Puedes definirlas/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Vincular registro" }),
  ).not.toBeInTheDocument();
});
it("reports unavailable HubSpot associations without hiding verified relationships", async () => {
  vi.mocked(api).mockResolvedValue({
    data: [group],
    hasUnavailableRelations: true,
  } as never);
  const navigate = setup(hubspotObject);

  expect(
    (
      await screen.findByText(
        "No se pudieron verificar todas las relaciones en HubSpot.",
      )
    ).closest('[role="alert"]'),
  ).toBeVisible();
  expect(
    screen.queryByText("No hay registros relacionados en HubSpot."),
  ).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Agencia Norte" }));
  expect(navigate).toHaveBeenCalledWith("agencies", "a/1");
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
});
it("keeps previously verified rows through a temporary failure and discards them on disconnect", async () => {
  const client = createStudioQueryClient();
  const source = { id: "42" };
  const previous = { data: [{ ...group, total: 21 }] };
  const updated = {
    data: [{ ...group, records: [{ id: "92", label: "Agencia Sur" }] }],
  };
  vi.mocked(api)
    .mockResolvedValueOnce(previous)
    .mockRejectedValueOnce(
      Object.assign(new Error("Temporary failure"), { status: 503 }),
    )
    .mockRejectedValueOnce(
      Object.assign(new Error("Connection unavailable"), {
        status: 409,
        code: "HUBSPOT_CONNECTION_UNAVAILABLE",
      }),
    )
    .mockRejectedValueOnce(
      Object.assign(new Error("Temporary failure"), { status: 503 }),
    )
    .mockResolvedValueOnce(updated);
  render(
    <QueryClientProvider client={client}>
      <RecordLinks
        object={hubspotObject}
        record={source}
        onNavigate={vi.fn()}
      />
    </QueryClientProvider>,
  );
  expect(
    await screen.findByRole("button", { name: "Agencia Norte" }),
  ).toBeVisible();
  const { queryKey } = client
    .getQueryCache()
    .find({ queryKey: ["record-links"], exact: false })!;
  const savedPage = [...queryKey.slice(0, -2), 2, "all"];
  client.setQueryData(savedPage, previous);
  const refresh = () => act(async () => client.invalidateQueries({ queryKey }));

  await refresh();
  expect(await screen.findByText("Temporary failure")).toBeVisible();
  expect(screen.getByRole("button", { name: "Agencia Norte" })).toBeVisible();
  await refresh();
  expect(await screen.findByText("Connection unavailable")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Agencia Norte" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Vincular registro" }),
  ).not.toBeInTheDocument();
  expect(client.getQueryData(savedPage)).toBeUndefined();
  await refresh();
  expect(await screen.findByText("Temporary failure")).toBeVisible();
  expect(
    screen.queryByRole("tab", { name: /Agencia/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(
    await screen.findByRole("button", { name: "Agencia Sur" }),
  ).toBeVisible();
});
it("names the provider in an empty remote relation state", async () => {
  vi.mocked(api).mockResolvedValue({ data: [] });
  const salesforceObject = {
    ...object,
    config: {
      ...object.config,
      studio: {
        collection: {
          sourceId: "salesforce",
          resource: "contacts",
          kind: "crm" as const,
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
      },
    },
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordLinks
        object={salesforceObject}
        record={record}
        onNavigate={vi.fn()}
      />
    </QueryClientProvider>,
  );
  expect(
    await screen.findByText("No hay registros relacionados en Salesforce."),
  ).toBeVisible();
});
it("uses hasNextPage when a remote relationship has no exact total", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.includes("page=2")
      ? {
          data: [
            { ...group, records: [], total: undefined, hasNextPage: false },
          ],
        }
      : { data: [{ ...group, total: undefined, hasNextPage: true }] },
  );
  setup();
  await screen.findByRole("button", { name: "Agencia Norte" });
  expect(document.querySelector(".record-links-tab-count")).toBeNull();
  const next = screen.getByRole("button", { name: "Siguiente" });
  expect(next).toBeEnabled();
  fireEvent.click(next);
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/record-links/clients/client%2F1?page=2&perPage=20&includeRecords=true",
      "GET",
      undefined,
      { signal: expect.any(AbortSignal) },
    ),
  );
});
it("labels HubSpot contact candidates by their full name before their email", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/records/")
      ? {
          data: [
            {
              id: "contact-1",
              firstname: "Ana",
              lastname: "López",
              email: "ana@example.test",
            },
          ],
          total: 1,
        }
      : { data: [group] },
  );
  setup();
  fireEvent.click(
    await screen.findByRole("button", { name: "Vincular registro" }),
  );
  expect(
    await screen.findByRole("option", { name: "Ana López" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("option", { name: "ana@example.test" }),
  ).not.toBeInTheDocument();
});

it("shows one related-record group at a time through tabs", async () => {
  const secondGroup = {
    ...group,
    definition: { id: "rel2", storage: "native" },
    targetObject: "contacts",
    targetLabel: "Contactos",
    label: "Contacto",
    readOnlyReason: "Identidad sincronizada con HubSpot.",
    records: [{ id: "c/1", label: "Ana López" }],
  };
  vi.mocked(api).mockResolvedValue({ data: [group, secondGroup] });
  setup();

  expect(await screen.findByRole("tab", { name: /Agencia/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(
    screen.queryByText("Relación nativa · administrada en su origen"),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText("Identidad sincronizada con HubSpot."),
  ).not.toBeInTheDocument();
  expect(screen.getByText("Agencia Norte")).toBeVisible();
  expect(screen.queryByText("Ana López")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("tab", { name: /Contacto/ }));
  expect(
    screen.queryByText("Relación nativa · administrada en su origen"),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText("Identidad sincronizada con HubSpot."),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: /Contacto/ }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("Ana López")).toBeVisible();
  expect(screen.queryByText("Agencia Norte")).not.toBeInTheDocument();
});

it("renders the active relation as a table and destroys it when another relation is selected", async () => {
  const tableGroup = {
    ...group,
    targetColumns: [
      { key: "name", label: "Nombre" },
      { key: "email", label: "Correo" },
    ],
    records: [
      {
        id: "a/1",
        label: "Agencia Norte",
        data: { id: "a/1", name: "Agencia Norte", email: "ana@example.test" },
      },
    ],
  };
  const secondGroup = {
    ...tableGroup,
    definition: { id: "rel2", storage: "native" },
    targetObject: "contacts",
    targetLabel: "Contactos",
    label: "Contacto",
    records: [
      {
        id: "c/1",
        label: "Ana López",
        data: { id: "c/1", firstname: "Ana", lastname: "López" },
      },
    ],
    targetColumns: [
      { key: "firstname", label: "Nombres" },
      { key: "lastname", label: "Apellidos" },
    ],
  };
  vi.mocked(api).mockResolvedValue({ data: [tableGroup, secondGroup] });
  setup();

  expect(await screen.findByRole("table", { name: /Agencia/ })).toBeVisible();
  expect(screen.getByRole("columnheader", { name: "Nombre" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "Agencia Norte" })).toBeVisible();
  expect(
    screen.queryByRole("table", { name: /Contacto/ }),
  ).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("tab", { name: /Contacto/ }));

  await waitFor(() => {
    expect(
      screen.queryByRole("table", { name: /Agencia/ }),
    ).not.toBeInTheDocument();
  });
  expect(await screen.findByRole("table", { name: /Contacto/ })).toBeVisible();
  expect(screen.getByRole("columnheader", { name: "Nombres" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "Ana" })).toBeVisible();
});

it("shows arrows and scrolls overflowing relation tabs and tables", async () => {
  const tableGroup = {
    ...group,
    targetColumns: [
      { key: "name", label: "Nombre" },
      { key: "email", label: "Correo" },
    ],
    records: [
      {
        id: "a/1",
        label: "Agencia Norte",
        data: { id: "a/1", name: "Agencia Norte", email: "ana@example.test" },
      },
    ],
  };
  const secondGroup = {
    ...tableGroup,
    definition: { id: "rel2", storage: "native" },
    targetObject: "contacts",
    targetLabel: "Contactos",
    label: "Contacto",
  };
  vi.mocked(api).mockResolvedValue({ data: [tableGroup, secondGroup] });
  setup();

  const tablist = await screen.findByRole("tablist");
  Object.defineProperties(tablist, {
    scrollWidth: { configurable: true, value: 900 },
    clientWidth: { configurable: true, value: 320 },
    scrollLeft: { configurable: true, writable: true, value: 0 },
  });
  const tabScrollBy = vi.fn();
  Object.defineProperty(tablist, "scrollBy", {
    configurable: true,
    value: tabScrollBy,
  });
  fireEvent.scroll(tablist);

  const tabsRight = await screen.findByRole("button", {
    name: "Ver tabs a la derecha",
  });
  expect(tabsRight).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Ver tabs a la izquierda" }),
  ).not.toBeInTheDocument();
  fireEvent.click(tabsRight);
  expect(tabScrollBy).toHaveBeenCalledWith(
    expect.objectContaining({ left: expect.any(Number) }),
  );

  const tableViewport = screen
    .getByRole("table", { name: /Agencia/ })
    .closest(".related-records-table") as HTMLElement;
  Object.defineProperties(tableViewport, {
    scrollWidth: { configurable: true, value: 1200 },
    clientWidth: { configurable: true, value: 500 },
    scrollLeft: { configurable: true, writable: true, value: 0 },
  });
  const tableScrollBy = vi.fn();
  Object.defineProperty(tableViewport, "scrollBy", {
    configurable: true,
    value: tableScrollBy,
  });
  fireEvent.scroll(tableViewport);

  const columnsRight = await screen.findByRole("button", {
    name: "Ver columnas a la derecha",
  });
  expect(columnsRight).toBeVisible();
  fireEvent.click(columnsRight);
  expect(tableScrollBy).toHaveBeenCalledWith(
    expect.objectContaining({ left: expect.any(Number) }),
  );
});
