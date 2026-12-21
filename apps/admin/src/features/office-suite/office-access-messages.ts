import type { MessageCatalog } from "@/i18n/core";

export const officeAccessMessages = {
  "Office suite is disabled for this tenant.": [
    "La suite de ofimática está deshabilitada para este tenant.",
    "Office suite is disabled for this tenant.",
    "A suíte de escritório está desativada para este tenant.",
  ],
  "Could not check office availability. Reload to retry.": [
    "No se pudo comprobar la disponibilidad de la suite. Recarga para reintentar.",
    "Could not check office availability. Reload to retry.",
    "Não foi possível verificar a disponibilidade da suíte. Recarregue para tentar novamente.",
  ],
  "Could not open Office. Retry to reload this page.": [
    "No se pudo abrir la suite de ofimática. Al reintentar se recargará esta página.",
    "Could not open Office. Retry to reload this page.",
    "Não foi possível abrir a suíte de escritório. Ao tentar novamente, esta página será recarregada.",
  ],
  "Office suite": ["Suite de ofimática", "Office suite", "Suíte de escritório"],
} as const satisfies MessageCatalog;
