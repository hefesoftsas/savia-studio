import type { MessageCatalog } from "@/i18n/core";

export const pagesSidebarMessages = {
  "New folder": ["Nueva carpeta", "New folder", "Nova pasta"],
  "Folder empty": [
    "Esta carpeta está vacía",
    "This folder is empty",
    "Esta pasta está vazia",
  ],
  "Add inside": ["Añadir dentro", "Add inside", "Adicionar dentro"],
  Expand: ["Expandir", "Expand", "Expandir"],
  Collapse: ["Contraer", "Collapse", "Recolher"],
  "Add first": [
    "Crea tu primera página",
    "Create your first page",
    "Crie sua primeira página",
  ],
  Pages: ["Páginas", "Pages", "Páginas"],
  "New page": ["Nueva página", "New page", "Nova página"],
  Reload: ["Volver a abrir", "Reopen", "Reabrir"],
  Cancel: ["Cancelar", "Cancel", "Cancelar"],
  Loading: ["Cargando…", "Loading…", "Carregando…"],
  Unavailable: [
    "No se pudo cargar. Revisa tu conexión y permisos.",
    "Could not load. Check your connection and permissions.",
    "Não foi possível carregar. Verifique sua conexão e permissões.",
  ],
  Delete: ["Eliminar página", "Delete page", "Excluir página"],
  "Delete item": ["Eliminar", "Delete", "Excluir"],
  "Delete hint": [
    "Se eliminará esta página. Elimina primero sus subpáginas.",
    "This page will be deleted. Delete its subpages first.",
    "Esta página será excluída. Exclua suas subpáginas primeiro.",
  ],
} as const satisfies MessageCatalog;
