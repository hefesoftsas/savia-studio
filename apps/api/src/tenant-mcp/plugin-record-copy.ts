import { mcpToolAliasName } from "@savia/studio-shared/mcp-tool-alias";
import type { Tool } from "./catalog";

type Target = Pick<Tool, "id" | "plugin" | "write"> &
  Partial<
    Pick<Tool, "collection" | "path" | "coreOperationId" | "pluginRecord">
  >;

// Only the host's known plugin/collection pairs have a fixed noun. A visible
// screen, a tenant-defined collection name or a label cannot claim one.
const nouns = new Map<string, [string, string]>([
  [
    "insurance.quotes/cotizaciones",
    ["cotización de seguro", "cotizaciones de seguros"],
  ],
  [
    "custom.laborapp-cases/laborapp_cases",
    ["expediente laboral", "expedientes laborales"],
  ],
  [
    "custom.laborapp-contact/laborapp_contacts",
    ["solicitud de asesoría", "solicitudes de asesoría"],
  ],
  [
    "custom.laborapp-contact/laborapp_contact_channels",
    ["canal de asesoría", "canales de asesoría"],
  ],
  [
    "procurement.licitaciones-mcp/procurement_projects",
    ["proyecto de oferta", "proyectos de oferta"],
  ],
  [
    "procurement.licitaciones/procurement_projects",
    ["proyecto de contratación", "proyectos de contratación"],
  ],
  [
    "procurement.licitaciones/procurement_opportunities",
    ["oportunidad de licitación", "oportunidades de licitación"],
  ],
  [
    "procurement.licitaciones/procurement_requirements",
    ["requisito del proyecto", "requisitos del proyecto"],
  ],
  [
    "procurement.licitaciones/procurement_project_tasks",
    ["tarea de licitación", "tareas de licitación"],
  ],
  [
    "procurement.licitaciones/procurement_technical_drafts",
    ["propuesta técnica", "propuestas técnicas"],
  ],
  [
    "procurement.licitaciones/procurement_offer_drafts",
    ["borrador de oferta económica", "borradores de oferta económica"],
  ],
  [
    "procurement.licitaciones/procurement_feasibility_drafts",
    ["informe de factibilidad", "informes de factibilidad"],
  ],
]);

// These projections return different fields from a complete record. Keep
// the Store's description of those boundaries and its recordId schema.
const projections = new Map<string, [string, string]>([
  [
    "custom.laborapp-cases/case-summary",
    ["laborapp_cases", "Consultar resumen del expediente"],
  ],
  [
    "custom.laborapp-cases/case-stage",
    ["laborapp_cases", "Consultar etapa del expediente"],
  ],
  [
    "custom.laborapp-cases/employment-contract",
    ["laborapp_cases", "Consultar contrato laboral"],
  ],
  [
    "custom.laborapp-cases/outstanding-benefits",
    ["laborapp_cases", "Consultar pagos pendientes"],
  ],
  [
    "custom.laborapp-cases/saved-estimate",
    ["laborapp_cases", "Consultar estimación guardada"],
  ],
  [
    "custom.laborapp-cases/filing-timeline",
    ["laborapp_cases", "Consultar fechas de radicación"],
  ],
  [
    "custom.laborapp-contact/contact-summary",
    ["laborapp_contacts", "Consultar resumen de la solicitud de asesoría"],
  ],
  [
    "custom.laborapp-contact/request-status",
    ["laborapp_contacts", "Consultar estado de la asesoría"],
  ],
  [
    "custom.laborapp-contact/professional-services",
    ["laborapp_contact_channels", "Consultar servicios del abogado"],
  ],
  [
    "custom.laborapp-contact/consultation-terms",
    ["laborapp_contact_channels", "Consultar condiciones de asesoría"],
  ],
]);

function identity(title: string, description?: string) {
  return { title, name: mcpToolAliasName(title), description };
}

export function pluginRecordCopy(tool: Target) {
  const { id, plugin, collection, path, write } = tool;
  if (!plugin || !collection || !path) return;
  if (id.startsWith("plugin:") && !write) {
    const entry = /^plugin:([^:/]+):[^:]+:([^:]+):\2:read$/.exec(id);
    if (!entry || entry[1] !== plugin) return;
    const key = plugin + "/" + entry[2];
    const action = projections.get(key);
    if (
      !action ||
      action[0] !== collection ||
      path.replace(/^\/v1\/studio\/\d+\/api\/extensions\//, "") !==
        plugin + "/record-reads/" + entry[2]
    )
      return;
    return identity(action[1]);
  }
  if (!tool.pluginRecord || !tool.coreOperationId) return;
  const entry =
    /^plugin-record:([^:]+):[^:]+:((GET|POST|PATCH|DELETE) .+)$/.exec(id);
  if (!entry || entry[1] !== plugin || entry[2] !== tool.coreOperationId)
    return;
  const method = entry[3];
  const route =
    /^\/v1\/studio\/\d+\/api\/records\/([a-z][a-z0-9_]*)(\/\{id\})?$/.exec(
      path,
    );
  if (
    !route ||
    route[1] !== collection ||
    tool.coreOperationId !== method + " " + path
  )
    return;
  const pair = nouns.get(plugin + "/" + collection);
  if (!pair) return;
  const [singular, plural] = pair;
  const item = route[2];
  if (write !== (method !== "GET")) return;
  if (!item && method === "GET")
    return identity(
      "Listar " + plural,
      "Muestra los registros de " +
        plural +
        " disponibles en este espacio según tus permisos. Usa query para filtrar los resultados.",
    );
  if (item && method === "GET")
    return identity(
      "Consultar " + singular,
      "Consulta el registro de " +
        singular +
        " indicado en path.id, dentro de este espacio.",
    );
  const verb =
    !item && method === "POST"
      ? "Registrar"
      : item && method === "PATCH"
        ? "Actualizar"
        : item && method === "DELETE"
          ? "Eliminar"
          : undefined;
  if (!verb) return;
  return identity(
    verb + " " + singular,
    verb +
      " un registro de " +
      singular +
      " en este espacio. Confirma el cambio antes de continuar. Esta acción solo afecta a los datos de Savia.",
  );
}
