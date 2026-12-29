import { z } from "zod";
import { solutionIdSchema } from "./solution-id";

const reservedNames = new Set(["__proto__", "prototype", "constructor"]);

const propertyNameSchema = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/)
  .refine((name) => !reservedNames.has(name));

const descriptionSchema = z.string().trim().min(1).max(300);

const scalarPropertySchema = z
  .object({
    type: z.enum(["string", "number", "integer", "boolean"]),
    description: descriptionSchema.optional(),
    enum: z
      .array(z.union([z.string().max(1000), z.number().finite(), z.boolean()]))
      .min(1)
      .max(50)
      .optional(),
  })
  .strict()
  .superRefine((property, ctx) => {
    if (!property.enum) return;
    for (const value of property.enum) {
      const matches =
        property.type === "integer"
          ? typeof value === "number" && Number.isInteger(value)
          : typeof value === property.type;
      if (!matches)
        ctx.addIssue({
          code: "custom",
          path: ["enum"],
          message: "Enum values must match the property type.",
        });
    }
  });

const arrayPropertySchema = z
  .object({
    type: z.literal("array"),
    description: descriptionSchema.optional(),
    items: scalarPropertySchema,
  })
  .strict();

export const storeMcpInputSchema = z
  .object({
    type: z.literal("object"),
    properties: z.record(
      propertyNameSchema,
      z.union([scalarPropertySchema, arrayPropertySchema]),
    ),
    required: z.array(propertyNameSchema).max(40).default([]),
    additionalProperties: z.literal(false).default(false),
  })
  .strict()
  .superRefine((schema, ctx) => {
    if (Object.keys(schema.properties).length > 40)
      ctx.addIssue({
        code: "custom",
        path: ["properties"],
        message: "At most 40 input properties are supported.",
      });
    if (new Set(schema.required).size !== schema.required.length)
      ctx.addIssue({
        code: "custom",
        path: ["required"],
        message: "Required input names must be unique.",
      });
    for (const name of schema.required)
      if (!Object.hasOwn(schema.properties, name))
        ctx.addIssue({
          code: "custom",
          path: ["required"],
          message: `Required input ${name} is not declared.`,
        });
  });

// Plain, single-line display copy. Leave room for the activity ellipsis on
// clients with a 64-character limit. Machine names remain independent.
export const storeMcpTitleSchema = z
  .string()
  .trim()
  .max(63)
  .regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’&()+-]*$/u);

export const storeMcpToolSchema = z
  .object({
    name: z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,99}$/),
    title: storeMcpTitleSchema.optional(),
    actionId: solutionIdSchema,
    description: descriptionSchema,
    write: z.boolean(),
    /** Only stateless simulation templates may opt in to anonymous publication. */
    public: z.literal(true).optional(),
    inputSchema: storeMcpInputSchema,
  })
  .strict();

export const storeMcpServerSchema = z
  .object({
    id: solutionIdSchema,
    label: z.string().trim().min(1).max(100),
    description: descriptionSchema,
    tools: z.array(storeMcpToolSchema).min(1).max(40),
  })
  .strict()
  .superRefine((server, ctx) => {
    const names = new Set<string>();
    for (const [index, tool] of server.tools.entries()) {
      if (names.has(tool.name))
        ctx.addIssue({
          code: "custom",
          path: ["tools", index, "name"],
          message: "Tool names must be unique within a server.",
        });
      names.add(tool.name);
    }
  });

export type StoreMcpInputSchema = z.infer<typeof storeMcpInputSchema>;
export type StoreMcpTool = z.input<typeof storeMcpToolSchema>;
export type StoreMcpServer = z.input<typeof storeMcpServerSchema>;

/** Create a strict runtime validator from the supported JSON Schema subset. */
export function pluginMcpInputValidator(
  schema: StoreMcpInputSchema,
  maxStringLength = 1000,
): z.ZodType {
  const scalar = (
    property: z.infer<typeof scalarPropertySchema>,
  ): z.ZodType => {
    const base: z.ZodType<string | number | boolean> =
      property.type === "string"
        ? z.string().max(maxStringLength)
        : property.type === "integer"
          ? z.number().int().finite()
          : property.type === "number"
            ? z.number().finite()
            : z.boolean();
    if (!property.enum) return base;
    return base.refine((value) =>
      property.enum!.some((allowed) => allowed === value),
    );
  };
  const required = new Set(schema.required);
  const shape = Object.fromEntries(
    Object.entries(schema.properties).map(([name, property]) => {
      const value =
        property.type === "array"
          ? z.array(scalar(property.items)).max(100)
          : scalar(property);
      return [name, required.has(name) ? value : value.optional()];
    }),
  );
  return z.object(shape).strict();
}

export const recordReadMcpInputSchema: StoreMcpInputSchema = {
  type: "object",
  properties: { recordId: { type: "string" } },
  required: ["recordId"],
  additionalProperties: false,
};
