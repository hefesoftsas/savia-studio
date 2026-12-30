import type { InstalledPluginScreen } from "./plugin-screens";

export type SidebarLocalizedLabels = Readonly<{
  es?: string;
  en?: string;
  pt?: string;
}>;

export type SidebarPresetSubmenu = Readonly<{
  id: string;
  label: string;
  labels?: SidebarLocalizedLabels;
  screens: readonly string[];
}>;

export type SidebarPresetSection = Readonly<{
  id: string;
  label: string;
  labels?: SidebarLocalizedLabels;
  order?: number;
  screens?: readonly string[];
  submenus?: readonly SidebarPresetSubmenu[];
}>;

export type PluginSidebarNavigation = Readonly<{
  sections: readonly SidebarPresetSection[];
  pluginGroups: readonly SidebarPresetSubmenu[];
  routeScreens?: readonly InstalledPluginScreen[];
  /** Visible collection routes with an installed records editor, scoped to this reader. */
  recordScreens?: readonly string[];
  collectionIcons?: Readonly<Record<string, string>>;
}>;

const SAFE_PRESET_ID = /^[a-z0-9_-]{1,48}$/;

function fnv1aHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** Resolve a localized section or submenu label with fallback to `label`. */
export function localizedSidebarLabel(
  entry: { label: string; labels?: SidebarLocalizedLabels },
  locale?: string,
): string {
  const normalized = locale?.trim().toLowerCase().split(/[-_]/)[0];
  if (normalized === "es" || normalized === "en" || normalized === "pt") {
    const candidate = entry.labels?.[normalized]?.trim();
    if (candidate) return candidate;
  }
  return entry.label;
}

/**
 * Produce a custom sidebar block ID matching backend constraints
 * (`^custom:[a-z0-9_-]{1,48}$`) while preserving `custom:preset-<tenant>-<id>`
 * whenever it already fits.
 */
export function sanitizeSidebarPresetBlockId(
  tenantId: number,
  sectionId: string,
): `custom:${string}` {
  const direct = `preset-${tenantId}-${sectionId}`;
  if (SAFE_PRESET_ID.test(direct)) {
    return `custom:${direct}`;
  }
  const normalizedTenant = String(tenantId)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const normalizedSection = sectionId
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const candidate = `preset-${normalizedTenant || "0"}-${normalizedSection || "section"}`;
  if (candidate.length <= 48) {
    return `custom:${candidate}`;
  }
  const suffix = `-${fnv1aHash(`${tenantId}:${sectionId}`)}`;
  const prefix = candidate.slice(0, 48 - suffix.length).replace(/-+$/g, "");
  return `custom:${prefix}${suffix}`;
}

/** Clamp a sidebar section label to the 40-character backend limit. */
export function clampSidebarSectionLabel(label: string): string {
  const trimmed = label.trim();
  if (trimmed.length <= 40) return trimmed;
  return trimmed.slice(0, 40).trimEnd();
}

/**
 * Filter resolved plugin sidebar navigation to a set of allowed screen names,
 * dropping empty submenus, empty sections, and auto-groups with fewer than two
 * visible screens.
 */
export function filterPluginSidebarNavigation(
  navigation: PluginSidebarNavigation | null | undefined,
  allowedScreens: ReadonlySet<string>,
): PluginSidebarNavigation | undefined {
  if (!navigation) return undefined;

  const sections: SidebarPresetSection[] = [];
  for (const section of navigation.sections) {
    const screens = (section.screens ?? []).filter((name) =>
      allowedScreens.has(name),
    );
    const submenus: SidebarPresetSubmenu[] = [];
    for (const submenu of section.submenus ?? []) {
      const submenuScreens = submenu.screens.filter((name) =>
        allowedScreens.has(name),
      );
      if (submenuScreens.length > 0) {
        submenus.push({
          ...submenu,
          screens: submenuScreens,
        });
      }
    }
    if (screens.length === 0 && submenus.length === 0) continue;
    sections.push({
      ...section,
      ...(screens.length ? { screens } : { screens: [] }),
      ...(submenus.length ? { submenus } : { submenus: [] }),
    });
  }

  const pluginGroups: SidebarPresetSubmenu[] = [];
  for (const group of navigation.pluginGroups) {
    const screens = group.screens.filter((name) => allowedScreens.has(name));
    if (screens.length >= 2) {
      pluginGroups.push({
        ...group,
        screens,
      });
    }
  }

  const collectionIcons = Object.entries(
    navigation.collectionIcons ?? {},
  ).filter(([name]) => allowedScreens.has(name));
  if (!sections.length && !pluginGroups.length && !collectionIcons.length)
    return undefined;
  // This helper serves the shared-only API response, whose caller cannot open
  // Store plugin shells. Never advertise named routes through that surface.
  return {
    sections,
    pluginGroups,
    ...(collectionIcons.length
      ? { collectionIcons: Object.fromEntries(collectionIcons) }
      : {}),
  };
}
