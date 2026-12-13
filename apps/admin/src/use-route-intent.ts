import { useEffect, useRef, type FocusEvent, type PointerEvent } from "react";
import { canPreloadRoutes } from "./route-preload";
import { routeLoader } from "./route-pages";

function internalLink(target: EventTarget | null) {
  return target instanceof Element
    ? target.closest<HTMLAnchorElement>('a[href^="#/"]')
    : null;
}

function prepare(link: HTMLAnchorElement | null) {
  if (!link || !link.isConnected || !canPreloadRoutes()) return;
  const path = link.hash.slice(1).split("?", 1)[0];
  void routeLoader(path)?.().catch(() => undefined);
}

export function useRouteIntent(disabled: boolean) {
  const timer = useRef<number | undefined>(undefined);
  function cancel() {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }
  useEffect(() => cancel, [disabled]);

  return {
    onPointerOverCapture(event: PointerEvent) {
      if (disabled || event.pointerType === "touch") return;
      const link = internalLink(event.target);
      if (
        !link ||
        (event.relatedTarget instanceof Node &&
          link.contains(event.relatedTarget))
      )
        return;
      cancel();
      // Ignore links crossed on the way to another destination.
      timer.current = window.setTimeout(() => prepare(link), 90);
    },
    onPointerOutCapture(event: PointerEvent) {
      const link = internalLink(event.target);
      if (
        link &&
        !(
          event.relatedTarget instanceof Node &&
          link.contains(event.relatedTarget)
        )
      )
        cancel();
    },
    onPointerDownCapture(event: PointerEvent) {
      cancel();
      if (!disabled && event.button === 0) prepare(internalLink(event.target));
    },
    onFocusCapture(event: FocusEvent) {
      cancel();
      if (!disabled) prepare(internalLink(event.target));
    },
  };
}
