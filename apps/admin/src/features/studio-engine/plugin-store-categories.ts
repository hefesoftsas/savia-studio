import {
  pluginCategoryId,
  type PluginCategory,
} from "@savia/studio-shared/plugin-categories";
import { resolveLocalizedContent } from "@savia/studio-shared/plugin-localization";
import type { AppLocale } from "@/i18n/app-locale";
import { translateMessage } from "@/i18n/core";
import { automationMessages } from "@/i18n/locales/automation";

const categoryNames = {
  laborapp: ["LaborApp", "LaborApp", "LaborApp"],
  aseguradoras: ["Aseguradoras", "Insurers", "Seguradoras"],
  licitaciones: ["Licitaciones", "Procurement", "Licitações"],
  bi: automationMessages["Analítica y BI"],
  personal: ["Personales", "Personal", "Pessoais"],
  uncategorized: ["Sin categoría", "Uncategorized", "Sem categoria"],
} as const;

export type StoreCategory = { id: string; label: string };

export function storeCategoryLabel(
  category: PluginCategory,
  locale: AppLocale,
) {
  if (typeof category !== "string")
    return resolveLocalizedContent(category.label, category.labels, locale);
  const id = pluginCategoryId(category);
  return Object.hasOwn(categoryNames, id)
    ? translateMessage(categoryNames, id as keyof typeof categoryNames, locale)
    : category;
}

// Existing immutable releases predate manifest categories. Keep their family
// filters available without modifying a ZIP or changing installation state.
function legacyCategories(
  id: string,
  sections: PluginCategory[],
  personal: boolean,
): PluginCategory[] {
  if (id.startsWith("custom.laborapp-")) return ["laborapp"];
  if (
    id === "procurement.licitaciones" ||
    id === "procurement.licitaciones-mcp"
  )
    return ["licitaciones"];
  if (id.startsWith("insurance.") || id === "custom.quotes-ui")
    return ["aseguradoras", ...sections];
  if (id.startsWith("custom.bi-")) return ["bi"];
  if (personal) return ["personal"];
  return sections.length ? sections : ["uncategorized"];
}

export function storeCategories(
  manifest: { id: string; categories?: PluginCategory[] },
  declarations:
    | { navigationSections?: PluginCategory[]; personalScreen?: string }
    | undefined,
  locale: AppLocale,
): StoreCategory[] {
  const categories = manifest.categories?.length
    ? manifest.categories
    : legacyCategories(
        manifest.id,
        declarations?.navigationSections ?? [],
        !!declarations?.personalScreen,
      );
  const unique = new Map<string, StoreCategory>();
  for (const category of categories) {
    const id = pluginCategoryId(category);
    if (!unique.has(id))
      unique.set(id, { id, label: storeCategoryLabel(category, locale) });
  }
  return [...unique.values()];
}

export function compareStoreCategories(
  a: StoreCategory,
  b: StoreCategory,
  locale: AppLocale,
) {
  const rank = (id: string) =>
    id === "uncategorized" ? 2 : Object.hasOwn(categoryNames, id) ? 0 : 1;
  return rank(a.id) - rank(b.id) || a.label.localeCompare(b.label, locale);
}

export function normalizePluginSearch(value: string) {
  return value.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}
