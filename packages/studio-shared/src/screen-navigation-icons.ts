import { LUCIDE_ICON_IDS } from "./lucide-icon-ids";

let lucideIcons: ReadonlySet<string> | undefined;

export function isLucideIconId(value: string): boolean {
  return (lucideIcons ??= new Set<string>(LUCIDE_ICON_IDS)).has(value);
}

export function isScreenNavigationIcon(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 80 &&
    isLucideIconId(value)
  );
}
