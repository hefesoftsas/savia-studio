import type { Tool } from "./catalog";
import { object, pathId } from "./tool-input";
import { toolName } from "./tool-name";

/** The view handlers validate field references again against the current
 * collection. Restrict the advertised schema to the collection's fields. */
export function savedViewTools(
  prefix: string,
  collection: string,
  fields: string[],
): Tool[] {
  const field = { type: "string", enum: fields };
  const fieldList = { type: "array", items: field, maxItems: 100 };
  const aliases = object(
    Object.fromEntries(
      fields.map((key) => [key, { type: "string", maxLength: 100 }]),
    ),
  );
  const preferences = {
    columns: fieldList,
    columnOrder: fieldList,
    columnAliases: aliases,
  };
  const config = object({
    q: { type: "string", maxLength: 200 },
    ...(fields.length
      ? {
          searchField: field,
          group: field,
          filters: object(
            {
              logic: { type: "string", enum: ["and", "or"] },
              conditions: {
                type: "array",
                maxItems: 20,
                items: object(
                  {
                    field,
                    op: {
                      type: "string",
                      enum: [
                        "eq",
                        "ne",
                        "gt",
                        "gte",
                        "lt",
                        "lte",
                        "contains",
                        "startsWith",
                        "endsWith",
                        "empty",
                        "in",
                      ],
                    },
                    value: {},
                  },
                  ["field", "op"],
                ),
              },
            },
            ["conditions"],
          ),
        }
      : {}),
    stage: { type: "string", maxLength: 200 },
    ...preferences,
    sort: object(
      {
        field: {
          type: "string",
          enum: [...fields, "id", "created_at", "updated_at"],
        },
        order: { type: "string", enum: ["ASC", "DESC"] },
      },
      ["field", "order"],
    ),
    mode: { type: "string", enum: ["table", "pipeline"] },
    perPage: { type: "integer", minimum: 1, maximum: 200 },
  });
  const tool = (
    method: string,
    route: string,
    action: string,
    description: string,
    inputSchema: Tool["inputSchema"],
  ): Tool => {
    const path = `${prefix}/views/${collection}${route}`;
    const id = `${method} ${path}`;
    return {
      id,
      name: toolName(`${collection}_${action}`, id),
      description: `${description} (${id})`,
      group: "Studio records",
      collection,
      write: true,
      method,
      path,
      inputSchema,
    };
  };
  return [
    tool(
      "POST",
      "",
      "create_view",
      `Save a named view for ${collection}`,
      object(
        {
          body: object(
            {
              name: {
                type: "string",
                minLength: 1,
                maxLength: 80,
                pattern: "^(?!__table_default__$).+",
              },
              config,
            },
            ["name", "config"],
          ),
        },
        ["body"],
      ),
    ),
    tool(
      "PUT",
      "/default",
      "save_table_preferences",
      `Save default table preferences for ${collection}. Use the defaultRevision returned by the views operation.`,
      object(
        {
          body: object(
            {
              config: object(preferences),
              expectedRevision: { type: "string", minLength: 1 },
            },
            ["config", "expectedRevision"],
          ),
        },
        ["body"],
      ),
    ),
    tool(
      "DELETE",
      "/{id}",
      "delete_view",
      `Delete a named ${collection} view`,
      object({ path: object({ id: pathId }, ["id"]) }, ["path"]),
    ),
  ];
}
