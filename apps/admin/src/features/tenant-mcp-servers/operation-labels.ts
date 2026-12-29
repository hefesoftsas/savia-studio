import type { MessageCatalog } from "@/i18n/core";
import type { AppLocale } from "@/i18n/app-locale";
import type { TenantMcpOperation } from "./tenant-mcp-servers-client";

// Only host-owned keys are translated. Keep user-defined plugin labels intact.
export const personalPlugins = {
  "custom.personal-my-day": ["Mi día", "My Day", "Meu dia"],
  "custom.personal-companion-recordings": [
    "Grabaciones",
    "Recordings",
    "Gravações",
  ],
  "custom.personal-pages": ["Mis páginas", "My pages", "Minhas páginas"],
  "custom.personal-bookings": [
    "Mis citas",
    "My appointments",
    "Meus agendamentos",
  ],
  "custom.personal-office-suite": [
    "Suite de ofimática",
    "Office suite",
    "Suíte de escritório",
  ],
} as const satisfies MessageCatalog;

export const personalOperations = {
  savia_list_my_day_bookings: [
    "Consultar mis citas confirmadas por fecha",
    "List my confirmed appointments by date",
    "Consultar meus agendamentos confirmados por data",
  ],
  savia_read_my_day_widgets: [
    "Consultar los widgets de Mi día",
    "Read My Day widgets",
    "Consultar os widgets do Meu dia",
  ],
  savia_save_my_day_widgets: [
    "Guardar la configuración de Mi día",
    "Save the My Day layout",
    "Salvar a configuração do Meu dia",
  ],
  savia_list_companion_sessions: [
    "Listar mis sesiones de grabación",
    "List my recording sessions",
    "Listar minhas sessões de gravação",
  ],
  savia_read_companion_session: [
    "Consultar transcripciones, notas y resumen de una sesión",
    "Read a session’s transcripts, notes and summary",
    "Consultar transcrições, notas e resumo de uma sessão",
  ],
  savia_rename_companion_session: [
    "Cambiar el nombre de una sesión",
    "Rename a recording session",
    "Renomear uma sessão de gravação",
  ],
  savia_list_companion_recordings: [
    "Listar mis grabaciones importadas o anteriores",
    "List my imported or older recordings",
    "Listar minhas gravações importadas ou anteriores",
  ],
  savia_read_companion_recording_notes: [
    "Leer la transcripción y las notas de una grabación",
    "Read a recording’s transcript and notes",
    "Ler a transcrição e as notas de uma gravação",
  ],
  savia_list_connected_office_providers: [
    "Listar servicios de ofimática conectados",
    "List connected office providers",
    "Listar serviços de escritório conectados",
  ],
  savia_list_connected_office_documents: [
    "Listar mis documentos conectados",
    "List my connected documents",
    "Listar meus documentos conectados",
  ],
  savia_remove_connected_office_reference: [
    "Quitar la referencia a un documento conectado",
    "Remove a connected document reference",
    "Remover a referência a um documento conectado",
  ],
} as const satisfies MessageCatalog;

export const coreGroups = {
  Collections: ["Colecciones", "Collections", "Coleções"],
  "Record bundles": [
    "Registros relacionados",
    "Record bundles",
    "Registros relacionados",
  ],
  Notifications: ["Notificaciones", "Notifications", "Notificações"],
  Workflows: ["Automatizaciones", "Workflows", "Automações"],
  Documents: ["Documentos", "Documents", "Documentos"],
  "Office attachments": [
    "Adjuntos de ofimática",
    "Office attachments",
    "Anexos de escritório",
  ],
  "Tenant quotes": [
    "Cotizaciones del espacio",
    "Tenant quotes",
    "Cotações do espaço",
  ],
  "Public forms": [
    "Formularios públicos",
    "Public forms",
    "Formulários públicos",
  ],
  "CRM connections": ["Conexiones CRM", "CRM connections", "Conexões CRM"],
  "CRM operations": ["Operaciones CRM", "CRM operations", "Operações CRM"],
  Tenants: ["Espacios de trabajo", "Tenants", "Espaços de trabalho"],
  "Tenant pages": ["Páginas del espacio", "Tenant pages", "Páginas do espaço"],
  "Office settings": [
    "Configuración de ofimática",
    "Office settings",
    "Configurações de escritório",
  ],
  "Workspace options": [
    "Opciones del espacio",
    "Workspace options",
    "Opções do espaço",
  ],
  "User preferences": [
    "Preferencias de usuario",
    "User preferences",
    "Preferências do usuário",
  ],
  "Tenant branding": [
    "Identidad del espacio",
    "Tenant branding",
    "Identidade do espaço",
  ],
  "AI employees": ["Empleados IA", "AI employees", "Funcionários de IA"],
} as const satisfies MessageCatalog;

export function searchText(text: string) {
  return text.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function displayGroup(
  group: string,
  plugin: string | undefined,
  translate: (
    key: keyof typeof personalPlugins | keyof typeof coreGroups,
  ) => string,
) {
  if (plugin)
    return Object.hasOwn(personalPlugins, plugin)
      ? translate(plugin as keyof typeof personalPlugins)
      : group;
  return Object.hasOwn(coreGroups, group)
    ? translate(group as keyof typeof coreGroups)
    : group;
}

export function operationSummary(
  op: TenantMcpOperation,
  translate: (
    key: keyof typeof personalOperations | "Inspect plugin",
  ) => string,
) {
  const name = op.legacyName ?? op.name;
  if (op.id.startsWith("personal:") && Object.hasOwn(personalOperations, name))
    return translate(name as keyof typeof personalOperations);
  if (op.id.startsWith("plugin-info:")) return translate("Inspect plugin");
  return (op.description || op.name).replace(
    /\s+\((GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \/[^)]*\)$/,
    "",
  );
}

// The server's MCP display title is in Spanish. Keep the editor's translated
// copy for other locales and for servers running an older API.
export function operationTitle(
  op: TenantMcpOperation,
  translate: Parameters<typeof operationSummary>[1],
  locale: AppLocale,
) {
  if (locale === "es" && op.title?.trim()) return op.title.trim();
  return operationSummary(op, translate);
}
