import type { SidebarPresetSection } from "@savia/studio-shared/sidebar-preset";

export const sidebarPresetSections: readonly SidebarPresetSection[] = [];

export const sidebarPresetAnchorScreens: readonly string[] = [];

/** Optional plugin entry points and their preferred public quotation objects. */
export const publicQuoteNavigation: readonly {
  pluginId: string;
  screenPaths: readonly string[];
  objects: readonly string[];
}[] = [];
