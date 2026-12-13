import type { TranslationMessages } from "ra-core";

function dictionary(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Only built-in phrase maps are merged. English supplies missing keys,
// nested groups are overlaid recursively and arrays replace entire lists.
function overlay(
  base: Record<string, unknown>,
  messages: Record<string, unknown>,
) {
  const result = { ...base };
  for (const [key, value] of Object.entries(messages)) {
    const previous = Object.hasOwn(base, key) ? base[key] : undefined;
    if (key === "__proto__" || value === undefined) continue;
    result[key] =
      dictionary(previous) && dictionary(value)
        ? overlay(previous, value)
        : value;
  }
  return result;
}

export function mergeMessages(
  ...sources: ReadonlyArray<TranslationMessages | Record<string, unknown>>
): TranslationMessages {
  return sources.reduce<Record<string, unknown>>(
    overlay,
    {},
  ) as TranslationMessages;
}
