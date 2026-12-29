import { z } from "zod";
import { objectSchema } from "./metadata";
import { solutionIdSchema } from "./solution-id";

export { solutionIdSchema } from "./solution-id";
export const solutionLabelsSchema = z
  .object({
    es: z.string().trim().min(1).max(100).optional(),
    en: z.string().trim().min(1).max(100).optional(),
    pt: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .optional();
export const solutionDescriptionsSchema = z
  .object({
    es: z.string().max(1000).optional(),
    en: z.string().max(1000).optional(),
    pt: z.string().max(1000).optional(),
  })
  .strict()
  .optional();
export const solutionPackageSchema = z
  .object({
    format: z.literal("savia.solution"),
    formatVersion: z.literal(1),
    id: solutionIdSchema,
    version: z
      .string()
      .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
      .max(30),
    label: z.string().trim().min(1).max(100),
    description: z.string().max(1000),
    labels: solutionLabelsSchema,
    descriptions: solutionDescriptionsSchema,
    requires: z.array(solutionIdSchema).max(30).default([]),
    objects: z.array(objectSchema).max(100),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const names = new Set<string>();
    for (const [index, object] of manifest.objects.entries()) {
      if (names.has(object.name))
        ctx.addIssue({
          code: "custom",
          path: ["objects", index, "name"],
          message: "Identificador de objeto duplicado.",
        });
      names.add(object.name);
      for (const field of Object.values(object.config.fields))
        if (field.config?.formHtml?.script?.trim())
          ctx.addIssue({
            code: "custom",
            path: ["objects", index, "config"],
            message:
              "Los paquetes declarativos no admiten scripts ejecutables.",
          });
      if (
        object.config.studio?.collection ||
        object.config.studio?.capabilities ||
        object.config.studio?.business
      )
        ctx.addIssue({
          code: "custom",
          path: ["objects", index, "config"],
          message:
            "Un paquete declarativo no puede conceder capacidades ni conectar datos internos.",
        });
    }
  });
export type SolutionPackage = z.infer<typeof solutionPackageSchema>;

export { canonicalJson } from "./canonical-json";
export { compareSolutionVersions } from "./solution-version";
