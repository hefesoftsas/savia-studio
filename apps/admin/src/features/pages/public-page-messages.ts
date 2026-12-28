import type { MessageCatalog } from "@/i18n/core";

export const publicPageMessages = {
  "Ticket summary private placeholder": [
    "El resumen de tickets solo está disponible para lectores conectados.",
    "Ticket summary is available only to connected readers.",
    "O resumo de tickets está disponível apenas para leitores conectados.",
  ],
  "Inside folder": ["Contenido", "Contents", "Conteúdo"],
  "Public link": ["Enlace público", "Public link", "Link público"],
  "Public page unavailable": [
    "Página pública no disponible",
    "Public page unavailable",
    "Página pública indisponível",
  ],
  "Invalid public link": [
    "El enlace público no es válido o ya no está disponible.",
    "This public link is invalid or no longer available.",
    "Este link público é inválido ou não está mais disponível.",
  ],
  "Public page load failed": [
    "No se pudo cargar la página. Revisa tu conexión e inténtalo de nuevo.",
    "Could not load this page. Check your connection and try again.",
    "Não foi possível carregar esta página. Verifique sua conexão e tente novamente.",
  ],
  "Public page requests are limited. Try again after %{time}.": [
    "Se limitaron las solicitudes de páginas públicas. Vuelve a intentarlo después de las %{time}.",
    "Public page requests are limited. Try again after %{time}.",
    "As solicitações de páginas públicas estão limitadas. Tente novamente depois de %{time}.",
  ],
  "Loading public page": [
    "Cargando página…",
    "Loading page…",
    "Carregando página…",
  ],
  "Private collection": [
    "Los datos de la colección no están disponibles en la vista pública.",
    "Collection data is not available in the public view.",
    "Os dados da coleção não estão disponíveis na visualização pública.",
  ],
  "Download attachment": [
    "Descargar archivo",
    "Download attachment",
    "Baixar anexo",
  ],
  "Loading attachment": [
    "Cargando archivo…",
    "Loading attachment…",
    "Carregando arquivo…",
  ],
  "Attachment unavailable": [
    "No se pudo cargar el archivo.",
    "Could not load this attachment.",
    "Não foi possível carregar este arquivo.",
  ],
  Details: ["Detalles", "Details", "Detalhes"],
  "Completed task": ["Tarea completada", "Completed task", "Tarefa concluída"],
  "Open task": ["Tarea pendiente", "Open task", "Tarefa pendente"],
  Breadcrumbs: ["Ruta", "Breadcrumbs", "Caminho"],
  Subpages: ["Subpáginas", "Subpages", "Subpáginas"],
  "No page content": [
    "Esta página no tiene contenido.",
    "This page has no content.",
    "Esta página não tem conteúdo.",
  ],
  Retry: ["Reintentar", "Retry", "Tentar novamente"],
} as const satisfies MessageCatalog;
