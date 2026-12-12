import type { useWorkspaceOptionAvailability } from "@/features/workspace-options/workspace-option-availability";
import { catalog } from "virtual:savia-workspace-modules";
export type PersonalScreen = keyof typeof catalog;
export const screens = Object.keys(catalog) as PersonalScreen[];
export function personalPluginPath(id: string, screen?: PersonalScreen) {
  if (!screen || !Object.hasOwn(catalog, screen) || catalog[screen].id !== id)
    return undefined;
  return catalog[screen].path;
}

type Options = NonNullable<
  ReturnType<typeof useWorkspaceOptionAvailability>
>["data"];

export function workspaceScreenVisible(
  screen: PersonalScreen,
  options: Options,
  lastConfirmed?: Options,
) {
  const { access } = catalog[screen];
  if (access === "selection") return Boolean(options?.bookingTenantIds.length);
  const data = access === "landing" ? (options ?? lastConfirmed) : options;
  const flag =
    data && Object.hasOwn(data, screen)
      ? data[screen as keyof typeof data]
      : undefined;
  return access === "landing" ? flag !== false : flag === true;
}
