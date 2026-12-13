import { catalog } from "virtual:savia-workspace-modules";
import { loadWorkspaceModule } from "@/features/personal-plugins/module-loader";

export function preloadPersonalScreen(screen: keyof typeof catalog) {
  const { id, version } = catalog[screen];
  return loadWorkspaceModule({ id, version });
}

export const loadStudioEngine = () => import("@/features/studio-engine/app");

export const loadMyDayPage = () => preloadPersonalScreen("my-day");

export const loadSaviaRequestWorkspace = () =>
  import("@/features/savia-request/savia-request-workspace");

export const loadLocalWorkspaceRuntime = () =>
  import("@/local-data/workspace-runtime");

export function opensMyDay({
  pathname,
  hash,
}: Pick<Location, "pathname" | "hash">) {
  if (pathname !== "/") return false;
  const route = hash.slice(1).split("?", 1)[0];
  return !route || route === "/" || route === "/my-day";
}
