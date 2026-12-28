import { getSessionGeneration } from "@/auth/session-generation";
import {
  getNotificationRuntime,
  useNotificationRuntime,
} from "@/components/admin/notification-runtime";

// The standalone Studio shell mounts its own renderer. The embedded workspace
// already has one in Notification. Neither needs Sonner until the first notice.
export function StudioToaster() {
  const runtime = useNotificationRuntime();
  return runtime ? (
    <runtime.Toaster position="bottom-right" richColors />
  ) : null;
}

function notice(kind: "error" | "warning" | "message" | "success") {
  return (message: string, options?: { description?: string }) => {
    const generation = getSessionGeneration();
    function show(
      runtime: NonNullable<ReturnType<typeof getNotificationRuntime>>,
    ) {
      if (generation !== getSessionGeneration()) return;
      if (options) runtime.toast[kind](message, options);
      else runtime.toast[kind](message);
    }
    const runtime = getNotificationRuntime();
    if (runtime) return show(runtime);
    void import("@/components/admin/toast").then(show, () => {
      // Do not lose a save error or its retry details if the renderer is
      // unavailable during an offline visit or after a deployment.
      if (generation === getSessionGeneration())
        window.alert(
          [message, options?.description].filter(Boolean).join("\n"),
        );
    });
  };
}

export const toast = {
  error: notice("error"),
  message: notice("message"),
  success: notice("success"),
  warning: notice("warning"),
};
