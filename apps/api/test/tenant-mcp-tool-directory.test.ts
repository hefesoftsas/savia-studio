import { expect, it } from "vitest";
import type { Tool } from "../src/tenant-mcp/catalog";
import { indexTenantTools } from "../src/tenant-mcp/tool-directory";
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
