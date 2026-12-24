import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { mobileQuery, useIsMobile } from "./use-mobile";
import { tabletQuery, useWorkspaceViewport } from "./use-workspace-viewport";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([true, false])(
  "renders the correct layout on first commit (mobile=%s) and tracks breakpoint changes",
  (mobile) => {
    const events = new EventTarget();
    const media = Object.assign(events, { matches: mobile });
    const add = vi.spyOn(media, "addEventListener");
    const remove = vi.spyOn(media, "removeEventListener");
    const query = vi
      .spyOn(window, "matchMedia")
      .mockReturnValue(media as unknown as MediaQueryList);
    const renders: boolean[] = [];
    function Probe() {
      renders.push(useIsMobile());
      return null;
    }
    const first = render(<Probe />);
    const second = render(<Probe />);
    expect(query).toHaveBeenCalledWith(
      "(max-width: 767px), (pointer: coarse) and (orientation: landscape) and (max-width: 1023px) and (max-height: 500px)",
    );
    expect(renders).toEqual([mobile, mobile]);
    expect(add).toHaveBeenCalledOnce();
    first.unmount();
    expect(remove).not.toHaveBeenCalled();
    act(() => {
      media.matches = !mobile;
      media.dispatchEvent(new Event("change"));
    });
    expect(renders).toEqual([mobile, mobile, !mobile]);
    second.unmount();
    expect(remove).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith("change", add.mock.calls[0][1]);
  },
);

it("gives a landscape phone priority over tablet navigation and updates both when resized", () => {
  const phone = Object.assign(new EventTarget(), { matches: true });
  const tablet = Object.assign(new EventTarget(), { matches: true });
  const matchMedia = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query) => {
      if (query !== mobileQuery && query !== tabletQuery) throw Error(query);
      return (query === mobileQuery
        ? phone
        : tablet) as unknown as MediaQueryList;
    });
  function Probe() {
    return <span>{useWorkspaceViewport()}</span>;
  }
  const { container } = render(<Probe />);
  expect(container).toHaveTextContent("phone");
  expect(matchMedia).toHaveBeenCalledWith(tabletQuery);
  function resize(query: typeof phone, matches: boolean) {
    act(() => {
      query.matches = matches;
      query.dispatchEvent(new Event("change"));
    });
  }
  resize(phone, false);
  expect(container).toHaveTextContent("tablet");
  resize(tablet, false);
  expect(container).toHaveTextContent("desktop");
  resize(tablet, true);
  expect(container).toHaveTextContent("tablet");
  resize(phone, true);
  expect(container).toHaveTextContent("phone");
});

it("does not mount desktop sidebar content on a phone before or after a resize", async () => {
  const { Sidebar, SidebarProvider } = await import("@/components/ui/sidebar");
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.spyOn(window, "matchMedia").mockReturnValue(
    media as unknown as MediaQueryList,
  );
  const mounted = vi.fn();
  function DesktopContent() {
    mounted();
    return <span>Menu content</span>;
  }
  const { container } = render(
    <SidebarProvider>
      <Sidebar>
        <DesktopContent />
      </Sidebar>
    </SidebarProvider>,
  );
  expect(mounted).not.toHaveBeenCalled();
  act(() => {
    media.matches = false;
    media.dispatchEvent(new Event("change"));
  });
  expect(
    container.querySelector('[data-slot="sidebar-container"]'),
  ).toHaveTextContent("Menu content");
  act(() => {
    media.matches = true;
    media.dispatchEvent(new Event("change"));
  });
  expect(container.querySelector('[data-slot="sidebar-container"]')).toBeNull();
});
