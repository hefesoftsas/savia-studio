import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CoreAdminContext, Form, required } from "ra-core";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { SelectInput } from "./select-input";

afterEach(cleanup);

function showField(
  options: { required?: boolean; disabled?: boolean; readOnly?: boolean } = {},
) {
  const submit = vi.fn();
  render(
    <MemoryRouter>
      <CoreAdminContext>
        <Form onSubmit={submit} defaultValues={{ category: 0 }}>
          <SelectInput
            source="category"
            label="Category"
            choices={[{ id: 0, name: "Sales" }]}
            validate={options.required ? required() : undefined}
            disabled={options.disabled}
            readOnly={options.readOnly}
          />
        </Form>
      </CoreAdminContext>
    </MemoryRouter>,
  );
  return submit;
}

it("clears an optional choice independently and restores focus to the selector", async () => {
  const user = userEvent.setup();
  const submit = showField();
  const field = screen.getByRole("combobox", { name: "Category" });
  expect(field).toHaveTextContent("Sales");
  const clear = screen.getByRole("button", { name: "Clear selection" });
  expect(field).not.toContainElement(clear);
  expect(clear).toHaveAccessibleDescription("Category");
  await user.tab();
  expect(field).toHaveFocus();
  await user.tab();
  expect(clear).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("combobox")).toHaveFocus();
  expect(screen.getByRole("combobox")).not.toHaveTextContent("Sales");
  expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it.each(["required", "disabled", "readOnly"] as const)(
  "keeps the clear action out of %s fields",
  (option) => {
    showField({ [option]: true });
    const field = screen.getByRole("combobox");
    expect(field).toHaveTextContent("Sales");
    if (option !== "required") expect(field).toBeDisabled();
    else expect(field).toHaveAttribute("aria-required", "true");
    expect(
      screen.queryByRole("button", { name: "Clear selection" }),
    ).toBeNull();
  },
);
