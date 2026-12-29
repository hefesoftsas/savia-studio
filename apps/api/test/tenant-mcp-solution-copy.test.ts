import { describe, expect, it } from "vitest";
import { solutionToolDescription } from "../src/tenant-mcp/solution-copy";
import { toolCallName, toolDisplayTitle } from "../src/tenant-mcp/tool-title";

function tool(
  plugin: string,
  operation: string,
  scope: "solution" | "public",
  write = false,
) {
  return {
    id: [scope, plugin, "1.0.0", operation, write ? "write" : "read"].join(":"),
    plugin,
    name: "savia_legacy_0123456789ab",
    write,
  };
}

describe("shipped solution tool copy", () => {
  it("separates private quotes, draft saves and actual provider requests", () => {
    for (const [operation, write, callName] of [
      ["prepare-auto-quote", false, "preparar_cotizacion_de_auto"],
      ["save-auto-quote-draft", true, "guardar_cotizacion_de_auto"],
      ["request-auto-quote", true, "solicitar_ofertas_de_seguro"],
      ["compare-auto-offers", false, "comparar_ofertas_de_seguro"],
    ] as const) {
      const op = tool("insurance.quotes", operation, "solution", write);
      expect(toolCallName(op)).toBe(callName);
      expect(solutionToolDescription(op)).toMatch(/datos|ofertas/);
      expect(
        solutionToolDescription(
          tool("insurance.quotes", operation, "public", write),
        ),
      ).toBeUndefined();
      expect(
        solutionToolDescription(
          tool("insurance.quotes", operation, "solution", !write),
        ),
      ).toBeUndefined();
    }
  });

  it("distinguishes public templates from signed-in drafting and booking", () => {
    const publicDraft = tool(
      "custom.laborapp-contact",
      "draft-tutela",
      "public",
    );
    const signedDraft = tool(
      "custom.laborapp-contact",
      "draft-tutela",
      "solution",
      true,
    );
    expect(toolCallName(publicDraft)).toBe("preparar_tutela");
    expect(toolCallName(signedDraft)).toBe("preparar_tutela_en_laborapp");
    expect(solutionToolDescription(publicDraft)).toContain("No guarda");
    expect(solutionToolDescription(signedDraft)).toContain("draftBody");
    expect(solutionToolDescription(signedDraft)).toContain("consentimiento");
    const booking = tool(
      "custom.laborapp-contact",
      "book-appointment",
      "solution",
      true,
    );
    expect(solutionToolDescription(booking)).toContain("approved");
    expect(solutionToolDescription(booking)).toContain("UTC");
    const claim = tool("custom.laborapp-contact", "draft-demanda", "public");
    expect(toolCallName(claim)).toBe("preparar_demanda");
    expect(toolDisplayTitle(claim)).toBe(
      "Preparar un borrador de demanda laboral",
    );
  });

  it("covers the shipped case and procurement operations in both editions", () => {
    const cases = [
      "calculate-estimate",
      "generate-petition",
      "generate-claim",
      "generate-guide",
    ];
    for (const operation of cases) {
      const entry = tool("custom.laborapp-cases", operation, "solution");
      expect(solutionToolDescription(entry)).toContain("recordId");
      expect(toolCallName(entry)).not.toBe(entry.name);
    }
    const operations = [
      ["list-projects", false],
      ["create-project", true],
      ["get-bid-context", false],
      ["create-requirement", true],
      ["read-proposal", false],
      ["review-proposal", true],
      ["save-proposal", true],
    ] as const;
    for (const [operation, write] of operations) {
      const full = tool(
        "procurement.licitaciones",
        operation,
        "solution",
        write,
      );
      const variant = tool(
        "procurement.licitaciones-mcp",
        operation,
        "solution",
        write,
      );
      expect(toolCallName(variant)).toBe(toolCallName(full) + "_en_propuestas");
      expect(solutionToolDescription(variant)).toBe(
        solutionToolDescription(full),
      );
      expect(solutionToolDescription(full)).toBeTruthy();
    }
    expect(
      solutionToolDescription(
        tool(
          "procurement.licitaciones",
          "create-requirement",
          "solution",
          true,
        ),
      ),
    ).toContain("12000");
    expect(
      solutionToolDescription(
        tool("procurement.licitaciones", "save-proposal", "solution", true),
      ),
    ).toContain("proposalVersion");
  });

  it("names every shipped insurance calculator without exposing generated identifiers", () => {
    const branches = [
      "accidentes",
      "ap-empresarial",
      "arrendamiento",
      "autos",
      "autos-colectivos",
      "construccion",
      "copropiedades",
      "deudores-hogar",
      "deudores-vida",
      "dyo",
      "estaciones",
      "exequias",
      "hogar",
      "incendio",
      "maquinaria",
      "motos",
      "pesados",
      "pyme",
      "rc-profesional",
      "rce",
      "salud",
      "soat",
      "transporte",
      "vida",
    ];
    const names = new Set<string>();
    for (const branch of branches) {
      const entry = tool(
        "insurance.quote-" + branch,
        "compare-" + branch + "-quotes",
        "public",
      );
      const name = toolCallName(entry);
      expect(name).toMatch(/^comparar_cotizaciones_de_[a-z_]+$/);
      expect(name.length).toBeLessThanOrEqual(64);
      expect(solutionToolDescription(entry)).toContain("perfiles ficticios");
      expect(solutionToolDescription(entry)).toContain(
        "No compartas datos personales",
      );
      names.add(name);
    }
    expect(names.size).toBe(branches.length);
    expect(
      solutionToolDescription(
        tool("insurance.quote-soat", "compare-soat-quotes", "public"),
      ),
    ).toContain("No es una tarifa oficial");
  });

  it("preserves shared insurance names and compatible underscore IDs", () => {
    for (const [operation, expected] of [
      [
        "compare-published-quotes",
        "comparar_cotizaciones_publicadas_en_seguros",
      ],
      ["compare-autos-quotes", "comparar_cotizaciones_de_autos_en_seguros"],
      ["compare-soat-quotes", "comparar_cotizaciones_de_soat_en_seguros"],
      ["compare-vida-quotes", "comparar_cotizaciones_de_vida_en_seguros"],
    ]) {
      const entry = tool("insurance.quotes", operation, "public");
      const underscore = tool(
        "insurance.quotes",
        operation.replaceAll("-", "_"),
        "public",
      );
      expect(toolCallName(entry)).toBe(expected);
      expect(toolCallName(underscore)).toBe(expected);
      expect(solutionToolDescription(underscore)).toBe(
        solutionToolDescription(entry),
      );
    }
    const legacy = tool(
      "procurement.licitaciones",
      "list_projects",
      "solution",
    );
    expect(toolCallName(legacy)).toBe("listar_proyectos_de_licitacion");
    expect(solutionToolDescription(legacy)).toBeTruthy();
  });

  it("does not apply copy to unknown, mismatched or differently scoped actions", () => {
    const entries = [
      tool("custom.other", "draft-tutela", "public"),
      tool("custom.laborapp-contact", "draft-tutela", "solution"),
      tool("custom.laborapp-contact", "draft-denuncia", "public"),
      tool("insurance.quote-autos", "compare-soat-quotes", "public"),
      tool("insurance.quote-unknown", "compare-unknown-quotes", "public"),
      tool("procurement.licitaciones", "create-project", "public"),
      tool("procurement.licitaciones", "list-projects", "solution", true),
      {
        ...tool("custom.laborapp-contact", "search-lawyers", "public"),
        plugin: "custom.other",
      },
      {
        ...tool("custom.laborapp-contact", "search-lawyers", "public"),
        id: "plugin:custom.laborapp-contact:1.0.0:search-lawyers:read",
      },
    ];
    for (const entry of entries) {
      expect(solutionToolDescription(entry)).toBeUndefined();
      expect(toolCallName(entry)).toBe(entry.name);
    }
  });
});
