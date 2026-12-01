import { z } from "zod";
import { LUCIDE_ICON_IDS } from "./lucide-icon-ids";

let lucideIcons: ReadonlySet<string> | undefined;

function isLucideIconId(value: string): boolean {
  return (lucideIcons ??= new Set<string>(LUCIDE_ICON_IDS)).has(value);
}

export const screenNavigationSections = [
  "operation",
  "productivity",
  "administration",
  "management",
] as const;
export const screenNavigationSectionSchema = z.enum(screenNavigationSections);
export type ScreenNavigationSection = z.infer<
  typeof screenNavigationSectionSchema
>;
export const screenNavigationIconSchema = z
  .string()
  .min(1)
  .max(80)
  .refine((value) => isLucideIconId(value), {
    message: "El icono del menú debe ser un icono Lucide válido.",
  });
export type ScreenNavigationIcon = z.infer<typeof screenNavigationIconSchema>;
