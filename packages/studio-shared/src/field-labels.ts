import { z } from "zod";

export * from "./field-label-values";

export const fieldLabelsSchema = z
  .object({
    es: z.string().trim().min(1).max(100).optional(),
    en: z.string().trim().min(1).max(100).optional(),
    pt: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .optional();

export type FieldLabels = NonNullable<z.infer<typeof fieldLabelsSchema>>;
