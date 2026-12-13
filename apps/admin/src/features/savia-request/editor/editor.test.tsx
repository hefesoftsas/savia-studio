import { act, cleanup, render, screen } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { VariableNames } from "./variable-completion";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { CodeEditor } from "./code-editor";
import { VariableInput } from "./variable-input";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.classList.remove("dark");
});

it("inserts the selected variable at the focused template position", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <VariableInput
      aria-label="Endpoint"
      onChange={onChange}
      value="https://provider.test/{{"
      variables={["token"]}
    />,
  );

  await user.click(screen.getByRole("option", { name: "{{token}}" }));

  expect(onChange).toHaveBeenCalledWith("https://provider.test/{{token}}");
});

it("keeps CodeMirror labelled when the application is in dark mode", () => {
  document.documentElement.classList.add("dark");
  render(<CodeEditor label="Body del request" onChange={vi.fn()} value="{}" />);

  expect(screen.getByLabelText("Body del request")).toBeVisible();
});

it("keeps editor configuration stable through draft edits and uses the latest change handler", () => {
  const first = vi.fn();
  const next = vi.fn();
  const editor = (
    value: string,
    onChange: (text: string) => void,
    names = ["city"],
  ) => (
    <VariableNames.Provider value={names}>
      <CodeEditor label="Body" value={value} onChange={onChange} />
    </VariableNames.Provider>
  );
  const { rerender } = render(editor("{}", first));
  const view = EditorView.findFromDOM(screen.getByLabelText("Body"))!;
  const updates = vi.spyOn(view, "update");
  const reconfigurations = () =>
    updates.mock.calls.flatMap(([transactions]) =>
      transactions.filter((t) => t.reconfigured),
    );
  rerender(editor("{}", next));
  act(() => view.dispatch({ changes: { from: 1, insert: " " } }));
  rerender(editor("{ }", next));
  expect(next.mock.calls[0]?.[0]).toBe("{ }");
  expect(first).not.toHaveBeenCalled();
  expect(reconfigurations()).toHaveLength(0);
  rerender(editor("{ }", next, ["country"]));
  expect(reconfigurations()).toHaveLength(1);
});
