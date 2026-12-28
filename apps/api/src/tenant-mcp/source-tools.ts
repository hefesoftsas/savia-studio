import { z } from "@hono/zod-openapi";
import type { Tool } from "./catalog";
import { object, type Json } from "./tool-input";
import { toolName } from "./tool-name";

const sources = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      label: z.string(),
    }),
  ),
});
const options = z.object({
  data: z.array(z.object({ value: z.string(), label: z.string() })).max(50),
  hasNext: z.boolean(),
});

/** The Studio directory includes connection configuration. Only identify
 * the caller's existing sources, with no connection or configuration data. */
export function sourceDirectory(prefix: string): Tool {
  const path = prefix + "/sources";
  return {
    id: "GET " + path,
    name: "savia_list_collection_sources",
    group: "Studio sources",
    description:
      "List your configured collection sources in this workspace by name, type and ID.",
    method: "GET",
    path,
    write: false,
    inputSchema: object(),
    project: (value) => sources.parse(value),
  };
}

export function collectionOptionTools(
  prefix: string,
  collection: string,
  properties: Json,
): Tool[] {
  const fields = Object.keys(properties).filter(
    (key) => (properties[key] as Json)["x-crm-collection-options"] === true,
  );
  if (!fields.length) return [];
  const path = prefix + "/collection-options/" + collection + "/{field}";
  const id = "GET " + path;
  return [
    {
      id,
      name: toolName(collection + "_field_options", id),
      collection,
      group: "Studio records",
      description: `List allowed values and labels for a ${collection} field. Start at page 1. Continue while hasNext is true and use value when saving.`,
      method: "GET",
      path,
      write: false,
      inputSchema: object(
        {
          path: object({ field: { type: "string", enum: fields } }, ["field"]),
          query: object({
            page: { type: "integer", minimum: 1, maximum: 10000 },
          }),
        },
        ["path"],
      ),
      project: (value) => options.parse(value),
    },
  ];
}
