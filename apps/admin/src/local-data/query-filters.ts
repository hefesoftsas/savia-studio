import { z } from "zod";

const schema = z.object({
  logic: z.enum(["and", "or"]).default("and"),
  conditions: z
    .array(
      z.object({
        field: z.string(),
        op: z.enum([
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
        ]),
        value: z.unknown().optional(),
      }),
    )
    .max(20),
});

export type QueryFilters = z.infer<typeof schema>;

export function parseFilters(raw: string): QueryFilters {
  return schema.parse(JSON.parse(raw));
}
