import * as sonner from "sonner";
import { registerNotificationRuntime } from "./notification-runtime";

// Direct callers load the renderer with their feature. Sonner replays any
// toast sent before the host has committed its subscription.
registerNotificationRuntime(sonner);
export { toast, Toaster } from "sonner";
