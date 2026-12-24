import type { MessageCatalog } from "@/i18n/core";

export const flowsHostMessages = {
  Tenant: ["Organización", "Organization", "Organização"],
  "Could not load tenants.": [
    "No se pudieron cargar las organizaciones.",
    "Could not load organizations.",
    "Não foi possível carregar as organizações.",
  ],
  "Savia Flows is available to active tenant members.": [
    "Para usar Savia Flows, debes ser miembro activo de la organización.",
    "Savia Flows is available to active organization members.",
    "Para usar o Savia Flows, você precisa ser um membro ativo da organização.",
  ],
  "Savia Flows is disabled in this environment.": [
    "Savia Flows está desactivado en este entorno.",
    "Savia Flows is disabled in this environment.",
    "Savia Flows está desativado neste ambiente.",
  ],
  "Choose an active tenant to use Savia Flows.": [
    "Elige una organización activa para usar Savia Flows.",
    "Choose an active organization to use Savia Flows.",
    "Escolha uma organização ativa para usar o Savia Flows.",
  ],
  "Loading Savia Flows…": [
    "Cargando Savia Flows…",
    "Loading Savia Flows…",
    "Carregando Savia Flows…",
  ],
  "Select a tenant": [
    "Selecciona una organización",
    "Select an organization",
    "Selecione uma organização",
  ],
  "Savia Flows editor": [
    "Editor de Savia Flows",
    "Savia Flows editor",
    "Editor do Savia Flows",
  ],
  "Select a tenant to open its Savia Flows workspace.": [
    "Selecciona una organización para abrir su espacio de Savia Flows.",
    "Select an organization to open its Savia Flows workspace.",
    "Selecione uma organização para abrir o espaço do Savia Flows.",
  ],
} as const satisfies MessageCatalog;
