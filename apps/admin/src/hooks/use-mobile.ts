import { createMediaQueryHook } from "./create-media-query-hook";

// Keep phone navigation and controls when a user turns the device sideways.
export const mobileQuery =
  "(max-width: 767px), (pointer: coarse) and (orientation: landscape) and (max-width: 1023px) and (max-height: 500px)";
export const useIsMobile = createMediaQueryHook(mobileQuery);
