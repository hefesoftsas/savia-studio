import { describe, expect, it } from "vitest";
import { parsePortableProfile } from "./portable-profiles";
import {
  maxProfileBytes,
  maxCustomSkills,
  maxProfileInstructions,
} from "./profile-limits";

import {
  agentLibrarySchema,
  agentToolNames,
  availableAgents,
  builtins,
  emptyAgentLibrary,
  skillMarkdown,
  withAgentModel,
  type ChatAgent,
  type ChatSkill,
} from "./agent-library";

const skill: ChatSkill = {
  id: "skill-11111111-1111-4111-8111-111111111111",
  name: "meeting-notes",
  description: "Summarize meetings",
  instructions: "List decisions and actions.",
};
const agent: ChatAgent = {
  id: "agent-22222222-2222-4222-8222-222222222222",
  name: "Coordinator",
  description: "Coordinate work",
  instructions: "Track decisions.",
  skills: [skill.id, "builtin-skill-planning"],
  tools: ["plan", "read_skill"],
};

describe("agent library", () => {
  it("provides localized builtins with stable references in every locale", () => {
    const en = builtins("en");
    for (const locale of ["es", "pt", "en"] as const) {
      const entries = builtins(locale);
      expect(entries.agents).toHaveLength(4);
      expect(entries.skills).toHaveLength(8);
      expect(entries.agents.map((a) => a.id)).toEqual(
        en.agents.map((a) => a.id),
      );
      expect(entries.skills.map((s) => s.id)).toEqual(
        en.skills.map((s) => s.id),
      );
      expect(
        entries.agents.every((a) =>
          a.skills.every((id) => entries.skills.some((s) => s.id === id)),
        ),
      ).toBe(true);
      expect(
        entries.skills.every((s) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.name)),
      ).toBe(true);
    }
    expect(builtins("es").agents[0].name).not.toBe(en.agents[0].name);
    expect(
      availableAgents({ agents: [agent], skills: [skill] }, "en").agents,
    ).toHaveLength(5);
    expect(emptyAgentLibrary()).toEqual({ agents: [], skills: [] });
  });

  it("resolves the four bundled documents and preserves previously imported copies", () => {
    const built = builtins("es");
    const extra = built.skills.slice(4);
    expect(extra.map((s) => s.name)).toEqual([
      "meeting-decisions",
      "compare-options",
      "check-figures",
      "issue-reproduction",
    ]);
    expect(extra.every((s) => s.instructions.includes("language"))).toBe(true);
    const withBuiltins = { ...agent, skills: extra.map((s) => s.id) };
    expect(
      agentLibrarySchema.safeParse({ agents: [withBuiltins], skills: [] })
        .success,
    ).toBe(true);
    const imported = { ...skill, name: extra[0].name };
    const old = agentLibrarySchema.parse({
      agents: [agent],
      skills: [imported],
    });
    expect(
      availableAgents(old, "es").skills.filter((s) => s.name === imported.name),
    ).toEqual([imported]);
    expect(availableAgents(old, "es").agents.at(-1)?.skills).toContain(
      imported.id,
    );
  });

  it("allows a full local library while still bounding each entry", () => {
    const skills = Array.from({ length: maxCustomSkills }, (_, i) => ({
      ...skill,
      id: `skill-${String(i).padStart(36, "0")}`,
      name: `skill-${i}`,
    }));
    skills[0].instructions = "a".repeat(maxProfileInstructions);
    expect(agentLibrarySchema.safeParse({ agents: [], skills }).success).toBe(
      true,
    );
    skills[0].instructions += "a";
    expect(agentLibrarySchema.safeParse({ agents: [], skills }).success).toBe(
      false,
    );
    skills[0].instructions = "OK";
    expect(
      agentLibrarySchema.safeParse({ agents: [], skills: [...skills, skill] })
        .success,
    ).toBe(false);
  });

  it("validates references, unique names, tools, limits and control characters", () => {
    expect(
      agentLibrarySchema.safeParse({ agents: [agent], skills: [skill] })
        .success,
    ).toBe(true);
    expect(
      agentLibrarySchema.safeParse({ agents: [agent], skills: [] }).success,
    ).toBe(false);
    expect(
      agentLibrarySchema.safeParse({ agents: [agent, agent], skills: [skill] })
        .success,
    ).toBe(false);
    expect(
      agentLibrarySchema.safeParse({
        agents: [],
        skills: [{ ...skill, name: "source-review" }],
      }).success,
    ).toBe(false);
    expect(
      agentLibrarySchema.safeParse({
        agents: [{ ...agent, tools: ["plan", "plan"] }],
        skills: [skill],
      }).success,
    ).toBe(false);
    expect(
      agentLibrarySchema.safeParse({
        agents: [],
        skills: [{ ...skill, instructions: "Bad\u0000text" }],
      }).success,
    ).toBe(false);
    expect(
      agentLibrarySchema.safeParse({
        agents: [],
        skills: [{ ...skill, name: "Bad Name" }],
      }).success,
    ).toBe(false);
    expect(
      agentLibrarySchema.safeParse({
        agents: [],
        skills: Array(33).fill(skill),
      }).success,
    ).toBe(false);
    expect(agentToolNames).toContain("search_text");
  });

  it("preserves a provider scoped model and can return to the current model", () => {
    const model = "openai::gpt-example" as const;
    const configured = withAgentModel(agent, model);
    expect(
      agentLibrarySchema.safeParse({ agents: [configured], skills: [skill] })
        .success,
    ).toBe(true);
    expect(configured.model).toBe(model);
    expect(withAgentModel(configured).model).toBeUndefined();
  });
});

describe("SKILL.md import", () => {
  const parseSkillMarkdown = (markdown: string) => {
    const result = parsePortableProfile("skill", "SKILL.md", markdown);
    if (!result) return;
    const { name, description, instructions } = result;
    return { name, description, instructions };
  };
  it("round trips portable skill content without exposing local IDs", () => {
    const original = {
      ...skill,
      description: 'Review "notes": café',
      instructions: "# Steps\n\nReview decisions.",
    };
    const markdown = skillMarkdown(original);
    expect(markdown).not.toContain(original.id);
    expect(parseSkillMarkdown(markdown)).toEqual({
      name: original.name,
      description: original.description,
      instructions: original.instructions,
    });
  });

  it("ignores optional metadata and never grants declared tools", () => {
    expect(
      parseSkillMarkdown(
        "---\nname: notes\ndescription: Notes\nallowed-tools: Bash\nmetadata:\n  author: Example\n---\nRead the notes.",
      ),
    ).toEqual({
      name: "notes",
      description: "Notes",
      instructions: "Read the notes.",
    });
  });

  it("imports only frontmatter name, description and the instruction body", () => {
    expect(
      parseSkillMarkdown(
        "---\r\nname: meeting-notes\r\ndescription: >\r\n  Summarize\r\n  meetings\r\n---\r\n# Steps\r\nList decisions.",
      ),
    ).toEqual({
      name: "meeting-notes",
      description: "Summarize meetings",
      instructions: "# Steps\nList decisions.",
    });
    expect(
      parseSkillMarkdown(
        '---\nname: notes\ndescription: "A useful skill"\n---\nRead the text.',
      ),
    ).toEqual({
      name: "notes",
      description: "A useful skill",
      instructions: "Read the text.",
    });
  });

  it("rejects unsupported fields, malformed metadata and oversized input", () => {
    expect(
      parseSkillMarkdown(
        "---\nname: notes\ndescription: Notes\nscripts: run.sh\n---\nRead.",
      ),
    ).toBeUndefined();
    expect(
      parseSkillMarkdown(
        "---\nname: notes\nname: other\ndescription: Notes\n---\nRead.",
      ),
    ).toBeUndefined();
    expect(
      parseSkillMarkdown("---\nname: Bad Name\ndescription: Notes\n---\nRead."),
    ).toBeUndefined();
    expect(
      parseSkillMarkdown("---\nname: notes\ndescription: Notes\n---\n"),
    ).toBeUndefined();
    expect(parseSkillMarkdown("x".repeat(maxProfileBytes + 1))).toBeUndefined();
  });
});
