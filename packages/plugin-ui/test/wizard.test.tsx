// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { PluginLocaleProvider } from "@savia/studio-shared/plugin-locale-react";
import { Wizard, WizardSteps, type WizardStep } from "@savia/plugin-ui/wizard";

const steps = [
  { id: "item", title: "Item" },
  { id: "quantity", title: "Quantity", description: "Enter a whole number." },
  { id: "review", title: "Review" },
] as const satisfies readonly WizardStep[];

afterEach(cleanup);

it("lets the plugin validate before advancing and keeps the final action explicit", () => {
  const finish = vi.fn();
  const submit = vi.fn();
  function PluginForm() {
    const [index, setIndex] = useState(0);
    const [item, setItem] = useState("");
    return (
      <PluginLocaleProvider locale="en">
        <form onSubmit={submit}>
          <Wizard
            steps={steps}
            activeIndex={index}
            onStepChange={(next) => {
              if (next < index || item.trim()) setIndex(next);
            }}
            finish={
              <button type="button" onClick={finish}>
                Save
              </button>
            }
          >
            {index === 0 ? (
              <input
                aria-label="Name"
                value={item}
                onChange={(event) => setItem(event.target.value)}
              />
            ) : (
              <span>{item}</span>
            )}
          </Wizard>
        </form>
      </PluginLocaleProvider>
    );
  }
  render(<PluginForm />);
  const nav = screen.getByRole("navigation", { name: "Form steps" });
  const next = () => screen.getByRole("button", { name: "Next" });
  expect(within(nav).queryAllByRole("button")).toHaveLength(0);
  expect(nav.querySelector('[aria-current="step"]')).toHaveTextContent("Item");
  expect(screen.queryByRole("button", { name: "Previous" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  fireEvent.click(next());
  expect(screen.getByRole("textbox")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Cases" } });
  fireEvent.click(next());
  expect(
    screen.getByRole("group", { name: "Step 2 of 3: Quantity" }),
  ).toHaveFocus();
  expect(screen.getByText("Enter a whole number.")).toBeVisible();
  expect(within(nav).getAllByRole("button")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Previous" }));
  expect(screen.getByRole("textbox")).toHaveValue("Cases");
  fireEvent.click(next());
  fireEvent.click(next());
  expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  expect(screen.queryByText("Enter a whole number.")).toBeNull();
  expect(
    screen.getByRole("group", { name: "Step 3 of 3: Review" }),
  ).toHaveFocus();
  expect(finish).not.toHaveBeenCalled();
  fireEvent.click(within(nav).getByRole("button", { name: "Item" }));
  expect(screen.getByRole("textbox")).toHaveValue("Cases");
  fireEvent.click(next());
  fireEvent.click(next());
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(finish).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});

it("allows going back during correction and locks navigation and final controls while busy", () => {
  const change = vi.fn();
  const view = (activeIndex: number, busy: boolean) => (
    <PluginLocaleProvider locale="pt">
      <Wizard
        steps={steps}
        activeIndex={activeIndex}
        onStepChange={change}
        busy={busy}
        nextDisabled
        label="Pedido"
        finish={<button type="button">Salvar</button>}
      >
        <input aria-label="Quantidade" />
      </Wizard>
    </PluginLocaleProvider>
  );
  const { rerender } = render(view(1, false));
  expect(screen.getByRole("navigation", { name: "Pedido" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Próximo" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Anterior" })).toBeEnabled();
  rerender(view(2, true));
  for (const button of screen.getAllByRole("button"))
    expect(button).toBeDisabled();
  expect(screen.getByRole("textbox")).toBeEnabled();
  rerender(view(2, false));
  fireEvent.click(screen.getByRole("button", { name: "Item" }));
  expect(change).toHaveBeenCalledExactlyOnceWith(0);
});

it("omits navigation for missing steps and exposes only the current and previous states", () => {
  const go = vi.fn();
  const { container, rerender } = render(
    <WizardSteps steps={[]} activeIndex={0} label="Stages" onStepChange={go} />,
  );
  expect(container).toBeEmptyDOMElement();
  rerender(
    <WizardSteps
      steps={steps}
      activeIndex={1}
      label="Stages"
      onStepChange={go}
    />,
  );
  expect(screen.getByText("Review").parentElement).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(screen.getByText("Quantity").parentElement).toHaveAttribute(
    "aria-current",
    "step",
  );
  expect(screen.getByRole("button", { name: "Item" })).toHaveAttribute(
    "type",
    "button",
  );
  fireEvent.click(screen.getByText("Review"));
  expect(go).not.toHaveBeenCalled();
});
