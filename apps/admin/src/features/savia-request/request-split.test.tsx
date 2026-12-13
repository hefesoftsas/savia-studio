import { it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { RequestSplit } from "./request-split";
it("resizes with keyboard bounds and resets without unmounting the editor", () => {
  render(
    <RequestSplit enabled>
      <input aria-label="step" />
      <aside />
    </RequestSplit>,
  );
  const handle = screen.getByRole("separator"),
    editor = screen.getByLabelText("step");
  for (const [key, value] of [
    ["ArrowLeft", "56"],
    ["End", "66"],
    ["ArrowRight", "66"],
    ["Home", "40"],
    ["Enter", "58"],
  ]) {
    fireEvent.keyDown(handle, { key });
    expect(handle).toHaveAttribute("aria-valuenow", value);
  }
  expect(screen.getByLabelText("step")).toBe(editor);
});
