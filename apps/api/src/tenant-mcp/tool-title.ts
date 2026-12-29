import { storeMcpTitleSchema } from "@savia/studio-shared/plugin-mcp";
import { sanitizeAssistantCopy } from "@savia/studio-shared/plugin-store";
import type { Tool } from "./catalog";

type TitleInput = Pick<Tool, "id" | "name" | "plugin" | "write" | "label">;

// The host owns Core and solution copy. Do not interpolate descriptions,
// form contents, collection names or generated identifiers into these titles.
const core: Record<string, string> = {
  "GET /v1/companion/sessions": "Listar mis reuniones grabadas",
  "GET /v1/companion/sessions/{id}": "Consultar una reunión grabada",
  "PATCH /v1/companion/sessions/{id}": "Renombrar una reunión grabada",
  "GET /v1/companion/recordings": "Listar mis grabaciones",
  "GET /v1/companion/recordings/{id}/notes":
    "Consultar las notas de una grabación",
  "GET /v1/identity/me": "Consultar mi perfil",
  "GET /v1/user-preferences/my-day-widgets": "Ver mis widgets de Mi día",
  "PUT /v1/user-preferences/my-day-widgets": "Guardar mis widgets de Mi día",
  "GET /v1/connected-office-documents/providers":
    "Ver mis proveedores de documentos",
  "GET /v1/connected-office-documents": "Listar mis documentos conectados",
  "DELETE /v1/connected-office-documents/{id}":
    "Quitar un documento de mis conexiones",
  "GET /v1/public-forms": "Consultar formularios públicos",
  "POST /v1/public-forms": "Publicar un formulario",
  "GET /api/assistant/mcp/employees": "Listar asistentes de este espacio",
  "GET /v1/personal-integrations/providers": "Ver proveedores de integraciones",
  "GET /v1/workspace-options": "Consultar opciones del espacio",
  "GET /v1/pages/search": "Buscar páginas",
  "GET /v1/pages/search/status": "Consultar el estado de búsqueda de páginas",
  "GET /v1/pages": "Listar páginas",
  "POST /v1/pages": "Crear una página",
  "GET /v1/pages/members": "Buscar personas para compartir una página",
  "GET /v1/pages/{id}": "Consultar una página",
  "PUT /v1/pages/{id}": "Guardar una página",
  "DELETE /v1/pages/{id}": "Eliminar una página",
  "GET /v1/pages/{id}/revisions": "Ver el historial de una página",
  "DELETE /v1/pages/{id}/revisions":
    "Eliminar versiones anteriores de una página",
  "GET /v1/pages/{id}/revisions/{version}":
    "Consultar una versión de una página",
  "POST /v1/pages/{id}/restore": "Restaurar una versión de una página",
  "GET /v1/pages/{id}/shares": "Ver quién tiene acceso a una página",
  "PUT /v1/pages/{id}/shares": "Cambiar los permisos de una página",
  "GET /v1/pages/{id}/public-links": "Ver enlaces públicos de una página",
  "POST /v1/pages/{id}/public-links": "Crear un enlace público a una página",
  "POST /v1/pages/{id}/public-links/{linkId}/short-url":
    "Acortar el enlace público de una página",
  "DELETE /v1/pages/{id}/public-links/{linkId}":
    "Revocar el enlace público de una página",
  "GET /v1/office-documents": "Listar mis documentos privados",
  "POST /v1/office-documents/{id}/source":
    "Vincular un documento con su origen",
  "GET /v1/office-documents/members":
    "Buscar personas para compartir un documento",
  "GET /v1/office-documents/{id}/shares":
    "Ver quién tiene acceso a un documento",
  "PUT /v1/office-documents/{id}/shares":
    "Cambiar los permisos de un documento",
  "DELETE /v1/office-documents/{id}": "Eliminar un documento y sus versiones",
  "GET /v1/crm/contacts": "Listar contactos",
  "GET /v1/crm/contacts/{contactId}": "Consultar un contacto",
  "POST /v1/crm/contacts": "Crear un contacto",
  "PATCH /v1/crm/contacts/{contactId}": "Actualizar un contacto",
  "GET /v1/crm/companies": "Listar empresas",
  "GET /v1/crm/deals": "Listar oportunidades",
  "GET /v1/crm/providers": "Listar proveedores",
  "GET /tenant": "Consultar el espacio de trabajo",
  "GET /tenant/branding": "Consultar la identidad visual del espacio",
  "PUT /tenant/branding": "Guardar la identidad visual del espacio",
  "GET /tenant/user-capacity": "Consultar la capacidad de usuarios",
  "GET /tenant/workspace-options": "Consultar opciones del espacio",
  "PUT /tenant/workspace-options/{optionId}": "Guardar una opción del espacio",
  "GET /tenant/pages-search-settings":
    "Consultar la configuración de búsqueda de páginas",
  "PUT /tenant/pages-search-settings":
    "Guardar la configuración de búsqueda de páginas",
  "GET /tenant/office-settings": "Consultar la configuración de documentos",
  "PATCH /tenant/office-settings": "Actualizar la configuración de documentos",
  "GET /tenant/user-preferences/dashboard-layout": "Ver mi panel",
  "PUT /tenant/user-preferences/dashboard-layout": "Guardar mi panel",
  "GET /workspace/my-day-widget-capabilities":
    "Consultar widgets disponibles de Mi día",
  "GET /tenant/booking": "Consultar la configuración de citas",
  "PUT /tenant/booking": "Guardar la configuración de citas",
  "PUT /tenant/booking/agenda": "Configurar el acceso a mi agenda",
  "GET /tenant/booking/availability": "Consultar disponibilidad de citas",
  "PUT /tenant/booking/availability": "Actualizar mi disponibilidad para citas",
  "PUT /tenant/booking/calendar": "Configurar el calendario de citas",
  "GET /tenant/booking/reservations": "Ver citas",
  "POST /tenant/booking/reservations": "Reservar una cita",
  "POST /tenant/booking/reservations/{id}/cancel": "Cancelar una cita",
  "POST /tenant/booking/reservations/{id}/conference":
    "Crear una videollamada para una cita",
  "GET /tenant/booking/public-links": "Ver enlaces públicos de reservas",
  "POST /tenant/booking/public-links": "Crear un enlace para reservar citas",
  "POST /tenant/booking/public-links/{id}/revoke":
    "Revocar un enlace de reservas",
  "POST /tenant/booking/public-links/{id}/short-url":
    "Acortar un enlace de reservas",
  "DELETE /tenant/booking/public-links/{id}": "Eliminar un enlace de reservas",
  "GET /studio/crm-workspace": "Consultar conexiones de CRM",
  "GET /studio/crm-workspace/salesforce": "Consultar pantallas de Salesforce",
  "GET /studio/crm-workspace/zoho": "Consultar pantallas de Zoho",
  "GET /studio/crm-workspace/pipedrive": "Consultar pantallas de Pipedrive",
  "GET /studio/objects/{name}/deletion-preview":
    "Previsualizar la eliminación de una pantalla",
  "DELETE /studio/objects/{name}": "Eliminar una pantalla",
  "PATCH /studio/objects/{name}/performance":
    "Actualizar el rendimiento de una pantalla",
  "GET /studio/notifications": "Listar notificaciones",
  "GET /studio/notifications/count": "Consultar el número de notificaciones",
  "POST /studio/notifications/read-all":
    "Marcar todas las notificaciones como leídas",
  "POST /studio/notifications/{id}/read": "Marcar una notificación como leída",
  "POST /studio/notifications/{id}/archive": "Archivar una notificación",
  "POST /studio/notifications/{id}/resolve": "Resolver una notificación",
  "GET /studio/notifications/action/{id}":
    "Consultar una acción de notificación",
  "GET /studio/notifications/follows": "Listar seguimientos",
  "POST /studio/notifications/follow": "Crear un seguimiento",
  "DELETE /studio/notifications/follow/{collection}":
    "Dejar de seguir una colección",
  "GET /studio/workflow-bundles": "Listar paquetes de flujos",
  "POST /studio/workflow-bundles/{id}/prepare": "Preparar un paquete de flujos",
  "GET /studio/workflows": "Listar flujos",
  "POST /studio/workflows": "Crear un flujo",
  "GET /studio/workflows/{id}": "Consultar un flujo",
  "PUT /studio/workflows/{id}": "Actualizar un flujo",
  "POST /studio/workflows/{id}/publish": "Publicar un flujo",
  "POST /studio/workflows/{id}/enabled": "Cambiar el estado de un flujo",
  "POST /studio/workflows/{id}/start": "Ejecutar un flujo",
  "GET /studio/workflows/{id}/executions": "Listar ejecuciones de un flujo",
  "GET /studio/workflow-executions/{id}": "Consultar una ejecución de flujo",
  "GET /studio/workflow-executions/request-health":
    "Consultar la salud de las solicitudes de flujo",
  "POST /studio/workflow-executions/{id}/request-retry":
    "Solicitar un reintento de flujo",
  "POST /studio/workflow-executions/{id}/request-review":
    "Solicitar la revisión de un flujo",
  "POST /studio/workflow-executions/{id}/cancel":
    "Cancelar una ejecución de flujo",
  "POST /studio/workflow-executions/{id}/retry":
    "Reintentar una ejecución de flujo",
  "GET /studio/workflow-receipts": "Listar comprobantes de flujos",
  "GET /studio/workflow-receipts/{id}": "Consultar un comprobante de flujo",
  "POST /studio/workflow-receipts/{id}/resume":
    "Reanudar un flujo desde su comprobante",
  "GET /studio/workflow-inbox": "Consultar la bandeja de flujos",
  "POST /studio/workflow-inbox/{id}/resolve":
    "Resolver una tarea de la bandeja de flujos",
  "GET /studio/file/{id}/delivery": "Consultar la entrega de un archivo",
  "GET /studio/file/{id}/delivery/folders": "Listar carpetas de entrega",
  "POST /studio/file/{id}/delivery/prepare":
    "Preparar la entrega de un archivo",
  "POST /studio/file/{id}/delivery/confirm":
    "Confirmar la entrega de un archivo",
  "GET /studio/file/{id}/revisions": "Listar revisiones de un archivo",
  "GET /api/tenants/{tenantId}/quote-links": "Listar enlaces de cotización",
  "DELETE /api/tenants/{tenantId}/quote-links/{id}":
    "Revocar un enlace de cotización",
};

const solution: Record<string, string> = {
  "search-lawyers": "Buscar abogados",
  "appointment-slots": "Consultar horarios disponibles para una cita",
  "book-appointment": "Reservar una cita",
  "reschedule-appointment": "Reprogramar una cita",
  "cancel-appointment": "Cancelar una cita",
  "draft-tutela": "Preparar un borrador de tutela",
  "draft-denuncia": "Preparar un borrador de denuncia",
  "draft-demanda": "Preparar un borrador de demanda",
  "calculate-estimate": "Calcular una estimación del caso",
  "generate-petition": "Preparar una petición",
  "generate-claim": "Preparar una reclamación",
  "generate-guide": "Preparar una guía del caso",
  "list-projects": "Listar proyectos de licitación",
  "create-project": "Crear un proyecto de licitación",
  "get-bid-context": "Consultar el contexto de una licitación",
  "create-requirement": "Crear un requisito de licitación",
  "read-proposal": "Consultar una propuesta",
  "review-proposal": "Revisar una propuesta",
  "save-proposal": "Guardar una propuesta",
  "compare-autos-quotes": "Comparar cotizaciones de autos",
  "compare-soat-quotes": "Comparar cotizaciones de SOAT",
  "compare-vida-quotes": "Comparar cotizaciones de vida",
  "compare-published-quotes": "Comparar cotizaciones publicadas",
};

function normalizeCore(id: string) {
  return id
    .replace(
      /^(GET|POST|PUT|PATCH|DELETE) \/v1\/studio\/\d+\/api\//,
      "$1 /studio/",
    )
    .replace(
      /^(GET|POST|PUT|PATCH|DELETE) \/v1\/tenants\/\d+(?=\/|$)/,
      "$1 /tenant",
    )
    .replace(
      /^(GET|POST|PUT|PATCH|DELETE) \/v1\/tenant-workspaces\/\d+(?=\/|$)/,
      "$1 /workspace",
    )
    .replace(
      /^(GET|POST|PUT|PATCH|DELETE) \/api\/tenants\/\d+(?=\/|$)/,
      "$1 /api/tenants/{tenantId}",
    );
}

export function toolDisplayTitle(tool: TitleInput): string {
  // Personal aliases and plugin record wrappers retain the underlying core ID.
  const underlying = tool.id.replace(/^personal:[^:]+:[^:]+:/, "");
  const coreId =
    underlying.match(/(?:^|:)((?:GET|POST|PUT|PATCH|DELETE) \/.*)$/)?.[1] ??
    underlying;
  const normalized = normalizeCore(coreId);
  if (Object.hasOwn(core, normalized)) return core[normalized];

  if (coreId === "my-day:bookings:read") return "Ver mis citas";
  if (tool.id.startsWith("employee:"))
    return "Consultar un asistente del espacio";
  if (tool.id.startsWith("plugin-info:"))
    return "Consultar información del complemento";
  if (
    tool.id.startsWith("public:form:") &&
    tool.id.endsWith(":compare-prices:read")
  )
    return "Comparar precios de una cotización";
  if (tool.id.startsWith("public:form:"))
    return tool.name.startsWith("savia_open_quote_form_")
      ? "Iniciar una cotización"
      : "Abrir un formulario publicado";
  if (tool.id.startsWith("public:quotes:"))
    return "Comparar cotizaciones publicadas";
  if (/^DELETE \/v1\/public-forms\/[^/]+$/.test(coreId))
    return "Revocar un formulario público";
  if (/^POST \/v1\/public-forms\/[^/]+\/short-url$/.test(coreId))
    return "Acortar el enlace de un formulario";

  const record = coreId.match(
    /^(GET|POST|PUT|PATCH|DELETE) \/v1\/studio\/\d+\/api\/(.*)$/,
  );
  if (record) {
    const [, method, path] = record;
    if (path.startsWith("record-links/"))
      return "Consultar registros relacionados";
    if (path.startsWith("record-detail/")) return "Consultar un registro";
    if (path.startsWith("record-history/")) {
      if (path.endsWith("/restore"))
        return method === "PUT"
          ? "Restaurar campos del historial"
          : "Previsualizar campos del historial";
      return path.endsWith("/{version}")
        ? "Consultar una versión del registro"
        : "Consultar el historial del registro";
    }
    if (path.startsWith("record-activity/"))
      return "Consultar la actividad del registro";
    if (path.startsWith("record-notes/")) return "Añadir una nota al registro";
    if (path.startsWith("views/")) {
      if (method === "GET") return "Consultar vistas guardadas";
      if (method === "POST") return "Crear una vista";
      if (method === "DELETE") return "Eliminar una vista";
      if (path.endsWith("/default"))
        return "Establecer la vista predeterminada";
      return "Actualizar una vista";
    }
    if (path.startsWith("records/")) {
      if (path.endsWith("/bulk")) return "Modificar registros en lote";
      if (path.endsWith("/summary")) return "Resumir registros";
      if (path.endsWith("/restore")) return "Restaurar un registro";
      if (method === "GET")
        return path.endsWith("/{id}")
          ? "Consultar un registro"
          : "Listar registros";
      if (method === "POST") return "Crear un registro";
      if (method === "DELETE") return "Eliminar un registro";
      return "Actualizar un registro";
    }
  }

  // Only declared plugin actions can supply their own display copy. Validate
  // older labels again without changing the scope or name used for dispatch.
  if (tool.label && /^(plugin|template):/.test(tool.id)) {
    const label = storeMcpTitleSchema.safeParse(tool.label);
    if (label.success && sanitizeAssistantCopy(label.data, 63))
      return label.data;
  }

  const operation =
    tool.id.match(
      /^(?:solution|public):[^:]+:[^:]+:([^:]+):(read|write)$/,
    )?.[1] ?? tool.id.match(/^(?:plugin|template):[^:]+:[^:]+:([^:]+):/)?.[1];
  const key = operation?.replaceAll("_", "-");
  const knownPlugin =
    tool.plugin === "custom.laborapp-contact" ||
    tool.plugin === "custom.laborapp-cases" ||
    tool.plugin === "procurement.licitaciones" ||
    tool.plugin === "procurement.licitaciones-mcp" ||
    tool.plugin === "insurance.quotes" ||
    tool.plugin === "insurance.quote-autos" ||
    tool.plugin === "insurance.quote-soat" ||
    tool.plugin === "insurance.quote-vida";
  if (knownPlugin && key && Object.hasOwn(solution, key)) return solution[key];
  if (tool.write)
    return tool.plugin
      ? "Modificar información del complemento"
      : "Modificar información del espacio";
  if (tool.id.startsWith("public:") || tool.id.startsWith("template:"))
    return "Consultar información pública";
  return tool.plugin
    ? "Consultar información del complemento"
    : "Consultar información del espacio";
}
