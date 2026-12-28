import { useSyncExternalStore } from "react";

type Runtime = Pick<typeof import("sonner"), "Toaster" | "toast">;
let runtime: Runtime | undefined;
const listeners = new Set<() => void>();

// Share only the module, never notifications or actions from a session.
export function registerNotificationRuntime(module: Runtime) {
  runtime = module;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getNotificationRuntime = () => runtime;
export function useNotificationRuntime() {
  return useSyncExternalStore(
    subscribe,
    getNotificationRuntime,
    getNotificationRuntime,
  );
}
