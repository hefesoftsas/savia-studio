import type { MessageCatalog } from "@/i18n/core";

export const flowsHostMessages = {
  Tenant: ["Tenant", "Tenant", "Tenant"],
  "Could not load tenants.": [
    "No se pudieron cargar los tenants.",
    "Could not load tenants.",
    "Não foi possível carregar os tenants.",
  ],
  "Savia Flows is available to active tenant members.": [
    "Savia Flows está disponible para miembros activos del tenant.",
    "Savia Flows is available to active tenant members.",
    "Savia Flows está disponível para membros ativos do tenant.",
  ],
  "Savia Flows is disabled in this environment.": [
    "Savia Flows está desactivado en este entorno.",
    "Savia Flows is disabled in this environment.",
    "Savia Flows está desativado neste ambiente.",
  ],
  "Choose an active tenant to use Savia Flows.": [
    "Elige un tenant activo para usar Savia Flows.",
    "Choose an active tenant to use Savia Flows.",
    "Escolha um tenant ativo para usar o Savia Flows.",
  ],
  "Loading Savia Flows…": [
    "Cargando Savia Flows…",
    "Loading Savia Flows…",
    "Carregando Savia Flows…",
  ],
  "Select a tenant": [
    "Selecciona un tenant",
    "Select a tenant",
    "Selecione um tenant",
  ],
  "Savia Flows editor": [
    "Editor de Savia Flows",
    "Savia Flows editor",
    "Editor do Savia Flows",
  ],
  "Select a tenant to open its Savia Flows workspace.": [
    "Selecciona un tenant para abrir su espacio de Savia Flows.",
    "Select a tenant to open its Savia Flows workspace.",
    "Selecione um tenant para abrir o espaço do Savia Flows.",
  ],
} as const satisfies MessageCatalog;
