import {
  clampSidebarSectionLabel,
  localizedSidebarLabel,
  sanitizeSidebarPresetBlockId,
  type SidebarPresetSection,
  type SidebarPresetSubmenu,
} from "@savia/studio-shared/sidebar-preset";
import type { SidebarNavigationItemId } from "@/api/user-preferences-client";
import type { SidebarNavigationLayout } from "./sidebar-navigation-layout";

const presetBlockPrefix = "custom:preset-";

export function isSidebarPresetBlock(id: string): boolean {
  return id.startsWith(presetBlockPrefix);
}

export type ResolvedSidebarPresetSubmenu = {
  id: string;
  label: string;
  items: SidebarNavigationItemId[];
};

export type ResolvedSidebarPresetSection = {
  id: `custom:${string}`;
  label: string;
  /** Screens rendered directly under the section heading. */
  items: SidebarNavigationItemId[];
  submenus: ResolvedSidebarPresetSubmenu[];
};

/**
 * Merge catalog-level sections with plugin-declared sections, keeping catalog
 * section ordering first and deduplicating screens so earlier assignments win.
 */
export function mergeSidebarPresetSections(
  catalogSections: readonly SidebarPresetSection[],
  pluginSections: readonly SidebarPresetSection[],
): SidebarPresetSection[] {
  if (!pluginSections.length) return [...catalogSections];
  if (!catalogSections.length) return [...pluginSections];

  type MutableSubmenu = {
    id: string;
    label: string;
    labels?: SidebarPresetSubmenu["labels"];
    screens: string[];
  };
  type MutableSection = {
    id: string;
    label: string;
    labels?: SidebarPresetSection["labels"];
    order?: number;
    screens: string[];
    submenus: Map<string, MutableSubmenu>;
  };

  const merged = new Map<string, MutableSection>();
  const assigned = new Set<string>();

  const ingest = (section: SidebarPresetSection) => {
    let target = merged.get(section.id);
    if (!target) {
      target = {
        id: section.id,
        label: section.label,
        ...(section.labels ? { labels: section.labels } : {}),
        ...(section.order !== undefined ? { order: section.order } : {}),
        screens: [],
        submenus: new Map(),
      };
      merged.set(section.id, target);
    }
    for (const screen of section.screens ?? []) {
      if (assigned.has(screen)) continue;
      assigned.add(screen);
      target.screens.push(screen);
    }
    for (const submenu of section.submenus ?? []) {
      let subTarget = target.submenus.get(submenu.id);
      if (!subTarget) {
        subTarget = {
          id: submenu.id,
          label: submenu.label,
          ...(submenu.labels ? { labels: submenu.labels } : {}),
          screens: [],
        };
        target.submenus.set(submenu.id, subTarget);
      }
      for (const screen of submenu.screens) {
        if (assigned.has(screen)) continue;
        assigned.add(screen);
        subTarget.screens.push(screen);
      }
    }
  };

  for (const section of catalogSections) ingest(section);
  for (const section of pluginSections) ingest(section);

  return [...merged.values()].map((section) => ({
    id: section.id,
    label: section.label,
    ...(section.labels ? { labels: section.labels } : {}),
    ...(section.order !== undefined ? { order: section.order } : {}),
    screens: section.screens,
    submenus: [...section.submenus.values()],
  }));
}

/**
 * Resolve section preset screen names to tenant-scoped sidebar item IDs.
 * `visibleItemIds` is the authorization-filtered list from the workspace API;
 * catalog or plugin metadata can only organize those links, never make one visible.
 */
export function resolveSidebarPreset(
  sections: readonly SidebarPresetSection[],
  tenantId: number | undefined,
  visibleItemIds: readonly SidebarNavigationItemId[],
  locale?: string,
): ResolvedSidebarPresetSection[] {
  if (tenantId === undefined) return [];

  const visible = new Set(visibleItemIds);
  const assigned = new Set<SidebarNavigationItemId>();
  const resolved: ResolvedSidebarPresetSection[] = [];

  for (const section of sections) {
    const items = resolveScreens(
      section.screens ?? [],
      tenantId,
      visible,
      assigned,
    );
    const submenus: ResolvedSidebarPresetSubmenu[] = [];
    for (const submenu of section.submenus ?? []) {
      const submenuItems = resolveScreens(
        submenu.screens,
        tenantId,
        visible,
        assigned,
      );
      if (submenuItems.length) {
        submenus.push({
          id: submenu.id,
          label: localizedSidebarLabel(submenu, locale),
          items: submenuItems,
        });
      }
    }

    if (!items.length && !submenus.length) continue;
    resolved.push({
      id: sanitizeSidebarPresetBlockId(tenantId, section.id),
      label: clampSidebarSectionLabel(localizedSidebarLabel(section, locale)),
      items,
      submenus,
    });
  }

  return resolved;
}

/**
 * Resolve multi-collection plugin auto-groups into collapsible submenus,
 * skipping screens already assigned to explicit sections or earlier groups.
 */
export function resolvePluginAutoSubmenus(
  pluginGroups: readonly SidebarPresetSubmenu[],
  tenantId: number | undefined,
  visibleItemIds: readonly SidebarNavigationItemId[],
  excludedItemIds: ReadonlySet<SidebarNavigationItemId>,
  locale?: string,
): ResolvedSidebarPresetSubmenu[] {
  if (tenantId === undefined || !pluginGroups.length) return [];

  const visible = new Set(visibleItemIds);
  const assigned = new Set<SidebarNavigationItemId>(excludedItemIds);
  const resolved: ResolvedSidebarPresetSubmenu[] = [];

  for (const group of pluginGroups) {
    const items = resolveScreens(group.screens, tenantId, visible, assigned);
    if (items.length < 2) continue;
    resolved.push({
      id: group.id,
      label: localizedSidebarLabel(group, locale),
      items,
    });
  }

  return resolved;
}

function resolveScreens(
  screens: readonly string[],
  tenantId: number,
  visible: ReadonlySet<SidebarNavigationItemId>,
  assigned: Set<SidebarNavigationItemId>,
): SidebarNavigationItemId[] {
  const result: SidebarNavigationItemId[] = [];
  for (const screen of screens) {
    const itemId =
      `page:${encodeURIComponent(tenantId)}:${screen}` as SidebarNavigationItemId;
    if (!visible.has(itemId) || assigned.has(itemId)) continue;
    assigned.add(itemId);
    result.push(itemId);
  }
  return result;
}

/**
 * Place tenant-scoped preset sections into a sidebar layout.
 * - `"unassigned"` adds only screens not already placed by the user.
 * - `"all"` moves every preset screen into its application section.
 */
export function applySidebarPreset(
  layout: SidebarNavigationLayout,
  preset: readonly ResolvedSidebarPresetSection[],
  mode: "unassigned" | "all" = "unassigned",
): SidebarNavigationLayout {
  if (!preset.length) return layout;

  const presetItems = new Set(
    preset.flatMap((section) => [
      ...section.items,
      ...section.submenus.flatMap((submenu) => submenu.items),
    ]),
  );
  const workingBlocks = layout.blocks.map((block) => ({
    ...block,
    items:
      mode === "all"
        ? block.items.filter((item) => !presetItems.has(item))
        : [...block.items],
  }));
  const assignedItems = new Set(workingBlocks.flatMap((block) => block.items));
  const newBlocks: SidebarNavigationLayout["blocks"] = [];

  for (const section of preset) {
    const additions = [
      ...section.items,
      ...section.submenus.flatMap((submenu) => submenu.items),
    ].filter((item) => !assignedItems.has(item));
    if (!additions.length) continue;

    const target = workingBlocks.find(
      (block) => block.kind === "custom" && block.id === section.id,
    );
    if (target) {
      target.items.push(...additions);
      continue;
    }

    newBlocks.push({
      kind: "custom",
      id: section.id,
      label: section.label,
      items: additions,
      collapsed: true,
    });
  }

  const blocks = [...workingBlocks];
  if (newBlocks.length) {
    const operationIndex = blocks.findIndex(
      (block) => block.kind === "builtin" && block.id === "operation",
    );
    const firstBuiltinIndex = blocks.findIndex(
      (block) => block.kind === "builtin",
    );
    const insertAt =
      operationIndex >= 0 ? operationIndex + 1 : Math.max(0, firstBuiltinIndex);
    blocks.splice(insertAt, 0, ...newBlocks);
  }

  return {
    ...layout,
    blocks,
    ...(layout.hiddenItems ? { hiddenItems: [...layout.hiddenItems] } : {}),
  };
}
