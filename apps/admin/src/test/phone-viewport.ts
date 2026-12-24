import { onTestFinished, vi } from "vitest";
import { mobileQuery } from "@/hooks/use-mobile";
import { tabletQuery } from "@/hooks/use-workspace-viewport";

/** Change one viewport breakpoint for this test, leaving other queries intact. */
function mockViewport(viewportQuery: string) {
  const matchMedia = window.matchMedia.bind(window);
  const media = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const result = matchMedia(query);
    if (query === viewportQuery)
      Object.defineProperty(result, "matches", { value: true });
    return result;
  });
  onTestFinished(() => media.mockRestore());
}

export function mockPhoneViewport() {
  mockViewport(mobileQuery);
}

export function mockTabletViewport() {
  mockViewport(tabletQuery);
}
