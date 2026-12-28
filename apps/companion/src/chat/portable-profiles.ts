import {
  maxProfileBytes,
  maxProfileDescription,
  maxProfileInstructions,
} from "./profile-limits";
import { parse as parseToml } from "smol-toml";
import { isAlias, isMap, isScalar, isSeq, parseDocument } from "yaml";

export type PortableProfile = {
  name: string;
  description: string;
  instructions: string;
  modelHint?: string;
  effortHint?: string;
  hasExtensions: boolean;
};

const forbiddenText =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const credential =
  /-----BEGIN (?:[A-Z0-9 ]*PRIVATE KEY|OPENSSH PRIVATE KEY)-----|\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b|\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{8,}\b|\b(?:api[_ -]?key|access[_ -]?token|auth[_ -]?token|client[_ -]?secret|password|secret[_ -]?key)\s*[:=]\s*["']?[A-Za-z0-9_./+\-=]{8,}|https?:\/\/[^\s/@:]+:[^\s/@]+@/i;
const unsafeKey = (key: string) =>
  ["__proto__", "prototype", "constructor", "<<"].includes(key.toLowerCase());
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const skillFields = new Set([
  "name",
  "description",
  "license",
  "version",
  "owner",
  "last-reviewed",
  "risk-level",
  "argument-hint",
  "allowed-tools",
  "when_to_use",
  "compatibility",
  "metadata",
  "disable-model-invocation",
]);
const agentFields = new Set([
  "name",
  "description",
  "model",
  "mode",
  "temperature",
  "top_p",
  "steps",
  "maxSteps",
  "tools",
  "instructions",
  "variant",
  "reasoning",
  "permission",
  "permissions",
  "color",
  "hidden",
  "disable",
  "prompt",
  "options",
]);
const codexFields = new Set([
  "name",
  "description",
  "developer_instructions",
  "model",
  "model_provider",
  "model_reasoning_effort",
  "model_reasoning_summary",
  "model_instructions_file",
  "sandbox_mode",
  "approval_policy",
  "permission_profile",
  "permissions",
  "tools",
  "skills",
  "mcp_servers",
  "features",
  "nickname_candidates",
  "web_search",
  "service_tier",
]);

// Only inspect plain data. Reject aliases, explicit tags, anchors and unusual keys
// before converting the document into JavaScript values.
function safeYamlNode(node: unknown, depth = 0): boolean {
  if (depth > 24) return false;
  if (node == null) return true;
  if (isAlias(node)) return false;
  if (!isScalar(node) && !isMap(node) && !isSeq(node)) return false;
  if (node.tag || node.anchor) return false;
  if (isScalar(node)) return true;
  if (isSeq(node))
    return node.items.every((item) => safeYamlNode(item, depth + 1));
  return node.items.every(
    (pair) =>
      isScalar(pair.key) &&
      typeof pair.key.value === "string" &&
      !unsafeKey(pair.key.value) &&
      safeYamlNode(pair.key, depth + 1) &&
      safeYamlNode(pair.value, depth + 1),
  );
}

function safeData(value: unknown, depth = 0): boolean {
  if (depth > 24) return false;
  if (value === null || typeof value !== "object") return true;
  if (Array.isArray(value))
    return value.every((item) => safeData(item, depth + 1));
  return Object.entries(value).every(
    ([key, item]) => !unsafeKey(key) && safeData(item, depth + 1),
  );
}

function markdownFields(
  source: string,
): { fields: Record<string, unknown>; body: string } | undefined {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(source);
  if (!match) return;
  // Some existing skills use unquoted descriptions containing repeated colons.
  // Quote those plain scalars so they retain their literal text under YAML.
  const header = match[1].replace(
    /^(name|description):[ \t]+([^\n]+)$/gm,
    (line: string, key: string, value: string) => {
      if (/^[\s"'!&*\[\]{}>|#%@`]/.test(value) || !/:\s/.test(value))
        return line;
      return `${key}: ${JSON.stringify(value.trim())}`;
    },
  );
  const doc = parseDocument(header, { uniqueKeys: true, schema: "core" });
  if (
    doc.errors.length ||
    doc.warnings.length ||
    !isMap(doc.contents) ||
    !safeYamlNode(doc.contents)
  )
    return;
  const fields: unknown = doc.toJS({ maxAliasCount: 0 });
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return;
  return { fields: fields as Record<string, unknown>, body: match[2] };
}

function normalizedLine(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return;
  const line = value.trim().replace(/\s+/g, " ");
  if (line.length > max || forbiddenText.test(line)) return;
  return line;
}

function referencesResources(body: string): boolean {
  return /(?:\b(?:scripts|references|assets)\/|\b[\w.-]+\.(?:sh|py|js|ts|ps1|md|json|ya?ml|toml)\b)/i.test(
    body,
  );
}

/** Import portable text only. No referenced files, capabilities or model settings are applied. */
export function parsePortableProfile(
  kind: "skill" | "agent",
  filename: string,
  content: string,
): PortableProfile | undefined {
  try {
    if (
      content.length > maxProfileBytes ||
      new TextEncoder().encode(content).length > maxProfileBytes ||
      forbiddenText.test(content) ||
      credential.test(content)
    )
      return;
    const source = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const basename = filename.split(/[\\/]/).pop() ?? "";
    const toml = kind === "agent" && /\.toml$/i.test(basename);
    if (!toml && !/\.md$/i.test(basename)) return;

    const stem = basename.replace(/\.(?:md|toml)$/i, "");
    const flatSkill =
      kind === "skill" && stem.toLowerCase() !== "skill" && slug.test(stem);
    let fields: Record<string, unknown>;
    let body: string;
    if (toml) {
      const parsed: unknown = parseToml(source);
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        !safeData(parsed)
      )
        return;
      fields = parsed as Record<string, unknown>;
      if (typeof fields.developer_instructions !== "string") return;
      body = fields.developer_instructions;
    } else if (!source.startsWith("---") && (kind === "agent" || flatSkill)) {
      // OpenCode also accepts plain Markdown named after the role or skill.
      // The editor requires the user to fill in a missing description.
      fields = {};
      body = source;
    } else {
      const parsed = markdownFields(source);
      if (!parsed) return;
      fields = parsed.fields;
      body = parsed.body;
    }
    const allowed = toml
      ? codexFields
      : kind === "skill"
        ? skillFields
        : agentFields;
    if (Object.keys(fields).some((key) => !allowed.has(key))) return;

    const name = normalizedLine(
      fields.name ?? (kind === "agent" || flatSkill ? stem : undefined),
      64,
    );
    const description = normalizedLine(
      fields.description ?? (kind === "agent" || flatSkill ? "" : undefined),
      maxProfileDescription,
    );
    const instructions = body.trim();
    if (
      !name ||
      (kind === "skill" && !slug.test(name)) ||
      description === undefined ||
      (kind === "skill" && !flatSkill && !description) ||
      !instructions ||
      instructions.length > maxProfileInstructions ||
      forbiddenText.test(instructions) ||
      [name, description, instructions].some((value) => credential.test(value))
    )
      return;

    const hint = fields.model;
    const modelHint =
      typeof hint === "string" &&
      !credential.test(hint) &&
      /^[A-Za-z0-9][A-Za-z0-9._/:+-]{0,127}$/.test(hint)
        ? hint
        : undefined;
    if (hint !== undefined && !modelHint) return;
    const effort = fields.model_reasoning_effort;
    const effortHint =
      typeof effort === "string" &&
      /^(none|minimal|low|medium|high|xhigh|max)$/.test(effort)
        ? effort
        : undefined;
    const portableFields = new Set(
      kind === "skill"
        ? ["name", "description"]
        : ["name", "description", ...(toml ? ["developer_instructions"] : [])],
    );
    const hasExtensions =
      Object.keys(fields).some((key) => !portableFields.has(key)) ||
      referencesResources(instructions);
    return {
      name,
      description,
      instructions,
      ...(modelHint ? { modelHint } : {}),
      ...(effortHint ? { effortHint } : {}),
      hasExtensions,
    };
  } catch {
    // Parser errors can contain source text. Never expose them to the caller.
    return;
  }
}
