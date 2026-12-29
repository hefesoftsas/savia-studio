import { coreFlowsMessages } from "./core-messages";

// Only managers mount the cost card. Keep its messages with that optional chunk.
export const usageFlowsMessages: typeof coreFlowsMessages = {
  ...coreFlowsMessages,
  "Execution budget": [
    "Límites de ejecución",
    "Execution budget",
    "Limites de execução",
  ],
  "Usage and alerts for the current UTC day and month. Quotas are shared across Savia Flows.":
    [
      "Uso y alertas del día y mes actuales en UTC. Las cuotas se comparten en Savia Flows.",
      "Usage and alerts for the current UTC day and month. Quotas are shared across Savia Flows.",
      "Uso e alertas do dia e mês atuais em UTC. As cotas são compartilhadas no Savia Flows.",
    ],
  "Loading execution usage…": [
    "Cargando uso de ejecuciones…",
    "Loading execution usage…",
    "Carregando uso de execuções…",
  ],
  "Execution usage is unavailable.": [
    "El uso de ejecuciones no está disponible.",
    "Execution usage is unavailable.",
    "O uso de execuções está indisponível.",
  ],
  "Executions enabled": [
    "Ejecuciones habilitadas",
    "Executions enabled",
    "Execuções habilitadas",
  ],
  "Executions paused": [
    "Ejecuciones en pausa",
    "Executions paused",
    "Execuções pausadas",
  ],
  "Quota tracking is disabled": [
    "Seguimiento de cuotas desactivado",
    "Quota tracking is disabled",
    "Acompanhamento de cotas desativado",
  ],
  "Your runs this month": [
    "Tus ejecuciones este mes",
    "Your runs this month",
    "Suas execuções neste mês",
  ],
  "Steps in those runs": [
    "Pasos de esas ejecuciones",
    "Steps in those runs",
    "Etapas dessas execuções",
  ],
  "Active runs across Flows": [
    "Ejecuciones activas en Flows",
    "Active runs across Flows",
    "Execuções ativas no Flows",
  ],
  "Shared daily quota": [
    "Cuota diaria compartida",
    "Shared daily quota",
    "Cota diária compartilhada",
  ],
  "Shared monthly quota": [
    "Cuota mensual compartida",
    "Shared monthly quota",
    "Cota mensal compartilhada",
  ],
  "Daily quota exhausted": [
    "Cuota diaria agotada",
    "Daily quota exhausted",
    "Cota diária esgotada",
  ],
  "Monthly quota exhausted": [
    "Cuota mensual agotada",
    "Monthly quota exhausted",
    "Cota mensal esgotada",
  ],
  "Daily quota nearly exhausted": [
    "Cuota diaria casi agotada",
    "Daily quota nearly exhausted",
    "Cota diária quase esgotada",
  ],
  "Monthly quota nearly exhausted": [
    "Cuota mensual casi agotada",
    "Monthly quota nearly exhausted",
    "Cota mensal quase esgotada",
  ],
  "New runs cannot start until the quota resets.": [
    "No se pueden iniciar nuevas ejecuciones hasta que se restablezca la cuota.",
    "New runs cannot start until the quota resets.",
    "Novas execuções não podem começar até a renovação da cota.",
  ],
  "Review frequent triggers and batch collection changes.": [
    "Revisa los inicios frecuentes y agrupa los cambios de colecciones.",
    "Review frequent triggers and batch collection changes.",
    "Revise os gatilhos frequentes e agrupe as alterações de coleções.",
  ],
  "These are operational limits, not a Cloudflare invoice or a guaranteed spending cap. CPU, storage and other Savia services also affect billing.":
    [
      "Estos límites son operativos. La factura y el gasto final también dependen de CPU, almacenamiento y otros servicios de Savia.",
      "These are operational limits, not a Cloudflare invoice or a guaranteed spending cap. CPU, storage and other Savia services also affect billing.",
      "Estes são limites operacionais. A fatura e o gasto final também dependem de CPU, armazenamento e outros serviços do Savia.",
    ],
  "No execution usage available.": [
    "No hay datos de uso de ejecuciones.",
    "No execution usage available.",
    "Não há dados de uso de execuções.",
  ],
};
