// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { render } from "./studio-test-render";
import userEvent from "@testing-library/user-event";
import Root from "../app";
import { setStudioRuntime } from "../runtime";
import { makeConfig } from "@savia/studio-shared/metadata";
import { createStudioQueryClient } from "../studio-query-cache";
import { getListObjectsQueryKey } from "../generated/studio";

afterEach(() => {
  cleanup();
  setStudioRuntime({ embedded: false });
  window.history.replaceState(null, "", "/");
});

const screens = [
  {
    name: "clientes",
    label: "Clientes",
    description: "",
    version: 1,
    config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
  },
];

it("opens tenant screen creation without an optional business service", async () => {
  const transport = vi.fn(async (path: string) => {
    if (path.startsWith("/api/business/"))
      return Response.json(
        { error: "El servicio de esta colección no está disponible." },
        { status: 503 },
      );
    return Response.json({ data: [] });
  });
  setStudioRuntime({
    embedded: true,
    businessSetupEnabled: true,
    transport,
  });

  render(<Root embedded search="tenantId=6&view=new-object" />);

  expect(await screen.findByRole("dialog")).toBeVisible();
  expect(
    screen.queryByText("No pudimos conectar con Studio"),
  ).not.toBeInTheDocument();
  expect(transport).toHaveBeenCalledWith("/api/bootstrap", { method: "POST" });
  expect(
    transport.mock.calls.some(([path]) => path === "/api/business/setup"),
  ).toBe(false);
});

it("separates menu ordering from screen settings and keeps section creation compact", async () => {
  const user = userEvent.setup();
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects") return Response.json({ data: screens });
    return Response.json({ data: {} });
  });
  setStudioRuntime({
    embedded: true,
    businessSetupEnabled: false,
    transport,
  });

  render(<Root embedded search="object=clientes&view=screens" />);

  const menuOrderTab = await screen.findByRole("tab", {
    name: "Orden del menú",
  });
  const screensTab = screen.getByRole("tab", { name: "Pantallas" });
  expect(menuOrderTab).toHaveAttribute("aria-selected", "true");
  expect(
    screen.queryByRole("columnheader", { name: "Pantalla" }),
  ).not.toBeInTheDocument();

  const addSection = await screen.findByRole("button", {
    name: "Agregar sección",
  });
  expect(addSection).toHaveTextContent("");
  await user.hover(addSection);
  expect(await screen.findByRole("tooltip")).toHaveTextContent(
    "Agregar sección",
  );

  await user.click(screensTab);
  expect(screensTab).toHaveAttribute("aria-selected", "true");
  expect(
    await screen.findByRole("columnheader", { name: "Pantalla" }),
  ).toBeVisible();
});

it("keeps the selected management tab in the URL", async () => {
  const user = userEvent.setup();
  setStudioRuntime({
    embedded: true,
    businessSetupEnabled: false,
    transport: async (path: string) =>
      Response.json({ data: path === "/api/objects" ? screens : {} }),
  });
  window.history.replaceState(
    null,
    "",
    "/?object=clientes&view=screens&tab=screens",
  );

  render(<Root embedded search="object=clientes&view=screens&tab=screens" />);

  const menuOrderTab = await screen.findByRole("tab", {
    name: "Orden del menú",
  });
  expect(screen.getByRole("tab", { name: "Pantallas" })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await user.click(menuOrderTab);
  expect(window.location.search).toBe("?object=clientes&view=screens&tab=menu");
});

it("updates the shared screen catalog when another version wins a settings save", async () => {
  const user = userEvent.setup();
  const client = createStudioQueryClient();
  const latest = {
    ...screens[0],
    version: 2,
    config: {
      ...screens[0].config,
      studio: { screen: { createMode: "drawer-long" } },
    },
  };
  const currentCatalog = { data: [latest], menuLayoutRevision: "current" };
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects")
      return Response.json(
        init?.cache === "no-store" ? currentCatalog : { data: screens },
      );
    if (path === "/api/objects/clientes/screen" && init?.method === "PATCH")
      return Response.json({ error: "La pantalla cambió." }, { status: 409 });
    return Response.json({ data: [] });
  });
  setStudioRuntime({ embedded: true, businessSetupEnabled: false, transport });
  render(
    <Root
      embedded
      search="object=clientes&view=screen-settings"
      queryClient={client}
    />,
  );

  const createMode = await screen.findByRole("combobox", {
    name: "Abrir Nuevo registro de Clientes en",
  });
  await user.selectOptions(createMode, "page");

  await waitFor(() =>
    expect(client.getQueryData(getListObjectsQueryKey())).toEqual(
      currentCatalog,
    ),
  );
  expect(createMode).toHaveValue("drawer-long");
  expect(
    transport.mock.calls.filter(
      ([path, init]) =>
        path === "/api/objects/clientes/screen" && init?.method === "PATCH",
    ),
  ).toHaveLength(1);
});

it("links to the dedicated plugin page without rendering the inventory in Screens", async () => {
  setStudioRuntime({
    embedded: true,
    businessSetupEnabled: false,
    transport: async (path: string) =>
      Response.json({ data: path === "/api/objects" ? screens : [] }),
  });

  render(<Root embedded search="object=clientes&view=admin&tab=packages" />);

  expect(await screen.findByRole("link", { name: /Plugins/ })).toHaveAttribute(
    "href",
    "#/plugins?tenantId=0",
  );
  expect(screen.queryByRole("heading", { name: "Mis plugins" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Extensiones" })).toBeNull();
});

it("returns direct screen removal to the screen settings tab", async () => {
  const user = userEvent.setup();
  setStudioRuntime({
    embedded: true,
    businessSetupEnabled: false,
    transport: async (path: string) =>
      Response.json({ data: path === "/api/objects" ? screens : {} }),
  });

  render(<Root embedded search="object=clientes&view=remove-screen" />);

  await user.click(await screen.findByRole("button", { name: "Cancelar" }));
  expect(await screen.findByRole("tab", { name: "Pantallas" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

it.each([
  ["operations", "reports", "Reportes"],
  ["operations", "workflows", "Flujos de trabajo"],
  ["operations", "automations", "Automatizaciones"],
  ["operations", "import", "Importar y exportar"],
  ["operations", "tasks", "Seguimiento"],
  ["admin", "packages", "Funcionalidades"],
  ["admin", "extensions", "Funcionalidades"],
])(
  "opens %s deep links on %s and preserves context when changing tabs",
  async (view, tab, label) => {
    const user = userEvent.setup();
    setStudioRuntime({
      embedded: true,
      businessSetupEnabled: false,
      transport: async (path: string) =>
        Response.json({ data: path === "/api/objects" ? screens : [] }),
    });
    const initialSearch = `tenantId=6&object=clientes&view=${view}&tab=${tab}`;
    const { rerender } = render(<Root embedded search={initialSearch} />);
    const selectedTab = await screen.findByRole(
      view === "admin" ? "tab" : "button",
      { name: label },
    );
    expect(selectedTab).toHaveAttribute(
      view === "admin" ? "aria-selected" : "aria-current",
      view === "admin" ? "true" : "page",
    );
    await user.click(
      screen.getByRole(view === "admin" ? "tab" : "button", {
        name: view === "admin" ? "Pantallas" : "Seguimiento",
      }),
    );
    const params = new URLSearchParams(window.location.search);
    expect(params.get("tenantId")).toBe("6");
    expect(params.get("tab")).toBe(view === "admin" ? "screens" : "tasks");
    rerender(<Root embedded search={params.toString()} />);
    rerender(<Root embedded search={initialSearch} />);
    expect(
      await screen.findByRole(view === "admin" ? "tab" : "button", {
        name: label,
      }),
    ).toHaveAttribute(
      view === "admin" ? "aria-selected" : "aria-current",
      view === "admin" ? "true" : "page",
    );
  },
);

it.each([
  ["operations&tab=workflows", "Trabajo y resultados", "Flujos de trabajo"],
  ["operations&tab=reports", "Trabajo y resultados", "Reportes"],
  ["integrations", "De API a herramienta.", null],
  ["audit", "Historial de cambios", null],
])("opens tenant tool %s without any screens", async (view, heading, tab) => {
  setStudioRuntime({
    embedded: true,
    businessSetupEnabled: false,
    transport: async () => Response.json({ data: [] }),
  });
  render(<Root embedded search={`tenantId=6&view=${view}`} />);
  expect(await screen.findByRole("heading", { name: heading })).toBeVisible();
  if (tab)
    expect(screen.getByRole("button", { name: tab })).toHaveAttribute(
      "aria-current",
      "page",
    );
  expect(
    screen.queryByRole("region", { name: "Administrar pantallas" }),
  ).not.toBeInTheDocument();
});
