import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AccessTour } from "./access-tour";
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("only tours visible controls and never activates the highlighted action", async () => {
  const save = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
    new DOMRect(),
  ] as unknown as DOMRectList);
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close() {},
  });
  render(
    <main>
      <AccessTour />
      <span data-access-tour="workspace" />
      <div hidden>
        <span data-access-tour="member" />
      </div>
      <button data-access-tour="save" onClick={save}>
        Save
      </button>
    </main>,
  );
  for (const element of document.querySelectorAll<HTMLElement>(
    "[data-access-tour]",
  ))
    element.scrollIntoView = vi.fn();
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  click("Quick tour");
  expect(await screen.findByText("Choose the workspace")).toBeVisible();
  click("Next");
  expect(screen.getByText("Save when ready")).toBeVisible();
  click("Back");
  click("Next");
  click("Finish");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(save).not.toHaveBeenCalled();
});
