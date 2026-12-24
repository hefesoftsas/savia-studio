import { createMediaQueryHook } from "./create-media-query-hook";
import { useIsMobile } from "./use-mobile";

// A narrower desktop window needs the same space as a tablet. Large tablets
// also keep their touch navigation in landscape. Short phones take priority.
export const tabletQuery =
  "(min-width: 768px) and (max-width: 1199px), (pointer: coarse) and (min-width: 1200px) and (max-width: 1366px)";
const useTabletQuery = createMediaQueryHook(tabletQuery);

export function useWorkspaceViewport() {
  const phone = useIsMobile();
  const tablet = useTabletQuery();
  return phone ? "phone" : tablet ? "tablet" : "desktop";
}
