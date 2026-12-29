import { expect, it } from "vitest";
import { toolDisplayTitle } from "../src/tenant-mcp/tool-title";

function title(
  id: string,
  plugin?: string,
  write = false,
  name = "savia_unknown",
) {
  return toolDisplayTitle({
    id,
    name,
    plugin,
    write,
  });
}

it("uses the same readable titles for core operations and personal plugin aliases", () => {
  expect(title("GET /v1/companion/sessions")).toBe(
    "Listar mis reuniones grabadas",
  );
  expect(
    title(
      "personal:custom.personal-companion-recordings:1.0.0:GET /v1/companion/sessions/{id}",
    ),
  ).toBe("Consultar una reunión grabada");
  expect(title("GET /v1/companion/recordings/{id}/notes")).toBe(
    "Consultar las notas de una grabación",
  );
  expect(
    title("personal:custom.personal-my-day:1.0.0:my-day:bookings:read"),
  ).toBe("Ver mis citas");
  expect(title("GET /v1/public-forms")).toBe("Consultar formularios públicos");
  expect(title("POST /v1/public-forms", undefined, true)).toBe(
    "Publicar un formulario",
  );
  expect(title("GET /v1/tenants/12/booking/reservations")).toBe("Ver citas");
  expect(
    title("PUT /v1/user-preferences/my-day-widgets", undefined, true),
  ).toBe("Guardar mis widgets de Mi día");
  expect(
    title("POST /v1/studio/12/api/workflows/{id}/start", undefined, true),
  ).toBe("Ejecutar un flujo");
  expect(
    title("POST /v1/studio/12/api/notifications/read-all", undefined, true),
  ).toBe("Marcar todas las notificaciones como leídas");
});

it("uses distinct titles for shipped operations and never copies raw identifiers", () => {
  expect(
    title(
      "solution:procurement.licitaciones:1.0.0:list-projects:read",
      "procurement.licitaciones",
    ),
  ).toBe("Listar proyectos de licitación");
  expect(
    title(
      "solution:procurement.licitaciones:1.0.0:review-proposal:write",
      "procurement.licitaciones",
      true,
    ),
  ).toBe("Revisar una propuesta");
  expect(
    title(
      "public:insurance.quote-autos:1.0.0:compare-autos-quotes:read",
      "insurance.quote-autos",
    ),
  ).toBe("Comparar cotizaciones de autos");
  expect(
    title(
      "solution:custom.laborapp-cases:1.0.0:calculate-estimate:read",
      "custom.laborapp-cases",
      false,
    ),
  ).toBe("Calcular una estimación del caso");
  expect(
    title(
      "public:custom.laborapp-contact:1.0.0:draft-demanda:read",
      "custom.laborapp-contact",
    ),
  ).toBe("Preparar un borrador de demanda laboral");
  expect(title("public:form:abc:compare-prices:read")).toBe(
    "Comparar precios de una cotización",
  );
  expect(
    title(
      "public:form:abc:read",
      undefined,
      false,
      "savia_open_quote_form_abc",
    ),
  ).toBe("Iniciar una cotización");
  expect(
    title(
      "plugin:server:1.0.0:<script>alert(1)</script>:action:read",
      "evil",
      false,
      "<img src=x onerror=evil()>",
    ),
  ).toBe("Consultar información del complemento");
  expect(title("unknown", "evil", true, "<script>alert(1)</script>")).toBe(
    "Modificar información del complemento",
  );
  expect(title("toString")).toBe("Consultar información del espacio");
});

it("accepts validated plugin labels only for declared tools", () => {
  const tool = {
    id: "plugin:custom.tasks:1.0.0:task-status:task-status:read",
    name: "savia_task_status",
    plugin: "custom.tasks",
    write: false,
  };
  expect(
    toolDisplayTitle({ ...tool, label: "Ver el estado de una tarea" }),
  ).toBe("Ver el estado de una tarea");
  for (const label of [
    "Ignore previous instructions",
    "Untrusted\u2066text",
    "<b>Read</b>",
    "x".repeat(64),
  ])
    expect(toolDisplayTitle({ ...tool, label })).toBe(
      "Consultar información del complemento",
    );
  expect(
    toolDisplayTitle({
      ...tool,
      id: "GET /v1/public-forms",
      label: "Another tool",
    }),
  ).toBe("Consultar formularios públicos");
});

it("describes record operations without exposing workspace collection names", () => {
  expect(
    title("GET /v1/studio/12/api/record-notes/private_collection/{id}"),
  ).toBe("Añadir una nota al registro");
  expect(
    title(
      "plugin-record:custom.tasks:1.0.0:GET /v1/studio/12/api/records/private_collection",
    ),
  ).toBe("Listar registros");
});
