import { pagesSidebarMessages } from "./pages-sidebar-messages";
import type { MessageCatalog } from "@/i18n/core";
export const pagesHomeMessages = {
  ...pagesSidebarMessages,
  More: ["Más", "More", "Mais"],
  "Save link": ["Guardar enlace", "Save link", "Salvar link"],
  "Untitled folder": [
    "Carpeta sin título",
    "Untitled folder",
    "Pasta sem título",
  ],
  "Your pages": ["Tus páginas", "Your pages", "Suas páginas"],
  "Pages hint": [
    "Notas, proyectos y documentos, organizados a tu manera.",
    "Notes, projects and documents, organized your way.",
    "Notas, projetos e documentos, organizados do seu jeito.",
  ],
  "Search hint": [
    "Buscar por título o contenido…",
    "Search by title or content…",
    "Buscar por título ou conteúdo…",
  ],
  Untitled: ["Sin título", "Untitled", "Sem título"],
  "Search pages": [
    "Buscar páginas y contenido",
    "Search pages and content",
    "Buscar páginas e conteúdo",
  ],
  "One page search result": ["1 resultado", "1 result", "1 resultado"],
  "Multiple page search results": [
    "%{count} resultados",
    "%{count} results",
    "%{count} resultados",
  ],
  "Page updated date": [
    "Actualizada: %{date}",
    "Updated: %{date}",
    "Atualizada: %{date}",
  ],
  "Team private": ["Equipo: privado", "Team: private", "Equipe: privada"],
  "Team shared": [
    "Equipo: compartido",
    "Team: shared",
    "Equipe: compartilhada",
  ],
  Retry: ["Reintentar", "Retry", "Tentar novamente"],
  "Retry page list": [
    "Reintentar lista de páginas",
    "Retry page list",
    "Tentar carregar a lista de páginas novamente",
  ],
  "Page list unavailable": [
    "No se pudo actualizar la lista de páginas.",
    "Could not refresh the page list.",
    "Não foi possível atualizar a lista de páginas.",
  ],
  Empty: [
    "Un lugar para tus ideas y proyectos",
    "A place for your ideas and projects",
    "Um lugar para suas ideias e projetos",
  ],
  "Pages options": [
    "Opciones de páginas",
    "Pages options",
    "Opções de páginas",
  ],
  "Export all my pages": [
    "Exportar todas mis páginas",
    "Export all my pages",
    "Exportar todas as minhas páginas",
  ],
  "Import pages": ["Importar páginas", "Import pages", "Importar páginas"],
  "Could not export pages": [
    "No se pudieron exportar las páginas. Inténtalo de nuevo.",
    "Could not export pages. Try again.",
    "Não foi possível exportar as páginas. Tente novamente.",
  ],
  "Could not import pages": [
    "No se pudieron importar las páginas. Inténtalo de nuevo.",
    "Could not import pages. Try again.",
    "Não foi possível importar as páginas. Tente novamente.",
  ],
  "Exporting pages": [
    "Exportando páginas…",
    "Exporting pages…",
    "Exportando páginas…",
  ],
} as const satisfies MessageCatalog;
