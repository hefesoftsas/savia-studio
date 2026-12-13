import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { VisualEditor } from "./visual-editor";
import type { RequestStep } from "./types";

const step: RequestStep = {
  id: "visual-test",
  name: "Lookup",
  url: "https://api.example.test/items?expand=owner&limit=10#results",
  method: "GET",
  headers: { accept: "application/json" },
  body: "",
  bodyType: "none",
  pre: "",
  post: "",
};

afterEach(cleanup);

describe("VisualEditor", () => {
  it("edits query values while preserving the path, other parameters, and fragment", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(<VisualEditor step={step} working={false} onUpdate={onUpdate} />);

    await user.clear(
      screen.getByRole("textbox", { name: "Valor del parámetro 2" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Valor del parámetro 2" }),
      "25",
    );

    expect(onUpdate).toHaveBeenLastCalledWith({
      url: "https://api.example.test/items?expand=owner&limit=25#results",
    });
  });

  it("adds and removes query parameters and headers", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(<VisualEditor step={step} working={false} onUpdate={onUpdate} />);
    await user.click(screen.getByRole("button", { name: "Agregar parámetro" }));
    await user.type(
      screen.getByRole("textbox", { name: "Nombre del parámetro 3" }),
      "page",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Valor del parámetro 3" }),
      "2",
    );
    expect(onUpdate).toHaveBeenLastCalledWith({
      url: "https://api.example.test/items?expand=owner&limit=10&page=2#results",
    });
    await user.click(
      screen.getByRole("button", { name: "Quitar parámetro 3" }),
    );
    expect(onUpdate).toHaveBeenLastCalledWith({
      url: "https://api.example.test/items?expand=owner&limit=10#results",
    });

    await user.click(screen.getByRole("button", { name: "Agregar cabecera" }));
    await user.type(
      screen.getByRole("textbox", { name: "Nombre de la cabecera 2" }),
      "x-mode",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Valor de la cabecera 2" }),
      "fast",
    );
    expect(onUpdate).toHaveBeenLastCalledWith({
      headers: { accept: "application/json", "x-mode": "fast" },
    });
    await user.click(screen.getByRole("button", { name: "Quitar cabecera 2" }));
    expect(onUpdate).toHaveBeenLastCalledWith({
      headers: { accept: "application/json" },
    });
  });

  it("updates body type and content and disables editing while working", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    const { rerender } = render(
      <VisualEditor step={step} working={false} onUpdate={onUpdate} />,
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Tipo de cuerpo" }),
      "json",
    );
    expect(onUpdate).toHaveBeenLastCalledWith({ bodyType: "json" });
    fireEvent.change(
      screen.getByRole("textbox", { name: "Cuerpo de la solicitud" }),
      { target: { value: '{"ok":true}' } },
    );
    expect(onUpdate).toHaveBeenLastCalledWith({ body: '{"ok":true}' });

    rerender(
      <VisualEditor
        step={{ ...step, bodyType: "json" }}
        working
        onUpdate={onUpdate}
      />,
    );
    expect(
      screen.getByRole("textbox", { name: "Cuerpo de la solicitud" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Agregar cabecera" }),
    ).toBeDisabled();
  });

  it("keeps focus and transient rows while the parent echoes each URL edit", async () => {
    const user = userEvent.setup();
    function ControlledEditor() {
      const [current, setCurrent] = useState(step);
      return (
        <VisualEditor
          step={current}
          working={false}
          onUpdate={(patch) => setCurrent((value) => ({ ...value, ...patch }))}
        />
      );
    }
    render(<ControlledEditor />);
    await user.click(screen.getByRole("button", { name: "Agregar parámetro" }));
    const key = screen.getByRole("textbox", { name: "Nombre del parámetro 3" });
    await user.type(key, "page");
    expect(key).toHaveValue("page");
    expect(key).toHaveFocus();
    expect(
      screen.getByRole("textbox", { name: "Valor del parámetro 3" }),
    ).toBeInTheDocument();
  });

  it("preserves URL variable templates while query parameters change", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(
      <VisualEditor
        step={{ ...step, url: "https://{{host}}/items/{{id}}?q={{query}}#top" }}
        working={false}
        onUpdate={onUpdate}
      />,
    );
    await user.clear(
      screen.getByRole("textbox", { name: "Valor del parámetro 1" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Valor del parámetro 1" }),
      "ada",
    );
    expect(onUpdate).toHaveBeenLastCalledWith({
      url: "https://{{host}}/items/{{id}}?q=ada#top",
    });
  });

  it("preserves relative {{base}} paths and query templates", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(
      <VisualEditor
        step={{ ...step, url: "{{base}}/items?filter={{query}}" }}
        working={false}
        onUpdate={onUpdate}
      />,
    );
    await user.clear(
      screen.getByRole("textbox", { name: "Valor del parámetro 1" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Valor del parámetro 1" }),
      "active",
    );
    expect(onUpdate).toHaveBeenLastCalledWith({
      url: "{{base}}/items?filter=active",
    });
  });
});
