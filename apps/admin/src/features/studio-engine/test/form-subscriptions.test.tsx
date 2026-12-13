// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { makeConfig, type StudioObject } from "@savia/studio-shared/metadata";
import { render } from "./locale-test-render";
import DynamicForm from "../dynamic-form";

const watchAll = vi.hoisted(() => vi.fn());
vi.mock("react-hook-form", async (load) => {
  const actual = await load<typeof import("react-hook-form")>();
  return {
    ...actual,
    useWatch: (options?: Parameters<typeof actual.useWatch>[0]) => {
      if (!options?.name) watchAll();
      return actual.useWatch(options);
    },
  };
});
afterEach(() => {
  cleanup();
  watchAll.mockClear();
});
function mount(object: StudioObject) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DynamicForm object={object} onSave={vi.fn()} />
    </QueryClientProvider>,
  );
}
it("does not subscribe every static input and label to the entire draft", async () => {
  const fields = Object.fromEntries(
    Array.from({ length: 40 }, (_, index) => [
      "text" + index,
      { type: "Textbox", label: "Text " + index },
    ]),
  );
  mount({
    name: "demo",
    label: "Demo",
    description: "",
    config: { ...makeConfig(fields), settings: { expandCutoffCount: 41 } },
  });
  const input = await screen.findByLabelText("Text 0");
  expect(screen.getAllByRole("textbox")).toHaveLength(40);
  fireEvent.input(input, { target: { value: "Changed" } });
  expect(input).toHaveValue("Changed");
  expect(watchAll).not.toHaveBeenCalled();
});
it("moves the section heading and updates conditional requirements as visibility changes", async () => {
  mount({
    name: "demo",
    label: "Demo",
    description: "",
    config: {
      ...makeConfig({
        show: { type: "Toggle", label: "Show" },
        first: {
          type: "Textbox",
          label: "First",
          config: {
            section: "details",
            visibleWhen: { field: "show", op: "eq", value: true },
          },
        },
        second: {
          type: "Textbox",
          label: "Second",
          config: {
            section: "details",
            requiredWhen: { field: "show", op: "eq", value: true },
          },
        },
      }),
      studio: { sections: [{ id: "details", label: "Details" }] },
    },
  });
  const heading = () =>
    screen.getByRole("heading", { name: "Details" }).parentElement;
  expect(heading()).toHaveTextContent("Second");
  expect(screen.getByLabelText("First")).not.toBeVisible();
  const toggle = screen.getByRole("switch", { name: "Show" });
  fireEvent.click(toggle);
  expect(heading()).toHaveTextContent("First");
  expect(screen.getByLabelText("First")).toBeVisible();
  expect(screen.getByText("Second", { selector: "label" })).toHaveTextContent(
    "*",
  );
  fireEvent.click(toggle);
  expect(heading()).toHaveTextContent("Second");
  expect(
    screen.getByText("Second", { selector: "label" }),
  ).not.toHaveTextContent("*");
});
