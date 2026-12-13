import { useSyncExternalStore } from "react";

const mobileQuery = "(max-width: 767px)";
const subscribers = new Set<() => void>();
let media: MediaQueryList | undefined;

function notify() {
  for (const subscriber of subscribers) subscriber();
}

function subscribe(subscriber: () => void) {
  if (!media) {
    media = window.matchMedia(mobileQuery);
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
  return (media ?? window.matchMedia(mobileQuery)).matches;
}

export function useIsMobile() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
