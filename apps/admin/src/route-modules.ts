export const loadStudioEngine = () => import("@/features/studio-engine/app");

export const loadSaviaRequestWorkspace = () =>
  import("@/features/savia-request/savia-request-workspace");

export const loadLocalWorkspaceRuntime = () =>
  import("@/local-data/workspace-runtime");

type MyDayPageModule =
  typeof import("@/features/personal-integrations/my-day-page");
let myDayPage: MyDayPageModule | undefined;
let myDayPageRequest: Promise<MyDayPageModule> | undefined;

export function getLoadedMyDayPage() {
  return myDayPage;
}

export function loadMyDayPage() {
  return (myDayPageRequest ??=
    import("@/features/personal-integrations/my-day-page")
      .then((module) => (myDayPage = module))
      .catch((error: unknown) => {
        myDayPageRequest = undefined;
        throw error;
      }));
}

export function opensMyDay({
  pathname,
  hash,
}: Pick<Location, "pathname" | "hash">) {
  if (pathname !== "/") return false;
  const route = hash.slice(1).split("?", 1)[0];
  return !route || route === "/" || route === "/my-day";
}
