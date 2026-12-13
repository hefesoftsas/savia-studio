let generation = 0;
let principalGeneration = 0;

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
