import type { ColorTheme } from "@/color-theme";
import type { ApiClient } from "./api-client";
import type { MyDayWidgetsLayout } from "@savia/studio-shared/my-day-widgets";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { getSessionGeneration } from "@/auth/session-scope";

export const sidebarNavigationSectionIds = [
  "operation",
  "productivity",
  "administration",
  "management",
] as const;

export const sidebarNavigationItemIds = [
  "dashboard",
  "studio",
  "savia-flows",
  "my-day",
  "bookings",
  "pages",
  "office-suite",
  "companion-recordings",
  "integrations",
  "provider-credentials",
  "assistant-configuration",
  "service-credentials",
  "access-control",
  "users",
  "tenants",
  "page-administrator",
  "domain-sources",
  "domain-operations",
  "domain-history",
  "domain-packages",
  "plugin-studio",
  "virtual-employees",
  "tenant-branding",
] as const;

export type SidebarNavigationSection =
  (typeof sidebarNavigationSectionIds)[number];
export type StaticSidebarNavigationItemId =
  (typeof sidebarNavigationItemIds)[number];
export type SidebarNavigationItemId =
  StaticSidebarNavigationItemId | `page:${string}:${string}`;

export type SidebarNavigationLayoutV1 = {
  version: 1;
  sections: Record<SidebarNavigationSection, SidebarNavigationItemId[]>;
};

export type SidebarNavigationBuiltinBlock = {
  kind: "builtin";
  id: SidebarNavigationSection;
  items: SidebarNavigationItemId[];
  collapsed: boolean;
};

export type SidebarNavigationCustomBlock = {
  kind: "custom";
  id: `custom:${string}`;
  label: string;
  items: SidebarNavigationItemId[];
  collapsed: boolean;
};

export type SidebarNavigationBlock =
  SidebarNavigationBuiltinBlock | SidebarNavigationCustomBlock;

export type SidebarNavigationLayout = {
  version: 2;
  presetVersion?: 2;
  blocks: SidebarNavigationBlock[];
  hiddenItems?: SidebarNavigationItemId[];
};

export type AppearanceThemeMode = "light" | "dark" | "system";

export type AppearanceColorTheme = ColorTheme;

export type AppearancePreferences = {
  version: 1;
  theme: AppearanceThemeMode;
  colorTheme: AppearanceColorTheme;
};

export class UserPreferencesClient {
  private myDayReadGeneration?: number;
  private openingMyDay?: {
    generation: number;
    expiresAt: number;
    controller: AbortController;
    result: Promise<MyDayWidgetsLayout>;
  };

  constructor(private readonly api: ApiClient) {}

  async getSidebarNavigation(): Promise<SidebarNavigationLayout> {
    return (
      await this.api.get<{ data: SidebarNavigationLayout }>(
        "/v1/user-preferences/sidebar-navigation",
      )
    ).data;
  }

  async saveSidebarNavigation(
    layout: SidebarNavigationLayout,
  ): Promise<SidebarNavigationLayout> {
    return (
      await this.api.put<{ data: SidebarNavigationLayout }>(
        "/v1/user-preferences/sidebar-navigation",
        layout,
      )
    ).data;
  }

  async getAppearance(): Promise<AppearancePreferences | null> {
    const response = await this.api.get<{
      data: AppearancePreferences;
      hasSavedPreferences: boolean;
    }>("/v1/user-preferences/appearance", { cache: "no-store" });
    return response.hasSavedPreferences === false ? null : response.data;
  }

  async saveAppearance(
    settings: AppearancePreferences,
  ): Promise<AppearancePreferences> {
    return (
      await this.api.put<{ data: AppearancePreferences }>(
        "/v1/user-preferences/appearance",
        settings,
      )
    ).data;
  }

  prefetchMyDayWidgets(): Promise<MyDayWidgetsLayout> | undefined {
    if (getSessionReadsPaused()) return;
    const generation = getSessionGeneration();
    if (this.myDayReadGeneration === generation) return;
    const previous = this.openingMyDay;
    if (previous?.generation === generation && previous.expiresAt > Date.now())
      return previous.result;
    previous?.controller.abort();
    const controller = new AbortController();
    const opening = {
      generation,
      expiresAt: Date.now() + 5_000,
      controller,
      result: this.readMyDayWidgets(controller.signal).then((layout) => {
        controller.signal.throwIfAborted();
        if (getSessionGeneration() !== generation || getSessionReadsPaused())
          throw new DOMException("The My Day session changed.", "AbortError");
        return layout;
      }),
    };
    this.openingMyDay = opening;
    setTimeout(() => {
      if (this.openingMyDay !== opening) return;
      this.openingMyDay = undefined;
      controller.abort();
    }, 5_000);
    void opening.result.catch(() => {
      if (this.openingMyDay === opening) this.openingMyDay = undefined;
    });
    return opening.result;
  }

  async getMyDayWidgets(): Promise<MyDayWidgetsLayout> {
    const generation = getSessionGeneration();
    this.myDayReadGeneration = generation;
    const opening = this.openingMyDay;
    this.openingMyDay = undefined;
    if (
      opening?.generation === generation &&
      opening.expiresAt > Date.now() &&
      !getSessionReadsPaused()
    )
      return opening.result;
    opening?.controller.abort();
    return this.readMyDayWidgets();
  }

  private async readMyDayWidgets(
    signal?: AbortSignal,
  ): Promise<MyDayWidgetsLayout> {
    return (
      await this.api.get<{ data: MyDayWidgetsLayout }>(
        "/v1/user-preferences/my-day-widgets",
        { cache: "no-store", ...(signal ? { signal } : {}) },
      )
    ).data;
  }

  async saveMyDayWidgets(
    layout: MyDayWidgetsLayout,
  ): Promise<MyDayWidgetsLayout> {
    this.openingMyDay?.controller.abort();
    this.openingMyDay = undefined;
    return (
      await this.api.put<{ data: MyDayWidgetsLayout }>(
        "/v1/user-preferences/my-day-widgets",
        layout,
      )
    ).data;
  }
}
