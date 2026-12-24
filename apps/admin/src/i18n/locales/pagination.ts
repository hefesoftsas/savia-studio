import type { MessageCatalog } from "@/i18n/core";

export const paginationMessages = {
  Page: ["Página", "Page", "Página"],
  pagination: ["Paginación", "pagination", "Paginação"],
  "Go to previous page": [
    "Ir a la página anterior",
    "Go to previous page",
    "Ir para a página anterior",
  ],
  Previous: ["Anterior", "Previous", "Anterior"],
  "Go to next page": [
    "Ir a la página siguiente",
    "Go to next page",
    "Ir para a próxima página",
  ],
  Next: ["Siguiente", "Next", "Próxima"],
  "More pages": ["Más páginas", "More pages", "Mais páginas"],
} as const satisfies MessageCatalog;
