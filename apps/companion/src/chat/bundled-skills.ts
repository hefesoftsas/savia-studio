import type { Locale } from "../i18n";
import meetings from "../../../../docs/companion/skills/meeting-decisions/SKILL.md?raw";
import options from "../../../../docs/companion/skills/compare-options/SKILL.md?raw";
import figures from "../../../../docs/companion/skills/check-figures/SKILL.md?raw";
import issues from "../../../../docs/companion/skills/issue-reproduction/SKILL.md?raw";

// Build-time documents use a fixed header. User-provided files go through the
// separate, lazily loaded YAML/TOML importer and always need review.
function bundle(markdown: string, es: string, pt: string) {
  const match =
    /^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n([\s\S]+)$/.exec(
      markdown.replace(/\r\n/g, "\n"),
    );
  if (!match) throw new Error("Invalid bundled skill");
  const [, name, en, body] = match;
  return {
    id: `builtin-skill-${name}`,
    name,
    description: { en, es, pt },
    instructions: body.trim(),
  };
}

const documents = [
  bundle(
    meetings,
    "Extrae acuerdos, responsables y plazos de una reunión.",
    "Extraia decisões, responsáveis e prazos de uma reunião.",
  ),
  bundle(
    options,
    "Compara propuestas con los mismos criterios y recomienda una opción.",
    "Compare propostas com os mesmos critérios e recomende uma opção.",
  ),
  bundle(
    figures,
    "Recalcula totales y porcentajes para detectar diferencias.",
    "Confira totais e percentuais para encontrar diferenças.",
  ),
  bundle(
    issues,
    "Convierte un informe de error en pasos para reproducirlo y verificar la solución.",
    "Transforme um relato de erro em etapas para reproduzi-lo e verificar a solução.",
  ),
];

export const bundledSkillIds = documents.map((s) => s.id);
export const bundledSkills = (locale: Locale) =>
  documents.map((s) => ({
    ...s,
    description: s.description[locale],
  }));
