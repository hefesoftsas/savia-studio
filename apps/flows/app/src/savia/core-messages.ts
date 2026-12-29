import { useCallback } from "react";
import { translateFlowsMessage, useFlowsLocale } from "./locale";

// Messages used by the navigation and dashboard are available on first render.
export const coreFlowsMessages: Readonly<
  Record<string, readonly [string, string, string]>
> = {
  Dashboard: ["Inicio", "Dashboard", "Início"],
  Workflows: ["Flujos", "Workflows", "Fluxos"],
  Executions: ["Ejecuciones", "Executions", "Execuções"],
  Feedback: ["Comentarios", "Feedback", "Comentários"],
  Templates: ["Plantillas", "Templates", "Modelos"],
  Playground: ["Entorno de pruebas", "Playground", "Ambiente de testes"],
  Resources: ["Recursos", "Resources", "Recursos"],
  Schemas: ["Esquemas", "Schemas", "Esquemas"],
  Databases: ["Bases de datos", "Databases", "Bancos de dados"],
  Datasets: ["Conjuntos de datos", "Datasets", "Conjuntos de dados"],
  Integrations: ["Integraciones", "Integrations", "Integrações"],
  Secrets: ["Credenciales", "Secrets", "Credenciais"],
  Emails: ["Correos", "Emails", "E-mails"],
  Queues: ["Colas", "Queues", "Filas"],
  Bots: ["Bots", "Bots", "Bots"],
  Settings: ["Configuración", "Settings", "Configurações"],
  "API Keys": ["Claves de API", "API Keys", "Chaves de API"],
  Navigation: ["Navegación", "Navigation", "Navegação"],
  "Choose a section of Savia Flows.": [
    "Elige una sección de Savia Flows.",
    "Choose a section of Savia Flows.",
    "Escolha uma seção do Savia Flows.",
  ],
  Close: ["Cerrar", "Close", "Fechar"],
  Menu: ["Menú", "Menu", "Menu"],
  "Open navigation": ["Abrir navegación", "Open navigation", "Abrir navegação"],
  "Toggle sidebar": [
    "Alternar barra lateral",
    "Toggle sidebar",
    "Alternar barra lateral",
  ],
  Collapse: ["Contraer", "Collapse", "Recolher"],
  "Getting Started": ["Primeros pasos", "Getting Started", "Primeiros passos"],
  "Create your first workflow or explore templates": [
    "Crea tu primer flujo o explora las plantillas.",
    "Create your first workflow or explore templates",
    "Crie seu primeiro fluxo ou explore os modelos.",
  ],
  "Take a Tour": ["Ver recorrido", "Take a Tour", "Ver apresentação"],
  "Create Workflow": ["Crear flujo", "Create Workflow", "Criar fluxo"],
  "Create workflow": ["Crear flujo", "Create workflow", "Criar fluxo"],
  "Browse Templates": ["Ver plantillas", "Browse Templates", "Ver modelos"],
  "Number of workflows": [
    "Cantidad de flujos",
    "Number of workflows",
    "Quantidade de fluxos",
  ],
  "Number of executions": [
    "Cantidad de ejecuciones",
    "Number of executions",
    "Quantidade de execuções",
  ],
  "View Workflows": ["Ver flujos", "View Workflows", "Ver fluxos"],
  "View Executions": ["Ver ejecuciones", "View Executions", "Ver execuções"],
  "No dashboard data available.": [
    "No hay datos de inicio disponibles.",
    "No dashboard data available.",
    "Não há dados de início disponíveis.",
  ],
  "Cancel tour": ["Cancelar recorrido", "Cancel tour", "Cancelar tour"],
  Retry: ["Reintentar", "Retry", "Tentar novamente"],
  "Loading...": ["Cargando…", "Loading...", "Carregando…"],
};

export function useFlowsMessages(messages = coreFlowsMessages) {
  const locale = useFlowsLocale();
  return useCallback(
    (key: string, params: Record<string, string | number> = {}) =>
      translateFlowsMessage(messages, locale, key, params),
    [locale, messages],
  );
}
