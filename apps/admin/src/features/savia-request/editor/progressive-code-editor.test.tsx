import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ProgressiveCodeEditor } from "./progressive-code-editor";

const load = vi.hoisted(() => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { ready, release };
});
vi.mock("./code-editor", async () => {
  await load.ready;
  return {
    CodeEditor: ({ value }: { value: string }) => (
      <pre data-testid="enhanced">{value}</pre>
    ),
  };
});
afterEach(cleanup);

it("retains focus and user input until the enhanced editor can take over", async () => {
  function Draft() {
    const [value, setValue] = useState("{}");
    return (
      <ProgressiveCodeEditor
        label="Request body"
        value={value}
        onChange={setValue}
      />
    );
  }
  render(<Draft />);
  const input = screen.getByRole("textbox", { name: "Request body" });
  act(() => input.focus());
  fireEvent.change(input, { target: { value: "edited" } });
  await act(async () => {
    load.release();
    await import("./code-editor");
  });
  expect(input).toHaveFocus();
  expect(input).toHaveValue("edited");
  expect(screen.queryByTestId("enhanced")).toBeNull();
  fireEvent.change(input, { target: { value: "edited twice" } });
  act(() => input.blur());
  expect(await screen.findByTestId("enhanced")).toHaveTextContent(
    "edited twice",
  );
});
