import type { FastMCP, ToolConfig } from "@prefecthq/fastmcp-ts/server";

// Display names are maintained here so aliases can share the same title.
// Extension names and workspace data never become display copy.
const titles: Record<string, string> = {
  savia_execute_command: "Ejecutar un comando de dominio",
  savia_execute_personal_action: "Ejecutar una acción personal confirmada",
  savia_get_document: "Consultar un documento de dominio",
  savia_list_documents: "Listar documentos de dominio",
  savia_list_domains: "Listar dominios de Savia",
  savia_search_personal_files: "Buscar mis archivos conectados",
  savia_search_personal_messages: "Buscar mis mensajes conectados",
  savia_list_personal_events: "Listar mis próximos eventos",
  savia_lookup_dane_city: "Consultar el código DANE de una ciudad",
  savia_lookup_quote_vehicle: "Consultar un vehículo por placa",
  savia_get_quote_form: "Consultar los campos de una cotización",
  savia_get_quote_summary: "Consultar el resumen de una cotización",
  savia_list_studio_collections: "Listar colecciones de Studio",
  savia_list_studio_records: "Listar registros de Studio",
  savia_aggregate_studio_records: "Resumir registros de Studio",
  savia_get_studio_record: "Consultar un registro de Studio",
  savia_create_studio_record: "Crear un registro de Studio",
  savia_update_studio_record: "Actualizar un registro de Studio",
  savia_delete_studio_record: "Eliminar un registro de Studio",
  savia_get_studio_record_links: "Consultar enlaces de un registro de Studio",
  savia_get_context: "Consultar mi espacio de trabajo",
  savia_list_screens: "Listar áreas y colecciones disponibles",
  savia_find_operations: "Buscar operaciones disponibles",
  savia_validate_operation: "Validar una operación",
  savia_read_operation: "Consultar mediante una operación",
  savia_write_operation: "Ejecutar una operación de escritura",
  savia_list_employees: "Listar asistentes de IA",
  savia_invoke_employee: "Consultar un asistente de IA",
  savia_confirm_employee_action: "Confirmar una acción del asistente",
  savia_cancel_employee_action: "Cancelar una propuesta del asistente",
  savia_get_employee_action: "Consultar el estado de una propuesta",
  savia_store_catalog: "Listar acciones de complementos",
  savia_store_execute: "Consultar mediante un complemento",
};

// Decorate just the descriptor. FastMCP still owns registration, validation,
// request context and dispatch, including both overloads of tool().
export function titledTools(mcp: FastMCP): Pick<FastMCP, "tool"> {
  return {
    tool(config: ToolConfig, handler: Parameters<FastMCP["tool"]>[1]) {
      const canonical = config.name.replace("_crm_", "_studio_");
      const title = Object.hasOwn(titles, canonical)
        ? titles[canonical]
        : "Consultar una herramienta del complemento";
      mcp.tool(
        {
          ...config,
          title,
          annotations: { ...config.annotations, title },
        },
        handler,
      );
    },
  };
}
