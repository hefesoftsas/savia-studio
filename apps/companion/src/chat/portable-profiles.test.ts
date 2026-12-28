import { describe, expect, it } from "vitest";
import { parsePortableProfile } from "./portable-profiles";

const skill = (header: string, body = "Read the notes.") =>
  `---\n${header}\n---\n${body}\n`;
const base = "name: meeting-notes\ndescription: Meeting notes";

describe("portable profiles", () => {
  it("imports skill text and ignores extension settings", () => {
    const source = skill(
      `${base}\nversion: 1\nowner: Example\nlast-reviewed: 2026-01-01\nrisk-level: low\nargument-hint: topic\nallowed-tools: Bash\nwhen_to_use: Meetings\ncompatibility: Local\nmetadata:\n  author: Example`,
      "Read [the guide](references/guide.md).",
    );
    expect(parsePortableProfile("skill", "SKILL.md", source)).toEqual({
      name: "meeting-notes",
      description: "Meeting notes",
      instructions: "Read [the guide](references/guide.md).",
      hasExtensions: true,
    });
  });

  it("handles quoted, plain colon and multiline YAML descriptions", () => {
    for (const [description, expected] of [
      ['"Review \\"notes\\": café"', 'Review "notes": café'],
      ['Review: notes: "decisions"', 'Review: notes: "decisions"'],
      [">\n  Summarize\n  meetings", "Summarize meetings"],
      ["|\n  First line\n  Second line", "First line Second line"],
    ]) {
      expect(
        parsePortableProfile(
          "skill",
          "SKILL.md",
          skill(`name: notes\ndescription: ${description}`),
        ),
      ).toMatchObject({
        name: "notes",
        description: expected,
        hasExtensions: false,
      });
    }
  });

  it("uses the filename for OpenCode agents and treats settings as hints", () => {
    expect(
      parsePortableProfile(
        "agent",
        "agents/reviewer.md",
        "---\ndescription: Review changes\nmode: subagent\nmodel: anthropic/claude-example\ntools:\n  bash: false\npermission:\n  edit: deny\n---\nReview the changes.",
      ),
    ).toEqual({
      name: "reviewer",
      description: "Review changes",
      instructions: "Review the changes.",
      modelHint: "anthropic/claude-example",
      hasExtensions: true,
    });
    expect(
      parsePortableProfile("agent", "reviewer.md", skill("mode: subagent")),
    ).toMatchObject({
      name: "reviewer",
      description: "",
      hasExtensions: true,
    });
  });

  it("reads Codex instructions without importing model or permissions", () => {
    expect(
      parsePortableProfile(
        "agent",
        "reviewer.toml",
        'name = "reviewer"\ndescription = "Reviews changes"\nmodel = "gpt-example"\nsandbox_mode = "read-only"\ndeveloper_instructions = """\nReview the changes.\n"""',
      ),
    ).toEqual({
      name: "reviewer",
      description: "Reviews changes",
      instructions: "Review the changes.",
      modelHint: "gpt-example",
      hasExtensions: true,
    });
    expect(
      parsePortableProfile("agent", "model.toml", 'model = "gpt-example"'),
    ).toBeUndefined();
    expect(
      parsePortableProfile("skill", "reviewer.toml", 'name = "reviewer"'),
    ).toBeUndefined();
  });

  it("drafts plain OpenCode Markdown and named Codex files without relaxing SKILL.md", () => {
    expect(
      parsePortableProfile("agent", "reviewer.md", "Review changes."),
    ).toMatchObject({
      name: "reviewer",
      description: "",
      instructions: "Review changes.",
    });
    expect(
      parsePortableProfile(
        "agent",
        "reviewer.toml",
        'developer_instructions = "Review changes."',
      ),
    ).toMatchObject({ name: "reviewer", description: "" });
    expect(
      parsePortableProfile("skill", "review.md", "Review supplied code."),
    ).toMatchObject({ name: "review", description: "" });
    expect(
      parsePortableProfile("skill", "SKILL.md", "Review supplied code."),
    ).toBeUndefined();
    expect(
      parsePortableProfile(
        "agent",
        "plan.md",
        "---\nmodel: [ambiguous]\n---\nPlan.",
      ),
    ).toBeUndefined();
    expect(
      parsePortableProfile(
        "agent",
        "broken.md",
        "---\nname: broken\nInvalid header",
      ),
    ).toBeUndefined();
  });

  it("rejects unsafe YAML and unsupported fields", () => {
    for (const header of [
      `${base}\nname: other`,
      `${base}\nscripts: run.sh`,
      `${base}\nmetadata: &m { author: Example }\nowner: *m`,
      `${base}\nmetadata: !!map { author: Example }`,
      `${base}\nmetadata: { __proto__: { polluted: true } }`,
      `${base}\nmetadata: { constructor: value }`,
      `${base}\nmetadata: { <<: { owner: Example } }`,
      `${base}\nmetadata: { ? [a, b]: c }`,
      "name: Bad Name\ndescription: Notes",
    ]) {
      expect(
        parsePortableProfile("skill", "SKILL.md", skill(header)),
      ).toBeUndefined();
    }
  });

  it("rejects unsafe TOML and literal credentials without exposing source", () => {
    for (const source of [
      'name = "reviewer"\nname = "other"\ndeveloper_instructions = "Read."',
      'name = "reviewer"\ndeveloper_instructions = "Read."\n[tools]\n__proto__ = true',
      'name = "reviewer"\ndeveloper_instructions = "Use sk-proj-abcdefghijklmnopqrstuvwxyz123456"',
      `name = "reviewer"\ndeveloper_instructions = "${["-----BEGIN", "PRIVATE KEY-----"].join(" ")}"`,
    ]) {
      expect(
        parsePortableProfile("agent", "reviewer.toml", source),
      ).toBeUndefined();
    }
    expect(
      parsePortableProfile(
        "skill",
        "SKILL.md",
        skill(base, "password: secretvalue123"),
      ),
    ).toBeUndefined();
    expect(
      parsePortableProfile(
        "agent",
        "reviewer.toml",
        String.raw`name = "reviewer"
developer_instructions = "\u0073k-proj-abcdefghijklmnopqrstuvwxyz123456"`,
      ),
    ).toBeUndefined();
  });

  it("enforces byte, text, name and description limits", () => {
    expect(
      parsePortableProfile(
        "skill",
        "SKILL.md",
        skill(base, "x".repeat(96_001)),
      ),
    ).toBeUndefined();
    expect(
      parsePortableProfile(
        "skill",
        "SKILL.md",
        skill(base, "é".repeat(70_000)),
      ),
    ).toBeUndefined();
    expect(
      parsePortableProfile(
        "skill",
        "SKILL.md",
        skill(`name: ${"a".repeat(65)}\ndescription: Notes`),
      ),
    ).toBeUndefined();
    expect(
      parsePortableProfile(
        "skill",
        "SKILL.md",
        skill(`name: notes\ndescription: ${"x".repeat(1025)}`),
      ),
    ).toBeUndefined();
    expect(
      parsePortableProfile("skill", "SKILL.md", skill(base, "\u202eRead")),
    ).toBeUndefined();
    expect(
      parsePortableProfile("skill", "SKILL.md", skill(base, "   ")),
    ).toBeUndefined();
  });
});

describe("optional role adaptations", () => {
  it("keeps roles separate from the user's library and preserves source hints for review", async () => {
    const { roleExamples } = await import("./role-examples");
    expect(Object.keys(roleExamples)).toHaveLength(7);
    const examples = Object.entries(roleExamples).map(([file, source]) => {
      const profile = parsePortableProfile("agent", file, source);
      expect(profile?.instructions).toContain("user's language");
      expect(profile).not.toHaveProperty("tools");
      if (file.endsWith(".toml")) {
        expect(profile?.modelHint).toBe("gpt-6-luna");
        expect(profile?.effortHint).toBe("high");
      } else expect(profile?.modelHint).toBeUndefined();
      return profile?.name;
    });
    expect(new Set(examples).size).toBe(7);
  });
});
