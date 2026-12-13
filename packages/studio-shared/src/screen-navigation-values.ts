export {
  isLucideIconId,
  isScreenNavigationIcon,
} from "./screen-navigation-icons";

export const screenNavigationSections = [
  "operation",
  "productivity",
  "administration",
  "management",
] as const;

export function isScreenNavigationSection(
  value: unknown,
): value is (typeof screenNavigationSections)[number] {
  return screenNavigationSections.some((section) => section === value);
}
