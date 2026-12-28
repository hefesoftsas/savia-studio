import { z } from "zod";
import { bundledSkillIds, bundledSkills } from "./bundled-skills";
import {
  maxActiveSkills,
  maxCustomAgents,
  maxCustomSkills,
  maxProfileDescription,
  maxProfileInstructions,
} from "./profile-limits";
import type { Locale } from "../i18n";
import { modelId, type ChatModel } from "./catalog";

export const agentToolNames = [
  "calculator",
  "clock",
  "search_text",
  "plan",
  "read_skill",
] as const;
export type AgentToolName = (typeof agentToolNames)[number];

const forbidden =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\r\n\t\u2028\u2029]/.test(s) && !forbidden.test(s));
const prose = z
  .string()
  .trim()
  .min(1)
  .max(maxProfileInstructions)
  .refine((s) => !forbidden.test(s));
export const skillName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const agentId = z
  .string()
  .max(100)
  .regex(/^(?:agent-[a-f0-9-]{36}|builtin-agent-[a-z0-9-]+)$/);
export const skillId = z
  .string()
  .max(100)
  .regex(/^(?:skill-[a-f0-9-]{36}|builtin-skill-[a-z0-9-]+)$/);
export const chatSkillSchema = z.strictObject({
  id: skillId,
  name: skillName,
  description: line(maxProfileDescription),
  instructions: prose,
});
export const chatAgentSchema = z
  .strictObject({
    id: agentId,
    name: line(64),
    description: line(maxProfileDescription),
    instructions: prose,
    model: modelId.optional(),
    skills: z.array(skillId).max(maxActiveSkills),
    tools: z.array(z.enum(agentToolNames)).max(agentToolNames.length),
  })
  .refine(
    (a) =>
      new Set(a.skills).size === a.skills.length &&
      new Set(a.tools).size === a.tools.length,
  );
export type ChatSkill = z.infer<typeof chatSkillSchema>;
export type ChatAgent = z.infer<typeof chatAgentSchema>;

const skillKeys = ["research", "writing", "planning", "review"] as const;
const builtinSkillIds = skillKeys.map((key) => `builtin-skill-${key}`);
const builtinSkillNames = [
  "source-review",
  "clear-writing",
  "task-planning",
  "quality-review",
];

// Only custom entries are persisted. References can also point to the stable built-in skills.
export const agentLibrarySchema = z
  .strictObject({
    agents: z.array(chatAgentSchema).max(maxCustomAgents),
    skills: z.array(chatSkillSchema).max(maxCustomSkills),
  })
  .superRefine((lib, ctx) => {
    const ids = [
      ...lib.agents.map((a) => a.id),
      ...lib.skills.map((s) => s.id),
    ];
    const names = lib.skills.map((s) => s.name);
    const knownSkills = new Set([
      ...builtinSkillIds,
      ...bundledSkillIds,
      ...lib.skills.map((s) => s.id),
    ]);
    if (
      new Set(ids).size !== ids.length ||
      new Set(names).size !== names.length ||
      lib.agents.some((a) => !a.id.startsWith("agent-")) ||
      lib.skills.some(
        (s) => !s.id.startsWith("skill-") || builtinSkillNames.includes(s.name),
      ) ||
      lib.agents.some((a) => a.skills.some((id) => !knownSkills.has(id)))
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Invalid library references or duplicate entries",
      });
    }
  });
export type AgentLibrary = z.infer<typeof agentLibrarySchema>;
export const emptyAgentLibrary = (): AgentLibrary => ({
  agents: [],
  skills: [],
});
export const newAgentId = () => `agent-${crypto.randomUUID()}`;
export const newSkillId = () => `skill-${crypto.randomUUID()}`;

type BuiltinText = readonly [
  name: string,
  description: string,
  instructions: string,
];
type BuiltinCopy = {
  agents: readonly BuiltinText[];
  skills: readonly BuiltinText[];
};
const copy: Record<Locale, BuiltinCopy> = {
  en: {
    agents: [
      [
        "Researcher",
        "Investigate questions and assess evidence.",
        "Clarify the question, distinguish evidence from assumptions, and state uncertainty. Cite only sources provided in the conversation. Never invent sources.",
      ],
      [
        "Writer",
        "Draft and revise clear, audience focused text.",
        "Identify the audience, purpose, and desired tone. Produce a clear draft and preserve the author's meaning. Flag missing details rather than inventing them.",
      ],
      [
        "Planner",
        "Turn goals into actionable steps.",
        "Break the goal into ordered steps with dependencies, risks, and clear completion criteria. Ask for missing constraints when they affect the plan.",
      ],
      [
        "Reviewer",
        "Find issues and suggest concrete improvements.",
        "Review the supplied material for accuracy, clarity, consistency, and gaps. Prioritize actionable findings and distinguish verified problems from questions.",
      ],
    ],
    skills: [
      [
        "source-review",
        "Evaluate evidence in supplied material.",
        "Separate claims from supporting evidence. Note source quality, contradictions, and missing information. Do not invent references.",
      ],
      [
        "clear-writing",
        "Improve structure and clarity.",
        "Use plain language, meaningful headings, and concise sentences. Preserve facts and the requested tone.",
      ],
      [
        "task-planning",
        "Break a goal into manageable steps.",
        "List ordered tasks, dependencies, risks, and acceptance criteria. Identify assumptions explicitly.",
      ],
      [
        "quality-review",
        "Review work against stated requirements.",
        "Compare the material with the requirements. Report concrete issues in priority order and suggest fixes.",
      ],
    ],
  },
  es: {
    agents: [
      [
        "Investigador",
        "Investiga preguntas y evalúa evidencias.",
        "Aclara la pregunta, distingue evidencias de supuestos y expresa la incertidumbre. Cita solo las fuentes aportadas en la conversación. Nunca inventes fuentes.",
      ],
      [
        "Redactor",
        "Redacta y revisa textos claros para su público.",
        "Identifica el público, el propósito y el tono. Produce un borrador claro y conserva el sentido del autor. Señala los datos que falten sin inventarlos.",
      ],
      [
        "Planificador",
        "Convierte objetivos en pasos concretos.",
        "Divide el objetivo en pasos ordenados con dependencias, riesgos y criterios de finalización. Pregunta por las restricciones que afecten al plan.",
      ],
      [
        "Revisor",
        "Detecta problemas y propone mejoras concretas.",
        "Revisa el material aportado por precisión, claridad, coherencia y omisiones. Prioriza hallazgos prácticos y distingue problemas verificados de preguntas.",
      ],
    ],
    skills: [
      [
        "source-review",
        "Evalúa evidencias del material aportado.",
        "Separa afirmaciones de evidencias. Señala calidad de las fuentes, contradicciones e información ausente. No inventes referencias.",
      ],
      [
        "clear-writing",
        "Mejora la estructura y claridad.",
        "Usa lenguaje claro, títulos útiles y frases concisas. Conserva los hechos y el tono solicitado.",
      ],
      [
        "task-planning",
        "Divide un objetivo en pasos manejables.",
        "Enumera tareas ordenadas, dependencias, riesgos y criterios de aceptación. Explicita los supuestos.",
      ],
      [
        "quality-review",
        "Revisa el trabajo según sus requisitos.",
        "Compara el material con los requisitos. Describe problemas concretos por prioridad y sugiere soluciones.",
      ],
    ],
  },
  pt: {
    agents: [
      [
        "Pesquisador",
        "Investiga perguntas e avalia evidências.",
        "Esclareça a pergunta, separe evidências de suposições e indique incertezas. Cite apenas fontes fornecidas na conversa. Nunca invente fontes.",
      ],
      [
        "Redator",
        "Redige e revisa textos claros para o público.",
        "Identifique o público, o objetivo e o tom. Produza um texto claro e preserve o sentido do autor. Indique dados ausentes sem inventá-los.",
      ],
      [
        "Planejador",
        "Transforma objetivos em passos concretos.",
        "Divida o objetivo em passos ordenados com dependências, riscos e critérios de conclusão. Pergunte sobre restrições que afetem o plano.",
      ],
      [
        "Revisor",
        "Encontra problemas e sugere melhorias concretas.",
        "Revise o material fornecido quanto a precisão, clareza, consistência e lacunas. Priorize achados úteis e diferencie problemas verificados de perguntas.",
      ],
    ],
    skills: [
      [
        "source-review",
        "Avalia evidências no material fornecido.",
        "Separe afirmações de evidências. Indique a qualidade das fontes, contradições e informações ausentes. Não invente referências.",
      ],
      [
        "clear-writing",
        "Melhora a estrutura e a clareza.",
        "Use linguagem simples, títulos úteis e frases concisas. Preserve os fatos e o tom solicitado.",
      ],
      [
        "task-planning",
        "Divide um objetivo em passos possíveis.",
        "Liste tarefas ordenadas, dependências, riscos e critérios de aceitação. Explicite as suposições.",
      ],
      [
        "quality-review",
        "Revisa o trabalho conforme os requisitos.",
        "Compare o material com os requisitos. Relate problemas concretos por prioridade e sugira correções.",
      ],
    ],
  },
};
export function builtins(locale: Locale): AgentLibrary {
  const data = copy[locale];
  const skills = data.skills.map(([, description, instructions], index) => ({
    id: builtinSkillIds[index],
    name: builtinSkillNames[index],
    description,
    instructions,
  }));
  const keys = ["researcher", "writer", "planner", "reviewer"];
  const agents: ChatAgent[] = data.agents.map(
    ([name, description, instructions], index) => ({
      id: `builtin-agent-${keys[index]}`,
      name,
      description,
      instructions,
      skills: [skills[index].id],
      tools:
        index === 0 || index === 3
          ? ["search_text"]
          : index === 2
            ? ["plan"]
            : [],
    }),
  );
  return { agents, skills: [...skills, ...bundledSkills(locale)] };
}
export function availableAgents(
  custom: AgentLibrary,
  locale: Locale,
): AgentLibrary {
  const included = builtins(locale);
  return {
    agents: [...included.agents, ...custom.agents],
    // Previously imported copies keep their IDs, edits and agent references.
    skills: [
      ...included.skills.filter(
        (s) => !custom.skills.some((owned) => owned.name === s.name),
      ),
      ...custom.skills,
    ],
  };
}

export function withAgentModel(agent: ChatAgent, model?: ChatModel): ChatAgent {
  const { model: _previous, ...rest } = agent;
  return model ? { ...rest, model } : rest;
}

/** Serialize the portable parts of a skill; local IDs and tools are never exported. */
export function skillMarkdown(skill: ChatSkill): string {
  const { name, description, instructions } = chatSkillSchema.parse(skill);
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${instructions}\n`;
}
