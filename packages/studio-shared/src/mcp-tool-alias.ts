import { sanitizeAssistantCopy } from "./assistant-copy";

type AliasTarget = { id: string; name: string; legacyName?: string };
type AliasIssue = {
  id: string;
  reason: "invalid" | "conflict" | "unselected";
};

// The administrator types a label. MCP clients receive the same portable
// identifier in discovery and on invocation, regardless of browser locale.
function plainLetters(label: string) {
  return label.normalize("NFD").replace(/\p{M}/gu, "");
}

export function mcpToolAliasName(label: string) {
  return plainLetters(label)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function validMcpToolAlias(label: string) {
  const trimmed = label.replace(/^ +| +$/g, "").normalize("NFC");
  const name = mcpToolAliasName(trimmed);
  return (
    trimmed.length <= 64 &&
    /^[\p{Script=Latin}][\p{Script=Latin}0-9 ._-]*$/u.test(trimmed) &&
    /^[a-zA-Z][a-zA-Z0-9 ._-]*$/.test(plainLetters(trimmed)) &&
    /^[a-z][a-z0-9_]{0,63}$/.test(name) &&
    name !== "constructor" &&
    name !== "prototype" &&
    Boolean(sanitizeAssistantCopy(trimmed, 64)) &&
    Boolean(sanitizeAssistantCopy(name.replaceAll("_", " "), 64))
  );
}

export function mcpToolAliasIssue(
  aliases: Readonly<Record<string, string>>,
  operations: readonly AliasTarget[],
): AliasIssue | undefined {
  const selected = new Set<string>();
  const owners = new Map<string, string | null>();
  for (const { id, name, legacyName } of operations) {
    selected.add(id);
    for (const key of [name, legacyName]) {
      if (!key) continue;
      owners.set(key, owners.has(key) && owners.get(key) !== id ? null : id);
    }
  }
  for (const [id, label] of Object.entries(aliases)) {
    if (!selected.has(id)) return { id, reason: "unselected" };
    if (!validMcpToolAlias(label)) return { id, reason: "invalid" };
    const name = mcpToolAliasName(label);
    if (owners.has(name) && owners.get(name) !== id)
      return { id, reason: "conflict" };
    owners.set(name, id);
  }
}
