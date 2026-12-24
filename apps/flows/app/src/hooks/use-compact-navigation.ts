import { useCallback, useSyncExternalStore } from "react";

const phoneQuery =
  "(max-width: 767px), (max-height: 500px) and (pointer: coarse)";
const listQuery =
  "(max-width: 959px), (max-height: 500px) and (pointer: coarse)";
const sidebarQuery =
  "(max-width: 1199px), (max-width: 1366px) and (pointer: coarse), (max-height: 500px) and (pointer: coarse)";

function useMediaQuery(query: string) {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const media = window.matchMedia(query);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia(query).matches,
    () => false,
  );
}

/** Keep navigation usable on narrow screens and short landscape phones. */
export function useCompactNavigation() {
  return useMediaQuery(phoneQuery);
}

/** Keep room for the content when the host also provides navigation. */
export function useCompactSidebar() {
  return useMediaQuery(sidebarQuery);
}

/** Use labeled records when a full table would crowd a narrow workspace. */
export function useCompactLists() {
  return useMediaQuery(listQuery);
}
