import { KNOWN_CANONICAL_HOSTS } from "@savia/tenant-host";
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
  if (screen === "office-suite")
    return Boolean(options?.moduleVersions?.[screen]);
  const { access } = catalog[screen];
  if (access === "selection") return Boolean(options?.bookingTenantIds.length);
  const data = access === "landing" ? (options ?? lastConfirmed) : options;
  const flag =
    data && Object.hasOwn(data, screen)
      ? data[screen as keyof typeof data]
      : undefined;
  return access === "landing" ? flag !== false : flag === true;
}

export function workspaceScreenVersion(
  screen: PersonalScreen,
  options: Options,
  search: string,
  hostname: string,
) {
  const registration = catalog[screen];
  if (
    registration.access === "selection" &&
    options?.bookingModuleVersions &&
    !KNOWN_CANONICAL_HOSTS.includes(hostname)
  ) {
    const ids = new URLSearchParams(search).getAll("tenantId");
    if (
      ids.length === 1 &&
      /^[1-9]\d*$/.test(ids[0]) &&
      Number.isSafeInteger(Number(ids[0])) &&
      options.bookingTenantIds.includes(Number(ids[0]))
    ) {
      // A legacy installation has no version entry. Never borrow the first
      // membership's release for a different selected workspace.
      return options.bookingModuleVersions[ids[0]] ?? registration.version;
    }
  }
  return options?.moduleVersions?.[screen] ?? registration.version;
}
