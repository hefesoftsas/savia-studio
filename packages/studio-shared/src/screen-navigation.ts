import { z } from "zod";
import {
  screenNavigationSections,
  isLucideIconId,
} from "./screen-navigation-values";
export { screenNavigationSections } from "./screen-navigation-values";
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
