import { TenantListPage } from "./features/tenants";
import { UserListPage } from "./features/users";
import type { StudioRootProps } from "./features/studio-engine/app";
import { preloadablePage } from "./preloadable-page";
import {
  loadMyDayPage,
  preloadPersonalScreen,
  routeModulePath,
  loadStudioEngine,
  loadLocalWorkspaceRuntime,
  loadSaviaRequestWorkspace,
} from "./route-modules";

export const RolePages = preloadablePage(async () => ({
  default: (await import("@/features/access-control/role-pages")).RolePages,
}));
export const StudioPage = preloadablePage(async () => ({
  default: (await import("@/features/studio/studio-page")).StudioPage,
}));
export const PluginStudioPage = preloadablePage(async () => ({
  default: (await import("@/features/studio/studio-page")).PluginStudioPage,
}));
export const SaviaRequestPage = preloadablePage(async () => ({
  default: (await import("@/features/savia-request/savia-request-page"))
    .SaviaRequestPage,
}));
export const SaviaFlowsPage = preloadablePage(async () => ({
  default: (await import("@/features/savia-flows/savia-flows-page"))
    .SaviaFlowsPage,
}));
export const PersonalIntegrationsPage = preloadablePage(async () => ({
  default: (
    await import("@/features/personal-integrations/personal-integrations-page")
  ).PersonalIntegrationsPage,
}));
export const OfficeSuitePage = {
  preload: () => preloadPersonalScreen("office-suite"),
};
export const PagesPage = { preload: () => preloadPersonalScreen("pages") };
const BookingPage = { preload: () => preloadPersonalScreen("bookings") };
const CompanionRecordingsPage = {
  preload: () => preloadPersonalScreen("companion-recordings"),
};
export const ServiceCredentialsPage = preloadablePage(async () => ({
  default: (await import("@/features/service-credentials"))
    .ServiceCredentialsPage,
}));
export const AccountPage = preloadablePage(async () => ({
  default: (await import("@/features/account/account-page")).AccountPage,
}));
export const NotificationInboxPage = preloadablePage(async () => ({
  default: (await import("@/features/notifications/notification-inbox"))
    .NotificationInbox,
}));
export const TenantBrandingPage = preloadablePage(async () => ({
  default: (await import("@/features/tenant-branding/tenant-branding-page"))
    .TenantBrandingPage,
}));

const routes = new Map<string, { preload: () => Promise<unknown> }>([
  ["/", { preload: loadMyDayPage }],
  ["/my-day", { preload: loadMyDayPage }],
  ["/studio", StudioPage],
  ["/plugins", PluginStudioPage],
  ["/plugin-studio", PluginStudioPage],
  ["/savia-request", SaviaRequestPage],
  ["/savia-flows", SaviaFlowsPage],
  ["/my-integrations", PersonalIntegrationsPage],
  ["/office-suite", OfficeSuitePage],
  ["/pages", PagesPage],
  ["/bookings", BookingPage],
  ["/companion-recordings", CompanionRecordingsPage],
  ["/service-credentials", ServiceCredentialsPage],
  ["/assistant-configuration", ServiceCredentialsPage],
  ["/account", AccountPage],
  ["/notifications", NotificationInboxPage],
  ["/roles", RolePages],
  ["/tenant-branding", TenantBrandingPage],
  ["/tenants", TenantListPage],
  ["/users", UserListPage],
]);

export function routeLoader(route: string) {
  const path = routeModulePath(route);
  return routes.get(path.startsWith("/pages/") ? "/pages" : path)?.preload;
}

export const StudioRoot = preloadablePage<StudioRootProps>(loadStudioEngine);
export const SaviaRequestWorkspace = preloadablePage(async () => ({
  default: (await loadSaviaRequestWorkspace()).SaviaRequestWorkspace,
}));

export const StudioRecords = preloadablePage(
  () => import("@/features/studio-engine/records"),
);

// Called only after Studio access is confirmed. Start independent code imports
// together without opening a replica or fetching any tenant records.
export function prepareStudioModules(search: string, local: boolean) {
  void StudioPage.preload().catch(() => undefined);
  // The replica must open before Studio can bootstrap. Give its scripts
  // the first available connections so the table can load during that read.
  if (local) void loadLocalWorkspaceRuntime().catch(() => undefined);
  void StudioRoot.preload().catch(() => undefined);
  const params = new URLSearchParams(search);
  if (
    params.get("object") &&
    (params.get("view") ?? "records") === "records" &&
    !params.has("record")
  ) {
    void StudioRecords.preload().catch(() => undefined);
  }
}
