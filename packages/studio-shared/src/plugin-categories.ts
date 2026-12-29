import { z } from "zod";

const categoryLabelSchema = z
  .string()
  .regex(/^[^\p{Cc}]*$/u, "Category labels cannot contain control characters.")
  .trim()
  .min(1)
  .max(60);

export const pluginCategorySchema = z.union([
  categoryLabelSchema,
  z
    .object({
      id: z.string().regex(/^[a-z0-9_-]{1,48}$/),
      label: categoryLabelSchema,
      labels: z
        .object({
          es: categoryLabelSchema.optional(),
          en: categoryLabelSchema.optional(),
          pt: categoryLabelSchema.optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
]);

export type PluginCategory = z.infer<typeof pluginCategorySchema>;

export function pluginCategoryId(category: PluginCategory): string {
  return (typeof category === "string" ? category : category.id)
    .trim()
    .replace(/\s+/gu, " ")
    .normalize("NFC")
    .toLowerCase()
    .normalize("NFC");
}

export const pluginCategoriesSchema = z
  .array(pluginCategorySchema)
  .min(1)
  .max(12)
  .superRefine((categories, context) => {
    const ids = new Set<string>();
    categories.forEach((category, index) => {
      const id = pluginCategoryId(category);
      if (ids.has(id))
        context.addIssue({
          code: "custom",
          path: [index],
          message: "Category IDs must be unique.",
        });
      ids.add(id);
    });
  });
