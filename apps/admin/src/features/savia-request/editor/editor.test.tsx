import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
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

it.each(["json", "xml"] as const)(
  "clears %s formatting errors after edits and never echoes source text in the alert",
  async (language) => {
    const user = userEvent.setup();
    const props = { language, label: "Body", onChange: vi.fn() };
    const { rerender } = render(
      <CodeEditor
        {...props}
        value={language === "json" ? "hiddenExample" : "<hiddenExample>"}
      />,
    );
    await user.click(screen.getByText("Formatear"));
    expect(screen.getByRole("alert")).not.toHaveTextContent("hiddenExample");
    expect(props.onChange).not.toHaveBeenCalled();
    rerender(
      <CodeEditor {...props} value={language === "json" ? "{}" : "<fixed/>"} />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
  },
);
