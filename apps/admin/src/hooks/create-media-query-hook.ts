import { useSyncExternalStore } from "react";

// Share one listener across the shell and the screens that use this breakpoint.
export function createMediaQueryHook(query: string) {
  const subscribers = new Set<() => void>();
  let media: MediaQueryList | undefined;

  function notify() {
    for (const subscriber of subscribers) subscriber();
  }

  function subscribe(subscriber: () => void) {
    if (!media) {
      media = window.matchMedia(query);
      media.addEventListener("change", notify);
    }
    subscribers.add(subscriber);
    return () => {
      subscribers.delete(subscriber);
      if (!subscribers.size) {
        media?.removeEventListener("change", notify);
        media = undefined;
      }
    };
  }

  function getSnapshot() {
    return (media ?? window.matchMedia(query)).matches;
  }

  return function useMediaQuery() {
    return useSyncExternalStore(subscribe, getSnapshot, () => false);
  };
}
