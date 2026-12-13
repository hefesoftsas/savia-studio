import type { MessageCatalog } from "@/i18n/core";

export const bookingAccessMessages = {
  "Booking changes are kept while you retry the access check.": [
    "Tus cambios en Citas se conservan mientras reintentas comprobar el acceso.",
    "Booking changes are kept while you retry the access check.",
    "Suas alterações em Agendamentos são preservadas enquanto você tenta verificar o acesso novamente.",
  ],
  Retry: ["Reintentar", "Retry", "Tentar novamente"],
  "Choose an organization": [
    "Elige una organización",
    "Choose an organization",
    "Escolha uma organização",
  ],
  "Open your organization’s workspace to view Bookings.": [
    "Abre el espacio de tu organización para ver Citas.",
    "Open your organization’s workspace to view Bookings.",
    "Abra o espaço da sua organização para ver os Agendamentos.",
  ],
  "Loading organizations…": [
    "Cargando organizaciones…",
    "Loading organizations…",
    "Carregando organizações…",
  ],
  "We couldn’t load your organizations.": [
    "No pudimos cargar las organizaciones.",
    "We couldn’t load your organizations.",
    "Não foi possível carregar suas organizações.",
  ],
  "You have no available organizations. Ask an administrator for access.": [
    "No tienes organizaciones disponibles. Pide acceso a un administrador.",
    "You have no available organizations. Ask an administrator for access.",
    "Você não tem organizações disponíveis. Peça acesso a um administrador.",
  ],
} as const satisfies MessageCatalog;
