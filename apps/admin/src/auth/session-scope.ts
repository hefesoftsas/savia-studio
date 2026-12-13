import { useSyncExternalStore } from "react";

import {
  getPrincipalGeneration,
  getSessionGeneration,
} from "./session-generation";
export { getSessionGeneration, rotateSessionScope } from "./session-generation";

function subscribe(listener: () => void): () => void {
  window.addEventListener("savia:principal-changed", listener);
  return () => window.removeEventListener("savia:principal-changed", listener);
}

export function useSessionGeneration(): number {
  return useSyncExternalStore(
    subscribe,
    getSessionGeneration,
    getSessionGeneration,
  );
}

/** Keep the auth boundary mounted until its logout cleanup and redirect finish. */
export function usePrincipalGeneration(): number {
  return useSyncExternalStore(
    subscribe,
    getPrincipalGeneration,
    getPrincipalGeneration,
  );
}
