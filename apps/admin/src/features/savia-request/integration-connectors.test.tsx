import { MemoryRouter } from "react-router-dom";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import type { ApiClient } from "@/api/api-client";
import type { RequestFlow } from "./types";
import { IntegrationConnectors } from "./integration-connectors";
afterEach(cleanup);
const flow: RequestFlow = {
  name: "Lookup",
  id: "lookup",
  input: { city: "private default" },
  variables: [],
  versions: [],
  steps: [],
  description: "",
};
const item = {
  name: "Lookup",
  id: "lookup",
  revision: "published",
  actions: [
    { flowId: "lookup", name: "Lookup", versionId: "one", inputs: ["city"] },
  ],
  allowLive: false,
  permission: "manage",
  readRoles: [],
  runRoles: [],
  employees: [],
};
function mount(entries: unknown[]) {
  const get = vi.fn().mockResolvedValue(entries);
  const put = vi.fn().mockResolvedValue(item);
  const post = vi.fn().mockResolvedValue({ status: "success" });
  render(
    <MemoryRouter>
      <IntegrationConnectors
        apiClient={{ get, put, post } as unknown as ApiClient}
        flow={flow}
        flows={[flow]}
        working={false}
        tenant="tenant:101"
      />
    </MemoryRouter>,
  );
  return { get, put, post };
}
it("publishes with no default grants or live traffic, then tests an action using explicit input", async () => {
  const { put, post } = mount([]);
  fireEvent.click(
    await screen.findByRole("button", { name: "Publicar conector" }),
  );
  await screen.findByText("Documentación interactiva");
  expect(put).toHaveBeenCalledWith(
    "/v1/savia-request/api/connectors/lookup?tenant=tenant%3A101",
    expect.objectContaining({
      flowIds: ["lookup"],
      allowLive: false,
      readRoles: [],
      runRoles: [],
      employees: [],
    }),
  );
  expect(screen.getByLabelText("city")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("city"), {
    target: { value: "sample" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Probar simulación" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/v1/savia-request/api/connectors/lookup/actions/lookup?tenant=tenant%3A101",
      { revision: "published", mode: "mock", input: { city: "sample" } },
    ),
  );
  await screen.findByText("Inspeccionar respuesta");
});
it("offers documentation without execution or edit controls for readers", async () => {
  mount([{ ...item, permission: "read", allowLive: true }]);
  await screen.findByRole("button", { name: "Ver OpenAPI" });
  expect(screen.queryByText("Probar simulación")).toBeNull();
  expect(screen.queryByText("Ejecutar en vivo")).toBeNull();
  expect(screen.queryByText("Editar acciones y permisos")).toBeNull();
});

it("opens a shared link without requesting flow drafts or management privileges", async () => {
  const { SharedRequestConnector } = await import("./integration-connectors");
  const get = vi.fn().mockResolvedValue([{ ...item, permission: "execute" }]);
  render(
    <MemoryRouter
      initialEntries={["/savia-request/shared?tenantId=101&connector=lookup"]}
    >
      <SharedRequestConnector client={{ get } as unknown as ApiClient} />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole("button", { name: "Probar simulación" }),
  ).toBeEnabled();
  expect(screen.queryByText("Editar acciones y permisos")).toBeNull();
  expect(get).toHaveBeenCalledExactlyOnceWith(
    "/v1/savia-request/api/connectors?tenant=tenant%3A101",
    expect.anything(),
  );
});

it("shows the per-tenant OpenAPI download without copying typed input into the example", async () => {
  const { get, post } = mount([item]);
  const input = await screen.findByLabelText("city");
  fireEvent.change(input, { target: { value: "private-text" } });
  get.mockResolvedValueOnce({ openapi: "3.1.0", paths: {} });
  fireEvent.click(screen.getByRole("button", { name: "Ver OpenAPI" }));
  const download = await screen.findByRole("link", {
    name: "Descargar OpenAPI",
  });
  expect(download).toHaveAttribute("download", "lookup.openapi.json");
  expect(get).toHaveBeenLastCalledWith(
    "/v1/savia-request/api/connectors/lookup/openapi.json?tenant=tenant%3A101",
  );
  expect(document.querySelector("details pre")?.textContent).not.toContain(
    "private-text",
  );
  expect(post).not.toHaveBeenCalled();
});

it("shows field drift, dependent forms and affected workflow versions without publishing", async () => {
  const { get, put, post } = mount([item]);
  const check = await screen.findByRole("button", {
    name: "Revisar cambios e impacto",
  });
  get.mockResolvedValueOnce({
    revision: item.revision,
    actions: [
      {
        flowId: "lookup",
        versionId: "one",
        latest: "two",
        added: ["town"],
        removed: ["city"],
      },
    ],
    workflows: ["Auto lookup"],
    forms: ["quote"],
    truncated: false,
  });
  fireEvent.click(check);
  expect(await screen.findByText(/Entradas retiradas · city/)).toBeVisible();
  expect(screen.getByText(/Entradas nuevas · town/)).toBeVisible();
  expect(screen.getByText(/Auto lookup/)).toBeVisible();
  expect(screen.getByText(/quote/)).toBeVisible();
  expect(put).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});
it("browses and filters tenant grants by action without opening a draft", async () => {
  const { SharedRequestConnector } = await import("./integration-connectors");
  const get = vi.fn().mockResolvedValue([
    { ...item, name: "Sales", permission: "read" },
    {
      ...item,
      id: "billing",
      name: "Billing",
      actions: [{ flowId: "bill", name: "Invoice" }],
    },
  ]);
  render(
    <MemoryRouter initialEntries={["/savia-request/shared?tenantId=101"]}>
      <SharedRequestConnector client={{ get } as unknown as ApiClient} />
    </MemoryRouter>,
  );
  fireEvent.change(await screen.findByLabelText("Buscar conector o acción"), {
    target: { value: "look" },
  });
  expect(screen.getByRole("link", { name: /Sales/ })).toHaveAttribute(
    "href",
    "/savia-request/shared?tenantId=101&connector=lookup",
  );
  expect(screen.queryByText("Billing")).toBeNull();
  expect(get).toHaveBeenCalledTimes(1);
});
