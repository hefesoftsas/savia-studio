import { expect, it } from "vitest";
import type { Tool } from "../src/tenant-mcp/catalog";
import {
  indexTenantTools,
  toolDescription,
} from "../src/tenant-mcp/tool-directory";
import { toolDisplayTitle } from "../src/tenant-mcp/tool-title";
import { toolName } from "../src/tenant-mcp/tool-name";
import { toolCallName } from "../src/tenant-mcp/tool-title";

function operation(
  id: string,
  plugin?: string,
  override: Partial<Tool> = {},
): Tool {
  return {
    id,
    name: toolName("test", id),
    plugin,
    description: "Operation",
    group: "Group",
    write: id.endsWith(":write") || id.startsWith("POST "),
    method: "POST",
    path: "",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    ...override,
  };
}

it("names LaborApp projections only for the matching record-read binding", () => {
  const plugin = "custom.laborapp-cases";
  const read = operation(
    "plugin:custom.laborapp-cases:1.0.94:case-summary:case-summary:read",
    plugin,
    {
      path: "/v1/studio/9471/api/extensions/custom.laborapp-cases/record-reads/case-summary",
      collection: "laborapp_cases",
      description: "Only the approved case summary fields.",
    },
  );
  const name = "consultar_resumen_del_expediente";
  expect(toolCallName(read)).toBe(name);
  expect(toolDisplayTitle(read)).toBe("Consultar resumen del expediente");
  expect(toolDescription(read)).toBe(read.description);
  for (const change of [
    { plugin: "custom.laborapp-contact" },
    { id: read.id.replace("case-summary:", "other:") },
    { collection: "laborapp_contacts" },
    { path: read.path.replace("record-reads", "actions") },
    { write: true },
  ]) {
    const other = { ...read, ...change };
    expect(indexTenantTools([other]).resolve(name)).toBeUndefined();
  }
});

it("keeps record calls distinct from the guided proposal actions and other plugins", () => {
  const plugin = "procurement.licitaciones-mcp";
  const path = "/v1/studio/9471/api/records/procurement_projects";
  const coreOperationId = "GET " + path;
  const list = operation(
    "plugin-record:" + plugin + ":1.1.1:" + coreOperationId,
    plugin,
    {
      path,
      method: "GET",
      collection: "procurement_projects",
      coreOperationId,
      pluginRecord: true,
    },
  );
  const guided = operation(
    "solution:" + plugin + ":1.1.1:list-projects:read",
    plugin,
  );
  const directory = indexTenantTools([list, guided]);
  expect(directory.resolve("listar_proyectos_de_oferta")).toBe(list);
  expect(directory.resolve(list.name)).toBe(list);
  expect(
    directory.resolve("listar_proyectos_de_licitacion_en_propuestas"),
  ).toBe(guided);
  expect(toolDescription(list)).not.toContain("9471");
  for (const change of [
    { plugin: "custom.another-plugin" },
    { coreOperationId: "GET " + path + "/{id}" },
    { collection: "unrelated" },
    { path: path + "/{id}" },
    { write: true },
    { pluginRecord: undefined },
  ]) {
    expect(toolCallName({ ...list, ...change })).toBe(list.name);
  }
});

it("keeps distinct public and signed-in actions even when they have the same title", () => {
  const labor = "custom.laborapp-contact";
  const procurement = "procurement.licitaciones";
  const candidates = [
    operation("public:" + labor + ":1.0.81:draft-tutela:read", labor),
    operation("solution:" + labor + ":1.0.81:draft-tutela:write", labor),
    operation(
      "solution:" + procurement + ":0.1.41:create-project:write",
      procurement,
    ),
    operation(
      "solution:" + procurement + "-mcp:1.1.1:create-project:write",
      procurement + "-mcp",
    ),
    operation(
      "public:insurance.quote-autos:1.0.0:compare-autos-quotes:read",
      "insurance.quote-autos",
    ),
    operation("public:quotes:compare-shared-report:read"),
    operation(
      "public:insurance.quotes:1.0.0:compare-published-quotes:read",
      "insurance.quotes",
    ),
  ];
  const directory = indexTenantTools(candidates);
  const names = [
    "preparar_tutela",
    "preparar_tutela_en_laborapp",
    "crear_proyecto_de_licitacion",
    "crear_proyecto_de_licitacion_en_propuestas",
    "comparar_cotizaciones_de_autos",
    "comparar_cotizaciones_publicadas",
    "comparar_cotizaciones_publicadas_en_seguros",
  ];
  expect(directory.list.map(({ name }) => name)).toEqual(names);
  const readOnly = indexTenantTools(
    candidates.filter((t) => !t.write).reverse(),
  );
  candidates.forEach((tool, i) => {
    expect(directory.resolve(names[i])).toBe(tool);
    expect(directory.resolve(tool.name)).toBe(tool);
    expect(directory.resolve(tool.id)).toBeUndefined();
    expect(readOnly.resolve(names[i])).toBe(tool.write ? undefined : tool);
    expect(readOnly.resolve(tool.name)).toBe(tool.write ? undefined : tool);
  });
});

it("does not let a preset, version, equal label or resource borrow another operation's name", () => {
  const sources = [
    "plugin:custom.tasks/tasks:1.0.0:find:get:read",
    "plugin:custom.tasks/tasks:1.0.1:find:get:read",
    "template:custom.tasks/visitor:1.0.1:find:get:read",
  ];
  const actions = sources.map((id) =>
    operation(id, "custom.tasks", { label: "Ver mis citas" }),
  );
  const quotes = ["form-one", "form-two"].map((ref) => {
    const id = "public:form:" + ref + ":read";
    return operation(id, undefined, { name: toolName("open_quote_form", id) });
  });
  const tools = [...actions, ...quotes];
  const directory = indexTenantTools(tools);
  expect(directory.list).toHaveLength(tools.length);
  expect(directory.resolve("ver_mis_citas")).toBeUndefined();
  expect(directory.resolve("Ver mis citas")).toBeUndefined();
  expect(directory.resolve("toString")).toBeUndefined();
  for (const tool of tools) {
    const name = toolCallName(tool);
    expect(name).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
    expect(directory.resolve(name)).toBe(tool);
    expect(directory.resolve(tool.name)).toBe(tool);
    const others = indexTenantTools(tools.filter((t) => t !== tool));
    expect(others.resolve(name)).toBeUndefined();
    expect(others.resolve(tool.name)).toBeUndefined();
  }
  expect(toolCallName(quotes[0])).toMatch(/^iniciar_cotizacion_[a-f0-9]{12}$/);
});

it("rejects ambiguous names independently of list order, including collisions with a legacy alias", () => {
  const forms = operation("GET /v1/public-forms");
  const collision = operation(
    "plugin:custom.tasks/tasks:1.0.0:find:get:read",
    "custom.tasks",
    { name: "consultar_formularios_publicos" },
  );
  const clean = operation("POST /v1/public-forms");
  for (const order of [
    [forms, collision, clean],
    [clean, collision, forms],
  ]) {
    const index = indexTenantTools(order);
    expect(index.resolve("consultar_formularios_publicos")).toBeUndefined();
    expect(index.list.map((x) => x.name)).toEqual(["publicar_formulario"]);
    expect(index.resolve(clean.name)).toBe(clean);
    expect(index.resolve(forms.name)).toBe(forms);
  }
});
