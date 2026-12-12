// Store metadata may select a host screen, never supply a destination URL.
export const personalScreenPaths = {
  pages: "/pages",
  "my-day": "/my-day",
  bookings: "/bookings",
  "companion-recordings": "/companion-recordings",
} as const;

export type PersonalScreen = keyof typeof personalScreenPaths;

export function personalPluginPath(id: string, screen?: PersonalScreen) {
  if (
    !screen ||
    !Object.hasOwn(personalScreenPaths, screen) ||
    id !== `custom.personal-${screen}`
  )
    return undefined;
  return personalScreenPaths[screen];
}
