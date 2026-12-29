let generation = 0;
let principalGeneration = 0;
export const PRINCIPAL_RELOAD_EVENT = "savia:principal-reloading";

export function getSessionGeneration(): number {
  return generation;
}

/** Only authenticated-owner replacement or logout changes the read scope. */
export function rotateSessionScope(
  reason: "logout" | "principal-change",
): void {
  generation += 1;
  if (reason === "principal-change") principalGeneration += 1;
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("savia:principal-changed", { detail: { reason } }),
    );
}

export function getPrincipalGeneration(): number {
  return principalGeneration;
}

/** A new document will check the new owner's cookie and choose the host.
 * Invalidate outstanding responses without remounting the old auth boundary
 * or firing a hashchange. Either can start a competing sign-in before reload.
 */
export function reloadAfterPrincipalChange(route?: "#/" | "#/users"): void {
  generation += 1;
  if (typeof window === "undefined") return;
  // The old document can still receive a denial from a realtime reconnect
  // while the browser downloads its replacement. Only the new page may renew.
  window.dispatchEvent(new Event(PRINCIPAL_RELOAD_EVENT));
  if (route)
    window.history.replaceState(null, "", window.location.pathname + route);
  window.location.reload();
}
