import type { MessageCatalog } from "@/i18n/core";

export const shellUiMessages = {
  "Abrir asistente": ["Abrir asistente", "Open assistant", "Abrir assistente"],
  Asistente: ["Asistente", "Assistant", "Assistente"],
  "Savia assistant": ["Asistente Savia", "Savia assistant", "Assistente Savia"],
  Close: ["Cerrar", "Close", "Fechar"],
  Sidebar: ["Menú lateral", "Sidebar", "Menu lateral"],
  "Displays the mobile sidebar.": [
    "Muestra el menú lateral móvil.",
    "Displays the mobile sidebar.",
    "Exibe o menu lateral móvel.",
  ],
  "Toggle Sidebar": [
    "Alternar menú lateral",
    "Toggle Sidebar",
    "Alternar menu lateral",
  ],
  "Redimensionar menú lateral": [
    "Redimensionar menú lateral",
    "Resize sidebar",
    "Redimensionar menu lateral",
  ],
  "Arrastra para cambiar el ancho": [
    "Arrastra para cambiar el ancho",
    "Drag to change the width",
    "Arraste para alterar a largura",
  ],
  "Cargando identidad del tenant…": [
    "Cargando identidad de la organización…",
    "Loading tenant identity…",
    "Carregando identidade da organização…",
  ],
} as const satisfies MessageCatalog;
