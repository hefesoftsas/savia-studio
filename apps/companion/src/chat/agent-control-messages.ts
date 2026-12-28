import type { Locale } from "../i18n";

const phrase = (
  es: string,
  en: string,
  pt: string,
): Record<Locale, string> => ({ es, en, pt });

export const agentControlMessages = {
  agents: phrase("Agentes", "Agents", "Agentes"),
  skills: phrase("Skills", "Skills", "Skills"),
  manageAgents: phrase(
    "Administrar agentes",
    "Manage agents",
    "Gerenciar agentes",
  ),
  manageSkills: phrase(
    "Administrar skills",
    "Manage skills",
    "Gerenciar skills",
  ),
  search: phrase("Buscar", "Search", "Buscar"),
  noAgent: phrase("Sin agente", "No agent", "Sem agente"),
  noResults: phrase("Sin resultados", "No results", "Sem resultados"),
  remove: phrase("Quitar", "Remove", "Remover"),
  clear: phrase("Usar chat normal", "Use standard chat", "Usar chat normal"),
  more: phrase("Más skills", "More skills", "Mais skills"),
  commands: phrase(
    "Comandos de agentes y skills",
    "Agent and skill commands",
    "Comandos de agentes e skills",
  ),
  commandHelp: phrase(
    "Elige una opción con las flechas y Enter.",
    "Choose an option with the arrow keys and Enter.",
    "Escolha uma opção com as setas e Enter.",
  ),
  activity: phrase(
    "Actividad del agente",
    "Agent activity",
    "Atividade do agente",
  ),
  working: phrase("En curso", "Working", "Em andamento"),
  done: phrase("Completado", "Done", "Concluído"),
  error: phrase("Error", "Error", "Erro"),
  turn: phrase("ronda", "turn", "rodada"),
  turns: phrase("rondas", "turns", "rodadas"),
  stopped: phrase("Detenido", "Stopped", "Interrompido"),
  partial: phrase("Parcial", "Partial", "Parcial"),
  plan: phrase("Plan", "Plan", "Plano"),
  calculator: phrase("Calculadora", "Calculator", "Calculadora"),
  clock: phrase("Reloj", "Clock", "Relógio"),
  search_text: phrase("Buscar texto", "Search text", "Buscar texto"),
  read_skill: phrase("Leer skill", "Read skill", "Ler skill"),
  match: phrase("coincidencia", "match", "correspondência"),
  matches: phrase("coincidencias", "matches", "correspondências"),
  step: phrase("paso", "step", "passo"),
  steps: phrase("pasos", "steps", "passos"),
  skillLimit: phrase(
    "Puedes seleccionar hasta 32 skills. Quita una para añadir otra.",
    "You can select up to 32 skills. Remove one to add another.",
    "Você pode selecionar até 32 skills. Remova uma para adicionar outra.",
  ),
} as const;
