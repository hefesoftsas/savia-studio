// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PluginButton } from "@savia/plugin-ui/button";
import {
  WorkbenchDisclosure,
  WorkbenchDisclosureTrigger,
} from "@savia/plugin-ui/disclosure";
import { WorkbenchFileInput } from "@savia/plugin-ui/file-input";

afterEach(cleanup);

it("keeps the action label accessible and forwards clicks", () => {
  const save = vi.fn();
  render(
    <PluginButton action="save" onClick={save}>
      Save
    </PluginButton>,
  );
  const button = screen.getByRole("button", { name: "Save" });
  expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  fireEvent.click(button);
  expect(save).toHaveBeenCalledOnce();
});

it("supports native details and a separate controlled trigger", () => {
  render(
    <>
      <WorkbenchDisclosure label="History">
        Previous entries
      </WorkbenchDisclosure>
      <WorkbenchDisclosureTrigger aria-expanded={false}>
        Filters
      </WorkbenchDisclosureTrigger>
    </>,
  );
  const details = screen.getByText("History").closest("details");
  expect(details).not.toHaveAttribute("open");
  fireEvent.click(screen.getByText("History"));
  expect(details).toHaveAttribute("open");
  expect(screen.getByRole("button", { name: "Filters" })).toHaveAttribute(
    "type",
    "button",
  );
});

it("reports selected filenames and clears the list on an empty change", () => {
  const change = vi.fn();
  render(<WorkbenchFileInput label="Evidence" multiple onChange={change} />);
  const input = screen.getByLabelText("Evidence");
  const files = ["one.pdf", "two.pdf"].map((name) => new File(["data"], name));
  fireEvent.change(input, { target: { files } });
  expect(screen.getByText("one.pdf, two.pdf")).toBeInTheDocument();
  expect(change).toHaveBeenCalledOnce();
  fireEvent.change(input, { target: { files: [] } });
  expect(screen.queryByText("one.pdf, two.pdf")).not.toBeInTheDocument();
});
