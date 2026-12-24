/**
 * Some mobile browsers resize only the visual viewport for the keyboard.
 * Fixed panels are positioned in the layout viewport and otherwise lose
 * their bottom actions. Leave browser zoom and normal resizing untouched.
 */
export function watchVisualViewport() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  let pending: number | undefined;
  const reset = () => {
    if (!root.hasAttribute("data-reduced-viewport")) return;
    root.removeAttribute("data-reduced-viewport");
    root.style.removeProperty("--savia-visible-height");
    root.style.removeProperty("--savia-visible-top");
    root.style.removeProperty("--savia-visible-bottom");
  };
  const update = () => {
    pending = undefined;
    const gap = window.innerHeight - viewport.height;
    if (
      Math.abs(viewport.scale - 1) > 0.01 ||
      viewport.height <= 0 ||
      gap < 2
    ) {
      reset();
      return;
    }
    const top = Math.max(0, Math.min(viewport.offsetTop, gap));
    root.style.setProperty("--savia-visible-height", viewport.height + "px");
    root.style.setProperty("--savia-visible-top", top + "px");
    root.style.setProperty("--savia-visible-bottom", gap - top + "px");
    root.setAttribute("data-reduced-viewport", "");
  };
  const schedule = () => {
    pending ??= window.requestAnimationFrame(update);
  };
  viewport.addEventListener("resize", schedule);
  viewport.addEventListener("scroll", schedule);
  window.addEventListener("resize", schedule);
  update();
  return () => {
    viewport.removeEventListener("resize", schedule);
    viewport.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    if (pending !== undefined) window.cancelAnimationFrame(pending);
    reset();
  };
}
