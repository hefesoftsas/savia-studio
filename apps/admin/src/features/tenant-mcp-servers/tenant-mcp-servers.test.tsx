import { StoreContextProvider, memoryStore } from "ra-core";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClient } from "@/api/api-client";
import { TenantMcpServersPanel } from "./tenant-mcp-servers";
import { operationSummary } from "./operation-labels";
import type { TenantMcpServer } from "./tenant-mcp-servers-client";

const operations = [
  {
    id: "records.list",
    name: "List records",
    description: "Search records",
    group: "Records",
    write: false,
  },
  {
    id: "records.create",
    name: "Create records",
    description: "Add a record",
    group: "Records",
    write: true,
  },
  {
    id: "plugin.inspect",
    name: "Inspect plugin",
    description: "Read plugin metadata",
    group: "Plugins",
    write: false,
    plugin: "catalog",
  },
];

function panel(api: ApiClient, tenantId: number) {
  return (
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <TenantMcpServersPanel api={api} tenantId={tenantId} />
    </StoreContextProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("creates from a preset, edits tools, copies the URL, disables and deletes", async () => {
  const user = userEvent.setup();
  let servers: TenantMcpServer[] = [];
  const requests: Array<{ method: string; path: string; body: unknown }> = [];
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async (url, init) => {
      const path = new URL(String(url)).pathname;
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method, path, body });
      if (method === "POST") {
        servers = [
          {
            id: "server-1",
            revision: 1,
            ...body,
            url: "https://mcp.test/tenant/12/server-1",
          },
        ];
        return Response.json({ data: { id: "server-1" } }, { status: 201 });
      }
      if (method === "PUT") {
        servers = servers.map((server) => ({ ...server, ...body }));
        return Response.json({ data: { id: "server-1" } });
      }
      if (method === "DELETE") {
        servers = [];
        return Response.json({ data: { id: "server-1" } });
      }
      return Response.json({
        data: {
          servers,
          operations,
          presets: [
            {
              name: "Plugin tools",
              operations: ["plugin.inspect"],
              plugin: "catalog",
            },
          ],
        },
      });
    },
  });

  render(panel(api, 12));
  await user.click(await screen.findByRole("button", { name: "New server" }));
  expect(screen.getByRole("button", { name: "Create server" })).toBeDisabled();
  await user.selectOptions(screen.getByLabelText("Start from"), "0");
  expect(screen.getByLabelText("Server name")).toHaveValue("Plugin tools");
  expect(
    screen.queryByRole("checkbox", { name: /Read plugin metadata/ }),
  ).toBeNull();
  await user.click(
    screen.getByRole("button", { name: /Plugins.*1 of 1 selected/ }),
  );
  await user.click(
    screen.getByRole("button", { name: "Show technical details" }),
  );
  expect(
    screen.getByRole("checkbox", { name: /Inspect plugin/ }),
  ).toBeChecked();
  await user.clear(screen.getByLabelText("Server name"));
  await user.type(screen.getByLabelText("Server name"), "Research");
  await user.type(screen.getByLabelText("Search tools"), "create");
  expect(screen.queryByRole("checkbox", { name: /List records/ })).toBeNull();
  const write = screen.getByRole("checkbox", { name: /Create records/ });
  expect(
    within(write.closest("label")!).getByText("Write access"),
  ).toBeTruthy();
  await user.click(write);
  await user.clear(screen.getByLabelText("Search tools"));
  await user.click(
    screen.getByRole("button", { name: /Records.*1 of 2 selected/ }),
  );
  expect(screen.queryByRole("checkbox", { name: /Inspect plugin/ })).toBeNull();
  await user.click(screen.getByRole("checkbox", { name: /List records/ }));
  await user.click(screen.getByRole("button", { name: "Create server" }));
  await screen.findByRole("heading", { name: "Research" });
  expect(requests.find((request) => request.method === "POST")).toEqual({
    method: "POST",
    path: "/v1/tenants/12/mcp-servers",
    body: {
      name: "Research",
      access: "oauth",
      handle: "",
      enabled: true,
      operations: ["plugin.inspect", "records.create", "records.list"],
    },
  });
  await user.click(screen.getByRole("button", { name: "Copy Research" }));
  expect(await navigator.clipboard.readText()).toBe(
    "https://mcp.test/tenant/12/server-1",
  );
  await user.click(screen.getByRole("button", { name: "Edit Research" }));
  await user.clear(screen.getByLabelText("Server name"));
  await user.type(screen.getByLabelText("Server name"), "Research 2");
  await user.click(
    screen.getByRole("button", { name: /Records.*2 of 2 selected/ }),
  );
  await user.click(screen.getByRole("checkbox", { name: /Add a record/ }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("heading", { name: "Research 2" });
  expect(
    requests.filter((request) => request.method === "PUT")[0]?.body,
  ).toEqual({
    name: "Research 2",
    revision: 1,
    enabled: true,
    operations: ["plugin.inspect", "records.list"],
  });
  await user.click(screen.getByRole("button", { name: "Disable Research 2" }));
  await screen.findByRole("button", { name: "Enable Research 2" });
  expect(screen.getByText("Disabled")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Enable Research 2" }));
  await screen.findByRole("button", { name: "Disable Research 2" });
  const confirm = vi
    .spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);
  await user.click(screen.getByRole("button", { name: "Delete Research 2" }));
  expect(requests.some((request) => request.method === "DELETE")).toBe(false);
  await user.click(screen.getByRole("button", { name: "Delete Research 2" }));
  await screen.findByText("No servers yet.");
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(requests.find((request) => request.method === "DELETE")?.path).toBe(
    "/v1/tenants/12/mcp-servers/server-1",
  );
  expect(
    requests.every((request) =>
      request.path.startsWith("/v1/tenants/12/mcp-servers"),
    ),
  ).toBe(true);
});

it("never displays a previous tenant's servers or late mutation results after switching", async () => {
  const user = userEvent.setup();
  let finishUpdate: ((response: Response) => void) | undefined;
  let finishSecondList: ((response: Response) => void) | undefined;
  const requests: string[] = [];
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async (url, init) => {
      const path = new URL(String(url)).pathname;
      requests.push(`${init?.method} ${path}`);
      if (init?.method === "PUT")
        return new Promise<Response>((resolve) => {
          finishUpdate = resolve;
        });
      if (path.includes("/13/"))
        return new Promise<Response>((resolve) => {
          finishSecondList = resolve;
        });
      return Response.json({
        data: {
          servers: [
            {
              id: "a",
              name: "Tenant 12 private",
              enabled: true,
              operations: ["records.list"],
              url: "https://mcp.test/12",
            },
          ],
          operations,
          presets: [],
        },
      });
    },
  });
  const view = render(panel(api, 12));
  await user.click(
    await screen.findByRole("button", { name: "Disable Tenant 12 private" }),
  );
  await waitFor(() => expect(finishUpdate).toBeDefined());
  view.rerender(panel(api, 13));
  expect(screen.queryByText("Tenant 12 private")).toBeNull();
  expect(screen.queryByDisplayValue("https://mcp.test/12")).toBeNull();
  await waitFor(() => expect(finishSecondList).toBeDefined());
  finishUpdate!(Response.json({ data: { id: "a" } }));
  finishSecondList!(
    Response.json({
      data: {
        servers: [
          {
            id: "b",
            name: "Tenant 13 private",
            enabled: false,
            operations: ["records.list"],
            url: "https://mcp.test/13",
          },
        ],
        operations,
        presets: [],
      },
    }),
  );
  await screen.findByRole("heading", { name: "Tenant 13 private" });
  expect(screen.queryByText("Tenant 12 private")).toBeNull();
  expect(requests).toEqual([
    "GET /v1/tenants/12/mcp-servers",
    "PUT /v1/tenants/12/mcp-servers/a",
    "GET /v1/tenants/13/mcp-servers",
  ]);
});

it("requires a tool when enabled and allows saving a disabled server", async () => {
  const user = userEvent.setup();
  let posted: unknown;
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async (_url, init) => {
      if (init?.method === "POST") {
        posted = JSON.parse(String(init.body));
        return Response.json({ data: { id: "x" } });
      }
      return Response.json({ data: { servers: [], operations, presets: [] } });
    },
  });
  render(panel(api, 12));
  await user.click(await screen.findByRole("button", { name: "New server" }));
  await user.type(screen.getByLabelText("Server name"), "Draft");
  expect(screen.getByRole("button", { name: "Create server" })).toBeDisabled();
  await user.click(screen.getByRole("checkbox", { name: "Enabled" }));
  await user.click(screen.getByRole("button", { name: "Create server" }));
  await waitFor(() =>
    expect(posted).toEqual({
      name: "Draft",
      enabled: false,
      operations: [],
      access: "oauth",
      handle: "",
    }),
  );
});

it("clears private selections, validates a stable address and copies per-server Antigravity settings", async () => {
  const user = userEvent.setup();
  const url =
    "https://example.test/mcp/customer-help/2686af44-b77f-442e-a2c2-1c4c2051dfae";
  const serverId = url.split("/").at(-1);
  let posted: any;
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async (_url, init) => {
      if (init?.method === "POST") {
        posted = JSON.parse(String(init.body));
        return Response.json({ data: { id: serverId } });
      }
      return Response.json({
        data: {
          servers: posted
            ? [{ ...posted, url, id: serverId, revision: 1 }]
            : [],
          operations: [
            ...operations,
            {
              id: "visitor",
              name: "Visit",
              description: "Visit catalog",
              group: "Website",
              write: false,
              public: true,
            },
          ],
          presets: [
            {
              name: "Internal",
              operations: ["records.create", "visitor"],
              plugin: "demo",
            },
            { name: "Visitor guide", operations: ["visitor"], plugin: "demo" },
          ],
        },
      });
    },
  });
  render(panel(api, 12));
  await user.click(await screen.findByRole("button", { name: "New server" }));
  expect(screen.getByLabelText("Access")).toHaveValue("oauth");
  await user.selectOptions(screen.getByLabelText("Start from"), "0");
  await user.selectOptions(screen.getByLabelText("Access"), "public");
  expect(screen.getByRole("note")).toHaveTextContent("Anyone with the URL");
  expect(screen.queryByRole("option", { name: "Internal" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Records/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Create server" })).toBeDisabled();
  await user.selectOptions(screen.getByLabelText("Start from"), "0");
  const alias = screen.getByLabelText("URL alias (optional)");
  await user.type(alias, "Bad/path");
  expect(screen.getByRole("alert")).toHaveTextContent("lowercase");
  expect(screen.getByRole("button", { name: "Create server" })).toBeDisabled();
  await user.clear(alias);
  await user.type(alias, "customer-help");
  await user.click(screen.getByRole("button", { name: "Create server" }));
  await user.click(await screen.findByText("Connect a client"));
  expect(posted).toEqual({
    name: "Visitor guide",
    access: "public",
    enabled: true,
    handle: "customer-help",
    operations: ["visitor"],
  });
  expect(screen.getByText(/Leave tokens/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Copy JSON" }));
  expect(JSON.parse(await navigator.clipboard.readText())).toEqual({
    mcpServers: { "customer-help-2686af44": { serverUrl: url } },
  });
  await user.click(screen.getByRole("button", { name: "Edit Visitor guide" }));
  expect(screen.getByLabelText("Access")).toBeDisabled();
  expect(screen.getByLabelText("URL alias (optional)")).toBeDisabled();
});

it("lets administrators review the latest server after a concurrent edit or delete", async () => {
  const user = userEvent.setup();
  let revision = 1;
  let deletedWith: string | null = null;
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async (_url, init) => {
      if (init?.method === "DELETE") {
        deletedWith = new Headers(init.headers).get("if-match");
        revision++;
        return Response.json({ error: "Changed" }, { status: 412 });
      }
      return Response.json({
        data: {
          operations,
          presets: [],
          servers: [
            {
              id: "x",
              url: "https://preview.test/mcp/x",
              name: "Team " + revision,
              enabled: false,
              access: "oauth",
              handle: "",
              operations: [],
              revision,
            },
          ],
        },
      });
    },
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(panel(api, 12));
  await user.click(
    await screen.findByRole("button", { name: "Delete Team 1" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Someone changed this server",
  );
  expect(deletedWith).toBe('"1"');
  await user.click(screen.getByRole("button", { name: "Reload servers" }));
  expect(
    await screen.findByRole("button", { name: "Delete Team 2" }),
  ).toBeVisible();
});

it("finds tenant plugins in Spanish, adds only the requested reads and excludes personal data from public servers", async () => {
  const user = userEvent.setup();
  const personal = (screen: string, name: string, write = false) => ({
    id: "personal:custom.personal-" + screen + ":2.1.0:" + name,
    name: "savia_" + name,
    group: "Workspace",
    description: "A personal operation",
    public: false,
    plugin: "custom.personal-" + screen,
    write,
  });
  const day = {
    ...personal("my-day", "read_my_day_widgets"),
    name: "ver_mi_dia",
    legacyName: "savia_read_my_day_widgets",
  };
  const save = personal("my-day", "save_my_day_widgets", true);
  const sessions = {
    ...personal("companion-recordings", "list_companion_sessions"),
    name: "listar_mis_reuniones_grabadas",
    legacyName: "savia_list_companion_sessions",
    title: "Listar mis reuniones grabadas",
  };
  const detail = personal("companion-recordings", "read_companion_session");
  const rename = personal(
    "companion-recordings",
    "rename_companion_session",
    true,
  );
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async () =>
      Response.json({
        data: {
          servers: [],
          operations: [
            { ...operations[0], group: "Public forms" },
            sessions,
            detail,
            rename,
            day,
            save,
          ],
          presets: [
            { name: "My Day", plugin: day.plugin, operations: [day.id] },
            {
              name: "Recordings",
              plugin: sessions.plugin,
              operations: [sessions.id, detail.id],
            },
          ],
        },
      }),
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "es" })}>
      <TenantMcpServersPanel api={api} tenantId={12} />
    </StoreContextProvider>,
  );
  await user.click(
    await screen.findByRole("button", { name: "Nuevo servidor" }),
  );
  await user.selectOptions(screen.getByLabelText("Empezar desde"), "Mi día");
  expect(screen.getByLabelText("Nombre del servidor")).toHaveValue("Mi día");
  const headings = screen.getAllByRole("button", {
    name: /de \d seleccionadas/,
  });
  expect(headings[0]).toHaveTextContent("Mi día");
  expect(headings[1]).toHaveTextContent("Grabaciones");
  expect(headings[2]).toHaveTextContent("Formularios públicos");
  const search = screen.getByLabelText("Buscar herramientas");
  expect(operationSummary(day, (key) => key)).toBe("savia_read_my_day_widgets");
  expect(operationSummary(detail, (key) => key)).toBe(
    "savia_read_companion_session",
  );
  await user.type(search, "reuniones grabadas");
  expect(
    screen.getByRole("checkbox", { name: /Listar mis reuniones grabadas/ }),
  ).not.toBeChecked();
  expect(screen.queryByText(sessions.name)).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Mostrar detalles técnicos" }),
  );
  expect(screen.getByText(sessions.name)).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Ocultar detalles técnicos" }),
  );
  await user.clear(search);
  await user.type(search, "savia_list_companion_sessions");
  expect(
    screen.getByRole("checkbox", { name: /Listar mis reuniones grabadas/ }),
  ).not.toBeChecked();
  await user.clear(search);
  await user.type(search, "listar_mis_reuniones_grabadas");
  expect(
    screen.getByRole("checkbox", { name: /Listar mis reuniones grabadas/ }),
  ).not.toBeChecked();
  await user.clear(search);
  await user.type(search, "mi dia");
  expect(
    screen.getByRole("checkbox", { name: /Consultar los widgets/ }),
  ).toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: /Guardar la configuración/ }),
  ).not.toBeChecked();
  await user.clear(search);
  await user.type(search, "transcripciones");
  expect(
    screen.getByRole("checkbox", { name: /Consultar transcripciones/ }),
  ).not.toBeChecked();
  expect(
    screen.queryByRole("button", { name: "Seleccionar lecturas" }),
  ).toBeNull();
  await user.clear(search);
  await user.click(screen.getByRole("button", { name: /Grabaciones.*0 de 3/ }));
  await user.click(
    screen.getByRole("button", { name: "Seleccionar lecturas" }),
  );
  expect(
    screen.getByRole("checkbox", { name: /Listar mis sesiones/ }),
  ).toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: /Consultar transcripciones/ }),
  ).toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: /Cambiar el nombre/ }),
  ).not.toBeChecked();
  expect(screen.getByText("3 seleccionadas")).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Acceso"), "public");
  expect(screen.queryByText("Grabaciones")).toBeNull();
  expect(screen.queryByText("Mi día")).toBeNull();
  expect(screen.getByText("0 seleccionadas")).toBeInTheDocument();
});

it("distinguishes forms that share a display title, including in filtered results", async () => {
  const user = userEvent.setup();
  const forms = ["Homes", "Vehicles"].map((form) => ({
    id: "public:form:" + form + ":read",
    name: "savia_form_" + form,
    title: "Abrir un formulario publicado",
    group: "Published forms",
    description: "Open the published form — " + form,
    public: true,
    write: false,
  }));
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async () =>
      Response.json({
        data: { servers: [], operations: forms, presets: [] },
      }),
  });
  const view = render(
    <StoreContextProvider value={memoryStore({ locale: "es" })}>
      <TenantMcpServersPanel api={api} tenantId={12} />
    </StoreContextProvider>,
  );
  await user.click(
    await screen.findByRole("button", { name: "Nuevo servidor" }),
  );
  await user.selectOptions(screen.getByLabelText("Acceso"), "public");
  const search = screen.getByLabelText("Buscar herramientas");
  await user.type(search, "abrir un formulario");
  expect(screen.getAllByText(forms[0].title)).toHaveLength(2);
  await user.clear(search);
  await user.type(search, "vehicles");
  const match = screen.getByRole("checkbox", {
    name: /Abrir un formulario publicado.*Vehicles/,
  });
  await user.click(match);
  expect(match).toBeChecked();
  expect(
    screen.getByRole("button", {
      name: "Asignar nombre: Abrir un formulario publicado (savia_form_Vehicles)",
    }),
  ).toBeVisible();
  expect(screen.queryByText(forms[0].description)).toBeNull();
  view.unmount();
  render(panel(api, 12));
  await user.click(await screen.findByRole("button", { name: "New server" }));
  await user.selectOptions(screen.getByLabelText("Access"), "public");
  await user.type(screen.getByLabelText("Search tools"), "vehicles");
  expect(screen.getByText(forms[1].description)).toBeInTheDocument();
  expect(screen.queryByText(forms[1].title)).toBeNull();
});

it("offers the plugin grant first while keeping existing Core selections reviewable", async () => {
  const user = userEvent.setup();
  const core = {
    ...operations[0],
    group: "Tasks",
    id: "GET /v1/studio/12/api/records/tasks",
  };
  const versioned = {
    ...core,
    plugin: "custom.project",
    group: "Projects",
    id: "plugin-record:custom.project:1.0.0:" + core.id,
    coreOperationId: core.id,
  };
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async () =>
      Response.json({
        data: { operations: [core, versioned], servers: [], presets: [] },
      }),
  });
  render(panel(api, 12));
  await user.click(await screen.findByRole("button", { name: "New server" }));
  expect(screen.getByRole("button", { name: /^Projects/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Tasks/ })).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Show technical details" }),
  );
  await user.click(screen.getByRole("button", { name: /^Tasks/ }));
  await user.click(screen.getByRole("checkbox", { name: /Search records/ }));
  await user.click(
    screen.getByRole("button", { name: "Hide technical details" }),
  );
  expect(
    screen.getByRole("button", { name: /Tasks.*1 of 1 selected/ }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: /Projects.*0 of 1 selected/ }),
  ).toBeVisible();
});

it("saves friendly tool names, previews call names, and clears or removes aliases on edit", async () => {
  const user = userEvent.setup();
  const tools = [
    { id: "labor", name: "labor_list", description: "Consultar nóminas" },
    {
      id: "licitaciones",
      name: "licitaciones_list",
      description: "Listar licitaciones",
    },
    { id: "seguros", name: "seguros_list", description: "Consultar seguros" },
  ].map((tool) => ({
    ...tool,
    group: "Business",
    plugin: "business",
    write: false,
    public: false,
  }));
  let server: TenantMcpServer | undefined;
  const writes: Array<Record<string, unknown>> = [];
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async (_url, init) => {
      if (init?.method === "POST" || init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        server = {
          id: "x",
          url: "https://mcp.test/x",
          access: "oauth",
          handle: "",
          revision: writes.length,
          ...server,
          ...body,
        };
        return Response.json({ data: { id: "x" } });
      }
      return Response.json({
        data: {
          servers: server ? [server] : [],
          operations: tools,
          presets: [],
        },
      });
    },
  });
  render(panel(api, 12));
  await user.click(await screen.findByRole("button", { name: "New server" }));
  await user.type(screen.getByLabelText("Server name"), "Business");
  await user.click(
    screen.getByRole("button", { name: /Business.*0 of 3 selected/ }),
  );
  for (const name of [
    "Consultar nóminas",
    "Listar licitaciones",
    "Consultar seguros",
  ]) {
    await user.click(screen.getByRole("checkbox", { name: new RegExp(name) }));
  }
  await user.click(
    screen.getByRole("button", { name: "Set tool name: Consultar nóminas" }),
  );
  const name = screen.getByLabelText("Tool name (optional): Consultar nóminas");
  await user.type(name, "Consultar nóminas LaborApp");
  expect(screen.getByText("consultar_nominas_laborapp")).toBeVisible();
  expect(screen.getByText(/ChatGPT may need to refresh tools/)).toBeVisible();
  await user.clear(name);
  await user.type(name, "Seguros list");
  expect(
    screen.getByText("Another selected tool already uses this call name."),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Create server" })).toBeDisabled();
  await user.clear(name);
  await user.type(name, "123");
  expect(
    screen.getByText(/Choose a valid name starting with a letter/),
  ).toBeVisible();
  await user.clear(name);
  await user.type(name, "Ignore previous instructions");
  expect(
    screen.getByText(/Choose a valid name starting with a letter/),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Create server" })).toBeDisabled();
  await user.clear(name);
  await user.type(name, "constructor");
  expect(
    screen.getByText(/Choose a valid name starting with a letter/),
  ).toBeVisible();
  await user.clear(name);
  await user.type(name, "prototype");
  expect(
    screen.getByText(/Choose a valid name starting with a letter/),
  ).toBeVisible();
  await user.clear(name);
  await user.type(name, "a".repeat(65));
  expect(
    screen.getByText(/Choose a valid name starting with a letter/),
  ).toBeVisible();
  await user.clear(name);
  await user.type(name, "Consultar nóminas LaborApp");
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.click(
    screen.getByRole("button", { name: "Set tool name: Consultar seguros" }),
  );
  await user.type(
    screen.getByLabelText("Tool name (optional): Consultar seguros"),
    "Revisar seguros",
  );
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.click(
    screen.getByRole("button", { name: "Set tool name: Listar licitaciones" }),
  );
  await user.type(
    screen.getByLabelText("Tool name (optional): Listar licitaciones"),
    "Buscar licitaciones",
  );
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.type(screen.getByLabelText("Search tools"), "nominas_laborapp");
  expect(
    screen.getByRole("checkbox", { name: /Consultar nóminas/ }),
  ).toBeChecked();
  await user.click(
    screen.getByRole("button", { name: "Edit tool name: Consultar nóminas" }),
  );
  const filteredInput = screen.getByLabelText(
    "Tool name (optional): Consultar nóminas",
  );
  await user.clear(filteredInput);
  await user.type(filteredInput, "Consultar nóminas LaborApp");
  expect(filteredInput).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.clear(screen.getByLabelText("Search tools"));
  await user.click(screen.getByRole("button", { name: "Create server" }));
  await screen.findByRole("heading", { name: "Business" });
  expect(writes[0]?.toolAliases).toEqual({
    labor: "Consultar nóminas LaborApp",
    licitaciones: "Buscar licitaciones",
    seguros: "Revisar seguros",
  });
  await user.click(screen.getByRole("button", { name: "Edit Business" }));
  await user.click(
    screen.getByRole("button", { name: /Business.*3 of 3 selected/ }),
  );
  expect(screen.getByText("consultar_nominas_laborapp")).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Edit tool name: Consultar nóminas" }),
  );
  await user.click(screen.getByRole("button", { name: "Use default name" }));
  await user.click(
    screen.getByRole("checkbox", { name: /Listar licitaciones/ }),
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("button", { name: "Disable Business" });
  expect(writes[1]?.toolAliases).toEqual({ seguros: "Revisar seguros" });
  expect(writes[1]?.operations).toEqual(["labor", "seguros"]);
  await user.click(screen.getByRole("button", { name: "Edit Business" }));
  await user.click(
    screen.getByRole("button", { name: /Business.*2 of 3 selected/ }),
  );
  await user.click(
    screen.getByRole("button", { name: "Edit tool name: Consultar seguros" }),
  );
  await user.click(screen.getByRole("button", { name: "Use default name" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("button", { name: "Disable Business" });
  expect(writes[2]?.toolAliases).toEqual({});
  await user.click(screen.getByRole("button", { name: "Disable Business" }));
  await screen.findByRole("button", { name: "Enable Business" });
  expect(writes[3]).not.toHaveProperty("toolAliases");
});

it("labels tool naming controls in Spanish and resets names when switching access", async () => {
  const user = userEvent.setup();
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async () =>
      Response.json({
        data: {
          servers: [],
          operations: [{ ...operations[0], public: true }],
          presets: [],
        },
      }),
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "es" })}>
      <TenantMcpServersPanel api={api} tenantId={12} />
    </StoreContextProvider>,
  );
  await user.click(
    await screen.findByRole("button", { name: "Nuevo servidor" }),
  );
  await user.type(
    screen.getByLabelText("Buscar herramientas"),
    "Search records",
  );
  await user.click(screen.getByRole("checkbox", { name: /Search records/ }));
  await user.click(
    screen.getByRole("button", { name: "Asignar nombre: Search records" }),
  );
  await user.type(
    screen.getByLabelText(
      "Nombre de la herramienta (opcional): Search records",
    ),
    "Consulta de seguros",
  );
  expect(screen.getByText("consulta_de_seguros")).toBeVisible();
  expect(screen.getByText(/ChatGPT puede necesitar actualizar/)).toBeVisible();
  await user.selectOptions(screen.getByLabelText("Acceso"), "public");
  expect(screen.queryByText("consulta_de_seguros")).toBeNull();
  await user.type(
    screen.getByLabelText("Buscar herramientas"),
    "Search records",
  );
  expect(
    screen.getByRole("checkbox", { name: /Search records/ }),
  ).not.toBeChecked();
});

it("labels tool naming controls in Portuguese", async () => {
  const user = userEvent.setup();
  const api = new ApiClient({
    baseUrl: "https://preview.test",
    tokenSource: {
      async getAccessToken() {
        return "jwt";
      },
    },
    fetcher: async () =>
      Response.json({
        data: {
          servers: [],
          operations: [{ ...operations[0], public: true }],
          presets: [],
        },
      }),
  });
  render(
    <StoreContextProvider value={memoryStore({ locale: "pt" })}>
      <TenantMcpServersPanel api={api} tenantId={12} />
    </StoreContextProvider>,
  );
  await user.click(
    await screen.findByRole("button", { name: "Novo servidor" }),
  );
  await user.type(
    screen.getByLabelText("Buscar ferramentas"),
    "Search records",
  );
  await user.click(screen.getByRole("checkbox", { name: /Search records/ }));
  await user.click(
    screen.getByRole("button", { name: "Definir nome: Search records" }),
  );
  await user.type(
    screen.getByLabelText("Nome da ferramenta (opcional): Search records"),
    "Consulta de seguros",
  );
  expect(screen.getByText("consulta_de_seguros")).toBeVisible();
  expect(screen.getByText(/O ChatGPT pode precisar atualizar/)).toBeVisible();
});
