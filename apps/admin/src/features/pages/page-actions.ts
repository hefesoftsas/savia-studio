import type { PageSummary } from "./client";

function cacheComponent<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () =>
    (pending ??= load().catch((error: unknown) => {
      pending = undefined;
      throw error;
    }));
}

// Keep only component code. Page identity, permissions and versions still
// come from the live index when the user actually opens an action.
export function pageActionLoaders<CreateMenu, DeleteDialog>(
  loadCreate: () => Promise<CreateMenu>,
  loadDelete: () => Promise<DeleteDialog>,
) {
  const loadCreateMenu = cacheComponent(loadCreate);
  const loadDeleteDialog = cacheComponent(loadDelete);
  function prepareDelete() {
    void loadDeleteDialog().catch(() => undefined);
  }
  function prepare(role: PageSummary["role"] | undefined) {
    if (role === "editor" || role === "owner")
      void loadCreateMenu().catch(() => undefined);
    if (role === "owner") prepareDelete();
  }
  return { loadCreateMenu, loadDeleteDialog, prepareDelete, prepare };
}
