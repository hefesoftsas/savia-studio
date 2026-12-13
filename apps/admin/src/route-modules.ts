export const loadStudioEngine = () => import("@/features/studio-engine/app");

export const loadMyDayPage = () =>
  import("@/features/personal-integrations/my-day-page");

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
