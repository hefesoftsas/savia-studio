import type { LocalizedContent } from "./plugin-localization";

const pluginIdSource = "[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*";
const screenIdSource = "[a-z][a-z0-9_]{0,47}";
const pluginIdPattern = new RegExp(`^${pluginIdSource}$`);
const pluginScreenPrefix = "/studio/plugins/";

/** A path relative to this plugin's own Studio URL. */
export const pluginScreenPathPattern =
  /^(?=.{1,100}$)[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$(?![\s\S])/;

/** Sidebar preferences can retain an ordinary collection or a plugin page. */
export const sidebarPageItemPattern = new RegExp(
  `^page:[a-zA-Z0-9_%.-]{1,160}:(?:${screenIdSource}|plugin:(?=[^:]{1,100}:)${pluginIdSource}:${screenIdSource})$(?![\\s\\S])`,
);

export type PluginScreenRoute = { pluginId: string; path: string };

export type PluginScreenContext = {
  kind: "screen";
  id: string;
  path: string;
  object?: string;
};

export type InstalledPluginScreen = PluginScreenRoute & {
  version: string;
  id: string;
  label: string;
  labels?: LocalizedContent;
  icon?: string;
  nativeView?: "calendar";
  hidden: boolean;
  object?: string;
};

export function pluginScreenKey(pluginId: string, id: string): string {
  return `plugin:${pluginId}:${id}`;
}

export function parseStudioPluginPath(
  pathname: string,
): PluginScreenRoute | null {
  if (!pathname.startsWith(pluginScreenPrefix)) return null;
  const rest = pathname.slice(pluginScreenPrefix.length);
  const separator = rest.indexOf("/");
  if (separator < 1) return null;
  const pluginId = rest.slice(0, separator);
  const path = rest.slice(separator + 1);
  return pluginId.length <= 100 &&
    pluginId.trim() === pluginId &&
    pluginIdPattern.test(pluginId) &&
    pluginScreenPathPattern.test(path)
    ? { pluginId, path }
    : null;
}

export function studioPluginHref(
  tenantId: number,
  { pluginId, path }: PluginScreenRoute,
): string {
  return `${pluginScreenPrefix}${pluginId}/${path}?tenantId=${tenantId}`;
}
