// @vitest-environment jsdom
import { createRef } from "react";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "./locale-test-render";
import { PluginHostPanel } from "../plugin-host-panel";

afterEach(cleanup);

function renderPanel(presentation?: "fullscreen") {
  const onClose = vi.fn();
  const rendered = render(
    <PluginHostPanel
      title="Record editor"
      presentation={presentation}
      busy={false}
      confirming={false}
      onClose={onClose}
      onDiscard={vi.fn()}
      onKeep={vi.fn()}
      closeRef={createRef<HTMLButtonElement>()}
      onFocusEditor={vi.fn()}
    >
      <div>Editor</div>
    </PluginHostPanel>,
  );
  return { onClose, ...rendered };
}

it("renders fullscreen panels over the complete viewport without drawer motion", () => {
  const { onClose } = renderPanel("fullscreen");
  const dialog = screen.getByRole("dialog", { name: "Record editor" });
  expect(dialog).toHaveClass("inset-0", "h-dvh", "w-screen", "max-w-none");
  expect(dialog.className).not.toMatch(/slide-in-from-right|animate-in/);
  expect(dialog).toHaveAttribute("aria-modal", "true");
  expect(
    screen.getByText("Editor").closest(".overflow-auto.overscroll-contain"),
  ).not.toBeNull();
  const close = screen.getByRole("button", { name: "Cerrar" });
  expect(close).toHaveFocus();
  expect(screen.getByText("Editor")).toBeVisible();
  fireEvent.click(close);
  expect(onClose).toHaveBeenCalledOnce();
});

it("keeps the existing drawer as the default presentation", () => {
  renderPanel();
  const dialog = screen.getByRole("dialog", { name: "Record editor" });
  expect(dialog).toHaveClass("inset-y-0", "right-0", "max-w-[640px]");
  expect(dialog.className).toContain("motion-safe:slide-in-from-right");
});
