type Json = Record<string, unknown>;
const annotations = new Set([
  "title",
  "description",
  "example",
  "examples",
  "$comment",
  "default",
  "externalDocs",
]);
const schemaMaps = new Set([
  "properties",
  "patternProperties",
  "definitions",
  "$defs",
  "dependentRequired",
  "dependentSchemas",
  "dependencies",
]);

/** WebMCP registers a tool with the browser as instructions. Drop prose from
 * plugin and collection schemas while keeping validation and field names.
 * An enum / const is data and may itself be an object with a title field. */
export function shortcutSchema(schema: Json): Json {
  function visit(value: unknown, fieldMap = false): unknown {
    if (Array.isArray(value)) return value.map((entry) => visit(entry));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key]) =>
            fieldMap || (!annotations.has(key) && !key.startsWith("x-")),
        )
        .map(([key, child]) => {
          if (fieldMap) return [key, visit(child)];
          if (key === "enum" || key === "const") return [key, child];
          return [key, visit(child, schemaMaps.has(key))];
        }),
    );
  }
  return visit(schema) as Json;
}
