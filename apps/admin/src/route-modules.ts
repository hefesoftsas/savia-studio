import { catalog } from "virtual:savia-workspace-modules";
import { loadWorkspaceModule } from "@/features/personal-plugins/module-loader";

export function preloadPersonalScreen(screen: keyof typeof catalog) {
  const { id, version, routes } = catalog[screen];
  return loadWorkspaceModule({ id, version }, Object.values(routes)[0]);
}

export const loadStudioEngine = () => import("@/features/studio-engine/app");

export const loadMyDayPage = () => preloadPersonalScreen("my-day");

export const loadSaviaRequestWorkspace = () =>
  import("@/features/savia-request/savia-request-workspace");

export const loadLocalWorkspaceRuntime = () =>
  import("@/local-data/workspace-runtime");

// The Tasks tab lives under My Day but uses Studio. Do not prepare the
// agenda release or its widget data while opening this direct link.
export function routeModulePath(route: string) {
  const path = route.split("?", 1)[0];
  if (
    path === "/my-day" &&
    new URLSearchParams(route.slice(path.length)).get("view") === "day-tasks"
  )
    return "/studio";
  return path;
}

export function opensMyDayAgenda({
  pathname,
  hash,
}: Pick<Location, "pathname" | "hash">) {
  if (pathname !== "/") return false;
  const route = routeModulePath(hash.slice(1));
  return !route || route === "/" || route === "/my-day";
}
