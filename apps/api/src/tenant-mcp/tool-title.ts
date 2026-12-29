import { storeMcpTitleSchema } from "@savia/studio-shared/plugin-mcp";
import { sanitizeAssistantCopy } from "@savia/studio-shared/plugin-store";
import type { Tool } from "./catalog";

type TitleInput = Pick<Tool, "id" | "name" | "plugin" | "write" | "label">;

// Keep protocol names stable when revising display copy. Clients such as
// ChatGPT show the name directly in their tool inventory.
type ToolIdentity = readonly [name: string, title: string];

// The host owns Core and solution copy. Do not interpolate descriptions,
// form contents, collection names or generated identifiers into these titles.
const core: Record<string, ToolIdentity> = {
  "GET /v1/companion/sessions": [
    "listar_mis_reuniones_grabadas",
    "Listar mis reuniones grabadas",
  ],
  "GET /v1/companion/sessions/{id}": [
    "consultar_reunion_grabada",
    "Consultar una reunión grabada",
  ],
  "PATCH /v1/companion/sessions/{id}": [
    "renombrar_reunion_grabada",
    "Renombrar una reunión grabada",
  ],
  "GET /v1/companion/recordings": [
    "listar_mis_grabaciones",
    "Listar mis grabaciones",
  ],
  "GET /v1/companion/recordings/{id}/notes": [
    "consultar_notas_de_grabacion",
    "Consultar las notas de una grabación",
  ],
  "GET /v1/identity/me": ["consultar_mi_perfil", "Consultar mi perfil"],
  "GET /v1/user-preferences/my-day-widgets": [
    "ver_mi_dia",
    "Ver mis widgets de Mi día",
  ],
  "PUT /v1/user-preferences/my-day-widgets": [
    "guardar_mi_dia",
    "Guardar mis widgets de Mi día",
  ],
  "GET /v1/connected-office-documents/providers": [
    "ver_mis_proveedores_de_documentos",
    "Ver mis proveedores de documentos",
  ],
  "GET /v1/connected-office-documents": [
    "listar_mis_documentos_conectados",
    "Listar mis documentos conectados",
  ],
  "DELETE /v1/connected-office-documents/{id}": [
    "quitar_documento_de_mis_conexiones",
    "Quitar un documento de mis conexiones",
  ],
  "GET /v1/public-forms": [
    "consultar_formularios_publicos",
    "Consultar formularios públicos",
  ],
  "POST /v1/public-forms": ["publicar_formulario", "Publicar un formulario"],
  "GET /api/assistant/mcp/employees": [
    "listar_asistentes_de_este_espacio",
    "Listar asistentes de este espacio",
  ],
  "GET /v1/personal-integrations/providers": [
    "ver_proveedores_de_integraciones",
    "Ver proveedores de integraciones",
  ],
  "GET /v1/workspace-options": [
    "consultar_opciones_del_espacio",
    "Consultar opciones del espacio",
  ],
  "GET /v1/pages/search": ["buscar_paginas", "Buscar páginas"],
  "GET /v1/pages/search/status": [
    "consultar_estado_de_busqueda_de_paginas",
    "Consultar el estado de búsqueda de páginas",
  ],
  "GET /v1/pages": ["listar_paginas", "Listar páginas"],
  "POST /v1/pages": ["crear_pagina", "Crear una página"],
  "GET /v1/pages/members": [
    "buscar_personas_para_compartir_pagina",
    "Buscar personas para compartir una página",
  ],
  "GET /v1/pages/{id}": ["consultar_pagina", "Consultar una página"],
  "PUT /v1/pages/{id}": ["guardar_pagina", "Guardar una página"],
  "DELETE /v1/pages/{id}": ["eliminar_pagina", "Eliminar una página"],
  "GET /v1/pages/{id}/revisions": [
    "ver_historial_de_pagina",
    "Ver el historial de una página",
  ],
  "DELETE /v1/pages/{id}/revisions": [
    "eliminar_versiones_anteriores_de_pagina",
    "Eliminar versiones anteriores de una página",
  ],
  "GET /v1/pages/{id}/revisions/{version}": [
    "consultar_version_de_pagina",
    "Consultar una versión de una página",
  ],
  "POST /v1/pages/{id}/restore": [
    "restaurar_version_de_pagina",
    "Restaurar una versión de una página",
  ],
  "GET /v1/pages/{id}/shares": [
    "ver_accesos_a_pagina",
    "Ver quién tiene acceso a una página",
  ],
  "PUT /v1/pages/{id}/shares": [
    "cambiar_permisos_de_pagina",
    "Cambiar los permisos de una página",
  ],
  "GET /v1/pages/{id}/public-links": [
    "ver_enlaces_publicos_de_pagina",
    "Ver enlaces públicos de una página",
  ],
  "POST /v1/pages/{id}/public-links": [
    "crear_enlace_publico_a_pagina",
    "Crear un enlace público a una página",
  ],
  "POST /v1/pages/{id}/public-links/{linkId}/short-url": [
    "acortar_enlace_de_pagina",
    "Acortar el enlace público de una página",
  ],
  "DELETE /v1/pages/{id}/public-links/{linkId}": [
    "revocar_enlace_publico_de_pagina",
    "Revocar el enlace público de una página",
  ],
  "GET /v1/office-documents": [
    "listar_documentos_privados",
    "Listar mis documentos privados",
  ],
  "POST /v1/office-documents/{id}/source": [
    "vincular_documento_con_su_origen",
    "Vincular un documento con su origen",
  ],
  "GET /v1/office-documents/members": [
    "buscar_personas_para_compartir_documento",
    "Buscar personas para compartir un documento",
  ],
  "GET /v1/office-documents/{id}/shares": [
    "ver_accesos_a_documento",
    "Ver quién tiene acceso a un documento",
  ],
  "PUT /v1/office-documents/{id}/shares": [
    "cambiar_permisos_de_documento",
    "Cambiar los permisos de un documento",
  ],
  "DELETE /v1/office-documents/{id}": [
    "eliminar_documento_y_sus_versiones",
    "Eliminar un documento y sus versiones",
  ],
  "GET /v1/crm/contacts": ["listar_contactos", "Listar contactos"],
  "GET /v1/crm/contacts/{contactId}": [
    "consultar_contacto",
    "Consultar un contacto",
  ],
  "POST /v1/crm/contacts": ["crear_contacto", "Crear un contacto"],
  "PATCH /v1/crm/contacts/{contactId}": [
    "actualizar_contacto",
    "Actualizar un contacto",
  ],
  "GET /v1/crm/companies": ["listar_empresas", "Listar empresas"],
  "GET /v1/crm/deals": ["listar_oportunidades", "Listar oportunidades"],
  "GET /v1/crm/providers": ["listar_proveedores", "Listar proveedores"],
  "GET /tenant": [
    "consultar_espacio_de_trabajo",
    "Consultar el espacio de trabajo",
  ],
  "GET /tenant/branding": [
    "consultar_identidad_visual_del_espacio",
    "Consultar la identidad visual del espacio",
  ],
  "PUT /tenant/branding": [
    "guardar_identidad_visual_del_espacio",
    "Guardar la identidad visual del espacio",
  ],
  "GET /tenant/user-capacity": [
    "consultar_capacidad_de_usuarios",
    "Consultar la capacidad de usuarios",
  ],
  "GET /tenant/workspace-options": [
    "ver_opciones_del_espacio",
    "Consultar opciones del espacio",
  ],
  "PUT /tenant/workspace-options/{optionId}": [
    "guardar_opcion_del_espacio",
    "Guardar una opción del espacio",
  ],
  "GET /tenant/pages-search-settings": [
    "consultar_configuracion_de_busqueda_de_paginas",
    "Consultar la configuración de búsqueda de páginas",
  ],
  "PUT /tenant/pages-search-settings": [
    "guardar_configuracion_de_busqueda_de_paginas",
    "Guardar la configuración de búsqueda de páginas",
  ],
  "GET /tenant/office-settings": [
    "consultar_configuracion_de_documentos",
    "Consultar la configuración de documentos",
  ],
  "PATCH /tenant/office-settings": [
    "actualizar_configuracion_de_documentos",
    "Actualizar la configuración de documentos",
  ],
  "GET /tenant/user-preferences/dashboard-layout": [
    "ver_mi_panel",
    "Ver mi panel",
  ],
  "PUT /tenant/user-preferences/dashboard-layout": [
    "guardar_mi_panel",
    "Guardar mi panel",
  ],
  "GET /workspace/my-day-widget-capabilities": [
    "consultar_widgets_disponibles_de_mi_dia",
    "Consultar widgets disponibles de Mi día",
  ],
  "GET /tenant/booking": [
    "consultar_configuracion_de_citas",
    "Consultar la configuración de citas",
  ],
  "PUT /tenant/booking": [
    "guardar_configuracion_de_citas",
    "Guardar la configuración de citas",
  ],
  "PUT /tenant/booking/agenda": [
    "configurar_acceso_a_mi_agenda",
    "Configurar el acceso a mi agenda",
  ],
  "GET /tenant/booking/availability": [
    "consultar_disponibilidad_de_citas",
    "Consultar disponibilidad de citas",
  ],
  "PUT /tenant/booking/availability": [
    "actualizar_mi_disponibilidad_para_citas",
    "Actualizar mi disponibilidad para citas",
  ],
  "PUT /tenant/booking/calendar": [
    "configurar_calendario_de_citas",
    "Configurar el calendario de citas",
  ],
  "GET /tenant/booking/reservations": ["ver_reservas", "Ver citas"],
  "POST /tenant/booking/reservations": ["reservar_cita", "Reservar una cita"],
  "POST /tenant/booking/reservations/{id}/cancel": [
    "cancelar_cita",
    "Cancelar una cita",
  ],
  "POST /tenant/booking/reservations/{id}/conference": [
    "crear_videollamada_para_cita",
    "Crear una videollamada para una cita",
  ],
  "GET /tenant/booking/public-links": [
    "ver_enlaces_publicos_de_reservas",
    "Ver enlaces públicos de reservas",
  ],
  "POST /tenant/booking/public-links": [
    "crear_enlace_para_reservar_citas",
    "Crear un enlace para reservar citas",
  ],
  "POST /tenant/booking/public-links/{id}/revoke": [
    "revocar_enlace_de_reservas",
    "Revocar un enlace de reservas",
  ],
  "POST /tenant/booking/public-links/{id}/short-url": [
    "acortar_enlace_de_reservas",
    "Acortar un enlace de reservas",
  ],
  "DELETE /tenant/booking/public-links/{id}": [
    "eliminar_enlace_de_reservas",
    "Eliminar un enlace de reservas",
  ],
  "GET /studio/crm-workspace": [
    "consultar_conexiones_de_crm",
    "Consultar conexiones de CRM",
  ],
  "GET /studio/crm-workspace/salesforce": [
    "consultar_pantallas_de_salesforce",
    "Consultar pantallas de Salesforce",
  ],
  "GET /studio/crm-workspace/zoho": [
    "consultar_pantallas_de_zoho",
    "Consultar pantallas de Zoho",
  ],
  "GET /studio/crm-workspace/pipedrive": [
    "consultar_pantallas_de_pipedrive",
    "Consultar pantallas de Pipedrive",
  ],
  "GET /studio/objects/{name}/deletion-preview": [
    "previsualizar_eliminacion_de_pantalla",
    "Previsualizar la eliminación de una pantalla",
  ],
  "DELETE /studio/objects/{name}": [
    "eliminar_pantalla",
    "Eliminar una pantalla",
  ],
  "PATCH /studio/objects/{name}/performance": [
    "actualizar_rendimiento_de_pantalla",
    "Actualizar el rendimiento de una pantalla",
  ],
  "GET /studio/notifications": [
    "listar_notificaciones",
    "Listar notificaciones",
  ],
  "GET /studio/notifications/count": [
    "consultar_numero_de_notificaciones",
    "Consultar el número de notificaciones",
  ],
  "POST /studio/notifications/read-all": [
    "marcar_todas_las_notificaciones_como_leidas",
    "Marcar todas las notificaciones como leídas",
  ],
  "POST /studio/notifications/{id}/read": [
    "marcar_notificacion_como_leida",
    "Marcar una notificación como leída",
  ],
  "POST /studio/notifications/{id}/archive": [
    "archivar_notificacion",
    "Archivar una notificación",
  ],
  "POST /studio/notifications/{id}/resolve": [
    "resolver_notificacion",
    "Resolver una notificación",
  ],
  "GET /studio/notifications/action/{id}": [
    "consultar_accion_de_notificacion",
    "Consultar una acción de notificación",
  ],
  "GET /studio/notifications/follows": [
    "listar_seguimientos",
    "Listar seguimientos",
  ],
  "POST /studio/notifications/follow": [
    "crear_seguimiento",
    "Crear un seguimiento",
  ],
  "DELETE /studio/notifications/follow/{collection}": [
    "dejar_de_seguir_coleccion",
    "Dejar de seguir una colección",
  ],
  "GET /studio/workflow-bundles": [
    "listar_paquetes_de_flujos",
    "Listar paquetes de flujos",
  ],
  "POST /studio/workflow-bundles/{id}/prepare": [
    "preparar_paquete_de_flujos",
    "Preparar un paquete de flujos",
  ],
  "GET /studio/workflows": ["listar_flujos", "Listar flujos"],
  "POST /studio/workflows": ["crear_flujo", "Crear un flujo"],
  "GET /studio/workflows/{id}": ["consultar_flujo", "Consultar un flujo"],
  "PUT /studio/workflows/{id}": ["actualizar_flujo", "Actualizar un flujo"],
  "POST /studio/workflows/{id}/publish": [
    "publicar_flujo",
    "Publicar un flujo",
  ],
  "POST /studio/workflows/{id}/enabled": [
    "cambiar_estado_de_flujo",
    "Cambiar el estado de un flujo",
  ],
  "POST /studio/workflows/{id}/start": ["ejecutar_flujo", "Ejecutar un flujo"],
  "GET /studio/workflows/{id}/executions": [
    "listar_ejecuciones_de_flujo",
    "Listar ejecuciones de un flujo",
  ],
  "GET /studio/workflow-executions/{id}": [
    "consultar_ejecucion_de_flujo",
    "Consultar una ejecución de flujo",
  ],
  "GET /studio/workflow-executions/request-health": [
    "consultar_estado_de_solicitudes_de_flujo",
    "Consultar la salud de las solicitudes de flujo",
  ],
  "POST /studio/workflow-executions/{id}/request-retry": [
    "solicitar_reintento_de_flujo",
    "Solicitar un reintento de flujo",
  ],
  "POST /studio/workflow-executions/{id}/request-review": [
    "solicitar_revision_de_flujo",
    "Solicitar la revisión de un flujo",
  ],
  "POST /studio/workflow-executions/{id}/cancel": [
    "cancelar_ejecucion_de_flujo",
    "Cancelar una ejecución de flujo",
  ],
  "POST /studio/workflow-executions/{id}/retry": [
    "reintentar_ejecucion_de_flujo",
    "Reintentar una ejecución de flujo",
  ],
  "GET /studio/workflow-receipts": [
    "listar_comprobantes_de_flujos",
    "Listar comprobantes de flujos",
  ],
  "GET /studio/workflow-receipts/{id}": [
    "consultar_comprobante_de_flujo",
    "Consultar un comprobante de flujo",
  ],
  "POST /studio/workflow-receipts/{id}/resume": [
    "reanudar_flujo_desde_su_comprobante",
    "Reanudar un flujo desde su comprobante",
  ],
  "GET /studio/workflow-inbox": [
    "consultar_bandeja_de_flujos",
    "Consultar la bandeja de flujos",
  ],
  "POST /studio/workflow-inbox/{id}/resolve": [
    "resolver_tarea_de_bandeja_de_flujos",
    "Resolver una tarea de la bandeja de flujos",
  ],
  "GET /studio/file/{id}/delivery": [
    "consultar_entrega_de_archivo",
    "Consultar la entrega de un archivo",
  ],
  "GET /studio/file/{id}/delivery/folders": [
    "listar_carpetas_de_entrega",
    "Listar carpetas de entrega",
  ],
  "POST /studio/file/{id}/delivery/prepare": [
    "preparar_entrega_de_archivo",
    "Preparar la entrega de un archivo",
  ],
  "POST /studio/file/{id}/delivery/confirm": [
    "confirmar_entrega_de_archivo",
    "Confirmar la entrega de un archivo",
  ],
  "GET /studio/file/{id}/revisions": [
    "listar_revisiones_de_archivo",
    "Listar revisiones de un archivo",
  ],
  "GET /api/tenants/{tenantId}/quote-links": [
    "listar_enlaces_de_cotizacion",
    "Listar enlaces de cotización",
  ],
  "DELETE /api/tenants/{tenantId}/quote-links/{id}": [
    "revocar_enlace_de_cotizacion",
    "Revocar un enlace de cotización",
  ],
  "my-day:bookings:read": ["ver_mis_citas", "Ver mis citas"],
};

const solution: Record<string, ToolIdentity> = {
  "search-lawyers": ["buscar_abogados", "Buscar abogados"],
  "appointment-slots": [
    "consultar_horarios_de_citas",
    "Consultar horarios disponibles para una cita",
  ],
  "book-appointment": ["reservar_cita_con_abogado", "Reservar una cita"],
  "reschedule-appointment": [
    "reprogramar_cita_con_abogado",
    "Reprogramar una cita",
  ],
  "cancel-appointment": ["cancelar_cita_con_abogado", "Cancelar una cita"],
  "draft-tutela": ["preparar_tutela", "Preparar un borrador de tutela"],
  "draft-denuncia": ["preparar_denuncia", "Preparar un borrador de denuncia"],
  "draft-demanda": ["preparar_demanda", "Preparar un borrador de demanda"],
  "calculate-estimate": [
    "estimar_valor_del_caso",
    "Calcular una estimación del caso",
  ],
  "generate-petition": ["preparar_peticion", "Preparar una petición"],
  "generate-claim": ["preparar_reclamacion", "Preparar una reclamación"],
  "generate-guide": ["preparar_guia_del_caso", "Preparar una guía del caso"],
  "list-projects": [
    "listar_proyectos_de_licitacion",
    "Listar proyectos de licitación",
  ],
  "create-project": [
    "crear_proyecto_de_licitacion",
    "Crear un proyecto de licitación",
  ],
  "get-bid-context": [
    "consultar_contexto_de_licitacion",
    "Consultar el contexto de una licitación",
  ],
  "create-requirement": [
    "crear_requisito_de_licitacion",
    "Crear un requisito de licitación",
  ],
  "read-proposal": ["consultar_propuesta", "Consultar una propuesta"],
  "review-proposal": ["revisar_propuesta", "Revisar una propuesta"],
  "save-proposal": ["guardar_propuesta", "Guardar una propuesta"],
  "compare-autos-quotes": [
    "comparar_cotizaciones_de_autos",
    "Comparar cotizaciones de autos",
  ],
  "compare-soat-quotes": [
    "comparar_cotizaciones_de_soat",
    "Comparar cotizaciones de SOAT",
  ],
  "compare-vida-quotes": [
    "comparar_cotizaciones_de_vida",
    "Comparar cotizaciones de vida",
  ],
  "compare-published-quotes": [
    "comparar_cotizaciones_publicadas",
    "Comparar cotizaciones publicadas",
  ],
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

function isShippedPlugin(tool: TitleInput) {
  return (
    tool.plugin === "custom.laborapp-contact" ||
    tool.plugin === "custom.laborapp-cases" ||
    tool.plugin === "procurement.licitaciones" ||
    tool.plugin === "procurement.licitaciones-mcp" ||
    tool.plugin === "insurance.quotes" ||
    tool.plugin === "insurance.quote-autos" ||
    tool.plugin === "insurance.quote-soat" ||
    tool.plugin === "insurance.quote-vida"
  );
}

export function toolDisplayTitle(tool: TitleInput): string {
  // Personal aliases and plugin record wrappers retain the underlying core ID.
  const underlying = tool.id.replace(/^personal:[^:]+:[^:]+:/, "");
  const coreId =
    underlying.match(/(?:^|:)((?:GET|POST|PUT|PATCH|DELETE) \/.*)$/)?.[1] ??
    underlying;
  const normalized = normalizeCore(coreId);
  if (Object.hasOwn(core, normalized)) return core[normalized][1];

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
  if (isShippedPlugin(tool) && key && Object.hasOwn(solution, key))
    return solution[key][1];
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

// Only host-owned operations get unqualified names. The catalog still owns
// the original identifiers, exact version pins, action bindings and grants.
// Resource-specific tools keep their per-resource discriminator even when
// only one is visible. A user's permissions must never change a name's target.
export function toolCallName(
  tool: TitleInput & Pick<Tool, "coreOperationId">,
): string {
  const personal = /^personal:([^:]+):[^:]+:(.+)$/.exec(tool.id);
  if (personal && personal[1] !== tool.plugin) return tool.name;
  const key = normalizeCore(personal?.[2] ?? tool.id);
  if (Object.hasOwn(core, key)) {
    const [name] = core[key];
    // These wrappers can be selected alongside the original Core operation.
    if (personal && tool.coreOperationId) {
      if (tool.plugin === "custom.personal-pages") return "paginas_" + name;
      if (tool.plugin === "custom.personal-bookings") return "agenda_" + name;
      if (tool.plugin === "custom.personal-office-suite")
        return "oficina_" + name;
      return tool.name;
    }
    return name;
  }
  if (tool.id.startsWith("public:form:")) {
    const qualifier = tool.name.match(/_[a-f0-9]{12}$/)?.[0];
    if (qualifier) {
      if (tool.id.endsWith(":compare-prices:read"))
        return "comparar_precios" + qualifier;
      return (
        (tool.name.startsWith("savia_open_quote_form_")
          ? "iniciar_cotizacion"
          : "abrir_formulario") + qualifier
      );
    }
  }
  if (tool.id === "public:quotes:compare-shared-report:read")
    return "comparar_cotizaciones_publicadas";
  const match = /^(solution|public):([^:]+):[^:]+:([^:]+):(read|write)$/.exec(
    tool.id,
  );
  if (
    match &&
    match[2] === tool.plugin &&
    isShippedPlugin(tool) &&
    match[4] === (tool.write ? "write" : "read")
  ) {
    const operation = match[3].replaceAll("_", "-");
    if (Object.hasOwn(solution, operation)) {
      const [name] = solution[operation];
      // A server can publish a public template and a signed-in action
      // together. The latter can persist a draft and needs a distinct name.
      if (
        tool.plugin === "custom.laborapp-contact" &&
        match[1] === "solution" &&
        (operation === "draft-tutela" || operation === "search-lawyers")
      )
        return name + "_en_laborapp";
      if (tool.plugin === "procurement.licitaciones-mcp")
        return name + "_en_propuestas";
      // The cross-product plugin can coexist with a product-specific
      // comparison and the Core shared-report reader.
      if (tool.plugin === "insurance.quotes") return name + "_en_seguros";
      return name;
    }
  }
  return tool.name;
}
