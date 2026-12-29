// Keep this check dependency-free. Both the Studio editor and the server
// validate labels without pulling Store manifest schemas into the client.
const ASSISTANT_INJECTION_PATTERNS: ReadonlyArray<RegExp> = [
  /ignore\s+(previous|all|your)\s+instructions/i,
  /disregard\s+(previous|all|your)\s+instructions/i,
  /\bsystem\s*:/i,
  /<\||\|>/,
  /\bassistant\s+to\s*=/i,
  /\[.*?\]\(.*?\)/,
  /jailbreak/i,
];

export function assertAssistantText(value: string, field: string): void {
  if (/[\u0000-\u001F\u007F]/.test(value))
    throw new Error(`${field} contiene caracteres de control.`);
  for (const pattern of ASSISTANT_INJECTION_PATTERNS)
    if (pattern.test(value))
      throw new Error(
        `${field} contiene instrucciones o formato no permitido.`,
      );
}

export function sanitizeAssistantCopy(value: string, max: number): string {
  const normalized = value.replace(/[\u0000-\u001F\u007F]+/g, " ").trim();
  const sliced = normalized.slice(0, max);
  try {
    assertAssistantText(sliced, "texto");
    return sliced;
  } catch {
    return "";
  }
}
