import { useSyncExternalStore } from "react";

// The plugin can run inside an iframe. Its own viewport determines whether
// the workbench has room for a table.
const phoneQuery =
  "(max-width: 767px), (pointer: coarse) and (orientation: landscape) and (max-width: 1023px) and (max-height: 500px)";

function subscribe(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const media = window.matchMedia(phoneQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getSnapshot() {
  return (
    typeof window !== "undefined" && !!window.matchMedia?.(phoneQuery).matches
  );
}

export function usePhoneLayout() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
