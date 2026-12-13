import { prepareDefaultAdminSession } from "./default-admin-session";

// The HTML entry and React startup share this one module evaluation. Keep
// failures with the session's normal recovery path, even before React loads.
export const initialRefresh =
  window.location.pathname === "/" && navigator.onLine !== false
    ? prepareDefaultAdminSession().catch(() => undefined)
    : Promise.resolve();
