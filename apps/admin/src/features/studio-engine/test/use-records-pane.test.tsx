import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { recordsPaneSize, useRecordsPane } from "../use-records-pane";

afterEach(() => vi.unstubAllGlobals());

it("chooses layouts from the available panel width", () => {
  expect(recordsPaneSize(0)).toBe("wide");
  expect(recordsPaneSize(640)).toBe("compact");
  expect(recordsPaneSize(641)).toBe("labeled");
  expect(recordsPaneSize(1088)).toBe("labeled");
  expect(recordsPaneSize(1089)).toBe("wide");
});

it("updates when a desktop panel is resized and disconnects on unmount", () => {
  let width = 900;
  let notify: (() => void) | undefined;
  const onDisconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe() {}
      disconnect() {
        onDisconnect();
      }
    },
  );
  const bounds = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(() => ({ width }) as DOMRect);
  function Panel() {
    const pane = useRecordsPane();
    return <div ref={pane.ref}>{pane.size}</div>;
  }
  const result = render(<Panel />);
  expect(screen.getByText("labeled")).toBeInTheDocument();
  width = 580;
  act(() => notify?.());
  expect(screen.getByText("compact")).toBeInTheDocument();
  result.unmount();
  expect(onDisconnect).toHaveBeenCalledOnce();
  bounds.mockRestore();
});
